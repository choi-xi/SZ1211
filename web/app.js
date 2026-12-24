// ★ 全局默认地图缩放系数：数值越小地图越大（0.70≈放大 1.43 倍）。想改默认视角大小，只调这一处。
const MAP_FIT_SCALE=0.85;
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const num=(n,d=0)=>n==null?"—":Number(n).toLocaleString("en-US",{maximumFractionDigits:d,minimumFractionDigits:0});
const labels={inspect_data:"检查数据与区域",detect_change:"检测建设用地变化",calculate_centroids:"计算空间重心",calculate_transitions:"统计土地转移",validate_results:"校验面积与输出",export_report:"导出研究成果"};
let catalog,history,idx,mode="history",timer=null,viewer=null,activeLayers=[],boundaryLayer=null,districtLayer=null,showBoundary=true,showDistricts=false,showLegend=true,mapToken=0,lastMap=null,geoCache=new Map(),plan=null,transferPlan=null,sourceJob=null,targetJob=null,busy=false,toastTimer,tilted=false;
let signalTimer=null;
const signalSnapshotLayers=new Map(),signalSnapshotTasks=new Map();
let signalSnapshotGeneration=0;
const initialForm={start:2000,end:2023,region:"west",question:"分析深圳西部样区2000—2023年建设用地变化，计算重心及转移矩阵。",mode:"local"};
let form={...initialForm};
const api=async(url,body)=>{let response=await fetch(url,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});let data=await response.json();if(!response.ok)throw Error(data.error||response.statusText);return data};
function toast(s,top){clearTimeout(toastTimer);const el=$("toast");el.textContent=s;const card=document.querySelector(".identity");if(card)el.style.setProperty("--toast-top",Math.max(8,card.getBoundingClientRect().top)+"px");el.classList.toggle("top",!!top);el.hidden=false;toastTimer=setTimeout(()=>el.hidden=true,4500)}
function link(url,label){return /^https?:\/\//i.test(url??"")?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`:""}
function metric(label,value,unit="",extra=""){return `<div class="metric"><small title="${esc(label)}">${esc(label)}${extra}</small><strong title="${esc(value)}">${esc(value)}</strong>${unit?`<em title="${esc(unit)}">${esc(unit)}</em>`:'<em></em>'}</div>`}
function note(text){return `<div class="note">${esc(text)}</div>`}
/* 所有省略号/单行裁切文本：鼠标悬浮显示完整内容（含后续动态渲染的元素） */
document.addEventListener("mouseover",e=>{
    let node=e.target;
    while(node&&node.nodeType===1&&node!==document.body){
        const cs=getComputedStyle(node);
        const lineClamp=cs.getPropertyValue("-webkit-line-clamp");
        const multiClamped=lineClamp&&lineClamp!=="none"&&lineClamp!=="unset"&&node.scrollHeight>node.clientHeight+1;
        const singleClipped=(cs.textOverflow==="ellipsis"||(cs.whiteSpace==="nowrap"&&(cs.overflowX==="hidden"||cs.overflowX==="clip")))&&node.clientWidth>0&&node.scrollWidth>node.clientWidth+1;
        const truncated=!!multiClamped||!!singleClipped;
        if(truncated&&!node.hasAttribute("title")){
            const full=(node.textContent||"").replace(/\s+/g," ").trim();
            if(full)node.setAttribute("title",full);
        }
        node=node.parentElement;
    }
},true);
/* 统一数据质量小问号：低存在感图标 + 悬浮/聚焦/触屏浮层（附加到 body，避免面板裁剪） */
function qm(ids,year){return qualityIssues.length?`<button type="button" class="qm" data-issues="${esc(ids)}"${year?` data-year="${year}"`:""} aria-label="数据质量说明" aria-haspopup="true"></button>`:""}
function qmText(text,label){return `<button type="button" class="qm" data-tip="${esc(text)}" aria-label="${esc(label||"说明")}" aria-haspopup="true"></button>`}
function issueBlock(iss,row){
    let h=`<div class="qm-item"><h4>${esc(iss.subject)}<span class="qm-status">${esc(iss.status)}</span></h4><p>${esc(iss.tooltip)}</p>`;
    if(row&&["L03","L04","L06","L07"].includes(iss.id)&&row.original_value_100m_cny!=null&&Number(row.original_value_100m_cny)!==Number(row.land_grant_100m_cny))
        h+=`<p class="qm-vals">原值 ${num(row.original_value_100m_cny,2)} 亿元 → 采用值 ${num(row.land_grant_100m_cny,2)} 亿元 · ${esc(row.verification_status||"研究整理值")}</p>`;
    if(iss.action)h+=`<p class="qm-action">${esc(iss.action)}</p>`;
    if(iss.sources?.length)h+=`<p class="qm-sources">来源：${iss.sources.map(u=>link(u,u.replace(/^https?:\/\/(www\.)?/,"").slice(0,46))).join(" ")}</p>`;
    return h+"</div>";
}
function qmContent(btn){
    if(btn.dataset.tip)return btn.dataset.tip.split("\n").map(line=>`<p>${esc(line)}</p>`).join("");
    const ids=String(btn.dataset.issues||"").split(";").filter(Boolean),year=Number(btn.dataset.year)||null;
    const row=year?history.revenue.find(r=>r.year===year):null;
    return qualityIssues.filter(i=>ids.includes(i.id)).map(i=>issueBlock(i,row)).join("")||"<p>暂无说明。</p>";
}
let qmPop=null;
function qmHide(){if(qmPop){qmPop.style.display="none";document.querySelectorAll(".qm.open").forEach(b=>b.classList.remove("open"))}}
function qmShow(btn){
    if(!qmPop){
        qmPop=document.createElement("div");qmPop.className="qm-popover";qmPop.setAttribute("role","dialog");qmPop.setAttribute("aria-label","数据质量说明");document.body.appendChild(qmPop);
        document.addEventListener("keydown",e=>{if(e.key==="Escape")qmHide()});
        document.addEventListener("pointerdown",e=>{if(qmPop&&qmPop.style.display==="block"&&!qmPop.contains(e.target)&&!e.target.closest(".qm"))qmHide()},true);
    }
    qmPop.innerHTML=qmContent(btn);
    const w=Math.min(340,Math.max(280,innerWidth-24));
    qmPop.style.width=w+"px";qmPop.style.visibility="hidden";qmPop.style.display="block";
    const r=btn.getBoundingClientRect(),ph=qmPop.offsetHeight;
    let top=r.bottom+6,left=r.left+r.width/2-w/2;
    if(top+ph>innerHeight-8)top=r.top-ph-6;
    top=Math.max(8,top);left=Math.max(8,Math.min(left,innerWidth-w-8));
    qmPop.style.left=left+"px";qmPop.style.top=top+"px";qmPop.style.visibility="";
    btn.classList.add("open");
}
function bindQm(root){
    root.querySelectorAll(".qm").forEach(btn=>{
        btn.addEventListener("mouseenter",()=>qmShow(btn));
        btn.addEventListener("mouseleave",()=>{if(!btn.classList.contains("open"))qmHide()});
        btn.addEventListener("focus",()=>qmShow(btn));
        btn.addEventListener("blur",()=>{if(!btn.classList.contains("open"))qmHide()});
        btn.addEventListener("click",e=>{e.stopPropagation();const was=btn.classList.contains("open");qmHide();if(!was){qmShow(btn);btn.classList.add("open")}});
    });
}
/* 公共工作流流程说明组件：紧凑、默认收起、同时最多展开一个、与执行状态分离。 */
const FLOW_SPECS={
    "land-change-v1":{title:"历史空间演变分析",purpose:"识别城市建设空间的时序变化。",
        steps:[["数据读取","读取实际观测期土地利用栅格"],["变化检测","识别新增、持续及减少的建设空间"],["空间统计","计算建设用地面积与变化速度"],["地类转移","构建土地利用转移矩阵"],["重心分析","计算建设空间几何重心及位移"],["质量核查","检查有效格网及面积守恒"],["成果导出","生成专题地图与统计表"]],
        help:"方法：读取实际观测期土地利用栅格，检测建设空间增减，统计建设用地面积与变化速度，构建地类转移矩阵，计算建设空间重心与位移，并核查有效格网与面积守恒。\n数据来源：实际观测年份的土地利用栅格，不生成虚假中间年份。\n适用范围：深圳共同分析窗口及东、西样区；窗口与样区不等于行政边界。\n局限：结果反映栅格口径下的时序变化，不直接等同于行政统计。"},
    "group-v7-market":{title:"土地市场与经济背景",purpose:"分析土地市场及经济发展的阶段特征。",
        steps:[["数据读取","读取年度土地市场与经济数据"],["数据核查","检查年份、缺失值及统计口径"],["趋势分析","计算同比增长及移动平均"],["阶段统计","确定阶段分界年并统计阶段差异"],["经济分析","统计GDP及产业结构"],["成果导出","生成趋势图及统计表"]],
        help:"方法：读取年度土地市场与经济数据，检查年份与统计口径，计算同比增长和移动平均，确定阶段分界年与阶段差异，并统计 GDP 及产业结构。\n数据来源：年度土地出让与城市经济统计数据。\n适用范围：观测年份区间内的宏观阶段特征。\n局限：阶段分界年按期内最大同比确定，用于背景解读，不构成因果推断。"},
    "rent-hotspots-v1":{title:"租金热点分析",purpose:"识别租金价值与空间集聚特征。",
        steps:[["数据读取","选择内置或用户导入数据"],["标准化处理","统一坐标、单位及样本口径"],["格网统计","计算米制格网租金中位数"],["核密度分析","分析租金价值空间分布"],["热点识别","计算格级Gi*及显著性"],["空间自相关","计算全局Moran指数"],["质量核查","检查样本守恒及模型结果"],["成果导出","生成地图、图表及分析数据"]],
        help:"方法：选择内置标准化租金数据或用户导入数据；统一坐标、单位与样本口径；计算 500 米米制格网租金中位数；以租金百分位加权核密度反映价值分布；计算格级 Gi* 与双侧显著性并作 BH 多重检验校正；计算全局 Moran 指数；核查样本守恒后导出。\n空间权重：KNN k=15，包含自身的 15 个近邻，二元权重并按行标准化；并列距离处理与统一研究代码一致。\nGi* 含义：局部统计量 z 反映某格及其邻域租金相对全局均值的偏离；q<0.05 且 z>0 为显著热点，q<0.05 且 z<0 为显著冷点。\nMoran 含义：全局空间自相关，KNN k=15 不含自身，9999 次置换检验。\nKDE：格网中位租金的类型内百分位加权，商铺、办公带宽 1020 米，住宅 800 米；结果为相对密度，无量纲，不代表样本数或热点强度。\n静态说明：这里描述研究方法，不代表任务进度；实际进度以下方实时执行状态为准。"},
    "group-v7-full":{title:"全流程研究",purpose:"组织完整的城市空间研究过程。",
        steps:[["研究准备","检查数据及公共研究参数"],["历史空间分析","计算建设空间变化"],["土地市场分析","识别市场发展阶段"],["租金热点分析","调用公共租金工作流"],["成果核查","检查各项分析结果"],["综合分析交接","整理空间关系分析所需数据"]],
        help:"方法：先检查数据与公共研究参数，再依次完成历史空间变化、土地市场阶段、租金热点分析，核查各项结果后，整理综合空间关系分析所需的输入。\n租金环节调用公共租金工作流，不维护第二套计算逻辑；口径与单独租金分析完全一致。\n综合空间关系分析由独立模块负责；本研究仅生成可交接输入，不重新计算综合关系或人口模型。\n局限：参数采用统一正式口径，不随表单高级参数变化。"},
    "__transfer__":{title:"迁移复用",purpose:"复用已有研究方法，更换研究条件并重新计算。",
        steps:[["选择基准","选择成功的研究运行"],["选择目标","更换研究对象或区域"],["参数检查","核对模型参数及数据条件"],["确认方案","确认迁移范围及参数差异"],["重新计算","调用原研究工作流"],["结果对照","比较基准与迁移成果"]],
        help:"流程：选择一次成功的研究运行作为基准，更换研究对象或区域，核对模型参数与数据条件，确认迁移范围，调用原工作流重新计算，最后对照基准与迁移成果。\n口径记录：迁移保持原模型参数；若更换格网尺度，属于尺度敏感性分析，并非完全相同参数的迁移；KDE 实际带宽变化会在参数对照中明确记录。\n局限：单类租金迁移与用户导入数据仅用于探索性分析。"}
};
function flowIntroHTML(kind){
    const spec=FLOW_SPECS[kind];
    if(!spec)return "";
    return `<section class="flow-intro" aria-label="工作流程说明">
      <div class="flow-head"><span class="flow-purpose">${esc(spec.purpose)}</span>${qmText(spec.help,spec.title+"方法说明")}</div>
      <details class="flow-details" name="flow-intro"><summary><span>查看流程 · ${spec.steps.length}个步骤</span><span class="flow-caret" aria-hidden="true">▾</span></summary>
        <ol class="flow-list">${spec.steps.map((s,i)=>`<li><span class="flow-no">${String(i+1).padStart(2,"0")}</span><div><strong>${esc(s[0])}</strong><small>${esc(s[1])}</small></div></li>`).join("")}</ol>
      </details></section>`;
}
function bindFlowIntro(root){
    root.querySelectorAll(".qm").forEach(btn=>bindQm(btn.parentElement||document.body));
    root.querySelectorAll("details.flow-details").forEach(d=>d.addEventListener("toggle",()=>{
        if(d.open)root.querySelectorAll("details.flow-details[open]").forEach(o=>{if(o!==d)o.open=false})
    }));
}
/* 下一步研究：仅成功且质量核查通过后显示，确定性规则，不自动执行、不丢成果。 */
function nextStepHTML(kind,ctx){
    const c=ctx||{},run=c.run_id||"";
    const goWorkflow=(target,label)=>`<button type="button" class="primary" data-next="workflow" data-target="${target}" data-run="${esc(run)}">${label}</button>`;
    const goComposite=()=>`<button type="button" class="primary" data-next="composite" data-run="${esc(run)}">进入综合分析</button>`;
    const skip=`<button type="button" class="mini-action" data-next="skip">暂不继续</button>`;
    let prompt="",actions="";
    if(kind==="land-change-v1"){
        prompt="是否进一步研究土地市场与经济发展背景？";
        actions=goWorkflow("group-v7-market","继续土地市场分析")+
                goWorkflow("rent-hotspots-v1","直接进行租金热点分析")+skip;
    }else if(kind==="group-v7-market"){
        prompt="是否进一步识别城市功能价值的空间集聚？";
        actions=goWorkflow("rent-hotspots-v1","继续租金热点分析")+skip;
    }else if(kind==="rent-hotspots-v1"){
        const single=Array.isArray(c.datasets)&&c.datasets.length===1;
        if(single){
            prompt="当前仅完成单类租金分析；建议补齐其他租金类型后再进入综合分析。";
            actions=goWorkflow("rent-hotspots-v1","补齐其他租金类型")+skip;
        }else if(Array.isArray(c.datasets)&&c.datasets.length>=3){
            prompt="是否进一步分析不同城市功能热点的空间关系？";
            actions=goComposite()+skip;
        }else{
            prompt="是否继续完善租金研究，或进入综合分析？";
            actions=goWorkflow("rent-hotspots-v1","继续租金热点分析")+goComposite()+skip;
        }
    }
    if(!prompt)return "";
    return `<section class="next-step"><div class="next-step-title">下一步研究</div><p>${esc(prompt)}</p><div class="row">${actions}</div></section>`;
}
function bindNextStep(root,ctx){
    if(!root)return;
    root.querySelectorAll("[data-next]").forEach(btn=>btn.onclick=()=>{
        const act=btn.dataset.next;
        if(act==="skip"){btn.closest(".next-step")?.remove();return}
        const {run,target,from}=btn.dataset;
        if(run){try{sessionStorage.setItem("research.prior",JSON.stringify({from:from||"",target:act==="composite"?"composite":target,run_id:run,at:Date.now()}))}catch(_){}}
        if(act==="composite"){
            if(typeof setMode==="function")setMode("composite");
            if(typeof toast==="function")toast("综合空间关系分析由独立模块负责；已进入成果页，未自动执行新任务",true);
            return;
        }
        if(typeof workflowKind!=="undefined"&&target)workflowKind=target;
        if(typeof setMode==="function")setMode("workflow");
        if(typeof toast==="function")toast("已保留本次成果并切换到目标研究，请确认方案后再执行",true);
    });
    bindQm(root);
}
/* 统一研究计划预览：四个工作流与迁移复用共用；预期成果与质量检查为确定性方法描述，不预填任何计算结果。 */
const PLAN_EXPECT={
    "land-change-v1":{objective:"识别所选年份区间内城市建设空间的增减与重心迁移，输出变化检测与转移矩阵。",
        outputs:["变化专题地图（新增/减少/持续）","建设用地重心及轨迹地图","地类转移矩阵 CSV","年度统计 CSV"],
        checks:["矩阵面积守恒","行列边际与栅格计数一致","净增减恒等式","未识别地类检查"]},
    "group-v7-market":{objective:"分析全市年度土地市场金额的阶段特征，并整理同期经济背景指标。",
        outputs:["年度趋势图与三年移动平均","阶段年均金额对比","market_series.csv / market_stages.csv","economy.json / summary.json"],
        checks:["年度序列连续性（缺年即失败）","最大同比与汇总一致性","阶段年数守恒","经济区间与市场序列一致"]},
    "rent-hotspots-v1":{objective:"识别所选租金对象的空间集聚特征（热点、冷点、Moran 与核密度）。",
        outputs:["格网中位租金图","Gi* 热点冷点图","KDE 图","统计图与成果包 archive.zip"],
        checks:["样本守恒","格网 ID 唯一","p/q 值有效","格状态与样本数一致"]},
    "group-v7-rent":{objective:"以统一正式口径复现三类租金的格级 Gi*、Moran 与加权 KDE，并与参考成果逐格核对。",
        outputs:["三类格网/热点/KDE 图（深色+白底）","unified_grid.csv / grid500_gi.csv / kde_relative.csv","validation.json 核查"],
        checks:["与参考 Gi*/Moran/KDE 逐格一致","样本平衡","格网 ID 与中位数一致"]},
    "group-v7-full":{objective:"依次完成历史空间变化、土地市场阶段与租金热点分析，并整理综合分析交接输入。",
        outputs:["历史变化地图与统计","市场趋势与阶段统计","三类租金图层与统计","综合分析交接清单 JSON"],
        checks:["各子任务自身质量核查","交接文件字段完整"]}
};
function planParamRows(kind,plan){
    const p=plan.parameters||{};
    if(kind==="group-v7-market")return [["统计范围",p.scope||"—"],["金额单位",p.unit||"—"],["阶段识别方法",p.stage_method||"—"],["经济指标",(p.economy_indicators||[]).join("、")]];
    if(kind==="land-change-v1")return [["起始年份",String(plan.start_year??p.start_year??"—")],["结束年份",String(plan.end_year??p.end_year??"—")],["研究区域",(catalog?.regions||[]).find(r=>r.id===(plan.region_id??p.region_id))?.label||plan.region_id||"—"],["变化检测方法","栅格逐期对比（仅实际观测年份）"]];
    if(kind&&kind.startsWith("group-v7"))return [["格网",p.scale_m+" 米"],["聚合",p.aggregation+" · 最少 "+p.min_n+" 条"],["空间邻域","KNN k="+p.knn_k+(p.gi_self_included?"（含自身）":"（不含自身）")],["显著性",p.gi_test+" + "+p.fdr+" 校正（α="+p.alpha+"）"],["Moran",p.moran_permutations+" 次置换"],["KDE","带宽 "+Object.entries(p.kde_bandwidth_m||{}).map(([k,v])=>({commercial:k,office:k,residential:k}[k])+" "+v+"米").join("、")+" · "+p.kde_weights]];
    if(kind==="rent-hotspots-v1"){
        if(p.model==="standard")return [["分析模型","标准研究模板（统一正式口径）"],["研究区域",(catalog?.regions||[]).find(r=>r.id===p.region)?.label||p.region||"全市统一口径"],["格网","500 米（固定）"],["空间权重","KNN k=15（含自身）"],["显著性与校正","双侧正态 + BH 校正（α=0.05）"],["KDE 带宽","商铺/办公 1020 米、住宅 800 米（按目标类型固定）"],["分析用途","正式（仅内置三类）"]];
        const map={model:"分析模型",region:"研究区域",scale_m:"格网（米）",min_n:"格内最少样本",weights:"空间权重",radius_m:"固定距离（米）",neighbors:"最近邻 k",permutations:"置换次数",alpha:"显著性水平",seed:"随机种子",bandwidth_m:"KDE 带宽（米）",purpose:"分析用途"};
        return Object.entries(p).filter(([k])=>map[k]).map(([k,v])=>[map[k],k==="weights"?v+(v==="knn"?"（k="+p.neighbors+"）":"（r="+p.radius_m+"米）"):String(v)]);}
    return Object.entries(p).filter(([k])=>!["question"].includes(k)).map(([k,v])=>[k,String(v)]);
}
function planSampleRows(kind,plan){
    if(kind==="rent-hotspots-v1")
        return (plan.sources||[]).map(s=>[s.metadata?.label||s.metadata?.dataset||"数据集",(s.metadata?.period||"")+(s.metadata?.crs?" · "+s.metadata.crs:"")+(s.quality?.valid_count!=null?" · 有效 "+s.quality.valid_count+" 条":"")]);
    if(kind==="land-change-v1")return [["土地利用栅格（dataset "+esc(catalog?.dataset_id||"—")+"）","实际观测期 "+(catalog?.years||[]).filter(y=>y>=(plan.start_year??0)&&y<=(plan.end_year??9999)).join("、")+"，逐期整格估计"]];
    if(kind==="group-v7-market")return [["年度土地市场与经济统计","data/economy/land_grant_annual.csv · city_annual.csv（年度连续，缺年即失败）"]];
    if(kind&&kind.startsWith("group-v7"))return [["统一位置点位（商铺/办公/住宅）","统一标准化点位 · WGS84 → UTM50N · 500 米格网"]];
    return [];
}
function planValueText(v){
    if(v&&typeof v==="object"&&!Array.isArray(v)&&"before" in v&&"after" in v)return `${planValueText(v.before)} → ${planValueText(v.after)}${v.unit?" "+v.unit:""}`;
    if(Array.isArray(v))return v.join("、");
    if(v&&typeof v==="object")return JSON.stringify(v);
    return String(v??"—");
}
function planOriginText(plan){
    const o=plan?.origin;
    if(o==="deepseek_tool_plan")return "AI 辅助规划（DeepSeek 提取参数，确定性流程验证）";
    if(o==="deepseek_rent_plan")return "AI 辅助规划（DeepSeek 建议租金/迁移参数，make_plan 校验）";
    if(o==="deepseek_group_plan")return "AI 辅助规划（DeepSeek 确认模板适用性，固定口径校验）";
    if(o==="deepseek_transfer_plan")return "AI 辅助迁移建议（DeepSeek 建议目标，迁移计划校验）";
    if(o==="fallback_form")return "AI 请求失败或建议未通过校验 · 已回退至本地表单参数（未使用 AI 规划）";
    if(o==="transfer")return "迁移复用（由成功基准生成，参数差异须人工确认）";
    return "本地确定性规划";
}
function planMigrationHTML(plan){
    const m=plan?.migration;if(!m)return "";
    const labels={dataset:"租金对象",region:"研究区域",region_id:"研究区域",scale_m:"格网尺度（米）",kde_bandwidth_m:"KDE 带宽（米）"};
    const regionName=id=>typeof rentRegionLabel==="function"?rentRegionLabel(id):(catalog?.regions||[]).find(r=>r.id===id)?.label||id||"—";
    const row=(a,b)=>`<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`;
    const val=(k,v)=>["region","region_id"].includes(k)?regionName(v):planValueText(v);
    const diffs=Object.entries(m.differences||{}).map(([k,v])=>row(labels[k]||k,
        v&&typeof v==="object"&&"before" in v&&"after" in v?`${val(k,v.before)} → ${val(k,v.after)}${v.unit?" "+v.unit:""}`:val(k,v))).join("");
    const resolvedRows=Object.entries(m.resolved_parameters||{});
    const resolved=resolvedRows.map(([k,v])=>row(k,val(k,v))).join("");
    const src=(plan.sources||[])[0]?.metadata||{};
    const dataRows=[["数据来源",src.source||src.label||"—"],["观测时期",src.period||src.year||"—"],
        ["研究区域",regionName(m.resolved_parameters?.region??plan.parameters?.region)],["数据版本",src.version?String(src.version).slice(0,12):"未记录"]];
    const comp=Object.entries(m.compatibility||{}).map(([k,v])=>{
        if(v&&typeof v==="object"&&typeof v.ok==="boolean")return row(k,(v.ok?"✓ 通过":"✗ 未通过")+(v.detail?" · "+v.detail:""));
        if(v&&typeof v==="object"&&v.available===false)return row(k,"不可用 · "+(v.reason||""));
        return row(k,planValueText(v));
    }).join("");
    const limits=Object.entries(m.limits||{}).map(([k,v])=>note(`${k}：不可用 · ${v.reason||""}`)).join("");
    const base=m.baseline||{};
    return `<section class="plan-migration">
      ${diffs?`<h4>迁移参数差异</h4><table class="transfer-table"><tbody>${diffs}</tbody></table>`:""}
      ${dataRows.length?`<h4>数据版本与区域</h4><table class="transfer-table"><tbody>${dataRows.map(([a,b])=>row(a,b)).join("")}</tbody></table>`:""}
      ${resolved?`<details><summary>实际生效参数（服务端返回）</summary><table class="transfer-table"><tbody>${resolved}</tbody></table></details>`:""}
      ${comp?`<details open><summary>兼容与基准检查</summary><table class="transfer-table"><tbody>${comp}</tbody></table></details>`:""}
      ${limits}
      ${base.run_id?`<p class="muted">基准运行 ${esc(String(base.run_id).slice(0,12))} · 迁移维度 ${esc(m.kind||"—")}${m.mode?" · 模式 "+esc(m.mode):""}</p>`:""}
      ${(m.notes||[]).map(note).join("")}
      <p class="muted">最终执行参数以服务端校验通过的研究计划为准；不同年份或对象仅作描述性对照，不作增长率或因果解释。</p>
    </section>`;
}
function planPreviewHTML(plan,kind,opts={}){
    const spec=FLOW_SPECS[kind]||{},expect=PLAN_EXPECT[kind]||{};
    const stepLabel=s=>(typeof V7_STAGE!=="undefined"&&V7_STAGE[s])||(typeof labels!=="undefined"&&labels[s])||s;
    const samples=planSampleRows(kind,plan),params=planParamRows(kind,plan);
    const warnings=(plan.warnings||[]).map(w=>String(w).replace(/sk-[A-Za-z0-9_-]{8,}/g,"sk-[已隐藏]"));
    const section=(t,body,collapsed)=>collapsed?`<details><summary>${esc(t)}</summary>${body}</details>`:`<h4>${esc(t)}</h4>${body}`;
    const expected=Array.isArray(plan.expected_artifacts)&&plan.expected_artifacts.length?plan.expected_artifacts:(expect.outputs||[]);
    return `<div class="plan-preview">
      ${section("研究目标",`<p>${esc(expect.objective||spec.purpose||"—")}</p>`)}
      ${samples.length?section("输入数据与样本",`<table class="transfer-table"><tbody>${samples.map(r=>`<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join("")}</tbody></table>`):""}
      ${params.length?section("模型与计算参数",`<table class="transfer-table"><tbody>${params.map(r=>`<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join("")}</tbody></table>`,kind!=="group-v7-market"):""}
      ${planMigrationHTML(plan)}
      ${section("执行步骤",`<ol class="flow-list">${(plan.steps||[]).map((s,i)=>`<li><span class="flow-no">${String(i+1).padStart(2,"0")}</span><div><strong>${esc(stepLabel(s)||s)}</strong></div></li>`).join("")}</ol>`)}
      ${expected.length?section("预期成果",`<ul class="plan-checks">${expected.map(o=>`<li>${esc(o)}</li>`).join("")}</ul>`):""}
      ${expect.checks?section("质量检查项目",`<ul class="plan-checks">${expect.checks.map(c=>`<li>${esc(c)}</li>`).join("")}</ul>`):""}
      ${warnings.length?section("数据局限与研究边界",warnings.map(w=>note(w)).join("")):""}
      ${section("规划来源",`<p>${esc(opts.origin||planOriginText(plan))}${opts.detail?" · "+esc(opts.detail):""}</p>`)}
      ${opts.actions===false?"":`<div class="row plan-actions"><button type="button" class="mini-action" id="plan-back">返回修改</button><button type="button" class="primary" id="plan-confirm">确认方案并执行</button></div>`}
    </div>`;
}
const H01_EVENTS=()=>((qualityIssues.find(i=>i.id==="H01")||{}).events||[]);
function title(t){const el=$("panel-title");const head=el.closest(".panel-heading");if(head)head.hidden=!t;el.classList.remove("ai-readiness","ready");el.textContent=t||""}
function mapTitle(k,t,b){$("map-kicker").textContent=k;$("map-title").textContent=t;$("map-badge").textContent=b}
async function geo(url){
    if(!geoCache.has(url)){
        const request=fetch(url).then(res=>{if(!res.ok)throw Error("地图文件读取失败："+url);return res.json()});
        geoCache.set(url,request);
        request.catch(()=>{if(geoCache.get(url)===request)geoCache.delete(url)});
    }
    return geoCache.get(url);
}
function bbox(fc){const b=[Infinity,Infinity,-Infinity,-Infinity];function walk(c){if(typeof c[0]==="number"){b[0]=Math.min(b[0],c[0]);b[1]=Math.min(b[1],c[1]);b[2]=Math.max(b[2],c[0]);b[3]=Math.max(b[3],c[1])}else for(const x of c)walk(x)}for(const f of fc.features)if(f.geometry)walk(f.geometry.coordinates);return b}
let composite3DHandler=null;
let researchSummary=null,historyView="overview",matrixStart=1980,matrixEnd=2023,groupMode="commercial",groupLegend=[],groupGeneration=0,matrixGeneration=0;
let rentPublications=null,rentPublicationRequest=null,rentSource={},rentKdeLayer=null,rentLayerPick={};
let display=null,frameCache=new Map(),currentImagery=null,baseImagery=null,svgView=null,cesiumReady=false;
let committedKey=null,committedCentroid=null,playGeneration=0;
let cameraInitialized=false,playing=false,tickerEventSig=null,tickerOpen=true,studyBounds=null,marketYear=null;
let qualityIssues=[];/* 数据质量疑点配置，来自 research/data_quality_issues.json */
const workflowPanelScroll=new WeakMap();
const workflowManualPauseMs=1250;
function panelScrollState(scroller){
    if(workflowPanelScroll.has(scroller))return workflowPanelScroll.get(scroller);
    const state={manualAt:-Infinity,scrollTop:scroller.scrollTop,animation:0};
    workflowPanelScroll.set(scroller,state);
    const markManual=()=>{
        state.manualAt=performance.now();
        if(state.animation)cancelAnimationFrame(state.animation);
        state.animation=0;
    };
    scroller.addEventListener("wheel",markManual,{passive:true});
    scroller.addEventListener("touchmove",markManual,{passive:true});
    scroller.addEventListener("pointerdown",event=>{
        if(event.clientX>=scroller.getBoundingClientRect().right-18)markManual();
    },{passive:true});
    scroller.addEventListener("keydown",event=>{
        if(["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"," "].includes(event.key))markManual();
    });
    scroller.addEventListener("scroll",()=>{
        if(Math.abs(scroller.scrollTop-state.scrollTop)>1)markManual();
        state.scrollTop=scroller.scrollTop;
    },{passive:true});
    return state;
}
function beginWorkflowPanelUpdate(){
    const scroller=document.querySelector(".panel-scroll");
    const state=panelScrollState(scroller);
    state.scrollTop=scroller.scrollTop;
    return performance.now();
}
function scrollLatestWorkflowContent(target,update){
    const scroller=target?.closest(".panel-scroll");
    if(!scroller)return;
    const state=panelScrollState(scroller);
    if(update===undefined?performance.now()-state.manualAt<workflowManualPauseMs:
        state.manualAt>=update)return;
    const panel=scroller.getBoundingClientRect(),item=target.getBoundingClientRect();
    const tabs=scroller.querySelector(".ai-subnav");
    const inset=(tabs?tabs.offsetHeight+parseFloat(getComputedStyle(scroller).paddingTop):0)+8;
    const contentEnd=$("panel-content").getBoundingClientRect().bottom;
    const top=scroller.scrollTop+item.top-panel.top-scroller.clientTop-inset;
    // Short plans need trailing space to reach the top of the scrollport.
    const tail=Math.max(0,Math.ceil(scroller.clientHeight-inset-(contentEnd-item.top)));
    scroller.style.setProperty("--workflow-scroll-tail",tail+"px");
    const destination=Math.max(0,Math.min(top,scroller.scrollHeight-scroller.clientHeight));
    if(state.animation)cancelAnimationFrame(state.animation);
    state.animation=0;
    const from=scroller.scrollTop, distance=destination-from;
    if(Math.abs(distance)<1||matchMedia("(prefers-reduced-motion: reduce)").matches){
        scroller.scrollTop=destination;
        state.scrollTop=scroller.scrollTop;
        return;
    }
    const start=performance.now();
    const duration=Math.min(450,Math.max(220,Math.abs(distance)*.35));
    const animate=now=>{
        const progress=Math.min(1,(now-start)/duration);
        scroller.scrollTop=from+distance*(1-(1-progress)**3);
        state.scrollTop=scroller.scrollTop;
        state.animation=progress<1?requestAnimationFrame(animate):0;
    };
    state.animation=requestAnimationFrame(animate);
}
/* 播放速度：查表避免浮点除法；pendingWrap 标记末年回绕首 tick；timer===null 表示 advance 正在 await */
let playSpeed=1,pendingWrap=false;
const PLAY_INTERVALS={0.5:4600,1:2300,2:1150,4:575};
const WRAP_INTERVALS={0.5:240,1:120,2:60,4:30};
function speedDelay(){return pendingWrap?WRAP_INTERVALS[playSpeed]:PLAY_INTERVALS[playSpeed]}
function scheduleAdvance(generation){clearTimeout(timer);timer=setTimeout(()=>{advancePlayback(generation)},speedDelay())}
async function advancePlayback(generation){
    if(!playing||generation!==playGeneration)return;
    timer=null;pendingWrap=false;
    await setYear((idx+1)%catalog.years.length);
    if(!playing||generation!==playGeneration)return;
    scheduleAdvance(generation)
}
function setPlayButton(on){const b=$("btn-ht-auto");b.textContent=on?"Ⅱ":"▶";b.setAttribute("aria-label",on?"暂停播放":"自动播放")}
function startPlay(autoTrajectory=false){
    if(playing)return;
    if(trajActive()&&typeof TrajectoryController!=="undefined"){
        const st=TrajectoryController.state();
        if(st.active&&!st.playing&&st.fromIdx<catalog.years.length-1&&["prepare","move","hold"].includes(st.phase)){playing=true;autoTrajectoryPlay=!!autoTrajectory;TrajectoryController.resume();return}
        playing=true;autoTrajectoryPlay=!!autoTrajectory;TrajectoryController.play(autoTrajectory);return
    }
    autoTrajectoryPlay=!!autoTrajectory;playing=true;setPlayButton(true);const generation=++playGeneration;updateTicker(catalog.years[idx]);pendingWrap=idx===catalog.years.length-1;scheduleAdvance(generation)
}
/* 重心迁移动画状态：仅随底部时间轴播放，在地图图层上逐年移动 */
let trajPrevLonLat=null,trajAnimRaf=0,trajPulseTimer=0,autoTrajectoryPlay=false;
const TRAJ_MARKER_ID="trajectory-moving-centroid",TRAJ_RING_ID="trajectory-pulse-ring";
function stopTrajectoryAnim(){cancelAnimationFrame(trajAnimRaf);trajAnimRaf=0;if(trajPulseTimer){clearInterval(trajPulseTimer);trajPulseTimer=0}}
function trajRecords(){return researchSummary?.centroids?.records||[]}
function trajRecordForYear(y){const rows=trajRecords();let best=null;for(const r of rows){if(Number(r.year)<=Number(y))best=r;else break}return best||rows[0]||null}
function trajCurrentRecord(){return trajRecordForYear(catalog.years[idx])}
function trajActive(){return mode==="history"&&historyView==="trajectory"&&!!trajRecords().length}
function trajFan(index,total){
    // 12期重心点地理上极近，按扇形均匀分布引线，避免年份文字互相重叠
    const a=-Math.PI*0.86+(total>1?index/(total-1):0)*Math.PI*1.72;
    return {angle:a,dx:Math.cos(a),dy:Math.sin(a)}
}
const themeColor=name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const mutedBoundary=themeColor("--map-boundary");
const districtBoundary=themeColor("--map-district");
let groupLegendTitle="",groupCatalogRequest=null,currentFrame=null;
function legend(kind){
    if(kind==="trajectory"){
        const tc=window.TrajectoryController?.COLOR||{};
        const colors={boundary:["市域边界",mutedBoundary],district:["区界",districtBoundary],played:["已走轨迹",tc.played||"#E9C68D"],reference:["参考轨迹",tc.reference||"#547184"],mover:["当前重心",tc.mover||"#6BE3E8"]};
        $("legend").classList.remove("rent-cluster-legend");
        $("legend").innerHTML=Object.values(colors).map(([label,col])=>`<div><span class="swatch" style="background:${esc(col)}"></span>${esc(label)}</div>`).join("");
        $("legend").style.display=showLegend?"grid":"none";
        $("legend-toggle").setAttribute("aria-pressed",String(showLegend));
        return
    }
    const colors=kind==="group"?Object.fromEntries(groupLegend.map((v,i)=>[i,[v.label,v.color]])):kind==="change"?display.change_palette:{...display.land_palette,...(historyView==="trajectory"&&mode==="history"?{trajectory:["建设用地重心","#f0d4a0"]}:{})};
    const label=rentClusterView?.raw?"原始租金（元/㎡·月）":groupLegendTitle;
    const title=kind==="group"&&label?`<strong class="legend-title">${esc(label).replace(/（[^（）]*）$/,`<i class="legend-unit">$&</i>`)}</strong>`:"";
    const sizes=kind==="group"&&rentClusterView&&!rentClusterView.raw?`<div class="rent-size-legend"><b class="size-label"><span>样本</span><span>数量</span></b>${[5,25,100].map(n=>`<span><i style="--size:${rentDiameter(n)}px"></i>${n}</span>`).join("")}<button type="button" id="rent-labels-toggle" class="rent-labels-toggle" aria-pressed="${rentShowLabels}" title="显示/隐藏圆球上的样本数">数字 <i class="lamp" aria-hidden="true"></i></button></div>`:"";
    $("legend").classList.toggle("rent-cluster-legend",!!sizes);
    $("legend").innerHTML=title+Object.values(colors).map(([label,col])=>`<div><span class="swatch" style="background:${esc(col)}"></span>${esc(label)}</div>`).join("")+sizes;
    $("legend").style.display=showLegend&&Object.keys(colors).length?"grid":"none";
    const labelToggle=$("rent-labels-toggle");
    if(labelToggle)labelToggle.onclick=()=>{toggleRentLabels();labelToggle.setAttribute("aria-pressed",String(rentShowLabels))};
    $("legend-toggle").setAttribute("aria-pressed",String(showLegend));
}
function addSvg(parent,name,attrs){
    const el=document.createElementNS("http://www.w3.org/2000/svg",name);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));if(parent)parent.appendChild(el);return el
}
function project(p){
    const [w,s,e,n]=display.rectangle;
    return [(p[0]-w)/(e-w)*display.width,(n-p[1])/(n-s)*display.height]
}
function imageBlob(url){
    if(!frameCache.has(url)){
        const task=(async()=>{const res=await fetch(url);if(!res.ok)throw Error("图像读取失败："+url);return decodeBlob(await res.blob())})();
        frameCache.set(url,task);
        task.catch(()=>{if(frameCache.get(url)===task)frameCache.delete(url)});
    }return frameCache.get(url)
}
async function decodeBlob(blob){
    const objectURL=URL.createObjectURL(blob),image=new Image();image.src=objectURL;
    try{await image.decode();return {image,url:objectURL}}catch(e){URL.revokeObjectURL(objectURL);throw e}
}
function traceRing(ctx,ring){
    ring.forEach((p,i)=>{const [x,y]=project(p);if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});ctx.closePath()
}
async function frameFor(url,kind,fc){
    if(kind==="group")return imageBlob(display.base);
    const match=/\/land_(\d{4})\.geojson$/.exec(url);
    if(kind==="landuse"&&match&&display.frame_urls[match[1]])return imageBlob(display.frame_urls[match[1]]);
    const key="composite:"+url;
    if(!frameCache.has(key)){
        const task=(async()=>{
            const base=await imageBlob(display.base),canvas=document.createElement("canvas");canvas.width=display.width;canvas.height=display.height;
            const ctx=canvas.getContext("2d");ctx.drawImage(base.image,0,0);
            for(const f of fc.features){
                const g=f.geometry;if(!g||!["Polygon","MultiPolygon"].includes(g.type))continue;
                const polys=g.type==="Polygon"?[g.coordinates]:g.coordinates;
                const col=(kind==="change"?display.change_palette:display.land_palette)[f.properties?.code]?.[1]||f.properties?.color||"#84999b";
                ctx.fillStyle=col;ctx.globalAlpha=kind==="change"&&Number(f.properties?.code)===1?.72:.88;
                for(const p of polys){ctx.beginPath();for(const ring of p)traceRing(ctx,ring);ctx.fill("evenodd")}
            }
            ctx.globalAlpha=1;if(display.roads_overlay){const roads=await imageBlob(display.roads_overlay);ctx.drawImage(roads.image,0,0)}
            const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));if(!blob)throw Error("地图合成失败");
            return decodeBlob(blob)
        })();frameCache.set(key,task);task.catch(()=>{if(frameCache.get(key)===task)frameCache.delete(key)});
    }return frameCache.get(key)
}
const commercialPoints=new WeakMap(),commercialPointLayers=new WeakSet();
const commercialColumnHeightFactor=6;
let commercialHighlight=null,commercialColumnLayer=null;
function highlightCommercialPoint(point){
    if(commercialHighlight===point)return;
    for(const [record,active] of [[commercialHighlight,false],[point,true]]){
        if(!record)continue;
        const {target,color}=record;
        if(record.highlight)record.highlight(active);
        else if(target instanceof Element)target.classList.toggle("highlighted",active);
        else if(target.cylinder?.show.getValue()){
            target.cylinder.material=active?Cesium.Color.lerp(color,Cesium.Color.WHITE,.42,new Cesium.Color()):color;
        }else target.point.outlineWidth=active?1.5:0;
    }
    commercialHighlight=point;
    if(cesiumReady)viewer.scene.requestRender();
}
function closeCommercialPoint(){
    $("commercial-point-tooltip").hidden=true;
    $("commercial-point-popup").hidden=true;
    highlightCommercialPoint(null);
}
function leaveCommercialPoint(){
    $("commercial-point-tooltip").hidden=true;
    if($("commercial-point-popup").hidden)highlightCommercialPoint(null);
}
function positionCommercialPoint(element,x,y){
    const viewport=safeViewport(),map=$("map").getBoundingClientRect();
    const right=Math.min(innerWidth,map.left+viewport.right),bottom=Math.min(innerHeight,map.top+viewport.bottom);
    const left=Math.max(8,Math.min(x+12,right-element.offsetWidth));
    const top=Math.max(8,Math.min(y+12,bottom-element.offsetHeight));
    element.style.left=left+"px";
    element.style.top=top+"px";
}
function commercialPointAt(target){
    if(mode!=="rent"||committedCentroid!==lastMap?.centroidUrl)return;
    return commercialPoints.get(target);
}
function hoverCommercialPoint(point,x,y){
    const tooltip=$("commercial-point-tooltip");
    if(!$("commercial-point-popup").hidden)return;
    highlightCommercialPoint(point??null);
    tooltip.hidden=!point;
    if(tooltip.hidden)return;
    tooltip.textContent=point.label;
    positionCommercialPoint(tooltip,x,y);
}
function openCommercialPoint(point,x,y){
    closeCommercialPoint();
    if(!point)return;
    highlightCommercialPoint(point);
    const popup=$("commercial-point-popup");
    $("commercial-point-title").textContent=(groupLabels[point.kind]||"租金")+"点位";
    $("commercial-point-type").textContent=point.name||"类型 · "+(groupLabels[point.kind]||"租金");
    $("commercial-point-description").textContent=point.kind==="commercial"?"同坐标挂牌租金中位数":point.kind==="residential"?"住宅小区月租金报价":"挂牌租金";
    $("commercial-point-rent").textContent=point.rent;
    $("commercial-point-district").textContent=point.district;
    $("commercial-point-year").textContent=point.year+" 年";
    $("commercial-point-coordinates").textContent=point.coordinates.map(n=>n.toFixed(6)).join(", ");
    popup.hidden=false;
    positionCommercialPoint(popup,x,y);
    $("commercial-point-close").focus({preventScroll:true});
}
function rememberCommercialPoint(target,props,coordinates,color){
    commercialPoints.set(target,{
        target,color,
        kind:props.kind,name:props.name,value:Number(props.value),
        label:props.label||[props.district,Number(props.value).toFixed(2)+" 元/㎡·月"].filter(Boolean).join(" · "),
        rent:Number(props.value).toFixed(2)+" "+(props.unit||"元/㎡·月"),
        district:props.district||"—",
        year:props.year||"—",
        coordinates
    });
}
function bindCommercialCesium(){
    const handler=viewer.screenSpaceEventHandler,type=Cesium.ScreenSpaceEventType;
    const select=handler.getInputAction(type.LEFT_CLICK);
    function pick(position){
        if(!commercialPointLayers.has(activeLayers[0])||mode!=="rent")return;
        const entity=viewer.scene.pick(position,5,5)?.id;
        return commercialPointAt(entity);
    }
    function screen(position){
        const {left,top}=viewer.canvas.getBoundingClientRect();
        return [left+position.x,top+position.y];
    }
    handler.setInputAction(({endPosition})=>{
        if(rentClusterView){
            handleRentMarker(viewer.scene.pick(endPosition,3,3)?.id,...screen(endPosition));
            return;
        }
        hoverCommercialPoint(pick(endPosition),...screen(endPosition));
    },type.MOUSE_MOVE);
    handler.setInputAction(movement=>{
        if(rentClusterView){
            handleRentMarker(viewer.scene.pick(movement.position,5,5)?.id,...screen(movement.position),true);
            return;
        }
        const point=pick(movement.position);
        openCommercialPoint(point,...screen(movement.position));
        if(!point)select?.(movement);
    },type.LEFT_CLICK);
    viewer.canvas.addEventListener("pointerleave",()=>{setRentHover(null);leaveCommercialPoint()});
    viewer.camera.moveStart.addEventListener(closeCommercialPoint);
}

