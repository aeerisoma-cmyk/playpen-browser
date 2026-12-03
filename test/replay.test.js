"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Session } = require("../src/session");
const { replay } = require("../src/replay");
const { buildReport, describe } = require("../src/report");
const { serve } = require("../src/server");

let srv;
test.before(async () => { srv = await serve(path.join(__dirname, "..", "examples", "site")); });
test.after(async () => { await srv.close(); });

async function record() {
  const s = await Session.start();
  await s.act({ action: "goto", url: srv.url + "/index.html" });
  await s.act({ action: "type", selector: "#q", value: "mug", submit: true });
  await s.act({ action: "click", text: "Buy Blue Mug" });
  await s.act({ action: "goto", url: "https://example.com/" }); // blocked, recorded as a failed step
  const trace = s.trace();
  await s.close();
  return trace;
}

test("replaying a recording reproduces every step", async () => {
  const trace = await record();
  const r = await replay(trace);
  assert.equal(r.steps, 4);
  assert.equal(r.diverged, 0, JSON.stringify(r.diffs));
});

test("replay reports when the page no longer matches the recording", async () => {
  const trace = await record();
  trace.steps[2].pageHash = "deadbeef0000";
  const r = await replay(trace);
  assert.equal(r.diverged, 1);
  assert.equal(r.diffs[0].step, 3);
  assert.match(r.diffs[0].problems[0], /page content changed/);
});

test("report is self-contained and escapes script-breaking text", () => {
  const trace = {
    startedAt: "2026-01-01T00:00:00Z", policy: {}, blocked: [], console: [],
    steps: [{ i: 1, action: { action: "type", selector: "#q", value: "</script><b>x" }, ok: true, url: "http://x/", title: "T", ms: 5, blocked: [] }],
  };
  const html = buildReport(trace, null);
  assert.ok(!html.includes("</script><b>x"), "raw closing script tag must not appear in the embedded data");
  assert.match(html, /agent-browser replay/);
  assert.equal(describe({ action: "click", text: "Buy" }), 'click "Buy"');
});
