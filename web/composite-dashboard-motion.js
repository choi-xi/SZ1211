/* Comprehensive overview: independent viewport reveals, real chart geometry, no data changes. */
(() => {
  'use strict';
  const pref = matchMedia('(prefers-reduced-motion: reduce)');
  const group = '.hero-stats,.signal-stats,.readout-strip,.rhythm-block,.hourblock,.archive-panel,.flow-wrap,.insight-row,.exit-row,.hotspot-panel';
  const blockSelector = '.reveal,.hero-stats .stat,.signal-stats .s-stat,.readout-strip > div,.hot-card,.hotspot-panel > .panel-head,.hour-head,.hour-readout,.hour-controls,.centroid-block,.hour-chart-card,.hour-map-card,.rhythm-head,.rhythm-item,.rhythm-block .plate,.archive-head,.g-item,.flow > li,.insight,.exit-card';
  const chartSelector = '#moranChart,#hourlyChart,#builtChart,#jaccardChart,#matrixChart,#dailyBars,#hourProfile,#centroidChart,.hot-map,.plate-img,.g-img,.hero-figure img,#signalMap,#hourMap';
  let root, observer, raf=0, running=false;
  const pending = new Map(), seen = new WeakSet(), animations = new Set(), numbers = new Map();
  const easing='cubic-bezier(.16,1,.3,1)';
  function animate(el, frames, duration, delay=0) {
    if (!el?.animate || pref.matches || document.hidden) return;
    const a=el.animate(frames,{duration,delay,easing,fill:'backwards'});
    animations.add(a); a.onfinish=a.oncancel=()=>{animations.delete(a);schedule();};
  }
  function finishNumber(node) {
    const s=numbers.get(node); if(!s)return;
    cancelAnimationFrame(s.id); node.data=s.original; numbers.delete(node);
  }
  function countValue(value,delay) {
    // Only known measurement cards; preserve child markup, units and exact final text.
    const node=value&&[...value.childNodes].find(n=>n.nodeType===3&&n.data.trim());
    if(!node || (value.children.length && [...value.children].some(c=>c.tagName!=='SMALL')))return;
    const original=node.data, m=original.match(/^(\s*)(\d[\d,]*)(\.\d+)?(\s*)$/);
    if(!m)return; const target=Number(m[2].replaceAll(',','')+(m[3]||''));
    if(!Number.isFinite(target))return;
    const d=m[3]?m[3].length-1:0, fmt=new Intl.NumberFormat('en-US',{useGrouping:m[2].includes(','),minimumFractionDigits:d,maximumFractionDigits:d});
    const start=performance.now()+delay, state={original,id:0}; numbers.set(node,state);
    function step(now){if(!node.isConnected||pref.matches||document.hidden){finishNumber(node);return;}
      const t=Math.max(0,Math.min(1,(now-start)/1100));
      if(t===1){finishNumber(node);return;}
      node.data=m[1]+fmt.format(target*(1-(1-t)**3))+m[4]; state.id=requestAnimationFrame(step);
    } state.id=requestAnimationFrame(step);
  }
  function count(el,delay){
    const label=el.querySelector('.stat-label,.s-label')?.textContent||'';
    if(/同址位置|有样本格|日均|用户平均活跃/.test(label)) countValue(el.querySelector('.stat-num,strong'),delay);
    if(el.matches('.hot-card')) el.querySelectorAll('.hot-counts b').forEach(n=>countValue(n,delay));
    if(el.matches('.stat--trio')) el.querySelectorAll('.stat-trio > span').forEach(n=>countValue(n,delay));
    if(el.matches('.readout-strip > div')&&/^(有样本格|三类共同格)$/.test(el.querySelector('span')?.textContent||''))countValue(el.querySelector('b'),delay);
  }
  function chartReady(el){
    if(el.matches('.hot-map,.plate-img,.g-img')) { const img=el.querySelector('img'); return img?img.complete&&img.naturalWidth>0:!!el.querySelector('canvas,svg'); }
    if(el.matches('img'))return el.complete&&el.naturalWidth>0;
    if(el.id==='signalMap'||el.id==='hourMap')return document.getElementById(el.id==='signalMap'?'mapLoading':'hourLoading')?.hidden===true;
    if(el.matches('canvas'))return true;
    return !!el.querySelector('svg,.j-fill,.db-fill,.m-bar i');
  }
  function chart(el) {
    const id=el.id;
    if(id==='moranChart') {
      el.querySelectorAll('svg rect[opacity]').forEach((r,i)=>{
        r.style.transformBox='fill-box'; r.style.transformOrigin='center bottom';
        animate(r,[{transform:'scaleY(0)'},{transform:'scaleY(1)'}],1000,Math.min(i*45,420));
      }); return;
    }
    if(['hourlyChart','hourProfile','centroidChart'].includes(id)) {
      el.querySelectorAll('svg path[fill="none"][stroke],svg polyline[fill="none"][stroke]').forEach((p,i)=>{
        let l;try{l=p.getTotalLength();}catch{return;} if(!l)return;
        animate(p,[{strokeDasharray:`${l} ${l}`,strokeDashoffset:l},{strokeDasharray:`${l} ${l}`,strokeDashoffset:0}],1250,Math.min(i*75,300));
      });
      el.querySelectorAll('svg circle').forEach(c=>animate(c,[{opacity:0},{opacity:1}],450,850)); return;
    }
    if(id==='builtChart') {
      // Actual dot plot: reveal data marks, not axes or change values.
      el.querySelectorAll('svg circle').forEach((c,i)=>animate(c,[{opacity:0},{opacity:1}],650,Math.min(i*55,650)));
      el.querySelectorAll('svg line[stroke-opacity]').forEach((l,i)=>{l.style.transformBox='fill-box';l.style.transformOrigin='left center';animate(l,[{transform:'scaleX(0)'},{transform:'scaleX(1)'}],950,Math.min(i*45,450));}); return;
    }
    if(['jaccardChart','dailyBars','matrixChart'].includes(id)) {
      el.querySelectorAll('.j-fill,.db-fill,.m-bar i').forEach((b,i)=>{
        const vertical=b.matches('.db-fill'); b.style.transformOrigin=vertical?'center bottom':b.closest('.is-neg')?'right center':'left center';
        animate(b,[{transform:vertical?'scaleY(0)':'scaleX(0)'},{transform:vertical?'scaleY(1)':'scaleX(1)'}],1050,Math.min(i*65,480));
      });
      if(id==='matrixChart')el.querySelectorAll('.m-val').forEach((v,i)=>animate(v,[{opacity:0,transform:'translateY(9px)'},{opacity:1,transform:'none'}],500,Math.min(i*55,480)));
      return;
    }
    // Static figures and canvas maps: reveal pixels only; no invented data animation.
    animate(el,[{opacity:.12,clipPath:'inset(0 0 88% 0)',transform:'translateY(18px)'},{opacity:1,clipPath:'inset(0 0 0 0)',transform:'none'}],1150);
  }
  function show(el,instant=false,delay=0){
    const kind=pending.get(el); if(!kind)return;
    pending.delete(el); seen.add(el); el.classList.remove('cdm-pending','cdm-chart-pending');
    el.dataset.cdmState=instant?'shown':'played';
    if(instant)return;
    if(kind==='chart'){chart(el);return;}
    const head=el.matches('.section-head,.verdict-head,.archive-head');
    const card=el.matches('.stat,.s-stat,.verdict,.hot-card,.g-item,.readout-strip > div');
    animate(el,[{opacity:.10,transform:`translateY(${head?92:card?60:76}px)${card?' scale(.965)':''}`},{opacity:1,transform:'none'}],head?950:card?850:900,delay);
    count(el,delay);
  }
  function add(el,kind){
    if(seen.has(el)||pending.has(el)||!el.isConnected)return;
    if(kind==='chart'&&!chartReady(el))return;
    if(el.getClientRects().length===0)return;
    pending.set(el,kind); el.dataset.cdmState='pending';
    // Do not hide a large wrapper: its independently triggered children own the motion.
    el.classList.add(kind==='chart'?'cdm-chart-pending':'cdm-pending');
  }
  function scan(){
    if(!running||!root)return;
    root.querySelectorAll(blockSelector).forEach(el=>{if(!el.matches(group))add(el,'block');});
    root.querySelectorAll(chartSelector).forEach(el=>add(el,'chart'));
  }
  function tick(){
    raf=0;if(!running)return;
    const h=innerHeight, top=document.getElementById('siteHeader')?.getBoundingClientRect().bottom||0;
    const line=h-Math.min(100,h*.12);let batch=0;
    for(const [el,kind] of [...pending]){
      if(!el.isConnected){pending.delete(el);continue;}
      const r=el.getBoundingClientRect(); if(!r.width||!r.height)continue;
      if(r.bottom<=top){show(el,true);continue;}
      if(r.top>line)continue;
      // A chart has its own viewport gate; wait for enclosing card to start first.
      if(kind==='chart'&&el.parentElement?.closest('.cdm-pending'))continue;
      show(el,false,Math.min(batch++*80,240));
    }
  }
  function schedule(){if(running&&!raf)raf=requestAnimationFrame(()=>{try{tick();}catch(err){destroy();console.warn('综合分析动效运行失败，恢复静态展示',err);}});}
  function restore(){for(const el of [...pending.keys()])show(el,true);for(const a of [...animations])a.cancel();for(const n of [...numbers.keys()])finishNumber(n);}
  function destroy(){running=false;cancelAnimationFrame(raf);raf=0;observer?.disconnect();observer=null;restore();removeEventListener('scroll',schedule);removeEventListener('resize',rescan);root?.removeEventListener('load',rescan,true);}
  function rescan(){scan();schedule();}
  function init(){
    destroy();root=document.getElementById('main');if(!root||pref.matches)return;
    running=true;
    try{scan();observer=new MutationObserver(records=>{if(records.some(r=>r.type==='attributes'||[...r.addedNodes].some(n=>n.nodeType===1)))rescan();});observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});
      addEventListener('scroll',schedule,{passive:true});addEventListener('resize',rescan,{passive:true});root.addEventListener('load',rescan,true);schedule();
    }catch(err){destroy();console.warn('综合分析动效初始化失败',err);}
  }
  document.addEventListener('click',e=>{if(e.target.closest?.('#galleryToggle'))requestAnimationFrame(rescan);});
  addEventListener('beforeprint',restore);addEventListener('pagehide',destroy);addEventListener('pageshow',e=>{if(e.persisted)init();});
  document.addEventListener('focusin',e=>{for(const el of [...pending.keys()])if(el.contains(e.target))show(el,true);});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();else {for(const a of [...animations])a.cancel();for(const n of [...numbers.keys()])finishNumber(n);}});
  pref.addEventListener?.('change',()=>pref.matches?destroy():init());
  window.CompositeDashboardMotion={init,destroy,restore,stats:()=>({pending:pending.size,active:animations.size})};
})();
