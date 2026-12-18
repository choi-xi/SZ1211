/* 临时截图工具：CDP 驱动 Edge，进入租金格局→住宅租金模块。node scripts/screenshot_residential.js <out.png> */
const { execFile } = require("child_process");
const fs = require("fs");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9224;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const out = process.argv[2] || "residential.png";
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

  await send("Page.enable");
  await send("Page.navigate", { url: "http://127.0.0.1:8011/" });
  await sleep(9000);
  await evalJs(`document.querySelector('#nav button[data-mode="rent"]').click(); "ok"`);
  await sleep(4000);
  await evalJs(`document.querySelector('#panel-content [data-group="residential"]').click(); "ok"`);
  await sleep(6000);
  if (process.argv.includes("--grid")) {
    await evalJs(`(()=>{const s=document.getElementById('group-layer');const opt=[...s.options].find(o=>o.text.includes("1000米"));s.value=opt.index;s.dispatchEvent(new Event('change'));return opt.text})()`);
    await sleep(6000);
  }
  const state = await evalJs(`document.querySelector("#panel-content .group-empty") ? "EMPTY: "+document.querySelector("#panel-content .group-empty").textContent.slice(0,120) : "ready"`);
  console.log("panel state:", state);
  await evalJs(`(()=>{const t=document.querySelector('.toast');if(t)t.hidden=true;return "ok"})()`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log("saved", out);
  ws.close(); proc.kill();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
