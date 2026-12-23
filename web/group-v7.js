/* Fixed v7 research template. Existing B migration remains unchanged. */
let v7Job=null,v7Plan=null,v7MarketYear=null;
const V7_STAGE={history:"历史土地利用变化",market:"土地市场与经济背景",rent:"统一租金模型",handoff:"整理综合分析成果清单",
  market_read:"年度数据读取与质量检查",market_trend:"土地市场趋势分析",market_stage:"同比增长与阶段统计",
  market_economy:"经济及产业结构分析",market_check:"结果核查",market_export:"成果整理与导出"};
const v7MarketCache={};
function showGroupV7(){
  renderAIStatus(); const root=$('panel-content'), kind=workflowKind;
  const intro=kind==="group-v7-market"
    ?`<p>固定口径：全市年度土地市场统计 · 金额单位亿元（名义金额，研究采用值） · 阶段分界年＝期内最大年度同比（描述性分界，非断点检验） · 经济指标仅作描述性背景。${qmText("土地市场金额为混合来源研究整理值；2014年549亿元为规划国土委公布的含前海招拍挂合同总额，口径可能不同于其他年份；同期GDP趋势只作描述性背景，不能说明因果。","数据口径与方法说明")}</p>`
    :`<p>固定正式口径：500 m · 同址位置等权 · KNN k=15 · 格级 Gi* · BH · Moran 9999次置换。</p>`;
  root.innerHTML=`<div class="form"><p class="muted">${esc(catalog.workflows.find(w=>w.id===kind)?.label||kind)}</p><label>地图主题<select id="v7-theme"><option value="dark">平台深蓝</option><option value="light">白底报告</option></select></label>${intro}<details class="rent-advanced"><summary>AI 辅助规划（可选）</summary><p class="muted">模板参数固定，AI 只判断当前任务是否适用并选择地图主题；计划仍走真实 make_plan 校验。${catalog.ai_available?'':'未配置模型 Key，当前仅可使用本地规划。'}</p><textarea id="v7-ai-question" rows="2" placeholder="例如：分析深圳土地市场阶段变化与经济背景"></textarea><button type="button" id="v7-ai-plan-btn" class="mini-action" ${catalog.ai_available?'':'disabled'}>AI 生成研究计划</button></details><button class="primary" id="v7-plan-btn">生成研究计划</button></div><div id="v7-plan"></div><div id="v7-result"></div>`;
  workflowSelector();$('v7-theme').onchange=()=>{const id=v7Plan?.plan_id;v7Plan=null;$('v7-plan').replaceChildren();if(id)api('/api/plans/reject',{plan_id:id,reason:'用户修改研究主题'}).catch(()=>{})};
  const preparePlan=async(useAI)=>{
    if(busy)return;
    const update=beginWorkflowPanelUpdate(),slot=$('v7-plan'),theme=$('v7-theme');
    const selectedTheme=theme.value,question=($('v7-ai-question')?.value||'').trim();
    if(useAI&&!question){slot.textContent='请先填写研究任务描述';return}
    const buttons=['v7-plan-btn','v7-ai-plan-btn'].map($).filter(Boolean);buttons.forEach(b=>b.disabled=true);
    try{
      const body={pipeline:kind,theme:selectedTheme};
      if(useAI){body.mode='ai';body.question=question}
      const prepared=await api('/api/group-v7/plan',body);
      if(!slot.isConnected||theme.value!==selectedTheme)return;
      v7Plan=prepared;
      slot.innerHTML=`<div class="plan"><h3>人工确认</h3>${planPreviewHTML(prepared,kind,{origin:planOriginText(prepared)})}</div>`;
      $('plan-confirm').onclick=runGroupV7;
      $('plan-back').onclick=()=>{api('/api/plans/reject',{plan_id:prepared.plan_id,reason:'用户返回修改研究计划'}).catch(()=>{});v7Plan=null;slot.replaceChildren()};
    }catch(e){if(slot.isConnected)slot.innerHTML=note(errorHint(e))}
    finally{
      buttons.forEach(b=>b.disabled=false);
      if(slot.isConnected&&slot.childElementCount)scrollLatestWorkflowContent(slot,update);
    }
  };
  $('v7-plan-btn').onclick=()=>preparePlan(false);
  $('v7-ai-plan-btn').onclick=()=>preparePlan(true);
  if(v7Job?.plan?.pipeline===kind)renderGroupV7(v7Job);
}
function renderGroupV7(job,follow=false){
  const slot=$('v7-result');if(!slot)return;const s=job.result?.results?.rent?.summary;
  const previous=slot.innerHTML;
  const ev=job.events||[];
  const bars=job.plan.steps.map((k,i)=>{const state=ev.filter(e=>e.step===k&&!e.stage).at(-1)?.state||'pending';return `<div class="step ${state}"><span>${String(i+1).padStart(2,'0')}</span><span>${esc(V7_STAGE[k]||k)}</span><span>${esc({success:'完成',running:'运行中',error:'失败',pending:'待执行'}[state]||state)}</span></div>`}).join('');
  if(job.plan.pipeline==="group-v7-market"){
    slot.innerHTML=`<h3>真实执行 · ${esc(job.run_id.slice(0,10))}</h3><div class="steps">${bars}</div>${job.state==='error'?note(job.message||'运行失败'):''}<div id="v7-market-detail">${job.state==='running'?'<p class="muted">正在执行土地市场分析…</p>':''}</div>`;
    if(follow&&previous!==slot.innerHTML)scrollLatestWorkflowContent(slot);
    if(job.state==='success'){
      renderMarketDetail(job,follow);
      slot.insertAdjacentHTML('beforeend',aiInterpretButtonHTML(job));
      if(typeof nextStepHTML==='function'){
        slot.insertAdjacentHTML('beforeend',nextStepHTML('group-v7-market',{run_id:job.run_id}));
        bindNextStep(slot.lastElementChild,{run_id:job.run_id});
      }
    }
    return;
  }
  slot.innerHTML=`<h3>真实执行 · ${esc(job.run_id.slice(0,10))}</h3><div class="steps">${bars}</div>${job.state==='error'?note(job.message||'运行失败'):''}${s?Object.entries(s).map(([k,v])=>`<div class="plan"><h3>${esc({commercial:'商铺',office:'办公',residential:'住宅'}[k])}</h3><p>${v.locations} 个位置 · ${v.cells} 格 · ${v.hot} 热点 · ${v.cold} 冷点</p><p>Moran I = ${v.moran_I.toFixed(3)}</p><a href="/runs/${job.run_id}/rent/${job.plan.theme}/${k}_grid.png" target="_blank">格网图</a>　<a href="/runs/${job.run_id}/rent/${job.plan.theme}/${k}_gi.png" target="_blank">热点图</a></div>`).join(''):''}${job.state==='success'?`<a href="/runs/${job.run_id}/archive.zip">下载完整研究成果包</a><p class="muted">综合空间关系分析由独立模块负责；成果清单与版本参数随成果导出。</p>`:''}`;
  if(job.state==='success')slot.insertAdjacentHTML('beforeend',aiInterpretButtonHTML(job));
  if(job.state==='success'&&job.plan.pipeline==='group-v7-market'&&typeof nextStepHTML==='function'){
    slot.insertAdjacentHTML('beforeend',nextStepHTML('group-v7-market',{run_id:job.run_id}));
    bindNextStep(slot.lastElementChild,{run_id:job.run_id});
  }
  if(job.state==='success'&&job.plan.pipeline==='group-v7-full'&&typeof nextStepHTML==='function'){
    slot.insertAdjacentHTML('beforeend',nextStepHTML('group-v7-full',{run_id:job.run_id}));
    bindNextStep(slot.lastElementChild,{run_id:job.run_id});
  }
  if(follow&&previous!==slot.innerHTML)scrollLatestWorkflowContent(slot.querySelector(".plan,.next-step")||slot);
}
async function renderMarketDetail(job,follow=false){
  const box=$('v7-market-detail');if(!box)return;
  try{
    if(!v7MarketCache[job.run_id]){
      const [m,e]=await Promise.all([
        api(`/runs/${job.run_id}/market/summary.json`),
        api(`/runs/${job.run_id}/market/economy.json`)]);
      v7MarketCache[job.run_id]={m,e};
    }
    const {m,e}=v7MarketCache[job.run_id];
    if(!box.isConnected)return;
    const first=m.series[0].year,last=m.series.at(-1).year;
    if(v7MarketYear===null||v7MarketYear<first||v7MarketYear>last)v7MarketYear=m.pivot_year;
    const y=v7MarketYear;
    const l=m.series.find(r=>r.year===y)||{};
    const rec=(e.records||[]).find(r=>r.year===y)||{};
    const [p0,p1]=m.phases;
    const ratio=p0.mean?num(p1.mean/p0.mean,2):'—';
    const evs=((typeof history!=='undefined'&&history?.events)||[]).filter(ev=>Number(ev.year)===y);
    const obsYears=catalog.years.filter(v=>v>=first&&v<=last);
    const inObs=catalog.years.includes(y);
    const maxMean=Math.max(p0.mean,p1.mean)||1;
    const barRow=(p,dy)=>{const w=+(p.mean/maxMean*180).toFixed(1);return `<text x="0" y="${dy+10}" font-size="10" fill="#8faab9">${p.start_year}—${p.end_year}</text><rect x="76" y="${dy}" width="${w}" height="13" fill="#d8ac8a" rx="2"/><text x="${78+w}" y="${dy+10}" font-size="10" fill="#c8d5dc">${num(p.mean,2)} 亿元/年</text>`};
    box.innerHTML=`<h3>土地市场研究成果</h3>
      <div class="metric-grid">${metric("统计时期",`${first}—${last}`,`${m.series.length} 个年度 · 全市年度统计`)}
      ${metric("阶段分界年",`${m.pivot_year} 年`,num(m.pivot_growth_pct,2)+"% · 按期内最大同比确定，非断点检验")}
      ${metric(p0.label,p0.start_year+"—"+p0.end_year,"年均 "+num(p0.mean,2)+" 亿元")}
      ${metric(p1.label,p1.start_year+"—"+p1.end_year,"年均 "+num(p1.mean,2)+" 亿元")}</div>
      ${chart(m.series,"land_grant_100m_cny","年度土地市场金额",y,"#d8ac8a","（亿元）",true)}
      ${chart(m.series,"moving_avg","三年移动平均",y,"#a2d5d7","（亿元）",true)}
      <div class="chart"><div class="chart-title">阶段年均金额对比</div><svg viewBox="0 0 280 52">${barRow(p0,2)}${barRow(p1,30)}</svg></div>
      <div class="phase-list">${m.phases.map(p=>`<div><strong>${p.start_year}—${p.end_year}</strong><span>${esc(p.label)} · ${p.n}年</span><b>${num(p.mean,2)} 亿元</b><small>年均市场金额 · 中位数 ${num(p.median,2)} 亿元 · 区间 ${num(p.min,2)}—${num(p.max,2)} 亿元</small></div>`).join("")}</div>
      <h4>${y} 年度详情</h4>
      <div class="metric-grid">${metric("土地市场金额",Number.isFinite(l.land_grant_100m_cny)?num(l.land_grant_100m_cny,2):"—","亿元 · 名义金额")}
      ${metric("同比增长",Number.isFinite(l.growth_pct)?num(l.growth_pct,2):"—","%")}
      ${metric("地区生产总值",num(rec.gdp_100m_cny,2),"亿元 · 当年价")}
      ${metric("常住人口",num(rec.resident_population_10k,2),"万人")}
      ${metric("第三产业占比",num(rec.tertiary_share_pct,2),"%")}
      ${metric("第二产业占比",num(rec.secondary_share_pct,2),"%")}</div>
      <div class="note">经济指标期初→期末：GDP ${num(e.summary?.gdp_start_100m_cny,0)}→${num(e.summary?.gdp_end_100m_cny,0)} 亿元 · 人口 ${num(e.summary?.population_start_10k,0)}→${num(e.summary?.population_end_10k,0)} 万人 · 第三产业占比 ${num(e.summary?.tertiary_share_start_pct,1)}%→${num(e.summary?.tertiary_share_end_pct,1)}%。产业结构变化为描述性背景，不说明因果。</div>
      ${evs.length?`<h4>${y} 年历史事件</h4>`+evs.map(ev=>`<div class="event"><strong>${esc(ev.event_date||ev.year)} · ${esc(ev.event_name)}</strong></div>`).join(""):""}
      ${inObs?`<div class="note">地图已切换至 ${y} 年土地利用实际观测。</div>`:note(`${y} 年无土地利用实际观测期。区间内可用观测年份：${obsYears.join("、")}。`)}
      <h4>研究发现</h4>
      <div class="note">${esc(m.pivot_year)} 年土地出让金额同比增长约 ${num(m.pivot_growth_pct,2)}%，为期内最大年度同比，据此确定阶段分界年；${p0.start_year}—${p0.end_year} 阶段年均 ${num(p0.mean,2)} 亿元，${p1.start_year}—${p1.end_year} 阶段年均 ${num(p1.mean,2)} 亿元，后一阶段约为前一阶段的 ${ratio} 倍。经济指标同期变化仅作描述性背景，不说明因果，也不能替代土地成交单价或租金。</div>
      ${qmText((m.warnings||[]).concat(e.warnings||[]).join(" "),"数据质量与方法说明")}
      <h4>成果下载</h4>
      <div class="links"><a href="/runs/${job.run_id}/market/market_series.csv" download>年度指标CSV</a><a href="/runs/${job.run_id}/market/market_stages.csv" download>阶段统计CSV</a><a href="/runs/${job.run_id}/market/economy.json" download>经济指标JSON</a><a href="/runs/${job.run_id}/market/summary.json" download>市场汇总JSON</a><a href="/runs/${job.run_id}/archive.zip" download>完整成果包</a></div>`;
    bindQm(box);
    box.querySelectorAll('[data-pick-year]').forEach(r=>r.onclick=()=>{v7MarketYear=Number(r.dataset.pickYear);renderMarketDetail(job,false)});
    if(inObs)linkMarketMap(y);
    if(follow)scrollLatestWorkflowContent(box.querySelector(".chart")||box);
  }catch(err){box.innerHTML=note('市场成果读取失败：'+errorHint(err))}
}
async function linkMarketMap(y){
  const selected=catalog.years.indexOf(y);
  if(selected<0)return;
  idx=selected;
  const ok=await renderMap(`maps/land_${y}.geojson`,"landuse",null,false);
  if(!ok)return;
  updateTimeline(selected);updateTicker(y);
  mapTitle("土地市场工作流 · 背景地图",`深圳 · ${y}`,"实际观测参照");
}
async function runGroupV7(){
  if(!v7Plan||busy)return;
  const update=beginWorkflowPanelUpdate(),controls=['v7-plan-btn','plan-confirm','workflow-kind'].map($).filter(Boolean);
  busy=true;
  controls.forEach(button=>button.disabled=true);
  try{
    const {run_id}=await api('/api/runs',{plan_id:v7Plan.plan_id,confirmed:true});
    v7Job={run_id,state:'running',plan:v7Plan,events:[]};
    renderGroupV7(v7Job,true);
    await poll(run_id,job=>{v7Job=job;renderGroupV7(job,true)});
  }catch(e){
    const slot=$('v7-result');
    const msg=errorHint(e);
    if(slot){slot.innerHTML=note(msg);scrollLatestWorkflowContent(slot,update)}
    if(/计划|失效|确认/.test(msg)){v7Plan=null;if($('v7-plan'))$('v7-plan').innerHTML='';if(slot)slot.insertAdjacentHTML('beforeend',note('原研究计划已失效或不存在（可能因修改参数、超过有效期或服务重启）。请重新生成研究计划后再执行。'))}
  }finally{busy=false;controls.forEach(button=>button.disabled=false)}
}

