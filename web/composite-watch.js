/* 平台数据更新监测：数据签名变化时提示按最新数据生成平台分析报告 */
(() => {
  const bar = document.getElementById('dataWatch');
  if (!bar) return;
  let signature = null;
  let dismissed = null;
  let busy = false;
  const text = document.getElementById('dataWatchText');
  const close = document.getElementById('dataWatchClose');
  if (close) close.addEventListener('click', () => { bar.hidden = true; dismissed = signature; });

  async function read() {
    const r = await fetch('/api/composite/report/meta', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const m = await read();
      if (!m || !m.data_signature) return;
      if (!signature) { signature = m.data_signature; return; }
      if (m.data_signature !== signature) {
        signature = m.data_signature;
        if (dismissed === signature) return;
        const when = (m.generated_at || '').replace('T', ' ').slice(0, 16);
        if (text) text.textContent = `检测到平台数据有更新（${when}，数据签名 ${signature}）· 当前大屏为基准口径快照，平台分析报告会按最新数据重新读取并计算。`;
        bar.hidden = false;
      }
    } catch (_) { /* 离线时静默，不打断阅读 */ }
    finally { busy = false; }
  }
  document.addEventListener('DOMContentLoaded', () => {
    tick();
    setInterval(tick, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  });
})();
