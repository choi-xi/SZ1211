/* ==========================================================================
 * 智绘鹏城 · Web 静态版引导脚本（boot.js）
 * --------------------------------------------------------------------------
 * 设计原则：**母版的前端设计与 DOM 一个都不改**。
 *   1) 复用母版 index.html 的全部结构与内联样式、复用 style.css 原样；
 *   2) 只把"三维场景 <div id="map">" 换成一个 Canvas 2D 底图（行政区 + 路网 + 原版图标）；
 *   3) 数据改为 fetch 静态化 JSON（data/*.json），不再依赖 iServer / iClientX / API Key；
 *   4) 面板、工具栏、登录页、时光长河、APEC 专题的交互按母版原有 id/class 重新接线。
 * ========================================================================== */
'use strict';

/* ── 基础工具 ─────────────────────────────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let _toastTimer = null;
function toast(msg, ms = 2600) {
  let el = $('.sx-toast');
  if (!el) { el = document.createElement('div'); el.className = 'sx-toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

async function getJSON(p) {
  const r = await fetch(p, { cache: 'force-cache' });
  if (!r.ok) throw new Error(`${p} → HTTP ${r.status}`);
  return r.json();
}

/* ── 全局状态 ─────────────────────────────────────────────── */
const S = {
  data: {},
  mode: 'physical',            // physical | cultural
  poi: null,
  place: null,
  poem: null,
  heatmap: false,
  heatRadius: 2000,
  gradient: 'neon',
  labels: { poi: true, poem: false },
  history: { idx: 0, playing: false, timer: null },
  apec: { idx: 0, playing: false, timer: null },
  reviews: {},                 // { poiId: [{score,text,time}] }
};

/* ── 地图（Canvas 2D） ────────────────────────────────────── */
const M = { W: 0, H: 0, s: 1, ox: 0, oy: 0, x0: 0, y1: 0, k: 1, tx: 0, ty: 0 };
const ICON = { poi: null, poem: null };
const HITS = [];               // 命中检测：[{x,y,type,item}]
let cv = null, ctx = null, labelEl = null, rafPending = false, dragging = null;

/* ── 在线底图：高德卫星影像（唯一底图，不提供其它底图选择） ─────
 * 瓦片：https://webst{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}
 * 1) 高德瓦片是 GCJ-02（火星坐标），本项目矢量数据是 WGS84，因此每张瓦片按它四角的
 *    GCJ 经纬度反算成 WGS84 再投影，避免整体偏移（深圳约 500 m，肉眼非常明显）。
 * 2) 高德响应带 Access-Control-Allow-Origin: *，配合 crossOrigin='anonymous' 就能安全
 *    画进 Canvas —— 画布不被污染，「城市肌理海报」导出仍然可用。
 * 3) 拿不到瓦片（断网 / 被拦截）时自动退回「本地边界 + 路网」纯矢量底图，不会白屏。
 */
const AMAP = {
  tpl: 'https://webst{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
  subs: ['01', '02', '03', '04'],
  cache: new Map(),
  okCount: 0,
  failCount: 0,
  warned: false,
};

function amapTileUrl(z, x, y) {
  const s = AMAP.subs[(x + y) % AMAP.subs.length];
  return AMAP.tpl.replace('{s}', s).replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

function amapTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  let im = AMAP.cache.get(key);
  if (im) return im;
  im = new Image();
  im.crossOrigin = 'anonymous';
  im.onload = () => { AMAP.okCount++; scheduleDraw(); };
  im.onerror = () => {
    AMAP.failCount++;
    AMAP.cache.delete(key);
    if (!AMAP.warned && AMAP.okCount === 0 && AMAP.failCount > 3) {
      AMAP.warned = true;
      toast('在线卫星底图不可用（网络受限），已使用本地矢量底图', 4200);
    }
  };
  im.src = amapTileUrl(z, x, y);
  AMAP.cache.set(key, im);
  return im;
}

/* 屏幕坐标 → 经纬度（视野反算，供瓦片范围计算用） */
const lonAt = (x) => M.x0 + ((x - M.W / 2 - M.tx) / M.k + M.W / 2 - M.ox) / M.s;
const latAt = (y) => M.y1 - ((y - M.H / 2 - M.ty) / M.k + M.H / 2 - M.oy) / M.s;

/* GCJ-02 ⇄ WGS84（公开标准算法，用于高德瓦片纠偏） */
const GCJ = { a: 6378245.0, ee: 0.00669342162296594323 };
const outOfChina = (lon, lat) => !(lon > 73.66 && lon < 135.05 && lat > 3.86 && lat < 53.55);

function _transLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  r += ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) / 3;
  r += ((160 * Math.sin((y / 12) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30)) * 2) / 3;
  return r;
}
function _transLon(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  r += ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) / 3;
  r += ((150 * Math.sin((x / 12) * Math.PI) + 300 * Math.sin((x / 30) * Math.PI)) * 2) / 3;
  return r;
}
function wgs2gcj(lon, lat) {
  if (outOfChina(lon, lat)) return [lon, lat];
  let dLat = _transLat(lon - 105, lat - 35);
  let dLon = _transLon(lon - 105, lat - 35);
  const radLat = (lat / 180) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - GCJ.ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((GCJ.a * (1 - GCJ.ee)) / (magic * sqrtMagic)) * Math.PI);
  dLon = (dLon * 180) / ((GCJ.a / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [lon + dLon, lat + dLat];
}
function gcj2wgs(lon, lat) {
  let wLon = lon, wLat = lat;
  for (let i = 0; i < 3; i++) {
    const g = wgs2gcj(wLon, wLat);
    wLon += lon - g[0];
    wLat += lat - g[1];
  }
  return [wLon, wLat];
}

/** 按当前缩放挑瓦片层级：让 1 张瓦片 ≈ 256px */
function tileZoom() {
  const pxPerDeg = M.s * M.k;
  const z = Math.round(Math.log2(Math.max(1e-6, (256 * pxPerDeg) / 360)));
  return Math.max(3, Math.min(18, z));
}

/** 画在线卫星瓦片；返回是否真的画上了（决定要不要退回纯矢量底图） */
function drawAmapTiles() {
  window.__amap = AMAP;
  if (!M.W || !M.H || !ctx) return false;
  const z = tileZoom();
  const n = 2 ** z;
  const lonL = lonAt(0) - 0.02, lonR = lonAt(M.W) + 0.02;
  const latT = latAt(0) + 0.02, latB = latAt(M.H) - 0.02;
  const toX = (lon) => Math.floor(((lon + 180) / 360) * n);
  const toY = (lat) => {
    const r = (lat * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  };
  const x0 = Math.max(0, toX(lonL)), x1 = Math.min(n - 1, toX(lonR));
  const y0 = Math.max(0, toY(latT)), y1 = Math.min(n - 1, toY(latB));
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return false;

  let drawn = 0;
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const im = amapTile(z, x, y);
      if (!im.complete || !im.naturalWidth) continue;
      const gLonL = (x / n) * 360 - 180;
      const gLonR = ((x + 1) / n) * 360 - 180;
      const gLatT = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
      const gLatB = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
      const wL = gcj2wgs(gLonL, gLatT)[0];
      const wR = gcj2wgs(gLonR, gLatB)[0];
      const wT = gcj2wgs(gLonL, gLatT)[1];
      const wB = gcj2wgs(gLonR, gLatB)[1];
      const s0 = proj(wL, wT);
      const s1 = proj(wR, wB);
      const w = s1[0] - s0[0], h = s1[1] - s0[1];
      if (w <= 0 || h <= 0) continue;
      ctx.drawImage(im, s0[0], s0[1], w + 0.6, h + 0.6);
      drawn++;
    }
  }
  return drawn > 0;
}

