/* agent.js —— AI 分析助手独立页
 * 接口：/api/agent/status | /api/agent/chat | /api/agent/plan | /api/agent/runs
 * 与 web/app.js 完全解耦：不改动大屏任何逻辑，仅新增本页。
 */
(function () {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const API = {
    status: "/api/agent/status",
    chat: "/api/agent/chat",
    plan: "/api/agent/plan",
    runs: "/api/agent/runs",
    run: (id) => "/api/agent/runs/" + id,
  };

  let busy = false;
  let status = null;
  let plan = null;
  let flowBusy = false;
  let lastRound = null;
  const stepLabels = {inspect_data:"检查数据与区域",detect_change:"检测建设用地变化",calculate_centroids:"计算空间重心",calculate_transitions:"统计土地转移",validate_results:"校验面积与输出",export_report:"导出研究成果"};
  const examples = [
    ["用地变化与来源", "比较2000年和2023年深圳建设用地面积，并通过地类转移矩阵说明新增建设用地主要来源。报告面积、占比和数据局限。"],
    ["重心轨迹", "计算深圳12期建设用地几何重心轨迹，说明2005—2023年首尾位移及方向，区分累计路径与首尾位移。"],
    ["土地市场与经济", "分析1999—2022年深圳土地市场金额（研究整理值）阶段变化及GDP对照，说明阶段划分依据，不把相关性解释为因果。"],
    ["异常年份检查", "先检查真实观测年份；比较2011年与2023年深圳建设用地，若2011年缺数据，请说明最近可用年份，再用建议年份重新计算。"],
    ["住宅租金网格探索", "先列出租金数据目录并检查住宅租金表字段，再对有效坐标及租金数值做默认0.005度格网中位数统计，最少3个样本，报告前5个高值网格及局限。若文件缺失，请停止并说明。"],
    ["宏观经济背景", "分析1980—2023年深圳GDP、人口及三次产业结构变化，说明数据覆盖范围与缺失情况。"]
  ];

  /* ---------------- 极简 Markdown（标题/粗体/列表/表格/代码） ---------------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  }
  function inline(s) {
    return esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  }
  function md2html(md) {
    const lines = String(md || "").replace(/\r/g, "").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*\|/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || "")) {
        const head = line.split("|").slice(1, -1).map((c) => c.trim());
        i += 2;
        const rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          rows.push(lines[i].split("|").slice(1, -1).map((c) => c.trim()));
          i++;
        }
        out.push("<table><thead><tr>" + head.map((h) => `<th>${inline(h)}</th>`).join("") +
          "</tr></thead><tbody>" +
          rows.map((r) => "<tr>" + r.map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>").join("") +
          "</tbody></table>");
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) { out.push(`<div class="md-h">${inline(h[2])}</div>`); i++; continue; }
      if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
          items.push(`<li>${inline(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
          i++;
        }
        out.push(`<ul>${items.join("")}</ul>`);
        continue;
      }
      if (!line.trim()) { i++; continue; }
      out.push(`<p>${inline(line)}</p>`);
      i++;
    }
    return out.join("");
  }

  function el(tag, cls, html) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }

  function api(url, body) {
    const opt = body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    };
    return fetch(url, opt).then(async (r) => {
      let data = {};
      try { data = await r.json(); } catch (e) { data = {}; }
      if (!r.ok) throw new Error(data.error || ("HTTP " + r.status));
      return data;
    });
  }

  /* ---------------- 对话：一次 HTTP 请求，结束后展示实际事件 ---------------- */
  const log = () => $("#log");
  const hideKey = (s) => String(s ?? "").replace(/sk-[A-Za-z0-9_-]{8,}/g,"sk-[已隐藏]");
  function explainError(err) {
    const m=hideKey(err.message||err);
    if(/401|authentication|invalid api key/i.test(m)) return "API Key 无效或认证失败，请检查 engine/agent/.env。";
    if(/402|insufficient balance/i.test(m)) return "DeepSeek 余额不足，请检查赠金或充值余额。";
    if(/429|rate limit/i.test(m)) return "请求受到限制，请稍后重试。";
    if(/timeout|timed out|connection|failed to fetch/i.test(m)) return "后端或网络连接异常，请检查服务与网络。";
    if(/openai|brotlicffi|output_buffer_limit/i.test(m)) return "Agent 依赖可能未安装或版本不兼容："+m;
    return m;
  }
  function addUser(text) { $("#empty")?.remove(); log().appendChild(el("div","msg msg-user",esc(hideKey(text)).replace(/\n/g,"<br>"))); }
  let pending = [];
  function addToolCall(ev) {
    const box=el("div","tool");
    const args=ev.args&&Object.keys(ev.args).length?Object.entries(ev.args).map(([k,v])=>`${k}=${typeof v==='object'?JSON.stringify(v):v}`).join(", "):"无参数";
    box.innerHTML=`<span class="tool-dot">·</span><b>${esc(ev.name)}</b><span class="tool-args">第 ${esc(ev.round??'?')} 轮 · ${esc(hideKey(args))}</span>`;
    pending.push({ev,box,done:false});log().appendChild(box);
  }
  function markToolResult(ev) {
    const match=pending.find(p=>!p.done&&p.ev.name===ev.name&&p.ev.round===ev.round);
    if(!match)return;match.done=true;const box=match.box;
    box.classList.add(ev.ok?"tool-ok":"tool-fail");box.querySelector('.tool-dot').textContent=ev.ok?"✓":"✕";
    box.appendChild(el("div","tool-sum",esc(hideKey(ev.summary))));
    if(ev.artifacts?.length)box.appendChild(el("div","tool-sum","产物记录："+esc(hideKey(JSON.stringify(ev.artifacts)))));
  }
  function scroll(){const l=log();l.scrollTo({top:l.scrollHeight,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"})}
  function updateButtons(){const ready=!!status?.llm_available;$("#send").disabled=busy||!ready;$("#clearBtn").disabled=busy;$("#refreshStatus").disabled=busy||flowBusy;$("#copyAnswer").disabled=busy||!lastRound?.answer;$("#exportRound").disabled=busy||!lastRound;$("#fillExample").disabled=busy;$("#q").disabled=busy;$("#exampleSelect").disabled=busy}
  async function ask(question) {
    if(busy)return;
    if(!status?.llm_available){$("#tip").textContent="模型未就绪：检查 Key 及 openai 依赖，或使用右侧免 Key 流程。";return;}
    busy=true;lastRound=null;pending=[];updateButtons();
    const began=performance.now(),startedAt=new Date().toISOString();
    $("#elapsed").textContent="本轮执行中…";$("#tip").textContent="正在调用模型与本地工具。接口为非流式，完成后一次性展示真实调用记录。";
    addUser(question);scroll();
    try{
      const res=await api(API.chat,{question});
      (res.events||[]).forEach(ev=>{if(ev.kind==='tool_call')addToolCall(ev);else if(ev.kind==='tool_result')markToolResult(ev);else if(ev.kind==='answer')log().appendChild(el('div','msg msg-bot md',md2html(hideKey(ev.text))))});
      const results=(res.events||[]).filter(ev=>ev.kind==='tool_result'),good=results.filter(ev=>ev.ok).length;
      const failed=results.length-good;
      lastRound={started_at:startedAt,elapsed_ms:Math.round(performance.now()-began),state:!res.answer?'no_answer':!good?'no_successful_tool':failed?'completed_with_tool_errors':'completed',...res};
      if(!res.answer)$("#tip").textContent="本轮未返回结论，请查看工具记录。";
      else if(!good)$("#tip").textContent="本轮没有成功的工具结果；请勿将回答视为已经验证的数据结论。";
      else $("#tip").textContent=`本轮返回 · 成功 ${good} 次 / 失败 ${failed} 次工具调用。请核对工具摘要与数据边界。`;
    }catch(err){const message=explainError(err);log().appendChild(el('div','msg msg-err',esc(message)));lastRound={question:hideKey(question),started_at:startedAt,elapsed_ms:Math.round(performance.now()-began),state:'error',error:message,events:[]};$("#tip").textContent="本轮失败："+message;}
    finally{busy=false;$("#elapsed").textContent=`本轮总耗时 ${(lastRound.elapsed_ms/1000).toFixed(2)} 秒（浏览器往返，非单工具耗时）`;updateButtons();scroll();}
  }
  function downloadRound(){if(!lastRound)return;const blob=new Blob([hideKey(JSON.stringify(lastRound,null,2))],{type:'application/json;charset=utf-8'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='agent_round_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
  async function copyAnswer(){if(!lastRound?.answer)return;try{await navigator.clipboard.writeText(hideKey(lastRound.answer));$("#tip").textContent="本轮回答已复制。"}catch(e){$("#tip").textContent="复制不可用，请手动选择回答文字或导出本轮记录。"}}
  /* ---------------- 确定性流程（与大屏的基准任务独立） ---------------- */
  /* 连续执行各阶段渲染后自动平滑滚动到对应区块；用户偏好减少动效时改为直接定位 */
  function smoothScrollTo(el){
    if(!el)return;
    const behavior=matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth";
    el.scrollIntoView({behavior,block:"start"});
  }
  function lockFlow(value){flowBusy=value;['#startYear','#endYear','#region','#planBtn','#confirmBtn'].forEach(id=>{if($(id))$(id).disabled=value||(!status&&id==='#planBtn')});updateButtons()}
  function invalidate(){if(plan){plan=null;$("#planSlot").innerHTML='<div class="note">参数已修改，请重新制定方案。</div>'}}
  function renderPlan(p){
    const params=p.parameters||{};const region=(status?.regions||[]).find(r=>r.id===params.region_id);
    const corr=(p.corrections||[]).map(c=>`<div class="note">${esc(c.requested)} 年 → 建议 ${esc(c.suggested)} 年。${esc(c.reason||'确认后才使用建议年份。')}</div>`).join('');
    const warnings=(p.warnings||[]).map(w=>`<div class="note">${esc(w)}</div>`).join('');
    $("#planSlot").innerHTML=`<div class="plan"><h4>2 / 人工确认方案（本地确定性）</h4><p class="sub">${esc(params.start_year)}—${esc(params.end_year)} · ${esc(region?.label||params.region_id)} · 签名 ${esc(p.engine_signature)}</p>${corr}<ol>${(p.steps||[]).map(s=>`<li>${esc(stepLabels[s]||s)}</li>`).join('')}</ol><details><summary>研究边界与警告</summary>${warnings}</details><button class="primary full" id="confirmBtn">确认方案并连续执行</button></div>`;
    $("#confirmBtn").onclick=runSource;
    smoothScrollTo($("#planSlot"));
  }
  async function runSource(){
    if(!plan||flowBusy)return;lockFlow(true);$("#runSlot").innerHTML='<div class="plan"><h4>3 / 真实执行记录</h4><p class="sub" id="runState">正在提交…</p><div class="steps" id="steps"></div></div>';$("#resultSlot").innerHTML='';smoothScrollTo($("#runSlot"));
    try{const {run_id}=await api(API.runs,{plan_id:plan.plan_id,confirmed:true});let job=null;
      for(let i=0;i<300;i++){job=await api(API.run(run_id));renderSteps(job.events||[]);$("#runState").textContent=`任务 ${run_id.slice(0,10)} · ${ {running:'执行中',success:'成功',error:'失败'}[job.state]||job.state}`;if(job.state!=='running')break;await new Promise(r=>setTimeout(r,400))}
      if(job?.state==='error')throw Error(job.message||'计算失败');
      if(job?.state!=='success')throw Error('等待运行状态超时，不代表任务已经失败；运行ID '+run_id);
      renderResult(job.result||{},run_id);
    }catch(err){$("#resultSlot").innerHTML=`<div class="note">${esc(explainError(err))}</div>`;smoothScrollTo($("#resultSlot"))}finally{lockFlow(false)}
  }
  function renderSteps(events){const box=$("#steps");if(!box)return;const last=new Map();events.forEach(e=>last.set(e.step||e.tool,e));box.innerHTML=Object.entries(stepLabels).map(([name,label])=>{const e=last.get(name)||{};const st=e.state||'pending';const extra=st==='error'?(e.message||'失败'):st==='success'?`${e.elapsed_ms??'—'} ms`:st==='running'?'执行中':'待执行';return `<div class="step ${esc(st)}"><span>${st==='success'?'✓':st==='error'?'✕':'·'}</span><span>${esc(label)}</span><span class="state">${esc(extra)}</span></div>`}).join('')}
  function renderResult(r,rid){const metrics=(r.metrics||[]).map(m=>`<div class="metric"><small>${esc(m.label)}</small><strong>${m.value==null?'—':Number(m.value).toFixed(2)}</strong><small>${esc(m.unit||'')}</small></div>`).join('');const checks=Object.entries(r.checks||{});const links=(r.artifacts||[]).filter(a=>String(a.relative_url).startsWith('/runs/'+rid+'/')).map(a=>`<a href="${esc(a.relative_url)}" download>${esc(a.label||a.type)}</a>`).join('');$("#resultSlot").innerHTML=`<div class="plan"><h4>4 / 真实结果</h4><p class="sub">${esc(r.summary||'')}</p><div class="metrics">${metrics}</div><div class="checks">质量校验：${checks.filter(([k,v])=>v).length}/${checks.length} · ${checks.map(([k,v])=>`${v?'✓':'✕'} ${esc(k)}`).join(' · ')}</div><div class="links">${links}<a href="/runs/${rid}/plan.json" download>plan.json</a><a href="/runs/${rid}/agent_result.json" download>agent_result.json</a></div><details><summary>数据限制</summary>${(r.warnings||[]).map(w=>`<div class="note">${esc(w)}</div>`).join('')}</details></div>`;smoothScrollTo($("#resultSlot"))}
  /* ---------------- 初始化及状态 ---------------- */
  async function loadStatus(){
    const pill=$("#statusPill");$("#refreshStatus").disabled=true;
    try{status=await api(API.status);const llm=!!status.llm_available;const prev=$("#region").value;pill.className='pill '+(llm?'ok':'warn');pill.innerHTML=`<i></i> ${esc(status.tools)} 个工具 · ${llm?'调用条件就绪':'模型未就绪'}`;$("#region").innerHTML=(status.regions||[]).map(r=>`<option value="${esc(r.id)}">${esc(r.label||r.id)}</option>`).join('');if((status.regions||[]).some(r=>r.id===prev))$("#region").value=prev;$("#observedYears").textContent='真实观测年：'+(status.years||[]).join('、');$("#tip").textContent=llm?'已检测到 Key 和依赖；实际认证、余额及网络以模型请求结果为准。':'未检测到 Key 或依赖。请配置 engine/agent/.env 并安装依赖；右侧本地流程仍可用。';$("#planBtn").disabled=flowBusy;
    }catch(err){status=null;pill.className='pill warn';pill.innerHTML='<i></i> 后端状态不可用';$("#tip").textContent='连不上 Agent 状态接口：请运行 .\\run.bat 后刷新状态。';$("#planBtn").disabled=true;}
    try{const t=await api('/api/agent/tools');$("#toolList").innerHTML=(t.tools||[]).map(x=>`<div class="tool-entry"><code>${esc(x.name)}</code><span>${esc(x.description)}</span></div>`).join('')||'未返回工具清单。'}catch(err){$("#toolList").textContent='工具清单读取失败：'+explainError(err)}
    updateButtons();
  }
  function init(){
    $("#exampleSelect").innerHTML+=examples.map((e,i)=>`<option value="${i}">${esc(e[0])}</option>`).join('');
    $("#fillExample").onclick=()=>{const v=$("#exampleSelect").value;if(v!==''){$("#q").value=examples[Number(v)][1];$("#q").focus()}};
    $("#refreshStatus").onclick=()=>{if(!busy&&!flowBusy)loadStatus()};$("#copyAnswer").onclick=copyAnswer;$("#exportRound").onclick=downloadRound;
    $("#form").addEventListener('submit',e=>{e.preventDefault();const v=$("#q").value.trim();if(!v||busy)return;if(!status?.llm_available){$("#tip").textContent='模型未就绪，请先配置 Key 并刷新状态。';return}$("#q").value='';ask(v)});
    $("#q").addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$("#form").requestSubmit()}});
    $("#clearBtn").onclick=()=>{if(busy)return;log().innerHTML='<div class="empty" id="empty">选择示例或输入一个完整研究问题，再点击分析。</div>';lastRound=null;pending=[];$("#elapsed").textContent='尚未执行';$("#tip").textContent='已清空本页记录。';updateButtons()};
    ['#startYear','#endYear','#region'].forEach(id=>$(id).addEventListener(id==='#region'?'change':'input',invalidate));
    $("#planBtn").onclick=async()=>{if(flowBusy||!status)return;const start=Number($("#startYear").value),end=Number($("#endYear").value);plan=null;if(!$("#startYear").value||!$("#endYear").value||!Number.isInteger(start)||!Number.isInteger(end)||start>=end){$("#planSlot").innerHTML='<div class="note">起始年份必须小于结束年份，且为整数。</div>';return}lockFlow(true);$("#planSlot").textContent='正在检查方案…';$("#runSlot").innerHTML='';$("#resultSlot").innerHTML='';try{plan=await api(API.plan,{question:'建设用地变化分析',parameters:{start_year:start,end_year:end,region_id:$("#region").value}});renderPlan(plan)}catch(err){$("#planSlot").innerHTML=`<div class="note">${esc(explainError(err))}</div>`}finally{lockFlow(false)}};
    updateButtons();$("#planBtn").disabled=true;loadStatus();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
