/* 验证工作流流程说明 / 展开收起 / 问号 / 恢复默认 / 高级折叠。node scripts/verify_workflow_ui.js [shot.png] */
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9231;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const shot = process.argv[2];
  const proc = execFile(EDGE, [
    "--headless=new", "--disable-gpu", "--window-size=1440,900", "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`, "--user-data-dir=" + fs.mkdtempSync(os.tmpdir() + "/edge-"),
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
  let id = 0; const pending = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;

  await send("Page.enable");
  await send("Page.navigate", { url: "http://127.0.0.1:8011/" });
  await sleep(9000);

  // 进入连续执行（工作流）= 历史空间演变分析
  await ev(`(()=>{document.querySelector('nav button[data-mode="agent"]')?.click();return 1})()`);
  await sleep(1500);
  await ev(`(()=>{const b=document.querySelector('[data-ai-mode="workflow"]');if(b)b.click();return !!b})()`);
  await sleep(2500);

  const r1 = await ev(`(()=>{
    const fi=document.querySelector('#panel-content .flow-intro');
    const det=document.querySelector('#panel-content details.flow-details');
    return {flow:!!fi,title:document.querySelector('.flow-title')?.textContent,
      summary:det?.querySelector('summary')?.textContent.trim(),
      steps:det?.querySelectorAll('li').length,openByDefault:det?.open,
      qm:!!document.querySelector('.flow-head .qm')};
  })()`);
  console.log("历史工作流:", JSON.stringify(r1));

  // 展开并检查互斥
  const r2 = await ev(`(()=>{const d=document.querySelector('details.flow-details');d.querySelector('summary').click();return {open:d.open}})()`);
  await sleep(400);
  console.log("展开:", JSON.stringify(r2));

  // 问号浮层
  const r3 = await ev(`(()=>{const b=document.querySelector('.flow-head .qm');if(!b)return 'no-qm';b.click();const p=document.querySelector('.qm-popover');return {visible:p&&p.style.display==='block',len:p?.textContent.length||0}})()`);
  await sleep(500);
  console.log("问号浮层:", JSON.stringify(r3));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));1`);

  // 切到租金热点分析
  await ev(`(()=>{const s=document.getElementById('workflow-kind');if(!s)return 'no-sel';s.value='rent-hotspots-v1';s.dispatchEvent(new Event('change'));return 1})()`);
  await sleep(3000);
  const r4 = await ev(`(()=>{
    const det=document.querySelector('#panel-content details.flow-details');
    const adv=document.querySelector('details.rent-advanced');
    return {title:document.querySelector('.flow-title')?.textContent,
      steps:det?.querySelectorAll('li').length,openByDefault:det?.open,
      reset:!!document.getElementById('rent-reset'),advanced:!!adv,advancedOpen:adv?.open,
      model:document.querySelector('select[name="model"]')?.value};
  })()`);
  console.log("租金工作流:", JSON.stringify(r4));

  // 恢复默认参数：改一个值再点恢复
  const r5 = await ev(`(()=>{const s=document.querySelector('select[name="model"]');s.value='custom';document.getElementById('rent-reset').click();return {modelAfter:document.querySelector('select[name="model"]').value}})()`);
  await sleep(300);
  console.log("恢复默认:", JSON.stringify(r5));

  // 切到全流程研究
  await ev(`(()=>{const s=document.getElementById('workflow-kind');if(!s)return 'no-sel';s.value='group-v7-full';s.dispatchEvent(new Event('change'));return 1})()`);
  await sleep(2500);
  const r6 = await ev(`(()=>{return {title:document.querySelector('.flow-title')?.textContent,steps:document.querySelector('details.flow-details')?.querySelectorAll('li').length}})()`);
  console.log("全流程:", JSON.stringify(r6));

  if (shot) {
    await ev(`(()=>{const s=document.getElementById('workflow-kind');s.value='rent-hotspots-v1';s.dispatchEvent(new Event('change'));return 1})()`);
    await sleep(2000);
    await ev(`(()=>{const d=document.querySelector('details.flow-details');if(d)d.querySelector('summary').click();return 1})()`);
    await sleep(400);
    const cap = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(shot, Buffer.from(cap.result.data, "base64"));
    console.log("saved", shot);
  }
  ws.close(); proc.kill(); process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
