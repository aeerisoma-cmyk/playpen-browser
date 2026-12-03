"use strict";
const { Session } = require("./session");

// Re-runs the recorded actions in a fresh sandbox and compares each step with the recording.
// A step "matches" when ok-status, final URL, and page text hash are the same.
async function replay(trace, { runDir, headless = true } = {}) {
  const session = await Session.start({ policy: trace.policy, runDir, headless });
  const diffs = [];
  try {
    for (const rec of trace.steps) {
      if (rec.halted) break;
      const got = await session.act(rec.action);
      const now = session.steps[session.steps.length - 1];
      const problems = [];
      if (now.ok !== rec.ok) problems.push(`ok: recorded ${rec.ok}, replayed ${now.ok}`);
      if (now.url !== rec.url) problems.push(`url: recorded ${rec.url}, replayed ${now.url}`);
      if (now.pageHash !== rec.pageHash) problems.push("page content changed");
      if (problems.length) diffs.push({ step: rec.i, action: rec.action.action, problems });
      void got;
    }
    return { steps: trace.steps.filter((s) => !s.halted).length, diverged: diffs.length, diffs, trace: session.trace() };
  } finally {
    await session.close();
  }
}

module.exports = { replay };
