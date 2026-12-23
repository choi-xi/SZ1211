/* Map-side Agent. Loaded before app.js; all bindings execute after app initialization.
   Keep the existing analysis, map, and transfer engines. No injected HTML from LLM. */
const mapAgent={jobs:[],session:null,running:false,activeRun:null,selectedMap:null,ready:null,draft:'',polling:false,fetchError:'',mapSerial:0};
const mapPrompts=[
 ['用地变化及来源','比较2000—2023年深圳建设用地变化，计算新增、转出及净增面积，并通过地类转移分析新增来源。'],
 ['异常年份检查','比较2011—2023年深圳建设用地变化，先检查观测年份，经确认后再计算。'],
 ['12期重心轨迹','计算12期深圳建设用地几何重心轨迹，区分首尾位移与累计路径。'],
 ['土地市场','分析1999—2022年深圳土地市场金额（研究整理值）的阶段变化及宏观经济背景。'],
 ['住宅高值网格探索','列出住宅租金数据并检查字段；如有WGS84坐标，按0.005度格网、至少3个样本计算中位数，返回前5个高值网格及局限。不是500米显著性热点。']
];
function agentSubnav(active){return `<div class="research-tabs ai-subnav" role="group" aria-label="AI功能">${[['agent','智能对话'],['workflow','连续执行'],['transfer','迁移复用']].map(([m,label])=>`<button type="button" data-ai-mode="${m}" class="${m===active?'active':''}" aria-pressed="${m===active}">${label}</button>`).join('')}</div>`}
/* AI 子导航放在 #panel-content 之外的持久容器，避免各工作流异步重绘面板时清空 tab */
function mountAgentSubnav(active){
    const slot=$('ai-subnav-slot');if(!slot)return;
    const on=active==='agent'||active==='workflow'||active==='transfer';
    slot.hidden=!on;
    if(!on){slot.replaceChildren();return}
    slot.innerHTML=agentSubnav(active);
    slot.querySelectorAll('[data-ai-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.aiMode));
}
function agentSafeURL(url){return typeof url==='string'&&/^\/runs\/[a-f0-9]{32}\/[A-Za-z0-9_.-]+$/.test(url)?url:''}
function agentMarkdown(t){ // escape first, then a deliberately small safe Markdown subset
 return esc(t).split('\n').map(l=>{l=l.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>');if(/^#{1,4}\s/.test(l))return `<h4>${l.replace(/^#{1,4}\s/,'')}</h4>`;if(/^[-*]\s/.test(l))return `<div class="ai-bullet">• ${l.slice(2)}</div>`;return l?`<div>${l}</div>`:'<div class="ai-space"></div>'}).join('')
}
function agentDownload(obj,name){const url=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function refreshMapAgent(){try{mapAgent.ready=await api('/api/agent/status');}catch(e){mapAgent.ready={llm_available:false,error:errorHint(e)}}catalog.ai_available=!!mapAgent.ready?.llm_available;renderAIStatus();if(catalog.ai_available)hideAIConfigWarning();syncAIStatus();syncAgentControls()}
/* 模型状态只作内部可用性标记，不在面板顶部常驻显示；仅在用户尝试调用模型时于右侧面板内警示。 */
function renderAIStatus(){catalog.ai_available=!!mapAgent.ready?.llm_available}
function hideAIConfigWarning(){const el=$('ai-warning-slot');if(el)el.innerHTML=''}
function showAIConfigWarning(action){
    if(catalog.ai_available)return false;
    const el=$('ai-warning-slot');if(!el)return false;
    el.innerHTML=`<div class="ai-config-warning" role="alert"><span>模型未配置，无法${esc(action||'调用模型')}。请使用连续执行或免 Key 链路自检。</span><button type="button" id="ai-warning-close" aria-label="关闭提示">×</button></div>`;
    const close=$('ai-warning-close');if(close)close.onclick=hideAIConfigWarning;
    return true;
}
function syncAgentControls(){if(mode!=='agent'||!$('map-ai-send'))return;$('map-ai-send').disabled=mapAgent.running;$('map-ai-dry').disabled=mapAgent.running;$('map-ai-new').disabled=mapAgent.running;$('map-ai-input').disabled=mapAgent.running;document.querySelectorAll('.ai-prompt').forEach(b=>b.disabled=mapAgent.running);$('map-ai-resume').hidden=!mapAgent.fetchError;}
function showMapAgent(){renderAIStatus();const root=$('panel-content');root.innerHTML=`<div class="map-ai-workspace"><div class="ai-intro"><small>研究任务 · 可审计工具执行</small><p>模型选择工具，本地计算；地图与证据来自实际返回。未配置 Key 可使用连续执行。</p><details><summary>推荐研究任务</summary><div class="ai-prompts">${mapPrompts.map(([label,q],i)=>`<button class="ai-prompt" data-prompt-i="${i}" type="button">${esc(label)}</button>`).join('')}</div><p class="muted">500米正式热点及跨租金重叠模型待成员接入。</p></details></div><div id="map-ai-flow" class="ai-chat-flow" role="log" aria-label="对话与工具执行记录" aria-live="polite" tabindex="0"></div><div class="ai-composer"><div id="map-ai-error" role="status"></div><button id="map-ai-resume" type="button" hidden>恢复运行状态查询</button><textarea id="map-ai-input" maxlength="2000" rows="3" aria-label="研究问题" placeholder="输入研究问题，按 Ctrl+Enter 发送…">${esc(mapAgent.draft)}</textarea><div class="ai-actions"><button id="map-ai-new" type="button">新会话</button><button id="map-ai-dry" type="button" title="固定问题，模拟工具选择，但执行真实计算">免Key链路自检</button><button id="map-ai-send" class="primary" type="button">发送</button></div><small>工具结果可能发送至 DeepSeek；仅使用课程数据。地图只展示有空间产物的结果。</small></div></div>`;
 root.querySelectorAll('[data-prompt-i]').forEach(b=>b.onclick=()=>{mapAgent.draft=mapPrompts[Number(b.dataset.promptI)][1];$('map-ai-input').value=mapAgent.draft;$('map-ai-input').focus()});$('map-ai-input').oninput=e=>mapAgent.draft=e.target.value;$('map-ai-input').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();if(!$('map-ai-send').disabled)startMapChat(false)}};$('map-ai-send').onclick=()=>startMapChat(false);$('map-ai-dry').onclick=()=>startMapChat(true);$('map-ai-new').onclick=()=>{mapAgent.session=null;mapAgent.jobs=[];mapAgent.selectedMap=null;mapAgent.draft='';showMapAgent();mapTitle('AI 智能助手','新会话 · 等待研究任务','当前地图为背景');renderMap('maps/boundary.geojson','group',null,false)};$('map-ai-resume').onclick=()=>pollMapChat(mapAgent.activeRun);$('map-ai-flow').onclick=handleAgentAction;bindAgentScroll($('map-ai-flow'));renderAgentChat();syncAgentControls();if(mapAgent.selectedMap)showAgentMap(mapAgent.selectedMap);else{groupLegend=[];mapTitle('AI 智能助手','等待空间分析结果','当前底图 · 非研究结果');renderMap('maps/boundary.geojson','group',null,false)}
}
function renderOutput(r){if(!r)return '';return `<div class="ai-output">${r.metrics?.length?`<div class="metric-grid">${r.metrics.map(m=>metric(m.label,num(m.value,2),m.unit)).join('')}</div>`:''}${(r.warnings||[]).map(w=>note(w)).join('')}${r.map&&agentSafeURL(r.map.url)?`<button type="button" data-map-url="${esc(r.map.url)}" class="ai-map-btn">在地图查看 · ${esc(r.map.label)}</button>`:''}<div class="links">${(r.artifacts||[]).filter(a=>agentSafeURL(a.url)).map(a=>`<a href="${esc(a.url)}" download>${esc(a.label)}</a>`).join('')}</div></div>`}
const agentScrollIdleMs=1000;
const agentScrollByFlow=new WeakMap();

function bindAgentScroll(flow){
    const state={manualAt:-Infinity,scrollTop:flow.scrollTop,animation:0};
    agentScrollByFlow.set(flow,state);
    const markManual=()=>{
        if(state.animation){cancelAnimationFrame(state.animation);state.animation=0}
        state.manualAt=performance.now();
    };
    flow.addEventListener('wheel',markManual,{passive:true});
    flow.addEventListener('touchmove',markManual,{passive:true});
    flow.addEventListener('keydown',event=>{
        if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key))markManual();
    });
    flow.addEventListener('scroll',()=>{
        // Also covers dragging the scrollbar and inertial touch scrolling.
        if(Math.abs(flow.scrollTop-state.scrollTop)>1)markManual();
        state.scrollTop=flow.scrollTop;
    },{passive:true});
}