async function renderMarketDetail(job,follow=false){
  const box=$("v7-market-detail");if(!box)return;
  try{
    if(!v7MarketCache[job.run_id]){
      const pair=await Promise.all([
        api("/runs/"+job.run_id+"/market/summary.json"),
        api("/runs/"+job.run_id+"/market/economy.json")]);
      v7MarketCache[job.run_id]={m:pair[0],e:pair[1]};
    }
    const data=v7MarketCache[job.run_id],m=data.m,e=data.e,series=m.series||[];
    const first=series[0]?.year,last=series.at(-1)?.year;
    const clamp=y=>Number.isFinite(Number(y))?Math.min(Math.max(Number(y),first),last):m.pivot_year;
    v7MarketYear=clamp(v7MarketYear===null?(catalog.years[idx]??m.pivot_year):v7MarketYear);
    const links='<a href="/runs/'+job.run_id+'/market/market_series.csv" download>年度指标CSV</a>'+
      '<a href="/runs/'+job.run_id+'/market/market_stages.csv" download>阶段统计CSV</a>'+
      '<a href="/runs/'+job.run_id+'/market/economy.json" download>经济指标JSON</a>'+
      '<a href="/runs/'+job.run_id+'/market/summary.json" download>市场汇总JSON</a>'+
      '<a href="/runs/'+job.run_id+'/archive.zip" download>完整成果包</a>';
    captureMarketUI(box);
    box.innerHTML='<h3>土地市场研究成果</h3>'+marketDashboardHTML(m,e,v7MarketYear,{links,timelineYear:document.body.classList.contains("timeline-open")?catalog.years[idx]:undefined});
    bindMarketDashboard(box,value=>{
      v7MarketYear=value;
      renderMarketDetail(job,false);
      if(catalog.years.includes(value))linkMarketMap(value);
    });
    bindQm(box);
    if(follow)scrollLatestWorkflowContent(box.querySelector(".market-dashboard")||box);
  }catch(err){box.innerHTML=note("市场成果读取失败："+errorHint(err))}
}
/* 连续执行 · 土地市场：时间轴年份 → 市场成果全部年份相关图表 */
function syncWorkflowMarketFromTimeline(y){
  const box=$("v7-market-detail");if(!box||!v7Job||v7Job.state!=="success")return;
  const data=v7MarketCache[v7Job.run_id],series=data?.m?.series||[];if(!series.length)return;
  const target=Math.min(Math.max(Number(y),series[0].year),series.at(-1).year);
  if(v7MarketYear===target)return;
  v7MarketYear=target;
  renderMarketDetail(v7Job,false);
}
