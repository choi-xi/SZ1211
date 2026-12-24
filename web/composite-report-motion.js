/* Report-only, one-shot scroll reveal. No network or data changes. */
(() => {
  'use strict';
  let observer, paper;
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const selector = '.rpt-doc-head,.rpt-abstract,.rpt-kpi,.rpt-toc,.rpt-sec-head,.rpt-sec-lead,.rpt-p,.rpt-sm,.rpt-table-wrap,.rpt-fig,.rpt-limits,.rpt-ask-more,.rpt-data';
  function reveal(el, instant = false, delay = 0) {
    if (instant) el.classList.add('rpt-motion-instant');
    el.style.setProperty('--motion-delay', `${delay}ms`);
    el.classList.remove('rpt-motion-pending');
    observer?.unobserve(el);
  }
  function revealAll() {
    paper?.querySelectorAll('.rpt-motion-pending').forEach(el => reveal(el, true));
  }
  function destroy() {
    observer?.disconnect(); observer = null;
    if (paper) {
      paper.classList.remove('rpt-motion-ready');
      paper.querySelectorAll('.rpt-motion-item').forEach(el => {
        el.classList.remove('rpt-motion-item','rpt-motion-pending','rpt-motion-instant');
        el.style.removeProperty('--motion-delay');
      });
    }
    paper = null;
  }
  function init() {
    destroy();
    paper = document.getElementById('reportPaper');
    if (!paper || preference.matches || !('IntersectionObserver' in window)) return;
    try {
      const items = [...paper.querySelectorAll(selector)].filter(el => !el.parentElement?.closest(selector));
      // Read geometry before changing styles to avoid repeated layout.
      const pending = items.filter(el => el.getBoundingClientRect().top >= window.innerHeight);
      observer = new IntersectionObserver(entries => {
        let i = 0;
        entries.filter(e => e.isIntersecting).sort((a,b) => a.boundingClientRect.top-b.boundingClientRect.top)
          .forEach(e => reveal(e.target, false, Math.min(i++ * 70, 210)));
      }, {threshold: 0});
      paper.classList.add('rpt-motion-ready');
      pending.forEach(el => {
        el.classList.add('rpt-motion-item','rpt-motion-pending');
        observer.observe(el);
      });
    } catch (err) { destroy(); console.warn('报告动效初始化失败', err); }
  }
  window.addEventListener('beforeprint', revealAll);
  window.addEventListener('pagehide', destroy);
  window.addEventListener('pageshow', e => { if (e.persisted) init(); });
  document.addEventListener('focusin', e => {
    const el = e.target.closest?.('.rpt-motion-pending');
    if (el && paper?.contains(el)) reveal(el, true);
  });
  document.addEventListener('click', e => {
    const link = e.target.closest?.('#reportPaper .rpt-toc a[href^="#"]');
    if (!link) return;
    const target = document.getElementById(link.getAttribute('href').slice(1));
    target?.querySelectorAll('.rpt-motion-pending').forEach(el => reveal(el, true));
  });
  const onPreference = () => preference.matches ? destroy() : init();
  if (preference.addEventListener) preference.addEventListener('change', onPreference);
  else preference.addListener(onPreference);
  window.CompositeReportMotion = {init, destroy, revealAll};
})();