function animateAgentScroll(flow,state,to){
    if(state.animation)cancelAnimationFrame(state.animation);
    const from=flow.scrollTop,distance=to-from;
    if(Math.abs(distance)<1||matchMedia('(prefers-reduced-motion: reduce)').matches){
        flow.scrollTop=to;state.scrollTop=flow.scrollTop;state.animation=0;return;
    }
    const start=performance.now(),duration=Math.min(450,Math.max(220,Math.abs(distance)*.35));
    const step=now=>{
        const progress=Math.min(1,(now-start)/duration);
        flow.scrollTop=from+distance*(1-(1-progress)**3);
        state.scrollTop=flow.scrollTop;
        state.animation=progress<1?requestAnimationFrame(step):0;
    };
    state.animation=requestAnimationFrame(step);
}

function updateAgentChat(flow,html){
    const state=agentScrollByFlow.get(flow);
    if(html===state.html)return;

    const scrollTop=flow.scrollTop;
    const flowTop=flow.getBoundingClientRect().top+flow.clientTop;
    const blocks=()=>[...flow.querySelectorAll('.ai-turn > [data-chat-block]')];
    const content=el=>el.matches('.ai-run-label')?el.firstElementChild.textContent:el.innerHTML;
    const oldBlocks=blocks();
    const previous=new Map(oldBlocks.map(el=>[el.dataset.chatBlock,content(el)]));
    const visible=oldBlocks.find(el=>el.getBoundingClientRect().bottom>flowTop);
    const visibleOffset=visible?visible.getBoundingClientRect().top-flowTop:0;

    flow.innerHTML=html;
    state.html=html;
    const current=blocks();
    const changed=current.filter(el=>previous.get(el.dataset.chatBlock)!==content(el));
    const latest=changed.at(-1)?.parentElement;
    const latestChanges=changed.filter(el=>el.parentElement===latest);
    const target=latestChanges.find(el=>el.matches('.ai-answer,.confirmation-card,.ai-run-error'))
        ??latestChanges.find(el=>el.matches('.ai-user'))
        ??latestChanges.at(-1);
    if(target&&performance.now()-state.manualAt>=agentScrollIdleMs){
        const targetTop=target.getBoundingClientRect().top-flowTop+flow.scrollTop;
        const end=current.at(-1).parentElement.getBoundingClientRect().bottom;
        const spacer=Math.max(0,flow.clientHeight-(end-target.getBoundingClientRect().top));
        flow.style.setProperty('--ai-scroll-tail',spacer+'px');
        animateAgentScroll(flow,state,targetTop);
    }else{
        const anchor=visible&&current.find(el=>el.dataset.chatBlock===visible.dataset.chatBlock);
        flow.scrollTop=anchor?flow.scrollTop+anchor.getBoundingClientRect().top-flowTop-visibleOffset:scrollTop;
        if(state.animation){cancelAnimationFrame(state.animation);state.animation=0}
        state.scrollTop=flow.scrollTop;
    }
    state.scrollTop=flow.scrollTop;
}