function initMapCanvas() {
  const host = $('#map');
  if (!host) return;
  cv = document.createElement('canvas');
  cv.className = 'map2d';
  host.appendChild(cv);
  ctx = cv.getContext('2d');

  labelEl = document.createElement('div');
  labelEl.className = 'map-label-glass';
  $('#label-overlay-container')?.appendChild(labelEl);

  const b = S.data.meta.bbox;
  M.x0 = b[0]; M.y1 = b[3]; M.baseBox = b;

  const load = (src) => new Promise((res) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => res(null);
    im.src = src;
  });
  Promise.all([load('media/ui/poi_icon.png'), load('media/ui/poem_icon.png')]).then(([a, c]) => {
    ICON.poi = a; ICON.poem = c; draw();
  });

  bindMapEvents();
  resizeMap();
  draw();
}

function resizeMap() {
  if (!cv) return;
  const box = cv.parentElement.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  M.W = Math.max(320, Math.round(box.width));
  M.H = Math.max(240, Math.round(box.height));
  cv.width = M.W * dpr; cv.height = M.H * dpr;
  cv.style.width = M.W + 'px'; cv.style.height = M.H + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const [x0, y0, x1, y1] = S.data.meta.bbox;
  const pad = 26;
  M.s = Math.min((M.W - 2 * pad) / (x1 - x0), (M.H - 2 * pad) / (y1 - y0));
  M.ox = (M.W - (x1 - x0) * M.s) / 2;
  M.oy = (M.H - (y1 - y0) * M.s) / 2;
  draw();
}

const proj = (lon, lat) => {
  const bx = M.ox + (lon - M.x0) * M.s - M.W / 2;
  const by = M.oy + (M.y1 - lat) * M.s - M.H / 2;
  return [M.W / 2 + bx * M.k + M.tx, M.H / 2 + by * M.k + M.ty];
};

function draw() {
  if (!ctx) return;
  ctx.clearRect(0, 0, M.W, M.H);
  const B = S.data.boundary;
  const hasBase = drawAmapTiles();   // 在线卫星瓦片；拿不到就退回纯矢量

  const pathRings = (rings) => {
    ctx.beginPath();
    rings.forEach((ring) => ring.forEach(([lon, lat], i) => {
      const [x, y] = proj(lon, lat);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }));
    ctx.closePath();
  };

  // 网格（无底图时才画，有底图时交给超图底图的道路/水系）
  if (!hasBase) {
    ctx.save();
    ctx.strokeStyle = 'rgba(0,242,255,.06)';
    ctx.lineWidth = 1;
    for (let lon = 113.7; lon <= 114.7; lon += 0.1) {
      const [x] = proj(lon, 22.5);
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, M.H); ctx.stroke();
    }
    for (let lat = 22.3; lat <= 22.95; lat += 0.1) {
      const [, y] = proj(114, lat);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(M.W, y); ctx.stroke();
    }
    ctx.restore();

    // 香港（弱化底）
    ctx.save();
    ctx.fillStyle = 'rgba(160,200,255,.045)';
    ctx.strokeStyle = 'rgba(140,190,255,.22)';
    ctx.lineWidth = 1;
    (B.hongkong || []).forEach((f) => { pathRings(f); ctx.fill(); ctx.stroke(); });
    ctx.restore();
  }

  // 深圳（主体，发光描边；有底图时填充减淡，避免压住超图底图）
  ctx.save();
  const g = ctx.createLinearGradient(0, 0, M.W, M.H);
  if (hasBase) {
    g.addColorStop(0, 'rgba(0,242,255,.055)');
    g.addColorStop(1, 'rgba(0,114,255,.03)');
  } else {
    g.addColorStop(0, 'rgba(0,242,255,.15)');
    g.addColorStop(.55, 'rgba(0,114,255,.10)');
    g.addColorStop(1, 'rgba(0,242,255,.04)');
  }
  ctx.fillStyle = g;
  ctx.strokeStyle = hasBase ? 'rgba(0,242,255,.62)' : 'rgba(0,242,255,.8)';
  ctx.lineWidth = hasBase ? 1.2 : 1.5;
  ctx.shadowColor = 'rgba(0,242,255,.5)';
  ctx.shadowBlur = hasBase ? 10 : 16;
  (B.shenzhen || []).forEach((f) => { pathRings(f); ctx.fill(); ctx.stroke(); });
  ctx.restore();

  // 路网（有超图底图时不再叠画，避免双重道路）
  const R = S.data.roads;
  if (!hasBase && R && R.n && M.k < 7) {
    ctx.save();
    ctx.strokeStyle = `rgba(0,242,255,${Math.max(.045, Math.min(.2, .085 * M.k))})`;
    ctx.lineWidth = .7;
    let p = 0;
    for (const n of R.n) {
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const [x, y] = proj(R.xy[(p + i) * 2] / 1e4, R.xy[(p + i) * 2 + 1] / 1e4);
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      p += n;
    }
    ctx.restore();
  }

  if (S.heatmap) drawHeat();

  // 标记（沿用母版 poi_icon / poem_icon 作为 billboard）
  HITS.length = 0;
  if (S.labels.poi) S.data.poi.forEach((p) => drawIcon(p, 'poi'));
  if (S.labels.poem) S.data.poems.forEach((p) => drawIcon(p, 'poem'));
}

function drawIcon(item, type) {
  const [x, y] = proj(item.lng, item.lat);
  if (x < -60 || y < -60 || x > M.W + 60 || y > M.H + 60) return;
  const img = ICON[type];
  const h = type === 'poi' ? 46 : 34;
  if (img && img.naturalWidth) {
    const w = h * (img.naturalWidth / img.naturalHeight);
    ctx.save();
    if (item.id === (type === 'poi' ? S.poi : S.poem)) {
      ctx.shadowColor = '#fff'; ctx.shadowBlur = 18;
    } else {
      ctx.shadowColor = 'rgba(0,242,255,.75)'; ctx.shadowBlur = 10;
    }
    ctx.drawImage(img, x - w / 2, y - h, w, h);
    ctx.restore();
    HITS.push({ x, y: y - h / 2, type, item });
  } else {
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = type === 'poi' ? '#00f2ff' : '#ffe580';
    ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10; ctx.fill();
    ctx.restore();
    HITS.push({ x, y, type, item });
  }
}

function drawHeat() {
  const list = S.heatmapLayer === 'cultural' ? S.data.poems : S.data.poi;
  const r = Math.max(14, Math.min(90, S.heatRadius / 45));
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  list.forEach((p) => {
    const [x, y] = proj(p.lng, p.lat);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    if (S.gradient === 'cyan-blue') {
      g.addColorStop(0, 'rgba(255,255,255,.55)');
      g.addColorStop(.45, 'rgba(0,242,255,.34)');
      g.addColorStop(1, 'rgba(0,114,255,0)');
    } else if (S.gradient === 'red-yellow') {
      g.addColorStop(0, 'rgba(255,255,0,.55)');
      g.addColorStop(.45, 'rgba(255,120,0,.34)');
      g.addColorStop(1, 'rgba(180,0,0,0)');
    } else {
      g.addColorStop(0, 'rgba(255,0,0,.5)');
      g.addColorStop(.3, 'rgba(255,255,0,.36)');
      g.addColorStop(.6, 'rgba(0,255,120,.26)');
      g.addColorStop(1, 'rgba(0,110,255,0)');
    }
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
  });
  ctx.restore();
}

function nearestHit(mx, my) {
  let best = null, bd = 650;
  for (const h of HITS) {
    const d = (h.x - mx) ** 2 + (h.y - my) ** 2;
    if (d < bd) { bd = d; best = h; }
  }
  return best;
}

