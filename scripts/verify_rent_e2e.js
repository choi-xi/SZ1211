/* 前端端到端：租金热点分析 standard 模式 plan→confirm→poll，检查实时状态与下一步按钮。 */
const { execFile } = require("child_process");
const fs = require("fs"); const os = require("os");
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const PORT = 9232;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function main() {
  const proc = execFile(EDGE, ["--headless=new","--disable-gpu","--window-size=1440,900","--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,"--user-data-dir="+fs.mkdtempSync(os.tmpdir()+"/edge-"),"about:blank"]);
  let wsUrl=null;
  for(let i=0;i<30&&!wsUrl;i++){await sleep(500);try{const l=await(await fetch(`http://127.0.0.1:${PORT}/json`)).json();const p=l.find(t=>t.type==="page");if(p)wsUrl=p.webSocketDebuggerUrl}catch(_){}}
  if(!wsUrl){console.error("no ws");process.exit(1)}
  const ws=new WebSocket(wsUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
  let id=0;const pending=new Map();
  ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
  const send=(method,params={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method,params}))});
  const ev=async expr=>(await send("Runtime.evaluate",{expression:expr,awaitPromise:true,returnByValue:true})).result?.result?.value;
  await send("Page.enable");await send("Page.navigate",{url:"http://127.0.0.1:8011/"});await sleep(9000);
  await ev(`document.querySelector('nav button[data-mode="agent"]')?.click();1`);await sleep(1200);
  await ev(`(()=>{const b=document.querySelector('[data-ai-mode="workflow"]');if(b)b.click();return 1})()`);await sleep(2000);
  await ev(`(()=>{const s=document.getElementById('workflow-kind');s.value='rent-hotspots-v1';s.dispatchEvent(new Event('change'));return 1})()`);await sleep(2500);
  const before=await ev(`(()=>({model:document.querySelector('select[name="model"]')?.value,ds:document.querySelector('select[name="dataset"]')?.value}))()`);
  console.log("表单默认:",JSON.stringify(before));
  await ev(`document.getElementById('rent-form').requestSubmit();1`);await sleep(2500);
  const plan=await ev(`(()=>({hasPlan:!!document.getElementById('rent-approve'),txt:document.getElementById('rent-plan')?.textContent.slice(0,180)}))()`);
  console.log("计划确认:",JSON.stringify(plan));
  if(!plan.hasPlan){ws.close();proc.kill();process.exit(1)}
  await ev(`document.getElementById('rent-approve').click();1`);
  // 等待执行完成
  let state=null;
  for(let i=0;i<90;i++){await sleep(1000);
    state=await ev(`(()=>{const s=document.querySelector('#rent-run p')?.textContent;return s})()`);
    if(state==="完成")break;
  }
  await sleep(500);
  const after=await ev(`(()=>{
    const stepTexts=[...document.querySelectorAll('#rent-run .steps .step')].map(x=>x.textContent.trim());
    const metrics=[...document.querySelectorAll('#rent-run .metric')].map(x=>x.textContent.trim());
    const next=document.querySelector('#rent-run .next-step');
    return {state:document.querySelector('#rent-run p')?.textContent,steps:stepTexts,metrics,
      next:next?{title:next.querySelector('.next-step-title')?.textContent,prompt:next.querySelector('p')?.textContent,buttons:[...next.querySelectorAll('button')].map(b=>b.textContent.trim())}:null};
  })()`);
  console.log("执行结果:",JSON.stringify(after));
  ws.close();proc.kill();process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1)});
