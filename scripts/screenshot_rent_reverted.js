// 截取租金模块“原始点位”图层截图：node screenshot_rent_check.js <module> <outfile>
const { spawn } = require("child_process");
const http = require("http");

const mod = process.argv[2] || "residential";
const out = process.argv[3] || `docs/acceptance/v05_${mod}_reverted.png`;
const PORT = 8011;

function get(url) {
  return new Promise((res, rej) => {
    http.get(url, r => { let b = ""; r.on("data", c => b += c); r.on("end", () => res(b)); }).on("error", rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // CDP 连接：启动无头 Edge
  const chrome = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    ["--headless=new", "--disable-gpu", `--remote-debugging-port=9226`, "--window-size=1440,900", "--hide-scrollbars", "about:blank"],
    { stdio: "ignore" });
  await sleep(2500);

  // 找到 page target
  const targets = JSON.parse(await get("http://127.0.0.1:9226/json"));
  const page = targets.find(t => t.type === "page");
  const ws = new (require("ws"))(page.webSocketDebuggerUrl);
  await new Promise(r => ws.on("open", r));

  let id = 0;
  const pending = new Map();
  ws.on("message", m => {
    const d = JSON.parse(m);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  });
  function send(method, params = {}) {
    return new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  }
  async function evalJs(expr) {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    return r.result && r.result.result ? r.result.result.value : r.result;
  }

  await send("Page.enable");
  await send("Page.navigate", { url: `http://127.0.0.1:${PORT}/` });
  await sleep(15000);

  // 进入对应租金模块
  await evalJs(`(()=>{const b=[...document.querySelectorAll("[data-module]")].find(x=>x.dataset.module==="${mod}")||[...document.querySelectorAll("button,a")].find(x=>x.textContent.includes("租金")&&x.textContent.includes("${mod==="commercial"?"商铺":mod==="office"?"办公":"住宅"}"));if(b){b.click();return "clicked"}return "not-found"})()`);
  await sleep(6000);
  // 选“原始点位”
  await evalJs(`(()=>{const s=document.getElementById('group-layer');if(!s)return 'no-select';const o=[...s.options].find(o=>o.text==="原始点位");if(o){s.value=o.index;s.dispatchEvent(new Event('change'));return "ok"}return "no-option"})()`);
  await sleep(7000);

  const opts = await evalJs(`(()=>{const s=document.getElementById('group-layer');return s?[...s.options].map(o=>o.text).join(" | "):"no-select"})()`);
  console.log(`${mod} 下拉选项:`, opts);

  await send("Page.captureScreenshot", { format: "png" }).then(r => {
    require("fs").writeFileSync(out, Buffer.from(r.result.data, "base64"));
    console.log("截图保存:", out);
  });
  ws.close();
  chrome.kill();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
