/* 临时截图工具：CDP 驱动 Edge，进入土地市场模块选 2013 年，并悬浮问号截取浮层。node scripts/screenshot_market.js <out.png> [--hover-qm] */
const { execFile } = require("child_process");
const fs = require("fs");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9223;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const out = process.argv[2] || "market.png";
  const hoverQm = process.argv.includes("--hover-qm");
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
  await evalJs(`document.querySelector('#nav button[data-mode="market"]').click(); "ok"`);
  await sleep(4000);
  await evalJs(`(()=>{const s=document.getElementById('market-year');s.value=2013;s.dispatchEvent(new Event('change'));return "ok"})()`);
  await sleep(2500);
  if (process.argv.includes("--scroll-stages")) { await evalJs(`document.querySelector("#panel-content").scrollIntoView();window.scrollTo(0,document.body.scrollHeight);"ok"`.replace("window.scrollTo","0")); await evalJs(`(()=>{const el=document.querySelector("h3");if(el)el.scrollIntoView({block:"center"});return "ok"})()`); await sleep(1000); }
  if (hoverQm) {
    await evalJs(`(()=>{const b=document.querySelector('#panel-content .metric .qm');if(!b)return "no-qm";b.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));return "ok"})()`);
    await sleep(1200);
  }
  await evalJs(`(()=>{const t=document.querySelector('.toast');if(t)t.hidden=true;return "ok"})()`);
  const shot = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log("saved", out);
  ws.close(); proc.kill();
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
