/* 智析鹏城 · 平台分析报告（数据驱动问答；无预设结论） */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtTime = (s) => String(s || '').replace('T', ' ').slice(0, 16);
  const DEFAULT_Q = '先给我一个平台数据概览';
  const OFFICIAL_LEAD = '报告由平台<b>当前数据</b>即时读取、计算并整理。你可以换问题、换范围、换样本门槛；数据更新后会自动重新分析。';
  const RUN_LEAD = '报告读取<b>指定工作流运行</b>的真实成果，自动继承该次执行的区域、尺度与参数；不混用正式研究成果，问题与自由问答仅作记录。';
  const state = { meta: null, report: null, sig: null, busy: false, order: [], runId: '', runs: [] };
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

  async function postJSON(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

  function setSource(mode) {
    const run = mode === 'run';
    $('#reportSource').value = run ? 'run' : 'official';
    $('#askTitle').hidden = run;
    $('#askTitleRun').hidden = !run;
    $('#reportAskLead').innerHTML = run ? RUN_LEAD : OFFICIAL_LEAD;
    $('.rpt-ask').classList.toggle('rpt-ask-compact', run);
    $('#reportConfig').hidden = run;
    $('#reportRunPick').hidden = !run;
    $('#reportRunParams').hidden = !run;
    $('#reportRunNote').hidden = !run;
    ['#reportForm .rpt-q-label', '#reportForm .rpt-q-row', '#suggestChips', '#reportForm .rpt-opts', '.rpt-auto'].forEach((s) => {
      const el = $(s);
      if (el) el.hidden = run;
    });
    $$('#reportForm select, #reportForm textarea, #reportForm button').forEach((el) => { el.disabled = run; });
    if (run) {
      $('#autoRefresh').checked = false;
      $('#reportRunNote').textContent = '指定运行模式关闭正式数据签名自动刷新；报告参数继承本次运行，冲突控件已禁用。';
      if (!state.runId && state.runs.length) state.runId = state.runs[0].run_id;
    } else {
      state.runId = '';
    }
    showRunParams();
  }

  function showRunParams() {
    const box = $('#reportRunParamsBody');
    if (!box) return;
    const r = state.runs.find((x) => x.run_id === state.runId);
    if (!r) { box.innerHTML = ''; $('#pinRunBtn').disabled = true; return; }
    const p = r.parameters || {};
    const rows = [
      ['研究对象', (r.dataset_labels || r.datasets || []).join(' / ')],
      ['研究区域', r.region_label || p.region || '—'],
      ['格网尺度', `${r.scale_m || p.scale_m || '—'} 米`],
      ['样本门槛 n', p.min_n ?? '—'],
      ['空间权重', p.knn_k ? `KNN k=${p.knn_k}` : (p.weights || '—')],
      ['显著性检验', p.alpha != null ? `Gi* ${p.gi_test === 'normal_two_sided' ? '双侧正态' : (p.gi_test || '—')}；α = ${p.alpha}；${p.fdr || 'BH'}；Moran 置换 ${p.moran_permutations ?? '—'} 次` : '—'],
      ['执行时间', fmtTime(r.finished_time || r.finished_at)],
      ['保留状态', r.pinned ? '已固定保留' : (r.protected ? `受保护（${r.reason || '运行管理保护'}）` : '普通运行（按最近五次策略清理）')]
    ];
    box.innerHTML = '<table><tbody>' + rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('') + '</tbody></table>';
    $('#pinRunBtn').disabled = false;
    $('#pinRunBtn').textContent = r.pinned ? '已固定保留' : '固定保留本次成果';
  }

  async function loadRuns(preferred = '') {
    state.runs = await getJSON('/api/composite/report/runs');
    const sel = $('#reportRunSelect');
    sel.innerHTML = state.runs.length
      ? state.runs.map((r) => `<option value="${esc(r.run_id)}">${esc(r.display_label)}</option>`).join('')
      : '<option value="">暂无可用的成功全流程运行</option>';
    const pick = preferred && state.runs.some((r) => r.run_id === preferred) ? preferred : (state.runs[0]?.run_id || '');
    state.runId = pick;
    if (pick) sel.value = pick;
    showRunParams();
    return state.runs;
  }

  function params() {
    const p = new URLSearchParams();
    if ($('#reportSource').value === 'run') {
      p.set('run_id', state.runId || '');
      return p;
    }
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
    return `<figure class="rpt-fig"><img src="${esc(f.url)}" alt="${esc(f.caption || '平台图件')}"><figcaption>${esc(f.caption || '')}</figcaption></figure>`;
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
    const runMode = $('#reportSource').value === 'run' && !!state.runId;
    const runTag = runMode ? state.runId.slice(0, 8) : '';
    const q = rep.interpretation?.question || '平台数据概览';
    const interp = rep.interpretation || {};
    const chips = [];
    if (interp.topic_labels?.length) chips.push(`<span class="lead">读取：${esc(interp.topic_labels.join(' / '))}</span>`);
    chips.push(`<span>${esc(interp.area || '深圳全市')}</span>`);
    chips.push(`<span>n ≥ ${esc(interp.n || 1)}</span>`);
    if (interp.rent_type) chips.push(`<span>${esc({ commercial: '商铺', office: '办公', residential: '住宅' }[interp.rent_type] || interp.rent_type)}</span>`);
    chips.push(`<span>数据签名 ${esc(rep.data?.signature || '—')}</span>`);
    chips.push(`<span>生成 ${esc(fmtTime(rep.generated_at))}</span>`);
    if (runMode) chips.push(`<span>运行 ${esc(runTag)}</span>`);
    const toc = rep.sections.map((s, i) => `<a href="#sec-${esc(s.id)}">${String(i + 1).padStart(2, '0')} ${esc(s.title)}</a>`).join('');
    const kpis = (rep.key_metrics || []).slice(0, 4).map((m) => `<div class="rpt-kpi"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`).join('');
    const srcRows = (rep.data?.sources || []).map((s) => `<tr><td>${esc(s.label)}</td><td>${esc(s.rows ?? '—')}</td><td>${esc(fmtTime(s.modified))}</td></tr>`).join('');
    const impRows = (rep.data?.imports || []).map((x) => `<tr><td>${esc(x.label)}</td><td>${esc(x.rent_type)}</td><td>${esc(x.valid_count)}</td><td>${esc(x.period)}</td></tr>`).join('');
    const fq = (rep.further_questions || []).map((x) => `<button type="button" data-ask="${esc(x)}">${esc(x)} →</button>`).join('');
    // 指定运行首屏只能引用本次运行的图件，绝不回退到正式大屏素材
    const runPrefix = runMode ? `/runs/${state.runId}/` : '';
    const runFigs = runMode ? (rep.sections || []).flatMap((s) => s.figures || []).filter((f) => String(f.url || '').startsWith(runPrefix)) : [];
    const heroVisual = runFigs.length
      ? `<figure class="rpt-hero-figure" aria-label="本次运行图件">
           <div class="rpt-hero-figure-top"><span class="rpt-hero-fig-tag">FIG. 00</span><span class="rpt-hero-fig-name">${esc(runFigs[0].caption || '本次运行图件')}</span><span class="rpt-hero-fig-period">${esc(runTag)}</span></div>
           <div class="rpt-hero-map-wrap"><img src="${esc(runFigs[0].url)}" alt="${esc(runFigs[0].caption || '本次运行图件')}"></div>
           <figcaption>${esc(runFigs[0].caption || '')} · 来源：本次运行 ${esc(runTag)}</figcaption>
         </figure>`
      : `<div class="rpt-hero-metrics" aria-label="本次运行真实指标">
           ${(rep.key_metrics || []).map((m) => `<div class="rpt-hero-metric"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`).join('')}
         </div>`;
    const runHero = runMode ? `
      <section class="rpt-hero" aria-label="本次运行成果概览">
        <div class="rpt-hero-copy">
          <p class="rpt-hero-eyebrow">SPECIFIED RUN <span>/</span> ${esc(runTag)}</p>
          <h1>${esc(rep.title || '指定运行成果 · 综合分析报告')}</h1>
          ${rep.abstract?.length ? `<div class="rpt-hero-thesis"><ul>${rep.abstract.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
          <div class="rpt-hero-actions"><a class="rpt-hero-btn" href="#sec-${esc(rep.sections?.[0]?.id || 'source')}">开始阅读 <span aria-hidden="true">↓</span></a></div>
        </div>
        ${heroVisual}
      </section>` : '';
    const headHTML = runMode ? `
      <header class="rpt-doc-head rpt-hero-head">
        <div class="rpt-doc-brand"><span>指定运行成果 · 综合分析报告</span><span>RUN ${esc(runTag)} · DATA-DRIVEN</span></div>
        <div class="rpt-meta">${chips.join('')}</div>
        <div class="rpt-print-note">本报告仅由指定运行的成果文件计算生成；问题文本仅作研究记录，不接入自由问答。</div>
      </header>` : `
      <header class="rpt-doc-head">
        <div class="rpt-doc-brand"><span>智析鹏城 · 平台分析报告</span><span>PLATFORM ANALYSIS · DATA-DRIVEN</span></div>
        <h1 class="rpt-doc-title">${esc(rep.title || '平台分析报告')}</h1>
        <p class="rpt-doc-sub">${esc(rep.subtitle || '深圳城市功能空间格局分析平台 · 综合分析')} · 按你的问题从当前数据即时整理</p>
        <div class="rpt-question"><div><small>本次提问</small><p>${esc(q)}</p></div></div>
        <div class="rpt-meta">${chips.join('')}</div>
        <div class="rpt-print-note">本报告由平台当前数据表计算生成；表格、指标与图件均可追溯到平台数据。数据变化后会自动重新分析。</div>
      </header>`;
    $('#reportPaper').innerHTML = `${runHero}${headHTML}
      ${!runMode && rep.abstract?.length ? `<section class="rpt-abstract"><h2>本次回答要点</h2><ul>${rep.abstract.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
      ${!runMode && kpis ? `<div class="rpt-kpis">${kpis}</div>` : ''}
      <nav class="rpt-toc" aria-label="报告章节">${toc}</nav>
      ${rep.sections.map(sectionHTML).join('')}
      <section class="rpt-limits"><h2>方法边界与读法</h2><ul>${(rep.limitations || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>
      ${fq ? `<section class="rpt-ask-more"><h2>可以继续追问</h2><div class="rpt-fq">${fq}</div></section>` : ''}
      <section class="rpt-data"><h2>数据来源与本次读取</h2>
        <details open><summary>读取的数据表（${(rep.data?.sources || []).length}）</summary><div class="rpt-table-wrap"><table><thead><tr><th>数据</th><th>行数</th><th>更新时间</th></tr></thead><tbody>${srcRows}</tbody></table></div></details>
        ${impRows ? `<details open><summary>用户导入数据集（${rep.data.imports.length}）</summary><div class="rpt-table-wrap"><table><thead><tr><th>名称</th><th>类型</th><th>有效记录</th><th>时期</th></tr></thead><tbody>${impRows}</tbody></table></div></details>` : ''}
        <p>${esc(rep.data?.note || '')}</p>
        <p class="rpt-sig">data-signature: ${esc(rep.data?.signature || '—')} · generated: ${esc(rep.generated_at)}</p>
      </section>`;
    $('#reportPaper').setAttribute('aria-busy', 'false');
    document.title = `${q} · 平台分析报告`;
    window.CompositeReportMotion?.init();
    return rep;
  }

  function renderError(err) {
    window.CompositeReportMotion?.destroy();
    const extra = state.runId ? '<br><small>指定运行成果不存在或已失效时不会回退到平台正式研究成果；可在下拉框改选其他运行，或返回平台正式研究成果。</small>' : '<br><small>请确认本地平台服务正在运行，或点击「重新读取」。</small>';
    $('#reportPaper').innerHTML = `<div class="rpt-error"><strong>报告暂未生成。</strong><br>${esc(err.message || err)}${extra}</div>`;
    $('#reportPaper').setAttribute('aria-busy', 'false');
  }

  async function generate({ auto = false } = {}) {
    if (state.busy) return;
    const p = params();
    if ($('#reportSource').value === 'run' && !state.runId) {
      state.report = null;
      renderError(new Error('请选择成功完成的全流程研究'));
      return;
    }
    setBusy(true);
    setStatus(auto ? '检测到数据更新，正在按当前数据重新分析…' : (state.runId ? '正在读取指定运行成果…' : '正在读取当前数据并计算…'), 'busy');
    if (!state.report) $('#reportPaper').innerHTML = `<div class="rpt-loading"><span class="rpt-spinner" aria-hidden="true"></span><p>正在读取并生成报告…</p></div>`;
    try {
      const rep = await getJSON(`/api/composite/report?${p.toString()}`);
      renderReport(rep);
      state.sig = rep.data?.signature || null;
      state.lastQuestion = p.get('q');
      const u = new URL(location.href);
      if (state.runId) {
        u.search = `run_id=${encodeURIComponent(state.runId)}`;
      } else {
        u.search = p.toString();
      }
      history.replaceState(null, '', u);
      setStatus(`${auto ? '数据更新 · 已自动重新分析' : '已生成'} · ${fmtTime(rep.generated_at)} · ${rep.sections.length} 个章节 · 数据签名 ${state.sig || '—'}`);
      if (!state.meta) loadMeta().catch(() => {});
      await loadMeta().catch(() => {});
    } catch (e) {
      console.error('[report]', e);
      state.report = null;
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
    if (state.runId || !$('#autoRefresh').checked || state.busy || !state.report) return;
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
    a.download = `${state.runId ? `运行成果报告_${state.runId.slice(0, 8)}` : '平台分析报告'}_${stamp}.md`;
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
    $('#reportSource').addEventListener('change', async (e) => {
      const run = e.target.value === 'run';
      setSource(e.target.value);
      if (run) {
        try { await loadRuns(); } catch (err) { setStatus('运行列表读取失败：' + (err.message || err), 'stale'); }
        await generate();
      } else {
        await generate();
      }
    });
    $('#reportRunSelect').addEventListener('change', async (e) => { state.runId = e.target.value; showRunParams(); await generate(); });
    $('#backOfficialBtn').addEventListener('click', async () => { setSource('official'); await generate(); });
    $('#pinRunBtn').addEventListener('click', async () => {
      if (!state.runId) return;
      try {
        const r = state.runs.find((x) => x.run_id === state.runId);
        await postJSON('/api/runs/pin', { run_id: state.runId, pinned: !(r && r.pinned) });
        await loadRuns(state.runId);
        setStatus(r && r.pinned ? '已取消固定保留' : '本次成果已固定保留，不会被自动清理');
      } catch (err) { setStatus('固定保留失败：' + (err.message || err), 'stale'); }
    });
    const u = new URL(location.href);
    const urlRun = (u.searchParams.get('run_id') || '').trim();
    try {
      const m = await loadMeta();
      if (!urlRun) {
        $('#reportQuestion').value = u.searchParams.get('q') || DEFAULT_Q;
        if (u.searchParams.get('topic')) $('#reportTopic').value = u.searchParams.get('topic');
        if (u.searchParams.get('area')) $('#reportArea').value = u.searchParams.get('area');
        if (u.searchParams.get('n')) $('#reportN').value = u.searchParams.get('n');
        if (u.searchParams.get('rent')) $('#reportRent').value = u.searchParams.get('rent');
        setStatus(`已连接平台数据 · 数据签名 ${m.data_signature || '—'} · 每 12 秒检查数据更新`);
      }
    } catch (e) {
      setStatus('平台数据连接失败：' + (e.message || e), 'stale');
    }
    if (urlRun) {
      setSource('run');
      try {
        await loadRuns(urlRun);
        if (state.runId !== urlRun) {
          state.runId = urlRun;   // 保留 URL 中的无效/已删除 run_id，交由后端明确报错，不静默回退
          $('#reportRunSelect').value = '';
          showRunParams();
        }
      } catch (err) {
        state.runId = urlRun;
        setStatus('运行列表读取失败：' + (err.message || err), 'stale');
      }
    } else {
      setSource('official');
    }
    await generate();
    setInterval(checkFreshness, 12000);
    window.addEventListener('beforeprint', () => { $$('.rpt-ask,.rpt-bar,.rpt-foot').forEach((x) => x.setAttribute('aria-hidden', 'true')); });
    window.addEventListener('afterprint', () => { $$('.rpt-ask,.rpt-bar,.rpt-foot').forEach((x) => x.removeAttribute('aria-hidden')); });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