function renderAgentChat(){
    const el=$('map-ai-flow');
    if(mode!=='agent'||!el)return;
    const open=new Set([...el.querySelectorAll('details[open]')].map(d=>d.dataset.detail));
    const html=mapAgent.jobs.length?mapAgent.jobs.map((j,idx)=>{const status={running:'执行中',awaiting_confirmation:'等待人工确认',success:'已结束',error:'失败',cancelled:'已取消'}[j.state]||'正在提交';let tools=(j.events||[]).map((e,i)=>{if(e.kind==='confirmation')return `<div class="ai-confirmed" data-chat-block="${idx}-confirmed-${i}">✓ 已确认 ${esc(e.corrections.map(c=>`${c.requested}→${c.suggested}`).join('、'))}</div>`;if(e.kind==='tool_call'){let ret=(j.events||[]).slice(i+1).find(v=>v.kind==='tool_result'&&(e.call_id?v.call_id===e.call_id:v.name===e.name&&v.round===e.round));let key=`${idx}-${i}`;return `<details class="tool-call-card" data-chat-block="${key}" data-detail="${key}" ${open.has(key)?'open':''}><summary><span>${esc(e.name)}</span><b class="${ret?ret.ok?'ok':'bad':'pending'}">${ret?ret.ok?'成功':'失败':'执行中'}</b></summary><pre>${esc(JSON.stringify(e.args||{},null,2))}</pre>${ret?`<p>${esc(ret.summary)} · ${num(ret.elapsed_ms,2)} ms</p>${renderOutput(ret.result)}`:''}</details>`}return ''}).join('');const conf=j.confirmation;const card=conf?`<div class="confirmation-card" data-chat-block="${idx}-confirmation"><strong>需要人工确认观测年份</strong><p>${esc(conf.scope)}：${conf.corrections.map(c=>`${c.requested}年 → 建议${c.suggested}年`).join('；')}。确认后才继续，未确认不会执行待修正的分析。</p><div class="ai-actions"><button data-confirm="yes" data-run="${esc(j.run_id)}" data-confirm-id="${esc(conf.confirmation_id)}" class="primary">确认并继续</button><button data-confirm="no" data-run="${esc(j.run_id)}" data-confirm-id="${esc(conf.confirmation_id)}">取消任务</button></div></div>`:'';const answer=j.result?.summary??(j.events||[]).findLast(e=>e.kind==='answer')?.text;return `<article class="ai-turn"><div class="ai-user" data-chat-block="${idx}-user"><small>${j.dry_run?'固定链路自检 · 非真实模型':'用户 · 研究任务'}</small><div>${esc(j.question)}</div></div><div class="ai-run-label" data-chat-block="${idx}-status"><span>${esc(status)}${j.dry_run?' · 模拟工具选择 / 真实计算':''}</span>${j.elapsed_ms?`<span>${num(j.elapsed_ms/1000,2)} s</span>`:''}</div>${tools}${card}${(j.result?.outputs||[]).filter(o=>o.plan_card).map(o=>renderAgentPlanCard(o.plan_card)).join('')}${answer?`<div class="ai-answer" data-chat-block="${idx}-answer"><h4>${j.dry_run?'链路自检说明':'研究回答'}</h4>${agentMarkdown(answer)}</div>`:''}${j.message?`<div class="ai-run-error" data-chat-block="${idx}-error">${note(errorHint(j.message))}</div>`:''}${j.result?.outputs?.some(r=>r.metrics?.length)?`<div class="ai-evidence" data-chat-block="${idx}-evidence"><h4>研究证据 · 真实计算</h4>${renderOutput([...j.result.outputs].reverse().find(r=>r.map&&r.metrics?.length)||[...j.result.outputs].reverse().find(r=>r.metrics?.length))}</div>`:''}${j.result?`<div class="ai-run-footer"><small>${j.result.tools_succeeded}/${j.result.tools_called} 次工具调用成功</small><button data-copy-answer="${idx}" type="button">复制回答</button><button data-export="${idx}" type="button">导出记录</button></div>${j.result.maps?.length?`<div class="ai-map-list">${j.result.maps.filter(m=>agentSafeURL(m.url)).map(m=>`<button type="button" data-map-url="${esc(m.url)}">${esc(m.label)}</button>`).join('')}</div>`:''}`:''}</article>`}).join(''):`<div class="ai-empty"><strong>从一个研究问题开始</strong><p>你可以观察实际工具调用、下载成果并查看空间图层。无 Key 时，请使用「连续执行」或固定链路自检。</p></div>`;
    updateAgentChat(el,html);
}
async function handleAgentAction(e){const b=e.target.closest('button');if(!b)return;try{if(b.dataset.planJump){jumpToAgentPlan(b.dataset.planJump);return}if(b.dataset.confirm){b.closest('.confirmation-card').querySelectorAll('button').forEach(x=>x.disabled=true);await api(`/api/agent/chat/runs/${b.dataset.run}/confirm`,{confirmed:b.dataset.confirm==='yes',confirmation_id:b.dataset.confirmId});return}if(b.dataset.mapUrl){const m=mapAgent.jobs.flatMap(j=>[...(j.result?.maps||[]),...(j.events||[]).map(e=>e.result?.map).filter(Boolean)]).find(m=>m.url===b.dataset.mapUrl);if(m)await showAgentMap(m)}if(b.dataset.export!==undefined){let j=mapAgent.jobs[Number(b.dataset.export)];agentDownload(j,`agent-${j.run_id}.json`)}if(b.dataset.copyAnswer!==undefined){let j=mapAgent.jobs[Number(b.dataset.copyAnswer)];await navigator.clipboard.writeText(j.result.summary);toast('已复制研究回答')}}catch(e){toast(errorHint(e));if(b.dataset.confirm)b.closest('.confirmation-card')?.querySelectorAll('button').forEach(x=>x.disabled=false);else b.disabled=false}}
async function startMapChat(dry){if(mapAgent.running)return;const question=dry?'比较2000年和2023年深圳建设用地变化，并说明新增建设用地主要来自哪些地类':mapAgent.draft.trim();if(!question){toast('请输入研究问题');return}if(!dry&&!catalog.ai_available){showAIConfigWarning('调用模型');return}mapAgent.running=true;mapAgent.fetchError='';mapAgent.draft='';if($('map-ai-input'))$('map-ai-input').value='';const j={question,dry_run:dry,state:'submitting',events:[]};mapAgent.jobs.push(j);renderAgentChat();syncAgentControls();try{const result=await api('/api/agent/chat/runs',{question,dry_run:dry,...(!dry&&mapAgent.session?{session_id:mapAgent.session}:{})});if(!dry)mapAgent.session=result.session_id;j.run_id=result.run_id;mapAgent.activeRun=result.run_id;await pollMapChat(result.run_id)}catch(e){j.state='error';j.message=errorHint(e);mapAgent.running=false;mapAgent.activeRun=null;renderAgentChat();syncAgentControls()}}
async function pollMapChat(rid){if(!rid||mapAgent.polling)return;mapAgent.polling=true;mapAgent.fetchError='';if($('map-ai-error'))$('map-ai-error').textContent='';syncAgentControls();try{while(true){const j=await api(`/api/agent/chat/runs/${rid}`);const i=mapAgent.jobs.findIndex(v=>v.run_id===rid);if(i>=0)mapAgent.jobs[i]=j;renderAgentChat();if(['success','error','cancelled'].includes(j.state)){mapAgent.running=false;mapAgent.activeRun=null;const maps=j.result?.maps||[];if(maps.length){mapAgent.selectedMap=maps[maps.length-1];if(mode==='agent')await showAgentMap(mapAgent.selectedMap)}break}await new Promise(r=>setTimeout(r,900))}}catch(e){mapAgent.fetchError=errorHint(e);if(mode==='agent'&&$('map-ai-error'))$('map-ai-error').textContent='状态查询中断，任务不一定失败。请恢复查询。'+mapAgent.fetchError}finally{mapAgent.polling=false;syncAgentControls()}}
async function showAgentMap(m){if(!agentSafeURL(m.url)||mode!=='agent')return;const token=++mapAgent.mapSerial;mapAgent.selectedMap=m;try{const fc=await geo(m.url);if(mode!=='agent'||token!==mapAgent.mapSerial)return;if(!fc?.features?.length)throw Error('没有可绘制的空间要素');let ok;if(m.kind==='change'){ok=await renderMap(m.url,'change',null,false)}else{groupLegend=(m.legend||[]).filter(l=>/^#[0-9a-f]{6}$/i.test(l.color));ok=await renderMap('maps/boundary.geojson','group',m.url,false)}if(mode!=='agent'||token!==mapAgent.mapSerial)return;if(!ok)throw Error('地图未完成加载，保留之前的图层');const b=bbox(fc);if(b.every(Number.isFinite)){const padding=.015;const old=studyBounds;studyBounds=[b[0]-padding,b[1]-padding,b[2]+padding,b[3]+padding];try{if(cesiumReady&&viewer)fitCamera(fc,true);else fitFallback()}finally{studyBounds=old}}mapTitle('Agent · 真实工具空间产物',m.label,m.kind==='change'?'真实栅格转换':'真实矢量产物');$('map-state').textContent=(cesiumReady?'CesiumJS':'二维备用')+' · Agent 地图联动';}catch(e){toast(errorHint(e))}}

/* 对话区计划卡片：只展示可审核的计划；确认与执行必须在「连续执行」由真实前端操作完成。 */
const agentPlans=new Map();
function renderAgentPlanCard(c){
    if(!c||!c.plan_id||!c.plan)return '';
    agentPlans.set(c.plan_id,c);
    const kind=c.pipeline==='rent-hotspots-v1'?'rent-hotspots-v1':'land-change-v1';
    const corr=(c.corrections||[]).map(x=>note(`${x.requested}年 → 建议${x.suggested}年。${x.reason||'确认后才使用建议年份。'}`)).join('');
    const diff=c.migration&&c.migration.differences?note('迁移差异：'+Object.entries(c.migration.differences).map(([k,v])=>`${k} ${v.before} → ${v.after}`).join('、')):'';
    return `<div class="plan ai-plan-card"><small>研究计划 · 待人工确认（模型不能自行执行）</small>${corr}${diff}${planPreviewHTML(c.plan,kind,{origin:'对话区生成的计划（待确认）',actions:false})}<p class="muted">计划编号 <code>${esc(String(c.plan_id).slice(0,8))}</code> · 确认有效期 30 分钟 · 确认与执行在「连续执行」完成</p><div class="ai-actions"><button type="button" class="primary" data-plan-jump="${esc(c.plan_id)}">前往连续执行确认</button></div></div>`;
}
function jumpToAgentPlan(planId){
    const c=agentPlans.get(planId);
    if(!c||!c.plan||!c.plan.plan_id){toast('计划对象缺失，请重新生成计划');return}
    if(c.pipeline==='rent-hotspots-v1'){
        workflowKind='rent-hotspots-v1';
        pendingAgentPlan=c.plan;
        setMode(c.plan.migration?'transfer':'workflow');
    }else{
        workflowKind='land-change-v1';
        plan=c.plan;
        setMode('workflow');
    }
    toast('已带入计划，请在「连续执行」核对后确认执行');
}
