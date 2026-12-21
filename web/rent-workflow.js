let workflowKind="land-change-v1",rentConfig,rentPlan,rentJob,rentTarget,rentPublishCheckFor=null,rentPublishedFor=null;
/* 运行产物下载链接显示文件内容简写，download 属性保留英文文件名；图件按主名匹配，svg 自动加（矢量） */
const RENT_FILE_HINT={"plan.json":"分析计划","summary.json":"汇总统计","validation.json":"质量校验","trace.json":"执行过程追踪","manifest.json":"运行清单","job.json":"任务记录",
    "samples.csv":"样本点位表","grid.csv":"格网统计表","districts.csv":"分区统计表","coverage.csv":"覆盖评估表",
    "points.geojson":"样本点位图层","grid.geojson":"格网租金图层","gi_star.geojson":"Gi* 检验图层",
    "distribution":"租金分布直方图","point_map":"样本点地图","grid_map":"格网租金地图","kde_map":"核密度图","gi_map":"Gi* 热点冷点图","district_chart":"分区租金图"};

function workflowSelector(){
    const root=$("panel-content");
    // 内部兼容入口不在用户界面展示；后端 REGISTRY 与引擎代码全部保留。
    const hiddenWorkflows=new Set(["group-v7-rent"]);
    if(hiddenWorkflows.has(workflowKind))workflowKind="land-change-v1";
    const options=catalog.workflows.filter(w=>!hiddenWorkflows.has(w.id)).map(w=>[w.id,w.label]);
    const flowKey=mode==="transfer"?"__transfer__":workflowKind;
    root.insertAdjacentHTML("afterbegin",
        `<div class="form"><details class="runs-manage" id="runs-manage"><summary>最近研究运行 · 自动保留最近 5 次（可固定）</summary><div id="runs-manage-body" class="muted">正在读取…</div></details><label>工作流<select id="workflow-kind">${rentOptions(options,workflowKind)}</select></label></div>`+
        (typeof flowIntroHTML==="function"?flowIntroHTML(flowKey):""));
    $("workflow-kind").onchange=event=>{workflowKind=event.target.value;setMode(mode)};
    if(typeof bindFlowIntro==="function")bindFlowIntro(root);
    if(typeof renderRunsManage==="function")renderRunsManage();
}
/* 最近研究运行管理：固定/取消固定、删除未受保护运行、下载；受保护项显示原因。 */
const RUNS_STATE={success:"成功",error:"失败",running:"运行中",unknown:"无记录"};
async function renderRunsManage(){
    const body=$("runs-manage-body");if(!body)return;
    try{
        const m=await api("/api/runs/manage");
        if(!$("runs-manage-body"))return;
        const rows=m.rows||[];
        if(!rows.length){body.innerHTML='<p class="muted">暂无运行记录。</p>';return}
        const deletable=new Set(m.deletable||[]);
        body.innerHTML=rows.map(r=>{
            const label=(catalog.workflows.find(w=>w.id===r.pipeline)?.label)||r.pipeline||"—";
            const time=r.finished_at?new Date(r.finished_at*1000).toLocaleString("zh-CN",{hour12:false}):"—";
            const ops=`<span class="runs-ops"><button class="mini-action" data-pin="${r.run_id}" data-pin-to="${r.pinned?"0":"1"}">${r.pinned?"取消固定":"固定保留"}</button>${deletable.has(r.run_id)?`<button class="mini-action" data-del="${r.run_id}">删除</button>`:""}<a class="mini-action" href="/runs/${r.run_id}/archive.zip" download>下载</a></span>`;
            return `<div class="runs-row${r.protected?" protected":""}"><code title="${r.run_id}">${r.run_id.slice(0,8)}</code><span>${esc(label)}</span><b class="${r.state}">${RUNS_STATE[r.state]||esc(r.state)}</b><span class="muted">${time}</span>${r.protected?`<small class="muted">已保护 · ${esc(r.reason)}</small>`:""}${ops}</div>`;
        }).join("")+(m.auto_cleanup_enabled?"":'<p class="muted">自动清理未启用：删除需逐次确认；固定、已发布、导入数据、Agent 记录与被引用成果不会被删除。</p>');
        body.querySelectorAll("[data-pin]").forEach(b=>b.onclick=async()=>{try{await api("/api/runs/pin",{run_id:b.dataset.pin,pinned:b.dataset.pinTo==="1"});renderRunsManage()}catch(e){toast(errorHint(e))}});
        body.querySelectorAll("[data-del]").forEach(b=>b.onclick=async()=>{
            const n=(m.deletable||[]).length;
            if(!confirm(`将删除超出最近 ${m.keep_normal} 次的未受保护运行（本次共 ${n} 次），并启用后续自动清理。固定、已发布、导入与被引用成果不受影响。是否继续？`))return;
            try{const res=await api("/api/runs/cleanup",{confirm:true});toast(res.message||"已清理",true);renderRunsManage()}catch(e){toast(errorHint(e))}});
    }catch(e){body.innerHTML=note("运行列表读取失败："+errorHint(e))}
}
function rentOptions(entries, selected){
    return entries.map(([key,label])=>`<option value="${esc(key)}" ${String(key)===String(selected)?"selected":""}>${esc(label)}</option>`).join("");
}
async function showRentFlow(transfer){
    renderAIStatus();
    const root=$("panel-content"), expected=transfer?"transfer":"workflow";
    root.innerHTML="<p>正在读取租金工作流配置…</p>";
    workflowSelector();
    const current=()=>mode===expected&&workflowKind==="rent-hotspots-v1";
    try{
        rentConfig=await api("/api/rent/catalog");
        if(!current())return;
        if(transfer){
            const baselines=await api("/api/rent/baselines");
            if(current())rentTransferForm(baselines);
        }else rentAnalysisForm();
        if(current()&&pendingAgentPlan&&pendingAgentPlan.pipeline==="rent-hotspots-v1"){
            const p=pendingAgentPlan;pendingAgentPlan=null;adoptRentPlan(p,!!p.migration);
        }
    }catch(error){if(current()){root.innerHTML=note(error.message);workflowSelector()}}
}
function rentDatasetOptions(){
    return Object.entries(rentConfig.datasets).map(([id,d])=>[id,d.label+" · "+(d.period??d.year??"")+(d.imported?" · 已导入":"")]);
}
function rentLayout(form){
    $("panel-content").innerHTML=`<form id="rent-form" class="form">${form}</form><div id="rent-plan" aria-live="polite"></div><div id="rent-run" aria-live="polite"></div>`;
    workflowSelector();
    if(typeof mountAgentSubnav==="function")mountAgentSubnav(mode); // 租金表单覆盖了 AI 子导航，渲染后恢复
    const element=$("rent-form");
    element.oninput=()=>{const id=rentPlan?.plan_id;rentPlan=null;$("rent-plan").replaceChildren();if(id)api('/api/plans/reject',{plan_id:id,reason:'用户修改了租金计划参数'}).catch(()=>{})};
    return element;
}
function readRentForm(form){
    const fd=new FormData(form);
    const selected=fd.getAll("dataset");
    if(selected.includes("all")&&selected.length>1)return {error:"三类全部不能与其他数据同时选择"};
    const {dataset,purpose,region,weights,model,...numbers}=Object.fromEntries(fd);
    const parameters={purpose,region,weights,model,...Object.fromEntries(Object.entries(numbers).map(([k,v])=>[k,Number(v)]))};
    return {datasets:selected,parameters};
}
function applyRentPlanToForm(form,p){
    if(!form||!p)return;
    const f=form.elements;
    if(f.dataset){
        if((p.datasets||[]).length===1)f.dataset.value=p.datasets[0];
        else if((p.datasets||[]).length===3)f.dataset.value="all";
    }
    for(const [k,v] of Object.entries(p.parameters||{}))if(f[k]&&!Array.isArray(f[k]))f[k].value=v;
}
function applyRentMigrationToForm(form,p){
    if(!form||!p||!p.migration)return;
    const f=form.elements,d=p.migration.differences||{};
    if(f.kind&&d.dataset)f.kind.value="dataset";
    else if(f.kind&&d.region_id)f.kind.value="region";
    else if(f.kind&&d.scale_m)f.kind.value="scale";
    if(f.mode&&p.migration.mode)f.mode.value=p.migration.mode;
    if(f.target){
        const target=d.dataset?.after??d.region_id?.after??d.scale_m?.after;
        if(target!==undefined&&[...f.target.options].some(o=>String(o.value)===String(target)))f.target.value=String(target);
    }
}
function rentAnalysisForm(){
    const d=rentConfig.defaults;
    const field=(id,label)=>`<label>${label}<input required name="${id}" type="number" step="${id==="alpha"?"0.001":"1"}" value="${d[id]}" data-default="${d[id]}"></label>`;
    const sel=(id,label,entries)=>`<label>${label}<select name="${id}" data-default="${d[id]}">${rentOptions(entries,d[id])}</select></label>`;
    const form=rentLayout(`
        <label>租金数据<select name="dataset" required>${rentOptions([...rentDatasetOptions(),["all","三类批量执行"]])}</select></label>
        ${sel("model","分析模型",[["standard","标准研究参数"],["custom","自定义分析参数"]])}
        <details class="rent-advanced" ${d.model==="custom"?"open":""}>
          <summary>高级参数 · 自定义分析</summary>
          <p class="muted" style="margin:4px 0 8px">标准研究参数下使用统一口径，以下设置仅在自定义分析参数时生效。</p>
          <label>用途<select name="purpose" data-default="${d.purpose}">${rentOptions([["exploratory","探索性"],["formal","正式"]],d.purpose)}</select></label>
          <label>研究区域<select name="region" data-default="${d.region}">${rentOptions(Object.entries(rentConfig.regions),d.region)}</select></label>
          <div class="two"><label>格网尺度<select name="scale_m" data-default="${d.scale_m}">${rentOptions(rentConfig.scales_m.map(s=>[s,s+" 米"]),d.scale_m)}</select></label>${field("min_n","格网最低样本数")}</div>
          <div class="two">${field("bandwidth_m","KDE 带宽（米）")}<label>空间权重<select name="weights" data-default="${d.weights}">${rentOptions([["distance","固定距离"],["knn","最近邻"]],d.weights)}</select></label></div>
          <div class="two">${field("radius_m","距离阈值（米）")}${field("neighbors","最近邻数量")}</div>
          <div class="two">${field("permutations","置换次数")}${field("alpha","显著性 α")}${field("seed","随机种子")}</div>
        </details>
        <details class="rent-advanced" id="rent-ai-box">
          <summary>AI 辅助参数建议（可选）</summary>
          <p class="muted" style="margin:4px 0 8px">AI 只建议数据集与参数，建议必须通过真实 make_plan 校验；确认前可在表单中修改。${catalog.ai_available?'':'未配置模型 Key，当前仅可使用本地规划。'}</p>
          <label>研究任务<textarea id="rent-ai-question" rows="2" placeholder="例如：分析办公租金热点，使用 500 米格网与标准研究参数"></textarea></label>
          <button type="button" id="rent-ai-suggest" class="mini-action" ${catalog.ai_available?'':'disabled'}>AI 建议租金参数</button>
        </details>
        <button type="button" id="rent-reset" class="mini-action">恢复默认参数</button>
        <button type="submit" class="primary">生成租金分析计划</button>`);
    $("rent-reset").onclick=()=>{
        form.querySelectorAll("[data-default]").forEach(el=>{el.value=el.dataset.default});
        form.querySelector('select[name="dataset"]').value="all";
        form.querySelectorAll('details.rent-advanced').forEach(d=>d.open=false);
        rentPlan=null;$("rent-plan").replaceChildren();
        toast("已恢复默认参数",true);
    };
    form.onsubmit=event=>{
        event.preventDefault();
        const request=readRentForm(form);
        if(request.error){$("rent-plan").textContent=request.error;return}
        prepareRentPlan("/api/rent/plan",request,false);
    };
    $("rent-ai-suggest").onclick=()=>{
        if(busy)return;
        const q=($("rent-ai-question")?.value||"").trim();
        if(!q){$("rent-plan").textContent="请先填写研究任务描述";return}
        const request=readRentForm(form);
        if(request.error){$("rent-plan").textContent=request.error;return}
        prepareRentPlan("/api/rent/plan",{mode:"ai",question:q,datasets:request.datasets,parameters:request.parameters},false,true);
    };
    mountRentImport(form,false);
    if(rentJob)renderRentJob(rentJob,false);
}
function rentTransferForm(baselines){
    if(!baselines.length){
        $("panel-content").innerHTML='<p>请先完成一项单类租金工作流。</p><button id="rent-go-run" class="primary">前往连续执行</button>';
        workflowSelector();
        $("rent-go-run").onclick=()=>setMode("workflow");return;
    }
    const form=rentLayout(`<label>基准运行<select name="source_run_id">${rentOptions(baselines.map(j=>[j.run_id,j.plan.sources[0].metadata.label+
        " · "+j.plan.parameters.scale_m+" 米 · "+j.run_id.slice(0,10)]),rentJob?.run_id)}</select></label>
        <label>复用方式<select name="kind">${rentOptions([["dataset","租金对象迁移"],["region","租金区域迁移"],["scale","格网尺度敏感性"]])}</select></label>
        <label>迁移模式<select name="mode"><option value="template">模板复用（按目标类型规则）</option><option value="strict">严格保持全部实际参数</option></select></label>
        <p id="rent-transfer-hint" class="muted"></p>
        <label>迁移目标<select name="target"></select></label>
        <details class="rent-advanced"><summary>AI 迁移建议（可选，只建议迁移维度与目标）</summary>
          <textarea id="rent-ai-migration-question" rows="2" placeholder="例如：把商铺基准按目标类型模板迁移到住宅"></textarea>
          <button type="button" id="rent-ai-migration-suggest" class="mini-action" ${catalog.ai_available?'':'disabled'}>AI 建议迁移目标</button>
          <p class="muted">AI 建议仍须通过真实迁移校验；标准模板只开放模板复用，严格 1020 米模式不可用。</p>
        </details>
        <button class="primary" type="submit">核对迁移参数</button>`);
    const fields=form.elements;
    function targets(){
        const job=baselines.find(j=>j.run_id===fields.source_run_id.value);if(!job)return;
        const base=job.plan,standard=base.engine_signature==="unified-standard";
        [...fields.kind.options].forEach(o=>{o.disabled=standard&&o.value!=="dataset"});
        if(standard)fields.kind.value="dataset";
        if(fields.mode){
            fields.mode.options[0].disabled=!standard;
            fields.mode.options[1].disabled=standard;
            fields.mode.value=standard?"template":"strict";
        }
        const kind=fields.kind.value;
        let choices=kind==="dataset"?rentDatasetOptions():kind==="region"?Object.entries(rentConfig.regions):rentConfig.scales_m.map(s=>[s,s+" 米"]);
        if(kind==="dataset"&&standard)choices=choices.filter(([id])=>!String(id).startsWith("user_"));
        const previous=kind==="dataset"?base.datasets[0]:kind==="region"?base.parameters.region:base.parameters.scale_m;
        fields.target.innerHTML=rentOptions(choices.filter(([id])=>String(id)!==String(previous)));
        const hint=$("rent-transfer-hint");
        if(hint)hint.textContent=standard
            ?"基准为标准研究模板：仅开放对象迁移的模板复用（按目标类型规则）；严格 1020 米带宽模式与区域/尺度迁移当前不可用。标准模板不支持迁移到用户导入数据。"
            :"基准为自定义模型：保持同一模型与全部实际参数（严格迁移），可迁移对象、区域或做格网尺度敏感性分析。";
    }
    fields.source_run_id.onchange=fields.kind.onchange=targets;
    form.onsubmit=event=>{
        event.preventDefault();
        const body=Object.fromEntries(new FormData(form));
        if(body.kind==="scale")body.target=Number(body.target);
        prepareRentPlan("/api/rent/migration-plan",body,true);
    };
    const aiBtn=$("rent-ai-migration-suggest");
    if(aiBtn)aiBtn.onclick=()=>{
        if(busy)return;
        const q=($("rent-ai-migration-question")?.value||"").trim();
        if(!q){$("rent-plan").textContent="请先填写迁移任务描述";return}
        const body=Object.fromEntries(new FormData(form));
        if(body.kind==="scale")body.target=Number(body.target);
        prepareRentPlan("/api/rent/migration-plan",{...body,ai:true,question:q},true);
    };
    targets();
    mountRentImport(form,true,targets);
    if(rentTarget)renderRentJob(rentTarget,true);
}
function lockRentForm(locked){
    document.querySelectorAll("#workflow-kind,#rent-form input,#rent-form select,#rent-form button,#plan-confirm,#plan-back")
        .forEach(element=>element.disabled=locked);
}
/* 对话区「前往连续执行确认」带入的计划：本页只展示并由用户确认后执行。 */
let pendingAgentPlan=null;
function renderRentPlanPreview(p,transfer){
    const slot=$("rent-plan");if(!slot||!p||!p.plan_id)return;
    rentPlan=p;
    const a=p.parameters||{};
    slot.innerHTML=`<div class="plan"><h3>人工确认</h3>
        ${p.migration?note("迁移差异："+Object.entries(p.migration.differences||{}).map(([k,v])=>k+" "+planValueText(v)).join("、")):""}
        ${p.extraction_note?`<p>模型提取说明：${esc(p.extraction_note)}</p>`:""}
        ${planPreviewHTML(p,"rent-hotspots-v1",{origin:planOriginText(p)})}
        <details><summary>数据版本、局限及完整参数</summary>${(p.sources||[]).map(s=>note(((s.metadata||{}).pending||[]).join(" "))).join("")}
        <pre class="workflow-trace">${esc(JSON.stringify({parameters:a,versions:(p.sources||[]).map(s=>(s.metadata||{}).version)},null,2))}</pre></details></div>`;
    const confirm=$("plan-confirm"),back=$("plan-back");
    if(confirm)confirm.onclick=()=>executeRentPlan(p,transfer);
    if(back)back.onclick=()=>{api('/api/plans/reject',{plan_id:p.plan_id,reason:'用户返回修改租金计划参数'}).catch(()=>{});rentPlan=null;slot.innerHTML=""};
}
function adoptRentPlan(p,transfer){
    const slot=$("rent-plan");if(!slot||!p||!p.plan_id)return;
    renderRentPlanPreview(p,transfer);
}
async function prepareRentPlan(path,body,transfer,applyToForm=false){
    if(busy)return;
    const update=beginWorkflowPanelUpdate();
    busy=true;rentPlan=null;lockRentForm(true);
    $("rent-plan").textContent="正在校验数据和参数…";
    try{
        const p=rentPlan=await api(path,body), a=p.parameters;
        if(applyToForm&&!transfer)applyRentPlanToForm($("rent-form"),p);
        if(transfer)applyRentMigrationToForm($("rent-form"),p);
        renderRentPlanPreview(p,transfer);
        scrollLatestWorkflowContent($("rent-plan"),update);
    }catch(error){$("rent-plan").innerHTML=note(error.message);scrollLatestWorkflowContent($("rent-plan"),update)}
    finally{busy=false;lockRentForm(false)}
}
async function executeRentPlan(p,transfer){
    if(busy||p!==rentPlan)return;
    busy=true;lockRentForm(true);
    let id;
    try{
        ({run_id:id}=await api("/api/runs",{plan_id:p.plan_id,confirmed:true}));
        $("rent-plan").innerHTML="";
        rentPlan=null;
        const job=await poll(id,job=>{
            if(transfer)rentTarget=job;else rentJob=job;
            renderRentJob(job,transfer,true);
        });
        if(job.state==="success")await showRentJobMap(job,job.plan.datasets[0],"gi_star");
    }catch(error){
        const slot=$("rent-run");
        const msg=error.message+(id?" · "+id:"");
        slot.insertAdjacentHTML("afterbegin",note(msg));
        scrollLatestWorkflowContent(slot);
        if(/计划|失效|确认/.test(msg)){rentPlan=null;const planSlot=$("rent-plan");if(planSlot)planSlot.innerHTML="";slot.insertAdjacentHTML("beforeend",note("原研究计划已失效或不存在（可能因修改参数、超过有效期或服务重启）。请重新生成研究计划后再执行。"))}
    }
    finally{busy=false;lockRentForm(false)}
}
function rentArtifact(run,relative){
    return "/runs/"+run+"/"+relative.split("/").map(encodeURIComponent).join("/");
}
function rentDatasetBar(job,dataset,latest){
    const steps=job.plan.steps,label=job.plan.sources.find(s=>s.metadata.dataset===dataset)?.metadata.label||dataset;
    const get=name=>latest.get(dataset+"/"+name);
    const failed=steps.find(n=>get(n)&&get(n).state==="error");
    const running=steps.find(n=>get(n)&&get(n).state==="running");
    let name,text,state="";
    if(failed){name=failed;state="error";text="失败"}
    else if(steps.every(n=>get(n)&&get(n).state==="success")){name=steps.at(-1);state="success";text="完成"}
    else if(running){name=running;state="running";text='<span class="rent-spin" title="执行中"></span>'}
    else{name=steps.find(n=>!get(n)||get(n).state!=="success")||steps[0];text="等待"}
    return `<div class="step rent-ds ${state}"><span>·</span><span>${esc(label+" · "+rentConfig.steps[name])}</span><span class="state">${text}</span></div>`;
}
function rentScrollIfNew(slot,previous,target=slot,update){
    if(slot.innerHTML===previous)return;
    scrollLatestWorkflowContent(target,update);
}
function renderRentJob(job,transfer,follow=false){
    const slot=$("rent-run"), previous=slot.innerHTML, latest=new Map(job.events.map(event=>[event.dataset+"/"+event.step,event]));
    const outcomes={running:"执行中",success:"完成",error:"失败"};
    slot.innerHTML=`<div id="rent-publish-top" aria-live="polite"></div><div class="run-head"><h3>运行计划</h3><a class="mini-btn" href="${rentArtifact(job.run_id,"plan.json")}" download="plan.json">下载任务配置文件</a></div><p>${esc(outcomes[job.state]||job.state)}</p><div class="steps">${job.plan.datasets.map(dataset=>
        rentDatasetBar(job,dataset,latest)).join("")}</div>${job.message?note(job.message):""}`;
    if(!job.result){if(follow)rentScrollIfNew(slot,previous);return}
    const linkFor=path=>{
        const name=path.split("/").at(-1),stem=name.replace(/\.(png|svg)$/,"");
        return `<a href="${rentArtifact(job.run_id,path)}" download="${esc(name)}">${esc(RENT_FILE_HINT[name]??(RENT_FILE_HINT[stem]?RENT_FILE_HINT[stem]+(name.endsWith(".svg")?"（矢量）":""):name))}</a>`;
    };
    slot.insertAdjacentHTML("beforeend",`<div class="links">${[...(job.result.artifacts||["plan.json","manifest.json"]),"job.json"].map(linkFor).join("")}</div>`);
    for(const [dataset,value] of Object.entries(job.result.datasets)){
        const s=value.summary, counts=s.status_counts;
        slot.insertAdjacentHTML("beforeend",`<section class="plan">
            <h3>${esc(s.metadata.label)} · ${s.parameters.scale_m} 米${qmText(s.coverage.map(a=>a.scale_m+" 米："+a.occupied+" 有样本 / "+a.testable+" 可检验").join("\n"),"覆盖评估")}</h3>
            <div class="metric-grid">${metric("有效样本",num(s.statistics.n),"条")}${metric("点位租金中位数",num(s.statistics.median,2),"元/㎡·月")}${metric("显著热点",num(counts.hot||0),"格")}${metric("显著冷点",num(counts.cold||0),"格")}</div>
            <div class="row"><button data-rent-map="gi_star">Gi* 地图</button><button data-rent-map="grid">格网中位租金</button></div>
            <div class="row plan-foot"><details><summary>核查与成果下载</summary><div class="links">${value.artifacts.map(linkFor).join("")}</div></details><a class="mini-btn" href="${rentArtifact(job.run_id,dataset+"/archive.zip")}" download="${esc(dataset)}_${job.run_id.slice(0,8)}.zip">下载压缩包</a></div></section>`);
        slot.lastElementChild.querySelectorAll("[data-rent-map]").forEach(button=>{
            button.onclick=()=>showRentJobMap(job,dataset,button.dataset.rentMap);
        });
    }
    bindQm(slot);
    if(job.state==="success")slot.insertAdjacentHTML("beforeend",aiInterpretButtonHTML(job));
    if(!transfer&&job.state==="success"&&JSON.stringify(job.plan.datasets)===JSON.stringify(["commercial","office","residential"])){
        slot.insertAdjacentHTML("beforeend",`<section class="plan"><div id="rent-publish" aria-live="polite"></div></section>`);
        renderRentPublish(job);
    }
    if(!transfer&&job.plan.datasets.length===1){
        slot.insertAdjacentHTML("beforeend",'<button id="rent-to-transfer" class="primary full">复用本次基准运行</button>');
        $("rent-to-transfer").onclick=()=>setMode("transfer");
    }
    if(!transfer&&job.state==="success"&&typeof nextStepHTML==="function"){
        const ds=job.plan.datasets;
        slot.insertAdjacentHTML("beforeend",nextStepHTML("rent-hotspots-v1",{run_id:job.run_id,datasets:ds}));
        bindNextStep(slot.lastElementChild,{run_id:job.run_id,datasets:ds});
    }
    if(transfer&&job.transfer_from){
        slot.insertAdjacentHTML("beforeend",'<details open><summary>基准与迁移对照</summary><div data-rent-compare></div></details>');
        const container=slot.querySelector("[data-rent-compare]");
        const update=beginWorkflowPanelUpdate();
        api("/api/runs/"+job.transfer_from).then(base=>{
            if(!container.isConnected||!base.result)return;
            const a=Object.values(base.result.datasets)[0].summary,b=Object.values(job.result.datasets)[0].summary;
            const row=(label,x,y)=>`<tr><td>${esc(label)}</td><td>${esc(x)}</td><td>${esc(y)}</td></tr>`;
            const testable=s=>["hot","cold","not_significant"].reduce((n,k)=>n+(s.status_counts[k]||0),0);
            container.innerHTML=`<table class="transfer-table"><thead><tr><th>指标</th><th>基准</th><th>迁移</th></tr></thead><tbody>
                ${row("对象",a.metadata.label,b.metadata.label)}${row("格网（米）",a.parameters.scale_m,b.parameters.scale_m)}
                ${row("样本",a.statistics.n,b.statistics.n)}${row("可检验格",testable(a),testable(b))}
                ${row("显著热点",a.status_counts.hot||0,b.status_counts.hot||0)}${row("显著冷点",a.status_counts.cold||0,b.status_counts.cold||0)}
                </tbody></table><button type="button">查看基准 Gi* 地图</button>`;
            container.querySelector("button").onclick=()=>showRentJobMap(base,base.plan.datasets[0],"gi_star");
            if(follow)scrollLatestWorkflowContent(container.closest("details"),update);
        }).catch(error=>{if(container.isConnected)container.textContent=error.message});
    }
    if(follow)rentScrollIfNew(slot,previous,slot.querySelector("section.plan")||slot);
}
const RENT_PUBLISH_CHECKS={run_success:"运行状态成功",pipeline_match:"工作流匹配",batch_complete:"三类成果齐备",
    artifacts_present:"成果文件齐全",parameters_identical:"参数与格网一致",version_traceable:"数据与算法版本可追溯（需为当前引擎版本的运行）",
    quality_passed:"质量校验通过",purpose_recorded:"分析用途已登记"};
