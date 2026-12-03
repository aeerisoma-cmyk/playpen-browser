"use strict";
const fs = require("node:fs");
const path = require("node:path");

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function describe(a) {
  const target = a.ref || a.selector || (a.text ? `"${a.text}"` : "");
  switch (a.action) {
    case "goto": return `goto ${a.url}`;
    case "type": return `type ${JSON.stringify(a.value)} into ${target}${a.submit ? " + Enter" : ""}`;
    case "click": return `click ${target}`;
    case "press": return `press ${a.key}`;
    case "select": return `select ${JSON.stringify(a.value)} in ${a.ref || a.selector}`;
    case "wait": return a.text ? `wait for "${a.text}"` : `wait ${a.ms || 500}ms`;
    case "extract": return `extract ${a.selector || "page text"}`;
    default: return a.action;
  }
}

// Builds a single self-contained HTML replay viewer (screenshots embedded) from a trace.
function buildReport(trace, runDir) {
  const steps = trace.steps.map((s) => {
    let img = null;
    if (s.screenshot && runDir) {
      const f = path.join(runDir, s.screenshot);
      if (fs.existsSync(f)) img = "data:image/jpeg;base64," + fs.readFileSync(f).toString("base64");
    }
    return {
      i: s.i, label: describe(s.action), ok: s.ok, error: s.error, url: s.url, title: s.title, ms: s.ms,
      blocked: s.blocked || [], result: s.result ?? null, img,
    };
  });
  const data = JSON.stringify({ started: trace.startedAt, policy: trace.policy, steps, blocked: trace.blocked, console: trace.console })
    .replace(/</g, "\\u003c");
  const okCount = steps.filter((s) => s.ok).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>agent-browser replay</title><style>
:root{--bg:#0d1117;--panel:#161b22;--line:#2a313c;--fg:#e6edf3;--dim:#8b949e;--ok:#3fb950;--bad:#f85149;--warn:#d29922;--acc:#7c8cff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif;display:flex;flex-direction:column;height:100vh}
header{padding:14px 20px;border-bottom:1px solid var(--line);display:flex;gap:18px;align-items:center;flex-wrap:wrap}
header h1{font-size:16px;margin:0}header .pill{background:var(--panel);border:1px solid var(--line);border-radius:99px;padding:3px 10px;color:var(--dim)}
.pill b{color:var(--fg)}.pill.bad b{color:var(--warn)}
main{flex:1;display:flex;min-height:0}
#list{width:340px;overflow:auto;border-right:1px solid var(--line)}
.step{word-break:break-all;padding:10px 16px;border-bottom:1px solid var(--line);cursor:pointer;display:flex;gap:10px}
.step:hover{background:var(--panel)}.step.sel{background:#1f2633;box-shadow:inset 3px 0 var(--acc)}
.n{color:var(--dim);width:22px;flex:none}.dot{width:8px;height:8px;border-radius:50%;background:var(--ok);margin-top:6px;flex:none}
.step.fail .dot{background:var(--bad)}.step small{color:var(--warn);display:block}
#view{flex:1;overflow:auto;padding:20px}
#shot{border:1px solid var(--line);border-radius:10px;max-width:100%;display:block;background:#fff}
.meta{margin-top:14px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.meta div{margin:3px 0;word-break:break-all}.k{color:var(--dim);display:inline-block;width:70px}
.err{color:var(--bad)}.blk{color:var(--warn)}pre{white-space:pre-wrap;margin:6px 0 0;color:var(--dim);max-height:180px;overflow:auto}
.ctl{margin-bottom:12px;display:flex;gap:8px;align-items:center}
button{background:var(--acc);color:#0d1117;border:0;border-radius:6px;padding:6px 12px;font-weight:600;cursor:pointer}button.alt{background:var(--panel);color:var(--fg);border:1px solid var(--line)}
.hint{color:var(--dim);margin-left:auto}
</style></head><body>
<header><h1>agent-browser replay</h1>
<span class="pill"><b>${steps.length}</b> steps</span><span class="pill"><b>${okCount}</b> ok</span>
<span class="pill ${trace.blocked.length ? "bad" : ""}"><b>${trace.blocked.length}</b> requests blocked by policy</span>
<span class="pill">${esc(trace.startedAt)}</span></header>
<main><div id="list"></div><div id="view"></div></main>
<script>
const D=${data};let cur=0,timer=null;
const esc=s=>String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const list=document.getElementById("list"),view=document.getElementById("view");
D.steps.forEach((s,k)=>{const d=document.createElement("div");d.className="step"+(s.ok?"":" fail");
 d.innerHTML='<span class="n">'+s.i+'</span><span class="dot"></span><span>'+esc(s.label)+(s.blocked.length?'<small>'+s.blocked.length+' blocked</small>':'')+'</span>';
 d.onclick=()=>show(k);list.appendChild(d);});
function show(k){cur=Math.max(0,Math.min(D.steps.length-1,k));const s=D.steps[cur];
 [...list.children].forEach((c,i)=>c.classList.toggle("sel",i===cur));list.children[cur].scrollIntoView({block:"nearest"});
 let h='<div class="ctl"><button class="alt" onclick="show(cur-1)">Prev</button><button class="alt" onclick="show(cur+1)">Next</button><button onclick="play()">Play / pause</button><span class="hint">arrow keys work too</span></div>';
 h+=s.img?'<img id="shot" src="'+s.img+'">':'<div class="meta">No screenshot for this step.</div>';
 h+='<div class="meta"><div><span class="k">step</span>'+s.i+' of '+D.steps.length+' ('+s.ms+' ms)</div><div><span class="k">action</span>'+esc(s.label)+'</div><div><span class="k">page</span>'+esc(s.title)+'</div><div><span class="k">url</span>'+esc(s.url)+'</div>';
 if(s.error)h+='<div class="err"><span class="k">error</span>'+esc(s.error)+'</div>';
 s.blocked.forEach(b=>{h+='<div class="blk"><span class="k">blocked</span>'+esc(b.type)+' '+esc(b.url)+' ('+esc(b.reason)+')</div>';});
 if(s.result)h+='<pre>'+esc(JSON.stringify(s.result,null,2))+'</pre>';
 view.innerHTML=h+'</div>';}
function play(){if(timer){clearInterval(timer);timer=null;return}timer=setInterval(()=>{if(cur>=D.steps.length-1){clearInterval(timer);timer=null}else show(cur+1)},1200)}
addEventListener("keydown",e=>{if(e.key==="ArrowRight"||e.key==="ArrowDown")show(cur+1);if(e.key==="ArrowLeft"||e.key==="ArrowUp")show(cur-1)});
show(Math.max(0,(parseInt(location.hash.slice(1),10)||1)-1));
</script></body></html>`;
}

function writeReport(runDir, outFile) {
  const trace = JSON.parse(fs.readFileSync(path.join(runDir, "trace.json"), "utf8"));
  const out = outFile || path.join(runDir, "report.html");
  fs.writeFileSync(out, buildReport(trace, runDir));
  return out;
}

module.exports = { buildReport, writeReport, describe };
