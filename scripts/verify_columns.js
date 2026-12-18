/* 验证三类租金模块的三维租金柱按钮统一可用。node scripts/verify_columns.js <out-prefix> */
const { execFile } = require("child_process");
const fs = require("fs");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9225;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const prefix = process.argv[2] || "docs/acceptance/v05_columns";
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
  const state = () => evalJs(`(()=>{const b=document.getElementById('commercial-columns');
    return b?{exists:true,hidden:b.hidden,disabled:b.disabled,pressed:b.getAttribute('aria-pressed'),text:b.textContent}:{exists:false}})()`);

  await send("Page.enable");
  await send("Page.navigate", { url: "http://127.0.0.1:8011/" });
  await sleep(9000);
  await evalJs(`document.querySelector('#nav button[data-mode="rent"]').click(); "ok"`);
  await sleep(5000);

  for (const [tab, label] of [["commercial", "商铺"], ["office", "办公"], ["residential", "住宅"]]) {
    await evalJs(`document.querySelector('#panel-content [data-group="${tab}"]').click(); "ok"`);
    await sleep(6500);
    // 聚类模式下按钮按设计隐藏；切到"原始点位"再验证
    await evalJs(`(()=>{const s=document.getElementById('group-layer');if(!s)return 'no-select';const o=[...s.options].find(o=>o.text==="原始点位");if(o){s.value=o.index;s.dispatchEvent(new Event('change'))}return o?o.index:'no-option'})()`);
    await sleep(5500);
    const s = await state();
    console.log(label, "原始点位按钮:", JSON.stringify(s));
    if (label === "住宅") {
      const sel = await evalJs(`(()=>{const s=document.getElementById('group-layer');return s?s.selectedOptions[0].text:'NO SELECT'})()`);
      console.log("住宅当前图层:", sel);
      await evalJs(`(()=>{const b=document.getElementById('commercial-columns');if(b&&!b.disabled)b.click();return "ok"})()`);
      await sleep(4500);
      console.log("住宅点击后:", JSON.stringify(await state()));
      await evalJs(`(()=>{const t=document.querySelector('.toast');if(t)t.hidden=true;return "ok"})()`);
      await shot(prefix + "_residential_columns.png");
    }
  }
  ws.close(); proc.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