function bindMapEvents() {
  cv.addEventListener('mousedown', (e) => {
    dragging = { x: e.offsetX, y: e.offsetY, tx: M.tx, ty: M.ty, moved: false };
    cv.classList.add('dragging');
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const r = cv.getBoundingClientRect();
    const dx = e.clientX - r.left - dragging.x;
    const dy = e.clientY - r.top - dragging.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
    M.tx = dragging.tx + dx; M.ty = dragging.ty + dy;
    scheduleDraw();
  });
  window.addEventListener('mouseup', (e) => {
    if (!dragging) return;
    const moved = dragging.moved; dragging = null;
    cv.classList.remove('dragging');
    if (moved) return;
    const r = cv.getBoundingClientRect();
    const hit = nearestHit(e.clientX - r.left, e.clientY - r.top);
    if (!hit) return;
    if (hit.type === 'poi') openPoiPanel(hit.item);
    else openCultural(hit.item.place);
  });

  cv.addEventListener('mousemove', (e) => {
    if (dragging) return;
    const hit = nearestHit(e.offsetX, e.offsetY);
    if (hit) {
      labelEl.textContent = hit.type === 'poi' ? hit.item.name : `${hit.item.title} · ${hit.item.author}`;
      labelEl.classList.toggle('poem', hit.type === 'poem');
      labelEl.style.left = hit.x + 'px';
      labelEl.style.top = (hit.y + 10) + 'px';
      labelEl.classList.add('visible');
      cv.style.cursor = 'pointer';
    } else {
      labelEl.classList.remove('visible');
      cv.style.cursor = 'grab';
    }
  });
  cv.addEventListener('mouseleave', () => labelEl && labelEl.classList.remove('visible'));

  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const mx = e.offsetX, my = e.offsetY;
    const bx = (mx - M.W / 2 - M.tx) / M.k;
    const by = (my - M.H / 2 - M.ty) / M.k;
    M.k = Math.max(.8, Math.min(9, M.k * (e.deltaY < 0 ? 1.16 : 1 / 1.16)));
    M.tx = mx - M.W / 2 - bx * M.k;
    M.ty = my - M.H / 2 - by * M.k;
    scheduleDraw();
  }, { passive: false });

  window.addEventListener('resize', () => { resizeMap(); });
}

function scheduleDraw() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; draw(); });
}

/* ── 右侧统一面板：页签切换 ───────────────────────────────── */
function switchPanelTab(tab) {
  const heat = $('#heatmap-tab-content'), review = $('#review-tab-content');
  const th = $('#tab-heatmap-header'), tr = $('#tab-review-header');
  const on = tab === 'review';
  if (heat) heat.style.display = on ? 'none' : 'flex';
  if (review) review.style.display = on ? 'flex' : 'none';
  if (th) {
    th.style.borderBottom = on ? '2px solid transparent' : '2px solid #00f2ff';
    const t = $('.tab-text', th); if (t) { t.style.color = on ? 'rgba(255,255,255,.6)' : '#00f2ff'; t.style.fontWeight = on ? 'normal' : 'bold'; }
  }
  if (tr) {
    tr.style.borderBottom = on ? '2px solid #00f2ff' : '2px solid transparent';
    const t = $('.tab-text', tr); if (t) { t.style.color = on ? '#00f2ff' : 'rgba(255,255,255,.6)'; t.style.fontWeight = on ? 'bold' : 'normal'; }
  }
  const lbl = $('#poi-review-panel .active-tab-text');
  if (lbl) lbl.textContent = on ? '地点详情' : '热力分析';
}

function openPanel() {
  const p = $('#poi-review-panel');
  if (!p) return;
  p.classList.add('active');
  p.classList.remove('collapsed');
}

/* ── POI 详情 ─────────────────────────────────────────────── */
function openPoiPanel(poi) {
  S.poi = poi.id;
  openPanel();
  switchPanelTab('review');
  $('#poi-detail-placeholder').style.display = 'none';
  $('#cultural-tabs').style.display = 'none';
  $('#poi-physical-content').style.display = 'flex';
  $('#poi-cultural-content').style.display = 'none';
  $('#cultural-filter-container').style.display = 'none';

  const title = $('#poi-title-name');
  if (title) title.textContent = poi.name;
  $('#poi-address').textContent = [poi.address || poi.region, poi.year ? `始建/年代 ${poi.year}` : ''].filter(Boolean).join(' · ');
  $('#poi-categories').innerHTML = (poi.tags || '').split(';').filter(Boolean).slice(0, 5)
    .map((t) => `<span class="sx-chip">${esc(t)}</span>`).join('');
  $('#poi-images').innerHTML = (poi.images || []).length
    ? poi.images.map((src) => `<img src="${src}" alt="${esc(poi.name)}" loading="lazy">`).join('')
    : '<div class="sx-empty">此处暂无影像档案</div>';
  $('#poi-avg-score').textContent = (poi.rating ?? 0).toFixed ? Number(poi.rating || 0).toFixed(1) : poi.rating;
  $('#poi-score-stars').innerHTML = stars(Number(poi.rating || 0));
  $('#poi-description').innerHTML = esc(poi.intro || '暂无简介').replace(/\n/g, '<br>');
  $('#poi-history').innerHTML = esc(poi.history || poi.network || '暂无史料').replace(/\n/g, '<br>');
  renderReviews(poi.id);
  draw();
}

function stars(n) {
  const full = Math.round(n);
  return '★★★★★'.slice(0, full) + '<span style="color:rgba(255,255,255,.22)">' + '★★★★★'.slice(0, 5 - full) + '</span>';
}

/* 点评（本地存储，静态版无后端） */
function loadReviews() {
  try { S.reviews = JSON.parse(localStorage.getItem('sx_reviews') || '{}'); } catch { S.reviews = {}; }
}
function saveReviews() {
  try { localStorage.setItem('sx_reviews', JSON.stringify(S.reviews)); } catch { /* 隐私模式忽略 */ }
}
function renderReviews(poiId) {
  const list = S.reviews[poiId] || [];
  const box = $('#poi-reviews-list');
  if (!list.length) {
    box.innerHTML = '<div class="sx-empty">还没有留下足迹。写下第一条属于这座城市的记忆吧。</div>';
    return;
  }
  box.innerHTML = list.map((r) => `
    <div style="padding:10px 12px;border-radius:10px;background:rgba(0,242,255,.05);border:1px solid rgba(0,242,255,.16);margin-bottom:8px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <span class="sx-stars" style="font-size:.85rem;">${stars(r.score)}</span>
        <span style="font-size:.68rem;color:rgba(255,255,255,.4)">${esc(r.time)}</span>
      </div>
      <div style="font-size:.82rem;line-height:1.6;color:rgba(255,255,255,.82);">${esc(r.text)}</div>
    </div>`).join('');
}

function bindReviewForm() {
  let picked = 0;
  const box = $('#star-rating-input');
  if (!box) return;
  $$('span', box).forEach((sp) => {
    sp.onmouseenter = () => { picked = +sp.dataset.value; };
    sp.onclick = () => {
      picked = +sp.dataset.value;
      $('#new-review-score').value = picked;
      $$('span', box).forEach((x) => { x.style.color = +x.dataset.value <= picked ? '#ff9d00' : '#555'; });
    };
  });
  $('#btn-submit-review').onclick = () => {
    if (!S.poi) return toast('请先在地图上选择一个地标');
    const score = +($('#new-review-score').value || 0);
    const text = ($('#new-review-text').value || '').trim();
    if (!score || !text) return toast('请先打分并写下内容');
    (S.reviews[S.poi] = S.reviews[S.poi] || []).unshift({
      score, text, time: new Date().toLocaleString('zh-CN', { hour12: false }),
    });
    saveReviews();
    renderReviews(S.poi);
    $('#new-review-text').value = '';
    toast('足迹已记录在本地浏览器');
  };
}

