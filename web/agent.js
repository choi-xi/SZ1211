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

  /* ---------------- 极简 Markdown（标题/粗体/列表/表格/代码） ---------------- */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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

  /* ---------------- 对话 ---------------- */
  const log = () => $("#log");

  function addUser(text) {
    const empty = $("#empty");
    if (empty) empty.remove();
    log().appendChild(el("div", "msg msg-user", esc(text).replace(/\n/g, "<br>")));
  }
  function addToolCall(ev) {
    const args = ev.args && Object.keys(ev.args).length
      ? Object.entries(ev.args).map(([k, v]) => `${k}=${v}`).join(", ")
      : "无参数";
    const box = el("div", "tool");
    box.dataset.name = ev.name;
    box.innerHTML = `<span class="tool-dot">·</span><b>${esc(ev.name)}</b>` +
                    `<span class="tool-args">${esc(args)}</span>`;
    log().appendChild(box);
  }
  function markToolResult(ev) {
    const all = log().querySelectorAll(`.tool[data-name="${ev.name}"]`);
    const box = all[all.length - 1];
    if (!box) return;
    box.classList.add(ev.ok ? "tool-ok" : "tool-fail");
    box.querySelector(".tool-dot").textContent = ev.ok ? "✓" : "✕";
    box.appendChild(el("div", "tool-sum", esc(ev.summary)));
  }
  function addAnswer(text) {
    log().appendChild(el("div", "msg msg-bot md", md2html(text)));
  }
  function scroll() { const l = log(); l.scrollTop = l.scrollHeight; }

  async function ask(question) {
    if (busy) return;
    if (!status || !status.llm_available) {
      $("#tip").textContent = "未配置 DEEPSEEK_API_KEY，对话不可用；右侧确定性流程仍可完整演示。";
      return;
    }
    busy = true;
    $("#send").disabled = true;
    $("#tip").textContent = "分析中… 工具调用会逐条出现在上方";
    addUser(question);
    scroll();
    try {
      const res = await api(API.chat, { question: question });
      (res.events || []).forEach((ev) => {
        if (ev.kind === "tool_call") addToolCall(ev);
        else if (ev.kind === "tool_result") markToolResult(ev);
        else if (ev.kind === "answer") addAnswer(ev.text);
        scroll();
      });
      if (!res.answer) $("#tip").textContent = "本轮没有拿到结论，看上方工具返回。";
      else $("#tip").textContent = "完成。使用工具：" + (res.tools_used || []).join(" → ");
    } catch (err) {
      log().appendChild(el("div", "msg msg-err", esc(err.message)));
      scroll();
    } finally {
      busy = false;
      $("#send").disabled = false;
    }
  }

  /* ---------------- 确定性流程 ---------------- */
  function renderPlan(p) {
    const params = p.parameters || {};
    const region = (status && status.regions || []).find((r) => r.id === params.region_id);
    const regionText = region ? (region.label || region.id) : params.region_id;
    const corr = (p.corrections || []).map((c) =>
      `<div class="note">${c.requested} 年无真实栅格 → 建议 ${c.suggested} 年。确认后才使用建议年份。</div>`
    ).join("");
    const steps = (p.steps || []).map((s) => `<li>${esc(s)}</li>`).join("");
    $("#planSlot").innerHTML = `
      <div class="plan">
        <h4>2 / 人工确认方案</h4>
        <p class="sub">${esc(params.start_year)}—${esc(params.end_year)} ·
          ${esc(regionText)} · 签名 ${esc(p.engine_signature)}</p>
        ${corr}
        <ol>${steps}</ol>
        <button class="primary full" id="confirmBtn">确认方案并连续执行</button>
      </div>`;
    $("#confirmBtn").onclick = runSource;
  }

  async function runSource() {
    if (!plan) return;
    $("#confirmBtn").disabled = true;
    $("#runSlot").innerHTML = `<div class="plan"><h4>3 / 执行中</h4><div class="steps" id="steps"></div></div>`;
    try {
      const { run_id } = await api(API.runs, { plan_id: plan.plan_id, confirmed: true });
      let job = null;
      for (let i = 0; i < 240; i++) {
        job = await api(API.run(run_id));
        renderSteps(job.events || []);
        if (job.state !== "running") break;
        await new Promise((r) => setTimeout(r, 400));
      }
      if (!job) throw new Error("没有拿到运行状态");
      if (job.state === "error") {
        $("#resultSlot").innerHTML = `<div class="note">执行失败：${esc(job.message || "")}</div>`;
        return;
      }
      renderResult(job.result || {});
    } catch (err) {
      $("#resultSlot").innerHTML = `<div class="note">${esc(err.message)}</div>`;
      $("#confirmBtn").disabled = false;
    }
  }

  function renderSteps(events) {
    const box = $("#steps");
    if (!box) return;
    box.innerHTML = events.map((e) => {
      const st = e.state || "";
      const extra = e.state === "error" ? (e.message || "") :
        (e.elapsed_ms != null ? e.elapsed_ms + " ms" : "");
      return `<div class="step ${esc(st)}"><span>${st === "success" ? "✓" : st === "error" ? "✕" : "·"}</span>` +
             `<span>${esc(e.step || e.tool || "")}</span><span class="state">${esc(extra)}</span></div>`;
    }).join("");
  }

  function renderResult(r) {
    const metrics = (r.metrics || []).map((m) =>
      `<div class="metric"><small>${esc(m.label)}</small>` +
      `<strong>${m.value == null ? "—" : Number(m.value).toFixed(2)}</strong>` +
      `<small>${esc(m.unit || "")}</small></div>`).join("");
    const checks = Object.entries(r.checks || {})
      .map(([k, v]) => `${v ? "✓" : "✕"} ${esc(k)}`).join(" · ");
    const links = (r.artifacts || []).map((a) =>
      `<a href="${esc(a.relative_url)}" download>${esc(a.label || a.type)}</a>`).join("");
    $("#runSlot").innerHTML = "";
    $("#resultSlot").innerHTML = `
      <div class="plan">
        <h4>4 / 结果</h4>
        <p class="sub">${esc(r.summary || "")}</p>
        <div class="metrics">${metrics}</div>
        <div class="checks">质量校验：${checks}</div>
        <div class="links">${links || "<span class='sub'>无产物</span>"}</div>
      </div>`;
  }

  /* ---------------- 初始化 ---------------- */
  async function loadStatus() {
    const pill = $("#statusPill");
    try {
      status = await api(API.status);
      const llm = status.llm_available;
      pill.className = "pill " + (llm ? "ok" : "warn");
      pill.innerHTML = `<i></i> ${status.tools} 个工具 · 模型${llm ? "已连接" : "未配置 key"}`;
      $("#region").innerHTML = (status.regions || [])
        .map((r) => `<option value="${esc(r.id)}">${esc(r.label || r.id)}</option>`).join("");
      if (!llm) {
        $("#tip").textContent =
          "未检测到 DEEPSEEK_API_KEY：对话区不可用（这是真实状态，不是加载失败）。右侧确定性流程不需要 key。";
        $("#send").disabled = true;
      }
    } catch (err) {
      pill.className = "pill warn";
      pill.innerHTML = "<i></i> 服务未启动";
      $("#tip").textContent = "连不上 /api/agent/status：先运行 .\\run.bat，再刷新本页。";
      $("#send").disabled = true;
    }
  }

  function init() {
    $("#form").addEventListener("submit", (e) => {
      e.preventDefault();
      const v = $("#q").value.trim();
      if (!v) return;
      $("#q").value = "";
      ask(v);
    });
    $("#q").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        $("#form").requestSubmit();
      }
    });
    document.querySelectorAll(".chip").forEach((b) => {
      b.addEventListener("click", () => ask(b.textContent.trim()));
    });
    $("#clearBtn").addEventListener("click", () => {
      $("#log").innerHTML = `<div class="empty" id="empty"><p>试试这些问题：</p><div class="chips">
        <button class="chip">比较 2000 年和 2023 年建设用地变化</button>
        <button class="chip">新增建设用地主要来自哪些地类</button>
        <button class="chip">建设用地重心这些年往哪移动</button>
        <button class="chip">1980 到 2023 年 GDP 和人口变化</button></div></div>`;
      document.querySelectorAll(".chip").forEach((b) => {
        b.addEventListener("click", () => ask(b.textContent.trim()));
      });
      $("#tip").textContent = "";
    });
    $("#planBtn").addEventListener("click", async () => {
      const start = parseInt($("#startYear").value, 10);
      const end = parseInt($("#endYear").value, 10);
      if (!(start < end)) {
        $("#planSlot").innerHTML = `<div class="note">起始年必须小于结束年。</div>`;
        return;
      }
      $("#planBtn").disabled = true;
      $("#runSlot").innerHTML = "";
      $("#resultSlot").innerHTML = "";
      try {
        plan = await api(API.plan, {
          question: "建设用地变化分析",
          parameters: { start_year: start, end_year: end, region_id: $("#region").value },
        });
        renderPlan(plan);
      } catch (err) {
        $("#planSlot").innerHTML = `<div class="note">${esc(err.message)}</div>`;
      } finally {
        $("#planBtn").disabled = false;
      }
    });
    loadStatus();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
