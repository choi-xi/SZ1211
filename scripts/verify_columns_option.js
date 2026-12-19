/* 验证三类租金模块的“三维拉伸”下拉选项（第三个）。node scripts/verify_columns_option.js */
const { execFile } = require("child_process");
const fs = require("fs");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9228;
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
  const options = () => evalJs(`(()=>{const s=document.getElementById('group-layer');return s?[...s.options].map((o,i)=>(i+1)+'.'+o.text+(o.value==='columns'?'[columns]':'')):[]})()`);

  await send("Page.enable");
  await send("Page.navigate", { url: "http://127.0.0.1:8011/" });
  await sleep(9000);
  await evalJs(`document.querySelector('#nav button[data-mode="rent"]').click(); "ok"`);
  await sleep(5000);

  for (const [tab, label] of [["commercial", "商铺"], ["office", "办公"], ["residential", "住宅"]]) {
    await evalJs(`document.querySelector('#panel-content [data-group="${tab}"]').click(); "ok"`);
    await sleep(6500);
    console.log(label, "下拉项:", JSON.stringify(await options()));
  }
  await evalJs(`(()=>{const s=document.getElementById('group-layer');const o=[...s.options].find(o=>o.value==='columns');if(o){s.value=o.value;s.dispatchEvent(new Event('change'))}return o?o.text:'NO'})()`);
  await sleep(6000);
  console.log("住宅拉伸后选中:", await evalJs(`document.getElementById('group-layer').selectedOptions[0].text`));
  console.log("引擎:", await evalJs(`document.getElementById('engine').textContent`));
  console.log("柱体数:", await evalJs(`(()=>{let n=0;try{for(const ds of activeLayers)for(const e of ds.entities.values)if(e.cylinder&&e.cylinder.show.getValue())n++}catch(e){}return n})()`));
  await evalJs(`(()=>{const t=document.querySelector('.toast');if(t)t.hidden=true;return "ok"})()`);
  await shot("docs/acceptance/v05_columns_residential.png");
  ws.close(); proc.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
