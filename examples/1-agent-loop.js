"use strict";
// The loop an LLM agent runs: snapshot -> decide -> act -> repeat.
// decide() is a stub here. Replace it with a call to your model.
// Run with: node examples/agent-loop.js
const path = require("node:path");
const { Session, serve, writeReport } = require("../src");

// Your model gets the snapshot and the last result, and returns one action.
function decide(snapshot, step) {
  if (step === 0) return { action: "type", selector: "#q", value: "mug", submit: true };
  if (step === 1) return { action: "click", text: "Buy Blue Mug" };
  if (step === 2) return { action: "extract" };
  return null; // done
}

(async () => {
  const site = await serve(path.join(__dirname, "site"));
  const runDir = path.join(__dirname, "..", "runs", "agent-loop");
  const browser = await Session.start({ runDir, policy: { maxSteps: 20, maxNavigations: 5 } });
  try {
    await browser.act({ action: "goto", url: site.url + "/index.html" });
    for (let step = 0; ; step++) {
      const { result: snapshot } = await browser.act({ action: "snapshot" });
      const next = decide(snapshot, step);
      if (!next) break;
      const r = await browser.act(next);
      // A failed step is data, not a crash. Feed r.error back to the model.
      console.log(step, next.action, r.ok ? "ok" : "FAIL " + r.error);
      if (r.halted) break; // step limit reached
    }
  } finally {
    await browser.close();
    await site.close();
  }
  console.log("report:", writeReport(runDir));
})();
