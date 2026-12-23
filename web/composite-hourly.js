/* 手机信令 · 24 小时日内变化（独立模块；读取 signal_hourly_1km.json） */
(() => {
  const $ = (s) => document.querySelector(s);
  const pad2 = (n) => String(n).padStart(2, '0');
  const DATA_URL = '/composite-assets/signal_hourly_1km.json';
  const SET_LABEL = { all: '全部 7 天', weekday: '工作日', weekend: '周末' };
  const SET_SHORT = { all: '7 天同时段', weekday: '工作日同时段', weekend: '周末同时段' };
  const state = { data: null, hour: 18, set: 'all', playing: false, timer: null, lines: null, raf: 0 };

  function classOf(v, breaks) {
    let i = 0;
    while (i < breaks.length && v >= breaks[i]) i++;
    return i;
  }
  function haversine(a, b) {
    if (!a || !b) return null;
    const R = 6371.0088, p1 = a[1] * Math.PI / 180, p2 = b[1] * Math.PI / 180;
    const dp = p2 - p1, dl = (b[0] - a[0]) * Math.PI / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function fmtWan(v) { return (v / 1e4).toFixed(v >= 1e6 ? 1 : 2).replace(/0$/, '') + ' 万点'; }

  function collectLines(fc, out) {
    if (!fc || !fc.features) return;
    const walk = (c) => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === 'number') return;
      if (Array.isArray(c[0]) && Array.isArray(c[0][0])) {
        // list of lines / rings
        if (typeof c[0][0][0] === 'number') { out.push(c); return; }
        c.forEach(walk);
      } else if (Array.isArray(c[0]) && typeof c[0][0] === 'number') {
        out.push(c);
      }
    };
    for (const f of fc.features) {
      const g = f.geometry;
      if (!g) continue;
      if (g.type === 'LineString' || g.type === 'MultiLineString' || g.type === 'Polygon' || g.type === 'MultiPolygon') walk(g.coordinates);
    }
  }

  function boundsOf() {
    const d = state.data;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (d && d.cells) for (const c of d.cells) for (const p of c[2]) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    if (!isFinite(x0)) return [113.72, 22.40, 114.69, 22.90];
    return [x0, y0, x1, y1];
  }

  function resize() {
    const cv = $('#hourMap'), wrap = $('#hourMapWrap');
    if (!cv || !wrap) return;
    const r = wrap.getBoundingClientRect();
    if (r.width < 5 || r.height < 5) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(r.width * dpr);
    cv.height = Math.round(r.height * dpr);
    state.w = r.width; state.h = r.height; state.dpr = dpr;
    draw();
  }

  function draw() {
    const cv = $('#hourMap');
    if (!cv || !state.data || !state.w) return;
    const ctx = cv.getContext('2d');
    const { w, h, dpr } = state;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const b = boundsOf();
    const pad = 18;
    const lat0 = (b[1] + b[3]) / 2 * Math.PI / 180;
    const cos = Math.cos(lat0);
    const sx = (w - pad * 2) / ((b[2] - b[0]) * cos), sy = (h - pad * 2) / (b[3] - b[1]);
    const s = Math.min(sx, sy);
    const ox = (w - (b[2] - b[0]) * cos * s) / 2 - b[0] * cos * s;
    const oy = (h - (b[3] - b[1]) * s) / 2 + b[3] * s;
    const P = (p) => [ox + p[0] * cos * s, oy - p[1] * s];
    const vals = state.data.series[state.set][state.hour];
    const colors = state.data.legend.map((l) => l.color);
    const breaks = state.data.breaks;
    // heat cells
    ctx.globalAlpha = 0.86;
    for (let k = 0; k < state.data.cells.length; k++) {
      const v = vals[k];
      if (!v) continue;
      const ring = state.data.cells[k][2];
      ctx.beginPath();
      for (let j = 0; j < ring.length; j++) { const q = P(ring[j]); if (j === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); }
      ctx.closePath();
      ctx.fillStyle = colors[classOf(v, breaks)] || colors[2];
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    // boundary / district lines
    if (state.lines) {
      const drawLines = (arr, color, width) => {
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
        for (const line of arr) {
          ctx.beginPath();
          for (let j = 0; j < line.length; j++) { const q = P(line[j]); if (j === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); }
          ctx.stroke();
        }
      };
      drawLines(state.lines.district, 'rgba(170,198,191,.28)', 0.7);
      drawLines(state.lines.boundary, 'rgba(225,240,230,.72)', 1.15);
    }
    // activity centroid
    const c = (state.data.centroids[state.set] || [])[state.hour];
    if (c) {
      const q = P(c);
      ctx.beginPath(); ctx.arc(q[0], q[1], 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,220,160,.14)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,226,174,.9)'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.beginPath(); ctx.arc(q[0], q[1], 2.8, 0, Math.PI * 2); ctx.fillStyle = '#ffe0a3'; ctx.fill();
      ctx.font = '600 10px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,16,20,.82)'; ctx.strokeText('活动重心', q[0] + 10, q[1] - 9);
      ctx.fillStyle = '#ffe6bc'; ctx.fillText('活动重心', q[0] + 10, q[1] - 9);
    }
  }

  function profileSvg(vals, hour, stats) {
    const W = 560, H = 150, l = 30, r = 14, t = 16, b = 24;
    const max = Math.max(...vals) * 1.15 || 1;
    const x = (i) => l + i / 23 * (W - l - r);
    const y = (v) => t + (1 - v / max) * (H - t - b);
    const pts = vals.map((v, i) => [x(i), y(v)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const area = `${line} L${x(23).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
    const ticks = [0, 6, 12, 18, 23];
    const grids = [0, .5, 1].map((f) => {
      const yy = y(max * f).toFixed(1);
      return `<line x1="${l}" x2="${W - r}" y1="${yy}" y2="${yy}" stroke="rgba(185,210,196,.14)" stroke-dasharray="2 4"/>` +
        `<text x="${l - 6}" y="${+yy + 3}" text-anchor="end" font-size="8" fill="#8fa9a5">${(max * f / 1e4).toFixed(0)}</text>`;
    }).join('');
    const xlabels = ticks.map((i) => `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === 23 ? 'end' : 'middle'}" font-size="8" fill="#8fa9a5">${pad2(i)}:00</text>`).join('');
    const cur = pts[hour], peak = pts[stats.peak_hour];
    const label = hour === stats.peak_hour ? '峰值' : hour === stats.low_hour ? '低谷' : '';
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="24 小时活动曲线，${state.set === 'all' ? '全部 7 天' : SET_LABEL[state.set]}按小时日均活动点，当前 ${pad2(hour)} 时。">
      <defs><linearGradient id="hgrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7ac9b8" stop-opacity=".34"/><stop offset="1" stop-color="#7ac9b8" stop-opacity=".02"/></linearGradient></defs>
      ${grids}${xlabels}
      <path d="${area}" fill="url(#hgrad)"/>
      <path d="${line}" fill="none" stroke="#7fd3c0" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${peak[0].toFixed(1)}" cy="${peak[1].toFixed(1)}" r="2.6" fill="#f4cf96"/>
      <text x="${Math.min(W - r - 4, peak[0]).toFixed(1)}" y="${(peak[1] - 7).toFixed(1)}" text-anchor="middle" font-size="8" fill="#f2d19e">峰 ${pad2(stats.peak_hour)}时</text>
      <line x1="${cur[0].toFixed(1)}" x2="${cur[0].toFixed(1)}" y1="${t}" y2="${H - b}" stroke="rgba(246,206,143,.38)" stroke-dasharray="2 3"/>
      <circle cx="${cur[0].toFixed(1)}" cy="${cur[1].toFixed(1)}" r="4.2" fill="#f8d7a1" stroke="#142e34" stroke-width="1.4"/>
      ${label ? `<text x="${Math.min(W - r - 4, cur[0] + 6).toFixed(1)}" y="${Math.max(t + 9, cur[1] - 9).toFixed(1)}" font-size="8.5" fill="#ffe2b1">${label}</text>` : ''}
    </svg>`;
  }

  function shiftText() {
    const cs = state.data.centroids[state.set] || [];
    const prev = (state.hour + 23) % 24;
    const d = haversine(cs[state.hour], cs[prev]);
    const label = state.hour === 0 ? '较 23 时' : '较上一时段';
    return d == null ? '—' : `${label} ${d.toFixed(2)} km`;
  }

  function updateUI() {
    const d = state.data; if (!d) return;
    const set = state.set, hour = state.hour;
    const stats = d.stats[set];
    const vals = d.series[set][hour];
    const points = vals.reduce((a, b) => a + b, 0);
    const days = d.meta.days[set];
    const share = stats.total ? points / stats.total * 100 : 0;
    $('#hourBig').textContent = pad2(hour);
    $('#hourLabel').textContent = `${pad2(hour)}:00–${pad2(hour)}:59`;
    $('#hourTag').textContent = hour === stats.peak_hour ? '城市活动峰值时段' : hour === stats.low_hour ? '全天活动低谷时段' : '城市活动时段';
    $('#hourPoints').textContent = fmtWan(points);
    $('#hourAvg').textContent = `${(points / days / 1e4).toFixed(2)} 万点/日`;
    $('#hourShare').textContent = `${share.toFixed(1)}%`;
    $('#hourShift').textContent = shiftText();
    $('#hourSetLabel').textContent = SET_SHORT[set];
    $('#hourFootSet').textContent = `${SET_LABEL[set]} · ${days} 天合计`;
    $('#hourUnit').textContent = '万点 / 日';
    $('#hourLegend').innerHTML = `<b>同时段活动点</b>` + d.legend.map((l) => `<span><i style="--c:${l.color}"></i>${l.label}</span>`).join('');
    $('#hourProfile').innerHTML = profileSvg(d.profiles[set], hour, stats);
    $('#hourSlider').value = hour;
    $('#hourSlider').style.setProperty('--fill', (hour / 23 * 100).toFixed(1) + '%');
    $('#hourSlider').setAttribute('aria-valuetext', `${pad2(hour)} 时，${SET_LABEL[set]}同时段活动点 ${fmtWan(points)}`);
    document.querySelectorAll('.hour-modes button').forEach((b) => {
      const on = b.dataset.hourset === set;
      b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on));
    });
  }

  function scheduleDraw() {
    if (state.raf) return;
    state.raf = requestAnimationFrame(() => { state.raf = 0; draw(); });
  }

  function setHour(h, fromPlay = false) {
    state.hour = Math.max(0, Math.min(23, Number(h) || 0));
    updateUI(); scheduleDraw();
    if (!fromPlay && state.playing) stopPlay();
  }
  function setGroup(g) {
    if (!state.data || !state.data.series[g]) return;
    state.set = g; updateUI(); scheduleDraw();
  }
  function stopPlay() {
    state.playing = false; clearInterval(state.timer); state.timer = null;
    const b = $('#hourPlay'); if (b) { b.classList.remove('is-playing'); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', '自动播放 24 小时'); }
  }
  function startPlay() {
    if (!state.data || state.playing) return;
    state.playing = true;
    const b = $('#hourPlay'); if (b) { b.classList.add('is-playing'); b.setAttribute('aria-pressed', 'true'); b.setAttribute('aria-label', '暂停自动播放 24 小时'); }
    state.timer = setInterval(() => setHour((state.hour + 1) % 24, true), 650);
  }
  function togglePlay() { if (state.playing) stopPlay(); else startPlay(); }

  async function init() {
    const block = $('#hourBlock'); if (!block) return;
    const slider = $('#hourSlider');
    slider.addEventListener('input', () => setHour(Number(slider.value)));
    $('#hourPlay').addEventListener('click', togglePlay);
    document.querySelectorAll('.hour-modes button').forEach((b) => b.addEventListener('click', () => { stopPlay(); setGroup(b.dataset.hourset); }));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!block.contains(document.activeElement) && document.activeElement !== document.body) return;
      e.preventDefault(); stopPlay(); setHour((state.hour + (e.key === 'ArrowRight' ? 1 : 23)) % 24);
    });
    try {
      const [data, boundary, districts] = await Promise.all([
        fetch(DATA_URL).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
        fetch('/maps/boundary.geojson').then((r) => r.ok ? r.json() : null).catch(() => null),
        fetch('/maps/districts.geojson').then((r) => r.ok ? r.json() : null).catch(() => null),
      ]);
      state.data = data;
      const lines = { boundary: [], district: [] };
      if (boundary) collectLines(boundary, lines.boundary);
      if (districts) collectLines(districts, lines.district);
      state.lines = lines;
      state.hour = data.stats.all.peak_hour;
      state.set = 'all';
      $('#hourLoading').hidden = true;
      updateUI();
      if (window.ResizeObserver) new ResizeObserver(resize).observe($('#hourMapWrap'));
      window.addEventListener('resize', resize);
      resize();
      // Make sure the first paint happens even if the panel is below the fold.
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { resize(); } }, { threshold: .05 });
        io.observe(block);
      }
    } catch (e) {
      console.error('[hourly] load failed', e);
      $('#hourLoading').innerHTML = '<p>24 小时活动数据加载失败，请刷新重试。</p>';
    }
  }
  document.addEventListener('DOMContentLoaded', init);
})();