/* ── 文化记忆（诗词） ─────────────────────────────────────── */
function openCultural(place, filterTab = false) {
  S.mode = 'cultural';
  S.labels.poi = true;
  S.labels.poem = true;
  S.place = place || null;
  openPanel();
  switchPanelTab('review');
  $('#poi-detail-placeholder').style.display = 'none';
  $('#cultural-tabs').style.display = 'flex';
  $('#poi-physical-content').style.display = 'none';
  $('#poi-cultural-content').style.display = 'flex';
  $('#cultural-filter-container').style.display = filterTab ? 'flex' : 'none';
  const title = $('#poi-title-name');
  if (title) title.textContent = '文化记忆 · 鹏城诗词';
  if (filterTab) return applyCulturalFilter();
  renderCulturalList();
  draw();
}

function poemCard(p, active) {
  return `<div class="sx-poem ${active ? 'active' : ''}" data-poem="${p.id}">
    <h5>${esc(p.title)}</h5>
    <div class="by">${esc(p.author)} · ${esc(p.genre)} · ${esc(p.place)}</div>
    ${active ? `<div class="txt">${esc(p.text)}</div>` : ''}
  </div>`;
}

function renderCulturalList() {
  const box = $('#poi-cultural-content');
  const list = S.data.poems.filter((p) => !S.place || p.place === S.place);
  const head = S.place
    ? `<div class="stat-label" style="text-align:left;margin-bottom:8px;">${esc(S.place)} · ${list.length} 首</div>`
    : `<div class="stat-label" style="text-align:left;margin-bottom:8px;">98 首鹏城诗词 · 覆盖 ${S.data.meta.counts.places} 处地名</div>
       <div class="sx-empty" style="margin-bottom:10px;">点击地图上的金色诗词标记可按地名筛选</div>`;
  box.innerHTML = head + list.map((p) => poemCard(p, p.id === S.poem)).join('');
  $$('[data-poem]', box).forEach((el) => {
    el.onclick = () => { S.poem = +el.dataset.poem; renderCulturalList(); };
  });
}

function applyCulturalFilter() {
  const loc = ($('#filter-search-loc').value || '').trim();
  const txt = ($('#filter-search-poem').value || '').trim();
  const au = ($('#filter-search-author').value || '').trim();
  const list = S.data.poems.filter((p) =>
    (!loc || p.place.includes(loc)) && (!txt || p.text.includes(txt) || p.title.includes(txt)) && (!au || p.author.includes(au)));
  const box = $('#cultural-filter-results');
  box.innerHTML = list.length
    ? list.slice(0, 60).map((p) => poemCard(p, false)).join('')
    : '<div class="sx-empty">没有匹配的诗词</div>';
  $$('[data-poem]', box).forEach((el) => {
    el.onclick = () => { S.poem = +el.dataset.poem; openCultural(S.data.poems.find((x) => x.id === S.poem).place); };
  });
}

/* ── 人口迁徙面板 ─────────────────────────────────────────── */
function openMigration(kind = 'out') {
  S.migrationKind = kind;
  const panel = $('#migration-panel');
  panel.classList.add('active');
  const prov = S.data.migration.provinces, city = S.data.migration.cities;
  const list = kind === 'out' ? prov : city;
  const total = prov.reduce((a, b) => a + b.value, 0);
  $('#stat-total-pop').textContent = (kind === 'out' ? prov : city).reduce((a, b) => a + b.value, 0).toLocaleString();
  $('#stat-ratio-label').textContent = kind === 'out' ? '省外迁入占比' : '省内迁入占比';
  $('#stat-out-ratio').textContent = ((list[0].value / Math.max(1, total)) * 100).toFixed(1) + '%';
  const host = $('#echarts-migration');
  const data = list.slice(0, 10).map((d) => ({ name: d.name, value: d.value }));
  drawBarChart(host, data, kind === 'out' ? '2020 年迁入深圳 · 来源省份 Top10（人）' : '2020 年迁入深圳 · 来源城市 Top10（人）');
}

function drawBarChart(host, data, caption) {
  host.innerHTML = '';
  if (window.echarts) {
    const chart = window.echarts.init(host, null, { renderer: 'canvas' });
    chart.setOption({
      backgroundColor: 'transparent',
      title: { text: caption, left: 4, top: 2, textStyle: { color: 'rgba(255,255,255,.72)', fontSize: 11, fontWeight: 400 } },
      grid: { left: 62, right: 54, top: 32, bottom: 8 },
      xAxis: { type: 'value', axisLabel: { color: 'rgba(255,255,255,.45)', fontSize: 10 }, splitLine: { lineStyle: { color: 'rgba(0,242,255,.1)' } } },
      yAxis: {
        type: 'category', inverse: true,
        data: data.map((d) => d.name.replace(/(省|市|壮族自治区|回族自治区|维吾尔自治区|自治区)$/, '')),
        axisLabel: { color: 'rgba(255,255,255,.72)', fontSize: 10 },
        axisLine: { lineStyle: { color: 'rgba(0,242,255,.35)' } },
      },
      series: [{
        type: 'bar', data: data.map((d) => d.value), barWidth: 10,
        itemStyle: {
          borderRadius: [0, 5, 5, 0],
          color: new window.echarts.graphic.LinearGradient(0, 0, 1, 0, [
            { offset: 0, color: 'rgba(0,114,255,.55)' }, { offset: 1, color: 'rgba(0,242,255,.95)' },
          ]),
        },
        label: { show: true, position: 'right', color: 'rgba(255,255,255,.65)', fontSize: 10, formatter: (p) => p.value.toLocaleString() },
      }],
    });
    window.addEventListener('resize', () => chart.resize(), { once: true });
    return;
  }
  // ECharts 未加载（离线）时的 Canvas 兜底
  const c = document.createElement('canvas');
  const W = host.clientWidth || 320, H = 240;
  c.width = W * 2; c.height = H * 2; c.style.width = W + 'px'; c.style.height = H + 'px';
  host.appendChild(c);
  const g = c.getContext('2d'); g.scale(2, 2);
  g.fillStyle = 'rgba(255,255,255,.7)'; g.font = '11px "Microsoft YaHei"';
  g.fillText(caption, 4, 14);
  const max = Math.max(...data.map((d) => d.value));
  data.forEach((d, i) => {
    const y = 30 + i * 20, w = (d.value / max) * (W - 120);
    g.fillStyle = 'rgba(0,242,255,.75)'; g.fillRect(72, y, w, 10);
    g.fillStyle = 'rgba(255,255,255,.7)'; g.fillText(d.name.slice(0, 6), 2, y + 9);
    g.fillStyle = 'rgba(255,255,255,.55)'; g.fillText(d.value.toLocaleString(), 78 + w, y + 9);
  });
}

