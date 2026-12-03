"use strict";
// Code that runs inside the page. Kept as functions and serialized with toString().

const INTERACTIVE = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
  "[role=button]", "[role=link]", "[role=checkbox]", "[role=tab]", "[onclick]", "[contenteditable='']", "[contenteditable='true']",
].join(",");

// Numbers every visible interactive element (data-ab-ref) and returns a compact description.
function snapshotFn(sel) {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  document.querySelectorAll("[data-ab-ref]").forEach((e) => e.removeAttribute("data-ab-ref"));
  const elements = [];
  let n = 0;
  for (const e of document.querySelectorAll(sel)) {
    if (!vis(e)) continue;
    const ref = "e" + ++n;
    e.setAttribute("data-ab-ref", ref);
    const tag = e.tagName.toLowerCase();
    const type = e.getAttribute("type") || undefined;
    let name = e.getAttribute("aria-label") || (e.labels && e.labels[0] && e.labels[0].innerText) ||
      e.getAttribute("placeholder") || e.getAttribute("title") || e.innerText || e.getAttribute("alt") || "";
    name = name.replace(/\s+/g, " ").trim().slice(0, 80);
    const item = { ref, tag, name };
    if (type) item.type = type;
    if (e.href) item.href = e.href;
    if (tag === "input" || tag === "textarea" || tag === "select") {
      if (type === "checkbox" || type === "radio") item.checked = !!e.checked;
      else if (type !== "password") item.value = String(e.value || "").slice(0, 80);
    }
    if (e.disabled) item.disabled = true;
    elements.push(item);
  }
  return {
    url: location.href,
    title: document.title,
    elements,
    text: (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").slice(0, 3000),
  };
}

// Finds a target by ref, CSS selector, or visible text. Scrolls it into view and returns its center.
function resolveFn(t, focus) {
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  let el = null;
  if (t.ref) el = document.querySelector('[data-ab-ref="' + t.ref + '"]');
  else if (t.selector) el = document.querySelector(t.selector);
  else if (t.text) {
    const want = norm(t.text);
    const all = Array.from(document.querySelectorAll("%INTERACTIVE%"));
    el = all.find((e) => norm(e.innerText || e.value || e.getAttribute("aria-label") || e.getAttribute("placeholder")) === want) ||
      all.find((e) => norm(e.innerText || e.value || e.getAttribute("aria-label") || e.getAttribute("placeholder")).includes(want)) || null;
  }
  if (!el) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  if (focus) { el.focus(); if (typeof el.select === "function") el.select(); }
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase(), disabled: !!el.disabled };
}

function selectFn(t, value) {
  const el = t.ref ? document.querySelector('[data-ab-ref="' + t.ref + '"]') : document.querySelector(t.selector);
  if (!el || el.tagName !== "SELECT") return false;
  const opt = Array.from(el.options).find((o) => o.value === value || o.text.trim() === value);
  if (!opt) return false;
  el.value = opt.value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function extractFn(selector) {
  const nodes = selector ? Array.from(document.querySelectorAll(selector)).slice(0, 20) : [document.body];
  return nodes.map((n) => (n.innerText || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 5000));
}

// Injected before any page script runs: blocks WebSocket/WebRTC to hosts outside the allowlist.
function guardFn(allowedJson) {
  const policy = JSON.parse(allowedJson);
  const ok = (u) => {
    try {
      const h = new URL(u, location.href).hostname.toLowerCase();
      if (policy.local && (h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1")) return true;
      return policy.hosts.some((p) => p === h || (p.startsWith("*.") && h.endsWith(p.slice(1))));
    } catch { return false; }
  };
  const NativeWS = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    if (!ok(url)) throw new DOMException("Blocked by agent-browser policy: " + url, "SecurityError");
    return new NativeWS(url, protocols);
  };
  window.WebSocket.prototype = NativeWS.prototype;
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.RTCPeerConnection = undefined;
  window.webkitRTCPeerConnection = undefined;
}

const fnSrc = (fn) => fn.toString().replace('"%INTERACTIVE%"', JSON.stringify(INTERACTIVE));

module.exports = { INTERACTIVE, snapshotFn, resolveFn, selectFn, extractFn, guardFn, fnSrc };
