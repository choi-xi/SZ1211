/* ==========================================================================
   智析鹏城 · 综合分析大屏交互与自绘可视化
   No external dependencies. Data embedded from platform composite tables;
   gallery + artifact library are read live from /api/group-results.
   ========================================================================== */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pad2 = (n) => String(n).padStart(2, '0');
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt3 = (v) => (v < 0 ? '−' : '') + Math.abs(v).toFixed(3).replace(/^0/, '');
  const wan = (n) => (n / 10000).toFixed(1);
  const debounce = (fn, ms) => { let t = 0; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; };

  const COL = {
    ink: '#eff2e9', ink2: '#b7c9c9', ink3: '#8aa1a4',
    gold: '#ecbd7d', gold2: '#f6d5a3', goldMute: '#b99b6f',
    teal: '#67c8b5', clay: '#e27e5e', blue: '#7fb2e8',
    comm: '#d9a064', off: '#7fb2e8', res: '#67c4ab'
  };

  /* ------------------------------------------------------------------------
     Embedded data (from report tables; values rounded only at display time)
     ------------------------------------------------------------------------ */
  const SERIES = [
    { key: 'commercial', name: '商业', color: COL.comm, light: '#f0c08b' },
    { key: 'office', name: '办公', color: COL.off, light: '#a9cbf3' },
    { key: 'residential', name: '住宅', color: COL.res, light: '#8ddbc9' }
  ];

  const MORAN = [
    { label: '250 m', commercial: 0.174, office: 0.559, residential: 0.520, n: { commercial: 660, office: 572, residential: 2326 } },
    { label: '500 m', commercial: 0.196, office: 0.540, residential: 0.527, n: { commercial: 526, office: 439, residential: 1431 } },
    { label: '1 km', commercial: 0.195, office: 0.593, residential: 0.563, n: { commercial: 337, office: 286, residential: 680 } },
    { label: '2 km', commercial: 0.196, office: 0.638, residential: 0.565, n: { commercial: 180, office: 155, residential: 292 } }
  ];

  const OVERLAP = [
    { pair: 'office-residential', label: '办公 — 住宅', short: '办住', j: 0.13279132791327913, exp: 0.049818840579710144, lift: 2.4702479338842975, p: 0.0001, inter: 49, union: 369, nA: 110, nB: 308 },
    { pair: 'commercial-office', label: '商业 — 办公', short: '商办', j: 0.07547169811320754, exp: 0.023514322359982895, lift: 3.0545454545454547, p: 0.0005, inter: 12, union: 159, nA: 61, nB: 110 },
    { pair: 'commercial-residential', label: '商业 — 住宅', short: '商住', j: 0.06956521739130435, exp: 0.030726256983240222, lift: 2.1818181818181817, p: 0.0001, inter: 24, union: 345, nA: 61, nB: 308 }
  ];

  const HOURLY = {
    commercial: [0.095, 0.074, 0.052, 0.087, 0.091, 0.057, 0.039, 0.146, 0.262, 0.258, 0.294, 0.288, 0.266, 0.262, 0.285, 0.312, 0.283, 0.275, 0.283, 0.24, 0.191, 0.164, 0.145, 0.124],
    office: [-0.012, 0.005, -0.012, -0.029, -0.018, 0.001, 0.045, 0.086, 0.226, 0.301, 0.343, 0.324, 0.343, 0.329, 0.332, 0.338, 0.317, 0.292, 0.24, 0.235, 0.18, 0.119, 0.088, 0.043],
    residential: [-0.108, -0.127, -0.118, -0.115, -0.105, -0.098, -0.094, -0.048, 0.09, 0.09, 0.089, 0.096, 0.08, 0.064, 0.089, 0.099, 0.095, 0.072, 0.048, 0.026, -0.008, -0.03, -0.062, -0.094]
  };

  const DAILY = [
    { date: '2024-06-14', weekday: '周五', weekend: false, points: 1605124, peakHour: 18, peakPoints: 112982 },
    { date: '2024-06-15', weekday: '周六', weekend: true, points: 1316338, peakHour: 12, peakPoints: 87982 },
    { date: '2024-06-16', weekday: '周日', weekend: true, points: 1222205, peakHour: 18, peakPoints: 86052 },
    { date: '2024-06-17', weekday: '周一', weekend: false, points: 1419120, peakHour: 18, peakPoints: 103763 },
    { date: '2024-06-18', weekday: '周二', weekend: false, points: 1595751, peakHour: 18, peakPoints: 112947 },
    { date: '2024-06-19', weekday: '周三', weekend: false, points: 1594838, peakHour: 18, peakPoints: 109114 },
    { date: '2024-06-20', weekday: '周四', weekend: false, points: 1574560, peakHour: 18, peakPoints: 109882 }
  ];

  const SIGNAL_DAYS = [
    { date: '2024-06-14', weekday: '周五', points: 1605124, cells: 2568, layer: '/group-results/composite/layers/signal_daily_20240614.geojson', centroid: [114.03086, 22.66533], shift: 0 },
    { date: '2024-06-15', weekday: '周六', points: 1316338, cells: 2540, layer: '/group-results/composite/layers/signal_daily_20240615.geojson', centroid: [114.03438, 22.66958], shift: 0.59 },
    { date: '2024-06-16', weekday: '周日', points: 1222205, cells: 2369, layer: '/group-results/composite/layers/signal_daily_20240616.geojson', centroid: [114.03404, 22.6648], shift: 0.53 },
    { date: '2024-06-17', weekday: '周一', points: 1419120, cells: 2379, layer: '/group-results/composite/layers/signal_daily_20240617.geojson', centroid: [114.02741, 22.66359], shift: 0.69 },
    { date: '2024-06-18', weekday: '周二', points: 1595751, cells: 2569, layer: '/group-results/composite/layers/signal_daily_20240618.geojson', centroid: [114.02858, 22.6658], shift: 0.27 },
    { date: '2024-06-19', weekday: '周三', points: 1594838, cells: 2600, layer: '/group-results/composite/layers/signal_daily_20240619.geojson', centroid: [114.02854, 22.66664], shift: 0.09 },
    { date: '2024-06-20', weekday: '周四', points: 1574560, cells: 2569, layer: '/group-results/composite/layers/signal_daily_20240620.geojson', centroid: [114.02766, 22.6675], shift: 0.13 }
  ].map((d, i) => ({ ...d, weekend: DAILY[i].weekend, peakHour: DAILY[i].peakHour, peakPoints: DAILY[i].peakPoints }));

  const LANDUSE = [
    { scope: '全部 1km 单元', type: 'commercial', n: 340, rho: 0.369, p: 2.150464728027885e-12 },
    { scope: '持续建设用地', type: 'commercial', n: 260, rho: 0.335, p: 2.972734140093846e-08 },
    { scope: '新增建设用地', type: 'commercial', n: 47, rho: 0.394, p: 0.0060799907237318665 },
    { scope: '持续非建设用地', type: 'commercial', n: 33, rho: 0.459, p: 0.007249103973983594 },
    { scope: '全部 1km 单元', type: 'office', n: 282, rho: 0.368, p: 1.815668830662326e-10 },
    { scope: '持续建设用地', type: 'office', n: 195, rho: 0.317, p: 6.38472911453834e-06 },
    { scope: '新增建设用地', type: 'office', n: 65, rho: 0.447, p: 0.00018666966094809162 },
    { scope: '持续非建设用地', type: 'office', n: 22, rho: 0.206, p: 0.35733351819901793 },
    { scope: '全部 1km 单元', type: 'residential', n: 665, rho: 0.203, p: 1.264860919696907e-07 },
    { scope: '持续建设用地', type: 'residential', n: 416, rho: 0.272, p: 1.7180157413161495e-08 },
    { scope: '新增建设用地', type: 'residential', n: 138, rho: 0.233, p: 0.005921033890843002 },
    { scope: '持续非建设用地', type: 'residential', n: 111, rho: -0.153, p: 0.10959356559598471 }
  ];

  const SCOPE_ORDER = [
    { key: '全部 1km 单元', label: '全部 1 km 单元', units: 737 },
    { key: '持续建设用地', label: '持续建设用地', units: 446 },
    { key: '新增建设用地', label: '新增建设用地', units: 166 },
    { key: '持续非建设用地', label: '持续非建设用地', units: 125 }
  ];

  const BUILT = [
    { key: 'metro', label: '地铁 1.5 km', vals: { commercial: 0.391, office: 0.603, residential: 0.474 } },
    { key: 'road', label: '路网密度', vals: { commercial: 0.345, office: 0.467, residential: 0.394 } },
    { key: 'green', label: '绿地占比', vals: { commercial: 0.103, office: 0.213, residential: 0.350 } }
  ];

  const TYPE_LABELS = { image: '图件', csv: '数据表', geojson: '空间图层', json: 'JSON 摘要' };
  const TYPE_ORDER = ['image', 'csv', 'geojson', 'json'];

  /* ------------------------------------------------------------------------
     Responsive chart helpers
     ------------------------------------------------------------------------ */
  function observeWidth(host, draw) {
    if (!host) return;
    let lastW = -1, raf = 0;
    const run = () => {
      raf = 0;
      const w = Math.round(host.clientWidth);
      if (w < 40 || w === lastW) return;
      lastW = w;
      try { draw(host, w); } catch (err) { console.error('[composite] chart draw failed', err); }
    };
    run();
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(run); });
      ro.observe(host);
    } else {
      window.addEventListener('resize', () => { if (!raf) raf = requestAnimationFrame(run); }, { passive: true });
    }
  }

  /* ---------------- Global Moran grouped bars ---------------- */
  function drawMoran(host, W) {
    const compact = W < 520;
    const H = compact ? 264 : 294;
    const m = { l: 35, r: 8, t: compact ? 30 : 34, b: 34 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const yMax = 0.7;
    const Y = (v) => m.t + ih * (1 - v / yMax);
    const gw = iw / MORAN.length;
    const bw = compact ? Math.max(6, Math.min(11, gw * 0.16)) : 21;
    const gap = compact ? 3 : 5;

    let s = '<div class="chart-key">' + SERIES.map((x) => `<span><i style="--c:${x.color}"></i>${x.name}</span>`).join('') + '</div>';
    s += `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false">`;

    for (const v of [0, 0.2, 0.4, 0.6]) {
      const yy = Y(v).toFixed(1);
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="${v === 0 ? 'rgba(198,224,226,.24)' : 'rgba(198,224,226,.085)'}" stroke-width="1"${v === 0 ? '' : ' stroke-dasharray="2 5"'}/>`;
      s += `<text x="${m.l - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11.5" fill="${COL.ink3}">${v === 0 ? '0' : '.' + String(v).slice(2)}</text>`;
    }
    s += `<text x="0" y="13" font-size="11.5" fill="${COL.ink3}">Moran's I</text>`;

    const cxHi = m.l + gw * 1.5;
    s += `<rect x="${(cxHi - gw / 2 + 4).toFixed(1)}" y="${(m.t - 11).toFixed(1)}" width="${(gw - 8).toFixed(1)}" height="${(ih + 11).toFixed(1)}" rx="10" fill="rgba(236,189,125,.055)" stroke="rgba(236,189,125,.17)" stroke-width="1"/>`;
    s += `<text x="${cxHi.toFixed(1)}" y="${(m.t - 18).toFixed(1)}" text-anchor="middle" font-size="11" fill="${COL.gold}" letter-spacing=".08em">主口径</text>`;

    MORAN.forEach((g, gi) => {
      const gc = m.l + gw * (gi + 0.5);
      const total = bw * 3 + gap * 2;
      SERIES.forEach((se, si) => {
        const v = g[se.key];
        const x = gc - total / 2 + si * (bw + gap);
        const yy = Y(v);
        const h = Math.max(1, m.t + ih - yy);
        const n = g.n[se.key];
        s += `<rect x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${bw}" height="${h.toFixed(1)}" rx="3" fill="${se.color}" opacity="${gi === 1 ? 0.98 : 0.82}"><title>${g.label} · ${se.name}：Moran's I ${v.toFixed(3)}（n=${n}，p&lt;.001）</title></rect>`;
        if (!compact && gi === 1) {
          s += `<text x="${(x + bw / 2).toFixed(1)}" y="${(yy - 6).toFixed(1)}" text-anchor="middle" font-size="12" fill="${se.light}" font-weight="600">${fmt3(v)}</text>`;
        }
      });
      s += `<text x="${gc.toFixed(1)}" y="${(m.t + ih + 18).toFixed(1)}" text-anchor="middle" font-size="12" fill="${gi === 1 ? COL.gold2 : COL.ink2}" font-weight="${gi === 1 ? 600 : 400}">${g.label}</text>`;
    });
    s += '</svg>';
    host.innerHTML = s;
  }

  /* ---------------- Jaccard horizontal bars (HTML) ---------------- */
  function renderJaccard() {
    const host = $('#jaccardChart');
    if (!host) return;
    const maxJ = 0.15;
    const pct = (v) => clamp((v / maxJ) * 100, 0, 100).toFixed(1);
    let html = '';
    OVERLAP.forEach((o, i) => {
      const pTxt = o.p < 0.001 ? 'p&lt;.001' : 'p=' + o.p.toFixed(4).replace(/^0/, '');
      html += `<div class="j-row${i === 0 ? ' is-top' : ''}">
        <div class="j-top"><span class="j-name">${o.label}</span><span class="j-stat">${o.inter} 格重叠 · 并集 ${o.union}</span><span class="j-val">${fmt3(o.j)}</span></div>
        <div class="j-track" aria-hidden="true"><span class="j-fill" style="width:${pct(o.j)}%"></span><span class="j-exp" style="left:${pct(o.exp)}%" title="随机置换期望 J=${fmt3(o.exp)}"></span></div>
        <div class="j-sub"><span>观测 Jaccard</span><span>期望 ${fmt3(o.exp)} · lift ${o.lift.toFixed(2)}× · ${pTxt}</span></div>
      </div>`;
    });
    html += `<div class="j-legend"><span><i class="lg-fill"></i>观测 Jaccard</span><span><i class="lg-exp"></i>9,999 次随机置换期望</span><span>交集 / 并集按格计</span></div>`;
    host.innerHTML = html;
  }

  /* ---------------- Hourly activity–rent ρ ---------------- */
  function drawHourly(host, W) {
    const compact = W < 400;
    const H = compact ? 250 : 264;
    const m = { l: 35, r: 9, t: 16, b: 36 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const yMin = -0.2, yMax = 0.4;
    const X = (h) => m.l + iw * (h / 23);
    const Y = (v) => m.t + ih * (yMax - v) / (yMax - yMin);

    let s = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false">`;
    s += `<rect x="${m.l.toFixed(1)}" y="${m.t}" width="${(X(5.6) - m.l).toFixed(1)}" height="${ih}" fill="rgba(120,154,180,.06)"/>`;
    s += `<text x="${(m.l + 6).toFixed(1)}" y="${m.t + 13}" font-size="11" fill="${COL.ink3}">夜间</text>`;

    for (const v of [-0.2, 0, 0.2, 0.4]) {
      const yy = Y(v).toFixed(1);
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}" stroke="${v === 0 ? 'rgba(198,224,226,.3)' : 'rgba(198,224,226,.085)'}" stroke-width="1"${v === 0 ? '' : ' stroke-dasharray="2 5"'}/>`;
      const t = v === 0 ? '0' : (v < 0 ? '−' : '') + Math.abs(v).toFixed(1).replace(/^0/, '');
      s += `<text x="${m.l - 7}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11.5" fill="${COL.ink3}">${t}</text>`;
    }
    s += `<text x="0" y="11" font-size="11.5" fill="${COL.ink3}">Spearman ρ</text>`;

    for (const h of [0, 4, 8, 12, 16, 20]) {
      s += `<line x1="${X(h).toFixed(1)}" x2="${X(h).toFixed(1)}" y1="${m.t + ih}" y2="${m.t + ih + 4}" stroke="rgba(198,224,226,.25)" stroke-width="1"/>`;
      s += `<text x="${X(h).toFixed(1)}" y="${m.t + ih + 17}" text-anchor="middle" font-size="11.5" fill="${COL.ink3}">${h}</text>`;
    }
    s += `<text x="${W - m.r}" y="${H - 5}" text-anchor="end" font-size="10.5" fill="${COL.ink3}">小时（本地时间）</text>`;

    for (const se of SERIES) {
      const arr = HOURLY[se.key];
      let d = '';
      arr.forEach((v, h) => { d += `${h === 0 ? 'M' : 'L'}${X(h).toFixed(1)} ${Y(v).toFixed(1)} `; });
      s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="5.5" stroke-opacity=".1" stroke-linecap="round" stroke-linejoin="round"/>`;
      s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }

    const tagW = (txt) => Array.from(txt).reduce((w, c) => w + (/[\u3400-\u9fff]/.test(c) ? 11 : 6.4), 0) + 10;
    const pill = (h, v, txt, color, dx, dy) => {
      const px = X(h) + dx, py = Y(v) + dy;
      const w = tagW(txt);
      return `<rect x="${(px - 5).toFixed(1)}" y="${(py - 13).toFixed(1)}" width="${w.toFixed(1)}" height="18" rx="4.5" fill="rgba(6,20,26,.9)" stroke="${color}" stroke-opacity=".4" stroke-width="1"/>` +
        `<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" font-size="11" font-weight="600" fill="${color}">${txt}</text>`;
    };
    const peaks = [
      { h: 10, v: HOURLY.office[10], txt: '10时', color: '#a9cbf3', dx: 5, dy: -8 },
      { h: 15, v: HOURLY.commercial[15], txt: '15时', color: '#efbc88', dx: -12, dy: 21 },
      { h: 1, v: HOURLY.residential[1], txt: '1时', color: '#8ddbc9', dx: 4, dy: 17 }
    ];
    for (const p of peaks) {
      const px = X(p.h), py = Y(p.v);
      s += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="5.8" fill="rgba(6,20,26,.9)" stroke="${p.color}" stroke-width="1.4"/>`;
      s += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.7" fill="${p.color}"/>`;
      s += pill(p.h, p.v, p.txt, p.color, p.dx, p.dy);
    }
    s += '</svg>';
    host.innerHTML = s;
  }

  /* ---------------- Built environment dot plot ---------------- */
  function drawBuilt(host, W) {
    const compact = W < 420;
    const left = compact ? 72 : 94;
    const right = compact ? 36 : 44;
    const top = 4, headH = 20, rowH = 20, groupGap = 9;
    const H = top + BUILT.length * (headH + 3 * rowH + groupGap) + 24;
    const plotL = left, plotR = W - right, plotW = plotR - plotL;
    const xMax = 0.7;
    const X = (v) => plotL + (v / xMax) * plotW;

    let s = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false">`;
    for (const v of [0.2, 0.4, 0.6]) {
      s += `<line x1="${X(v).toFixed(1)}" x2="${X(v).toFixed(1)}" y1="${top}" y2="${H - 22}" stroke="rgba(198,224,226,.075)" stroke-width="1" stroke-dasharray="2 5"/>`;
    }
    let y = top;
    BUILT.forEach((g) => {
      s += `<text x="0" y="${(y + 12).toFixed(1)}" font-size="12" font-weight="600" fill="#dfe7e1">${g.label}</text>`;
      y += headH;
      SERIES.forEach((se) => {
        const v = g.vals[se.key];
        const cy = y + rowH / 2;
        const cx = X(v);
        const isKey = g.key === 'metro' && se.key === 'office';
        s += `<line x1="${plotL}" x2="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" y2="${cy.toFixed(1)}" stroke="${se.color}" stroke-opacity=".28" stroke-width="1.6"/>`;
        s += `<circle cx="5" cy="${cy.toFixed(1)}" r="3" fill="${se.color}"/>`;
        s += `<text x="13" y="${(cy + 4).toFixed(1)}" font-size="12" fill="${COL.ink2}">${se.name}</text>`;
        s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isKey ? 5.2 : 4}" fill="${se.color}"${isKey ? ` stroke="${COL.gold2}" stroke-width="1.4"` : ''}/>`;
        s += `<text x="${W - 2}" y="${(cy + 4).toFixed(1)}" text-anchor="end" font-size="12" class="tnum" font-weight="${isKey ? 600 : 500}" fill="${isKey ? COL.gold2 : '#e6ece5'}">${fmt3(v)}</text>`;
        y += rowH;
      });
      y += groupGap;
    });
    for (const v of [0, 0.2, 0.4, 0.6]) {
      s += `<line x1="${X(v).toFixed(1)}" x2="${X(v).toFixed(1)}" y1="${H - 22}" y2="${H - 18}" stroke="rgba(198,224,226,.22)" stroke-width="1"/>`;
      s += `<text x="${X(v).toFixed(1)}" y="${H - 5}" text-anchor="${v === 0 ? 'start' : 'middle'}" font-size="11.5" fill="${COL.ink3}">${v === 0 ? '0' : '.' + String(v).slice(2)}</text>`;
    }
    s += '</svg>';
    host.innerHTML = s;
  }

  /* ---------------- Activity–rent × land matrix (HTML table) ---------------- */
  function buildMatrix() {
    const host = $('#matrixChart');
    if (!host) return;
    const lookup = new Map();
    LANDUSE.forEach((r) => lookup.set(`${r.scope}|${r.type}`, r));
    let html = `<table class="matrix"><caption class="sr-only">1 km 活动—租金 Spearman 相关矩阵：分土地变化类型与租金类型</caption>`;
    html += `<colgroup><col class="m-label-col"><col><col><col></colgroup><thead><tr><th scope="col">土地变化类型</th>`;
    SERIES.forEach((se) => { html += `<th scope="col"><span><i class="dot dot-${se.key === 'commercial' ? 'comm' : se.key === 'office' ? 'off' : 'res'}"></i>${se.name}</span></th>`; });
    html += '</tr></thead><tbody>';
    SCOPE_ORDER.forEach((sc) => {
      html += `<tr><th scope="row">${sc.label}<small>${sc.units} 个 1 km 单元</small></th>`;
      SERIES.forEach((se) => {
        const cell = lookup.get(`${sc.key}|${se.key}`);
        if (!cell) { html += '<td class="m-cell">—</td>'; return; }
        const ns = cell.p >= 0.05;
        const focus = sc.key === '新增建设用地' && se.key === 'office';
        const neg = cell.rho < 0;
        const w = (Math.abs(cell.rho) / 0.5 * 100).toFixed(1);
        const pTxt = cell.p < 0.001 ? 'p<.001' : 'p=' + cell.p.toFixed(3).replace(/^0/, '');
        const tag = ns ? 'n.s.' : '显著';
        html += `<td class="m-cell${ns ? ' is-ns' : ''}${focus ? ' is-focus' : ''}${neg ? ' is-neg' : ''}" style="--w:${w};--tc:${se.color}" title="${sc.label} · ${se.name}：ρ=${fmt3(cell.rho)}，n=${cell.n}，${pTxt}（${tag}）">
          <div class="m-val"><b>${fmt3(cell.rho)}</b></div>
          <div class="m-bar" aria-hidden="true"><i></i></div>
          <span class="m-n">n=${cell.n}${ns ? ' · n.s.' : ''}${focus ? ' · 最高' : ''}</span>
        </td>`;
      });
      html += '</tr>';
    });
    html += '</tbody></table><div class="matrix-legend"><span>条形以 0 为中心，满格 = |ρ| .5</span><span>n = 1 km 单元数</span><span>n.s. = p ≥ .05</span><span>粗体高亮 = 关键读数</span></div>';
    host.innerHTML = html;
  }

  /* ---------------- Daily 7-day bars (HTML, synced with map) ---------------- */
  function buildDailyBars() {
    const host = $('#dailyBars');
    if (!host) return;
    const maxPts = 1700000;
    host.innerHTML = '<div class="daily-cols">' + DAILY.map((d, i) => {
      const h = (d.points / maxPts * 100).toFixed(1);
      return `<button class="day-bar${d.weekend ? ' is-weekend' : ''}${i === 0 ? ' is-active' : ''}" type="button" data-day="${i}" style="--h:${h}" aria-pressed="${i === 0}" aria-label="${d.date} ${d.weekday}，${wan(d.points)} 万活动点，点击切换地图日期">
        <span class="db-val">${wan(d.points)}</span>
        <span class="db-track"><span class="db-fill"></span></span>
        <span class="db-date">${d.date.slice(5).replace('-', '.')}</span>
        <span class="db-wd">${d.weekday}</span>
      </button>`;
    }).join('') + '</div>';
    host.addEventListener('click', (e) => {
      const btn = e.target.closest('.day-bar');
      if (btn) setDay(Number(btn.dataset.day), { user: true });
    });
  }

  /* ------------------------------------------------------------------------
     Centroid 7-day inset (SVG, fixed viewBox 200×170)
     ------------------------------------------------------------------------ */
  let currentDay = 0;

  function centroidSvg(activeIdx) {
    const W = 200, H = 170;
    const lons = SIGNAL_DAYS.map((d) => d.centroid[0]);
    const lats = SIGNAL_DAYS.map((d) => d.centroid[1]);
    const minLon = Math.min(...lons), maxLon = Math.max(...lons);
    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const xs = lons.map((l) => (l - minLon) * 0.9239);
    const ys = lats.map((l) => maxLat - l);
    const spanX = Math.max(...xs) || 1e-6, spanY = Math.max(...ys) || 1e-6;
    const padX = 18, padTop = 16, padBot = 16;
    const availW = W - padX * 2, availH = H - padTop - padBot;
    const scale = Math.min(availW / (spanX * 1.5), availH / (spanY * 1.5));
    const midX = (Math.max(...xs) + Math.min(...xs)) / 2;
    const midY = (Math.max(...ys) + Math.min(...ys)) / 2;
    const px = (i) => W / 2 + (xs[i] - midX) * scale;
    const py = (i) => padTop + availH / 2 + (ys[i] - midY) * scale;

    const points = SIGNAL_DAYS.map((d, i) => `${px(i).toFixed(1)},${py(i).toFixed(1)}`).join(' ');
    const offs = [[7, 13], [-7, -6], [7, 13], [7, 13], [-7, -7], [-7, -7], [-7, 7]];
    const anchors = ['start', 'end', 'start', 'start', 'end', 'end', 'end'];

    let s = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" focusable="false">`;
    s += `<rect x="4" y="4" width="${W - 8}" height="${H - 8}" rx="10" fill="rgba(255,255,255,.018)" stroke="rgba(198,224,226,.075)" stroke-width="1"/>`;
    s += `<line x1="${W / 2}" x2="${W / 2}" y1="14" y2="${H - 12}" stroke="rgba(198,224,226,.055)" stroke-width="1"/>`;
    s += `<line x1="16" x2="${W - 16}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(198,224,226,.055)" stroke-width="1"/>`;
    s += `<text x="${W - 13}" y="19" text-anchor="end" font-size="10.5" fill="${COL.ink3}" letter-spacing=".04em">N ↑</text>`;
    s += `<polyline points="${points}" fill="none" stroke="${COL.gold2}" stroke-opacity=".78" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    SIGNAL_DAYS.forEach((d, i) => {
      const on = i === activeIdx;
      if (on) {
        s += `<circle cx="${px(i).toFixed(1)}" cy="${py(i).toFixed(1)}" r="9" fill="rgba(246,213,163,.12)" stroke="rgba(246,213,163,.42)" stroke-width="1"/>`;
      }
      s += `<circle cx="${px(i).toFixed(1)}" cy="${py(i).toFixed(1)}" r="${on ? 4 : 2.6}" fill="${d.weekend ? '#e2aa74' : COL.gold2}"${on ? ` stroke="#0b232c" stroke-width="1.5"` : ''}/>`;
      if (on) {
        s += `<circle cx="${px(i).toFixed(1)}" cy="${py(i).toFixed(1)}" r="1.6" fill="#0b232c"/>`;
      }
    });
    // Only label start, end and the selected day — keeps the small inset legible.
    const labels = [];
    labels.push({ i: 0, text: '06.14', anchor: 'start', dx: 7, dy: 13, strong: activeIdx === 0 });
    if (activeIdx !== 0 && activeIdx !== 6) labels.push({ i: activeIdx, text: SIGNAL_DAYS[activeIdx].date.slice(5).replace('-', '.'), anchor: anchors[activeIdx], dx: offs[activeIdx][0], dy: offs[activeIdx][1], strong: true });
    labels.push({ i: 6, text: '06.20', anchor: 'end', dx: -7, dy: 8, strong: activeIdx === 6 });
    labels.forEach((lb) => {
      s += `<text x="${(px(lb.i) + lb.dx).toFixed(1)}" y="${(py(lb.i) + lb.dy).toFixed(1)}" text-anchor="${lb.anchor}" font-size="11" font-weight="${lb.strong ? 700 : 400}" fill="${lb.strong ? COL.gold2 : COL.ink2}">${lb.text}</text>`;
    });
    s += '</svg>';
    return s;
  }

  /* ------------------------------------------------------------------------
     Signal map: 7-day 1 km activity canvas with double-buffered crossfade
     ------------------------------------------------------------------------ */
  const MAPB = { lon0: 113.70, lon1: 114.69, lat0: 22.39, lat1: 22.92, cos: Math.cos(22.65 * Math.PI / 180) };
  const SIGNAL_COLORS = ['#132e38', '#19434e', '#215e65', '#2f8f8b', '#efc078'];

  const signal = {
    data: new Array(7).fill(null),
    cache: new Array(7).fill(null),
    cacheW: 0, cacheH: 0,
    size: { w: 0, h: 0, dpr: 1 },
    ctx: null, overlay: null, boundary: null, districts: null,
    visibleDay: 0, transition: null, raf: 0,
    playing: false, timer: null,
    loading: false, loaded: false, failed: new Set()
  };

  function makeFit(w, h) {
    const pad = Math.min(w, h) * 0.026;
    const lx = (MAPB.lon1 - MAPB.lon0) * MAPB.cos;
    const ly = MAPB.lat1 - MAPB.lat0;
    const scale = Math.min((w - 2 * pad) / lx, (h - 2 * pad) / ly);
    const ox = (w - lx * scale) / 2;
    const oy = (h - ly * scale) / 2;
    return {
      scale, ox, oy,
      project(lon, lat) { return [ox + (lon - MAPB.lon0) * MAPB.cos * scale, oy + (MAPB.lat1 - lat) * scale]; }
    };
  }

  function parseLines(geo) {
    const out = [];
    for (const f of (geo && geo.features) || []) {
      const g = f.geometry;
      if (!g) continue;
      if (g.type === 'MultiLineString') out.push(...g.coordinates);
      else if (g.type === 'LineString') out.push(g.coordinates);
    }
    return out;
  }

  function strokeLines(ctx, lines, fit) {
    for (const line of lines) {
      if (!line || line.length < 2) continue;
      ctx.beginPath();
      for (let i = 0; i < line.length; i++) {
        const p = fit.project(line[i][0], line[i][1]);
        if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();
    }
  }

  function buildOverlay(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!signal.boundary) return c;
    const fit = makeFit(w, h);
    const k = w / 1000;
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    if (signal.districts.length) {
      ctx.strokeStyle = 'rgba(160,199,204,.17)';
      ctx.lineWidth = Math.max(0.7, 0.85 * k);
      strokeLines(ctx, signal.districts, fit);
    }
    ctx.strokeStyle = 'rgba(190,225,228,.14)';
    ctx.lineWidth = 4.4 * k;
    strokeLines(ctx, signal.boundary, fit);
    ctx.strokeStyle = 'rgba(226,244,243,.78)';
    ctx.lineWidth = 1.35 * k;
    strokeLines(ctx, signal.boundary, fit);
    ctx.restore();
    return c;
  }

  function parseSignalGeo(json) {
    const features = [];
    const buckets = new Map();
    for (const f of (json && json.features) || []) {
      const g = f.geometry;
      if (!g || g.type !== 'Polygon' || !g.coordinates || !g.coordinates[0]) continue;
      const ring = g.coordinates[0];
      const pts = Number(f.properties && f.properties.points) || 0;
      let cls = 0;
      if (pts >= 3000) cls = 4;
      else if (pts >= 1500) cls = 3;
      else if (pts >= 750) cls = 2;
      else if (pts >= 250) cls = 1;
      const n = ring.length > 1 ? ring.length - 1 : ring.length;
      let sx = 0, sy = 0;
      for (let j = 0; j < n; j++) { sx += ring[j][0]; sy += ring[j][1]; }
      const cx = sx / n, cy = sy / n;
      const idx = features.length;
      features.push({ ring, points: pts, cls, cx, cy });
      const key = Math.floor((cx - MAPB.lon0) / 0.02) + '_' + Math.floor((cy - MAPB.lat0) / 0.02);
      let arr = buckets.get(key);
      if (!arr) { arr = []; buckets.set(key, arr); }
      arr.push(idx);
    }
    return { features, buckets };
  }

  function pointInRing(ring, lon, lat) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function findCell(data, lon, lat) {
    const bx = Math.floor((lon - MAPB.lon0) / 0.02);
    const by = Math.floor((lat - MAPB.lat0) / 0.02);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = data.buckets.get((bx + dx) + '_' + (by + dy));
        if (!arr) continue;
        for (const idx of arr) {
          const f = data.features[idx];
          if (pointInRing(f.ring, lon, lat)) return f;
        }
      }
    }
    return null;
  }

  function ensureCache(i) {
    if (signal.cache[i]) return signal.cache[i];
    const data = signal.data[i];
    if (!data || !signal.cacheW) return null;
    const c = document.createElement('canvas');
    c.width = signal.cacheW; c.height = signal.cacheH;
    const ctx = c.getContext('2d');
    const fit = makeFit(signal.cacheW, signal.cacheH);
    const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D(), new Path2D()];
    for (const f of data.features) {
      const ring = f.ring;
      const p = paths[f.cls];
      for (let j = 0; j < ring.length; j++) {
        const xy = fit.project(ring[j][0], ring[j][1]);
        if (j === 0) p.moveTo(xy[0], xy[1]); else p.lineTo(xy[0], xy[1]);
      }
      p.closePath();
    }
    for (let k = 0; k < 5; k++) { ctx.fillStyle = SIGNAL_COLORS[k]; ctx.fill(paths[k]); }
    signal.cache[i] = c;
    return c;
  }

  function applyCanvasSize(force) {
    const stage = $('#signalStage');
    const cv = $('#signalMap');
    if (!stage || !cv) return false;
    const r = stage.getBoundingClientRect();
    const cssW = Math.round(r.width), cssH = Math.round(r.height);
    if (cssW < 20 || cssH < 20) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!force && signal.size.w === cssW && signal.size.h === cssH && signal.size.dpr === dpr) return false;
    signal.size = { w: cssW, h: cssH, dpr };
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round(cssH * dpr);
    signal.ctx = cv.getContext('2d');
    const cs = Math.min(dpr, 1600 / cssW);
    signal.cacheW = Math.max(1, Math.round(cssW * cs));
    signal.cacheH = Math.max(1, Math.round(cssH * cs));
    signal.cache = new Array(7).fill(null);
    signal.overlay = buildOverlay(cv.width, cv.height);
    for (let i = 0; i < 7; i++) if (signal.data[i]) ensureCache(i);
    requestFrame();
    return true;
  }

  function drawCentroids(ctx, w, h, activeIdx) {
    const fit = makeFit(w, h);
    const k = Math.max(1, w / 1000);
    const pts = SIGNAL_DAYS.map((d) => fit.project(d.centroid[0], d.centroid[1]));
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(246,213,163,.82)';
    ctx.lineWidth = 1.25 * k;
    ctx.setLineDash([2.6 * k, 2.6 * k]);
    ctx.beginPath();
    pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
    ctx.stroke();
    ctx.setLineDash([]);
    pts.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], (i === activeIdx ? 3.3 : 2.1) * k, 0, Math.PI * 2);
      ctx.fillStyle = SIGNAL_DAYS[i].weekend ? '#e2aa74' : '#f6d5a3';
      ctx.fill();
    });
    const a = pts[activeIdx];
    ctx.beginPath(); ctx.arc(a[0], a[1], 9 * k, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(246,213,163,.12)'; ctx.fill();
    ctx.strokeStyle = 'rgba(246,213,163,.92)'; ctx.lineWidth = 1.4 * k; ctx.stroke();
    ctx.beginPath(); ctx.arc(a[0], a[1], 3.4 * k, 0, Math.PI * 2);
    ctx.fillStyle = '#f6d5a3'; ctx.fill();
    // small "activity centroid" label with dark halo
    ctx.font = `600 ${Math.round(11.5 * k)}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.2 * k; ctx.strokeStyle = 'rgba(4,15,20,.82)';
    ctx.strokeText('活动重心', a[0] + 11 * k, a[1] - 11 * k);
    ctx.fillStyle = 'rgba(246,213,163,.96)';
    ctx.fillText('活动重心', a[0] + 11 * k, a[1] - 11 * k);
    ctx.restore();
  }

  function requestFrame() {
    if (signal.raf) return;
    signal.raf = requestAnimationFrame(renderFrame);
  }

  function renderFrame(now) {
    signal.raf = 0;
    if (!signal.ctx) return;
    const { w, h, dpr } = signal.size;
    const ctx = signal.ctx;
    // Draw in CSS pixel coordinates; the backing store is cssW*dpr × cssH*dpr.
    // (Drawing at identity when dpr>1 squeezed the heat layer into the top-left.)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const tr = signal.transition;
    if (tr && signal.cache[tr.from] && signal.cache[tr.to]) {
      const t = clamp((now - tr.start) / Math.max(1, tr.dur), 0, 1);
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      ctx.globalAlpha = 1 - e;
      ctx.drawImage(signal.cache[tr.from], 0, 0, w, h);
      ctx.globalAlpha = e;
      ctx.drawImage(signal.cache[tr.to], 0, 0, w, h);
      ctx.globalAlpha = 1;
      if (t >= 1) { signal.visibleDay = tr.to; signal.transition = null; }
    } else {
      signal.transition = null;
      const c = signal.cache[signal.visibleDay];
      if (c) ctx.drawImage(c, 0, 0, w, h);
    }
    // overlay was rasterised at device resolution; draw it into the CSS-pixel frame
    if (signal.overlay) ctx.drawImage(signal.overlay, 0, 0, w, h);
    if (signal.data[currentDay]) drawCentroids(ctx, w, h, currentDay);
    if (signal.transition) requestFrame();
  }

  function goToDay(i) {
    if (!signal.ctx) return;
    const from = signal.transition ? signal.transition.to : signal.visibleDay;
    if (from === i) { if (!signal.transition) { signal.visibleDay = i; requestFrame(); } return; }
    if (reduceMotion.matches || !signal.cache[from] || !signal.cache[i]) {
      signal.visibleDay = i;
      signal.transition = null;
      requestFrame();
      return;
    }
    signal.transition = { from, to: i, start: performance.now(), dur: 300 };
    requestFrame();
  }

  function hideTooltip() {
    const tip = $('#mapTooltip');
    if (tip) tip.hidden = true;
  }

  function syncDaily(i) {
    $$('#dailyBars .day-bar').forEach((b) => {
      const on = Number(b.dataset.day) === i;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function syncSignalUI(i) {
    const d = SIGNAL_DAYS[i];
    const slider = $('#signalSlider');
    if (slider) {
      slider.value = String(i);
      slider.style.setProperty('--fill', (i / 6 * 100).toFixed(1) + '%');
      slider.setAttribute('aria-valuetext', `${d.date} ${d.weekday}`);
    }
    const setText = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    setText('#mapDayBig', d.date.slice(8, 10));
    setText('#mapWeekdayBig', d.weekday);
    setText('#drDate', d.date);
    setText('#drWeekday', d.weekday);
    setText('#drPoints', wan(d.points) + ' 万');
    setText('#drShift', i === 0 ? '+0.00 km' : '+' + d.shift.toFixed(2) + ' km');
    setText('#drCells', d.cells.toLocaleString('en-US') + ' 个');
    setText('#drPeak', d.peakHour + ' 时 · ' + wan(d.peakPoints) + ' 万');
    setText('#centroidNow', d.date.slice(5).replace('-', '.') + ' 重心：' + d.centroid[0].toFixed(4) + '°E, ' + d.centroid[1].toFixed(4) + '°N');
    $$('#signalTicks .day-tick').forEach((b, idx) => {
      const on = idx === i;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    syncDaily(i);
    const cHost = $('#centroidChart');
    if (cHost) cHost.innerHTML = centroidSvg(i);
    hideTooltip();
  }

  function setDay(i, opts = {}) {
    i = clamp(Number(i) || 0, 0, 6);
    const changed = i !== currentDay;
    currentDay = i;
    syncSignalUI(i);
    if (!opts.fromPlay && signal.playing) stopPlay();
    if (signal.cache[i]) goToDay(i);
    else if (signal.data[i]) { ensureCache(i); goToDay(i); }
    else if (changed) updatePreloadUI();
  }

  function updatePreloadUI() {
    const el = $('#preloadStatus');
    if (!el) return;
    const txt = el.querySelector('span');
    const ready = signal.data.filter(Boolean).length;
    el.style.cursor = 'default';
    el.title = '';
    if (signal.failed.size > 0) {
      el.className = 'map-preload is-error';
      el.style.cursor = 'pointer';
      el.title = '点击重新加载失败的日期';
      el.hidden = false;
      txt.textContent = '部分图层未加载 · 点击重试';
    } else if (ready >= 7) {
      el.className = 'map-preload is-ready';
      el.hidden = true;
    } else if (ready === 0) {
      el.className = 'map-preload';
      el.hidden = false;
      txt.textContent = '正在加载图层…';
    } else {
      el.className = 'map-preload';
      el.hidden = false;
      txt.textContent = `正在加载 ${ready} / 7 天…`;
    }
  }

  function enableSignalControls(on) {
    ['#signalSlider', '#prevDay', '#nextDay', '#playBtn'].forEach((sel) => {
      const el = $(sel);
      if (el) el.disabled = !on;
    });
  }

  function startPlay() {
    if (signal.playing || !signal.loaded) return;
    signal.playing = true;
    const btn = $('#playBtn');
    if (btn) {
      btn.classList.add('is-playing');
      btn.setAttribute('aria-pressed', 'true');
      btn.setAttribute('aria-label', '暂停自动播放 7 天');
    }
    signal.timer = setInterval(() => { setDay((currentDay + 1) % 7, { fromPlay: true }); }, 1600);
  }

  function stopPlay() {
    if (!signal.playing) return;
    signal.playing = false;
    clearInterval(signal.timer);
    signal.timer = null;
    const btn = $('#playBtn');
    if (btn) {
      btn.classList.remove('is-playing');
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', '自动播放 7 天');
    }
  }

  async function fetchGeo(i) {
    const r = await fetch(SIGNAL_DAYS[i].layer);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  async function loadRemainingDays() {
    for (let i = 1; i < 7; i++) {
      if (signal.data[i]) continue;
      try {
        const json = await fetchGeo(i);
        signal.data[i] = parseSignalGeo(json);
        signal.failed.delete(i);
        ensureCache(i);
        if (currentDay === i && signal.visibleDay !== i) goToDay(i);
        updatePreloadUI();
      } catch (err) {
        console.warn('[composite] signal layer failed', SIGNAL_DAYS[i].date, err);
        signal.failed.add(i);
        updatePreloadUI();
      }
    }
  }

  async function retryFailed() {
    if (signal.loading || !signal.loaded) return;
    signal.loading = true;
    signal.failed.clear();
    updatePreloadUI();
    await loadRemainingDays();
    signal.loading = false;
    updatePreloadUI();
    if (signal.cache[currentDay] && signal.visibleDay !== currentDay && !signal.transition) goToDay(currentDay);
  }

  function showMapError() {
    const loading = $('#mapLoading');
    if (loading) {
      loading.hidden = false;
      loading.innerHTML = '<p>地图图层加载失败，请检查数据服务后重试。</p><button class="btn btn-line btn-sm" type="button" id="retryMap">重新加载</button>';
      const retry = $('#retryMap');
      if (retry) retry.addEventListener('click', () => { loadSignalMap(); });
    }
    const el = $('#preloadStatus');
    if (el) { el.className = 'map-preload is-error'; const sp = el.querySelector('span'); if (sp) sp.textContent = '图层加载失败'; }
    enableSignalControls(false);
  }

  async function loadSignalMap() {
    if (signal.loading) return;
    signal.loading = true;
    signal.failed.clear();
    const loading = $('#mapLoading');
    if (loading) {
      loading.hidden = false;
      loading.innerHTML = '<span class="loader" aria-hidden="true"></span><p>正在加载 7 天活动图层…</p>';
    }
    updatePreloadUI();
    try {
      const [b, d] = await Promise.all([
        fetch('/maps/boundary.geojson').then((r) => { if (!r.ok) throw new Error('boundary ' + r.status); return r.json(); }).catch(() => null),
        fetch('/maps/districts.geojson').then((r) => { if (!r.ok) throw new Error('districts ' + r.status); return r.json(); }).catch(() => null)
      ]);
      if (b) signal.boundary = parseLines(b);
      if (d) signal.districts = parseLines(d);
      if (signal.size.w && signal.ctx) {
        signal.overlay = buildOverlay(signal.size.w * signal.size.dpr, signal.size.h * signal.size.dpr);
        requestFrame();
      }
      const geo0 = await fetchGeo(0);
      signal.data[0] = parseSignalGeo(geo0);
      applyCanvasSize(false);
      ensureCache(0);
      signal.visibleDay = 0;
      signal.loaded = true;
      requestFrame();
      if (loading) loading.hidden = true;
      enableSignalControls(true);
      updatePreloadUI();
      await loadRemainingDays();
      signal.loading = false;
      updatePreloadUI();
      if (signal.cache[currentDay] && signal.visibleDay !== currentDay && !signal.transition) goToDay(currentDay);
    } catch (err) {
      console.error('[composite] signal map load failed', err);
      signal.loading = false;
      signal.loaded = false;
      showMapError();
    }
  }

  function onMapMove(e) {
    if (e.pointerType === 'touch') return;
    const stage = $('#signalStage');
    const cv = $('#signalMap');
    if (!stage || !cv) return;
    const lookup = signal.cache[currentDay] ? currentDay : signal.visibleDay;
    const data = signal.data[lookup];
    if (!data) return;
    const rect = cv.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) { hideTooltip(); return; }
    const fit = makeFit(signal.size.w, signal.size.h);
    const lon = (x - fit.ox) / (MAPB.cos * fit.scale) + MAPB.lon0;
    const lat = MAPB.lat1 - (y - fit.oy) / fit.scale;
    const f = findCell(data, lon, lat);
    if (!f) { hideTooltip(); return; }
    const tip = $('#mapTooltip');
    if (!tip) return;
    const day = SIGNAL_DAYS[lookup];
    tip.innerHTML = `1 km 单元 · 活动点 <b>${f.points.toLocaleString('en-US')}</b><small>${day.date} ${day.weekday} · 1 km 聚合</small>`;
    tip.hidden = false;
    const sr = stage.getBoundingClientRect();
    const left = clamp(e.clientX - sr.left, 76, sr.width - 76);
    const top = clamp(e.clientY - sr.top, 62, sr.height - 30);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function initSignalMap() {
    const ticks = $('#signalTicks');
    if (ticks) {
      ticks.innerHTML = SIGNAL_DAYS.map((d, i) => `<button class="day-tick${d.weekend ? ' is-weekend' : ''}${i === 0 ? ' is-active' : ''}" type="button" data-day="${i}" aria-pressed="${i === 0}" aria-label="切换到 ${d.date} ${d.weekday}" title="${d.date} ${d.weekday}"><b>${d.date.slice(8, 10)}</b><span>${d.weekday}</span></button>`).join('');
      ticks.addEventListener('click', (e) => {
        const btn = e.target.closest('.day-tick');
        if (btn) setDay(Number(btn.dataset.day), { user: true });
      });
    }
    const slider = $('#signalSlider');
    if (slider) {
      slider.addEventListener('input', () => { setDay(Number(slider.value), { user: true }); });
    }
    const prev = $('#prevDay'), next = $('#nextDay'), play = $('#playBtn');
    if (prev) prev.addEventListener('click', () => setDay((currentDay + 6) % 7, { user: true }));
    if (next) next.addEventListener('click', () => setDay((currentDay + 1) % 7, { user: true }));
    if (play) play.addEventListener('click', () => { if (signal.playing) stopPlay(); else startPlay(); });

    const cv = $('#signalMap');
    if (cv) {
      cv.addEventListener('pointermove', onMapMove);
      cv.addEventListener('pointerleave', hideTooltip);
      cv.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); setDay((currentDay + 6) % 7, { user: true }); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setDay((currentDay + 1) % 7, { user: true }); }
        else if (e.key === 'Home') { e.preventDefault(); setDay(0, { user: true }); }
        else if (e.key === 'End') { e.preventDefault(); setDay(6, { user: true }); }
      });
    }
    const status = $('#preloadStatus');
    if (status) status.addEventListener('click', () => { if (signal.failed.size > 0) retryFailed(); });

    syncSignalUI(0);
    enableSignalControls(false);
    updatePreloadUI();

    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(debounce(() => { applyCanvasSize(false); }, 140));
      ro.observe($('#signalStage'));
    }
    // Also catches DPR changes (browser zoom / moving to another monitor) even
    // when the stage's CSS size happens to stay the same.
    window.addEventListener('resize', debounce(() => { applyCanvasSize(false); }, 180), { passive: true });
    applyCanvasSize(true);
    loadSignalMap();
  }

  /* ------------------------------------------------------------------------
     Gallery / lightbox / artifact library
     ------------------------------------------------------------------------ */
  const store = {
    gallery: [], artifacts: [], visible: [], notes: {}, loaded: false, loading: false,
    lbIndex: 0, lbReturn: null, archiveReturn: null,
    archiveFilter: 'all', archiveQuery: '',
    exportReturn: null, mapReturn: null, mapScrollY: 0, mapLayer: '', mapCtx: '', mapTitle: ''
  };

  function openLightbox(index, trigger) {
    if (!store.gallery.length) return;
    const lb = $('#lightbox');
    if (!lb) return;
    if (signal.playing) stopPlay();
    store.lbIndex = ((index % store.gallery.length) + store.gallery.length) % store.gallery.length;
    fillLightbox(store.lbIndex);
    if (!lb.open) {
      store.lbReturn = trigger || document.activeElement;
      lb.showModal();
      syncModalLock();
    }
  }

  function fillLightbox(i) {
    const g = store.gallery[i];
    if (!g) return;
    store.lbIndex = i;
    const img = $('#lightboxImg');
    if (img) {
      img.classList.add('is-loading');
      img.onload = () => img.classList.remove('is-loading');
      img.onerror = () => img.classList.remove('is-loading');
      img.src = g.url;
      img.alt = g.label;
    }
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('#lightboxIndex', pad2(i + 1) + ' / ' + pad2(store.gallery.length));
    set('#lightboxTitle', g.label);
    set('#lightboxNote', store.notes[g.path] || (g.label + '。来源：综合分析成果图件。'));
    const dl = $('#lightboxDownload');
    if (dl) {
      dl.href = g.url;
      dl.setAttribute('download', g.path.split('/').pop() || 'figure.png');
    }
    const open = $('#lightboxOpen');
    if (open) open.onclick = () => window.open(g.url, '_blank', 'noopener');
  }

  function syncModalLock() {
    const lb = $('#lightbox');
    const ar = $('#archiveDialog');
    const ex = $('#exportDialog');
    const mp = $('#mapDialog');
    const any = (lb && lb.open) || (ar && ar.open) || (ex && ex.open) || (mp && mp.open);
    document.body.classList.toggle('modal-open', !!any);
  }

  function renderGallery() {
    const grid = $('#galleryGrid');
    if (!grid) return;
    if (!store.gallery.length) {
      grid.innerHTML = '<p class="chart-loading">暂无图件数据。</p>';
      return;
    }
    grid.innerHTML = store.gallery.map((a, i) => `
      <button class="g-item" type="button" data-index="${i}" aria-label="放大图件 ${i + 1}：${esc(a.label)}">
        <span class="g-img"><img src="${esc(a.url)}" alt="${esc(a.label)}" loading="lazy" decoding="async"></span>
        <span class="g-meta"><span class="g-num">${pad2(i + 1)}</span><b>${esc(a.label)}</b></span>
        <span class="g-zoom" aria-hidden="true">↗</span>
      </button>`).join('');
    const count = $('#galleryCount');
    if (count) count.textContent = store.gallery.length + ' 幅';
    const toggle = $('#galleryToggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
      toggle.textContent = `展开全部 ${store.gallery.length} 幅`;
    }
    // Lazy first; once the page is idle, warm the remaining gallery images so
    // expanding the gallery or printing the reading edition never shows gaps.
    const warm = () => { $$('#galleryGrid img').forEach((img) => { if (img.loading === 'lazy') img.loading = 'eager'; }); };
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 });
    else setTimeout(warm, 1500);
  }

  function typeLabel(type) { return TYPE_LABELS[type] || type; }

  function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function highlight(text, q) {
    const safe = esc(text);
    if (!q) return safe;
    try { return safe.replace(new RegExp(escapeRegExp(q), 'ig'), (m) => `<mark>${m}</mark>`); }
    catch (e) { return safe; }
  }

  function renderArchiveFilters() {
    const host = $('#archiveFilters');
    if (!host) return;
    const counts = { all: store.visible.length };
    TYPE_ORDER.forEach((t) => { counts[t] = store.visible.filter((a) => a.type === t).length; });
    const items = [['all', '全部']].concat(TYPE_ORDER.map((t) => [t, typeLabel(t).replace(' 摘要', '')]));
    host.innerHTML = items.map(([key, label]) =>
      `<button class="filter-chip" type="button" data-filter="${key}" aria-pressed="${store.archiveFilter === key}">${label} <b>${counts[key] || 0}</b></button>`
    ).join('');
  }

  function renderArchiveList() {
    const host = $('#archiveList');
    if (!host) return;
    const q = store.archiveQuery.trim();
    const qLower = q.toLowerCase();
    const rows = [];
    let shown = 0;
    let html = '';
    TYPE_ORDER.forEach((t) => {
      const matches = store.visible.filter((a) => {
        if (a.type !== t) return false;
        if (store.archiveFilter !== 'all' && a.type !== store.archiveFilter) return false;
        if (!qLower) return true;
        const hay = `${a.label} ${a.path} ${typeLabel(a.type)} ${a.type}`.toLowerCase();
        return hay.includes(qLower);
      });
      if (!matches.length) return;
      shown += matches.length;
      html += `<div class="art-group"><h3 class="art-group-title">${typeLabel(t)} <span>${matches.length} 项</span></h3>`;
      matches.forEach((a) => {
        const base = (a.path || '').split('/').pop() || 'download';
        html += `<div class="art-row">
          <a class="art-main" href="${esc(a.url)}" target="_blank" rel="noopener">
            <span class="art-label">${highlight(a.label, q)}</span>
            <span class="art-path">${highlight(a.path, q)}</span>
          </a>
          <a class="art-dl" href="${esc(a.url)}" download="${esc(base)}" aria-label="下载：${esc(a.label)}" title="下载 ${esc(base)}">
            <svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v8M4.5 7.2 8 10.7l3.5-3.5M3 13.5h10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </a>
        </div>`;
      });
      html += '</div>';
      rows.push(t);
    });
    if (!html) {
      html = `<div class="art-empty"><b>没有匹配的成果</b>试试更短的关键词，例如「热力」「Moran」「GeoJSON」，或切换成果类型。</div>`;
    }
    host.innerHTML = html;
    const sum = $('#archiveSum');
    if (sum) sum.textContent = `显示 ${shown} / ${store.visible.length} 项`;
  }

  function setArchiveFilter(type) {
    store.archiveFilter = type;
    $$('#archiveFilters .filter-chip').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === type)));
    renderArchiveList();
    const list = $('#archiveList');
    if (list) list.scrollTop = 0;
  }

  function archiveError(err) {
    console.error('[composite] archive load failed', err);
    const grid = $('#galleryGrid');
    if (grid) grid.innerHTML = `<p class="chart-loading">图件档案读取失败。请刷新重试，或直接访问 <a class="text-link" href="/api/group-results" target="_blank" rel="noopener">/api/group-results</a>。</p>`;
    const list = $('#archiveList');
    if (list) list.innerHTML = `<div class="art-empty"><b>成果库暂时不可用</b>未能读取成果清单。请刷新页面重试，或直接访问 <a class="text-link" href="/api/group-results" target="_blank" rel="noopener">/api/group-results</a>。</div>`;
    const toggle = $('#galleryToggle');
    if (toggle) toggle.hidden = true;
  }

  async function loadArchive() {
    if (store.loading || store.loaded) return;
    store.loading = true;
    try {
      const res = await fetch('/api/group-results', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const groups = await res.json();
      const comp = Array.isArray(groups) ? groups.find((g) => g && g.id === 'composite') : null;
      if (!comp || !Array.isArray(comp.artifacts)) throw new Error('composite artifacts missing');
      const ui = (comp.metadata && comp.metadata.composite_ui) || {};
      const hide = new Set(Array.isArray(ui.hide_artifacts) ? ui.hide_artifacts : []);
      const notes = {};
      for (const arr of [ui.featured_images, ui.more_images]) {
        if (Array.isArray(arr)) arr.forEach((x) => { if (x && x.path && x.note) notes[x.path] = x.note; });
      }
      store.notes = notes;
      store.artifacts = comp.artifacts;
      store.visible = comp.artifacts.filter((a) => a && a.path && !hide.has(a.path));
      store.gallery = store.visible.filter((a) => a.type === 'image');
      store.loaded = true;
      store.loading = false;
      renderGallery();
      renderArchiveFilters();
      renderArchiveList();
      const ac = $('#archiveCount');
      if (ac) ac.textContent = String(store.visible.length);
    } catch (err) {
      store.loading = false;
      archiveError(err);
    }
  }

  function initArchiveUI() {
    const lb = $('#lightbox');
    const ar = $('#archiveDialog');
    const grid = $('#galleryGrid');
    const toggle = $('#galleryToggle');
    if (toggle) {
      toggle.addEventListener('click', () => {
        if (!grid) return;
        const expanded = grid.classList.toggle('is-expanded');
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.textContent = expanded ? '收起图件' : `展开全部 ${store.gallery.length || 19} 幅`;
      });
    }
    if (grid) {
      grid.addEventListener('click', (e) => {
        const item = e.target.closest('.g-item');
        if (item) openLightbox(Number(item.dataset.index), item);
      });
    }
    // report plates open the same lightbox
    $$('.plate-click').forEach((el) => {
      const open = () => {
        const idx = store.gallery.findIndex((a) => a.path === el.dataset.lightboxKey);
        if (idx >= 0) openLightbox(idx, el);
        else {
          const img = el.querySelector('img');
          if (img) window.open(img.currentSrc || img.src, '_blank', 'noopener');
        }
      };
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      });
    });

    if (lb) {
      const close = $('#lightboxClose');
      if (close) close.addEventListener('click', () => lb.close());
      const prev = $('#lightboxPrev'), next = $('#lightboxNext');
      if (prev) prev.addEventListener('click', () => openLightbox(store.lbIndex - 1));
      if (next) next.addEventListener('click', () => openLightbox(store.lbIndex + 1));
      lb.addEventListener('click', (e) => { if (e.target === lb) lb.close(); });
      lb.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft') { e.preventDefault(); openLightbox(store.lbIndex - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); openLightbox(store.lbIndex + 1); }
      });
      lb.addEventListener('close', () => {
        syncModalLock();
        const rf = store.lbReturn;
        if (rf && document.contains(rf)) { try { rf.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
      });
    }

    if (ar) {
      const close = $('#archiveClose');
      if (close) close.addEventListener('click', () => ar.close());
      ar.addEventListener('click', (e) => { if (e.target === ar) ar.close(); });
      ar.addEventListener('close', () => {
        syncModalLock();
        const rf = store.archiveReturn;
        if (rf && document.contains(rf)) { try { rf.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
      });
      const openBtn = $('#openArchive');
      if (openBtn) {
        openBtn.addEventListener('click', () => {
          if (signal.playing) stopPlay();
          store.archiveReturn = document.activeElement;
          if (!store.loaded) loadArchive();
          ar.showModal();
          syncModalLock();
          const search = $('#archiveSearch');
          if (search && window.innerWidth > 760) setTimeout(() => { try { search.focus({ preventScroll: true }); } catch (e) { /* noop */ } }, 60);
        });
      }
      const filters = $('#archiveFilters');
      if (filters) {
        filters.addEventListener('click', (e) => {
          const chip = e.target.closest('.filter-chip');
          if (chip) setArchiveFilter(chip.dataset.filter);
        });
      }
      const search = $('#archiveSearch');
      const clear = $('#archiveSearchClear');
      if (search) {
        const doSearch = debounce(() => {
          store.archiveQuery = search.value || '';
          if (clear) clear.hidden = !store.archiveQuery;
          renderArchiveList();
          const list = $('#archiveList');
          if (list) list.scrollTop = 0;
        }, 90);
        search.addEventListener('input', doSearch);
        search.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); if (search.value) { search.value = ''; doSearch(); } } });
      }
      if (clear) {
        clear.addEventListener('click', () => {
          if (search) { search.value = ''; search.focus(); }
          store.archiveQuery = '';
          clear.hidden = true;
          renderArchiveList();
        });
      }
    }
  }

  /* ------------------------------------------------------------------------
     Export dialog: reading-edition print + 53-page report + summary downloads
     ------------------------------------------------------------------------ */
  let printSnapshot = null;

  function preparePrint() {
    if (printSnapshot) return;
    const details = $$('details');
    const grid = $('#galleryGrid');
    const summarySpans = $$('.limit-details summary span');
    printSnapshot = {
      details: details.map((el) => ({ el, open: el.open })),
      galleryExpanded: !!(grid && grid.classList.contains('is-expanded')),
      summarySpans: summarySpans.map((el) => ({ el, text: el.textContent }))
    };
    details.forEach((el) => { el.open = true; });
    summarySpans.forEach((el) => { el.textContent = el.textContent.replace(/^展开\s*/, ''); });
    if (grid) grid.classList.add('is-expanded');
    // Warm any remaining lazy images immediately; the print button awaits them.
    $$('#galleryGrid img').forEach((img) => { img.loading = 'eager'; });
    document.body.classList.add('print-prep');
  }

  function restorePrint() {
    const snap = printSnapshot;
    if (!snap) return;
    snap.details.forEach((x) => { x.el.open = x.open; });
    snap.summarySpans.forEach((x) => { x.el.textContent = x.text; });
    const grid = $('#galleryGrid');
    if (grid) grid.classList.toggle('is-expanded', snap.galleryExpanded);
    const toggle = $('#galleryToggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(snap.galleryExpanded));
      toggle.textContent = snap.galleryExpanded ? '收起图件' : `展开全部 ${store.gallery.length || 19} 幅`;
    }
    document.body.classList.remove('print-prep');
    printSnapshot = null;
  }

  function waitForImages(timeout = 6000) {
    const imgs = $$('img').filter((img) => img.getAttribute('src'));
    const waits = imgs.map((img) => new Promise((resolve) => {
      if (img.complete) { resolve(); return; }
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    }));
    return Promise.race([
      Promise.all(waits),
      new Promise((resolve) => setTimeout(resolve, timeout))
    ]);
  }

  function downloadSummaryMarkdown() {
    const md = [
      '# 综合分析 · 研究总览｜智析鹏城',
      '',
      '> 办公与住宅，热点最亲近。',
      '> 先 500 m 格网、后格级 Gi*：办公—住宅热点重叠最高（J=.133），商办并不更高，H2 不支持；7 天时序显示办公上午、商业下午最同步，周末减弱；活动—租金关系还受土地建设状态调节。',
      '',
      '## 关键读数',
      '',
      '| 指标 | 数值 | 口径 |',
      '|---|---|---|',
      '| 同址位置 | 4,539（商铺 779 / 办公 678 / 住宅 3,082） | 三类租金同址归并 |',
      '| 500 m 有样本格 | 1,708（526 / 439 / 1,431） | 主口径 n≥1，三类共同 125 格 |',
      '| 格级热点格 | 61 / 110 / 308 | 商 / 办 / 住，Gi* k=15，BH q<.05 |',
      '| 办住热点重叠 | J=.133（商办 .075 / 商住 .070） | Jaccard，1,708 格 |',
      '| 手机信令 | 147.5 万点/日，去重 10,327,936 点 | 2024-06-14—20，1/512 抽样，1 km 聚合 |',
      '| 小时活动—租金峰值 | 办公 10 时 .343 / 商业 15 时 .312 / 住宅 1 时 −.127 | Spearman ρ |',
      '| 1 km 活动—租金 | .369 / .368 / .203；新增建设办公 .447；持续非建设住宅 −.153 | Spearman ρ |',
      '| 建成环境 | 办公—地铁 1500 m .60 / 路网 .47 | Spearman ρ，全部 n≥1 格 |',
      '',
      '## 四条判断',
      '',
      '- **H1 部分支持**：三类均显著；500 m Moran 办公 .540 / 住宅 .527 / 商业 .196，只有办公高于住宅。',
      '- **H2 不支持**：Jaccard 办住 .133 > 商办 .075 > 商住 .070；办住重叠最高，商办并不更高。',
      '- **H3 部分支持**：住宅更分散、绿地相关最高（.35）；商业路网 .35 低于住宅 .39，“更依赖路网”不成立；办公地铁 .60 最强。',
      '- **H4 支持**：高活动前 20% 的 342 格覆盖热点：办公 60.0% / 商业 47.5% / 住宅 26.6%。',
      '',
      '## 方法与边界',
      '',
      '- 主口径：统一 500 m 格网 → 格级 Gi*（k=15、含自身、行标准化、双侧 p + BH q<.05）；先格网、后热点；点级 Gi* 仅位置层敏感性，两类热点不可相加。',
      '- 手机信令：1/512 抽样、模态主格、仅 1 周且周末仅 2 天；时序与土地分析使用去重 10,327,936 点。',
      '- 1 km 分地类样本有限（非建设办公 n=22、住宅 n=111、商业 n=33），仅作探索性证据；相关不代表因果。',
      '- 租金为不同年份单期挂牌 / 报价（商铺 2023 / 办公 2024 / 住宅 2025-05），非成交价。',
      '',
      '## 来源与延伸阅读',
      '',
      '- 在线大屏：http://127.0.0.1:8011/composite.html',
      '- 平台分析报告（按问题即时生成）：http://127.0.0.1:8011/composite-report.html',
      '- 数据与图件：平台综合分析成果；本摘要为阅读辅助，统计口径以报告与成果表为准。',
      ''
    ].join('\n');
    const blob = new Blob(['\ufeff' + md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'zhixipengcheng_composite_summary.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    const btn = $('#downloadSummary');
    if (btn) {
      const old = btn.textContent;
      btn.textContent = '已生成 Markdown 摘要 ✓';
      setTimeout(() => { btn.textContent = old; }, 1800);
    }
  }

  function initExportUI() {
    const dlg = $('#exportDialog');
    if (!dlg) return;
    const close = $('#exportClose');
    if (close) close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => {
      syncModalLock();
      const rf = store.exportReturn;
      if (rf && document.contains(rf)) { try { rf.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
    });
    const open = (trigger) => {
      if (signal.playing) stopPlay();
      store.exportReturn = trigger || document.activeElement;
      if (!dlg.open) dlg.showModal();
      syncModalLock();
      setTimeout(() => {
        const btn = $('#openPlatformReport') || $('#printReportBtn');
        if (btn) { try { btn.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
      }, 70);
    };
    $$('[data-open-export]').forEach((btn) => btn.addEventListener('click', (e) => {
      e.preventDefault();
      open(btn);
    }));
    const printBtn = $('#printReportBtn');
    if (printBtn) {
      printBtn.addEventListener('click', async () => {
        if (printBtn.dataset.busy === '1') return;
        printBtn.dataset.busy = '1';
        const old = printBtn.innerHTML;
        printBtn.textContent = '正在准备打印版…';
        printBtn.disabled = true;
        preparePrint();
        await waitForImages(6000);
        await new Promise((r) => setTimeout(r, 120));
        printBtn.disabled = false;
        printBtn.innerHTML = old;
        printBtn.dataset.busy = '';
        window.print();
      });
    }
    const summary = $('#downloadSummary');
    if (summary) summary.addEventListener('click', downloadSummaryMarkdown);
    window.addEventListener('beforeprint', preparePrint);
    window.addEventListener('afterprint', restorePrint);
  }

  /* ------------------------------------------------------------------------
     Map verification drawer (iframe embedded explorer, layer + ctx deep links)
     ------------------------------------------------------------------------ */
  let mapSlowTimer = 0;
  let mapReadyTimer = 0;

  function mapExplorerUrl(layer, ctx, embed) {
    const q = new URLSearchParams();
    q.set('mode', 'composite');
    q.set('explore', '1');
    if (embed) q.set('embed', '1');
    if (layer) q.set('layer', layer);
    if (ctx) q.set('ctx', ctx);
    return '/index.html?' + q.toString();
  }

  function openMapDialog(opts) {
    const dlg = $('#mapDialog');
    if (!dlg) return;
    if (signal.playing) stopPlay();
    const layer = opts.layer || 'grid500_commercial';
    const ctx = opts.ctx || 'hero';
    const title = opts.title || layer;
    store.mapLayer = layer;
    store.mapCtx = ctx;
    store.mapTitle = title;
    store.mapReturn = opts.trigger || document.activeElement;
    store.mapScrollY = window.scrollY || window.pageYOffset || 0;
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('#mapDialogCtx', title);
    set('#mapFootLayer', `底图图层：${layer} · ctx=${ctx}`);
    set('#mapFrameLayerHint', `图层：${layer}`);
    const newLink = $('#mapDialogNew');
    if (newLink) newLink.href = mapExplorerUrl(layer, ctx, false);
    const loading = $('#mapFrameLoading');
    if (loading) loading.hidden = false;
    const slow = $('#mapFrameSlow');
    if (slow) slow.hidden = true;
    clearTimeout(mapSlowTimer);
    clearInterval(mapReadyTimer);
    mapSlowTimer = setTimeout(() => {
      if (dlg.open && loading && !loading.hidden && slow) slow.hidden = false;
    }, 9000);
    const frame = $('#mapFrame');
    if (frame) frame.src = mapExplorerUrl(layer, ctx, true);
    if (!dlg.open) dlg.showModal();
    syncModalLock();
    setTimeout(() => {
      const c = $('#mapDialogClose');
      if (c) { try { c.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
    }, 70);
  }

  function initMapVerifyUI() {
    const dlg = $('#mapDialog');
    if (!dlg) return;
    $$('.map-verify-btn').forEach((el) => el.addEventListener('click', (e) => {
      e.preventDefault();
      openMapDialog({ layer: el.dataset.layer, ctx: el.dataset.ctx, title: el.dataset.mapTitle, trigger: el });
    }));
    const close = $('#mapDialogClose');
    if (close) close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    const frame = $('#mapFrame');
    if (frame) frame.addEventListener('load', () => {
      if (!dlg.open) return;
      let href = '';
      try { href = frame.contentWindow.location.href || ''; } catch (e) { /* noop */ }
      if (!href || href === 'about:blank') return;
      // The platform page loads before the explorer's first layer is painted.
      // Keep the loading veil until the selected layer has actually rendered.
      clearInterval(mapReadyTimer);
      let tries = 0;
      const check = () => {
        if (!dlg.open) { clearInterval(mapReadyTimer); return; }
        tries += 1;
        let ready = false;
        try {
          const w = frame.contentWindow;
          const doc = w.document;
          const hasUi = !!doc.querySelector('#group-layer') || !!doc.querySelector('#cxe-note');
          const state = (doc.querySelector('#map-state') || {}).textContent || '';
          const busy = /切换中|加载数据/.test(state);
          const hasCanvas = doc.querySelectorAll('canvas').length > 0;
          const timelineOk = store.mapLayer !== 'signal-time' || !!doc.querySelector('#signal-timeline:not([hidden])');
          ready = hasUi && hasCanvas && !busy && timelineOk;
        } catch (e) { /* cross-origin guard */ }
        if (ready || tries >= 80) {
          clearInterval(mapReadyTimer);
          setTimeout(() => {
            if (!dlg.open) return;
            const loading = $('#mapFrameLoading');
            if (loading) loading.hidden = true;
            clearTimeout(mapSlowTimer);
          }, 380);
        }
      };
      mapReadyTimer = setInterval(check, 150);
    });
    dlg.addEventListener('close', () => {
      clearTimeout(mapSlowTimer);
      clearInterval(mapReadyTimer);
      const y = store.mapScrollY;
      syncModalLock();
      const rf = store.mapReturn;
      window.setTimeout(() => {
        if (Math.abs((window.scrollY || 0) - y) > 2) window.scrollTo(0, y);
        if (rf && document.contains(rf)) { try { rf.focus({ preventScroll: true }); } catch (e) { /* noop */ } }
      }, 20);
    });
  }

  /* ------------------------------------------------------------------------
     Navigation, scroll UI, reveal
     ------------------------------------------------------------------------ */
  function initNav() {
    const toggle = $('#navToggle');
    const nav = $('#primaryNav');
    if (!toggle || !nav) return;
    const setOpen = (open) => {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? '关闭导航菜单' : '打开导航菜单');
    };
    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(!nav.classList.contains('is-open'));
    });
    nav.addEventListener('click', (e) => { if (e.target.closest('a, .nav-menu-btn')) setOpen(false); });
    document.addEventListener('click', (e) => {
      if (!nav.classList.contains('is-open')) return;
      if (!nav.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) {
        setOpen(false);
        toggle.focus();
      }
    });
    window.addEventListener('resize', () => { if (window.innerWidth > 1000) setOpen(false); }, { passive: true });
  }

  function initScrollUI() {
    const progress = $('#scrollProgress');
    const bar = $('#chapterBar');
    const chapterLinks = $$('.chapter-links a');
    const sections = ['spatial', 'signal', 'land', 'method', 'evidence'].map((id) => document.getElementById(id)).filter(Boolean);
    const hero = $('.hero');
    let ticking = false;
    const update = () => {
      ticking = false;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const y = window.scrollY || window.pageYOffset || 0;
      if (progress) progress.style.transform = `scaleX(${clamp(y / max, 0, 1).toFixed(4)})`;
      const heroH = hero ? hero.offsetHeight : 900;
      if (bar) bar.classList.toggle('is-visible', y > Math.max(360, heroH - 160));
      let activeId = '';
      for (const sec of sections) {
        if (sec.getBoundingClientRect().top <= 170) activeId = sec.id;
      }
      chapterLinks.forEach((a) => {
        const on = a.dataset.chapter === activeId;
        a.classList.toggle('is-active', on);
        if (on) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
      });
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    update();
  }

  function initReveal() {
    const els = $$('.reveal');
    if (!els.length) return;
    const showAll = () => els.forEach((el) => el.classList.add('is-in'));
    if (reduceMotion.matches || !('IntersectionObserver' in window)) { showAll(); return; }
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
      }
    }, { rootMargin: '0px 0px -7% 0px', threshold: 0.05 });
    els.forEach((el) => io.observe(el));
    // Safety: never leave content hidden for long or in print/automation.
    window.setTimeout(showAll, 3600);
  }

  /* ------------------------------------------------------------------------
     Init
     ------------------------------------------------------------------------ */
  function initCharts() {
    renderJaccard();
    buildMatrix();
    buildDailyBars();
    const mh = $('#moranChart'); if (mh) observeWidth(mh, drawMoran);
    const hh = $('#hourlyChart'); if (hh) observeWidth(hh, drawHourly);
    const bh = $('#builtChart'); if (bh) observeWidth(bh, drawBuilt);
  }

  function safe(name, fn) {
    try { fn(); } catch (err) { console.error('[composite] ' + name + ' init failed', err); }
  }

  function init() {
    safe('nav', initNav);
    safe('scroll', initScrollUI);
    safe('reveal', initReveal);
    safe('charts', initCharts);
    safe('signal', initSignalMap);
    safe('archiveUI', initArchiveUI);
    safe('archiveLoad', loadArchive);
    safe('exportUI', initExportUI);
    safe('mapVerify', initMapVerifyUI);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
