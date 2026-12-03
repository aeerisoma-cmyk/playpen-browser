"use strict";
// Minimal Chrome DevTools Protocol client. Zero dependencies (uses Node's built-in WebSocket).
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function findChrome() {
  const candidates = [
    process.env.PLAYPEN_CHROME, process.env.AGENT_BROWSER_CHROME, "google-chrome", "google-chrome-stable", "chromium", "chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const c of candidates) {
    if (c.includes("/") && fs.existsSync(c)) return c;
    try { return execFileSync("which", [c], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
  }
  throw new Error("Chrome/Chromium not found. Set PLAYPEN_CHROME to its path.");
}

class Connection {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = new Set();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(`${msg.error.message} (${msg.error.code})`)) : resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers) h(msg);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  on(handler) { this.handlers.add(handler); return () => this.handlers.delete(handler); }
}

async function launch({ headless = true, extraArgs = [] } = {}) {
  const chrome = findChrome();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "playpen-"));
  const args = [
    `--user-data-dir=${profile}`, "--remote-debugging-port=0",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-sync", "--disable-background-networking", "--no-sandbox",
    "--mute-audio", "--window-size=1280,800", "--hide-scrollbars",
    ...(headless ? ["--headless=new"] : []), ...extraArgs, "about:blank",
  ];
  const proc = spawn(chrome, args, { stdio: "ignore" });
  const portFile = path.join(profile, "DevToolsActivePort");
  const started = Date.now();
  while (!fs.existsSync(portFile)) {
    if (Date.now() - started > 15000) { proc.kill(); throw new Error("Chrome did not start in time"); }
    await new Promise((r) => setTimeout(r, 50));
  }
  const [port, wsPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
  const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const conn = new Connection(ws);
  async function close() {
    try { ws.close(); } catch {}
    proc.kill("SIGKILL");
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(profile, { recursive: true, force: true }); // nothing persists: no cookies, no logins
  }
  return { conn, close, profile };
}

module.exports = { launch, Connection, findChrome };
