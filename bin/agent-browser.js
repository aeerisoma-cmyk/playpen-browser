#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { Session } = require("../src/session");
const { replay } = require("../src/replay");
const { writeReport } = require("../src/report");
const { serve } = require("../src/server");

const HELP = `agent-browser - a sandboxed browser for AI agents

Usage:
  agent-browser run <script.json> [--out DIR] [--allow HOST]... [--max-steps N] [--headed]
  agent-browser serve [--out DIR] [--allow HOST]... [--max-steps N]   JSON lines on stdin, results on stdout
  agent-browser replay <run-dir|trace.json> [--out DIR]               re-run a recording and diff it
  agent-browser report <run-dir>                                       build report.html from a recording
  agent-browser demo                                                   run the built-in demo, write a report

Network is closed by default: only localhost is reachable. Use --allow example.com (or "*.example.com") to open more.
In scripts, "{{BASE}}" is replaced with a local server for ./examples/site when --serve-examples is passed.`;

function parse(argv) {
  const o = { _: [], allow: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") o.out = argv[++i];
    else if (a === "--allow") o.allow.push(argv[++i]);
    else if (a === "--max-steps") o.maxSteps = Number(argv[++i]);
    else if (a === "--headed") o.headed = true;
    else if (a === "--serve-examples") o.serveExamples = true;
    else if (a === "-h" || a === "--help") o.help = true;
    else o._.push(a);
  }
  return o;
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const runDirFor = (o, name) => path.resolve(o.out || path.join("runs", `${name}-${stamp()}`));

async function runScript(file, o, base) {
  let text = fs.readFileSync(file, "utf8");
  if (base) text = text.replaceAll("{{BASE}}", base);
  const script = JSON.parse(text);
  const policy = { ...(script.policy || {}) };
  if (o.allow.length) policy.allowHosts = [...(policy.allowHosts || []), ...o.allow];
  if (o.maxSteps) policy.maxSteps = o.maxSteps;
  const runDir = runDirFor(o, path.basename(file, ".json"));
  const s = await Session.start({ policy, runDir, headless: !o.headed });
  try {
    for (const step of script.steps) {
      const r = await s.act(step);
      const mark = r.ok ? "ok  " : "FAIL";
      console.log(`${String(r.step).padStart(2)} ${mark} ${step.action}${r.error ? "  -> " + r.error : ""}${r.blocked ? `  [${r.blocked.length} blocked]` : ""}`);
      if (r.halted) break;
    }
  } finally {
    await s.close();
  }
  const report = writeReport(runDir);
  console.log(`\nrecording: ${path.join(runDir, "trace.json")}\nreport:    ${report}`);
  return runDir;
}

async function main() {
  const o = parse(process.argv.slice(2));
  const cmd = o._[0];
  if (!cmd || o.help || cmd === "help") return console.log(HELP);

  if (cmd === "run") {
    if (!o._[1]) throw new Error("run needs a script file");
    let srv;
    if (o.serveExamples) srv = await serve(path.join(__dirname, "..", "examples", "site"));
    try { await runScript(o._[1], o, srv && srv.url); } finally { if (srv) await srv.close(); }
  } else if (cmd === "demo") {
    const srv = await serve(path.join(__dirname, "..", "examples", "site"));
    try {
      for (const f of ["shopping.json", "untrusted.json"]) {
        console.log(`\n== ${f}`);
        await runScript(path.join(__dirname, "..", "examples", f), { ...o, out: undefined, allow: [] }, srv.url);
      }
    } finally { await srv.close(); }
  } else if (cmd === "serve") {
    const policy = { allowHosts: o.allow };
    if (o.maxSteps) policy.maxSteps = o.maxSteps;
    const s = await Session.start({ policy, runDir: runDirFor(o, "serve"), headless: !o.headed });
    const rl = readline.createInterface({ input: process.stdin });
    for await (const line of rl) {
      if (!line.trim()) continue;
      let out;
      try { out = await s.act(JSON.parse(line)); } catch (e) { out = { ok: false, error: e.message }; }
      process.stdout.write(JSON.stringify(out) + "\n");
    }
    await s.close();
    writeReport(s.runDir);
  } else if (cmd === "replay") {
    const target = o._[1];
    if (!target) throw new Error("replay needs a run dir or trace.json");
    const file = fs.statSync(target).isDirectory() ? path.join(target, "trace.json") : target;
    const trace = JSON.parse(fs.readFileSync(file, "utf8"));
    const runDir = runDirFor(o, "replay");
    const r = await replay(trace, { runDir });
    writeReport(runDir);
    console.log(`replayed ${r.steps} steps, ${r.diverged} diverged`);
    for (const d of r.diffs) console.log(`  step ${d.step} (${d.action}): ${d.problems.join("; ")}`);
    process.exitCode = r.diverged ? 1 : 0;
  } else if (cmd === "report") {
    if (!o._[1]) throw new Error("report needs a run dir");
    console.log(writeReport(path.resolve(o._[1])));
  } else {
    console.log(HELP); process.exitCode = 2;
  }
}

main().catch((e) => { console.error("error: " + e.message); process.exit(1); });
