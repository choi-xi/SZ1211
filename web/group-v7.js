/* Fixed v7 research template. Existing B migration remains unchanged. */
let v7Job=null,v7Plan=null;
const V7_STAGE={history:"历史土地利用变化",market:"土地市场与经济背景",rent:"统一租金模型",handoff:"整理综合分析成果清单"};
function showGroupV7(){
  renderAIStatus(); const root=$('panel-content'), kind=workflowKind;
  root.innerHTML=`<div class="form"><p class="muted">${esc(catalog.workflows.find(w=>w.id===kind)?.label||kind)}</p><label>地图主题<select id="v7-theme"><option value="dark">平台深蓝</option><option value="light">白底报告</option></select></label><p>固定正式口径：500 m · 同址位置等权 · KNN k=15 · 格级 Gi* · BH · Moran 9999次置换。</p><button class="primary" id="v7-plan-btn">生成研究计划</button></div><div id="v7-plan"></div><div id="v7-result"></div>`;
  workflowSelector();$('v7-theme').onchange=()=>{v7Plan=null;$('v7-plan').replaceChildren()};
  $('v7-plan-btn').onclick=async()=>{if(busy)return;try{v7Plan=await api('/api/group-v7/plan',{pipeline:kind,theme:$('v7-theme').value});$('v7-plan').innerHTML=`<div class="plan"><h3>人工确认</h3>${v7Plan.steps.map(s=>`<p>${esc(V7_STAGE[s])}</p>`).join('')}${v7Plan.warnings.map(note).join('')}<button class="primary" id="v7-approve">确认并执行</button></div>`;$('v7-approve').onclick=runGroupV7}catch(e){$('v7-plan').innerHTML=note(errorHint(e))}};
  if(v7Job?.plan?.pipeline===kind)renderGroupV7(v7Job);
}
function renderGroupV7(job){
  const slot=$('v7-result');if(!slot)return;const s=job.result?.results?.rent?.summary;
  const ev=job.events||[];slot.innerHTML=`<h3>真实执行 · ${esc(job.run_id.slice(0,10))}</h3><div class="steps">${job.plan.steps.map((k,i)=>{const state=ev.filter(e=>e.step===k&&!e.stage).at(-1)?.state||'pending';return `<div class="step ${state}"><span>${String(i+1).padStart(2,'0')}</span><span>${esc(V7_STAGE[k])}</span><span>${esc({success:'完成',running:'运行中',error:'失败',pending:'待执行'}[state]||state)}</span></div>`}).join('')}</div>${job.state==='error'?note(job.message||'运行失败'):''}${s?Object.entries(s).map(([k,v])=>`<div class="plan"><h3>${esc({commercial:'商铺',office:'办公',residential:'住宅'}[k])}</h3><p>${v.locations} 个位置 · ${v.cells} 格 · ${v.hot} 热点 · ${v.cold} 冷点</p><p>Moran I = ${v.moran_I.toFixed(3)}</p><a href="/runs/${job.run_id}/rent/${job.plan.theme}/${k}_grid.png" target="_blank">格网图</a>　<a href="/runs/${job.run_id}/rent/${job.plan.theme}/${k}_gi.png" target="_blank">热点图</a></div>`).join(''):''}${job.state==='success'?`<a href="/runs/${job.run_id}/archive.zip">下载完整研究成果包</a><p class="muted">综合空间关系分析由独立模块负责；成果清单与版本参数随成果导出。</p>`:''}`;
  if(job.state==='success'&&job.plan.pipeline==='group-v7-market'&&typeof nextStepHTML==='function'){
    slot.insertAdjacentHTML('beforeend',nextStepHTML('group-v7-market',{run_id:job.run_id}));
    bindNextStep(slot.lastElementChild,{run_id:job.run_id});
  }
}
async function runGroupV7(){if(!v7Plan||busy)return;busy=true;$('v7-plan-btn').disabled=true;$('v7-approve').disabled=true;$('workflow-kind').disabled=true;try{const {run_id}=await api('/api/runs',{plan_id:v7Plan.plan_id,confirmed:true});v7Job=await poll(run_id,j=>{v7Job=j;renderGroupV7(j)});renderGroupV7(v7Job)}catch(e){if($('v7-result'))$('v7-result').innerHTML=note(errorHint(e))}finally{busy=false;for(const id of ['v7-plan-btn','v7-approve','workflow-kind'])if($(id))$(id).disabled=false}}
