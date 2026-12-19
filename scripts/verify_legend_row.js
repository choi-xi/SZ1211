/* 验证租金聚类图例单行向左延伸：node scripts/verify_legend_row.js */
const { execFile } = require("child_process");
const fs = require("fs");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9229;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const proc = execFile(EDGE, [
    "--headless=new", "--disable-gpu", "--window-size=1440,900", "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`, "--user-data-dir=" + fs.mkdtempSync(require("os").tmpdir() + "/edge-"),
    "about:blank",
  ]);
  let wsUrl = null;
  for (let i = 0; i < 30 && !wsUrl; i++) {
    await sleep(500);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find(t => t.type === "page");
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch (_) {}
  }
  if (!wsUrl) { console.error("无法连接调试端口"); process.exit(1); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result?.result?.value;
  };
  const shot = async out => {
    const s = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(out, Buffer.from(s.result.data, "base64"));
    console.log("saved", out);
  };

  await send("Page.enable");
  await send("Page.navigate", { url: "http://127.0.0.1:8011/" });
  await sleep(9000);
  await evalJs(`document.querySelector('#nav button[data-mode="rent"]').click(); "ok"`);
  await sleep(5000);
  await evalJs(`document.querySelector('#panel-content [data-group="commercial"]').click(); "ok"`);
  await sleep(6500);
  // 切到聚类点
  await evalJs(`(()=>{const s=document.getElementById('group-layer');const o=[...s.options].find(o=>o.value==='columns'===false&&o.text==='原始点位'?o.value:o.value==='cluster');if(o){s.value=o.value;s.dispatchEvent(new Event('change'));return o.text}return 'NO'})()`);
  await sleep(6000);
  const info = await evalJs(`(()=>{const l=document.getElementById('legend');const r=l.getBoundingClientRect();return JSON.stringify({display:getComputedStyle(l).display,cols:getComputedStyle(l).gridTemplateColumns,flow:getComputedStyle(l).gridAutoFlow,left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),rows:l.querySelectorAll(':scope > div:not(.rent-size-legend)').length,viewport:innerWidth})})()`);
  console.log("图例状态:", info);
  await shot("docs/acceptance/v05_legend_points_row.png");
  ws.close(); proc.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