/* ── 城市肌理海报（捕获当前 2D 视角） ─────────────────────── */
function openTexturePanel() {
  const p = $('#city-texture-panel');
  p.style.display = 'flex';
  p.style.flexDirection = 'column';
  $('#texture-loading').style.display = 'none';
  $('#texture-placeholder').style.display = 'block';
  const c = $('#texture-coord-text');
  if (c) c.textContent = '114.05, 22.50';
  $('#texture-range-text').textContent = Math.round((M.W / M.s) * 111) + ' Km';
}
function generateTexture() {
  const out = $('#texture-canvas');
  const g = out.getContext('2d');
  const size = 800;
  g.fillStyle = '#04101f'; g.fillRect(0, 0, size, size);
  // 把当前地图路网按比例重绘成"城市肌理"
  g.strokeStyle = 'rgba(0,242,255,.55)'; g.lineWidth = 1.4;
  const R = S.data.roads;
  const [x0, y0, x1, y1] = S.data.meta.bbox;
  const sx = size / (x1 - x0), sy = size / (y1 - y0);
  let p = 0;
  for (const n of R.n) {
    g.beginPath();
    for (let i = 0; i < n; i++) {
      const lon = R.xy[(p + i) * 2] / 1e4, lat = R.xy[(p + i) * 2 + 1] / 1e4;
      const X = (lon - x0) * sx, Y = (y1 - lat) * sy;
      i === 0 ? g.moveTo(X, Y) : g.lineTo(X, Y);
    }
    g.stroke();
    p += n;
  }
  const title = ($('#input-texture-title').value || 'SHENZHEN').toUpperCase();
  g.fillStyle = 'rgba(0,242,255,.92)';
  g.font = '800 96px Outfit, "Microsoft YaHei", sans-serif';
  g.textAlign = 'left';
  g.fillText(title, 44, size - 60);
  g.font = '600 26px "Microsoft YaHei", sans-serif';
  g.fillStyle = 'rgba(255,255,255,.6)';
  g.fillText('深圳市历史文化记忆 · 城市肌理', 48, size - 130);
  out.style.display = 'block';
  $('#texture-placeholder').style.display = 'none';
  $('#texture-status-text').textContent = '已生成';
  $('#btn-download-texture').disabled = false;
}

/* ── 时光长河（沿用母版 history-mode.js 的覆盖层结构） ─────── */
function buildHistoryOverlay() {
  const el = document.createElement('div');
  el.id = 'sx-history';
  el.style.cssText = 'position:absolute;top:0;left:0;width:100vw;height:100vh;z-index:99999;display:none;pointer-events:none;';
  el.innerHTML = `
    <div id="ht-year-badge" style="position:absolute;top:3rem;right:2rem;z-index:10;width:64px;height:64px;border-radius:50%;background:rgba(4,18,38,0.9);border:2px solid rgba(0,242,255,0.5);display:flex;align-items:center;justify-content:center;box-shadow:0 0 16px rgba(0,242,255,0.2);">
      <span id="ht-year-num" style="font-size:1.1rem;font-weight:800;color:#00f2ff;font-family:Outfit,sans-serif;"></span>
    </div>
    <div id="ht-info-card" style="position:absolute;right:2rem;top:50%;transform:translateY(-50%);width:300px;max-height:58vh;padding:16px;background:rgba(4,18,38,0.92);border:1px solid rgba(0,242,255,0.25);border-radius:12px;overflow-y:auto;font-size:0.82rem;color:rgba(255,255,255,0.85);line-height:1.6;z-index:10;pointer-events:auto;box-shadow:0 10px 40px rgba(0,0,0,.55);"></div>
    <div style="position:absolute;bottom:1rem;left:5%;right:5%;height:78px;background:rgba(4,18,38,0.92);border:1px solid rgba(0,242,255,0.3);border-radius:14px;display:flex;align-items:center;justify-content:center;gap:6px;padding:0 12px;z-index:100;box-shadow:0 4px 20px rgba(0,0,0,0.5);pointer-events:auto;">
      <button id="btn-ht-prev" style="background:none;border:1px solid rgba(0,242,255,0.3);color:#00f2ff;border-radius:50%;width:26px;height:26px;cursor:pointer;font-size:0.9rem;flex-shrink:0;">◀</button>
      <div id="ht-dots" style="display:flex;align-items:flex-end;gap:26px;flex:1;justify-content:center;min-width:0;overflow:hidden;"></div>
      <button id="btn-ht-next" style="background:none;border:1px solid rgba(0,242,255,0.3);color:#00f2ff;border-radius:50%;width:26px;height:26px;cursor:pointer;font-size:0.9rem;flex-shrink:0;">▶</button>
      <input id="slider-ht" type="range" min="0" max="6" value="0" style="width:70px;accent-color:#00f2ff;cursor:pointer;flex-shrink:0;" />
      <button id="btn-ht-auto" style="background:rgba(0,242,255,0.1);border:1px solid rgba(0,242,255,0.3);color:#00f2ff;border-radius:10px;padding:4px 8px;cursor:pointer;font-size:0.7rem;flex-shrink:0;">播放</button>
      <button id="btn-ht-exit" style="background:rgba(255,77,77,0.1);border:1px solid rgba(255,77,77,0.3);color:#ff4b4b;border-radius:10px;padding:4px 8px;cursor:pointer;font-size:0.7rem;flex-shrink:0;">退出</button>
    </div>
    <style>#ht-info-card::-webkit-scrollbar{width:5px}#ht-info-card::-webkit-scrollbar-thumb{background:rgba(0,242,255,0.3);border-radius:3px}</style>`;
  $('#map-container').appendChild(el);

  const phases = S.data.timeline.phases;
  const dots = $('#ht-dots', el);
  dots.innerHTML = '';
  S.history.dotEls = phases.map((p, i) => {
    const w = document.createElement('div');
    w.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;';
    w.onclick = () => goPhase(i);
    const dot = document.createElement('div');
    dot.style.cssText = 'width:9px;height:9px;border-radius:50%;background:rgba(255,255,255,0.22);transition:all 0.2s;';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'font-size:0.52rem;color:rgba(255,255,255,0.5);white-space:nowrap;';
    lbl.textContent = p.yearStart + ' ' + p.name;
    w.appendChild(dot); w.appendChild(lbl); dots.appendChild(w);
    return { dot, lbl };
  });
  $('#btn-ht-prev', el).onclick = () => goPhase(S.history.idx - 1);
  $('#btn-ht-next', el).onclick = () => goPhase(S.history.idx + 1);
  $('#btn-ht-exit', el).onclick = exitHistory;
  $('#btn-ht-auto', el).onclick = toggleHistoryPlay;
  $('#slider-ht', el).max = phases.length - 1;
  $('#slider-ht', el).oninput = (e) => goPhase(+e.target.value);
  return el;
}

function goPhase(i) {
  const el = $('#sx-history');
  const phases = S.data.timeline.phases;
  S.history.idx = Math.max(0, Math.min(phases.length - 1, i));
  const p = phases[S.history.idx];
  $('#slider-ht', el).value = S.history.idx;
  $('#ht-year-num', el).textContent = p.yearStart;
  S.history.dotEls.forEach((d, k) => {
    const on = k === S.history.idx;
    d.dot.style.background = on ? '#00f2ff' : 'rgba(255,255,255,0.22)';
    d.dot.style.boxShadow = on ? '0 0 12px #00f2ff' : 'none';
    d.dot.style.transform = on ? 'scale(1.5)' : 'none';
    d.lbl.style.color = on ? '#00f2ff' : 'rgba(255,255,255,0.5)';
  });
  const pts = (p.analysis || '').split('\n').map((s) => s.trim()).filter(Boolean);
  $('#ht-info-card', el).innerHTML = `
    <h4 style="margin:0 0 6px;color:#00f2ff;font-size:1rem;letter-spacing:.5px;">${esc(p.name)} · ${esc(p.title)}</h4>
    <div style="color:rgba(255,255,255,.55);font-size:.72rem;margin-bottom:10px;">${esc(p.subtitle || '')}</div>
    ${p.image ? `<img src="${p.image}" alt="${esc(p.title)}" style="width:100%;border-radius:8px;border:1px solid rgba(0,242,255,.25);margin-bottom:8px;">
      <div style="font-size:.68rem;color:rgba(255,255,255,.45);margin-bottom:10px;">${esc(p.imageCaption || '')}</div>` : ''}
    <div style="color:#00f2ff;font-size:.72rem;font-weight:700;margin:6px 0 4px;">时代背景</div>
    <div style="margin-bottom:10px;">${esc(p.intro || '')}</div>
    <div style="color:#00f2ff;font-size:.72rem;font-weight:700;margin:6px 0 4px;">发展脉络</div>
    <div style="margin-bottom:10px;">${esc(p.development || '')}</div>
    <div style="color:#00f2ff;font-size:.72rem;font-weight:700;margin:6px 0 4px;">关键节点</div>
    <ul style="margin:0;padding-left:16px;">${pts.map((t) => `<li style="margin-bottom:5px;">${esc(t)}</li>`).join('')}</ul>`;
}

