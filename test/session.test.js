"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Session } = require("../src/session");
const { serve } = require("../src/server");

const SITE = path.join(__dirname, "..", "examples", "site");
let srv;
test.before(async () => { srv = await serve(SITE); });
test.after(async () => { await srv.close(); });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ab-test-"));

test("completes a real shopping flow", async () => {
  const s = await Session.start({ runDir: tmp() });
  try {
    await s.act({ action: "goto", url: srv.url + "/index.html" });
    await s.act({ action: "type", selector: "#q", value: "mug", submit: true });
    let r = await s.act({ action: "click", text: "Buy Red Mug" });
    assert.match(r.url, /checkout\.html\?item=red-mug/);
    await s.act({ action: "type", selector: "#name", value: "Grace Hopper" });
    await s.act({ action: "select", selector: "#ship", value: "exp" });
    await s.act({ action: "click", text: "Place order" });
    r = await s.act({ action: "extract", selector: "#done" });
    assert.equal(r.result.text, "Order placed for Grace Hopper (exp)");
  } finally { await s.close(); }
});

test("snapshot lists interactive elements with refs that click works on", async () => {
  const s = await Session.start();
  try {
    await s.act({ action: "goto", url: srv.url + "/index.html" });
    const snap = await s.act({ action: "snapshot" });
    const names = snap.result.elements.map((e) => e.name);
    assert.ok(names.includes("Search"));
    const link = snap.result.elements.find((e) => e.name === "Checkout");
    const r = await s.act({ action: "click", ref: link.ref });
    assert.match(r.url, /checkout\.html$/);
  } finally { await s.close(); }
});

test("blocks off-list navigation, trackers, popups, downloads, dialogs and sockets", async () => {
  const s = await Session.start();
  try {
    let r = await s.act({ action: "goto", url: srv.url + "/untrusted.html" });
    assert.ok(r.blocked.some((b) => /tracker\.example\.invalid/.test(b.url)));
    assert.ok(r.blocked.some((b) => /analytics\.example\.invalid/.test(b.url)));

    r = await s.act({ action: "click", selector: "#pop" });
    assert.ok(r.blocked.some((b) => b.type === "popup"));

    const before = (await s.act({ action: "extract" })).url;
    r = await s.act({ action: "click", selector: "#dl" });
    assert.equal(r.url, before, "a download must not navigate or save anything");

    await s.act({ action: "click", selector: "#dlg" });
    assert.ok(s.console.some((c) => c.level === "dialog"));

    await s.act({ action: "click", selector: "#ws" });
    r = await s.act({ action: "extract", selector: "#wsout" });
    assert.match(r.result.text, /socket blocked/);

    r = await s.act({ action: "goto", url: "https://example.com/" });
    assert.equal(r.ok, false);
    assert.match(r.error, /blocked by policy/);
    assert.match(r.url, /untrusted\.html/, "stays on the previous page");
  } finally { await s.close(); }
});

test("an allowlisted host is reachable only when configured", async () => {
  const s = await Session.start({ policy: { allowLocal: false } });
  try {
    const r = await s.act({ action: "goto", url: srv.url + "/index.html" });
    assert.equal(r.ok, false);
  } finally { await s.close(); }
});

test("file:// is blocked", async () => {
  const s = await Session.start();
  try {
    const r = await s.act({ action: "goto", url: "file:///etc/hostname" });
    assert.equal(r.ok, false);
    assert.match(r.error, /file:\/\//);
  } finally { await s.close(); }
});

test("step limit halts the session", async () => {
  const s = await Session.start({ policy: { maxSteps: 2 } });
  try {
    await s.act({ action: "goto", url: srv.url + "/index.html" });
    await s.act({ action: "snapshot" });
    const r = await s.act({ action: "snapshot" });
    assert.equal(r.ok, false);
    assert.equal(r.halted, true);
    assert.match(r.error, /step limit/);
  } finally { await s.close(); }
});

test("navigation limit is enforced", async () => {
  const s = await Session.start({ policy: { maxNavigations: 1 } });
  try {
    await s.act({ action: "goto", url: srv.url + "/index.html" });
    const r = await s.act({ action: "goto", url: srv.url + "/checkout.html" });
    assert.equal(r.ok, false);
    assert.match(r.error, /navigation limit/);
  } finally { await s.close(); }
});

test("unknown actions and missing elements fail cleanly without killing the session", async () => {
  const s = await Session.start();
  try {
    await s.act({ action: "goto", url: srv.url + "/index.html" });
    let r = await s.act({ action: "eval", code: "1" });
    assert.equal(r.ok, false);
    assert.match(r.error, /unknown action/);
    r = await s.act({ action: "click", selector: "#does-not-exist" });
    assert.equal(r.ok, false);
    assert.match(r.error, /not found/);
    r = await s.act({ action: "snapshot" });
    assert.equal(r.ok, true);
  } finally { await s.close(); }
});

test("nothing persists between sessions and the profile is deleted", async () => {
  const a = await Session.start();
  const profile = a.browser.profile;
  await a.act({ action: "goto", url: srv.url + "/cookie.html" });
  let r = await a.act({ action: "extract", selector: "#jar" });
  assert.match(r.result.text, /\(empty\)/);
  await a.close();
  assert.equal(fs.existsSync(profile), false);

  const b = await Session.start();
  try {
    await b.act({ action: "goto", url: srv.url + "/cookie.html" });
    r = await b.act({ action: "extract", selector: "#jar" });
    assert.match(r.result.text, /\(empty\)/, "the second session must not see the first one's cookie");
  } finally { await b.close(); }
});

test("a recording is written with screenshots", async () => {
  const dir = tmp();
  const s = await Session.start({ runDir: dir });
  await s.act({ action: "goto", url: srv.url + "/index.html" });
  await s.close();
  const trace = JSON.parse(fs.readFileSync(path.join(dir, "trace.json"), "utf8"));
  assert.equal(trace.steps.length, 1);
  assert.ok(fs.statSync(path.join(dir, trace.steps[0].screenshot)).size > 1000);
});
