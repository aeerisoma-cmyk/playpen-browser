"use strict";
// Sandbox policy: decides which requests and actions are allowed.

const DEFAULTS = {
  allowHosts: [],     // extra hosts allowed besides localhost (supports "*.example.com")
  allowLocal: true,   // localhost / 127.0.0.1 / [::1]
  allowFile: false,   // file:// URLs
  maxSteps: 50,       // actions per session
  maxNavigations: 10, // "goto" actions per session
  stepTimeoutMs: 10000,
};

function normalize(opts = {}) {
  const p = { ...DEFAULTS, ...opts };
  p.allowHosts = (p.allowHosts || []).map((h) => String(h).toLowerCase());
  return p;
}

function hostMatches(host, pattern) {
  if (pattern === host) return true;
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
  return false;
}

// Returns { allowed: boolean, reason?: string }
function checkUrl(policy, rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return { allowed: false, reason: "invalid url" }; }
  if (u.protocol === "about:" || u.protocol === "data:" || u.protocol === "blob:") return { allowed: true };
  if (u.protocol === "file:") return policy.allowFile ? { allowed: true } : { allowed: false, reason: "file:// is blocked" };
  if (!["http:", "https:", "ws:", "wss:"].includes(u.protocol)) {
    return { allowed: false, reason: `scheme ${u.protocol} is blocked` };
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (policy.allowLocal && ["localhost", "127.0.0.1", "::1"].includes(host)) return { allowed: true };
  if (policy.allowHosts.some((p) => hostMatches(host, p))) return { allowed: true };
  return { allowed: false, reason: `host ${host} is not in the allowlist` };
}

module.exports = { DEFAULTS, normalize, checkUrl, hostMatches };