function enterHistory() {
  const el = $('#sx-history') || buildHistoryOverlay();
  el.style.display = 'block';
  S.labels.poi = true;
  goPhase(S.history.idx);
  draw();
}
function exitHistory() {
  const el = $('#sx-history');
  if (el) el.style.display = 'none';
  toggleHistoryPlay(false);
}
function toggleHistoryPlay(force) {
  const btn = $('#btn-ht-auto');
  const playing = force === undefined ? !S.history.playing : force;
  S.history.playing = playing;
  if (btn) btn.textContent = playing ? '暂停' : '播放';
  clearInterval(S.history.timer);
  if (playing) {
    S.history.timer = setInterval(() => {
      goPhase((S.history.idx + 1) % S.data.timeline.phases.length);
    }, 9000);
  }
}

/* ── APEC 2026 专题（沿用母版金色配色与右侧故事面板结构） ─── */
function buildApecOverlay() {
  const el = document.createElement('div');
  el.id = 'sx-apec';
  el.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:99998;display:none;pointer-events:none;';
  el.innerHTML = `
    <div id="ap-panel" style="position:absolute;top:0;right:0;width:35%;height:100%;z-index:10;pointer-events:auto;display:flex;flex-direction:column;overflow-y:auto;background:linear-gradient(180deg,rgba(3,13,32,0.96) 0%,rgba(6,20,48,0.94) 100%);border-left:1px solid rgba(212,168,67,0.18);box-shadow:-6px 0 40px rgba(0,0,0,0.7);">
      <div style="flex-shrink:0;padding:0 1.2rem 0 1rem;border-bottom:1px solid rgba(212,168,67,0.08);">
        <div style="display:flex;align-items:center;justify-content:space-between;height:2.8rem;">
          <div style="display:flex;align-items:center;gap:6px;">
            <div style="font-size:1.1rem;display:flex;"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#D4A843" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z"/></svg></div>
            <div>
              <div style="color:#D4A843;font-size:0.65rem;font-weight:800;letter-spacing:2px;">APEC 2026</div>
              <div style="color:rgba(255,255,255,0.25);font-size:0.45rem;letter-spacing:1.5px;">SHENZHEN · CHINA</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <div id="ap-progress-row" style="display:flex;gap:3px;"></div>
            <button id="btn-ap-exit-top" style="background:rgba(196,30,58,0.2);border:1px solid rgba(196,30,58,0.5);color:#C41E3A;border-radius:6px;padding:2px 8px;cursor:pointer;font-size:0.6rem;font-weight:700;letter-spacing:1px;">退出</button>
          </div>
        </div>
      </div>
      <div id="ap-media" style="flex-shrink:0;border-bottom:1px solid rgba(212,168,67,0.08);padding:0.55rem 0.9rem 0.9rem;">
        <div id="ap-media-title" style="color:#D4A843;font-size:0.58rem;font-weight:800;letter-spacing:2px;margin-bottom:0.5rem;">参与经济体 · 19 COUNTRIES</div>
        <div id="ap-flag-grid" style="width:100%;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;"></div>
      </div>
      <div id="ap-content" style="flex:1;min-height:0;padding:0.9rem 1rem 1.2rem;display:flex;flex-direction:column;gap:10px;">
        <div id="ap-chapter-header">
          <div id="ap-phase-name" style="color:#D4A843;font-size:0.62rem;font-weight:700;letter-spacing:3px;"></div>
          <div id="ap-phase-title" style="color:#fff;font-size:1.15rem;font-weight:800;line-height:1.2;margin-top:2px;"></div>
          <div id="ap-phase-year" style="color:#00D4FF;font-size:0.68rem;font-weight:600;margin-top:2px;letter-spacing:1px;"></div>
          <div style="width:28px;height:1.5px;background:linear-gradient(90deg,#D4A843,transparent);margin-top:5px;"></div>
        </div>
        <div id="ap-intro-block" style="font-size:0.74rem;line-height:1.55;color:rgba(255,255,255,0.8);"></div>
        <div id="ap-dev-block" style="font-size:0.68rem;line-height:1.5;color:rgba(255,255,255,0.63);padding:8px 12px;background:rgba(255,255,255,0.025);border-radius:7px;border-left:3px solid rgba(0,212,255,0.3);"></div>
        <div id="ap-data-block" style="font-size:0.64rem;line-height:1.45;color:rgba(255,255,255,0.72);padding:8px 12px;background:rgba(212,168,67,0.06);border-radius:7px;border:1px solid rgba(212,168,67,0.1);"></div>
        <div id="ap-poi-block" style="display:none;font-size:0.66rem;color:rgba(255,255,255,0.6);"></div>
      </div>
    </div>
    <div id="ap-timeline-bar" style="position:absolute;bottom:0;left:0;right:35%;height:72px;z-index:20;pointer-events:auto;background:rgba(3,13,32,0.95);border-top:1px solid rgba(212,168,67,0.25);box-shadow:0 -4px 24px rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;gap:10px;padding:0 1rem;">
      <button id="btn-ap-prev" style="background:none;border:1px solid rgba(212,168,67,0.4);color:#D4A843;border-radius:50%;width:26px;height:26px;cursor:pointer;font-size:0.8rem;flex-shrink:0;">◀</button>
      <div id="ap-story-dots" style="display:flex;align-items:flex-end;justify-content:center;gap:32px;flex:1;min-width:0;overflow:hidden;padding:0 4px;"></div>
      <button id="btn-ap-next" style="background:none;border:1px solid rgba(212,168,67,0.4);color:#D4A843;border-radius:50%;width:26px;height:26px;cursor:pointer;font-size:0.8rem;flex-shrink:0;">▶</button>
      <input id="slider-ap" type="range" min="0" max="8" value="0" style="width:70px;accent-color:#D4A843;cursor:pointer;flex-shrink:0;" />
      <button id="btn-ap-auto" style="background:rgba(212,168,67,0.12);border:1px solid rgba(212,168,67,0.35);color:#D4A843;border-radius:8px;padding:4px 12px;cursor:pointer;font-size:0.65rem;font-weight:600;flex-shrink:0;">播放</button>
      <button id="btn-ap-exit" title="退出" style="background:rgba(196,30,58,0.15);border:1px solid rgba(196,30,58,0.4);color:#C41E3A;border-radius:8px;padding:4px 10px;cursor:pointer;font-size:0.65rem;font-weight:600;flex-shrink:0;">退出</button>
    </div>
    <style>#ap-panel::-webkit-scrollbar{width:3px}#ap-panel::-webkit-scrollbar-thumb{background:rgba(212,168,67,0.25);border-radius:2px}</style>`;
  document.body.appendChild(el);

  const { story, countries } = S.data.apec;
  $('#ap-flag-grid', el).innerHTML = countries.map((c) => `
    <div class="ap-flag-cell" data-country="${c.id}" title="${esc(c.desc || '')}">
      ${c.flag ? `<img class="ap-flag-img" src="${c.flag}" alt="${esc(c.name)}">` : ''}
      <span class="ap-flag-name">${esc(c.name)}</span>
    </div>`).join('');
  $$('[data-country]', el).forEach((cell) => {
    cell.onclick = () => toast(cell.title || '');
  });

  const dots = $('#ap-story-dots', el);
  S.apec.dotEls = story.phases.map((p, i) => {
    const w = document.createElement('div');
    w.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer;';
    w.onclick = () => goApec(i);
    const dot = document.createElement('div');
    dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:rgba(212,168,67,0.3);transition:all 0.2s;';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'font-size:0.5rem;color:rgba(255,255,255,0.45);white-space:nowrap;';
    lbl.textContent = p.name;
    w.appendChild(dot); w.appendChild(lbl); dots.appendChild(w);
    return { dot, lbl };
  });
  $('#btn-ap-prev', el).onclick = () => goApec(S.apec.idx - 1);
  $('#btn-ap-next', el).onclick = () => goApec(S.apec.idx + 1);
  $('#btn-ap-exit', el).onclick = exitApec;
  $('#btn-ap-exit-top', el).onclick = exitApec;
  $('#btn-ap-auto', el).onclick = () => toggleApecPlay();
  $('#slider-ap', el).max = story.phases.length - 1;
  $('#slider-ap', el).oninput = (e) => goApec(+e.target.value);
  return el;
}