async function renderRentPublish(job){
    const box=$("rent-publish");if(!box)return;
    const prev=box.innerHTML;
    if(rentPublishedFor===job.run_id){
        // 发布提示放在页面顶部，底部发布区块整体移除
        const top=$("rent-publish-top");
        if(top)top.innerHTML=`<div class="note"><strong>已发布 · publication_id ${esc(rentPublishedFor.slice(0,12))}…</strong><p>租金格局子页面默认使用本次统一成果；已发布成果不会被后续运行覆盖。</p></div>`;
        box.closest("section")?.remove();
        return;
    }
    if(rentPublishCheckFor===job.run_id)return;
    rentPublishCheckFor=job.run_id;
    const update=beginWorkflowPanelUpdate();
    try{
        const gate=await api("/api/rent/publish-check?run_id="+encodeURIComponent(job.run_id));
        if(rentPublishCheckFor!==job.run_id||!box.isConnected)return;
        const failed=Object.entries(gate.checks).filter(([,ok])=>!ok).map(([k])=>RENT_PUBLISH_CHECKS[k]||k);
        if(failed.length){box.innerHTML=note("发布核查未通过："+failed.join("、"));rentScrollIfNew(box,prev,box,update);return}
        box.innerHTML=`<div class="row"><button id="rent-publish-confirm" class="primary">发布到租金格局</button><button id="rent-publish-go" class="primary">发布并跳转租金格局</button></div>`;
        rentScrollIfNew(box,prev,box,update);
        const doPublish=async go=>{
            const button=$("rent-publish-confirm"),goButton=$("rent-publish-go");
            button.disabled=true;if(goButton)goButton.disabled=true;
            try{
                const record=await api("/api/rent/publish",{run_id:job.run_id,confirmed:true});
                rentPublishedFor=record.publication_id;
                rentPublications=null;rentPublicationRequest=null;
                renderRentPublish(job);
                if(go)setMode("rent");
                else toast("统一租金成果已发布，租金格局模块可切换查看",true);
            }catch(e){const b=$("rent-publish");if(b)b.innerHTML=note(errorHint(e));button.disabled=false;if(goButton)goButton.disabled=false}
        };
        $("rent-publish-confirm").onclick=()=>doPublish(false);
        $("rent-publish-go").onclick=()=>doPublish(true);
    }catch(e){if($("rent-publish"))$("rent-publish").innerHTML=note(errorHint(e))}
}
async function showRentJobMap(job,dataset,layer){
    const summary=job.result.datasets[dataset].summary;
    groupLegend=layer==="grid"?summary.grid_legend:summary.gi_legend;
    groupLegendTitle=layer==="grid"?"格网中位租金（元/㎡·月）":"Gi* · BH 校正";
    mapTitle("统一租金分析",summary.metadata.label+" · "+rentPeriodTitle(summary.metadata.period),summary.parameters.scale_m+" 米");
    if(!await renderMap("maps/boundary.geojson","group",rentArtifact(job.run_id,dataset+"/"+layer+".geojson"),true)){
        toast("运行图层未完成加载");
    }
}
