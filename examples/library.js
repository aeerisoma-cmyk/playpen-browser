"use strict";
// Using agent-browser as a library. Run with: node examples/library.js
const path = require("node:path");
const { Session, serve, writeReport } = require("../src");

(async () => {
  const site = await serve(path.join(__dirname, "site"));
  const runDir = path.join(__dirname, "..", "runs", "library-example");
  const browser = await Session.start({ runDir, policy: { maxSteps: 20 } });
  try {
    await browser.act({ action: "goto", url: site.url + "/index.html" });

    // 1. Ask the page what an agent can do. Each element gets a short ref like "e3".
    const { result } = await browser.act({ action: "snapshot" });
    console.log(result.elements.map((e) => `${e.ref} ${e.tag} "${e.name}"`).join("\n"));

    // 2. Act by ref, selector, or visible text.
    await browser.act({ action: "type", selector: "#q", value: "mug", submit: true });
    const r = await browser.act({ action: "click", text: "Buy Blue Mug" });
    console.log("now at", r.url);

    // 3. Policy violations come back as normal failed steps, so an agent can recover.
    const bad = await browser.act({ action: "goto", url: "https://example.com" });
    console.log(bad.ok, bad.error);
  } finally {
    await browser.close();
    await site.close();
  }
  console.log("report:", writeReport(runDir));
})();