function goApec(i) {
  const el = $('#sx-apec');
  const { story } = S.data.apec;
  const phases = story.phases;
  S.apec.idx = Math.max(0, Math.min(phases.length - 1, i));
  const p = phases[S.apec.idx];
  $('#slider-ap', el).value = S.apec.idx;
  $('#ap-phase-name', el).textContent = p.name || '';
  $('#ap-phase-title', el).textContent = p.title || '';
  $('#ap-phase-year', el).textContent = p.yearLabel || '';
  $('#ap-intro-block', el).innerHTML = `<div style="color:#D4A843;font-size:.6rem;font-weight:700;margin-bottom:4px;letter-spacing:2px;">篇章导语</div>${esc(p.intro || '')}`;
  $('#ap-dev-block', el).innerHTML = `<div style="color:#00D4FF;font-size:.6rem;font-weight:700;margin-bottom:4px;">发展详情</div>${esc(p.development || '')}`;
  const pts = (p.analysis || '').split('\n').map((s) => s.trim()).filter(Boolean);
  $('#ap-data-block', el).innerHTML = `<div style="color:#FFE580;font-size:.6rem;font-weight:700;margin-bottom:4px;">关键数据</div>${pts.map((t) => `· ${esc(t)}`).join('<br>')}`;
  const poies = (p.poiIds || []).map((n) => S.data.poi.find((x) => x.name === n)).filter(Boolean);
  const pb = $('#ap-poi-block', el);
  if (poies.length) {
    pb.style.display = 'block';
    pb.innerHTML = `<div style="color:#D4A843;font-size:.6rem;font-weight:700;margin-bottom:4px;">关联记忆地标</div>${poies.map((x) => `<span class="sx-chip" style="margin-right:6px;">${esc(x.name)}</span>`).join('')}`;
  } else pb.style.display = 'none';
  $('#ap-progress-row', el).innerHTML = phases.map((_, k) =>
    `<span style="width:10px;height:3px;border-radius:2px;background:${k === S.apec.idx ? '#D4A843' : 'rgba(255,255,255,.18)'};display:inline-block;"></span>`).join('');
  S.apec.dotEls.forEach((d, k) => {
    const on = k === S.apec.idx;
    d.dot.style.background = on ? '#D4A843' : 'rgba(212,168,67,.3)';
    d.dot.style.boxShadow = on ? '0 0 12px rgba(212,168,67,.8)' : 'none';
    d.dot.style.transform = on ? 'scale(1.5)' : 'none';
    d.lbl.style.color = on ? '#D4A843' : 'rgba(255,255,255,.45)';
  });
}

function enterApec() {
  const el = $('#sx-apec') || buildApecOverlay();
  el.style.display = 'block';
  goApec(S.apec.idx);
}
function exitApec() {
  const el = $('#sx-apec');
  if (el) el.style.display = 'none';
  toggleApecPlay(false);
}
function toggleApecPlay(force) {
  const btn = $('#btn-ap-auto');
  const playing = force === undefined ? !S.apec.playing : force;
  S.apec.playing = playing;
  if (btn) btn.textContent = playing ? '暂停' : '播放';
  clearInterval(S.apec.timer);
  if (playing) {
    S.apec.timer = setInterval(() => goApec((S.apec.idx + 1) % S.data.apec.story.phases.length), 9000);
  }
}

/* ── 登录 / 登出 ──────────────────────────────────────────── */
function enterSystem() {
  const login = $('#login-screen');
  const mapc = $('#map-container');
  // 与母版一致：先做 1s 淡出过渡，再隐藏登录页、显示主场景
  login.style.transition = 'opacity .9s ease, transform .9s ease';
  login.style.opacity = '0';
  login.style.transform = 'scale(1.12)';
  setTimeout(() => {
    login.classList.add('hidden');
    login.style.opacity = '';
    login.style.transform = '';
    mapc.classList.remove('hidden');
    mapc.style.display = '';
    const xy = $('#xiaoyi-container');
    if (xy) xy.style.opacity = '1';
    if (!cv) initMapCanvas();
    requestAnimationFrame(() => { resizeMap(); });
  }, 650);
}

function bindLogin() {
  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const u = ($('#username').value || '').trim();
    const p = ($('#password').value || '').trim();
    if (!u || !p) {
      $('#login-error').style.display = 'block';
      return;
    }
    enterSystem();
  });
  $('#admin-mode-btn').onclick = () => {
    $('#username').value = 'admin';
    $('#password').value = '123456';
    toast('管理员模式：静态版无需鉴权，正在进入');
    enterSystem();
  };
  $('#toggle-username').onclick = () => {
    const i = $('#username'); i.type = i.type === 'text' ? 'password' : 'text';
  };
  $('#toggle-password').onclick = () => {
    const i = $('#password'); i.type = i.type === 'password' ? 'text' : 'password';
  };
  $('#logout-btn').onclick = () => {
    $('#map-container').classList.add('hidden');
    $('#login-screen').classList.remove('hidden');
    const xy = $('#xiaoyi-container');
    if (xy) xy.style.opacity = '0';
    toast('已退出');
  };
}

