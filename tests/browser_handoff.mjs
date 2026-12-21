import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9229;
const URL = 'http://127.0.0.1:8011/';
const profile = path.resolve('tests/_tmp_chrome_profile_' + Date.now());
fs.mkdirSync(profile, { recursive: true });
const cleanEnv = { ...process.env };
for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) delete cleanEnv[k];
cleanEnv.NO_PROXY = '127.0.0.1,localhost';
cleanEnv.no_proxy = '127.0.0.1,localhost';
const chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1440,900', 'about:blank'],
  { stdio: 'ignore', env: cleanEnv });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(url, method = 'GET') {
  const res = await fetch(url, { method });
  return res.json();
}
async function waitFor(fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(300);
  }
  throw new Error('timeout');
}
let ws, seq = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('JS error: ' + JSON.stringify(r.exceptionDetails));
  return r.result?.value;
}
async function click(selector) {
  const ok = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}); if(!e)return false; e.click(); return true})()`);
  if (!ok) throw new Error('not found: ' + selector);
}
async function waitSelector(selector, timeout = 60000) {
  return waitFor(async () => await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), timeout);
}
async function waitText(selector, text, timeout = 60000) {
  return waitFor(async () => await evaluate(`(document.querySelector(${JSON.stringify(selector)})?.textContent||'').includes(${JSON.stringify(text)})`), timeout);
}
async function screenshot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync('docs/screenshots', { recursive: true });
  fs.writeFileSync(`docs/screenshots/${name}.png`, Buffer.from(r.data, 'base64'));
}
try {
  await waitFor(async () => {
    try { const v = await json(`http://127.0.0.1:${PORT}/json/version`); return v.webSocketDebuggerUrl; } catch (_) {}
  }, 20000);
  const target = await json(`http://127.0.0.1:${PORT}/json/new?about:blank`, 'PUT');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    else if (m.method === 'Runtime.exceptionThrown') console.error('PAGE EXCEPTION', JSON.stringify(m.params.exceptionDetails));
    else if (m.method === 'Runtime.consoleAPICalled') console.error('PAGE CONSOLE', m.params.type, JSON.stringify(m.params.args));
    else if (m.method === 'Log.entryAdded') console.error('PAGE LOG', m.params.entry.level, m.params.entry.text);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__FORCE_SVG=true;' });
  await send('Page.navigate', { url: URL });
  await waitSelector('#fallback', 60000);
  await waitFor(async () => await evaluate("typeof setMode==='function' && typeof catalog!=='undefined' && !!catalog?.years?.length"), 60000);
  console.log('initial ok', await evaluate("document.querySelector('#panel-title')?.textContent || '（初始页标题为空）'"));
  // workflow local plan + confirm
  await evaluate("setMode('workflow')");
  await waitSelector('#make-plan');
  await evaluate(`(()=>{document.querySelector('#start-year').value='2000';document.querySelector('#end-year').value='2023';document.querySelector('#region').value='west';document.querySelector('#plan-mode').value='local';})()`);
  await click('#make-plan');
  await waitSelector('#plan-confirm', 60000);
  console.log('workflow plan shown', (await evaluate("document.querySelector('#plan-slot').textContent")).slice(0, 80));
  await click('#plan-confirm');
  await waitFor(async () => await evaluate("document.querySelector('#run-slot')?.textContent.includes('成功')"), 120000);
  console.log('workflow run success');
  // transfer plan-first
  await evaluate("setMode('transfer')");
  await waitSelector('#transfer-run');
  await click('#transfer-run');
  await waitSelector('#transfer-plan #plan-confirm', 60000);
  const tplanText = await evaluate("document.querySelector('#transfer-plan').textContent");
  console.log('transfer plan shown', tplanText.includes('迁移参数差异'), tplanText.includes('region_id'));
  await click('#transfer-plan #plan-confirm');
  await waitFor(async () => await evaluate("document.querySelector('#show-target')"), 120000);
  console.log('transfer done');
  await screenshot('handoff_transfer_plan_confirm');
  // rent local plan (standard office)
  await evaluate("setMode('workflow')");
  await waitSelector('#workflow-kind');
  await evaluate("(()=>{const s=document.querySelector('#workflow-kind');s.value='rent-hotspots-v1';s.dispatchEvent(new Event('change'));})()");
  await waitSelector('#rent-form', 30000);
  const rentAI = await evaluate("!!document.querySelector('#rent-ai-suggest') && !!document.querySelector('#rent-ai-question')");
  console.log('rent AI UI present', rentAI);
  await evaluate("(()=>{document.querySelector('#rent-form select[name=dataset]').value='office';document.querySelector('#rent-form select[name=model]').value='standard';document.querySelector('#rent-form select[name=purpose]').value='formal';})()");
  await click('#rent-form button[type=submit]');
  await waitSelector('#rent-plan #plan-confirm', 60000);
  console.log('rent plan shown', (await evaluate("document.querySelector('#rent-plan').textContent")).slice(0, 100));
  await screenshot('handoff_rent_plan');
  // do not execute rent again (already covered by API tests); test rent transfer UI
  await evaluate("setMode('transfer')");
  await waitSelector('#rent-form', 60000);
  const rt = await evaluate("!!document.querySelector('#rent-ai-migration-suggest') && !!document.querySelector('#rent-transfer-hint')");
  console.log('rent transfer AI UI present', rt, await evaluate("document.querySelector('#rent-transfer-hint').textContent.slice(0,40)"));
  await screenshot('handoff_rent_transfer_form');
  // group v7 market form AI UI
  await evaluate("setMode('workflow')");
  await waitSelector('#workflow-kind');
  await evaluate("(()=>{const s=document.querySelector('#workflow-kind');s.value='group-v7-market';s.dispatchEvent(new Event('change'));})()");
  await waitSelector('#v7-plan-btn', 30000);
  console.log('market AI UI present', await evaluate("!!document.querySelector('#v7-ai-plan-btn')"));
  await click('#v7-plan-btn');
  await waitSelector('#v7-plan #plan-confirm', 60000);
  console.log('market plan warnings shown', (await evaluate("document.querySelector('#v7-plan').textContent")).includes('探索性候选'));
  await screenshot('handoff_market_plan');
  console.log('BROWSER OK');
} catch (e) {
  console.error('BROWSER FAIL', e);
  try { await screenshot('handoff_browser_failure'); } catch (_) {}
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch (_) {}
  chrome.kill();
  await sleep(1000);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}
