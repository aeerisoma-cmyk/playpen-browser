"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { normalize, checkUrl } = require("../src/policy");

test("localhost is allowed, the internet is not", () => {
  const p = normalize();
  assert.equal(checkUrl(p, "http://localhost:3000/x").allowed, true);
  assert.equal(checkUrl(p, "http://127.0.0.1/").allowed, true);
  assert.equal(checkUrl(p, "http://[::1]:8080/").allowed, true);
  const r = checkUrl(p, "https://example.com/");
  assert.equal(r.allowed, false);
  assert.match(r.reason, /not in the allowlist/);
});

test("allowlist supports exact hosts and wildcards", () => {
  const p = normalize({ allowHosts: ["example.com", "*.cdn.test"] });
  assert.equal(checkUrl(p, "https://example.com/a").allowed, true);
  assert.equal(checkUrl(p, "https://www.example.com/a").allowed, false);
  assert.equal(checkUrl(p, "https://img.cdn.test/a.png").allowed, true);
  assert.equal(checkUrl(p, "https://cdn.test.evil.com/").allowed, false);
  assert.equal(checkUrl(p, "https://evilcdn.test/").allowed, false);
});

test("file:// and odd schemes are blocked by default", () => {
  const p = normalize();
  assert.equal(checkUrl(p, "file:///etc/passwd").allowed, false);
  assert.equal(checkUrl(p, "ftp://example.com/").allowed, false);
  assert.equal(checkUrl(p, "javascript:alert(1)").allowed, false);
  assert.equal(checkUrl(normalize({ allowFile: true }), "file:///tmp/x").allowed, true);
});

test("tricky hostnames do not slip through", () => {
  const p = normalize({ allowHosts: ["example.com"] });
  assert.equal(checkUrl(p, "https://example.com@evil.com/").allowed, false);
  assert.equal(checkUrl(p, "https://example.com.evil.com/").allowed, false);
  assert.equal(checkUrl(p, "not a url").allowed, false);
});

test("data: and about: are fine, localhost can be disabled", () => {
  assert.equal(checkUrl(normalize(), "about:blank").allowed, true);
  assert.equal(checkUrl(normalize(), "data:text/html,hi").allowed, true);
  assert.equal(checkUrl(normalize({ allowLocal: false }), "http://localhost/").allowed, false);
});
