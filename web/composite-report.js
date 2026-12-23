/* 智析鹏城 · 平台分析报告（数据驱动问答；无预设结论） */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (s) => String(s || '').replace('T', ' ').slice(0, 16);
  const DEFAULT_Q = '先给我一个平台数据概览';
  const state = { meta: null, report: null, sig: null, busy: false, order: [] };
  let metaFilled = false;

  function setStatus(text, tone = '') {
    const el = $('#reportStatus');
    if (el) el.classList.toggle('is-busy', tone === 'busy'), el.classList.toggle('is-stale', tone === 'stale');
    const t = $('#reportStatusText');
    if (t) t.textContent = text;
  }

  function setBusy(on) {
    state.busy = on;
    const b = $('#generateBtn');
    if (b) { b.disabled = on; b.textContent = on ? '正在分析…' : '生成分析报告'; }
    $('#refreshBtn') && ($('#refreshBtn').disabled = on);
    const p = $('#reportPaper');
    if (p) p.setAttribute('aria-busy', String(on));
  }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    let d = null;
    try { d = await r.json(); } catch (_) {}
    if (!r.ok || !d || d.ok === false) throw new Error((d && d.error) || `请求失败（HTTP ${r.status}）`);
    return d;
  }

  function fillMeta(m) {
    state.meta = m;
    if (metaFilled) return;
    metaFilled = true;
    const topic = $('#reportTopic');
    if (topic && m.available_topics) topic.innerHTML = `<option value="auto">自动识别问题</option>` + m.available_topics.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join('');
    const area = $('#reportArea');
    if (area && m.districts) area.innerHTML = `<option value="">深圳全市</option>` + m.districts.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    const chips = $('#suggestChips');
    if (chips && m.suggested_questions) chips.innerHTML = m.suggested_questions.map((q) => `<button class="rpt-chip" type="button" data-ask="${esc(q)}">${esc(q)}</button>`).join('');
    if (m.n_options) $('#reportN').innerHTML = m.n_options.map((v) => `<option value="${v}"${v === 1 ? ' selected' : ''}>n ≥ ${v}${v === 1 ? '（默认）' : ''}</option>`).join('');
    if (m.rent_types) $('#reportRent').innerHTML = `<option value="">三类一起看</option>` + m.rent_types.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('');
  }

  function params() {
    const p = new URLSearchParams();
    p.set('q', $('#reportQuestion').value.trim());
    p.set('topic', $('#reportTopic').value);
    const area = $('#reportArea').value, n = $('#reportN').value, rent = $('#reportRent').value;
    if (area) p.set('area', area);
    if (n) p.set('n', n);
    if (rent) p.set('rent', rent);
    return p;
  }

  function tableHTML(t) {
    if (!t || !t.columns || !t.rows) return '';
    const rows = t.rows.slice(0, 80);
    return `<div class="rpt-table-wrap"><div class="rpt-table-cap">${esc(t.caption || '')}</div><table><thead><tr>${t.columns.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>${t.note ? `<div class="rpt-table-note">${esc(t.note)}</div>` : ''}</div>`;
  }
  function figHTML(f) {
    return `<figure class="rpt-fig"><img src="${esc(f.url)}" alt="${esc(f.caption || '平台图件')}" loading="lazy"><figcaption>${esc(f.caption || '')}</figcaption></figure>`;
  }

  function sectionHTML(s, i) {
    const metrics = (s.metrics || []).length ? `<div class="rpt-sec-metrics">${s.metrics.map((m) => `<div class="rpt-sm"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`).join('')}</div>` : '';
    const tables = (s.tables || []).map(tableHTML).join('');
    const figs = (s.figures || []).length ? `<div class="rpt-figs">${s.figures.map(figHTML).join('')}</div>` : '';
    return `<section class="rpt-sec" id="sec-${esc(s.id)}">
      <div class="rpt-sec-head"><span class="rpt-sec-no">${String(i + 1).padStart(2, '0')}</span><div>${s.kicker ? `<span class="rpt-sec-kicker">${esc(s.kicker)}</span>` : ''}<h2>${esc(s.title)}</h2></div></div>
      ${s.lead ? `<p class="rpt-sec-lead">${esc(s.lead)}</p>` : ''}
      ${(s.paragraphs || []).map((p) => `<p class="rpt-p">${esc(p)}</p>`).join('')}
      ${metrics}${tables}${figs}
    </section>`;
  }

  function renderReport(rep) {
    state.report = rep;
    const q = rep.interpretation?.question || '平台数据概览';
    const interp = rep.interpretation || {};
    const chips = [];
    if (interp.topic_labels?.length) chips.push(`<span class="lead">读取：${esc(interp.topic_labels.join(' / '))}</span>`);
    chips.push(`<span>${esc(interp.area || '深圳全市')}</span>`);
    chips.push(`<span>n ≥ ${esc(interp.n || 1)}</span>`);
    if (interp.rent_type) chips.push(`<span>${esc({ commercial: '商铺', office: '办公', residential: '住宅' }[interp.rent_type] || interp.rent_type)}</span>`);
    chips.push(`<span>数据签名 ${esc(rep.data?.signature || '—')}</span>`);
    chips.push(`<span>生成 ${esc(fmtTime(rep.generated_at))}</span>`);
    const toc = rep.sections.map((s, i) => `<a href="#sec-${esc(s.id)}">${String(i + 1).padStart(2, '0')} ${esc(s.title)}</a>`).join('');
    const kpis = (rep.key_metrics || []).slice(0, 4).map((m) => `<div class="rpt-kpi"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`).join('');
    const srcRows = (rep.data?.sources || []).map((s) => `<tr><td>${esc(s.label)}</td><td>${esc(s.rows ?? '—')}</td><td>${esc(fmtTime(s.modified))}</td></tr>`).join('');
    const impRows = (rep.data?.imports || []).map((x) => `<tr><td>${esc(x.label)}</td><td>${esc(x.rent_type)}</td><td>${esc(x.valid_count)}</td><td>${esc(x.period)}</td></tr>`).join('');
    const fq = (rep.further_questions || []).map((x) => `<button type="button" data-ask="${esc(x)}">${esc(x)} →</button>`).join('');
    $('#reportPaper').innerHTML = `
      <header class="rpt-doc-head">
        <div class="rpt-doc-brand"><span>智析鹏城 · 平台分析报告</span><span>PLATFORM ANALYSIS · DATA-DRIVEN</span></div>
        <h1 class="rpt-doc-title">${esc(rep.title || '平台分析报告')}</h1>
        <p class="rpt-doc-sub">${esc(rep.subtitle || '深圳城市功能空间格局分析平台 · 综合分析')} · 按你的问题从当前数据即时整理</p>
        <div class="rpt-question"><div><small>本次提问</small><p>${esc(q)}</p></div></div>
        <div class="rpt-meta">${chips.join('')}</div>
        <div class="rpt-print-note">本报告由平台当前数据表计算生成；表格、指标与图件均可追溯到平台数据。数据变化后会自动重新分析。</div>
      </header>
      ${rep.abstract?.length ? `<section class="rpt-abstract"><h2>本次回答要点</h2><ul>${rep.abstract.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
      ${kpis ? `<div class="rpt-kpis">${kpis}</div>` : ''}
      <nav class="rpt-toc" aria-label="报告章节">${toc}</nav>
      ${rep.sections.map(sectionHTML).join('')}
      <section class="rpt-limits"><h2>方法边界与读法</h2><ul>${(rep.limitations || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>
      <section class="rpt-ask-more"><h2>可以继续追问</h2><div class="rpt-fq">${fq}</div></section>
      <section class="rpt-data"><h2>数据来源与本次读取</h2>
        <details open><summary>读取的数据表（${(rep.data?.sources || []).length}）</summary><div class="rpt-table-wrap"><table><thead><tr><th>数据</th><th>行数</th><th>更新时间</th></tr></thead><tbody>${srcRows}</tbody></table></div></details>
        ${impRows ? `<details open><summary>用户导入数据集（${rep.data.imports.length}）</summary><div class="rpt-table-wrap"><table><thead><tr><th>名称</th><th>类型</th><th>有效记录</th><th>时期</th></tr></thead><tbody>${impRows}</tbody></table></div></details>` : ''}
        <p>${esc(rep.data?.note || '')}</p>
        <p class="rpt-sig">data-signature: ${esc(rep.data?.signature || '—')} · generated: ${esc(rep.generated_at)}</p>
      </section>`;
    $('#reportPaper').setAttribute('aria-busy', 'false');
    document.title = `${q} · 平台分析报告`;
    return rep;
  }

  function renderError(err) {
    $('#reportPaper').innerHTML = `<div class="rpt-error"><strong>报告暂未生成。</strong><br>${esc(err.message || err)}<br><small>请确认本地平台服务正在运行，或点击「重新读取」。</small></div>`;
    $('#reportPaper').setAttribute('aria-busy', 'false');
  }

  async function generate({ auto = false } = {}) {
    if (state.busy) return;
    const p = params();
    setBusy(true);
    setStatus(auto ? '检测到数据更新，正在按当前数据重新分析…' : '正在读取当前数据并计算…', 'busy');
    if (!state.report) $('#reportPaper').innerHTML = `<div class="rpt-loading"><span class="rpt-spinner" aria-hidden="true"></span><p>正在读取平台数据并生成报告…</p></div>`;
    try {
      const rep = await getJSON(`/api/composite/report?${p.toString()}`);
      renderReport(rep);
      state.sig = rep.data?.signature || null;
      state.lastQuestion = p.get('q');
      const u = new URL(location.href);
      u.search = p.toString();
      history.replaceState(null, '', u);
      setStatus(`${auto ? '数据更新 · 已自动重新分析' : '已生成'} · ${fmtTime(rep.generated_at)} · ${rep.sections.length} 个章节 · 数据签名 ${state.sig || '—'}`);
      if (!state.meta) loadMeta().catch(() => {});
      await loadMeta().catch(() => {});
    } catch (e) {
      console.error('[report]', e);
      renderError(e);
      setStatus('生成失败：' + (e.message || e), 'stale');
    } finally {
      setBusy(false);
    }
  }

  async function loadMeta() {
    const m = await getJSON('/api/composite/report/meta');
    fillMeta(m);
    return m;
  }

  async function checkFreshness() {
    if (!$('#autoRefresh').checked || state.busy || !state.report) return;
    try {
      const m = await getJSON('/api/composite/report/meta');
      if (m.data_signature && m.data_signature !== state.sig) {
        setStatus('检测到平台数据有更新，正在重新分析…', 'busy');
        await generate({ auto: true });
      }
    } catch (_) { /* 不打断阅读 */ }
  }

  function downloadMarkdown() {
    if (!state.report) return;
    const blob = new Blob([state.report.markdown || ''], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
    a.href = URL.createObjectURL(blob);
    a.download = `平台分析报告_${stamp}.md`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  function ask(text) {
    $('#reportQuestion').value = text;
    $('#reportQuestion').focus();
    generate();
  }

  async function init() {
    $('#reportForm').addEventListener('submit', (e) => { e.preventDefault(); generate(); });
    $('#refreshBtn').addEventListener('click', () => generate());
    $('#printBtn').addEventListener('click', () => window.print());
    $('#mdBtn').addEventListener('click', downloadMarkdown);
    $('#suggestChips').addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (b) ask(b.dataset.ask); });
    $('#reportPaper').addEventListener('click', (e) => { const b = e.target.closest('[data-ask]'); if (b) { ask(b.dataset.ask); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
    try {
      const m = await loadMeta();
      const u = new URL(location.href);
      $('#reportQuestion').value = u.searchParams.get('q') || DEFAULT_Q;
      if (u.searchParams.get('topic')) $('#reportTopic').value = u.searchParams.get('topic');
      if (u.searchParams.get('area')) $('#reportArea').value = u.searchParams.get('area');
      if (u.searchParams.get('n')) $('#reportN').value = u.searchParams.get('n');
      if (u.searchParams.get('rent')) $('#reportRent').value = u.searchParams.get('rent');
      setStatus(`已连接平台数据 · 数据签名 ${m.data_signature || '—'} · 每 12 秒检查数据更新`);
    } catch (e) {
      setStatus('平台数据连接失败：' + (e.message || e), 'stale');
    }
    await generate();
    setInterval(checkFreshness, 12000);
    window.addEventListener('beforeprint', () => { $$('.rpt-ask,.rpt-bar,.rpt-foot').forEach((x) => x.setAttribute('aria-hidden', 'true')); });
    window.addEventListener('afterprint', () => { $$('.rpt-ask,.rpt-bar,.rpt-foot').forEach((x) => x.removeAttribute('aria-hidden')); });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
