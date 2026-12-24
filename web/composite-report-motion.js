/* Report narrative motion; original report values remain authoritative. */
(() => {
  'use strict';
  let observer, paper;
  const active = new Map();
  const pref = matchMedia('(prefers-reduced-motion: reduce)');
  const selector = '.rpt-doc-head,.rpt-abstract h2,.rpt-abstract li,.rpt-kpi,.rpt-toc,.rpt-sec-head,.rpt-sec-lead,.rpt-p,.rpt-sm,.rpt-table-wrap,.rpt-fig,.rpt-limits h2,.rpt-limits li,.rpt-ask-more h2,.rpt-fq,.rpt-data h2,.rpt-data summary,.rpt-data p';
  function finish(el) {
    const a = active.get(el);
    if (!a) return;
    cancelAnimationFrame(a.frame); el.textContent = a.original;
    el.removeAttribute('aria-label'); active.delete(el);
  }
  function count(card) {
    const el = card.querySelector('strong');
    if (!el || el.children.length) return;
    const original = el.textContent;
    const m = original.match(/^([+−-]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,3})?(%|\s*(?:亿元|万元|元\/m²·月|元\/㎡·月|km²|公里|格|条|个|万人))?$/);
    if (!m || /年份|时期|年度|日期|签名|p\s*值|q\s*值|显著性|Moran|Jaccard|相关系数|检验|参数|阈值|种子/i.test(card.querySelector('small')?.textContent || '')) return;
    const n = Number(m[2].replace(/,/g,'' ) + (m[3] || ''));
    if (!Number.isFinite(n) || n === 0 || n > 1e12 || (!m[3] && !m[4] && n >= 1900 && n <= 2100)) return;
    const decimals = m[3] ? m[3].length-1 : 0;
    const fmt = new Intl.NumberFormat('en-US',{useGrouping:m[2].includes(','),minimumFractionDigits:decimals,maximumFractionDigits:decimals});
    const a = {original,frame:0}; active.set(el,a); el.setAttribute('aria-label',original);
    const start = performance.now();
    function tick(now) {
      if (!el.isConnected || pref.matches) { finish(el); return; }
      const t = Math.min(1,(now-start)/1100);
      if (t === 1) { finish(el); return; }
      el.textContent = m[1]+fmt.format(n*(1-Math.pow(1-t,3)))+(m[4]||'');
      a.frame = requestAnimationFrame(tick);
    }
    a.frame = requestAnimationFrame(tick);
  }
  function reveal(el, instant=false, delay=0) {
    observer?.unobserve(el);
    if (!el.classList.contains('rpt-motion-pending')) return;
    el.style.setProperty('--motion-delay',`${delay}ms`);
    el.classList.remove('rpt-motion-pending');
    if (!instant) {
      el.classList.add('rpt-motion-play');
      if (el.matches('.rpt-kpi,.rpt-sm')) count(el);
    } else el.classList.remove('rpt-motion-play');
  }
  function revealAll() {
    paper?.querySelectorAll('.rpt-motion-item').forEach(el=>{reveal(el,true);el.classList.remove('rpt-motion-play');});
    [...active.keys()].forEach(finish);
  }
  function destroy() {
    observer?.disconnect(); observer=null; revealAll();
    paper?.querySelectorAll('.rpt-motion-item').forEach(el=>{el.classList.remove('rpt-motion-item','rpt-motion-pending','rpt-motion-play');el.style.removeProperty('--motion-delay');});
    paper=null;
  }
  function init() {
    destroy(); paper=document.getElementById('reportPaper');
    if (!paper || pref.matches || !('IntersectionObserver' in window)) return;
    try {
      const items=[...paper.querySelectorAll(selector)].filter(el=>!el.parentElement?.closest(selector));
      observer=new IntersectionObserver(entries=>{
        let i=0;
        entries.filter(e=>e.isIntersecting).sort((a,b)=>a.boundingClientRect.top-b.boundingClientRect.top).forEach(e=>reveal(e.target,false,Math.min(i++*100,300)));
      },{rootMargin:'0px 0px -12% 0px',threshold:0});
      const positions=items.map(el=>[el,el.getBoundingClientRect()]);
      positions.forEach(([el,r])=>{
        if (r.bottom<=0) return;
        el.classList.add('rpt-motion-item','rpt-motion-pending');
        observer.observe(el);
      });
    } catch(e) {destroy();console.warn('报告动效初始化失败',e);}
  }
  // Only settle in-flight counters before printing; print CSS restores static
  // final values without exhausting scroll-triggered reveals.
  window.addEventListener('beforeprint',()=>{[...active.keys()].forEach(finish);});
  window.addEventListener('pagehide',destroy);
  window.addEventListener('pageshow',e=>{if(e.persisted)init();});
  document.addEventListener('focusin',e=>{const el=e.target.closest?.('.rpt-motion-pending');if(el)reveal(el,true);});
  document.addEventListener('click',e=>{const a=e.target.closest?.('#reportPaper .rpt-toc a[href^="#"]');if(a){const target=document.getElementById(a.getAttribute('href').slice(1));target?.querySelectorAll('.rpt-motion-pending').forEach(el=>reveal(el,true));}});
  const change=()=>pref.matches?destroy():init();
  if(pref.addEventListener)pref.addEventListener('change',change);else pref.addListener(change);
  window.CompositeReportMotion={init,destroy,revealAll};
})();
