"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { launch } = require("./cdp");
const { normalize, checkUrl } = require("./policy");
const page = require("./page");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha1 = (s) => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 12);

const KEYS = {
  Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", vk: 9 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  " ": { key: " ", code: "Space", vk: 32, text: " " },
};

class PolicyError extends Error {}

class Session {
  constructor(opts = {}) {
    this.policy = normalize(opts.policy);
    this.runDir = opts.runDir ? path.resolve(opts.runDir) : null;
    this.headless = opts.headless !== false;
    this.steps = [];
    this.blocked = [];
    this.console = [];
    this.navigations = 0;
    this.startedAt = new Date().toISOString();
  }

  static async start(opts = {}) {
    const s = new Session(opts);
    await s._init();
    return s;
  }

  async _init() {
    if (this.runDir) fs.mkdirSync(path.join(this.runDir, "steps"), { recursive: true });
    this.browser = await launch({ headless: this.headless });
    const conn = (this.conn = this.browser.conn);
    const { targetId } = await conn.send("Target.createTarget", { url: "about:blank" });
    this.targetId = targetId;
    const { sessionId } = await conn.send("Target.attachToTarget", { targetId, flatten: true });
    this.sid = sessionId;
    const sid = sessionId;

    conn.on((m) => {
      if (m.method === "Fetch.requestPaused" && m.sessionId === sid) {
        const { requestId, request, resourceType } = m.params;
        const c = checkUrl(this.policy, request.url);
        if (c.allowed) {
          conn.send("Fetch.continueRequest", { requestId }, sid).catch(() => {});
        } else {
          this.blocked.push({ url: request.url, reason: c.reason, type: resourceType });
          conn.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sid).catch(() => {});
        }
      } else if (m.method === "Target.targetCreated" && m.params.targetInfo.type === "page" && m.params.targetInfo.targetId !== targetId) {
        this.blocked.push({ url: m.params.targetInfo.url || "(popup)", reason: "popup windows are blocked", type: "popup" });
        conn.send("Target.closeTarget", { targetId: m.params.targetInfo.targetId }).catch(() => {});
      } else if (m.method === "Page.javascriptDialogOpening" && m.sessionId === sid) {
        this.console.push({ level: "dialog", text: m.params.message });
        conn.send("Page.handleJavaScriptDialog", { accept: false }, sid).catch(() => {});
      } else if (m.method === "Runtime.consoleAPICalled" && m.sessionId === sid) {
        const text = m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300);
        this.console.push({ level: m.params.type, text });
      }
    });

    await conn.send("Browser.setDownloadBehavior", { behavior: "deny" });
    await conn.send("Target.setDiscoverTargets", { discover: true });
    await conn.send("Page.enable", {}, sid);
    await conn.send("Runtime.enable", {}, sid);
    await conn.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sid);
    await conn.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, sid);
    const guard = `(${page.guardFn.toString()})(${JSON.stringify(JSON.stringify({ local: this.policy.allowLocal, hosts: this.policy.allowHosts }))})`;
    await conn.send("Page.addScriptToEvaluateOnNewDocument", { source: guard }, sid);
  }

  async _eval(fnSource, ...args) {
    const expression = `(${fnSource})(${args.map((a) => JSON.stringify(a)).join(",")})`;
    const r = await this.conn.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, this.sid);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }

  async _settle(ms = 3000) {
    const end = Date.now() + ms;
    await sleep(150);
    while (Date.now() < end) {
      try { if ((await this._eval("() => document.readyState")) === "complete") break; } catch {}
      await sleep(80);
    }
    await sleep(100);
  }

  async _info() {
    try {
      return await this._eval("() => ({ url: location.href, title: document.title, text: document.body ? document.body.innerText : '' })");
    } catch { return { url: "", title: "", text: "" }; }
  }

  async _mouseClick(x, y) {
    const c = this.conn, sid = this.sid;
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, sid);
    await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sid);
    await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sid);
  }

  async _press(name) {
    const k = KEYS[name];
    if (!k) throw new Error(`unsupported key "${name}". Supported: ${Object.keys(KEYS).join(", ")}`);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
    await this.conn.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...base, ...(k.text ? { text: k.text } : {}) }, this.sid);
    await this.conn.send("Input.dispatchKeyEvent", { type: "keyUp", ...base }, this.sid);
  }

  async _target(t, focus) {
    if (!t || (!t.ref && !t.selector && !t.text)) throw new Error("need one of: ref, selector, text");
    const hit = await this._eval(page.fnSrc(page.resolveFn), t, !!focus);
    if (!hit) throw new Error(`element not found (${JSON.stringify(t)}). Take a new snapshot.`);
    if (hit.disabled) throw new Error("element is disabled");
    return hit;
  }

  // ---- actions -----------------------------------------------------------
  async _run(a) {
    switch (a.action) {
      case "goto": {
        if (!a.url) throw new Error("goto needs url");
        if (++this.navigations > this.policy.maxNavigations) throw new PolicyError(`navigation limit reached (${this.policy.maxNavigations})`);
        const c = checkUrl(this.policy, a.url);
        if (!c.allowed) {
          this.blocked.push({ url: a.url, reason: c.reason, type: "navigation" });
          throw new PolicyError(`blocked by policy: ${c.reason}`);
        }
        const r = await this.conn.send("Page.navigate", { url: a.url }, this.sid);
        if (r.errorText) throw new Error(`navigation failed: ${r.errorText}`);
        await this._settle(this.policy.stepTimeoutMs);
        return null;
      }
      case "back": {
        const h = await this.conn.send("Page.getNavigationHistory", {}, this.sid);
        if (h.currentIndex < 1) throw new Error("no history to go back to");
        await this.conn.send("Page.navigateToHistoryEntry", { entryId: h.entries[h.currentIndex - 1].id }, this.sid);
        await this._settle();
        return null;
      }
      case "snapshot": {
        const s = await this._eval(page.fnSrc(page.snapshotFn), page.INTERACTIVE);
        return s;
      }
      case "click": {
        const hit = await this._target(a);
        await this._mouseClick(hit.x, hit.y);
        await this._settle();
        return { clicked: hit.tag };
      }
      case "type": {
        if (typeof a.value !== "string") throw new Error("type needs a string value");
        await this._target(a, true);
        if (a.append) await this._eval("() => { const e = document.activeElement; if (e && e.setSelectionRange && e.value !== undefined) e.setSelectionRange(e.value.length, e.value.length); }");
        await this.conn.send("Input.insertText", { text: a.value }, this.sid);
        if (a.submit) { await this._press("Enter"); await this._settle(); }
        return { typed: a.value.length + " chars" };
      }
      case "select": {
        const ok = await this._eval(page.fnSrc(page.selectFn), { ref: a.ref, selector: a.selector }, a.value);
        if (!ok) throw new Error("select failed: element is not a <select> or option not found");
        return null;
      }
      case "press": {
        await this._press(a.key);
        await this._settle();
        return null;
      }
      case "wait": {
        if (a.text) {
          const end = Date.now() + Math.min(a.timeout || this.policy.stepTimeoutMs, 30000);
          while (Date.now() < end) {
            const { text } = await this._info();
            if (text.includes(a.text)) return { found: true };
            await sleep(100);
          }
          throw new Error(`timed out waiting for text "${a.text}"`);
        }
        await sleep(Math.min(a.ms || 500, 5000));
        return null;
      }
      case "extract": {
        const parts = await this._eval(page.fnSrc(page.extractFn), a.selector || null);
        return { text: parts.length === 1 ? parts[0] : parts };
      }
      case "screenshot":
        return null;
      default:
        throw new Error(`unknown action "${a.action}". Actions: goto, back, snapshot, click, type, select, press, wait, extract, screenshot`);
    }
  }

  async act(action) {
    const i = this.steps.length + 1;
    const t0 = Date.now();
    const blockedBefore = this.blocked.length;
    const step = { i, action: { ...action }, ok: true };
    if (i > this.policy.maxSteps) {
      step.ok = false; step.error = `step limit reached (${this.policy.maxSteps})`; step.halted = true;
      this.steps.push(step);
      return this._public(step);
    }
    try {
      step.result = await this._run(action);
    } catch (e) {
      step.ok = false;
      step.error = e.message;
    }
    const info = await this._info();
    step.url = info.url; step.title = info.title; step.pageHash = sha1(info.text);
    step.blocked = this.blocked.slice(blockedBefore);
    step.ms = Date.now() - t0;
    if (this.runDir) {
      try {
        const shot = await this.conn.send("Page.captureScreenshot", { format: "jpeg", quality: 70 }, this.sid);
        step.screenshot = `steps/${String(i).padStart(3, "0")}.jpg`;
        fs.writeFileSync(path.join(this.runDir, step.screenshot), Buffer.from(shot.data, "base64"));
      } catch {}
    }
    this.steps.push(step);
    this._save();
    return this._public(step);
  }

  _public(step) {
    const { i, ok, error, url, title, result, blocked, halted } = step;
    return { step: i, ok, ...(error ? { error } : {}), ...(halted ? { halted } : {}), url, title, ...(result ? { result } : {}), ...(blocked && blocked.length ? { blocked } : {}) };
  }

  trace() {
    return {
      version: 1, tool: "agent-browser", startedAt: this.startedAt, policy: this.policy,
      steps: this.steps, blocked: this.blocked, console: this.console,
    };
  }

  _save() {
    if (this.runDir) fs.writeFileSync(path.join(this.runDir, "trace.json"), JSON.stringify(this.trace(), null, 2));
  }

  async close() {
    this._save();
    await this.browser.close();
  }
}

module.exports = { Session, PolicyError };