/* ── 工具栏 / 面板接线 ────────────────────────────────────── */
function bindUI() {
  // 工具栏折叠
  $('#btn-toggle-utility').onclick = () => $('#utility-bar').classList.toggle('collapsed');

  // 空间分析
  $('#btn-change-analysis').onclick = () => toast('影像卷帘需要 iServer 多时相影像服务，静态版暂未包含');
  $('#btn-poi-heatmap').onclick = () => {
    openPanel(); switchPanelTab('heat');
    toast('已打开热力分析：设置后点「开始分析」');
  };
  $('#btn-city-texture').onclick = openTexturePanel;

  // 热力参数
  const slider = $('#heatmap-radius-slider');
  if (slider) {
    slider.oninput = () => {
      S.heatRadius = +slider.value;
      $('#heatmap-radius-val').textContent = S.heatRadius + ' 米';
      if (S.heatmap) draw();
    };
  }
  const sel = $('#heatmap-layer-select');
  if (sel) sel.onchange = () => { S.heatmapLayer = sel.value; if (S.heatmap) draw(); };
  $('#btn-run-heatmap').onclick = () => {
    S.heatmap = true;
    S.heatmapLayer = $('#heatmap-layer-select')?.value || 'physical';
    draw();
    toast('热力分析已生成（基于静态点位计算）');
  };
  $('#btn-clear-heatmap').onclick = () => { S.heatmap = false; draw(); };

  // 色带选择
  const gsel = $('#heatmap-gradient-selected');
  const gopts = $('#heatmap-gradient-options');
  if (gsel && gopts) {
    gsel.onclick = () => { gopts.style.display = gopts.style.display === 'block' ? 'none' : 'block'; };
    $$('.custom-option', gopts).forEach((o) => {
      o.onclick = () => {
        S.gradient = o.dataset.value;
        gopts.style.display = 'none';
        const txt = $('.selected-text', gsel);
        if (txt) txt.textContent = o.children[0].textContent;
        if (S.heatmap) draw();
      };
    });
  }

  // 人口迁移
  $('#btn-out-province-migration').onclick = () => openMigration('out');
  $('#btn-in-province-migration').onclick = () => openMigration('in');
  $('#btn-replay-migration').onclick = () => openMigration(S.migrationKind || 'out');

  // 城市记忆点
  $('#btn-physical-memory').onclick = () => {
    S.labels.poi = true; S.labels.poem = false;
    openPanel(); switchPanelTab('review');
    $('#poi-detail-placeholder').style.display = 'flex';
    $('#cultural-tabs').style.display = 'none';
    $('#poi-physical-content').style.display = 'none';
    $('#poi-cultural-content').style.display = 'none';
    draw();
    toast('地物记忆已激活：点击地图上的青色图标查看详情');
  };
  $('#btn-cultural-memory').onclick = () => openCultural(null);

  // 文化记忆两个页签
  $('#tab-cultural-global').onclick = () => {
    S.place = null;
    $('#cultural-filter-container').style.display = 'none';
    $('#poi-cultural-content').style.display = 'flex';
    renderCulturalList();
    $('#tab-cultural-global').style.borderBottom = '2.5px solid #00f2ff';
    $('#tab-cultural-global').style.color = '#00f2ff';
    $('#tab-cultural-filter').style.borderBottom = 'none';
    $('#tab-cultural-filter').style.color = 'rgba(255,255,255,.5)';
  };
  $('#tab-cultural-filter').onclick = () => {
    $('#cultural-filter-container').style.display = 'flex';
    $('#poi-cultural-content').style.display = 'none';
    applyCulturalFilter();
    $('#tab-cultural-filter').style.borderBottom = '2.5px solid #00f2ff';
    $('#tab-cultural-filter').style.color = '#00f2ff';
    $('#tab-cultural-global').style.borderBottom = 'none';
    $('#tab-cultural-global').style.color = 'rgba(255,255,255,.5)';
  };
  ['#filter-search-loc', '#filter-search-poem', '#filter-search-author'].forEach((id) => {
    const el = $(id);
    if (el) el.oninput = applyCulturalFilter;
  });

  // 面板页签与关闭
  $('#tab-heatmap-header').onclick = () => switchPanelTab('heat');
  $('#tab-review-header').onclick = () => switchPanelTab('review');
  $('#btn-close-unified').onclick = () => $('#poi-review-panel').classList.remove('active');
  $('#btn-unified-toggle').onclick = () => $('#poi-review-panel').classList.toggle('collapsed');

  // 城市肌理面板
  $('#btn-generate-texture').onclick = generateTexture;
  $('#btn-close-texture').onclick = () => { $('#city-texture-panel').style.display = 'none'; };
  $('#btn-close-texture-footer').onclick = () => { $('#city-texture-panel').style.display = 'none'; };
  $('#btn-download-texture').onclick = () => {
    const a = document.createElement('a');
    a.download = 'shenzhen-city-texture.png';
    try {
      a.href = $('#texture-canvas').toDataURL('image/png');
      a.click();
    } catch (e) {
      toast('当前画布包含跨域底图，浏览器不允许导出；已保留预览', 4200);
    }
  };

  // 三维 / 个人中心等静态版没有的能力
  $('#btn-load-bim').onclick = () => toast('静态版已移除三维模型（811 MB GLB 未上传）');
  $$('.tool-item[data-panel="user-panel"]').forEach((el) => { el.onclick = () => toast('个人中心依赖后端账号体系，静态版未启用'); });
  $('#btn-toggle-layers').onclick = () => $('#layer-switcher').classList.toggle('collapsed');

  // 顶部导航
  $('#btn-history-mode').onclick = enterHistory;
  $('#btn-apec-mode').onclick = enterApec;

  // 小忆
  const xy = $('#xiaoyi-container');
  if (xy) {
    xy.onclick = () => {
      const b = $('#xiaoyi-speech-bubble');
      const t = $('#xiaoyi-bubble-text');
      if (b && t) {
        t.textContent = '静态版不含 AI 语音（需要 DashScope Key），但地图、地标、诗词和时光长河都能点开看看～';
        b.style.display = 'block';
        requestAnimationFrame(() => { b.style.opacity = '1'; });
        setTimeout(() => { b.style.opacity = '0'; setTimeout(() => { b.style.display = 'none'; }, 300); }, 4200);
      }
    };
    $('#xiaoyi-btn-hide').onclick = (e) => { e.stopPropagation(); xy.style.display = 'none'; };
  }

  // 小忆：原版是逐帧 canvas 动画，静态版取动画序列的一帧作静态立绘
  const xhost = $('#xiaoyi-container');
  if (xhost && !$('#xiaoyi-sprite')) {
    const im = document.createElement('img');
    im.id = 'xiaoyi-sprite';
    im.src = 'media/ui/xiaoyi.png';
    im.alt = '小忆';
    im.style.cssText = 'width:150px;height:150px;object-fit:contain;display:block;pointer-events:none;filter:drop-shadow(0 8px 22px rgba(0,242,255,.35));';
    xhost.insertBefore(im, xhost.firstChild);
    // 原版的加载占位框由 digital-human.js 在动画就绪后隐藏，静态版直接用立绘替换
    const ld = $('#xiaoyi-loading');
    if (ld) ld.style.display = 'none';
  }

  bindReviewForm();
}

/* ── 启动 ─────────────────────────────────────────────────── */
async function boot() {
  try {
    if (location.protocol === 'file:') {
      toast('请通过 http 访问：python -m http.server 8000', 8000);
    }
    const [meta, poi, poems, boundary, roads, migration, timeline, apec] = await Promise.all([
      getJSON('data/meta.json'), getJSON('data/poi.json'), getJSON('data/poems.json'),
      getJSON('data/boundary.json'), getJSON('data/roads.json'), getJSON('data/migration.json'),
      getJSON('data/timeline.json'), getJSON('data/apec.json'),
    ]);
    S.data = { meta, poi, poems, boundary, roads, migration, timeline, apec };
    loadReviews();
    bindLogin();
    bindUI();

    // 深链：#enter 直接进主界面；可组合，如 #enter,poi:1 / #enter,cultural / #enter,migration / #history / #apec
    const tokens = (location.hash || '').replace('#', '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
    if (tokens.length) {
      const needEnter = tokens.some((t) => t === 'enter' || t === 'history' || t === 'apec' || t.startsWith('poi:') || t === 'cultural' || t === 'migration');
      if (needEnter) enterSystem();
      setTimeout(() => {
        tokens.forEach((t) => {
          if (t === 'history') enterHistory();
          else if (t === 'apec') enterApec();
          else if (t === 'cultural') openCultural(null);
          else if (t === 'migration') openMigration('out');
          else if (t.startsWith('zoom:')) { M.k = Math.max(0.8, Math.min(9, +t.split(':')[1] || 1)); scheduleDraw(); }
          else if (t.startsWith('poi:')) {
            const id = +t.split(':')[1];
            const item = S.data.poi.find((x) => x.id === id) || S.data.poi[0];
            if (item) openPoiPanel(item);
          }
        });
      }, 300);
    }
  } catch (e) {
    console.error(e);
    toast('静态数据加载失败：' + e.message, 9000);
  }
}

boot();