const hotspotFillOpacity={hot:.94,cold:.82,not_sig:.32,insufficient_n:.12};
// 「不足3点」灰格：在深色底图上单独压低填充透明度，退回背景，不抢主色。
// 只改灰格，其它颜色沿用各渲染路径原默认值（Cesium .88 / SVG .28）。
const rentInsufficientColors=new Set(["#C3CAD1","#8A9BAD","#858E9C"]);
function rentGridFillOpacity(col,opacity,fallback){
    if(opacity!==undefined)return opacity; // hotspot 专用透明度优先，不覆盖
    return rentInsufficientColors.has(String(col||"").toUpperCase())?.35:fallback;
}
function makeSvgVectors(fc,kind,groupResult=false){
    const group=addSvg(null,"g",{"data-kind":kind});
    for(const f of fc?.features||[]){
        const g=f.geometry;if(!g)continue;
        const props=f.properties||{},col=kind==="boundary"?mutedBoundary:/^#[0-9a-f]{6}$/i.test(props.color||"")?props.color:"#f1d7a5";
        const path=coords=>coords.map((p,i)=>`${i?"L":"M"}${project(p).map(v=>v.toFixed(1)).join(" ")}`).join(" ");
        const label=props.year&&mode==="history"&&historyView==="trajectory"?"":props.label||"";
        if(g.type==="LineString"||g.type==="MultiLineString")for(const line of g.type==="LineString"?[g.coordinates]:g.coordinates){
            addSvg(group,"path",{d:path(line),fill:"none",stroke:col,"stroke-width":kind==="boundary"?1.5:2.4,"vector-effect":"non-scaling-stroke","stroke-linejoin":"round","stroke-dasharray":kind==="boundary"?"":"5 3",opacity:kind==="boundary"?.83:1});
        }
        if(g.type==="Polygon"||g.type==="MultiPolygon")for(const poly of g.type==="Polygon"?[g.coordinates]:g.coordinates){
            const customFill=groupResult&&props.fill_opacity!==undefined&&props.fill_opacity!==null?Number(props.fill_opacity):NaN;
            const opacity=groupResult?(Number.isFinite(customFill)?customFill:hotspotFillOpacity[props.hotspot_class]):undefined;
            addSvg(group,"path",{d:poly.map(r=>path(r)+" Z").join(" "),fill:col,"fill-opacity":Number.isFinite(customFill)?customFill:rentGridFillOpacity(col,opacity,.28),"fill-rule":"evenodd",stroke:col,"stroke-opacity":Number.isFinite(customFill)?0:(opacity??.85),"stroke-width":Number.isFinite(customFill)?0:(opacity===undefined?1.3:1),"vector-effect":"non-scaling-stroke"});
        }
        if(g.type==="Point"||g.type==="MultiPoint")for(const pt of g.type==="Point"?[g.coordinates]:g.coordinates){
            const commercial=groupResult&&["commercial","office","residential"].includes(props.kind)&&Number.isFinite(props.value);
            const [x,y]=project(pt);
            const marker=addSvg(group,"circle",{cx:x,cy:y,r:commercial?4:props.year?6:7,fill:col,stroke:commercial?"none":"#304b54","stroke-width":2});
            if(commercial){
                marker.classList.add("commercial-map-point");
                rememberCommercialPoint(marker,props,pt);
            }
            if(label&&!commercial&&g.type==="Point"){const t=addSvg(group,"text",{x:x+12,y:y-13,fill:col,"font-size":23,"font-weight":700,"paint-order":"stroke","stroke":"#293f49","stroke-width":4});t.textContent=String(label)}
        }
    }return group;
}
async function fallbackDraw(frame,centers,token,groupResult){
    const boundary=await geo("maps/boundary.geojson");if(token!==mapToken)return false;
    if(!svgView){
        const svg=addSvg(null,"svg",{viewBox:`0 0 ${display.width} ${display.height}`,preserveAspectRatio:"xMidYMid meet",role:"img","aria-label":"真实空间数据二维备用地图"});
        const img=addSvg(svg,"image",{x:0,y:0,width:display.width,height:display.height,href:frame.url,opacity:1});
        const b=makeSvgVectors(boundary,"boundary");svg.appendChild(b);
        const center=makeSvgVectors(centers,"centers",groupResult);svg.appendChild(center);
        $("fallback").replaceChildren(svg);svgView={svg,img,b,center};fitFallback();
        svg.addEventListener("wheel",zoomFallback,{passive:false});
    }else if(svgView.img.getAttribute("href")!==frame.url){
        // Double buffer: load a second image while the old opaque image stays in the same SVG.
        const next=addSvg(null,"image",{x:0,y:0,width:display.width,height:display.height,opacity:0});
        const loaded=new Promise(resolve=>{
            let done=false;
            const finish=ok=>{if(!done){done=true;clearTimeout(timeout);resolve(ok)}};
            const timeout=setTimeout(()=>finish(false),5000);
            next.addEventListener("load",()=>finish(true),{once:true});
            next.addEventListener("error",()=>finish(false),{once:true});
        });
        svgView.svg.insertBefore(next,svgView.b);next.setAttribute("href",frame.url);
        const ok=await loaded;
        if(!ok||token!==mapToken){next.remove();return false}
        // No interval in which both image buffers are invisible.
        next.setAttribute("opacity","1");svgView.img.remove();svgView.img=next;
        const center=makeSvgVectors(centers,"centers",groupResult);svgView.center.replaceWith(center);svgView.center=center;
    }else{
        const center=makeSvgVectors(centers,"centers",groupResult);svgView.center.replaceWith(center);svgView.center=center;
    }
    svgView.b.style.display=showBoundary?"":"none";
    syncTrajectorySvg(svgView.svg);
    $("fallback").hidden=false;
    $("map-state").textContent="二维备用 · 本地无文字底图";
    return true
}
/* 重心迁移：二维备用通道的迁移轨迹（粗实线）+ 当前年份牵引线（细虚线，末端直标年份，切换即消失） */
function syncTrajectorySvg(svg){
    if(!svg)return;
    // 新版持久控制器接管同一 overlay：底图逐年切换时不清空其黄线/节点元素
    if(typeof TrajectoryController!=="undefined"&&TrajectoryController.active)return;
    let g=svg.querySelector("#traj-svg-overlay");
    if(!g)g=addSvg(svg,"g",{id:"traj-svg-overlay"});
    const prevTransform=g.querySelector(".traj-mover")?.style.transform||"";
    g.replaceChildren();
    if(!trajActive())return;
    const rows=trajRecords().slice().sort((a,b)=>a.year-b.year),current=trajCurrentRecord(),currentYear=Number(current?.year);
    if(!current||!Number.isFinite(Number(current.lon))||!Number.isFinite(Number(current.lat)))return;
    const pathColor="#f0d4a0",leaderColor="#73e9ee";
    // 已走过的重心迁移线：粗实线，颜色与细虚线牵引线明确区分
    const upto=rows.filter(r=>Number(r.year)<=currentYear).map(r=>project([Number(r.lon),Number(r.lat)]));
    if(upto.length>1)addSvg(g,"path",{d:upto.map((p,i)=>`${i?"L":"M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" "),fill:"none",stroke:pathColor,"stroke-width":5,opacity:.9});
    // 仅当前年份显示牵引线 + 年份，上一年份完全消失
    const [px,py]=project([Number(current.lon),Number(current.lat)]);
    const ci=Math.max(0,rows.findIndex(r=>Number(r.year)===currentYear));
    const {dx,dy}=trajFan(ci,rows.length),radius=20+(ci%2)*4.5;
    const ex=px+dx*radius,ey=py+dy*radius;
    addSvg(g,"path",{d:`M${px.toFixed(1)},${py.toFixed(1)} L${ex.toFixed(1)},${ey.toFixed(1)}`,fill:"none",stroke:leaderColor,"stroke-width":1.6,"stroke-dasharray":"4 3",opacity:.95});
    const text=addSvg(g,"text",{x:(ex+6).toFixed(1),y:(ey-6).toFixed(1),fill:leaderColor,"font-size":22,"font-weight":700,"paint-order":"stroke","stroke":"#162630","stroke-width":5,"font-family":'"Microsoft YaHei",sans-serif'});
    text.textContent=String(currentYear);
    const from=trajPrevLonLat?project([Number(trajPrevLonLat.lon),Number(trajPrevLonLat.lat)]):[px,py];
    const mover=addSvg(g,"g",{class:"traj-mover"});
    mover.style.transform=prevTransform||`translate(${from[0].toFixed(1)}px,${from[1].toFixed(1)}px)`;
    addSvg(mover,"circle",{class:"traj-pulse",cx:0,cy:0,r:16,fill:pathColor,"fill-opacity":.22,stroke:pathColor,"stroke-opacity":.65,"stroke-width":2});
    addSvg(mover,"circle",{cx:0,cy:0,r:10,fill:pathColor,stroke:"#ffffff","stroke-width":2.5});
    requestAnimationFrame(()=>{if(mover.isConnected)mover.style.transform=`translate(${px.toFixed(1)}px,${py.toFixed(1)}px)`});
}
// Both renderers share a safe viewport calculated from the actual floating UI.
function safeViewport(){
    const host=$("map").getBoundingClientRect(), W=host.width||innerWidth,H=host.height||innerHeight;
    const panel=$("panel"), timeline=$("timeline").getBoundingClientRect();
    const visible=!document.body.classList.contains("panel-collapsed");
    const p=panel.getBoundingClientRect(), mobile=W<=720;
    let left=mobile?50:92,right=visible&&!mobile?p.left-host.left-24:W-24;
    let top=mobile?128:140,bottom=visible&&mobile?p.top-host.top-12:timeline.top-host.top-25;
    // Ensure an operable region on unusually short or narrow screens.
    if(right-left<120){left=24;right=W-24}
    if(bottom-top<100){top=65;bottom=Math.max(top+100,Math.min(H-80,bottom))}
    return {W,H,left,right,top,bottom,cx:(left+right)/2,cy:(top+bottom)/2}
}
function fitFallback(){
    if(!svgView||!studyBounds)return;
    const v=safeViewport(),b=studyBounds, [x0,y0]=project([b[0],b[3]]),[x1,y1]=project([b[2],b[1]]);
    const scale=.94/MAP_FIT_SCALE*Math.min((v.right-v.left)/(x1-x0),(v.bottom-v.top)/(y1-y0));
    const left=(x0+x1)/2-v.cx/scale,top=(y0+y1)/2-v.cy/scale;
    svgView.fitWidth=v.W/scale;
    svgView.svg.setAttribute("viewBox",`${left} ${top} ${svgView.fitWidth} ${v.H/scale}`);
    sizeCommercialSvgPoints();
}
function sizeCommercialSvgPoints(){
    const {svg,fitWidth}=svgView,box=svg.viewBox.baseVal;
    const pixelsPerUnit=Math.min(svg.clientWidth/box.width,svg.clientHeight/box.height);
    if(!pixelsPerUnit)return;
    const radius=Math.min(4,Math.max(2.5,2.75*Math.sqrt(fitWidth/box.width)));
    svg.style.setProperty("--commercial-point-radius",`${radius/pixelsPerUnit}px`);
    scheduleRentClusters();
}
function zoomFallback(event){
    const {svg,fitWidth}=svgView;
    const transform=svg.getScreenCTM();
    if(!transform||!event.deltaY)return;
    event.preventDefault();
    const {x,y,width,height}=svg.viewBox.baseVal;
    const delta=event.deltaY*[1,16,100][event.deltaMode];
    const sensitivity=rentClusterView ? .00028 : .0008;
    const factor=Math.exp(Math.max(-120,Math.min(120,delta))*sensitivity);
    const nextWidth=Math.max(fitWidth/32,Math.min(fitWidth*3,width*factor));
    const ratio=nextWidth/width;
    const anchor=new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
    svg.setAttribute("viewBox",`${anchor.x+(x-anchor.x)*ratio} ${anchor.y+(y-anchor.y)*ratio} ${nextWidth} ${height*ratio}`);
    sizeCommercialSvgPoints();
}
// 垂直总览视角（含面板/时间轴偏移补偿），供瞬时复位与平滑飞回共用。
function topView(){
    if(!viewer||!studyBounds)return null;
    const v=safeViewport(), b=studyBounds;
    const lon=(b[0]+b[2])/2,lat=(b[1]+b[3])/2;
    const perLat=111132,perLon=111320*Math.cos(Cesium.Math.toRadians(lat));
    const fovy=viewer.camera.frustum.fovy||Math.PI/3,tanY=Math.tan(fovy/2),tanX=tanY*v.W/v.H;
    const width=(b[2]-b[0])*perLon,height=(b[3]-b[1])*perLat;
    // 全局统一默认视角缩放（见顶部 MAP_FIT_SCALE）。
    const altitude=MAP_FIT_SCALE*1.08*Math.max(width/(2*tanX*(v.right-v.left)/v.W),height/(2*tanY*(v.bottom-v.top)/v.H));
    const mpp=2*altitude*tanY/v.H;
    const cameraLon=lon-(v.cx-v.W/2)*mpp/perLon,cameraLat=lat+(v.cy-v.H/2)*mpp/perLat;
    return {destination:Cesium.Cartesian3.fromDegrees(cameraLon,cameraLat,altitude),orientation:{heading:0,pitch:-Math.PI/2,roll:0}};
}
function fitCamera(fc,force=false){
    if(!viewer||!studyBounds||cameraInitialized&&!force)return;
    const view=topView();
    if(!view)return;
    viewer.camera.cancelFlight();
    viewer.camera.setView(view);
    cameraInitialized=true;tilted=false;viewer.scene.requestRender();scheduleRentClusters(true);
}
function flyToTopView(duration=1.1){
    if(!viewer)return;
    const view=topView();
    if(!view)return;
    viewer.camera.flyTo({...view,duration,complete:()=>{viewer.scene.requestRender();scheduleRentClusters(true)}});
    cameraInitialized=true;tilted=false;
}
function flyToBounds(bounds,pad=2.2,duration=.9){
    if(!viewer||!bounds)return;
    const v=safeViewport(),[w,s,e,n]=bounds;
    if(!(e>w)||!(n>s))return;
    const lat=(s+n)/2,lon=(w+e)/2;
    const perLat=111132,perLon=111320*Math.cos(Cesium.Math.toRadians(lat));
    const width=Math.max((e-w)*perLon,1200)*pad,height=Math.max((n-s)*perLat,900)*pad;
    const fovy=viewer.camera.frustum.fovy||Math.PI/3,tanY=Math.tan(fovy/2),tanX=tanY*v.W/v.H;
    const altitude=1.08*Math.max(width/(2*tanX*(v.right-v.left)/v.W),height/(2*tanY*(v.bottom-v.top)/v.H));
    const mpp=2*altitude*tanY/v.H;
    const camLon=lon-(v.cx-v.W/2)*mpp/perLon,camLat=lat+(v.cy-v.H/2)*mpp/perLat;
    viewer.camera.flyTo({destination:Cesium.Cartesian3.fromDegrees(camLon,camLat,altitude),orientation:{heading:0,pitch:-Math.PI/2,roll:0},duration});
    cameraInitialized=true;tilted=false;
}
function refit(){
    fitFallback();
    if(cesiumReady&&viewer){
        if(commercialColumnLayer)flyToColumnsView(0);
        else fitCamera(null,true);
    }
}
// 依据三维柱实际点位计算倾斜观察视角（含右侧面板 / 时间轴偏移补偿）。
function columnsView(){
    if(!viewer||!studyBounds)return null;
    const v=safeViewport(),sb=studyBounds;
    let b=sb,maxHeight=0;
    // 以点位真实分布收窄范围，让柱群铺满可视区；异常点按研究区外剔除。
    if(activeLayers[0]){
        let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,n=0;
        for(const entity of activeLayers[0].entities.values){
            const p=commercialPoints.get(entity);
            if(!p)continue;
            const [lon,lat]=p.coordinates||[];
            if(!Number.isFinite(lon)||!Number.isFinite(lat))continue;
            if(lon<sb[0]||lon>sb[2]||lat<sb[1]||lat>sb[3])continue;
            x0=Math.min(x0,lon);y0=Math.min(y0,lat);x1=Math.max(x1,lon);y1=Math.max(y1,lat);n++;
            maxHeight=Math.max(maxHeight,Number(p.value||0)*commercialColumnHeightFactor);
        }
        if(n&&x1>x0&&y1>y0)b=[x0,y0,x1,y1];
    }
    const lon=(b[0]+b[2])/2,lat=(b[1]+b[3])/2;
    const perLat=111132,perLon=111320*Math.cos(Cesium.Math.toRadians(lat));
    const fovy=viewer.camera.frustum.fovy||Math.PI/3,tanY=Math.tan(fovy/2),tanX=tanY*v.W/v.H;
    const width=(b[2]-b[0])*perLon,height=(b[3]-b[1])*perLat;
    const pitch=Cesium.Math.toRadians(-58);
    // 贴合柱群分布最大化：safeViewport 已扣除右侧面板/时间轴占用，中心偏移使柱群不被面板遮挡。
    // 倾斜视角地面覆盖沿视线放大 1/|sin(pitch)|，故垂直 fit 乘以 sin 收近；留 5% 余量防裁切。
    const fitW=width/(2*tanX*(v.right-v.left)/v.W);
    const fitH=height*Math.sin(-pitch)/(2*tanY*(v.bottom-v.top)/v.H);
    const range=Math.max(fitW,fitH)*1.05;
    const mpp=2*range*tanY/v.H;
    const centerLon=lon-(v.cx-v.W/2)*mpp/perLon;
    const centerLat=lat+(v.cy-v.H/2)*mpp/perLat;
    const center=Cesium.Cartesian3.fromDegrees(centerLon,centerLat,Math.min(maxHeight*.45,1500));
    const enu=Cesium.Transforms.eastNorthUpToFixedFrame(center);
    const offset=new Cesium.Cartesian3(0,-range*Math.cos(pitch),-range*Math.sin(pitch));
    const destination=Cesium.Matrix4.multiplyByPoint(enu,offset,new Cesium.Cartesian3());
    return {destination,orientation:{heading:0,pitch,roll:0}};
}
function flyToColumnsView(duration=1.1){
    if(!viewer)return;
    const view=columnsView();
    if(!view)return;
    if(duration>0){
        viewer.camera.flyTo({...view,duration,complete:()=>viewer.scene.requestRender()});
    }else{
        viewer.camera.setView(view);
        viewer.scene.requestRender();
    }
    cameraInitialized=true;
    tilted=true;
}
function syncBoundaryUI(){
    const city=$("bd-city"),district=$("bd-district");
    if(city)city.setAttribute("aria-pressed",String(showBoundary));
    if(district)district.setAttribute("aria-pressed",String(showDistricts));
    const b=$("boundary");if(b)b.setAttribute("aria-pressed",String(showBoundary||showDistricts));
}
function applyBoundary(){
    if(boundaryLayer)boundaryLayer.show=showBoundary;
    if(districtLayer)districtLayer.show=showDistricts;
    if(svgView)svgView.b.style.display=showBoundary?"":"none";
    if(svgView?.district)svgView.district.style.display=showDistricts?"":"none";
    if(viewer)viewer.scene.requestRender();
    syncBoundaryUI();
}
function setDistrictsForMode(on){if(showDistricts!==on){showDistricts=on;applyBoundary()}else syncBoundaryUI()}
// 重心迁移专题：关闭土地利用栅格/底图影像，仅显示市域边界与区界
function trajectoryBase(on){
    if(viewer){
        for(const l of [baseImagery,currentImagery])if(l&&viewer.imageryLayers.contains(l))l.show=!on;
        if(districtLayer)for(const e of districtLayer.entities.values){
            if(e.polyline){e.polyline.material=Cesium.Color.fromCssColorString(on?"#86A8BD":districtBoundary);e.polyline.width=on?1.6:1.2}
        }
        if(boundaryLayer)for(const e of boundaryLayer.entities.values){
            if(e.polyline)e.polyline.width=on?2.0:1.6;
        }
        viewer.scene.requestRender();
    }
    if(svgView?.img)svgView.img.style.display=on?"none":"";
    showBoundary=true;
    setDistrictsForMode(!!on||mode==="rent");
    if(svgView&&on&&!svgView.district){
        geo("maps/districts.geojson").then(fc=>{
            if(!svgView||svgView.district)return;
            const g=makeSvgVectors(fc,"district");
            g.querySelectorAll("path").forEach(p=>{p.setAttribute("stroke","#86A8BD");p.removeAttribute("stroke-dasharray");p.setAttribute("stroke-width","1.6")});
            svgView.svg.insertBefore(g,svgView.b.nextSibling);
            svgView.district=g;
        }).catch(()=>{});
    }
    if(svgView?.district)svgView.district.style.display=(on&&showDistricts)?"":"none";
    if(on){$("map-state").textContent="边界与区界 · 无栅格底图";legend("trajectory")}
}
function syncCommercialColumns(){
    // 三维拉伸已并入“研究图层”下拉选项，按钮不再渲染；保留此函数供地图提交回调调用。
}
// 由研究图层下拉框的“三维拉伸”选项驱动：show=true 拉伸为租金柱，false 还原为点位。
// 配色沿用点位图层自带的 color 属性（material:point.color），不改现有分级配色。
function setColumns(show){
    const layer=activeLayers[0];
    if(!layer||!cesiumReady||!commercialPointLayers.has(layer))return;
    if(show===!!commercialColumnLayer)return;
    closeCommercialPoint();
    for(const entity of layer.entities.values){
        const point=commercialPoints.get(entity);
        if(!point)continue;
        const height=point.value*commercialColumnHeightFactor;
        if(show&&!entity.cylinder){
            entity.cylinder=new Cesium.CylinderGraphics({
                length:height,topRadius:200,bottomRadius:200,slices:12,material:point.color
            });
        }
        entity.cylinder.show=show;
        entity.point.show=!show;
        entity.position=Cesium.Cartesian3.fromDegrees(...point.coordinates,show?height/2:0);
    }
    commercialColumnLayer=show?layer:null;
    if(show){
        // 显示三维柱时自动飞入柱群视角；返回点位时平滑飞回垂直总览。
        flyToColumnsView(1.1);
    }else{
        cameraInitialized=false;
        flyToTopView(1.1);
    }
}
async function cesiumLayer(fc,kind,groupResult=false){
    const ds=await Cesium.GeoJsonDataSource.load(fc,{clampToGround:true,stroke:Cesium.Color.WHITE,strokeWidth:1,fill:Cesium.Color.WHITE});
    const time=Cesium.JulianDate.now();
    for(const e of ds.entities.values){
        const raw=e.properties?.color?.getValue(time),year=e.properties?.year?.getValue(time);
        const color=Cesium.Color.fromCssColorString(kind==="boundary"?mutedBoundary:kind==="district"?districtBoundary:/^#[0-9a-f]{6}$/i.test(raw||"")?raw:"#f1d7a5");
        const label=year&&mode==="history"&&historyView==="trajectory"?"":e.properties?.label?.getValue(time)||"";
        if(e.polygon){
            const category=e.properties?.hotspot_class?.getValue(time);
            const rawFill=e.properties?.fill_opacity?.getValue(time);
            const customFill=groupResult&&rawFill!==undefined&&rawFill!==null?Number(rawFill):NaN;
            const opacity=groupResult?(Number.isFinite(customFill)?customFill:hotspotFillOpacity[category]):undefined;
            e.polygon.material=color.withAlpha(Number.isFinite(customFill)?customFill:rentGridFillOpacity(raw,opacity,.88));
            e.polygon.outline=Number.isFinite(customFill)?false:opacity===undefined;
            e.polygon.outlineColor=color;
        }
        if(e.polyline){e.polyline.material=color;e.polyline.width=kind==="boundary"?1.6:kind==="district"?1.2:3}
        if(e.position&&kind==="centers"){
            const props=e.properties?.getValue(time);
            const commercial=groupResult&&["commercial","office","residential"].includes(props?.kind)&&Number.isFinite(props.value);
            e.billboard=undefined;
            e.point=new Cesium.PointGraphics({
                color:commercial?color.withAlpha(.93):color,pixelSize:commercial?7:9,
                outlineColor:commercial?Cesium.Color.fromCssColorString("#E6F3F4"):Cesium.Color.DARKSLATEGRAY,
                outlineWidth:commercial?0:2,
                scaleByDistance:commercial?new Cesium.NearFarScalar(12000,1.15,95000,.75):undefined,
                disableDepthTestDistance:Number.POSITIVE_INFINITY
            });
            if(commercial){
                const position=Cesium.Cartographic.fromCartesian(e.position.getValue(time));
                rememberCommercialPoint(e,e.properties.getValue(time),[position.longitude,position.latitude].map(Cesium.Math.toDegrees),color);
                commercialPointLayers.add(ds);
            }else if(label){
                e.label=new Cesium.LabelGraphics({text:String(label),font:"bold 12px sans-serif",fillColor:color,pixelOffset:new Cesium.Cartesian2(0,-19),disableDepthTestDistance:Number.POSITIVE_INFINITY});
            }
        }
        e.name=label;
    }
    if(kind==="centers"&&trajActive())addTrajectoryCesiumOverlay(ds,fc);
    return ds
}
/* 重心迁移：迁移轨迹（粗实线）+ 当前年份牵引线（青蓝细虚线，末端直标年份，切年即消失） */
function addTrajectoryCesiumOverlay(ds,fc){
    if(typeof TrajectoryController!=="undefined"&&TrajectoryController.active)return;
    const rows=(researchSummary?.centroids?.records||[]).slice().sort((a,b)=>a.year-b.year);
    if(!rows.length)return;
    const current=trajCurrentRecord(),currentYear=Number(current?.year);
    if(!current||!Number.isFinite(Number(current.lon))||!Number.isFinite(Number(current.lat)))return;
    const pathColor=Cesium.Color.fromCssColorString("#f0d4a0");
    const leaderColor=Cesium.Color.fromCssColorString("#73e9ee");
    // 重心迁移线：已走过的路径用粗实线，与牵引线的颜色和粗细均不重复
    const upto=rows.filter(r=>Number(r.year)<=currentYear);
    if(upto.length>1)ds.entities.add({polyline:{positions:upto.map(r=>Cesium.Cartesian3.fromDegrees(Number(r.lon),Number(r.lat))),width:3.4,material:pathColor.withAlpha(.92),clampToGround:true}});
    // 仅当前年份显示牵引线与年份，上一年份完全消失
    const lon=Number(current.lon),lat=Number(current.lat),ci=Math.max(0,rows.findIndex(r=>Number(r.year)===currentYear));
    const {dx,dy}=trajFan(ci,rows.length),radius=1850+(ci%2)*520; // 米：原长度的 1/10
    const dLat=radius*dy/111000,dLon=radius*dx/(111000*Math.cos(lat*Math.PI/180));
    const start=Cesium.Cartesian3.fromDegrees(lon,lat),end=Cesium.Cartesian3.fromDegrees(lon+dLon,lat+dLat);
    ds.entities.add({polyline:{positions:[start,end],width:1.4,clampToGround:true,
        material:new Cesium.PolylineDashMaterialProperty({color:leaderColor.withAlpha(.95),dashLength:8})}});
    ds.entities.add({position:end,label:{
        text:String(currentYear),font:'bold 20px "Microsoft YaHei",sans-serif',
        fillColor:leaderColor,outlineColor:Cesium.Color.fromCssColorString("#162630"),outlineWidth:4,style:Cesium.LabelStyle.FILL_AND_OUTLINE,
        horizontalOrigin:Cesium.HorizontalOrigin.LEFT,
        verticalOrigin:Cesium.VerticalOrigin.BOTTOM,
        pixelOffset:new Cesium.Cartesian2(6,-2),disableDepthTestDistance:Number.POSITIVE_INFINITY
    }});
    const initial=start;
    ds.entities.add({id:TRAJ_RING_ID,position:initial,point:{pixelSize:16,color:pathColor.withAlpha(.22),outlineColor:pathColor.withAlpha(.65),outlineWidth:2,disableDepthTestDistance:Number.POSITIVE_INFINITY}});
    ds.entities.add({id:TRAJ_MARKER_ID,position:initial,point:{pixelSize:11,color:pathColor,outlineColor:Cesium.Color.WHITE,outlineWidth:2.5,disableDepthTestDistance:Number.POSITIVE_INFINITY}});
    if(!trajPulseTimer)trajPulseTimer=setInterval(()=>{
        if(!trajActive()||!viewer||!viewer.dataSources){stopTrajectoryAnim();return}
        const dsActive=activeLayers[0],ring=dsActive?.entities?.getById?.(TRAJ_RING_ID);
        if(ring?.point)ring.point.pixelSize=new Cesium.ConstantProperty(15+4*Math.sin(Date.now()/260));
        viewer.scene.requestRender();
    },90);
}
function animateTrajectoryCesium(){
    if(typeof TrajectoryController!=="undefined"&&TrajectoryController.active)return;
    if(!trajActive()||!viewer)return;
    const row=trajCurrentRecord(),ds=activeLayers[0],marker=ds?.entities?.getById?.(TRAJ_MARKER_ID),ring=ds?.entities?.getById?.(TRAJ_RING_ID);
    if(!row||!marker)return;
    const target=[Number(row.lon),Number(row.lat)],from=trajPrevLonLat?[Number(trajPrevLonLat.lon),Number(trajPrevLonLat.lat)]:target;
    cancelAnimationFrame(trajAnimRaf);trajAnimRaf=0;
    const duration=Math.min(900,Math.max(420,Math.floor(speedDelay()*.45))),started=performance.now();
    const step=now=>{
        if(!trajActive()||!ds.entities.getById(TRAJ_MARKER_ID)){trajAnimRaf=0;return}
        const t=Math.min(1,(now-started)/duration),ease=1-Math.pow(1-t,3);
        const lon=from[0]+(target[0]-from[0])*ease,lat=from[1]+(target[1]-from[1])*ease;
        const pos=Cesium.Cartesian3.fromDegrees(lon,lat);
        marker.position=new Cesium.ConstantPositionProperty(pos);
        if(ring)ring.position=new Cesium.ConstantPositionProperty(pos);
        viewer.scene.requestRender();
        if(t<1)trajAnimRaf=requestAnimationFrame(step);else{trajAnimRaf=0;trajPrevLonLat={lon:target[0],lat:target[1]}}
    };
    trajAnimRaf=requestAnimationFrame(step);
}
async function providerFor(frame){
    if(!frame.provider)frame.provider=Cesium.SingleTileImageryProvider.fromUrl(frame.url,{rectangle:Cesium.Rectangle.fromDegrees(...display.rectangle)});
    try{return await frame.provider}catch(e){frame.provider=null;throw e}
}
function waitTiles(layer,token){
    return new Promise(resolve=>{
        let frames=0,stable=0,done=false;
        const scene=viewer.scene;
        let off,deadline;
        function finish(ok){if(done)return;done=true;if(off)off();clearTimeout(deadline);resolve(ok)}
        off=scene.postRender.addEventListener(()=>{
            if(token!==mapToken){finish(false);return}
            frames++;stable=scene.globe.tilesLoaded?stable+1:0;
            // A loaded image is not necessarily uploaded to the globe. Wait for multiple actual frames.
            if(frames>=4&&stable>=3)finish(true);else scene.requestRender()
        });
        deadline=setTimeout(()=>finish(false),6500);scene.requestRender()
    })
}
function fadeIn(layer,token){
    if(matchMedia("(prefers-reduced-motion: reduce)").matches){layer.alpha=1;viewer.scene.requestRender();return Promise.resolve(token===mapToken)}
    return new Promise(resolve=>{
        const begin=performance.now();
        function tick(t){
            if(token!==mapToken){resolve(false);return}
            const p=Math.min(1,(t-begin)/170);layer.alpha=Math.max(.015,p);viewer.scene.requestRender();
            if(p<1)requestAnimationFrame(tick);else resolve(true)
        }requestAnimationFrame(tick)
    })
}
async function swapImagery(frame,token,centers,fc,groupResult){
    let staging=null,centerLayer=null,committed=false;
    try{
        const scene=viewer.scene,layers=viewer.imageryLayers;
        if(!cameraInitialized)fitCamera(fc);
        if(frame!==currentFrame&&!groupResult){
            const provider=await providerFor(frame);if(token!==mapToken)return false;
            staging=layers.addImageryProvider(provider);staging.alpha=.015;
            scene.requestRender();
            if(!(await waitTiles(staging,token))){
                if(token===mapToken)throw Error("新图层尚未就绪，保留上一幅地图");
                return false
            }
        }
        if(centers){centerLayer=await cesiumLayer(centers,"centers",groupResult);if(token!==mapToken)return false;centerLayer.show=false;await viewer.dataSources.add(centerLayer)}
        if(token!==mapToken)return false;
        if(staging&&(!(await fadeIn(staging,token))||token!==mapToken))return false;
        // Vector-only switches reuse the already committed base image.
        if(frame!==currentFrame){
            const old=currentImagery;
            currentImagery=staging||baseImagery;currentFrame=frame;
            if(old&&old!==baseImagery&&layers.contains(old))layers.remove(old,true);
        }
        committed=true;
        for(const l of activeLayers)viewer.dataSources.remove(l,true);
        activeLayers=centerLayer?[centerLayer]:[];
        if(commercialColumnLayer){
            commercialColumnLayer=null;
            fitCamera(null,true);
        }
        if(centerLayer)centerLayer.show=true;
        if(boundaryLayer)boundaryLayer.show=showBoundary;
        if(districtLayer)districtLayer.show=showDistricts;
        scene.requestRender();$("fallback").hidden=true;$("engine").textContent="CesiumJS · 本地底图";
        scheduleRentClusters(true);
        $("map-state").textContent="CesiumJS · 本地低饱和底图";
        return true
    }finally{
        if(!committed&&viewer){
            if(staging&&viewer.imageryLayers.contains(staging))viewer.imageryLayers.remove(staging,true);
            if(centerLayer)viewer.dataSources.remove(centerLayer,true);
            viewer.scene.requestRender()
        }
    }
}
async function renderMap(url,kind="landuse",centroidUrl=null,fit=false){
    closeCommercialPoint();
    const token=++mapToken;lastMap={url,kind,centroidUrl};
    const key=kind+"|"+url+"|"+(centroidUrl||"");
    if(committedKey===key&&(!cesiumReady||currentImagery)){
        legend(kind);
        if(fit){if(cesiumReady)fitCamera(null,true);else fitFallback()}
        return true
    }
    $("map-state").textContent="切换中 · 保留上一期图层";
    try{
        const [fc,centers]=await Promise.all([geo(url),centroidUrl?geo(centroidUrl):Promise.resolve(null)]);
        const frame=await frameFor(url,kind,fc);if(token!==mapToken)return false;
        let ok;
        if(!cesiumReady){
            ok=await fallbackDraw(frame,centers,token,kind==="group");
            if(ok&&fit)fitFallback();
        }else{
            if(fit)fitCamera(fc,true);
            ok=await swapImagery(frame,token,centers,fc,kind==="group");
        }
        if(ok&&token===mapToken){
            committedKey=key;committedCentroid=centroidUrl;legend(kind);syncCommercialColumns();return true
        }
        if(token===mapToken)$("map-state").textContent="切换未完成 · 保留上一图层";
        return false
    }catch(e){
        if(token===mapToken){$("map-state").textContent="切换未完成 · 保留上一图层";toast(e.message)}
        return false
    }
}
async function preloadFrames(){
    // Limit parallel image decoding; all twelve observed years are independent actual data frames.
    const q=Object.values(display.frame_urls);
    await Promise.all(Array.from({length:3},async()=>{while(q.length){try{await imageBlob(q.shift())}catch(_){}}}))
}
async function initCesium(){
    if(window.__FORCE_SVG||new URLSearchParams(location.search).get("renderer")==="svg"){$("engine").textContent="二维备用";return}
    const base=catalog.cesium_local?"vendor/cesium/":"https://cesium.com/downloads/cesiumjs/releases/1.147/Build/Cesium/";
    window.CESIUM_BASE_URL=base;
    try{
        await new Promise((resolve,reject)=>{
            const css=document.createElement("link");css.rel="stylesheet";css.href=base+"Widgets/widgets.css";document.head.append(css);
            const script=document.createElement("script");script.src=base+"Cesium.js";
            const t=setTimeout(()=>{script.remove();reject(Error("Cesium资源加载超时"))},12000);
            script.onload=()=>{clearTimeout(t);resolve()};script.onerror=()=>{clearTimeout(t);reject(Error("Cesium资源不可用"))};document.head.append(script)
        });
        viewer=new Cesium.Viewer("map",{baseLayer:false,baseLayerPicker:false,animation:false,timeline:false,geocoder:false,homeButton:false,sceneModePicker:false,navigationHelpButton:false,fullscreenButton:false,infoBox:false,selectionIndicator:false,requestRenderMode:true,terrainProvider:new Cesium.EllipsoidTerrainProvider(),shouldAnimate:false});
        const controls=viewer.scene.screenSpaceCameraController;
        controls.zoomFactor=1.7;
        controls.inertiaZoom=0;
        bindCommercialCesium();
        viewer.camera.percentageChanged=.006;
        viewer.camera.changed.addEventListener(()=>scheduleRentClusters());
        viewer.camera.moveEnd.addEventListener(()=>{scheduleRentClusters(true);if(typeof TrajectoryController!=="undefined")TrajectoryController.markUserMoved()});
        viewer.scene.globe.baseColor=Cesium.Color.fromCssColorString(themeColor("--bg-map"));
        viewer.scene.backgroundColor=Cesium.Color.fromCssColorString(themeColor("--bg-map"));viewer.scene.globe.enableLighting=false;
        if(viewer.scene.skyAtmosphere)viewer.scene.skyAtmosphere.show=false;if(viewer.scene.sun)viewer.scene.sun.show=false;if(viewer.scene.moon)viewer.scene.moon.show=false;
        $("map").hidden=false;
        // The backdrop is always present; no geocoder labels, online tile service or ion token.
        const baseFrame=await imageBlob(display.base);
        baseImagery=viewer.imageryLayers.addImageryProvider(await providerFor(baseFrame));
        baseImagery.saturation=.85;baseImagery.brightness=1;
        const b=await geo("maps/boundary.geojson");boundaryLayer=await cesiumLayer(b,"boundary");await viewer.dataSources.add(boundaryLayer);boundaryLayer.show=showBoundary;
        const d=await geo("maps/districts.geojson");districtLayer=await cesiumLayer(d,"district");await viewer.dataSources.add(districtLayer);districtLayer.show=showDistricts;
        fitCamera(b,true);
        cesiumReady=true;syncBoundaryUI();$("engine").textContent="CesiumJS · 图层就绪中";
        if(lastMap){
            const pending=lastMap;committedKey=null;
            const ok=await renderMap(pending.url,pending.kind,pending.centroidUrl);
            if(!ok&&!currentImagery)$("engine").textContent="Cesium未就绪 · 二维备用"
        }
    }catch(e){
        if(viewer){try{viewer.destroy()}catch(_){}viewer=null}
        currentImagery=null;currentFrame=null;baseImagery=null;activeLayers=[];boundaryLayer=null;districtLayer=null;cameraInitialized=false;committedKey=null;cesiumReady=false;
        $("engine").textContent="二维备用 · Cesium未加载";
        if(lastMap)await renderMap(lastMap.url,lastMap.kind,lastMap.centroidUrl);
        toast("Cesium暂不可用，保留本地真实数据地图")
    }
}
function chart(rows,key,label,selectedYear,color="#73e9ee",unit="",interactive=false){
    const vals=rows.filter(r=>Number.isFinite(r[key]));if(!vals.length)return "";
    const W=320,H=112,L=37,R=12,T=9,B=20,minX=vals[0].year,maxX=vals.at(-1).year,maxY=Math.max(...vals.map(r=>r[key]))||1;
    const x=v=>L+(v-minX)/(maxX-minX||1)*(W-L-R),y=v=>T+(1-v/maxY)*(H-T-B);
    let d=vals.map((r,i)=>`${i?"L":"M"}${x(r.year).toFixed(1)},${y(r[key]).toFixed(1)}`).join(" ");
    let grid=[0,.5,1].map(f=>`<line x1="${L}" x2="${W-R}" y1="${y(maxY*f)}" y2="${y(maxY*f)}" stroke="#284654"/><text x="${L-4}" y="${y(maxY*f)+3}" fill="#8faab9" text-anchor="end" font-size="9">${esc(num(maxY*f,0))}</text>`).join("");
    const sel=vals.find(r=>r.year===selectedYear);
    const picks=interactive?vals.map(r=>`<rect data-pick-year="${r.year}" x="${(x(r.year)-(W-L-R)/(maxX-minX)/2).toFixed(1)}" y="${T}" width="${((W-L-R)/(maxX-minX||1)).toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"/>`).join(""):"";
    const valLabel=sel?(()=>{const px=x(sel.year),py=y(sel[key]);const lx=Math.min(Math.max(px,L+30),W-R-30),ly=py-8<T+11?py+17:py-8;return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#eef7f8">${sel.year} · ${esc(num(sel[key],sel[key]>=1000?0:1))}${esc(unit)}</text>`})():"";
    return `<div class="chart" ${interactive?'data-chart-interactive="1"':""}><div class="chart-title">${esc(label)} ${esc(unit)}${interactive?'<small class="muted">（点击柱区查看该年）</small>':""}</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${grid}<path d="${d}" stroke="${color}" stroke-width="2" fill="none" stroke-linejoin="round"/>${sel?`<line x1="${x(sel.year)}" x2="${x(sel.year)}" y1="${T}" y2="${H-B}" stroke="#819eaa" stroke-dasharray="3 3"/><circle cx="${x(sel.year)}" cy="${y(sel[key])}" r="4" fill="${color}"/>`:""}${valLabel}<text x="${L}" y="${H-4}" font-size="10" fill="#8faab9">${minX}</text><text x="${W-R}" y="${H-4}" font-size="10" fill="#8faab9" text-anchor="end">${maxX}</text>${picks}</svg></div>`
}
function marketLineSVG(series,selectedYear){
    const rows=series.filter(r=>Number.isFinite(r.land_grant_100m_cny));
    if(!rows.length)return '<p class="muted">暂无年度土地市场金额。</p>';
    const W=520,H=190,L=46,R=16,T=18,B=30, max=Math.max(...rows.map(r=>Math.max(r.land_grant_100m_cny||0,r.moving_avg||0)))||1;
    const x=y=>L+(y-rows[0].year)/(rows.at(-1).year-rows[0].year||1)*(W-L-R), y=v=>T+(1-v/max)*(H-T-B);
    const line=key=>rows.filter(r=>Number.isFinite(r[key])).map((r,i)=>`${i?'L':'M'}${x(r.year).toFixed(1)},${y(r[key]).toFixed(1)}`).join(' ');
    const step=(W-L-R)/(rows.length-1||1),pickW=Math.max(10,Math.min(26,step));
    const selected=rows.find(r=>r.year===selectedYear), yearLine=selected?`<line x1="${x(selected.year)}" x2="${x(selected.year)}" y1="${T}" y2="${H-B}" stroke="#819eaa" stroke-dasharray="3 3"/><circle cx="${x(selected.year)}" cy="${y(selected.land_grant_100m_cny)}" r="3.8" fill="#ef925f"/>`:'';
    const points=rows.filter(r=>Number.isFinite(r.moving_avg)).map(r=>`<circle cx="${x(r.year)}" cy="${y(r.moving_avg)}" r="2.5" fill="#73c9d8"><title>${r.year} · 后向三年均值 ${num(r.moving_avg,2)} 亿元</title></circle>`).join('');
    const valLabel=selected?(()=>{const px=x(selected.year),py=y(selected.land_grant_100m_cny),lx=Math.min(Math.max(px,L+36),W-R-36),ly=py-9<T+11?py+18:py-9;return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#eef7f8">${selected.year} · ${num(selected.land_grant_100m_cny,1)} 亿元</text>`})():'';
    const picks=rows.map(r=>`<rect data-market-year="${r.year}" x="${Math.min(W-R-pickW,Math.max(L,x(r.year)-pickW/2)).toFixed(1)}" y="${T}" width="${pickW.toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"><title>${r.year}年 · 土地市场金额 ${num(r.land_grant_100m_cny,2)} 亿元 · 三年后向移动平均 ${num(r.moving_avg,2)} 亿元</title></rect>`).join('');
    const grid=[0,.5,1].map(f=>`<line x1="${L}" x2="${W-R}" y1="${y(max*f)}" y2="${y(max*f)}" stroke="#385469"/><text x="${L-5}" y="${y(max*f)+3}" text-anchor="end" font-size="9" fill="#92abbf">${num(max*f,0)}</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="market-line-chart" role="img" aria-label="年度土地市场金额与三年后向移动平均"><rect width="${W}" height="${H}" fill="transparent"/>${grid}<path d="${line('land_grant_100m_cny')}" fill="none" stroke="#ef925f" stroke-width="2.2"/><path d="${line('moving_avg')}" fill="none" stroke="#73c9d8" stroke-width="2.2"/>${points}${yearLine}${valLabel}<text x="${L}" y="${H-8}" font-size="10" fill="#92abbf">${rows[0].year}</text><text x="${W-R}" y="${H-8}" text-anchor="end" font-size="10" fill="#92abbf">${rows.at(-1).year}</text>${picks}</svg><div class="market-chart-legend"><span><i style="background:#ef925f"></i>年度土地市场金额（亿元）</span><span><i style="background:#73c9d8"></i>三年后向移动平均（亿元）</span></div>`;
}
function marketValue(v){const n=Number(v);return Number.isFinite(n)?n:null}
function marketBarSVG(series,selectedYear){
    const rows=series.map(r=>({...r,growth_pct:marketValue(r.growth_pct)})).filter(r=>r.growth_pct!==null);
    if(!rows.length)return '<p class="muted">暂无年度同比增长数据。</p>';
    const W=520,H=174,L=42,R=16,T=18,B=28, max=Math.max(...rows.map(r=>Math.abs(r.growth_pct)),1), range=max*1.12;
    const x=y=>L+(y-rows[0].year)/(rows.at(-1).year-rows[0].year||1)*(W-L-R), zero=T+range/(range*2)*(H-T-B), yy=v=>T+(range-v)/(range*2)*(H-T-B);
    const step=(W-L-R)/(Math.max(rows.length-1,1)), bar=Math.max(3,Math.min(14,step*.62));
    const bars=rows.map(r=>{const h=Math.abs(yy(r.growth_pct)-zero), top=Math.min(zero,yy(r.growth_pct));return `<rect class="market-bar" x="${(x(r.year)-bar/2).toFixed(1)}" y="${top.toFixed(1)}" width="${bar.toFixed(1)}" height="${Math.max(1,h).toFixed(1)}" fill="${r.growth_pct>=0?'#ef925f':'#619fe1'}"><title>${r.year}年 · 同比 ${num(r.growth_pct,2)}%</title></rect>`}).join('');
    const picks=rows.map(r=>`<rect data-market-year="${r.year}" x="${Math.max(L,x(r.year)-step/2).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"><title>${r.year}年 · 同比 ${num(r.growth_pct,2)}%</title></rect>`).join('');
    const selected=rows.find(r=>r.year===selectedYear), marker=selected?`<line x1="${x(selected.year)}" x2="${x(selected.year)}" y1="${T}" y2="${H-B}" stroke="#d5e8ec" stroke-dasharray="3 3"/>`:'';
    const grid=[-1,0,1].map(f=>{const v=f*max;return `<line x1="${L}" x2="${W-R}" y1="${yy(v)}" y2="${yy(v)}" stroke="#385469"/><text x="${L-5}" y="${yy(v)+3}" text-anchor="end" font-size="9" fill="#92abbf">${num(v,0)}%</text>`}).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="market-bar-chart" role="img" aria-label="年度土地市场金额同比增长率">${grid}<line x1="${L}" x2="${W-R}" y1="${zero}" y2="${zero}" stroke="#8aa4b2"/>${bars}${marker}<text x="${L}" y="${H-8}" font-size="10" fill="#92abbf">${rows[0].year}</text><text x="${W-R}" y="${H-8}" text-anchor="end" font-size="10" fill="#92abbf">${rows.at(-1).year}</text>${picks}</svg><div class="market-chart-legend"><span><i style="background:#ef925f"></i>正增长</span><span><i style="background:#619fe1"></i>负增长</span></div>`;
}
function marketPhaseSVG(phases){
    if(!phases?.length)return '';
    const max=Math.max(...phases.map(p=>p.mean),1), rows=phases.map((p,i)=>{const w=p.mean/max*240;return `<div class="market-phase-row"><span title="${esc(p.label)}">${esc(p.label)}</span><div><i style="width:${w.toFixed(1)}%"></i></div><b title="${p.start_year}—${p.end_year} · 年均 ${num(p.mean,2)} 亿元/年">${num(p.mean,2)} 亿元/年</b></div>`}).join('');
    const ratio=phases.length>1&&phases[0].mean?phases[1].mean/phases[0].mean:null;
    return `${rows}${ratio?`<p class="market-multiple">${phases[1].start_year} 年之后阶段年均约为之前的 <strong>${num(ratio,2)} 倍</strong></p>`:''}`;
}
function marketPhaseTable(phases){
    if(!phases?.length)return '<p class="muted">暂无阶段统计数据。</p>';
    return `<div class="market-table-wrap"><table class="market-table"><thead><tr><th>阶段</th><th>年份</th><th>样本数</th><th>年均金额（亿元）</th><th>中位数（亿元）</th><th>范围（亿元）</th></tr></thead><tbody>${phases.map(p=>`<tr><td>${esc(p.label||'阶段')}</td><td>${p.start_year??'—'}—${p.end_year??'—'}</td><td>${num(p.n,0)}</td><td>${num(p.mean,2)}</td><td>${num(p.median,2)}</td><td>${num(p.min,2)}—${num(p.max,2)}</td></tr>`).join('')}</tbody></table></div>`;
}
function marketIndexSVG(series,selectedYear){
    const rows=series.filter(r=>marketValue(r.land_index)!==null||marketValue(r.gdp_index)!==null).map(r=>({...r,land_index:marketValue(r.land_index),gdp_index:marketValue(r.gdp_index)}));
    if(!rows.length)return '<p class="muted">暂无统一基期指数数据。</p>';
    const W=520,H=178,L=46,R=16,T=18,B=28, max=Math.max(...rows.flatMap(r=>[r.land_index,r.gdp_index].filter(v=>v!==null)),1), x=y=>L+(y-rows[0].year)/(rows.at(-1).year-rows[0].year||1)*(W-L-R), yy=v=>T+(1-v/max)*(H-T-B), path=k=>rows.filter(r=>r[k]!==null).map((r,i)=>`${i?'L':'M'}${x(r.year).toFixed(1)},${yy(r[k]).toFixed(1)}`).join(' ');
    const step=(W-L-R)/(rows.length-1||1),pickW=Math.max(10,Math.min(26,step));
    const marker=rows.find(r=>r.year===selectedYear), line=marker?`<line x1="${x(marker.year)}" x2="${x(marker.year)}" y1="${T}" y2="${H-B}" stroke="#d5e8ec" stroke-dasharray="3 3"/><circle cx="${x(marker.year)}" cy="${yy(marker.land_index)}" r="3.4" fill="#ef925f"/><circle cx="${x(marker.year)}" cy="${yy(marker.gdp_index)}" r="3.4" fill="#73c9d8"/>`:'';
    const picks=rows.map(r=>`<rect data-market-year="${r.year}" x="${Math.min(W-R-pickW,Math.max(L,x(r.year)-pickW/2)).toFixed(1)}" y="${T}" width="${pickW.toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"><title>${r.year}年 · 土地市场金额指数 ${num(r.land_index,2)} · GDP指数 ${num(r.gdp_index,2)}</title></rect>`).join('');
    const grid=[0,.5,1].map(f=>`<line x1="${L}" x2="${W-R}" y1="${yy(max*f)}" y2="${yy(max*f)}" stroke="#385469"/><text x="${L-5}" y="${yy(max*f)+3}" text-anchor="end" font-size="9" fill="#92abbf">${num(max*f,0)}</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="market-index-chart" role="img" aria-label="土地市场金额指数与GDP指数">${grid}<path d="${path('land_index')}" fill="none" stroke="#ef925f" stroke-width="2.2"/><path d="${path('gdp_index')}" fill="none" stroke="#73c9d8" stroke-width="2.2"/>${line}<text x="${L}" y="${H-8}" font-size="10" fill="#92abbf">${rows[0].year}</text><text x="${W-R}" y="${H-8}" text-anchor="end" font-size="10" fill="#92abbf">${rows.at(-1).year}</text>${picks}</svg><div class="market-chart-legend"><span><i style="background:#ef925f"></i>土地市场金额指数（1999=100）</span><span><i style="background:#73c9d8"></i>GDP指数（1999=100）</span></div>`;
}
function marketEconomySVG(records,selectedYear){
    const rows=(records||[]).map(r=>({...r,primary_share_pct:marketValue(r.primary_share_pct),secondary_share_pct:marketValue(r.secondary_share_pct),tertiary_share_pct:marketValue(r.tertiary_share_pct)})).filter(r=>r.primary_share_pct!==null&&r.secondary_share_pct!==null&&r.tertiary_share_pct!==null);
    if(!rows.length)return '<p class="muted">暂无完整三次产业结构数据。</p>';
    const W=520,H=190,L=42,R=16,T=16,B=28,x=y=>L+(y-rows[0].year)/(rows.at(-1).year-rows[0].year||1)*(W-L-R), y=v=>T+(1-v/100)*(H-T-B), bottom=rows.map(r=>`${x(r.year).toFixed(1)},${y(0).toFixed(1)}`).join(' ');
    const area=(key,lower,color)=>{const top=rows.map(r=>`${x(r.year).toFixed(1)},${y(r[key]+lower(r)).toFixed(1)}`).join(' '), base=rows.slice().reverse().map(r=>`${x(r.year).toFixed(1)},${y(lower(r)).toFixed(1)}`).join(' ');return `<polygon points="${top} ${base}" fill="${color}" fill-opacity=".72"><title>${key}</title></polygon>`};
    const p=area('primary_share_pct',()=>0,'#ef925f'),s=area('secondary_share_pct',r=>r.primary_share_pct,'#619fe1'),t=area('tertiary_share_pct',r=>r.primary_share_pct+r.secondary_share_pct,'#73c9d8');
    const step=(W-L-R)/(rows.length-1||1),pickW=Math.max(10,Math.min(26,step));
    const marker=rows.find(r=>r.year===selectedYear),line=marker?`<line x1="${x(marker.year)}" x2="${x(marker.year)}" y1="${T}" y2="${H-B}" stroke="#d5e8ec" stroke-dasharray="3 3"/>`:'';
    const picks=rows.map(r=>`<rect data-market-year="${r.year}" x="${Math.min(W-R-pickW,Math.max(L,x(r.year)-pickW/2)).toFixed(1)}" y="${T}" width="${pickW.toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"><title>${r.year}年 · 第一产业 ${num(r.primary_share_pct,2)}% · 第二产业 ${num(r.secondary_share_pct,2)}% · 第三产业 ${num(r.tertiary_share_pct,2)}%</title></rect>`).join('');
    const grid=[0,50,100].map(v=>`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="#385469"/><text x="${L-5}" y="${y(v)+3}" text-anchor="end" font-size="9" fill="#92abbf">${v}%</text>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="market-area-chart" role="img" aria-label="三次产业结构堆叠面积图">${grid}${p}${s}${t}${line}<text x="${L}" y="${H-8}" font-size="10" fill="#92abbf">${rows[0].year}</text><text x="${W-R}" y="${H-8}" text-anchor="end" font-size="10" fill="#92abbf">${rows.at(-1).year}</text>${picks}</svg><div class="market-chart-legend"><span><i style="background:#ef925f"></i>第一产业</span><span><i style="background:#619fe1"></i>第二产业</span><span><i style="background:#73c9d8"></i>第三产业</span></div>`;
}
function marketGDPTrendSVG(records,selectedYear){
    const rows=(records||[]).map(r=>({...r,gdp_100m_cny:marketValue(r.gdp_100m_cny)})).filter(r=>r.gdp_100m_cny!==null);
    if(!rows.length)return '<p class="muted">暂无GDP年度趋势数据。</p>';
    const W=520,H=178,L=46,R=16,T=18,B=28,max=Math.max(...rows.map(r=>r.gdp_100m_cny),1),x=y=>L+(y-rows[0].year)/(rows.at(-1).year-rows[0].year||1)*(W-L-R),yy=v=>T+(1-v/max)*(H-T-B),path=rows.map((r,i)=>`${i?'L':'M'}${x(r.year).toFixed(1)},${yy(r.gdp_100m_cny).toFixed(1)}`).join(' '),selected=rows.find(r=>r.year===selectedYear),marker=selected?`<line x1="${x(selected.year)}" x2="${x(selected.year)}" y1="${T}" y2="${H-B}" stroke="#d5e8ec" stroke-dasharray="3 3"/><circle cx="${x(selected.year)}" cy="${yy(selected.gdp_100m_cny)}" r="3.5" fill="#ef925f"><title>${selected.year}年 · GDP ${num(selected.gdp_100m_cny,2)}亿元</title></circle>`:'';
    const step=(W-L-R)/(rows.length-1||1),pickW=Math.max(10,Math.min(26,step));
    const picks=rows.map(r=>`<rect data-market-year="${r.year}" x="${Math.min(W-R-pickW,Math.max(L,x(r.year)-pickW/2)).toFixed(1)}" y="${T}" width="${pickW.toFixed(1)}" height="${H-T-B}" fill="transparent" style="cursor:pointer"><title>${r.year}年 · GDP ${num(r.gdp_100m_cny,2)}亿元</title></rect>`).join('');
    return `<svg viewBox="0 0 ${W} ${H}" class="market-gdp-chart" role="img" aria-label="GDP年度趋势">${[0,.5,1].map(f=>`<line x1="${L}" x2="${W-R}" y1="${yy(max*f)}" y2="${yy(max*f)}" stroke="#385469"/><text x="${L-5}" y="${yy(max*f)+3}" text-anchor="end" font-size="9" fill="#92abbf">${num(max*f,0)}</text>`).join('')}<path d="${path}" fill="none" stroke="#ef925f" stroke-width="2.2"/>${marker}<text x="${L}" y="${H-8}" font-size="10" fill="#92abbf">${rows[0].year}</text><text x="${W-R}" y="${H-8}" text-anchor="end" font-size="10" fill="#92abbf">${rows.at(-1).year}</text>${picks}</svg><div class="market-chart-legend"><span><i style="background:#ef925f"></i>GDP（亿元，当年价）</span></div>`;
}
const MARKET_UI={tab:"trend",folds:{}};
function captureMarketUI(root){
    if(!root)return;
    const active=root.querySelector("[data-market-tab].active");
    if(active)MARKET_UI.tab=active.dataset.marketTab;
    root.querySelectorAll("details[data-market-fold]").forEach(d=>{MARKET_UI.folds[d.dataset.marketFold]=d.open});
}
function marketDashboardHTML(m,e,year,opts={}){
    m=m||{};e=e||{};const series=m.series||[], phases=m.phases||[], l=series.find(r=>Number(r.year)===Number(year))||{}, records=e.records||[], rec=records.find(r=>Number(r.year)===Number(year))||{};
    const first=series[0]?.year,last=series.at(-1)?.year, tabs=['trend','phase','economy'],tabNames=['市场趋势','阶段比较','经济结构'];
    const activeTab=opts.tab||MARKET_UI.tab||'trend',foldOpen=key=>opts.folds?!!opts.folds[key]:!!MARKET_UI.folds[key];
    const links=opts.links||'';
    const tl=Number(opts.timelineYear);
    const outOfRange=Number.isFinite(tl)&&series.length&&(tl<first||tl>last)&&Number(year)!==tl;
    const yearTip=outOfRange?`时间轴年份 ${tl} 不在市场统计区间（${first}—${last}），图表显示最近年份 ${year}。`:`统计年份随时间轴联动；市场统计区间为 ${first}—${last} 年，土地利用地图仅在观测年份切换。`;
    return `<div class="market-dashboard"><div class="market-dashboard-tabs">${tabs.map((v,i)=>`<button type="button" class="${v===activeTab?'active':''}" data-market-tab="${v}" title="${tabNames[i]}">${tabNames[i]}</button>`).join('')}</div>
      <div class="market-dashboard-pane" data-market-pane="trend"${activeTab==='trend'?'':' hidden'}><div class="form"><label>统计年份<select id="market-year" class="market-year-select">${series.map(r=>`<option value="${r.year}" ${Number(r.year)===Number(year)?'selected':''}>${r.year}年</option>`).join('')}</select>${qmText(yearTip,"统计年份说明")}</label></div><div class="market-key-metrics">${metric('阶段分界年',m.pivot_year!=null?m.pivot_year+' 年':'—','按期内最大年度同比确定')}${metric('最大年度同比增长率',num(m.pivot_growth_pct,2),'% · 研究整理值')}${metric(phases[0]?.label||'之前阶段',num(phases[0]?.mean,2),'亿元/年')}${metric(phases[1]?.label||'之后阶段',num(phases[1]?.mean,2),'亿元/年')}</div><div class="chart market-chart"><div class="chart-title">年度土地市场金额与三年后向移动平均</div>${marketLineSVG(series,year)}</div><details class="market-fold" data-market-fold="trend-growth"${foldOpen('trend-growth')?' open':''}><summary>年度同比增长率</summary><div class="chart market-chart"><div class="chart-title">年度同比增长率（%）</div>${marketBarSVG(series,year)}</div></details></div>
      <div class="market-dashboard-pane" data-market-pane="phase"${activeTab==='phase'?'':' hidden'}><h3>阶段年均金额比较</h3>${marketPhaseSVG(phases)}${marketPhaseTable(phases)}<p class="muted">${first??'—'}—${last??'—'} 年全市年度统计。阶段分界年按期内最大年度同比确定，用于描述阶段差异，不代表正式结构突变检验。</p><details class="market-fold" data-market-fold="phase-index"${foldOpen('phase-index')?' open':''}><summary>土地市场金额指数与GDP指数</summary><div class="chart market-chart"><div class="chart-title">统一基期指数（1999=100）</div>${marketIndexSVG(series,year)}</div></details></div>
      <div class="market-dashboard-pane" data-market-pane="economy"${activeTab==='economy'?'':' hidden'}><h3>经济结构背景</h3><div class="metric-grid">${metric('地区生产总值',num(rec.gdp_100m_cny,2),'亿元 · 当年价')}${metric('常住人口',num(rec.resident_population_10k,2),'万人')}${metric('第二产业占比',num(rec.secondary_share_pct,2),'%')}${metric('第三产业占比',num(rec.tertiary_share_pct,2),'%')}</div><div class="chart market-chart"><div class="chart-title">三次产业结构（占GDP比重）</div>${marketEconomySVG(records,year)}</div><p class="muted">经济指标用于同期背景描述，不说明土地市场金额的因果来源。</p><details class="market-fold" data-market-fold="economy-gdp"${foldOpen('economy-gdp')?' open':''}><summary>GDP年度趋势</summary><div class="chart market-chart"><div class="chart-title">GDP年度趋势（亿元，当年价）</div>${marketGDPTrendSVG(records,year)}</div></details></div>
      <details class="market-more" data-market-fold="more"${foldOpen('more')?' open':''}><summary>更多研究指标</summary><div class="metric-grid">${metric('土地市场金额指数',num(l.land_index,2),'1999=100')}${metric('GDP指数',num(l.gdp_index,2),'1999=100')}${metric('年度土地市场金额',num(l.land_grant_100m_cny,2),'亿元 · 名义金额')}${metric('同比增长',num(l.growth_pct,2),'%')}</div><div class="links">${links}</div></details></div>`;
}
function bindMarketDashboard(root,onYear){
    root.querySelectorAll('[data-market-tab]').forEach(button=>button.onclick=()=>{MARKET_UI.tab=button.dataset.marketTab;root.querySelectorAll('[data-market-tab]').forEach(x=>x.classList.toggle('active',x===button));root.querySelectorAll('[data-market-pane]').forEach(p=>p.hidden=p.dataset.marketPane!==MARKET_UI.tab)});
    root.querySelectorAll('details[data-market-fold]').forEach(el=>{const sync=()=>{MARKET_UI.folds[el.dataset.marketFold]=el.open};el.addEventListener('toggle',sync)});
    root.querySelectorAll('.market-year-select').forEach(select=>select.onchange=()=>onYear(Number(select.value)));
    root.querySelectorAll('[data-market-year]').forEach(rect=>rect.onclick=()=>onYear(Number(rect.dataset.marketYear)));
}
async function showHistory(){
    const selected=idx,y=catalog.years[selected],previous=selected===0?y-1:catalog.years[selected-1],r=history.land.find(x=>x.year===y),e=history.economy.find(x=>x.year===y),l=history.revenue.find(x=>x.year===y);
    const view=historyView;
    if(view==="trajectory"){
        // 重心迁移专题不显示土地利用栅格，只显示市域边界与区界
        trajectoryBase(true);
        updateTimeline(selected);title("");updateTicker(y);
        mapTitle("建设用地重心迁移 · 边界与区界",`深圳 · ${y}`,"实际观测");
        if(typeof TrajectoryController!=="undefined"){TrajectoryController.enter();TrajectoryController.syncFromApp(y)}
        renderTrajectoryPanel(y);bindHistorySubnav();return true
    }
    trajectoryBase(false);
    const ok=await renderMap(`maps/land_${y}.geojson`,"landuse",null,false);if(!ok||idx!==selected||mode!=="history"||historyView!==view)return false;updateTimeline(selected);
    title("");updateTicker(y);mapTitle("土地利用 · 实际观测",`深圳 · ${y}`,"实际观测");
    $("panel-content").innerHTML=historySubnav()+`<div class="metric-grid">${metric("建设用地面积",num(r.builtup_grid_area_common_km2),"km² · 整格估计")}${metric("净增建设用地",num(r.net_change_km2),"km² · 较上一期")}${metric("建设用地占比",num(r.builtup_pct_common_non_ocean,2),"% · 共同非海洋格网")}${metric("年均净变化",num(r.annualized_net_change_km2,2),"km²/年 · 较上一期")}</div>${chart(history.land,"builtup_grid_area_common_km2","建设用地面积",y,"#cf987d","(km²)")}<h3>城市发展历史节点</h3>${eventsForYear(selected).map(ev=>`<div class="event"><strong${Number(ev.bold)===0?' class="unbold"':''}>${esc(ev.event_date||ev.year)} · ${esc(ev.event_name)}</strong>${H01_EVENTS().includes(ev.event_id)?qm("H01"):""}</div>`).join("")||'<p>这一观测区间没有收录历史事件。</p>'}${note("事件对应上一实际观测年至当前观测年的区间。历史事件为背景解释，不能证明因果。")}`;
    if(view==="matrix")renderMatrixPanel();
    bindHistorySubnav();
    return true
}
function renderMarketPanel(){
    const m=researchSummary.market,available=(m.series||[]).map(r=>Number(r.year)),requested=marketYear??catalog.years[idx],y=available.includes(Number(requested))?Number(requested):(available[0]??requested);
    marketYear=y;
    captureMarketUI($("panel-content"));
    $("panel-content").innerHTML=marketDashboardHTML(m,{records:history.economy},y,{links:'<a href="/research/market_stages.csv" download>阶段统计CSV</a><a href="/research/market_series.csv" download>年度指标CSV</a>',timelineYear:catalog.years[idx]});
    bindMarketDashboard($("panel-content"),value=>{marketYear=value;renderMarketPanel();if(catalog.years.includes(value))linkMarketMap(value)});
    bindQm($("panel-content"));
}
async function showMarket(){
    const selected=idx,y=catalog.years[selected];const ok=await renderMap(`maps/land_${y}.geojson`,"landuse",null,false);if(!ok||idx!==selected||mode!=="market")return false;updateTimeline(selected);updateTicker(y);title("");
    mapTitle("土地市场 · 背景地图",`深圳 · ${y}`,"实际观测参照");marketYear=y;
    renderMarketPanel();return true
}
function normEventDate(ev){
    const d=String(ev.event_date||"");
    if(ev.date_precision==="year")return ev.year+"-01-01";
    if(ev.date_precision==="month")return d+"-01";
    return d;
}
function eventsForYear(idx){
    for(let i=idx;i>=0;i--){
        const y=catalog.years[i], previous=i===0?y-1:catalog.years[i-1];
        const evs=history.events.filter(ev=>Number(ev.year)>previous&&Number(ev.year)<=y).sort((a,b)=>Number(a.year)-Number(b.year)||normEventDate(a).localeCompare(normEventDate(b))||String(a.event_id).localeCompare(String(b.event_id)));
        if(evs.length)return evs;
    }
    return [];
}
function latestEvent(year){
    return history.events.filter(e=>Number(e.year)<=year).sort((a,b)=>Number(a.year)-Number(b.year)||normEventDate(a).localeCompare(normEventDate(b))||String(a.event_id).localeCompare(String(b.event_id))).at(-1);
}
function fitTicker(){
    const el=$("history-ticker");
    if(innerWidth<=720||el.hidden){el.style.width="";return}
    const cards=[...$("ticker-content").querySelectorAll(".ticker-card")];if(!cards.length)return;
    const mr=document.querySelector("main").getBoundingClientRect();
    const collapsed=document.body.classList.contains("panel-collapsed");
    const right=collapsed?innerWidth-8:$("panel").getBoundingClientRect().left-12;
    const left=mr.left+8, maxW=Math.max(180,right-left);
    cards.forEach(c=>{c.classList.add("nowrap");c.classList.remove("wrap")});
    el.style.width="max-content";
    const nat=el.getBoundingClientRect().width;
    if(nat<=maxW)el.style.width=nat+"px";
    else{cards.forEach(c=>{c.classList.remove("nowrap");c.classList.add("wrap")});el.style.width=maxW+"px"}
}
function alignTickerToMap(){
    const el=$("history-ticker"), main=document.querySelector("main"), id=document.querySelector("header .identity");
    if(!el||!main||!id)return;
    if(innerWidth<=720){el.style.left=el.style.top="";return}
    if(el.hidden)return;
    const mr=main.getBoundingClientRect(), ir=id.getBoundingClientRect(), r=el.getBoundingClientRect(), g=8;
    const collapsed=document.body.classList.contains("panel-collapsed");
    const right=collapsed?innerWidth-8:$("panel").getBoundingClientRect().left-12;
    const left=mr.left+8, lo=left+r.width/2, hi=right-r.width/2;
    const cx=hi<lo?(left+right)/2:Math.max(lo,Math.min(mr.left+mr.width/2,hi));
    const top=Math.max(g,Math.min(ir.top-mr.top,mr.height-r.height-g));
    el.style.left=cx+"px";el.style.top=top+"px";
}
function updateTicker(year){
    const el=$("history-ticker");
    if(!tickerOpen||!["history","market"].includes(mode)){el.hidden=true;return}
    const y=catalog.years[idx];
    const evs=eventsForYear(idx);
    if(!evs.length){el.hidden=true;return}
    el.hidden=false;alignTickerToMap();
    const sig=y+"|"+evs.map(e=>e.event_id).join(",");
    if(tickerEventSig===sig)return;
    const gen=playGeneration, old=[...$("ticker-content").querySelectorAll(".ticker-card")];
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    tickerEventSig=sig;
    const commit=()=>{
        if(gen!==playGeneration||!tickerOpen||el.hidden)return;
        $("ticker-content").innerHTML=evs.map(ev=>`<div class="ticker-card"><time>${esc(ev.event_date||ev.year)}</time><div class="ticker-body"><strong${Number(ev.bold)===0?' class="unbold"':''}>${esc(ev.event_name)}</strong></div></div>`).join("");
        fitTicker();alignTickerToMap();
    };
    if(old.length&&!reduced){old.forEach(c=>c.classList.add("is-exiting"));setTimeout(commit,180)}else commit();
}
function stopPlay(){
    playing=false;autoTrajectoryPlay=false;
    if(typeof TrajectoryController!=="undefined")TrajectoryController.pause();
    stopTrajectoryAnim();playGeneration++;clearTimeout(timer);timer=null;pendingWrap=false;setPlayButton(false)
}
// TrajectoryController 与 app.js 内部 let 状态的最小桥接
window.TrajectoryApp={
    setIdx:i=>{idx=i},
    setPlaying:v=>{playing=!!v;if(!v)autoTrajectoryPlay=false},
    setCameraInit:()=>{cameraInitialized=true;tilted=false},
    syncYear:y=>{updateTimeline(idx);updateTicker(y);mapTitle("建设用地重心迁移 · 边界与区界",`深圳 · ${y}`,"实际观测");renderTrajectoryPanel(y)}
};
function syncTickerToggle(){const t=$("ticker-toggle");if(!t)return;t.setAttribute("aria-pressed",tickerOpen?"true":"false");t.setAttribute("aria-label",tickerOpen?"隐藏历史节点窗":"显示历史节点窗")}
function closeTicker(){tickerOpen=false;tickerEventSig=null;$("history-ticker").hidden=true;syncTickerToggle()}
function openTicker(){tickerOpen=true;tickerEventSig=null;updateTicker(catalog.years[idx]);syncTickerToggle()}
function setTicker(open){open?openTicker():closeTicker()}
function setSignalPlayButton(on){const b=$("sig-auto");if(b){b.textContent=on?"Ⅱ":"▶";b.setAttribute("aria-label",on?"暂停手机信令播放":"自动播放手机信令")}}
function stopSignalPlay(){if(signalTimer){clearTimeout(signalTimer);signalTimer=null}setSignalPlayButton(false)}
function hideSignalTimeline(){stopSignalPlay();document.body.classList.remove("signal-timeline");const t=$("signal-timeline");if(t)t.hidden=true}
function clearSignalSnapshots(){
    signalSnapshotGeneration++;
    const old=new Set(signalSnapshotLayers.values());
    for(const l of old){try{if(viewer&&viewer.dataSources.contains(l))viewer.dataSources.remove(l,true)}catch(_){}}
    activeLayers=activeLayers.filter(l=>!old.has(l));
    signalSnapshotLayers.clear();signalSnapshotTasks.clear();
}
function ensureSignalSnapshotLayer(art){
    if(!viewer)return Promise.reject(Error("Cesium 未就绪"));
    if(signalSnapshotLayers.has(art.url))return Promise.resolve(signalSnapshotLayers.get(art.url));
    if(signalSnapshotTasks.has(art.url))return signalSnapshotTasks.get(art.url);
    const token=signalSnapshotGeneration;
    const task=(async()=>{
        const fc=await geo(art.url);
        if(token!==signalSnapshotGeneration||!viewer)throw Error("snapshot stale");
        const layer=await cesiumLayer(fc,"centers",true);
        if(token!==signalSnapshotGeneration||!viewer){try{if(viewer&&viewer.dataSources.contains(layer))viewer.dataSources.remove(layer,true)}catch(_){}throw Error("snapshot stale")}
        layer.show=false;
        if(!viewer.dataSources.contains(layer))await viewer.dataSources.add(layer);
        signalSnapshotLayers.set(art.url,layer);signalSnapshotTasks.delete(art.url);
        return layer;
    })().catch(e=>{if(token===signalSnapshotGeneration)signalSnapshotTasks.delete(art.url);throw e});
    signalSnapshotTasks.set(art.url,task);return task;
}
// Atomic day swap: the old observation layer stays visible while the new one is parsed/built,
// then both toggle in the same frame.  Cached days are reused, so slider/auto-play never rebuilds.
async function showSignalSnapshot(art,legendItems,title,isCurrent){
    if(!cesiumReady||!viewer){
        groupLegend=legendItems||[];groupLegendTitle=title||art.label;
        return renderMap("maps/boundary.geojson","group",art.url,false);
    }
    const layer=await ensureSignalSnapshotLayer(art);
    if(isCurrent&&!isCurrent())return false;
    if(!viewer.dataSources.contains(layer)){layer.show=false;await viewer.dataSources.add(layer)}
    if(isCurrent&&!isCurrent())return false;
    const cached=new Set(signalSnapshotLayers.values());
    for(const l of activeLayers){if(l!==layer&&!cached.has(l)){try{viewer.dataSources.remove(l,true)}catch(_){}}}
    for(const l of cached)l.show=(l===layer);
    layer.show=true;
    activeLayers=[layer];
    groupLegend=legendItems||[];groupLegendTitle=title||art.label;legend("group");
    if(boundaryLayer)boundaryLayer.show=showBoundary;
    if(districtLayer)districtLayer.show=showDistricts;
    $("fallback").hidden=true;$("map-state").textContent="CesiumJS · 手机信令实际观测";
    viewer.scene.requestRender();
    return true;
}
function preloadSignalSnapshots(arts,isCurrent){
    if(!arts||!arts.length)return;
    const gen=signalSnapshotGeneration;
    const run=async()=>{
        for(const a of arts){
            if(gen!==signalSnapshotGeneration||(isCurrent&&!isCurrent()))return;
            if(signalSnapshotLayers.has(a.url))continue;
            try{await ensureSignalSnapshotLayer(a)}catch(_){ if(gen!==signalSnapshotGeneration)return; }
            await new Promise(r=>setTimeout(r,90));
        }
    };
    setTimeout(run,650);
}
function updateTimeline(selected){
    $("ht-year-num").textContent=catalog.years[selected];$("slider-ht").value=selected;
    [...$("ht-dots").children].forEach((b,i)=>{b.classList.toggle("active",i===selected);b.setAttribute("aria-current",i===selected?"true":"false")})
}
function setYear(i){
    idx=Math.max(0,Math.min(catalog.years.length-1,i));
    if(mode==="market")return showMarket();
    // 连续执行模块：时间轴手动展开后，点击年份直接切换土地利用观测地图并联动土地市场图表，不跳出当前工作流
    if(mode==="workflow"&&document.body.classList.contains("timeline-open")){
        const y=catalog.years[idx];
        renderMap(`maps/land_${y}.geojson`,"landuse",null,false);
        updateTimeline(idx);updateTicker(y);
        mapTitle("土地利用 · 实际观测",`深圳 · ${y}`,"时间轴切换");
        if(workflowKind==="group-v7-market"&&typeof syncWorkflowMarketFromTimeline==="function")syncWorkflowMarketFromTimeline(y);
        return;
    }
    if(mode!=="history")return setMode("history");
    if(historyView==="trajectory"&&typeof TrajectoryController!=="undefined")TrajectoryController.jumpTo(idx);
    return showHistory()
}
function setMode(m){
    if(busy){toast("运行期间请等待本次任务结束");return}
    if(m==="composite"&&new URLSearchParams(location.search).get("explore")!=="1"){location.href="/composite.html";return}
    hideSignalTimeline();
    clearSignalSnapshots();
    if(mode==="workflow" && m!==mode)saveForm();
    if(!["history","market"].includes(m)||(autoTrajectoryPlay&&m!=="history"))stopPlay();
    if(typeof TrajectoryController!=="undefined")TrajectoryController.teardown();
    groupGeneration++;matrixGeneration++;mapToken++;
    const enteringRent=m==="rent"&&mode!=="rent";
    mode=m;document.body.dataset.mode=m;
    if(typeof mountAgentSubnav==="function")mountAgentSubnav(m);
    if(typeof hideAIConfigWarning==="function")hideAIConfigWarning();
    const scroller=document.querySelector(".panel-scroll"), scrollState=panelScrollState(scroller);
    if(scrollState.animation)cancelAnimationFrame(scrollState.animation);
    scrollState.animation=0;
    scroller.style.removeProperty("--workflow-scroll-tail");
    stopRentClusters();groupLegendTitle="";
    if(m!=="rent")removeRentKde();
    // 切换模块时先恢复标题区（租金三模块会再自行隐藏）。
    const _heading=$("panel-title")?.closest?.(".panel-heading");if(_heading)_heading.hidden=!$("panel-title").textContent.trim();
    // 区级边界仅租金格局默认开启，其它模块关闭（用户仍可用左侧开关手动改）。
    setDistrictsForMode(m==="rent");
    if(m!=="history"||historyView!=="trajectory")trajectoryBase(false);
    closeCommercialPoint();
    const locked=["rent","composite","agent","workflow","transfer"].includes(m);
    if(m!=="workflow")document.body.classList.remove("timeline-open");
    if(locked)$("history-ticker").hidden=true;
    document.querySelectorAll("#timeline button,#timeline input,#timeline select").forEach(el=>{if(!el.closest("#signal-timeline"))el.disabled=locked});
    // 连续执行下时间轴被手动展开时，年份控件恢复可用
    if(m==="workflow"&&document.body.classList.contains("timeline-open"))document.querySelectorAll("#timeline button,#timeline input,#timeline select").forEach(el=>{if(!el.closest("#signal-timeline"))el.disabled=false});
    document.querySelectorAll("#nav button").forEach(b=>b.classList.toggle("active",b.dataset.mode===(["workflow","transfer"].includes(m)?"agent":m)));
    if(m==="history"){trajPrevLonLat=null;return showHistory().then(ok=>{if(ok&&trajActive()&&!busy)startPlay(true)})}
    if(m==="market")return showMarket();
    if(m==="rent"){if(groupMode==="composite")groupMode="commercial";return showGroup(groupMode,{fit:enteringRent})}
    if(m==="composite")return showGroup("composite");
    if(m==="agent"){$("history-ticker").hidden=true;showMapAgent();refreshMapAgent();return}
    if(m==="workflow"){$("history-ticker").hidden=true;showWorkflow();refreshMapAgent();return}
    if(m==="transfer"){$("history-ticker").hidden=true;showTransfer();refreshMapAgent();return}
}
function regionOpts(sel,except){return catalog.regions.filter(r=>r.id!==except).map(r=>`<option value="${r.id}" ${r.id===sel?"selected":""}>${esc(r.label)}</option>`).join("")}
function stepsView(job){const events=job?.events||[];return `<div class="steps">${catalog.steps.map((s,i)=>{const ev=events.filter(e=>e.step===s).at(-1);const state=ev?.state||"pending";return `<div class="step ${state}"><span>${state==="success"?"✓":state==="error"?"!":state==="running"?"◌":String(i+1).padStart(2,"0")}</span><span>${esc(labels[s]||s)}</span><span class="state">${state==="success"?num(ev.elapsed_ms,2)+" ms":state==="error"?"失败":state==="running"?"执行中":"待执行"}</span></div>`}).join("")}</div>`}
/* 土地利用工作流产物下载链接：显示文件内容简写，download 属性保留英文文件名 */
const WORKFLOW_FILE_HINT={"change.geojson":"土地利用变化矢量","change.tif":"土地利用变化栅格","centroids.geojson":"中心迁移点位","transitions.csv":"土地利用转移矩阵","plan.json":"分析计划"};
function resultLinks(job){if(!job?.result)return "";const prefix=`/runs/${job.run_id}/`;return `<div class="links">${Object.entries(job.result.artifacts).map(([k,v])=>{const name=v.split("/").at(-1);return `<a href="${prefix+encodeURIComponent(v)}" download="${esc(name)}">${esc(WORKFLOW_FILE_HINT[name]??name)}</a>`}).join("")}<a href="${prefix}plan.json" download="plan.json">分析计划</a></div>`}
function resultSummary(job){if(!job?.result)return "";const s=job.result.stats;return `<div class="metric-grid">${metric("期初建设用地",num(s.start_km2),"km²")}${metric("期末建设用地",num(s.end_km2),"km²")}${metric("建设用地净增",num(s.net_km2),"km²")}${metric("重心迁移距离",num(job.result.centroids.shift_km,2),"km")}</div><p class="checks">质量校验 ${Object.values(job.result.checks).filter(Boolean).length}/${Object.keys(job.result.checks).length} 通过 · ${esc(job.result.valid_cells)} 个有效网格</p>${resultLinks(job)}<details><summary class="muted">数据口径与研究局限</summary>${(job.result.warnings||[]).map(note).join("")}</details>`}
function aiInterpretButtonHTML(job){
    if(!catalog?.ai_available||!job?.run_id)return "";
    return `<button type="button" class="primary full" data-ai-interpret="${esc(job.run_id)}">AI 辅助解读本次运行</button><p class="muted">AI 只读取真实运行结果（run_result）再解释，不会重新计算；解读基于本次运行 ID。</p>`;
}
function aiInterpretRun(runId){
    if(!runId)return;
    if(!catalog?.ai_available){showAIConfigWarning('进行 AI 解读');return}
    const q=`请解读运行 ${runId} 的结果：先调用 run_result 读取真实统计、质量校验与产物，再解释主要指标与边界；所有数字来自工具返回，并写出 run_id。`;
    mapAgent.draft=q;
    setMode('agent');
    let tries=0;
    const start=()=>{
        if(mode!=='agent')return;
        if(mapAgent.ready&&!mapAgent.running&&$('map-ai-send')&&!$('map-ai-send').disabled){startMapChat(false);return}
        if(tries++<40)setTimeout(start,250);
    };
    setTimeout(start,0);
}
function displayResult(job){if(!job?.result)return;const {years,region}=job.result;mapTitle("建设用地变化 · 运行结果",`${region.label} · ${years.join("–")}`,"实际运行结果");renderMap(`/runs/${job.run_id}/change.geojson`,"change",`/runs/${job.run_id}/centroids.geojson`,true)}
function saveForm(){if(!$('start-year'))return;form={start:Number($('start-year').value),end:Number($('end-year').value),region:$('region').value,question:$('question').value,mode:$('plan-mode').value}}
function errorHint(e){const m=String(e?.message||e||"未知错误");if(/401|authentication|invalid api key/i.test(m))return "API Key 无效或认证失败。请检查 engine/agent/.env。";if(/402|insufficient balance/i.test(m))return "DeepSeek 余额不足。请检查开放平台赠金或充值余额。";if(/429|rate limit/i.test(m))return "请求受限，请稍后重试。";if(/timeout|timed out|connection|failed to fetch/i.test(m))return "网络或服务连接异常。请检查后端服务、网络并重试。";return m.replace(/sk-[A-Za-z0-9_-]{8,}/g,"sk-[已隐藏]")}
function workflowControls(lock){['plan-mode','question','start-year','end-year','region','make-plan','demo-task'].forEach(id=>{if($(id))$(id).disabled=lock});if($('approve'))$('approve').disabled=lock}
function syncAIStatus(){const sel=$('plan-mode');if(!sel)return;const ai=sel.querySelector('option[value="ai"]');if(ai)ai.disabled=false;if(!catalog.ai_available&&sel.value==='ai'){showAIConfigWarning('使用 AI 参数规划');sel.value='local';saveForm();invalidatePlan()}}
function invalidatePlan(){const id=plan?.plan_id;saveForm();if(plan){plan=null;$('plan-slot').innerHTML=note("任务参数已修改，请重新制定并确认方案。");if(id)api('/api/plans/reject',{plan_id:id,reason:'用户修改了历史计划参数'}).catch(()=>{})}}
function showWorkflow(){
    if(typeof workflowKind!=="undefined"&&workflowKind.startsWith("group-v7-")){if(typeof showGroupV7==="function"){showGroupV7();return}}
    if(workflowKind==="rent-hotspots-v1"){showRentFlow(false);return}
    renderAIStatus();if(!catalog.ai_available&&form.mode==="ai")form.mode="local";
    $('panel-content').innerHTML=`<div class="form"><label>计划来源<select id="plan-mode"><option value="local" ${form.mode==="local"?"selected":""}>本地参数化流程（免 Key）</option><option value="ai" ${form.mode==="ai"?"selected":""} ${!catalog.ai_available?"disabled":""}>DeepSeek AI 参数规划</option></select></label><label>研究任务（AI 从文字提取；本地按表单执行）<textarea id="question">${esc(form.question)}</textarea></label><button id="demo-task" type="button" class="mini-action">填入异常年份演示（2011—2023 / 西部）</button><div class="two"><label>起始年份<input id="start-year" type="number" value="${form.start}" min="1980" max="2023"></label><label>结束年份<input id="end-year" type="number" value="${form.end}" min="1980" max="2023"></label></div><label>研究区域<select id="region">${regionOpts(form.region)}</select></label><button class="primary" id="make-plan" ${busy?"disabled":""}>1 / 制定并检查方案</button><p class="muted">AI 仅理解任务并提取年份、区域；两种模式都使用同一确定性计算流程，必须人工确认。实际观测年：${catalog.years.join('、')}。</p></div><div id="plan-slot" aria-live="polite"></div><div id="run-slot" aria-live="polite"></div>`;
    workflowSelector();syncAIStatus();$('make-plan').onclick=makePlan;
    ['plan-mode','question','start-year','end-year','region'].forEach(id=>$(id).addEventListener(id==='question'||id.endsWith('-year')?'input':'change',invalidatePlan));
    $('plan-mode').addEventListener('change',syncAIStatus);
    $('demo-task').onclick=()=>{$('question').value='分析2011—2023年深圳西部样区建设用地变化，计算重心迁移和地类转移，并校验输出。';$('start-year').value=2011;$('end-year').value=2023;$('region').value='west';invalidatePlan()};
    if(plan)renderPlan();
    if(sourceJob)renderJob(sourceJob,'run-slot');
    if(sourceJob?.state==='success')displayResult(sourceJob);else{mapTitle('连续执行 · 实验任务','工作流实验','等待运行');renderMap(`maps/land_${catalog.years[idx]}.geojson`,'landuse',null,false)}
}
function renderPlan(update){
    if(!plan)return;
    const originText=planOriginText(plan);
    $('plan-slot').innerHTML=`<div class="plan"><small>方案待确认</small><h3>2 / 人工确认分析方案</h3>${(plan.corrections||[]).map(c=>note(`${c.requested}年 → 建议${c.suggested}年。${c.reason||'确认后才使用建议年份。'}`)).join('')}${plan.extraction_note?`<p>模型提取说明：${esc(plan.extraction_note)}</p>`:''}${planPreviewHTML(plan,"land-change-v1",{origin:originText})}</div>`;
    $('plan-confirm').onclick=runSource;
    $('plan-back').onclick=()=>{const id=plan?.plan_id;plan=null;$('plan-slot').innerHTML='';if(id)api('/api/plans/reject',{plan_id:id,reason:'用户返回修改历史计划参数'}).catch(()=>{})};
    if(update)scrollLatestWorkflowContent($('plan-slot'),update);
}
async function makePlan(){
    if(busy)return;
    const update=beginWorkflowPanelUpdate();
    const slot=$('plan-slot');
    saveForm();plan=null;
    const invalid=!Number.isInteger(form.start)||!Number.isInteger(form.end)||!$('start-year').value||!$('end-year').value||form.start>=form.end;
    const message=invalid?'请输入有效整数年份，起始年必须小于结束年。':
        form.mode==='ai'&&!form.question.trim()?'AI 模式需要输入研究任务。':'';
    if(message){slot.innerHTML=note(message);scrollLatestWorkflowContent(slot,update);return}
    busy=true;workflowControls(true);$('plan-slot').textContent='正在生成并校验计划…';
    try{plan=await api('/api/plan',{mode:form.mode,start_year:form.start,end_year:form.end,region_id:form.region,question:form.question});busy=false;renderPlan(update)}catch(e){$('plan-slot').innerHTML=note(errorHint(e));scrollLatestWorkflowContent($('plan-slot'),update);toast(errorHint(e))}finally{busy=false;workflowControls(false)}
}
function renderJob(job,slot,follow=false){
    const el=$(slot);if(!el)return;
    const progressKey=job.run_id+":"+job.state+":"+(job.events?.length||0);
    if(el.dataset.progressKey===progressKey)return;
    const old=el.innerHTML,st={running:"执行中",success:"成功",error:"失败"}[job.state]||job.state,p=job.plan||{};
    el.innerHTML=`<h3>3 / 最近一次真实工具执行</h3><p>任务编号：${esc(job.run_id.slice(0,10))} · ${esc(st)} · ${esc(p.start_year??"")}—${esc(p.end_year??"")} · ${esc(catalog.regions.find(r=>r.id===p.region_id)?.label||p.region_id||"")}</p>${stepsView(job)}${job.state==="error"?note(errorHint(job.message||"执行失败")):""}${resultSummary(job)}${job.events?.length?`<details><summary class="muted">查看实际输入、输出及耗时</summary><pre class="workflow-trace">${esc(JSON.stringify(job.events,null,2))}</pre></details>`:""}${job.state==="success"?'<button id="go-transfer" class="primary full">使用本次成功任务 → 迁移复用</button>':""}`;
    el.dataset.progressKey=progressKey;
    if($("go-transfer"))$("go-transfer").onclick=()=>setMode("transfer");
    const passed=job.state==="success"&&job.result&&Object.values(job.result.checks||{}).every(Boolean);
    if(passed){
        el.insertAdjacentHTML("beforeend",aiInterpretButtonHTML(job));
        el.insertAdjacentHTML("beforeend",nextStepHTML("land-change-v1",{run_id:job.run_id}));
        bindNextStep(el.lastElementChild,{run_id:job.run_id});
    }
    if(follow&&old!==el.innerHTML)scrollLatestWorkflowContent(el.querySelector(".metric-grid")||el);
}
async function poll(rid,onUpdate){const deadline=Date.now()+120000;while(Date.now()<deadline){const job=await api(`/api/runs/${rid}`);onUpdate(job);if(job.state!=="running")return job;await new Promise(r=>setTimeout(r,250))}throw Error("等待运行状态超时，后台任务未必失败；运行ID："+rid)}
async function runSource(){
    if(!plan||busy)return;busy=true;targetJob=null;workflowControls(true);$('run-slot').textContent='正在提交已确认的方案…';
    try{const {run_id}=await api('/api/runs',{plan_id:plan.plan_id,confirmed:true});sourceJob=await poll(run_id,j=>{sourceJob=j;renderJob(j,'run-slot',true)});if(sourceJob.state==='success'){displayResult(sourceJob);toast('连续执行已完成')}else toast('运行失败，请查看日志')}
    catch(e){
        const msg=errorHint(e);
        const slot=$('run-slot');delete slot.dataset.progressKey;slot.innerHTML=note(msg);
        if(/计划|失效|确认/.test(msg)){plan=null;$('plan-slot').innerHTML='';slot.insertAdjacentHTML('beforeend',note('原研究计划已失效或不存在（可能因修改参数、超过 30 分钟有效期或服务重启）。请回到上方重新生成研究计划后再执行。'))}
        else if(sourceJob){renderJob(sourceJob,'run-slot');slot.insertAdjacentHTML('afterbegin',note('本次请求异常：'+msg+'；下方为上次取得的运行状态。'))}
        scrollLatestWorkflowContent(slot);toast(msg)}finally{busy=false;workflowControls(false)}
}
function showTransfer(){
    if(typeof workflowKind!=="undefined"&&workflowKind.startsWith("group-v7-")){workflowKind="rent-hotspots-v1";showRentFlow(true);return}
    if(workflowKind==="rent-hotspots-v1"){showRentFlow(true);return}
    renderAIStatus();
    if(!sourceJob?.result||sourceJob.state!=='success'){
        // 页面内存无基准时，从持久化成功运行列表恢复（刷新/重启后仍可用）
        api('/api/baselines?pipeline=land-change-v1').then(baselines=>{
            if(sourceJob?.result&&sourceJob.state==='success')return;
            if(baselines.length){
                $('panel-content').innerHTML=`<div class="form"><label>选择基准运行（历史成功任务，页面刷新与服务重启后仍可用）<select id="baseline-run">${baselines.map(b=>`<option value="${esc(b.run_id)}">${esc(b.run_id.slice(0,10))} · ${esc(b.plan?.start_year??'')}—${esc(b.plan?.end_year??'')} · ${esc(catalog.regions.find(r=>r.id===b.plan?.region_id)?.label||b.plan?.region_id||'')}</option>`).join('')}</select></label><button id="load-baseline" class="primary">载入基准并配置迁移</button></div>${note('迁移仅更换区域掩膜，同一引擎重新计算真实栅格；本地执行不需要 Key。')}`;
                workflowSelector();
                $('load-baseline').onclick=async()=>{try{sourceJob=await api('/api/runs/'+$('baseline-run').value);if(sourceJob.state!=='success')throw Error('该运行未成功，请选择其他基准');toast('基准已载入');showTransfer()}catch(e){toast(errorHint(e))}};
                return;
            }
            $('panel-content').innerHTML=`<p>请先在本大屏完成一次成功的连续执行。推荐基准为西部样区，2000—2023年。</p><button id="go-run" class="primary full">前往连续执行</button>${note('迁移仅更换区域掩膜，同一引擎重新计算真实栅格；请保留当前大屏标签页，不要刷新或重启后端。')}`;workflowSelector();$('go-run').onclick=()=>setMode('workflow');
        }).catch(()=>{});
        return;
    }
    const s=sourceJob.result;const defaultTarget=s.region.id==='east'?'west':'east';
    $('panel-content').innerHTML=`<p class="muted">① 选择基准 → ② 调整条件 → ③ 核对计划 → ④ 执行复算</p><div class="plan"><small>基准任务 / 已完成</small><p>${esc(s.region.label)} · ${s.years.join('—')}</p><p class="muted">基准运行编号：${esc(sourceJob.run_id.slice(0,10))}</p></div><div class="form"><label>目标研究区域<select id="target-region">${regionOpts(transferPlan?.migration?.differences?.region_id?.after||targetJob?.plan?.region_id||defaultTarget,s.region.id)}</select></label><div id="land-transfer-preview" aria-live="polite"></div><details class="rent-advanced" ${transferPlan?.origin?.startsWith('deepseek')?'open':''}><summary>AI 迁移建议（可选，只建议目标区域）</summary><textarea id="transfer-ai-question" rows="2" placeholder="例如：把西部样区的方案迁移到东部样区对比"></textarea><button type="button" id="transfer-ai-suggest" class="mini-action">生成迁移建议</button><p class="muted">AI 只建议目标区域，不会确认或执行；建议仍由真实迁移计划校验。</p></details><button id="transfer-run" class="primary">核对迁移方案</button></div>${note('规则样区不是现行行政区。保留原任务年份、数据集、建设用地编码与核心引擎，仅改变区域掩膜。确认前先核对计划与参数差异。')}<div id="transfer-plan" aria-live="polite"></div><div id="transfer-result" aria-live="polite"></div>`;
    const updateLandPreview=()=>{
        const trg=catalog.regions.find(r=>r.id===$('target-region')?.value);
        const box=$('land-transfer-preview');if(!box||!trg)return;
        box.innerHTML=`<section class="plan"><strong>迁移条件预览</strong><table class="transfer-table"><tbody><tr><td>研究区域</td><td>${esc(s.region.label)} → <strong>${esc(trg.label)}</strong></td></tr><tr><td>观测年份</td><td>${esc(s.years.join('—'))}（保持）</td></tr><tr><td>研究条件</td><td>仅更换区域掩膜，其他参数保持一致</td></tr></tbody></table></section>`;
    };
    $('target-region').onchange=()=>{if(targetJob&&targetJob.transfer_from!==sourceJob.run_id)$('transfer-result').innerHTML=note(`下方成果仍属于此前运行 ${targetJob.run_id.slice(0,8)}，本次条件修改尚未生成新结果。`);updateLandPreview()};
    updateLandPreview();
    workflowSelector();$('transfer-run').onclick=prepareTransferPlan;
    const aiBtn=$('transfer-ai-suggest');if(aiBtn){aiBtn.disabled=!catalog.ai_available;aiBtn.title=catalog.ai_available?'':'未配置模型 Key，使用本地迁移计划';aiBtn.onclick=()=>suggestTransfer();}
    if(transferPlan)renderTransferPlan(transferPlan);
    displayResult(targetJob?.result?targetJob:sourceJob);renderTransfer()
}
function renderTransferPlan(p){
    const slot=$('transfer-plan');if(!slot||!p)return;
    slot.innerHTML=`<div class="plan"><h3>迁移方案待确认</h3>${planPreviewHTML(p,"land-change-v1",{origin:planOriginText(p)})}</div>`;
    const back=$('plan-back'),confirm=$('plan-confirm');
    if(confirm)confirm.onclick=()=>runTransferPlan(p);
    if(back)back.onclick=()=>{api('/api/plans/reject',{plan_id:p.plan_id,reason:'用户返回修改历史迁移目标'}).catch(()=>{});transferPlan=null;slot.innerHTML='';};
}
async function prepareTransferPlan(){
    if(busy||!sourceJob?.result||sourceJob.state!=='success')return;
    busy=true;const b=$('transfer-run'),sel=$('target-region');b.disabled=true;sel.disabled=true;
    const slot=$('transfer-plan');slot.textContent='正在生成并校验迁移计划…';
    try{
        const p=await api('/api/transfer',{source_run_id:sourceJob.run_id,region_id:sel.value});
        transferPlan=p;renderTransferPlan(p);scrollLatestWorkflowContent(slot);
    }catch(e){slot.innerHTML=note(errorHint(e));scrollLatestWorkflowContent(slot);toast(errorHint(e))}
    finally{busy=false;if($('transfer-run'))$('transfer-run').disabled=false;if($('target-region'))$('target-region').disabled=false}
}
async function suggestTransfer(){
    if(busy||!sourceJob?.result)return;
    const q=($('transfer-ai-question')?.value||'').trim();if(!q){toast('请填写迁移任务描述');return}
    if(!catalog.ai_available){toast('未配置模型 Key，请使用本地迁移计划');return}
    busy=true;const btn=$('transfer-ai-suggest'),sel=$('target-region');if(btn)btn.disabled=true;if(sel)sel.disabled=true;
    const slot=$('transfer-plan');slot.textContent='正在请求 AI 迁移建议并校验…';
    try{
        const p=await api('/api/transfer',{source_run_id:sourceJob.run_id,region_id:sel.value,ai:true,question:q});
        transferPlan=p;
        const target=p.migration?.differences?.region_id?.after;
        if(target&&sel)sel.value=target;
        renderTransferPlan(p);scrollLatestWorkflowContent(slot);
    }catch(e){slot.innerHTML=note(errorHint(e));scrollLatestWorkflowContent(slot);toast(errorHint(e))}
    finally{busy=false;if($('transfer-ai-suggest'))$('transfer-ai-suggest').disabled=!catalog.ai_available;if($('target-region'))$('target-region').disabled=false}
}
async function runTransferPlan(p){
    if(busy||!p||!sourceJob?.result)return;
    busy=true;const b=$('transfer-run'),sel=$('target-region');if(b)b.disabled=true;if(sel)sel.disabled=true;targetJob=null;$('transfer-result').textContent='正在启动迁移任务…';
    try{const rid=(await api('/api/runs',{plan_id:p.plan_id,confirmed:true})).run_id;transferPlan=null;$('transfer-plan').innerHTML='';targetJob=await poll(rid,j=>{targetJob=j;renderTransfer(true)});if(targetJob.state==='success'){displayResult(targetJob);toast('迁移计算完成')}else toast('迁移运行失败')}
    catch(e){$('transfer-result').innerHTML=note(errorHint(e));scrollLatestWorkflowContent($('transfer-result'));toast(errorHint(e))}
    finally{busy=false;if(b)b.disabled=false;if(sel)sel.disabled=false}
}
function renderTransfer(follow=false){
    const el=$('transfer-result');if(!el)return;
    const previous=el.innerHTML;
    if(!targetJob){el.innerHTML='<p>等待目标运行。</p>';return}
    if(!targetJob.result){
        el.innerHTML=stepsView(targetJob)+(targetJob.state==='error'?note(errorHint(targetJob.message)):'');
        if(follow&&previous!==el.innerHTML)scrollLatestWorkflowContent(el);
        return;
    }
    const a=sourceJob.result,b=targetJob.result;const same=a.engine_signature===b.engine_signature&&a.pipeline===b.pipeline&&JSON.stringify(a.years)===JSON.stringify(b.years)&&a.dataset_id===b.dataset_id&&a.region.id!==b.region.id;const passed=Object.values(a.checks).every(Boolean)&&Object.values(b.checks).every(Boolean);
    el.innerHTML=`<h3>运行对照 / 迁移证据</h3><table class="transfer-table"><tr><th>指标</th><th>${esc(a.region.label)}</th><th>${esc(b.region.label)}</th></tr>${[['有效网格数',a.valid_cells,b.valid_cells],['期初面积 (km²)',a.stats.start_km2,b.stats.start_km2],['期末面积 (km²)',a.stats.end_km2,b.stats.end_km2],['净增面积 (km²)',a.stats.net_km2,b.stats.net_km2],['重心迁移 (km)',a.centroids.shift_km,b.centroids.shift_km]].map(r=>`<tr><td>${r[0]}</td><td>${num(r[1],2)}</td><td>${num(r[2],2)}</td></tr>`).join('')}</table><p class="${same&&passed?'checks':'note'}">${same?'同引擎、同流程、同年份、同数据集标识；区域不同 ✓':'参数一致性检查未通过'} · 两次质量校验 ${passed?'通过':'失败'}</p><div class="row"><button id="show-source">查看基准地图</button><button id="show-target">查看迁移地图</button></div>${stepsView(targetJob)}<h3>迁移成果</h3>${resultLinks(targetJob)}<h3>基准成果</h3>${resultLinks(sourceJob)}<p class="muted">基准运行ID ${esc(sourceJob.run_id.slice(0,10))} · 迁移运行ID ${esc(targetJob.run_id.slice(0,10))}</p>`;
    $('show-source').onclick=()=>displayResult(sourceJob);$('show-target').onclick=()=>displayResult(targetJob);
    if(follow&&previous!==el.innerHTML)scrollLatestWorkflowContent(el);
}
async function init(){
    panelScrollState(document.querySelector(".panel-scroll"));
    try{
        const _qs=new URLSearchParams(location.search),_embedMode=_qs.get("embed")==="1",_qm=_qs.get("mode"),_fastComposite=_embedMode&&_qm==="composite";
        if(_embedMode)document.body.classList.add("embed");
        [catalog,history,display,researchSummary]=await Promise.all([api("/api/catalog"),api("/api/history"),api("/maps/display.json"),api("/api/research/summary")]);
        qualityIssues=(await geo("research/data_quality_issues.json").catch(()=>null))?.issues||[];
        idx=0;document.body.dataset.mode="history";
        const border=await geo("maps/boundary.geojson"),bb=bbox(border);
        if(_fastComposite){studyBounds=bb}
        else{const land=await geo(`maps/land_${catalog.years[idx]}.geojson`),lb=bbox(land);studyBounds=[Math.min(bb[0],lb[0]),Math.min(bb[1],lb[1]),Math.max(bb[2],lb[2]),Math.max(bb[3],lb[3])]}
        $("ht-dots").innerHTML=catalog.years.map((y,i)=>`<button data-i="${i}" aria-label="${y}年">${y}</button>`).join("");
        $("ht-dots").onclick=e=>{const b=e.target.closest("button");if(b&&!busy){stopPlay();setYear(Number(b.dataset.i))}};
        $("slider-ht").max=catalog.years.length-1;$("slider-ht").oninput=e=>{if(!busy){stopPlay();setYear(Number(e.target.value))}};
        $("btn-ht-prev").onclick=()=>{if(!busy){stopPlay();setYear(idx-1)}};$("btn-ht-next").onclick=()=>{if(!busy){stopPlay();setYear(idx+1)}};
        // 连续执行模块：点击收起态 ◷ 图标展开时间轴，点击时间轴空白处收起（控件点击不触发）
        $("timeline").addEventListener("click",e=>{
            if(mode!=="workflow"||busy)return;
            if(e.target.closest("button,input,select,#signal-timeline"))return;
            const open=document.body.classList.toggle("timeline-open");
            document.querySelectorAll("#timeline button,#timeline input,#timeline select").forEach(el=>{if(!el.closest("#signal-timeline"))el.disabled=!open});
            if(!open)stopPlay();
            toast(open?"时间轴已展开：点击年份切换土地利用观测地图并联动土地市场图表；点击时间轴空白处收起":"时间轴已收起");
        });
        // 连续执行模块：时间轴展开后就地播放土地利用观测地图，不再跳出当前工作流
        $("btn-ht-auto").onclick=async()=>{if(busy)return;if(playing){stopPlay();return}if(mode==="workflow"){if(!document.body.classList.contains("timeline-open"))return}else if(!["history","market"].includes(mode)){await setMode("history")}startPlay()};
        $("play-speed").onchange=e=>{playSpeed=Number(e.target.value);if(playing&&timer)scheduleAdvance(playGeneration)};
        $("nav").onclick=e=>{const b=e.target.closest("button");if(b)setMode(b.dataset.mode)};
        document.addEventListener("click",e=>{const b=e.target.closest("[data-ai-interpret]");if(b){e.preventDefault();aiInterpretRun(b.dataset.aiInterpret)}});
        $("home").onclick=()=>{closeCommercialPoint();refit()};
        bindRentClusterMap();
        const fallback=$("fallback");
        fallback.addEventListener("pointermove",e=>hoverCommercialPoint(commercialPointAt(e.target),e.clientX,e.clientY));
        fallback.addEventListener("pointerleave",leaveCommercialPoint);
        fallback.addEventListener("wheel",()=>{closeCommercialPoint();if(typeof TrajectoryController!=="undefined")TrajectoryController.markUserMoved()},{passive:true});
        fallback.addEventListener("click",e=>openCommercialPoint(commercialPointAt(e.target),e.clientX,e.clientY));
        $("commercial-point-close").addEventListener("click",closeCommercialPoint);
        document.addEventListener("keydown",e=>{if(e.key==="Escape"){closeCommercialPoint();$("rent-cluster-list").hidden=true}});
        $("tilt").onclick=()=>{if(typeof composite3DHandler==="function"){composite3DHandler();return}if(!viewer){toast("倾斜视角需要Cesium/WebGL");return}if(!lastMap)return;if(tilted){renderMap(lastMap.url,lastMap.kind,lastMap.centroidUrl,true);return}geo(lastMap.url).then(fc=>{const b=bbox(fc);const center=Cesium.Cartesian3.fromDegrees((b[0]+b[2])/2,(b[1]+b[3])/2);const range=Math.max(35000,Math.max(b[2]-b[0],b[3]-b[1])*150000);viewer.camera.lookAt(center,new Cesium.HeadingPitchRange(0,Cesium.Math.toRadians(-55),range));viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);tilted=true;viewer.scene.requestRender()}).catch(e=>toast(e.message))};
        const boundaryMenu=$("boundary-menu");
        $("boundary").onclick=e=>{e.stopPropagation();const open=boundaryMenu.hidden;boundaryMenu.hidden=!open;$("boundary").setAttribute("aria-expanded",String(open))};
        document.addEventListener("click",e=>{if(!boundaryMenu.hidden&&!e.target.closest(".rail-item")){boundaryMenu.hidden=true;$("boundary").setAttribute("aria-expanded","false")}});
        $("bd-city").onclick=()=>{showBoundary=!showBoundary;applyBoundary()};
        $("bd-district").onclick=()=>{if(!cesiumReady||!districtLayer){toast("区级边界需要 Cesium/WebGL");return}showDistricts=!showDistricts;applyBoundary()};
        $("legend-toggle").onclick=()=>{showLegend=!showLegend;$("legend").style.display=showLegend&&$("legend").children.length?"grid":"none";$("legend-toggle").setAttribute("aria-pressed",String(showLegend))};
        $("ticker-close").onclick=closeTicker;
        $("ticker-toggle").onclick=()=>setTicker(!tickerOpen);
        const togglePanel=(collapse)=>{document.body.classList.toggle("panel-collapsed",collapse);$("panel-toggle").setAttribute("aria-pressed",String(!collapse));requestAnimationFrame(()=>{fitTicker();refit();alignTickerToMap()})};$("panel-close").onclick=()=>togglePanel(true);$("panel-toggle").onclick=()=>togglePanel(!document.body.classList.contains("panel-collapsed"));$("panel-toggle").setAttribute("aria-pressed","true");syncBoundaryUI();syncTickerToggle();if(_fastComposite)initCesium();else{await setYear(idx);preloadFrames();initCesium()}let resizeTimer;window.addEventListener("resize",()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{fitTicker();refit();alignTickerToMap()},100)});document.fonts?.ready?.then(()=>{fitTicker();alignTickerToMap()});if(_qm&&["rent","market","composite","agent"].includes(_qm))await setMode(_qm);
    }catch(e){$("engine").textContent="初始化失败";$("panel-content").innerHTML=note(e.message);toast(e.message)}
}

function historySubnav(){
    return `<div class="research-tabs">${[["overview","时序总览"],["trajectory","重心迁移"],["matrix","转移矩阵"]].map(([v,t])=>`<button data-hview="${v}" class="${v===historyView?"active":""}">${t}</button>`).join("")}</div>`;
}
function bindHistorySubnav(){
    document.querySelectorAll("[data-hview]").forEach(b=>b.onclick=()=>{
        stopPlay();historyView=b.dataset.hview;matrixGeneration++;trajPrevLonLat=null;
        if(historyView!=="trajectory"&&typeof TrajectoryController!=="undefined")TrajectoryController.teardown();
        showHistory().then(ok=>{if(ok&&trajActive()&&!busy)startPlay(true)});
    });
    bindTrajViewButtons();
}
function bindTrajViewButtons(){
    const box=$("traj-view-buttons");if(!box||box.dataset.bound==="1")return;
    box.dataset.bound="1";
    box.onclick=e=>{const b=e.target.closest("button[data-traj-view]");if(b&&typeof TrajectoryController!=="undefined")TrajectoryController.setView(b.dataset.trajView)};
}
function trajectorySvg(rows,y){
    const W=320,H=245,L=40,T=18,B=35,R=15;
    const xs=rows.map(r=>r.dx_km),ys=rows.map(r=>r.dy_km),loX=Math.floor(Math.min(...xs)),hiX=Math.ceil(Math.max(...xs)),loY=Math.floor(Math.min(...ys)),hiY=Math.ceil(Math.max(...ys));
    const scale=Math.min((W-L-R)/(hiX-loX||1),(H-T-B)/(hiY-loY||1)),x=v=>L+(v-loX)*scale,yf=v=>H-B-(v-loY)*scale;
    let grid="";
    for(let i=loX;i<=hiX;i++)grid+=`<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H-B}" stroke="#708883" opacity=".22"/><text x="${x(i)}" y="${H-B+14}" text-anchor="middle">${i}</text>`;
    for(let i=loY;i<=hiY;i++)grid+=`<line x1="${L}" x2="${W-R}" y1="${yf(i)}" y2="${yf(i)}" stroke="#708883" opacity=".22"/><text x="${L-7}" y="${yf(i)+3}" text-anchor="end">${i}</text>`;
    const path=rows.map((r,i)=>`${i?"L":"M"}${x(r.dx_km).toFixed(1)},${yf(r.dy_km).toFixed(1)}`).join(" ");
    const played=rows.filter(r=>r.year<=y).map((r,i)=>`${i?"L":"M"}${x(r.dx_km).toFixed(1)},${yf(r.dy_km).toFixed(1)}`).join(" ");
    const keys=[1980,1990,2000,2005,2023];
    return `<div class="chart"><div class="chart-title">重心相对位移（km）</div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="建设用地重心相对位移图" fill="#b6c7c1" font-size="9">${grid}<path d="${path}" fill="none" stroke="#547184" stroke-width="1.3" stroke-opacity=".6" stroke-dasharray="4 4"/>${played?`<path d="${played}" fill="none" stroke="#E9C68D" stroke-width="2.6"/>`:""}${rows.map((r,i)=>`<circle cx="${x(r.dx_km).toFixed(1)}" cy="${yf(r.dy_km).toFixed(1)}" r="${r.year===y?4.5:2.6}" fill="${r.year===y?"#6BE3E8":r.year<=y?"#E9C68D":"#547184"}"><title>${r.year} · ${num(r.dx_km,2)}, ${num(r.dy_km,2)} km · 较上期 ${num(r.step_km,2)} km</title></circle>${keys.includes(r.year)&&r.year<=y?`<text x="${x(r.dx_km)+(i===4?-9:5)}" y="${yf(r.dy_km)+(i===2?14:-8)}" text-anchor="${i===4?"end":"start"}">${r.year}</text>`:""}`).join("")}<text x="${W/2}" y="${H-3}" text-anchor="middle">投影 X 方向 (km)</text><text transform="translate(11 ${H/2}) rotate(-90)" text-anchor="middle">投影 Y 方向 (km)</text></svg></div>`;
}
function renderTrajectoryPanel(y){
    const t=researchSummary.centroids, row=t.records.find(r=>r.year===y);
    const d=Math.hypot(row.dx_km,row.dy_km);
    const sIds=["S03","S04","S06"];if(y===1980)sIds.push("S01");if([2013,2015].includes(y))sIds.push("S02");
    const vm=window.TrajectoryController?.state().viewMode||"closeup";
    const help=qmText("S03;S04;S06","重心以共同有效格网内的建设用地像元计算，坐标为真实观测值；播放过渡仅作视觉插值，不代表真实观测重心。全市视图与重心特写仅改变相机视野，不改变数据与坐标。");
    $("panel-content").innerHTML=historySubnav()
      +`<div id="traj-view-buttons" class="traj-view-buttons" role="group" aria-label="重心地图视角"><button type="button" data-traj-view="city" class="${vm==="city"?"active":""}">全市视图</button><button type="button" data-traj-view="closeup" class="${vm==="closeup"?"active":""}">重心特写</button></div>`
      +`<div id="traj-motion-note" class="traj-motion-note" hidden></div>`
      +`<div class="research-lead">建设用地几何重心 · 12期实际观测${qm(sIds.join(";"),null)}${help}</div>`
      +`<div class="metric-grid">${metric("首尾净位移",num(t.net_km,2),"km · 1980—2023")}${metric("累计轨迹长度",num(t.path_km,2),"km · 11个观测间隔")}${metric(`${y}年距1980年`,num(d,2),"km · 直线位移")}${metric("较上一观测期",num(row.step_km,2),"km")}</div>`
      +trajectorySvg(t.records,y)
      +`<p class="muted">早期建设空间重心迁移明显，2005年后总体趋于稳定。关键年份标注于地图，悬停真实节点可查看各期数据。</p>`
      +`<details><summary>查看12期重心坐标及距离</summary><div class="research-table-scroll"><table class="research-table"><thead><tr><th>年份</th><th>经度</th><th>纬度</th><th>上期位移 km</th></tr></thead><tbody>${t.records.map(r=>`<tr class="${r.year===y?"selected-row":""}"><td>${r.year}</td><td>${num(r.lon,5)}</td><td>${num(r.lat,5)}</td><td>${num(r.step_km,3)}</td></tr>`).join("")}</tbody></table></div></details>`
      +`<div class="links"><a href="/research/centroids.csv" download>下载重心CSV</a><a href="/research/centroids.geojson" download>下载轨迹GeoJSON</a></div>`;
    bindQm($("panel-content"));bindTrajViewButtons();
}
function matrixTable(m){
    const labels=m.labels.map(l=>l.replace("用地","")),mx=Math.max(...m.matrix.flat(),1);
    return `<div class="research-table-scroll"><table class="matrix-table"><thead><tr><th>期初↓期末→</th>${labels.map(l=>`<th>${esc(l)}</th>`).join("")}</tr></thead><tbody>${m.matrix.map((r,i)=>`<tr><th>${esc(labels[i])}</th>${r.map((v,j)=>`<td style="background:${v===0?"transparent":j===4&&i!==4?`rgba(207,152,125,${.18+.58*Math.sqrt(v/mx)})`:`rgba(110,165,146,${.12+.56*Math.sqrt(v/mx)})`}" title="${esc(m.labels[i])}→${esc(m.labels[j])} ${v} km²">${v===0?"–":num(v,1)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function matrixResult(m){
    const sIds=["S03","S05"];if(m.years.includes(1980))sIds.push("S01");if(m.years.some(y=>[2013,2015].includes(y)))sIds.push("S02");
    return `<div class="metric-grid">${metric("新增建设用地",num(m.gain_km2),"km²")}${metric("转出建设用地",num(m.loss_km2),"km²")}${metric("净增面积",num(m.net_km2),"km²")}${metric("共同有效格网",num(m.total_km2),"km²")}</div><div class="research-lead">${m.years.join("—")} · 土地利用转移矩阵（km²）${qm(sIds.join(";"))}</div>${matrixTable(m)}<h3>新增建设用地来源</h3>${m.gain_km2?m.gain_sources.filter(r=>r.area_km2>0).sort((a,b)=>b.area_km2-a.area_km2).map(r=>`<div class="source-bar"><span>${esc(r.label)}</span><div><i style="width:${r.share_pct}%;background:${r.color}"></i></div><b>${num(r.area_km2)} km²</b></div>`).join(""):"<p>所选两期之间没有新增建设用地。</p>"}<p class="checks">面积、行列边际与净增恒等式 ${Object.values(m.checks).filter(Boolean).length}/${Object.keys(m.checks).length} 通过</p><div class="links"><a id="matrix-download" href="#">下载当前矩阵CSV</a></div>`;
}
function bindMatrixDownload(m){
    const el=$("matrix-download");if(!el)return;
    const csv=["期初/期末,"+m.labels.join(",")+",合计",...m.matrix.map((r,i)=>m.labels[i]+","+r.join(",")+","+m.row_totals[i]),"合计,"+m.column_totals.join(",")+","+m.total_km2].join("\n");
    el.onclick=e=>{e.preventDefault();const u=URL.createObjectURL(new Blob(["\ufeff"+csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=u;a.download=`transition_${m.years.join("_")}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)};
}
function renderMatrixPanel(){
    const opts=v=>catalog.years.map(y=>`<option value="${y}" ${y===v?"selected":""}>${y}年</option>`).join("");
    $("panel-content").innerHTML=historySubnav()+`<div class="research-lead">任意两期真实栅格对比</div><div class="form"><div class="two"><label>期初<select id="matrix-start">${opts(matrixStart)}</select></label><label>期末<select id="matrix-end">${opts(matrixEnd)}</select></label></div><button id="matrix-query" class="primary">计算转移矩阵</button><small>矩阵年份独立于当前背景地图；不生成虚假中间年份。</small></div><div id="matrix-result"></div>`;
    async function load(){
        const a=Number($("matrix-start").value),b=Number($("matrix-end").value),gen=++matrixGeneration;
        if(a>=b){$("matrix-result").innerHTML=note("期初必须早于期末");return}
        matrixStart=a;matrixEnd=b;$("matrix-result").textContent="正在读取实际格网计算结果…";
        try{const m=await api(`/api/research/matrix?start=${a}&end=${b}`);
            if(gen!==matrixGeneration||mode!=="history"||historyView!=="matrix"||!$("matrix-result"))return;
            $("matrix-result").innerHTML=matrixResult(m);bindMatrixDownload(m);bindQm($("matrix-result"));
        }catch(e){if(gen===matrixGeneration&&$("matrix-result"))$("matrix-result").innerHTML=note(e.message)}
    }
    $("matrix-query").onclick=load;load();
}
function marketResearchPanel(y){return marketDashboardHTML(researchSummary.market,{records:history.economy},y,{});}
const groupLabels={commercial:"商铺租金",office:"办公租金",residential:"住宅租金",composite:"综合分析"};
function groupTabs(id){if(id==="composite")return "";return `<div class="research-tabs">${["commercial","office","residential"].map(v=>`<button data-group="${v}" class="${v===id?"active":""}">${groupLabels[v]}</button>`).join("")}</div>`}
function bindGroupTabs(){document.querySelectorAll("[data-group]").forEach(b=>b.onclick=()=>{
    const v=b.dataset.group;
    groupMode=v;showGroup(v);
})}
function compositeMd(s){return esc(s).replace(/\*\*([^*]+)\*\*/g,"<strong>$1</strong>")}
async function renderComposite(d,gen,refresh){
    const meta=d.metadata,ui=meta.composite_ui||{},images=d.artifacts.filter(a=>a.type==="image");
    const signalRows=((ui.signal_layers&&ui.signal_layers.dates)||[]).map(x=>({...x,art:d.artifacts.find(a=>a.path===x.layer)})).filter(x=>x.art);
    const signalDaily=signalRows.map(x=>x.art),signalDailyPaths=new Set(signalDaily.map(a=>a.path));
    const maps=d.artifacts.filter(a=>a.type==="geojson"&&(!ui.map_layers||ui.map_layers.includes(a.path))&&!signalDailyPaths.has(a.path));
    const hidden=new Set(ui.hide_artifacts||[]);
    const visible=d.artifacts.filter(a=>!hidden.has(a.path));
    const allUi=[...(ui.featured_images||[]),...(ui.more_images||[])];
    const imgCard=(item,cls="")=>{
        const a=images.find(x=>x.path===item.path);if(!a)return "";
        return `<figure class="cq-fig ${cls}"><img class="group-image" src="${esc(a.url)}" alt="${esc(a.label||item.note||"")}" loading="lazy"><figcaption>${esc(item.note||a.label||"")}</figcaption></figure>`;
    };
    const featured=(ui.featured_images||[]).map(x=>imgCard(x)).join("");
    const evGroups=[
        ["7 天信令 × 三类租金 × 土地",p=>p.startsWith("figs/signal_")],
        ["格局、热点与 KDE",p=>!p.startsWith("figs/signal_")&&!p.startsWith("figs/land_")&&!p.startsWith("figs/built_")],
        ["建成环境",p=>p.startsWith("figs/built_")],
        ["土地背景",p=>p.startsWith("figs/land_")],
    ];
    const seenEv=new Set();
    const allEvidence=evGroups.map(([title,pred])=>{
        const items=images.filter(a=>!seenEv.has(a.path)&&pred(a.path)).map(a=>{
            seenEv.add(a.path);
            return imgCard(allUi.find(x=>x.path===a.path)||{path:a.path,note:a.label});
        }).join("");
        return items?`<div class="cq-ev-group"><h4>${esc(title)}</h4><div class="cq-evidence">${items}</div></div>`:"";
    }).join("");
    const fileGroups=[["geojson","研究图层"],["image","图件 / 图表"],["csv","数据表"],["json","摘要与交互数据"]].map(([t,lab])=>{
        const xs=visible.filter(a=>a.type===t);
        return `<details class="cq-file-group"><summary>${esc(lab)}（${xs.length} 项）</summary><div class="cq-links">${xs.map(a=>`<a href="${esc(a.url)}" download>${esc(a.label)}</a>`).join("")}</div></details>`;
    }).join("");
    const g1=maps.filter(a=>/^layers\/(grid500_|hotspots_)/.test(a.path));
    const g2=maps.filter(a=>a.path.startsWith("layers/hotspot_points_"));
    const gSig=maps.filter(a=>a.path.startsWith("layers/signal_"));
    const g3=maps.filter(a=>!g1.includes(a)&&!g2.includes(a)&&!gSig.includes(a));
    const opts=(arr,sel=-1)=>arr.map(a=>`<option value="${maps.indexOf(a)}"${maps.indexOf(a)===sel?" selected":""}>${esc(a.label)}</option>`).join("");
    const sigOpts=gSig.map(a=>`<option value="${maps.indexOf(a)}">${esc(a.label)}</option>`).join("");
    const layerSelect=`<div class="form cq-control"><label><span class="layer-label-row">研究图层${qmText("手机信令实际观测切到后，底部出现 7 天时间条，可拖动/播放逐日实际活动（500 m 原表聚合到 1 km 展示）；手机信令分析图层为 7 天汇总（500 m 节律类型/活动强度、重心迁移、1 km 活动×土地）。租金格网/热点随 n 过滤；点级 Gi* 仅位置层敏感性。","图层、手机信令与 n")}</span><select id="group-layer">${signalRows.length?`<optgroup label="手机信令 · 实际观测（7 天，底部时间条）"><option value="signal-time">手机信令 7 天实际观测 · 按日切换（1 km 聚合，去重）</option></optgroup>`:""}${sigOpts?`<optgroup label="手机信令 · 分析图层（7 天汇总）">${sigOpts}</optgroup>`:""}<optgroup label="租金格网与格级热点（主口径 · 随 n 过滤）">${opts(g1,maps.indexOf(g1[0]))}</optgroup>${g2.length?`<optgroup label="点级 Gi*（位置层敏感性 · 不随 n 过滤）">${opts(g2)}</optgroup>`:""}${g3.length?`<optgroup label="综合图层（不随 n 过滤）">${opts(g3)}</optgroup>`:""}</select></label></div>`;
    const nOptions=(ui.n_options||[1,2,3,4,5]).map(v=>`<option value="${v}"${v===Number(ui.n_default||1)?" selected":""}>n = ${v}${v===1?"（默认 · 全部有样本格）":v===3?"（原 n≥3 口径，仅对照）":""}</option>`).join("");
    const nSelect=`<div class="form cq-control"><label><span class="layer-label-row">样本门槛 n${qmText(ui.n_note||"","样本门槛 n")}</span><select id="composite-n">${nOptions}</select></label></div>`;
    const linkbar=(ui.links||[]).map(x=>`<button type="button" class="cq-link" data-cq-go="${esc(x.action)}" title="${esc(x.note||"")}">${esc(x.label)}${String(x.action).startsWith("workflow:")?" ↗":""}</button>`).join("");
    const flow=(ui.data_flow||[]).map(x=>`<div class="cq-flow-step"><b>${esc(x.step)}</b><div><strong>${esc(x.title)}</strong><span>${esc(x.desc)}</span></div></div>`).join("");
    const moduleNotes=(ui.module_notes||[]).map(x=>`<div class="cq-module-note"><strong>${esc(x.title)}</strong><p>${esc(x.text)}</p></div>`).join("");
    const hiddenNote=hidden.size?`<p class="muted">另有 ${hidden.size} 个交互辅助文件（${[...hidden].map(esc).join("、")}）已并入上方 n 控件，不重复列出。</p>`:"";
    const groupCfg=ui.finding_groups||[{id:"all",title:"核心发现",sub:"",indices:d.findings.map((_,i)=>i),stats:[],images:[]}];
    const hiNames={pattern:"空间格局",hotspot:"格级热点",signal:"手机信令 7 天",built:"建成环境与土地"};
    const highlights=groupCfg.filter(g=>g.stats&&g.stats.length).slice(0,4).map(g=>`<div class="cq-highlight"><small>${esc(hiNames[g.id]||g.id)}</small><strong>${esc(g.stats[0].value)}</strong><span>${esc(g.stats[0].label)}</span></div>`).join("");
    const groupPics=g=>(g.images||[]).map(p=>imgCard(allUi.find(x=>x.path===p)||{path:p,note:""})).join("");
    const themeHTML=groupCfg.map((g,gi)=>{
        const stats=(g.stats||[]).map(s=>`<div class="cq-stat"><strong>${esc(s.value)}</strong><small>${esc(s.label)}</small></div>`).join("");
        const texts=(g.indices||[]).map(i=>d.findings[i]).filter(Boolean).map(f=>`<div class="cq-theme-finding">${compositeMd(f)}</div>`).join("");
        const pics=groupPics(g);
        const signalBtn=g.id==="signal"?`<div class="cq-theme-foot"><button type="button" class="cq-link" data-cq-jump="signal">打开手机信令专题（8 幅）→</button></div>`:"";
        return `<section class="cq-theme ${g.id==="signal"?"cq-theme-signal":""}" data-theme="${esc(g.id)}"><div class="cq-theme-head"><span class="cq-theme-num">${String(gi+1).padStart(2,"0")}</span><div><h4>${esc(g.title)}</h4><p>${esc(g.sub||"")}</p></div><em>${(g.indices||[]).length} 条</em></div>${stats?`<div class="cq-theme-stats">${stats}</div>`:""}${pics?`<div class="cq-theme-figs">${pics}</div>`:""}<div class="cq-theme-body">${texts}</div>${signalBtn}</section>`;
    }).join("");
    function buildMigrationInset(rows,totalKm){
        if(!rows||!rows.length)return "";
        const W=300,H=132,L=24,R=14,T=14,B=18;
        const geo=rows.map(s=>({...s,lon:s.centroid[0],lat:s.centroid[1]}));
        const lon0=Math.min(...geo.map(p=>p.lon)),lon1=Math.max(...geo.map(p=>p.lon));
        const lat0=Math.min(...geo.map(p=>p.lat)),lat1=Math.max(...geo.map(p=>p.lat));
        const cos=Math.cos((lat0+lat1)/2*Math.PI/180);
        const xkm=p=>(p.lon-lon0)*111.32*cos,ykm=p=>(p.lat-lat0)*110.57;
        const spanX=Math.max(...geo.map(xkm),1e-6),spanY=Math.max(...geo.map(ykm),1e-6);
        const k=Math.min((W-L-R)/spanX,(H-T-B)/spanY);
        const cx=L+(W-L-R-spanX*k)/2,cy=T+(H-T-B-spanY*k)/2;
        const X=p=>cx+xkm(p)*k,Y=p=>H-B-(cy+ykm(p)*k);
        const poly=geo.map(p=>`${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(" ");
        const lab=(i,txt)=>`<text x="${X(geo[i]).toFixed(1)}" y="${(Y(geo[i])+(i===0?-8:14)).toFixed(1)}" text-anchor="middle" font-size="9" fill="#e8c999">${txt}</text>`;
        return `<div class="cq-mig"><div class="cq-mig-head"><strong>7 天活动重心迁移（放大轨迹）</strong><span>累计 ${Number(totalKm).toFixed(2)} km · 活动点加权</span></div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="逐日活动重心迁移轨迹"><line x1="${L}" x2="${W-R}" y1="${H-B}" y2="${H-B}" stroke="#58747a" stroke-width=".6"/><line x1="${L}" y1="${T}" x2="${L}" y2="${H-B}" stroke="#58747a" stroke-width=".6"/><polyline points="${poly}" fill="none" stroke="#F2C078" stroke-width="2" stroke-linejoin="round"/>${geo.map((p,i)=>`<circle cx="${X(p).toFixed(1)}" cy="${Y(p).toFixed(1)}" r="${i===geo.length-1||i===0?4:3.2}" fill="#FFE0A3" stroke="#10242d" stroke-width="1.2"/>`).join("")}${lab(0,"06-14 起")}${lab(geo.length-1,"06-20 终")}</svg><div class="cq-mig-list">${geo.map((p,i)=>`<button type="button" data-cq-sigday="${i}" class="${i===0?"on":""}"><b>${p.date.slice(5)}</b><span>${p.weekday}</span><em>${i?`+${Number(p.shift_km).toFixed(2)} km`:"起点"}</em></button>`).join("")}</div><p class="cq-mig-note">重心为 500 m 格活动点加权；累计 ${Number(totalKm).toFixed(2)} km 为逐日位移之和，非首尾直线距离。点击日期可切到该日实际观测热力图。</p></div>`;
    }
    const slp=(ui.signal_layers&&ui.signal_layers.layers)||{};
    const sigLayerLinks=`<div class="cq-layerlinks"><span>在图上查看</span><button type="button" class="cq-link" data-cq-pick-layer="signal-time">实际观测 7 天</button><button type="button" class="cq-link" data-cq-pick-layer="${esc(slp.rhythm||"layers/signal_rhythm_types.geojson")}">节律类型</button><button type="button" class="cq-link" data-cq-pick-layer="${esc(slp.activity||"layers/signal_7day_activity.geojson")}">活动强度</button><button type="button" class="cq-link" data-cq-pick-layer="${esc(slp.migration||"layers/signal_migration_centroids.geojson")}">重心迁移</button><button type="button" class="cq-link" data-cq-pick-layer="${esc(slp.land||"layers/signal_land_1km.geojson")}">1 km 活动×土地</button></div>`;
    const migHTML=buildMigrationInset(signalRows,ui.signal_layers&&ui.signal_layers.centroid_path_total_km||0);
    const st=ui.signal_tab||null;
    const signalStats=st?((st.stats||[]).map(s=>`<div class="cq-stat"><strong>${esc(s.value)}</strong><small>${esc(s.label)}</small></div>`).join("")):"";
    const signalPics=st?((st.images||[]).map(p=>imgCard(allUi.find(x=>x.path===p)||{path:p,note:""})).join("")):"";
    const signalTexts=st?((st.finding_indices||[]).map(i=>d.findings[i]).filter(Boolean).map(f=>`<div class="cq-theme-finding">${compositeMd(f)}</div>`).join("")):"";
    const signalHTML=st?`<div class="cq-signal-hero"><div class="cq-kicker">手机信令 · 7 天 × 24 小时</div><h3>${esc(st.title)}</h3><p>${esc(st.lead||"")}</p>${signalStats?`<div class="cq-theme-stats">${signalStats}</div>`:""}</div>${sigLayerLinks}${migHTML}<div class="cq-evidence">${signalPics}</div><div class="cq-theme-body">${signalTexts}</div><div class="cq-theme-foot"><button type="button" class="cq-link" data-cq-jump="evidence">查看全部 ${images.length} 幅图件 →</button></div>`:"";
    $("panel-content").innerHTML=`
        ${groupTabs("composite")}
        <div class="cq-thesis"><div class="cq-kicker">综合分析 · 统一 500 m 格网 · 先格网后热点</div><div class="cq-thesis-text">${esc(ui.thesis||"")}</div></div>
        <div class="cq-hero">${(ui.hero_stats||[]).map(s=>`<div class="cq-hero-card"><small>${esc(s.label)}</small><strong>${esc(s.value)}</strong><span>${esc(s.sub||"")}</span></div>`).join("")}</div>
        <div class="cq-controls">${layerSelect}${nSelect}</div>
        <div id="composite-n-stats" class="cq-nstats"><small>正在读取 n 阈值数据…</small></div>
        ${linkbar?`<div class="cq-linkbar"><small>关联入口</small>${linkbar}</div>`:""}
        <div class="cq-section-head"><h3>四条判断</h3><small>先看结论，再看证据</small></div>
        <div class="cq-verdicts">${(ui.verdicts||[]).map(v=>`<div class="cq-verdict ${v.tone==="support"?"support":v.tone==="against"?"against":"partial"}"><div><b>${esc(v.id)}</b> ${esc(v.label)}</div><strong>${esc(v.verdict)}</strong></div>`).join("")}</div>
        <div class="cq-tabs" id="cq-tabs" role="tablist" aria-label="综合分析内容">
            <button type="button" role="tab" aria-selected="true" class="active" data-cq-tab="findings">核心发现<em>${d.findings.length}</em></button>
            <button type="button" role="tab" aria-selected="false" data-cq-tab="signal">手机信令<em>${st?(st.images||[]).length:0}</em></button>
            <button type="button" role="tab" aria-selected="false" data-cq-tab="evidence">证据图件<em>${images.length}</em></button>
            <button type="button" role="tab" aria-selected="false" data-cq-tab="files">成果下载<em>${visible.length}</em></button>
            <button type="button" role="tab" aria-selected="false" data-cq-tab="method">方法与来源</button>
        </div>
        <div class="cq-tab-pane" role="tabpanel" data-cq-pane="findings">
            <div class="cq-highlights">${highlights}</div>
            <p class="cq-tab-lead">十条发现已归并为五组主题，重点数字先行；手机信令单独成页。每条结论可在“证据图件”找到对应图、在“成果下载”取得原始表；核心判断口径是格级 Gi*，点级 Gi* 只作位置层敏感性。</p>
            <div class="cq-themes">${themeHTML}</div>
        </div>
        <div class="cq-tab-pane" role="tabpanel" data-cq-pane="signal" hidden>${signalHTML}</div>
        <div class="cq-tab-pane" role="tabpanel" data-cq-pane="evidence" hidden>
            <div class="cq-subtabs" id="cq-ev-tabs" role="tablist" aria-label="证据图件">
                <button type="button" class="active" data-cq-ev="featured">核心证据（${(ui.featured_images||[]).length}）</button>
                <button type="button" data-cq-ev="all">全部图件（${images.length}）</button>
            </div>
            <div data-cq-ev-pane="featured" class="cq-evidence">${featured}</div>
            <div data-cq-ev-pane="all" hidden>${allEvidence}</div>
        </div>
        <div class="cq-tab-pane" role="tabpanel" data-cq-pane="files" hidden>
            <p class="cq-tab-lead">共 ${visible.length} 项可用成果：研究图层、图件、数据表与摘要。图件与表格可直接下载；地图图层在上方“研究图层”中切换，并在右侧地图显示、加载图例。</p>
            ${fileGroups}
            ${hiddenNote}
        </div>
        <div class="cq-tab-pane" role="tabpanel" data-cq-pane="method" hidden>
            <p class="cq-tab-lead">本页把“点位 → 格网 → 格级热点 → 三类比较 → 活动/土地”连成一条可追溯链路。核心方法与边界如下。</p>
            <div class="cq-flow">${flow}</div>
            ${moduleNotes}
            <div class="cq-method-block"><b>数据来源</b><p>${esc(meta.source)}</p></div>
            <div class="cq-method-block"><b>分析方法</b><p>${esc(meta.method)}</p></div>
            <div class="cq-method-block"><b>单位与坐标</b><p>${esc(meta.unit)} · ${esc(meta.crs)}</p></div>
            ${note(meta.limitations)}
        </div>
        ${refresh}`;
    mapTitle("综合分析",d.name,meta.period);
    bindGroupTabs();bindQm($("panel-content"));
    const cqTabs=$("cq-tabs"),cqEvTabs=$("cq-ev-tabs");
    function activateCqTab(name){
        cqTabs.querySelectorAll("[data-cq-tab]").forEach(b=>{const on=b.dataset.cqTab===name;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});
        document.querySelectorAll("[data-cq-pane]").forEach(p=>{p.hidden=p.dataset.cqPane!==name});
    }
    cqTabs.querySelectorAll("[data-cq-tab]").forEach(b=>b.onclick=()=>activateCqTab(b.dataset.cqTab));
    document.querySelectorAll("[data-cq-jump]").forEach(b=>b.onclick=()=>activateCqTab(b.dataset.cqJump));
    function activateCqEv(name){
        cqEvTabs.querySelectorAll("[data-cq-ev]").forEach(b=>{const on=b.dataset.cqEv===name;b.classList.toggle("active",on);b.setAttribute("aria-selected",String(on))});
        document.querySelectorAll("[data-cq-ev-pane]").forEach(p=>{p.hidden=p.dataset.cqEvPane!==name});
    }
    cqEvTabs.querySelectorAll("[data-cq-ev]").forEach(b=>b.onclick=()=>activateCqEv(b.dataset.cqEv));
    document.querySelectorAll("[data-cq-go]").forEach(b=>b.onclick=()=>{
        const act=b.dataset.cqGo||"";
        try{
            if(act.startsWith("rent:")){groupMode=act.split(":")[1];setMode("rent")}
            else if(act==="workflow:rent"){if(typeof workflowKind!=="undefined")workflowKind="rent-hotspots-v1";setMode("workflow")}
            else if(act==="agent"){setMode("agent")}
        }catch(e){toast(errorHint(e))}
    });
    const nsel=$("composite-n"),nbox=$("composite-n-stats"),layerSel=$("group-layer");
    let currentN=Number(ui.n_default||1),selection=0,sweep=null,sigDay=0,sigBound=false,migrationZoom=false,grid3D=false;
    function showN(rec){
        if(!rec)return;
        const m=rec.moran||{};
        const one=k=>{const z=m[k];return z?`Moran ${z.I.toFixed(3)} · ${z.p<0.001?"p<0.001":"p="+z.p.toFixed(3)}`:"样本过少，未计算 Moran";};
        nbox.innerHTML=[
            ["commercial","商铺"],["office","办公"],["residential","住宅"]
        ].map(([k,lab])=>`<div class="cq-ncard"><small>${lab} · n≥${rec.n}</small><strong>${rec.cells[k]} 格</strong><span>${one(k)}</span></div>`).join("")
            +`<div class="cq-ncard cq-ncommon"><small>三类共同 · n≥${rec.n}</small><strong>${rec.common} 格</strong><span>${rec.n===1?"主口径：所有有样本格":rec.n===3?"原 n≥3 高门槛对照":"仅保留位置较多的格"}</span></div>`;
    }
    async function selectMap(value){
        const request=++selection,isSignal=value==="signal-time";
        const a=isSignal?signalDaily[sigDay]:maps[Number(value)];if(!a)return;
        const fc=await geo(a.url);if(gen!==groupGeneration||request!==selection)return;
        const pick=[];let hasN=false;
        if(!isSignal)for(const f of fc.features||[]){const p=f.properties||{};const v=Number.isFinite(Number(p.n))?Number(p.n):Number.isFinite(Number(p.n_points))?Number(p.n_points):null;if(v!==null){hasN=true;if(v<currentN)continue}pick.push(f)}
        const key="__composite_n"+currentN+"__:"+a.url;
        if(hasN)geoCache.set(key,Promise.resolve({...fc,features:pick}));
        if(isSignal){
            const sd=signalRows[sigDay];
            groupLegend=(a.legend&&a.legend.length)?a.legend:((ui.signal_layers&&ui.signal_layers.activity_legend)||[{label:a.label,color:"#f1d7a5"}]);
            groupLegendTitle=`手机信令 7 天实际观测 · ${sd.date} ${sd.weekday}（1 km 聚合 · ${(sd.points/10000).toFixed(1)} 万点 · 去重）`;
        }else{
            groupLegend=(a.legend&&a.legend.length)?a.legend:[{label:a.label,color:"#f1d7a5"}];
            groupLegendTitle=a.label+(hasN?`（当前 n≥${currentN}，${pick.length} 格）`:"");
        }
        const ok=await renderMap("maps/boundary.geojson","group",hasN?key:a.url,false);
        if(gen!==groupGeneration||request!==selection)return;
        if(!ok){toast("研究图层未加载完成，保留上次地图");return}
        const isMig=!isSignal&&a.path.includes("signal_migration_centroids");
        if(isMig){
            const pts=(fc.features||[]).filter(f=>f.geometry&&f.geometry.type==="Point").map(f=>f.geometry.coordinates);
            if(pts.length){
                const bb=[Math.min(...pts.map(p=>p[0])),Math.min(...pts.map(p=>p[1])),Math.max(...pts.map(p=>p[0])),Math.max(...pts.map(p=>p[1]))];
                flyToBounds(bb,2.8,.9);
            }
            migrationZoom=true;
            toast("已放大到 7 天活动重心范围；逐日数值可看“手机信令”专题的放大轨迹");
        }else if(migrationZoom){flyToTopView(.8);migrationZoom=false}
        if(isSignal)activateSignalTimeline();else hideSignalTimeline();
    }
    function updateSigUi(){
        const sd=signalRows[sigDay];if(!sd)return;
        $("sig-date").textContent=sd.date;
        $("sig-weekday").textContent=`${sd.weekday} · ${(sd.points/10000).toFixed(1)} 万点`;
        $("sig-shift").textContent=sigDay?`重心较前日 +${Number(sd.shift_km).toFixed(2)} km`:"迁移起点";
        $("sig-slider").value=sigDay;
        [...$("sig-dots").children].forEach((b,i)=>{b.classList.toggle("active",i===sigDay);b.setAttribute("aria-current",i===sigDay?"true":"false")});
        document.querySelectorAll("[data-cq-sigday]").forEach(b=>b.classList.toggle("on",Number(b.dataset.cqSigday)===sigDay));
    }
    function bindSignalControls(){
        if(sigBound||!signalRows.length)return;sigBound=true;
        $("sig-dots").innerHTML=signalRows.map((s,i)=>`<button type="button" data-i="${i}" aria-label="${s.date} ${s.weekday}">${s.date.slice(5)}</button>`).join("");
        $("sig-dots").onclick=e=>{const b=e.target.closest("button");if(b){stopSignalPlay();showSigDay(Number(b.dataset.i))}};
        $("sig-slider").max=signalRows.length-1;
        $("sig-slider").oninput=e=>{stopSignalPlay();showSigDay(Number(e.target.value))};
        $("sig-prev").onclick=()=>{stopSignalPlay();showSigDay((sigDay-1+signalRows.length)%signalRows.length)};
        $("sig-next").onclick=()=>{stopSignalPlay();showSigDay((sigDay+1)%signalRows.length)};
        $("sig-auto").onclick=()=>{
            if(signalTimer){stopSignalPlay();return}
            setSignalPlayButton(true);
            const tick=async()=>{signalTimer=null;if(!document.body.classList.contains("signal-timeline"))return;await showSigDay((sigDay+1)%signalRows.length);if(!document.body.classList.contains("signal-timeline"))return;signalTimer=setTimeout(tick,Number($("sig-speed").value)||800)};
            signalTimer=setTimeout(tick,Number($("sig-speed").value)||800);
        };
        $("sig-speed").onchange=()=>{if(signalTimer){clearTimeout(signalTimer);signalTimer=null;$("sig-auto").onclick()}};
    }
    function activateSignalTimeline(){
        bindSignalControls();
        document.querySelectorAll("#signal-timeline button,#signal-timeline input,#signal-timeline select").forEach(el=>el.disabled=false);
        document.body.classList.add("signal-timeline");$("signal-timeline").hidden=false;updateSigUi();
    }
    async function showSigDay(i){
        sigDay=Math.max(0,Math.min(signalRows.length-1,i));
        updateSigUi();
        await selectMap("signal-time");
    }
    document.querySelectorAll("[data-cq-pick-layer]").forEach(b=>b.onclick=()=>{
        const v=b.dataset.cqPickLayer;
        if(v==="signal-time"){layerSel.value="signal-time";showSigDay(sigDay).catch(e=>toast(e.message));return}
        const a=maps.find(x=>x.path===v);if(a){layerSel.value=String(maps.indexOf(a));selectMap(layerSel.value).catch(e=>toast(e.message))}
    });
    document.querySelectorAll("[data-cq-sigday]").forEach(b=>b.onclick=()=>{layerSel.value="signal-time";showSigDay(Number(b.dataset.cqSigday)).catch(e=>toast(e.message))});
    layerSel.onchange=()=>selectMap(layerSel.value).catch(e=>toast(e.message));
    nsel.onchange=async()=>{
        currentN=Number(nsel.value);
        if(sweep)showN(sweep.sweep.find(x=>x.n===currentN));
        await selectMap(layerSel.value).catch(e=>toast(e.message));
    };
    const nArt=d.artifacts.find(a=>a.path===(ui.n_sweep||"tables/n_sweep.json"));
    try{if(nArt){sweep=await (await fetch(nArt.url)).json();showN(sweep.sweep.find(x=>x.n===currentN))}}catch(e){nbox.innerHTML=note("n 阈值数据读取失败："+e.message)}
    await selectMap(layerSel.value);
    const refreshBtn=$("group-refresh");if(refreshBtn)refreshBtn.onclick=()=>showGroup("composite",{refresh:true});
}

async function renderCompositeExplorer(d,gen,refresh){
    const meta=d.metadata,ui=meta.composite_ui||{};
    const _qs=new URLSearchParams(location.search),_wantLayer=_qs.get("layer")||"",_ctx=_qs.get("ctx")||"";
    const _isEmbed=_qs.get("embed")==="1";
    const _ctxLabel={space:"空间格局",signal:"手机信令",land:"活动 × 土地",method:"方法与边界",hero:"研究总览",verdicts:"四条判断",evidence:"证据库"}[_ctx]||"";
    const _backHref="/composite.html"+( _ctx ? (_ctx==="hero"?"#top":"#"+_ctx) : "" );
    const signalRows=((ui.signal_layers&&ui.signal_layers.dates)||[]).map(x=>({...x,art:d.artifacts.find(a=>a.path===x.layer)})).filter(x=>x.art).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
    const signalDaily=signalRows.map(x=>x.art),signalDailyPaths=new Set(signalDaily.map(a=>a.path));
    const maps=d.artifacts.filter(a=>a.type==="geojson"&&(!ui.map_layers||ui.map_layers.includes(a.path))&&!signalDailyPaths.has(a.path));
    const g1=maps.filter(a=>/^layers\/(grid500_|hotspots_)/.test(a.path));
    const g2=maps.filter(a=>a.path.startsWith("layers/hotspot_points_"));
    const gSig=maps.filter(a=>a.path.startsWith("layers/signal_"));
    const g3=maps.filter(a=>!g1.includes(a)&&!g2.includes(a)&&!gSig.includes(a));
    const opts=(arr,sel=-1)=>arr.map(a=>`<option value="${maps.indexOf(a)}"${maps.indexOf(a)===sel?" selected":""}>${esc(a.label)}</option>`).join("");
    const sigOpts=gSig.map(a=>`<option value="${maps.indexOf(a)}">${esc(a.label)}</option>`).join("");
    const layerSelect=`<label for="group-layer">研究图层</label><select id="group-layer">${signalRows.length?`<optgroup label="手机信令 · 实际观测（7 天，底部时间条）"><option value="signal-time">手机信令 7 天实际观测 · 按日切换（1 km 聚合）</option></optgroup>`:""}${sigOpts?`<optgroup label="手机信令 · 分析图层（7 天汇总）">${sigOpts}</optgroup>`:""}<optgroup label="租金格网与格级热点（主口径 · 随 n 过滤）">${opts(g1,maps.indexOf(g1[0]))}</optgroup>${g2.length?`<optgroup label="点级 Gi*（位置层敏感性）">${opts(g2)}</optgroup>`:""}${g3.length?`<optgroup label="综合图层">${opts(g3)}</optgroup>`:""}</select>`;
    const nOptions=(ui.n_options||[1,2,3,4,5]).map(v=>`<option value="${v}"${v===Number(ui.n_default||1)?" selected":""}>n = ${v}${v===1?" · 默认":v===3?" · 原门槛对照":""}</option>`).join("");
    const nSelect=`<label for="composite-n">样本门槛 n</label><select id="composite-n">${nOptions}</select>`;
    $("panel-content").innerHTML=`
        <div class="cxe-head"><div><span class="cxe-kicker">综合分析 · 地图探索${_ctxLabel&&!_isEmbed?" · 来自「"+_ctxLabel+"」":""}</span><h3>把结论放到地图上</h3></div><a class="cxe-back" href="${_backHref}" target="_top">← 返回${_isEmbed?"报告":(_ctxLabel?"「"+_ctxLabel+"」报告":"综合分析大屏")}</a></div>
        <p class="cxe-lead">选一个图层查看空间。切到 <b>手机信令 · 实际观测</b> 后，底部出现 7 天时间条，可逐日查看实际活动热力与重心迁移。</p>
        <div class="cxe-field">${layerSelect}</div>
        <div id="cxe-nwrap" class="cxe-nwrap"><div class="cxe-field">${nSelect}</div><div id="composite-n-stats" class="cq-nstats"><small>正在读取 n 阈值数据…</small></div></div>
        <div class="cxe-note" id="cxe-note"></div>
        <button type="button" class="cxe-signal-open" id="cxe-signal-open">▶ 打开手机信令 7 天时间条</button>
        <div class="cxe-quick"><span>大屏直达</span><a href="/composite.html#space" target="_top">空间格局</a><a href="/composite.html#signal" target="_top">手机信令</a><a href="/composite.html#land" target="_top">活动 × 土地</a><a href="/composite.html#method" target="_top">方法与边界</a></div>
        <p class="cxe-foot">完整结论、图表、全部图件与成果下载，请回到 <a href="/composite.html" target="_top">综合分析大屏</a>。</p>`;
    mapTitle("综合分析 · 地图探索",d.name,meta.period);
    const layerSel=$("group-layer"),nsel=$("composite-n"),nbox=$("composite-n-stats"),nwrap=$("cxe-nwrap");
    let currentN=Number(ui.n_default||1),selection=0,sweep=null,sigDay=0,sigBound=false,migrationZoom=false,grid3D=false;
    if(_wantLayer){
        if(_wantLayer==="signal-time"&&signalRows.length)layerSel.value="signal-time";
        else{
            const key=_wantLayer.replace(/^layers\//,"").replace(/\.geojson$/,"");
            const wanted=maps.find(a=>a.path===_wantLayer||a.path===`layers/${key}.geojson`||a.path.endsWith("/"+key+".geojson"));
            if(wanted)layerSel.value=String(maps.indexOf(wanted));
        }
    }
    function showN(rec){
        if(!rec)return;
        const m=rec.moran||{};
        const one=k=>{const z=m[k];return z?`Moran ${z.I.toFixed(3)}`:"—";};
        nbox.innerHTML=[["commercial","商铺"],["office","办公"],["residential","住宅"]].map(([k,lab])=>`<div class="cq-ncard"><small>${lab} · n≥${rec.n}</small><strong>${rec.cells[k]} 格</strong><span>${one(k)}</span></div>`).join("")+`<div class="cq-ncard cq-ncommon"><small>三类共同</small><strong>${rec.common} 格</strong><span>${rec.n===1?"主口径":"筛选后"}</span></div>`;
    }
    function isG1Layer(){const a=maps[Number(layerSel.value)];return !!a&&g1.includes(a)}
    function syncN(){
        const rent=isG1Layer();
        nwrap.hidden=!rent;
        const sigBtn=$("cxe-signal-open");if(sigBtn)sigBtn.hidden=(layerSel.value==="signal-time");
        const v=layerSel.value,a=maps[Number(v)];
        let text="主口径：先 500 m 格网，再做格级 Gi*（k=15，BH）。点级 Gi* 仅位置层敏感性，不与格级混算。";
        if(v==="signal-time")text="实际观测：500 m 日表聚合到 1 km；1 km 热力为当日去重活动点。拖动底部时间条可逐日查看；重心为 500 m 活动点加权。";
        else if(a&&a.path.includes("signal_rhythm"))text="7 天 24h 份额 K-Means k=4 四类节律，7 天汇总、500 m；不随 n 变化。";
        else if(a&&a.path.includes("signal_7day_activity"))text="7 天去重活动强度（500 m，五分位），7 天汇总；不随 n 变化。";
        else if(a&&a.path.includes("signal_migration"))text="逐日活动重心 + 迁移路径；切换该层自动放大到 2.3 km 范围。逐日数值看大屏“手机信令”。";
        else if(a&&a.path.includes("signal_land"))text="1 km 活动 × 建设变化（Albers 坐标校正），737 个有效单元；7 天汇总。";
        else if(a&&g2.includes(a))text="点级 Gi*：位置层敏感性，不随 n 过滤，不与格级热点相加。";
        else if(a&&g3.includes(a))text="综合比较/重心类图层；不随 n 过滤。";
        const note=$("cxe-note");if(note)note.textContent=text;
    }
    function sigLegend(a){return (a.legend&&a.legend.length)?a.legend:((ui.signal_layers&&ui.signal_layers.activity_legend)||[{label:a.label,color:"#f1d7a5"}])}
    async function selectMap(value){
        const request=++selection,isSignal=value==="signal-time";
        if(isSignal){
            const a=signalDaily[sigDay];if(!a)return;
            if(migrationZoom){flyToTopView(.8);migrationZoom=false}
            const sd=signalRows[sigDay];
            const title=`手机信令 7 天实际观测 · ${sd.date} ${sd.weekday}（1 km 聚合 · ${(sd.points/10000).toFixed(1)} 万点 · 去重）`;
            const ok=await showSignalSnapshot(a,sigLegend(a),title,()=>gen===groupGeneration&&request===selection&&mode==="composite");
            if(gen!==groupGeneration||request!==selection)return;
            if(!ok){toast("手机信令图层未加载完成，保留上一天");return}
            syncN();activateSignalTimeline();
            apply3DToCurrentLayer();
            preloadSignalSnapshots(signalDaily.filter(x=>x!==a),()=>gen===groupGeneration&&request===selection&&mode==="composite"&&layerSel.value==="signal-time");
            return;
        }
        const a=maps[Number(value)];if(!a)return;
        for(const l of signalSnapshotLayers.values())l.show=false;
        const fc=await geo(a.url);if(gen!==groupGeneration||request!==selection)return;
        let pick=[],hasN=false;
        if(g1.includes(a))for(const f of fc.features||[]){const p=f.properties||{};const v=Number.isFinite(Number(p.n))?Number(p.n):Number.isFinite(Number(p.n_points))?Number(p.n_points):null;if(v!==null){hasN=true;if(v<currentN)continue}pick.push(f)}
        const key="__cxe_n"+currentN+"__:"+a.url;
        if(hasN)geoCache.set(key,Promise.resolve({...fc,features:pick}));
        groupLegend=(a.legend&&a.legend.length)?a.legend:[{label:a.label,color:"#f1d7a5"}];
        groupLegendTitle=a.label+(hasN?`（当前 n≥${currentN}，${pick.length} 格）`:"");
        const ok=await renderMap("maps/boundary.geojson","group",hasN?key:a.url,false);
        if(gen!==groupGeneration||request!==selection)return;
        if(!ok){toast("研究图层未加载完成，保留上次地图");return}
        const isMig=a.path.includes("signal_migration_centroids");
        if(isMig){
            const pts=(fc.features||[]).filter(f=>f.geometry&&f.geometry.type==="Point").map(f=>f.geometry.coordinates);
            if(pts.length){const bb=[Math.min(...pts.map(p=>p[0])),Math.min(...pts.map(p=>p[1])),Math.max(...pts.map(p=>p[0])),Math.max(...pts.map(p=>p[1]))];flyToBounds(bb,2.8,.9)}
            migrationZoom=true;
            toast("已放大到 7 天活动重心范围；逐日数值看大屏“手机信令”");
        }else if(migrationZoom){flyToTopView(.8);migrationZoom=false}
        hideSignalTimeline();syncN();
        apply3DToCurrentLayer();
    }
    function updateSigUi(){
        const sd=signalRows[sigDay];if(!sd)return;
        $("sig-date").textContent=sd.date;
        $("sig-weekday").textContent=`${sd.weekday} · ${(sd.points/10000).toFixed(1)} 万点`;
        $("sig-shift").textContent=sigDay?`重心较前日 +${Number(sd.shift_km).toFixed(2)} km`:"迁移起点";
        $("sig-slider").value=sigDay;
        [...$("sig-dots").children].forEach((b,i)=>{b.classList.toggle("active",i===sigDay);b.setAttribute("aria-current",i===sigDay?"true":"false")});
    }
    function bindSignalControls(){
        if(sigBound||!signalRows.length)return;sigBound=true;
        $("sig-dots").innerHTML=signalRows.map((s,i)=>`<button type="button" data-i="${i}" aria-label="${s.date} ${s.weekday}">${s.date.slice(5)}</button>`).join("");
        $("sig-dots").onclick=e=>{const b=e.target.closest("button");if(b){stopSignalPlay();showSigDay(Number(b.dataset.i))}};
        $("sig-slider").max=signalRows.length-1;
        $("sig-slider").oninput=e=>{stopSignalPlay();showSigDay(Number(e.target.value))};
        $("sig-prev").onclick=()=>{stopSignalPlay();showSigDay((sigDay-1+signalRows.length)%signalRows.length)};
        $("sig-next").onclick=()=>{stopSignalPlay();showSigDay((sigDay+1)%signalRows.length)};
        $("sig-auto").onclick=()=>{
            if(signalTimer){stopSignalPlay();return}
            setSignalPlayButton(true);
            const tick=async()=>{signalTimer=null;if(!document.body.classList.contains("signal-timeline"))return;await showSigDay((sigDay+1)%signalRows.length);if(!document.body.classList.contains("signal-timeline"))return;signalTimer=setTimeout(tick,Number($("sig-speed").value)||800)};
            signalTimer=setTimeout(tick,Number($("sig-speed").value)||800);
        };
        $("sig-speed").onchange=()=>{if(signalTimer){clearTimeout(signalTimer);signalTimer=null;$("sig-auto").onclick()}};
    }
    function activateSignalTimeline(){
        bindSignalControls();
        document.querySelectorAll("#signal-timeline button,#signal-timeline input,#signal-timeline select").forEach(el=>el.disabled=false);
        document.body.classList.add("signal-timeline");$("signal-timeline").hidden=false;updateSigUi();
    }
    async function showSigDay(i){
        sigDay=Math.max(0,Math.min(signalRows.length-1,i));
        updateSigUi();
        layerSel.value="signal-time";
        await selectMap("signal-time");
    }
    /* ---------- 3D 格网：平面格网 ↔ 按数值拉伸的三维柱 ---------- */
    function syncTiltBtn(){
        const b=$("tilt"); if(!b)return;
        if(b.dataset.origHtml===undefined)b.dataset.origHtml=b.innerHTML;
        b.setAttribute("aria-pressed",String(grid3D));
        b.title=grid3D?"切换回 2D 平面俯视":"切换 3D 格网视图";
        b.innerHTML=grid3D?"<b>▣</b>2D":b.dataset.origHtml;
        if(grid3D)b.classList.add("is-3d");else b.classList.remove("is-3d");
    }
    function extrudeSpec(p){
        const fin=k=>{const v=Number(p?.[k]);return Number.isFinite(v)?v:null};
        if(fin("value")!==null)return {v:fin("value"),label:"格中位租金（元/㎡·月）"};
        if(fin("z_gi")!==null)return {v:Math.abs(fin("z_gi")),label:"|Gi* z|"};
        if(fin("total_7d")!==null)return {v:fin("total_7d"),label:"7 天活动点"};
        if(fin("points")!==null)return {v:fin("points"),label:"1 km 活动点"};
        if(fin("n_points")!==null)return {v:fin("n_points"),label:"格内样本点数"};
        if(fin("n")!==null)return {v:fin("n"),label:"格内样本数"};
        const med=["commercial_median","office_median","residential_median"].map(fin).filter(v=>v!==null);
        if(med.length)return {v:med.reduce((a,b)=>a+b,0)/med.length,label:"三类中位租金均值"};
        let hot=0;["commercial_hot","office_hot","residential_hot"].forEach(k=>{if(p?.[k]===true)hot++});
        if(hot)return {v:hot,label:"叠加热点类型数"};
        return null;
    }
    function applyGrid3D(layer,on){
        if(!layer||!viewer)return 0;
        const time=Cesium.JulianDate.now(),rows=[];
        for(const e of layer.entities.values){
            if(!e.polygon)continue;
            let p={};try{p=e.properties?.getValue?e.properties.getValue(time):(e.properties||{})}catch(_){}
            const sp=extrudeSpec(p);if(!sp)continue;
            rows.push([e,p,sp]);
        }
        if(!rows.length)return 0;
        const max=Math.max(...rows.map(x=>x[2].v),1e-9);
        for(const [e,p,sp] of rows){
            if(on){
                if(!e._grid3dPrev)e._grid3dPrev={material:e.polygon.material,outline:e.polygon.outline};
                const n=Math.max(0,sp.v)/max;
                const h=/热点/.test(sp.label)?(700+Math.sqrt(n)*3600):(650+Math.sqrt(n)*5400);
                let col=Cesium.Color.fromCssColorString(p.color||"#f1d7a5");if(!col)col=Cesium.Color.fromCssColorString("#f1d7a5");
                e.polygon.heightReference=Cesium.HeightReference.NONE;
                e.polygon.height=0;e.polygon.extrudedHeight=h;e.polygon.perPositionHeight=false;
                e.polygon.material=col.withAlpha(.90);e.polygon.outline=false;
            }else{
                e.polygon.extrudedHeight=undefined;e.polygon.height=undefined;
                e.polygon.heightReference=Cesium.HeightReference.CLAMP_TO_GROUND;
                if(e._grid3dPrev){e.polygon.material=e._grid3dPrev.material;e.polygon.outline=e._grid3dPrev.outline;}
            }
        }
        viewer.scene.requestRender();
        return rows.length;
    }
    function flyToGrid3D(){
        if(!viewer||!studyBounds)return;
        const v=safeViewport(),b=studyBounds;
        const lon=(b[0]+b[2])/2,lat=(b[1]+b[3])/2;
        const perLat=111132,perLon=111320*Math.cos(Cesium.Math.toRadians(lat));
        const fovy=viewer.camera.frustum.fovy||Math.PI/3,tanY=Math.tan(fovy/2),tanX=tanY*v.W/v.H;
        const width=(b[2]-b[0])*perLon,height=(b[3]-b[1])*perLat;
        const pitch=Cesium.Math.toRadians(-55);
        const fitW=width/(2*tanX*(v.right-v.left)/v.W);
        const fitH=height*Math.sin(-pitch)/(2*tanY*(v.bottom-v.top)/v.H);
        const range=Math.max(fitW,fitH)*1.08;
        const mpp=2*range*tanY/v.H;
        const centerLon=lon-(v.cx-v.W/2)*mpp/perLon;
        const centerLat=lat+(v.cy-v.H/2)*mpp/perLat;
        const center=Cesium.Cartesian3.fromDegrees(centerLon,centerLat,650);
        const enu=Cesium.Transforms.eastNorthUpToFixedFrame(center);
        const offset=new Cesium.Cartesian3(0,-range*Math.cos(pitch),-range*Math.sin(pitch));
        const destination=Cesium.Matrix4.multiplyByPoint(enu,offset,new Cesium.Cartesian3());
        viewer.camera.flyTo({destination,orientation:{heading:0,pitch,roll:0},duration:.95,complete:()=>viewer.scene.requestRender()});
        cameraInitialized=true;tilted=true;
    }
    function apply3DToCurrentLayer(){
        if(!grid3D)return;
        const n=applyGrid3D(activeLayers[0],true);
        if(!n){grid3D=false;syncTiltBtn();flyToTopView(.8);toast("当前图层没有可拉伸的格网，已回到平面视图");}
    }
    function toggleGrid3D(){
        if(!cesiumReady||!viewer){toast("3D 格网需要 Cesium/WebGL，当前为二维备用底图");return}
        if(!grid3D){
            const n=applyGrid3D(activeLayers[0],true);
            if(!n){toast("当前图层没有可拉伸的格网（点位 / 线图层不参与三维拉伸）");return}
            grid3D=true;syncTiltBtn();flyToGrid3D();
            const lab=extrudeSpec((()=>{try{const e=activeLayers[0]?.entities?.values?.find(x=>x.polygon);return e?.properties?.getValue?e.properties.getValue(Cesium.JulianDate.now()):{}}catch(_){return {}}})());
            toast("已切换为三维格网：柱高按"+(lab?.label||"格网数值")+"拉伸");
            const noteEl=$("cxe-note");if(noteEl)noteEl.textContent="三维格网已开启：柱高按「"+(lab?.label||"格网数值")+"」拉伸；切换图层会沿用三维，点击左侧「2D」回到平面。";
        }else{
            grid3D=false;applyGrid3D(activeLayers[0],false);syncTiltBtn();flyToTopView(.9);
            syncN();
            toast("已回到平面俯视");
        }
    }
    layerSel.onchange=()=>selectMap(layerSel.value).catch(e=>toast(e.message));
    nsel.onchange=async()=>{
        currentN=Number(nsel.value);
        if(sweep)showN(sweep.sweep.find(x=>x.n===currentN));
        await selectMap(layerSel.value).catch(e=>toast(e.message));
    };
    $("cxe-signal-open").onclick=()=>{if(!signalDaily.length){toast("当前没有实际手机信令图层");return}layerSel.value="signal-time";showSigDay(sigDay).catch(e=>toast(e.message))};
    const nArt=d.artifacts.find(a=>a.path===(ui.n_sweep||"tables/n_sweep.json"));
    try{if(nArt){sweep=await (await fetch(nArt.url)).json();showN(sweep.sweep.find(x=>x.n===currentN))}}catch(e){nbox.innerHTML=note("n 阈值数据读取失败："+e.message)}
    syncN();
    composite3DHandler=toggleGrid3D;
    syncTiltBtn();
    await selectMap(layerSel.value);
}

async function showGroup(id,{fit=false,refresh:refreshCatalog=false}={}){
    composite3DHandler=null;
    stopRentClusters();groupLegendTitle="";removeRentKde();removeRentLightbox();rentClusterStrip(false);
    groupMode=id;const gen=++groupGeneration;groupLegend=[];
    // 租金格局三个模块隐藏面板大标题（tab 已标明模块名）；综合分析保留。
    title("");
    mapTitle("专题研究成果",groupLabels[id],"数据接入");
    $("panel-content").innerHTML=groupTabs(id)+`<p>正在读取专题成果目录…</p>`;bindGroupTabs();
    // Remove previous historical thematic layer even when the new module has no data.
    const blank=renderMap("maps/boundary.geojson","group",null,fit);
    try{
        if(refreshCatalog||!groupCatalogRequest){
            const request=api("/api/group-results");
            groupCatalogRequest=request;
            request.catch(()=>{if(groupCatalogRequest===request)groupCatalogRequest=null});
        }
        if(id!=="composite"&&(refreshCatalog||!rentPublicationRequest)){
            const request=api("/api/rent/publications");
            rentPublicationRequest=request;
            request.catch(()=>{if(rentPublicationRequest===request)rentPublicationRequest=null});
        }
        const requests=[blank,groupCatalogRequest];
        if(id!=="composite")requests.push(rentPublicationRequest||Promise.resolve([]));
        const [ready,list,publications]=await Promise.all(requests),d=list.find(x=>x.id===id);
        if(gen!==groupGeneration||!["rent","composite"].includes(mode))return;
        if(!ready){$("panel-content").innerHTML=groupTabs(id)+note("基础地图未完成切换，请重新进入该模块。上一幅地图不代表本模块成果。");bindGroupTabs();return}
        if(gen!==groupGeneration||!["rent","composite"].includes(mode))return;
        // 统一成果发布：仅采信 state==="valid" 的发布，且取最近一次；无有效发布时回退原始专题成果。
        let pub=null;
        if(id!=="composite"){
            const valid=(Array.isArray(publications)?publications:[]).filter(p=>p.state==="valid")
                .sort((a,b)=>String(a.published_at).localeCompare(String(b.published_at)));
            pub=valid.at(-1)||null;
            if(!pub)rentSource[id]="member";
        }
        if(pub&&rentSource[id]!=="member")return renderUnifiedGroup(id,pub,{gen,fit});
        const refresh=`<button id="group-refresh" class="primary full">重新检查成果目录</button>`;
        const sourceSel=rentSourceSelector(pub,id),noPub=pub?"":note("当前没有有效的统一工作流发布成果；下面展示原始专题成果。完成三类批量运行并发布后，可切换统一成果。不加载伪造数据。");
        if(d.state!=="ready"){
            $("panel-content").innerHTML=groupTabs(id)+sourceSel+`<div class="group-empty"><small>数据专题 · ${d.state==="pending"?"待接入":"文件校验失败"}</small><h3>${esc(d.name)}</h3><p>${esc(d.message)}</p><p>请将经过审核的真实结果放入 <code>data/group_results/${id}/</code>，包含 manifest.json 与实际成果文件。</p></div>${refresh}${note("当前仅显示基础地理背景，不展示任何虚构租金热点、统计指标或研究结论。")}`;
            mapTitle("专题研究成果",d.name,d.state==="pending"?"数据待接入":"校验失败");
            bindRentSource(pub,id);
        }else{
            const meta=d.metadata,maps=d.artifacts.filter(x=>x.type==="geojson");
            if(id==="composite"&&meta.composite_ui){await renderCompositeExplorer(d,gen,refresh);return}
            const points=maps.find(a=>a.path==="layers/points.geojson");
            const thresholds=meta.rent_thresholds;
            const clusterReady=!!points&&id!=="composite"&&Array.isArray(thresholds)&&[4,5].includes(thresholds.length)&&thresholds.every((n,i)=>Number.isFinite(n)&&(i===0||n>thresholds[i-1]));
            const pointColors=clusterReady&&(points.legend.length===thresholds.length+1)?points.legend.map(item=>item.color):rentColors;
            // 三维租金柱对三类租金模块统一开放：点位图层均已注册到 commercialPoints/commercialPointLayers。
            const commercialPointsUrl=id!=="composite"?(points?.url||null):null;
            const kde=d.artifacts.find(a=>a.type==="image"&&/kde/i.test(a.path));
            $("panel-content").innerHTML=groupTabs(id)+rentSourceSelector(pub,id,`研究期间：${meta.period}\n研究范围：${meta.region}（原始专题成果）`)+noPub+`${maps.length?`<div class="form"><label><span class="layer-label-row">研究图层</span><select id="group-layer">${clusterReady?'<option value="cluster">聚类点</option>':""}${maps.map((a,i)=>`<option value="${i}"${a.url===commercialPointsUrl?` data-commercial-points="${esc(a.url)}"`:""}>${esc(a===points?"原始点位":a.path.includes("grid")&&!a.path.includes("hotspot")?"租金格网 · "+a.label:a.label)}</option>${i===0&&commercialPointsUrl?'<option value="columns">三维拉伸（租金柱）</option>':""}`).join("")}${kde?'<option value="kde">核密度图（结果图）</option>':""}</select></label></div>`:""}<div id="rent-original-metrics" class="metric-grid">${d.metrics.map(m=>metric(m.label,num(m.value,3),m.unit)).join("")}</div><h3>研究发现</h3>${d.findings.map(f=>`<div class="rent-finding"><p>${esc(f)}</p></div>`).join("")}${d.artifacts.filter(a=>a.type==="image").map(a=>`<div class="chart"><div class="chart-title">${esc(a.label)}</div><img class="group-image" src="${esc(a.url)}" alt="${esc(a.label)}"></div>`).join("")}<h3>成果文件</h3><div class="links">${d.artifacts.map(a=>`<a href="${esc(a.url)}" download>${esc(a.label)}</a>`).join("")}</div><details><summary>数据来源与方法</summary><p>来源：${esc(meta.source)}</p><p>方法：${esc(meta.method)}</p><p>单位：${esc(meta.unit)} · 展示坐标系：${esc(meta.crs)}</p></details>${note(meta.limitations)}${refresh}`;
            mapTitle("专题研究成果",d.name,rentPeriodTitle(meta.period));
            bindRentSource(pub,id);
            let selection=0;
            async function selectMap(value){
                const request=++selection,columns=value==="columns",cluster=value==="cluster",density=value==="kde";
                const a=columns?points:cluster?points:density?kde:maps[Number(value)];if(!a)return;
                if(commercialColumnLayer)setColumns(false); // 离开拉伸时还原点位
                stopRentClusters();
                rentClusterStrip(cluster); // 聚类状态条仅在聚类点图层显示
                const originalMetrics=$("rent-original-metrics");if(originalMetrics)originalMetrics.hidden=cluster;
                groupLegend=density?[]:a.legend.length?a.legend:[{label:a.label,color:"#f1d7a5"}];
                if(cluster){
                    groupLegend=pointColors.map((color,i)=>({color,label:i===0?"<"+thresholds[0]:i===thresholds.length?"≥"+thresholds.at(-1):thresholds[i-1]+"–<"+thresholds[i]}));
                }
                groupLegendTitle=cluster?"平均租金（元/㎡·月）":a===points?(id==="residential"?"小区月租金报价（元/㎡·月）":"挂牌租金（元/㎡·月）"):a.label;
                const ok=await renderMap("maps/boundary.geojson","group",cluster||density?null:a.url,false);
                if(gen!==groupGeneration||request!==selection)return;
                if(!ok){toast("研究图层未加载完成，保留上次地图");return}
                if(cluster){
                    const fc=await geo(a.url);
                    if(gen!==groupGeneration||request!==selection)return;
                    showRentClusters(fc,thresholds,pointColors);
                    $("legend").title=meta.rent_threshold_source||"";
                    legend("group");
                }else if(columns){
                    $("legend").removeAttribute("title");
                    if(!cesiumReady)toast("三维拉伸需要 Cesium/WebGL，当前为二维备用底图");
                    else setColumns(true);
                }else{
                    $("legend").removeAttribute("title");
                    if(density){
                        const image=[...document.querySelectorAll(".group-image")].find(el=>el.getAttribute("src")===a.url);
                        image?.closest(".chart")?.scrollIntoView({block:"nearest"});
                    }
                }
            }
            if(maps.length){
                const selector=$("group-layer");
                // 成果来源切换时保留研究图层意图：cluster/raw/columns/kde/grid/gi 双向映射
                const gridA=maps.find(a=>/grid/i.test(a.path)&&!/hotspot/i.test(a.path)),giA=maps.find(a=>/hotspot/i.test(a.path));
                const saved=rentLayerPick[id];
                const initial=saved==="cluster"&&clusterReady?"cluster"
                    :saved==="columns"&&commercialPointsUrl?"columns"
                    :saved==="kde"&&kde?"kde"
                    :saved==="raw"&&points?String(maps.indexOf(points))
                    :saved==="grid"&&gridA?String(maps.indexOf(gridA))
                    :saved==="gi"&&giA?String(maps.indexOf(giA)):null;
                if(initial&&[...selector.options].some(o=>o.value===initial))selector.value=initial;
                selector.onchange=()=>{const v=selector.value,c=v==="cluster"||v==="columns"||v==="kde"?v:maps[+v]===points?"raw":maps[+v]===gridA?"grid":maps[+v]===giA?"gi":null;
                    if(c)rentLayerPick[id]=c;else delete rentLayerPick[id];
                    selectMap(v).catch(e=>toast(e.message))};
                await selectMap(selector.value);
            }
        }
        if(gen===groupGeneration){bindGroupTabs();bindQm($("panel-content"));const refreshBtn=$("group-refresh");if(refreshBtn)refreshBtn.onclick=()=>showGroup(id,{refresh:true})}
    }catch(e){if(gen===groupGeneration)$("panel-content").innerHTML=groupTabs(id)+note(e.message)}
}

// ===== 统一工作流成果（发布机制）接入租金格局 =====
const RENT_IMAGE_TITLES={distribution:"租金频率分布",point_map:"租金点位",grid_map:"格网中位租金",
    kde_map:"样本点核密度",gi_map:"Gi* 热点与冷点",district_chart:"分区租金中位数",
    kde_overlay:"KDE 地理配准叠加（栅格图层用）"};
    /* 大标题用：去掉专题 period 末尾的（月份未提供）等括注；详情文本保留完整 period */
function rentPeriodTitle(p){return String(p||"").replace(/（[^）]*）\s*$/,"")}
function removeRentKde(){
    if(rentKdeLayer&&viewer&&!viewer.isDestroyed()&&viewer.imageryLayers.contains(rentKdeLayer))viewer.imageryLayers.remove(rentKdeLayer,true);
    rentKdeLayer=null;
}
async function showRentKde(overlayUrl,metaUrl){
    removeRentKde();
    if(!cesiumReady){toast("KDE 栅格叠加需要 Cesium/WebGL，当前为二维备用底图");return false}
    const meta=await geo(metaUrl);
    const provider=await Cesium.SingleTileImageryProvider.fromUrl(overlayUrl,
        {rectangle:Cesium.Rectangle.fromDegrees(...meta.bounds_wgs84)});
    rentKdeLayer=viewer.imageryLayers.addImageryProvider(provider);
    viewer.scene.requestRender();
    return true;
}
// ===== 租金格局研究面板：共享小工具 =====
function rentClusterStrip(show){const el=$("rent-cluster-strip");if(el)el.hidden=!show}
function rentPct(part,whole){return whole>0?num(part/whole*100,1)+"%":"—"}
const RENT_PUB_POINTS={}; // 发布点位缓存：键 publication_id/dataset，避免重复加载同一份 GeoJSON
async function rentPointsFc(pub,id,d){
    const key=pub.publication_id+"/"+id;
    if(!RENT_PUB_POINTS[key])RENT_PUB_POINTS[key]=await geo(d.points_url);
    return RENT_PUB_POINTS[key];
}
function rentDashSelect(name){
    const tabs=$("rent-dash-tabs");if(!tabs||!name)return;
    const btn=tabs.querySelector(`[data-dash="${name}"]`);
    if(btn&&!btn.classList.contains("active"))btn.click();
}
function rentGiCounts(counts){
    const hot=counts.hot||0,cold=counts.cold||0,ns=counts.not_significant||0;
    return {hot,cold,ns,testable:hot+cold+ns};
}
// ===== 租金格局研究面板：仪表盘图形（纯 SVG，不引第三方库） =====
function rentDonutHTML(counts){
    const {hot,cold,ns,testable}=rentGiCounts(counts);
    if(!testable)return `<div class="rent-dash-empty">当前数据不满足检验条件（可检验格网为 0），不展示显著性构成。</div>`;
    const segs=[["显著热点",hot,"#E97891"],["显著冷点",cold,"#78B3EF"],["不显著",ns,"#627B91"]];
    const R=50,C=2*Math.PI*R;let acc=0,arcs="";
    for(const [label,v,color] of segs){
        if(v<=0)continue;
        const len=v/testable*C,gap=Math.min(1.6,Math.max(len-1,.4));
        arcs+=`<circle r="${R}" cx="66" cy="66" fill="none" stroke="${color}" stroke-width="21" stroke-linecap="butt" stroke-dasharray="${(len-gap).toFixed(2)} ${(C-len+gap).toFixed(2)}" stroke-dashoffset="${(-acc).toFixed(2)}" transform="rotate(-90 66 66)"><title>${label}：${num(v)} 格（${rentPct(v,testable)}）· 点击切换到 Gi* 图层</title></circle>`;
        acc+=len;
    }
    const list=segs.map(([label,v,color])=>`<button type="button" class="rent-donut-row" data-gi-switch="1"><span class="sw" style="background:${color}"></span><span>${esc(label)}</span><b>${num(v)}</b><em>${rentPct(v,testable)}</em></button>`).join("");
    return `<div class="rent-donut"><svg viewBox="0 0 132 132" class="rent-svg rent-donut-svg">${arcs}<text x="66" y="62" text-anchor="middle" font-size="21" fill="#E6EFF7" font-weight="600" font-family="Arial,sans-serif">${num(testable)}</text><text x="66" y="78" text-anchor="middle" font-size="9.5" fill="#92ABBF">可检验格网</text></svg><div class="rent-donut-list">${list}</div></div><p class="rent-dash-note">占比分母为可检验格网数（${num(testable)}）；不可检验与样本不足格网不计入。点击类别切换到 Gi* 图层查看空间分布。</p>`;
}
function rentHistSVG(values,median){
    if(!values||!values.length)return `<div class="rent-dash-empty">暂无样本数据，无法绘制频率分布。</div>`;
    const bins=18,min=values[0],max=values.at(-1),span=max-min||1;
    const counts=new Array(bins).fill(0);
    for(const v of values)counts[Math.min(bins-1,Math.floor((v-min)/span*bins))]++;
    const peak=Math.max(...counts),W=340,H=136,bw=W/bins;
    const bars=counts.map((c,i)=>{
        if(!c)return "";
        const h=Math.max(c/peak*94,1.5),x=i*bw,y=112-h;
        return `<rect x="${(x+.6).toFixed(1)}" y="${y.toFixed(1)}" width="${(bw-1.2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="#4f93ad" opacity=".8"><title>${(min+i/bins*span).toFixed(1)}–${(min+(i+1)/bins*span).toFixed(1)} 元/㎡·月 · ${num(c)} 条</title></rect>`;
    }).join("");
    const showM=median!=null&&median>=min&&median<=max,mx=showM?((median-min)/span*W):null;
    /* 中位数标注避让：左上角固定有「记录数 · 峰值」标签（y=14），虚线靠左时标注下移一行；靠右放不下时锚定到虚线左侧 */
    const mLabel=showM?(()=>{
        const label=`中位数 ${num(median,1)}`;
        let x,y,anchor;
        if(mx<118){x=Math.min(mx+5,W-60);y=30;anchor="start"}
        else if(mx+5+58<W){x=mx+5;y=18;anchor="start"}
        else{x=mx-5;y=18;anchor="end"}
        return `<text x="${x.toFixed(1)}" y="${y}" text-anchor="${anchor}" font-size="10" fill="#E8C766" font-family="Arial,sans-serif">${label}</text>`;
    })():"";
    return `<svg viewBox="0 0 ${W} ${H}" class="rent-svg" role="img" aria-label="租金频率分布直方图">${bars}
        ${showM?`<line x1="${mx.toFixed(1)}" x2="${mx.toFixed(1)}" y1="10" y2="112" stroke="#E8C766" stroke-dasharray="4 3" stroke-width="1.3"/>${mLabel}`:""}
        <line x1="0" x2="${W}" y1="112.5" y2="112.5" stroke="#385469" stroke-width="1"/>
        <text x="1" y="127" font-size="9.5" fill="#92ABBF" font-family="Arial,sans-serif">${num(min,1)}</text>
        <text x="${W-1}" y="127" font-size="9.5" fill="#92ABBF" text-anchor="end" font-family="Arial,sans-serif">${num(max,1)} 元/㎡·月</text>
        <text x="1" y="14" font-size="9.5" fill="#92ABBF">记录数 · 峰值 ${num(peak)} 条</text></svg>
    <p class="rent-dash-note">基于当前发布成果的 ${num(values.length)} 条真实样本；虚线为点位租金中位数。悬停查看分组范围与样本数量。</p>`;
}
function rentDistrictSVG(rows){
    if(!rows||!rows.length)return "";
    const MINN=30,ok=rows.filter(r=>r.n>=MINN).sort((a,b)=>b.median-a.median),low=rows.filter(r=>r.n<MINN).sort((a,b)=>b.median-a.median);
    const ordered=[...ok,...low],maxM=Math.max(...rows.map(r=>r.median),1),H=ordered.length*21+6;
    const bars=ordered.map((r,i)=>{
        const w=Math.max(2,r.median/maxM*225),y=i*21+3,lowN=r.n<MINN;
        return `<text x="60" y="${y+12}" font-size="10.5" fill="${lowN?"#7d94a5":"#cfe3ea"}" text-anchor="end">${esc(r.district)}${lowN?"*":""}</text>
        <rect x="66" y="${y+3}" width="${w.toFixed(1)}" height="12" rx="2" fill="${lowN?"#54707f":"#4f93ad"}" opacity="${lowN?".7":".9"}"><title>${esc(r.district)}：中位数 ${num(r.median,1)} 元/㎡·月 · n=${num(r.n)}${lowN?"（样本有限，不参与排名）":""}</title></rect>
        <text x="${(72+w).toFixed(1)}" y="${y+12}" font-size="10" fill="#a9c3d1" font-family="Arial,sans-serif">${num(r.median,1)}</text>`;
    }).join("");
    return `<svg viewBox="0 0 340 ${H}" class="rent-svg" role="img" aria-label="分区租金中位数对比">${bars}</svg>
    <p class="rent-dash-note">按点位租金中位数排序（样本数 ≥ ${MINN} 条的区域）；* 样本有限，仅供参考，不参与排名。</p>`;
}
function rentCoverageHTML(cov,counts,parameters){
    const {hot,cold}=rentGiCounts(counts);
    const rows=[["非空格网",cov.occupied],[`达到最低样本数（≥${parameters.min_n} 条）`,cov.eligible],["可检验格网",cov.testable],["显著集聚（热点 + 冷点）",hot+cold]];
    const max=Math.max(cov.occupied,1);
    const bars=rows.map(([label,v])=>`<div class="rent-cov-row"><span>${esc(label)}</span><div class="rent-cov-bar"><i style="width:${Math.min(100,v/max*100).toFixed(1)}%"></i></div><b>${num(v)}</b></div>`).join("");
    const breakdown=[["无样本",counts.no_samples||0],["样本不足",counts.insufficient||0],["不可检验",counts.untestable||0],["不显著",counts.not_significant||0]];
    return `<div>${bars}
    <div class="rent-cov-rate"><span>格网可检验率（可检验 / 非空格网）</span><div class="rent-progress"><i style="width:${cov.occupied>0?(cov.testable/cov.occupied*100).toFixed(1):"0"}%"></i></div><b>${cov.occupied>0?rentPct(cov.testable,cov.occupied):"不可计算"}</b></div>
    <div class="rent-cov-break">${breakdown.map(([l,v])=>`<span>${esc(l)} ${num(v)}</span>`).join("")}</div>
    <p class="rent-dash-note">该比率表示格网可检验比例，不是全市地理面积覆盖率，也不是模型准确率。零显著热点说明当前样本口径下未检出显著集聚，不等于模型失效。</p></div>`;
}
function rentGalleryHTML(pub,s){
    const pngs=s.images.filter(n=>n.endsWith(".png")&&!n.includes("kde_overlay"));
    if(!pngs.length)return `<div class="rent-dash-empty">当前发布版本没有图件。</div>`;
    return `<div class="rent-gallery">${pngs.map(n=>{
        const name=n.split("/").at(-1),key=Object.keys(RENT_IMAGE_TITLES).find(k=>name.startsWith(k+"."));
        const svgN=n.replace(".png",".svg"),svg=s.images.includes(svgN)?publishedUrl(pub,svgN):null;
        return `<figure class="rent-thumb" data-full="${esc(publishedUrl(pub,n))}" data-title="${esc(key||name)}" data-png="${esc(publishedUrl(pub,n))}" data-svg="${esc(svg||"")}"><img loading="lazy" src="${esc(publishedUrl(pub,n))}" alt="${esc(key||name)}"><figcaption>${esc(key||name)}</figcaption></figure>`;
    }).join("")}</div><p class="rent-dash-note">图件均来自当前选定发布版本；点击缩略图放大预览，可下载 PNG / SVG。</p>`;
}
function rentLightbox(figure){
    removeRentLightbox();
    const el=document.createElement("div");el.id="rent-lightbox";
    el.innerHTML=`<div class="rent-lightbox-card"><header><strong>${esc(figure.dataset.title)}</strong><button type="button" id="rent-lightbox-close" aria-label="关闭预览">×</button></header><img src="${esc(figure.dataset.full)}" alt="${esc(figure.dataset.title)}"><div class="links"><a href="${esc(figure.dataset.png)}" download>PNG 下载</a>${figure.dataset.svg?`<a href="${esc(figure.dataset.svg)}" download>SVG 矢量下载</a>`:""}</div></div>`;
    el.onclick=e=>{if(e.target===el||e.target.id==="rent-lightbox-close")removeRentLightbox()};
    document.body.appendChild(el);rentLightboxEl=el;
    const onKey=e=>{if(e.key==="Escape"){removeRentLightbox();document.removeEventListener("keydown",onKey)}};
    document.addEventListener("keydown",onKey);
}
function removeRentLightbox(){if(rentLightboxEl){rentLightboxEl.remove();rentLightboxEl=null}}
let rentLightboxEl=null;
function rentFindingsHTML(s,cov,counts){
    const {hot,cold,testable}=rentGiCounts(counts),items=[];
    if(testable>0){
        items.push([hot===0&&cold===0?"未检出显著集聚（如实显示）":"存在显著的局部租金集聚",
            hot===0&&cold===0?`${num(testable)} 个可检验格网中未检出显著热点或冷点（BH 校正 α=${s.parameters.alpha}）。`
                :`${num(testable)} 个可检验格网中检出 ${num(hot)} 个热点、${num(cold)} 个冷点（BH 校正 α=${s.parameters.alpha}）。`]);
    }else items.push(["当前数据不满足检验条件","可检验格网为 0，无法进行 Gi* 显著性判断。"]);
    if(cov.occupied>0)items.push(["样本覆盖存在局限",`${num(cov.occupied)} 个非空格网中 ${num(cov.testable)} 个可检验，占 ${rentPct(cov.testable,cov.occupied)}；结果仅代表有样本覆盖的区域。`]);
    items.push(["点位租金水平",`${num(s.n)} 条${esc(s.metadata.sample_definition)}，点位租金中位数 ${num(s.median,2)} 元/㎡·月。`]);
    return items.map(([t,e])=>`<div class="rent-finding"><strong>${esc(t)}</strong><p>${esc(e)}</p></div>`).join("");
}
function rentSourceSelector(pub,id,tip){
    if(id==="composite")return "";
    return `<div class="form"><label><span class="layer-label-row">成果来源${tip?qmText(tip,"成果来源说明"):""}</span><select id="rent-source">
        ${pub?`<option value="unified" ${rentSource[id]!=="member"?"selected":""}>统一工作流成果（${pub.parameters.scale_m} m · ${esc(String(pub.published_at).slice(0,10))} 发布）</option>`:""}
        <option value="member" ${!pub||rentSource[id]==="member"?"selected":""}>原始专题成果</option>
    </select></label></div>`;
}
function bindRentSource(pub,id){
    const sel=$("rent-source");
    if(sel)sel.onchange=e=>{rentSource[id]=e.target.value;showGroup(id)};
}
function unifiedParamsText(p){
    return `${p.scale_m} m 格网 · 中位数聚合 · 每格最少 ${p.min_n} 条 · ${p.weights==="distance"?"固定距离 "+p.radius_m+" m":"最近邻 "+p.neighbors+" 格"} · BH 校正 α=${p.alpha} · ${p.permutations} 次置换 · seed ${p.seed}`;
}
function publishedUrl(pub,name){
    return "/published-rent/"+pub.publication_id+"/"+name.split("/").map(encodeURIComponent).join("/");
}
async function renderUnifiedGroup(id,pub,{gen,fit=false}={}){
    const d=pub.datasets[id],s=d?.summary;
    mapTitle("统一租金成果",groupLabels[id],s?s.scale_m+" m · "+(pub.scale_status==="formal"?"正式":"探索性 · 候选尺度"):"发布");
    // ① 成果信息：收进「成果来源」旁的问号提示，不再单独占一行
    const metaTip=s?`观测期 ${rentPeriodTitle(s.metadata.period)} · ${pub.scale_status==="formal"?"正式成果":"探索性成果（候选尺度，未作最终参数确认）"} · 发布 ${pub.publication_id.slice(0,8)}（${String(pub.published_at).slice(0,10)}）\n分析尺度 ${s.parameters.scale_m} m 格网 · 中位数聚合 · ${pub.grid_reference.crs} · 成果来源 统一工作流`:"";
    $("panel-content").innerHTML=groupTabs(id)+rentSourceSelector(pub,id,metaTip)+(s?"<p>正在加载统一成果…</p>":note("该发布缺少"+groupLabels[id]+"成果，请检查发布完整性或重新发布。"));
    bindRentSource(pub,id);bindGroupTabs();
    if(!s)return;
    removeRentLightbox();
    const breaks=pub.unified_grid_legend.breaks,cov=s.coverage.find(c=>c.scale_m===s.scale_m)||s.coverage.at(-1),counts=s.status_counts;
    const paramsText=unifiedParamsText(s.parameters);
    const layers=[["cluster","聚类点"],["raw","原始点位"],["columns","三维柱"],["grid","格网中位数"],["kde","KDE 核密度"],["gi","Gi* 显著热点"],["charts","统计图"]];
    const rentPick=layers.some(l=>l[0]===rentLayerPick[id])?rentLayerPick[id]:"cluster";
    // ①（已并入成果来源问号提示）
    // ② 核心指标：中位数第一重点，样本次之；细分隔线代替两张大卡片，全面板只出现一次
    const hero=`<div class="rent-hero">
        <div class="rent-hero-main"><small>点位租金中位数</small><strong>${num(s.median,2)}</strong><em>元/㎡·月 · 点位口径</em></div>
        <div class="rent-hero-sub"><small>有效样本</small><strong>${num(s.n)}</strong><em>条 · ${esc(s.metadata.sample_definition)}</em></div>
    </div>`;
    // ③ 研究图层
    const layerSel=`<div class="form rent-layer-form"><label>研究图层<select id="group-layer">${layers.map(([v,t])=>`<option value="${v}"${v===rentPick?" selected":""}>${t}</option>`).join("")}</select></label></div>`;
    // ④ 核心研究仪表盘（二级标签，默认空间集聚）
    const dash=`<div class="rent-dash-tabs" id="rent-dash-tabs" role="tablist">
        <button type="button" class="active" data-dash="spatial">空间集聚</button>
        <button type="button" data-dash="dist">租金分布</button>
        <button type="button" data-dash="cov">覆盖质量</button>
        <button type="button" data-dash="gal">研究图件</button></div>
    <div id="rent-dash">
        <div class="rent-dash-pane" data-pane="spatial">${rentDonutHTML(counts)}</div>
        <div class="rent-dash-pane" data-pane="dist" hidden><div id="rent-dist-pane"><p class="muted">正在读取样本分布…</p></div></div>
        <div class="rent-dash-pane" data-pane="cov" hidden>${rentCoverageHTML(cov,counts,s.parameters)}</div>
        <div class="rent-dash-pane" data-pane="gal" hidden>${rentGalleryHTML(pub,s)}</div>
    </div>`;
    // ⑩ 模型参数与数据质量（折叠，默认收起；保留全部质量警告）
    const paramRows=[
        ["数据集版本",`${esc(d.data_version)}（元数据 ${esc(d.metadata_version)}）`],
        ["实际观测时间",`${esc(s.metadata.observation_date)}（${esc(s.metadata.period)}）`],
        ["样本定义",esc(s.metadata.sample_definition)],
        ["坐标基准",`WGS84 · 状态 ${esc(d.coordinate_status)}`],
        ["分析投影",esc(pub.grid_reference.crs)],
        ["格网尺度与原点",`${s.parameters.scale_m} m · 原点 (${esc(pub.grid_reference.origin_m.join(", "))}) m`],
        ["最低样本数",`每格 ≥ ${s.parameters.min_n} 条`],
        ["KDE 带宽",`${s.parameters.bandwidth_m} m`],
        ["Gi* 空间权重",s.parameters.weights==="distance"?`固定距离带 ${s.parameters.radius_m} m`:`最近邻 ${s.parameters.neighbors} 格`],
        ["置换次数",`${s.parameters.permutations} 次`],
        ["显著性水平与校正",`α = ${s.parameters.alpha} · BH 校正`],
        ["随机种子",`seed ${s.parameters.seed}`],
        ["研究范围",s.parameters.region==="all"?"全市（all）":esc(s.parameters.region)],
        ["发布 / 运行编号",`${esc(pub.publication_id)} / ${esc(pub.run_id)}`],
    ];
    const paramsDetails=`<details><summary>模型参数与数据质量（完整参数与研究限制）</summary>
        <dl class="rent-param-list">${paramRows.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
        <p>分析口径：rent-hotspots-v1 · ${esc(paramsText)} · 三类租金完全一致。</p>
        ${pub.warnings.map(w=>note(w)).join("")}${d.pending.map(p=>note(p)).join("")}${note(pub.candidate_note)}${note("已发布成果与 data/rent_results、data/group_results 原始成果相互独立；后续运行、迁移与尺度实验不会覆盖本发布。")}
    </details>`;
    $("panel-content").innerHTML=groupTabs(id)+rentSourceSelector(pub,id,metaTip)+hero+layerSel+dash
        +`<h3>研究发现</h3>`+rentFindingsHTML(s,cov,counts)+paramsDetails;
    bindQm($("panel-content"));bindGroupTabs();
    bindRentSource(pub,id); // 完整面板重建了选择器，必须重新绑定成果来源切换
    // 仪表盘二级标签切换（面板内容预构建，切换不重新请求）
    const dashTabs=$("rent-dash-tabs");
    dashTabs.querySelectorAll("button").forEach(b=>b.onclick=()=>{
        dashTabs.querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b));
        document.querySelectorAll("#rent-dash .rent-dash-pane").forEach(p=>p.hidden=p.dataset.pane!==b.dataset.dash);
    });
    // Gi* 环形图类别点击 → 切换地图到 Gi* 图层
    document.querySelectorAll("[data-gi-switch]").forEach(el=>el.onclick=()=>{
        const sel=$("group-layer");
        if(sel&&sel.value!=="gi"){sel.value="gi";rentLayerPick[id]="gi";sel.dispatchEvent(new Event("change"))}
    });
    // 图件缩略图 → 灯箱预览（PNG / SVG 下载）
    document.querySelectorAll(".rent-thumb").forEach(t=>t.onclick=()=>rentLightbox(t));
    // 租金分布 pane：基于发布点位真实值计算直方图与分区中位数（缓存复用，不重复请求）
    rentPointsFc(pub,id,d).then(fc=>{
        const pane=$("rent-dist-pane");if(!pane)return;
        const values=fc.features.map(f=>f?.properties?.value).filter(v=>typeof v==="number"&&Number.isFinite(v)&&v>=0).sort((a,b)=>a-b);
        const med=v=>{const a=v.slice().sort((x,y)=>x-y),m=a.length>>1;return a.length%2?a[m]:(a[m-1]+a[m])/2};
        const byDistrict=new Map();
        for(const f of fc.features){
            const p=f?.properties;if(!p||typeof p.value!=="number"||!Number.isFinite(p.value)||p.value<0)continue;
            const key=p.district||"未分区",r=byDistrict.get(key)||{district:key,values:[]};
            r.values.push(p.value);byDistrict.set(key,r);
        }
        const rows=[...byDistrict.values()].map(r=>({district:r.district,n:r.values.length,median:med(r.values)}));
        pane.innerHTML=`<h4 class="rent-dash-title">租金频率分布</h4>${rentHistSVG(values,s.median)}
            <h4 class="rent-dash-title">分区租金对比（点位中位数）</h4>${rentDistrictSVG(rows)||`<div class="rent-dash-empty">暂无分区统计。</div>`}`;
    }).catch(()=>{const pane=$("rent-dist-pane");if(pane)pane.innerHTML=`<div class="rent-dash-empty">样本数据加载失败，暂无分布图。</div>`});
    let selection=0;
    async function selectUnified(value){
        const request=++selection;
        removeRentKde();
        if(commercialColumnLayer)setColumns(false);
        stopRentClusters();
        rentClusterStrip(value==="cluster");
        if(value==="gi")rentDashSelect("spatial");
        if(value==="charts")rentDashSelect("gal");
        const loadBase=async()=>renderMap("maps/boundary.geojson","group",null,value==="cluster"&&fit);
        let ok;
        if(value==="cluster"){
            groupLegend=pub.unified_grid_legend.legend;groupLegendTitle="绝对租金 · 统一分级（元/㎡·月）";
            $("legend").removeAttribute("title");
            ok=await loadBase();
            if(gen!==groupGeneration||request!==selection)return;
            if(!ok){toast("基础地图未完成切换，保留上一幅地图");return}
            const fc=await rentPointsFc(pub,id,d);
            if(gen!==groupGeneration||request!==selection)return;
            showRentClusters(fc,breaks,rentColors);
            legend("group");
        }else if(value==="raw"){
            groupLegend=pub.unified_grid_legend.legend;groupLegendTitle="原始租金点位 · 绝对租金统一分级（元/㎡·月）";
            $("legend").removeAttribute("title");
            ok=await renderMap("maps/boundary.geojson","group",d.points_url,value&&fit);
        }else if(value==="columns"){
            groupLegend=pub.unified_grid_legend.legend;groupLegendTitle="三维租金柱 · 点位租金统一分级（元/㎡·月）";
            $("legend").removeAttribute("title");
            ok=await renderMap("maps/boundary.geojson","group",d.points_url,false);
            if(gen!==groupGeneration||request!==selection)return;
            if(!ok){toast("研究图层未加载完成，保留上次地图");return}
            if(!cesiumReady)toast("三维拉伸需要 Cesium/WebGL，当前为二维备用底图");
            else setColumns(true);
            return;
        }else if(value==="grid"){
            groupLegend=pub.unified_grid_legend.legend;groupLegendTitle=pub.unified_grid_legend.title;
            $("legend").removeAttribute("title");
            ok=await renderMap("maps/boundary.geojson","group",d.grid_url,false);
        }else if(value==="kde"){
            groupLegend=[];groupLegendTitle="KDE 样本核密度 · 深色高密度（kde.tif 地理配准叠加）";
            $("legend").removeAttribute("title");
            ok=await loadBase();
            if(gen!==groupGeneration||request!==selection)return;
            if(!ok){toast("基础地图未完成切换，保留上一幅地图");return}
            legend("group");
            await showRentKde(d.kde_overlay_url,d.kde_overlay_meta_url);
            return;
        }else if(value==="gi"){
            groupLegend=s.gi_legend;groupLegendTitle="Gi* · BH 校正（统一热点/冷点/不显著/不可检验/样本不足）";
            $("legend").removeAttribute("title");
            ok=await renderMap("maps/boundary.geojson","group",d.gi_star_url,false);
        }else{
            groupLegend=[];groupLegendTitle="";
            ok=await loadBase();
            if(gen!==groupGeneration||request!==selection)return;
            return;
        }
        if(gen!==groupGeneration||request!==selection)return;
        if(!ok)toast("研究图层未加载完成，保留上次地图");
    }
    const selector=$("group-layer");
    selector.onchange=()=>{rentLayerPick[id]=selector.value;selectUnified(selector.value).catch(e=>toast(e.message))};
    await selectUnified(selector.value);
}

init();
