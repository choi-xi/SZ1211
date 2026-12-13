# Agent 前端接入清单（6 号 → 2 号）

> 目的：让大屏 `web/index.html` 里的「DeepSeek / 6号 Agent（待接入）」真正可用。
> 现状：后端 `/api/agent/*` 已实现并有自测；大屏前端尚未接。
> 分工：`web/app.js` 归 2 号维护，6 号只提供接口与字段约定。以下每一处都由 2 号决定是否采纳。

---

## 0. 现在有三个入口，别搞混

| 入口 | 文件 | 状态 | 用途 |
|---|---|---|---|
| **独立页**（推荐先看） | `web/agent.html` + `web/agent.js` + `web/agent.css` | ✅ 可用 | 6 号新增，不依赖 `app.js`，浏览器直接访问 `/agent.html` |
| 大屏内 AI 模式 | `web/app.js` L425 / L434 | ⛔ 灰置 | 显示「待接入」，需要下面 4 处改动 |
| `agent_min` 自带 demo | `深圳数据/demo/js/agent.js` | ⚠️ 独立服务 | 调 Flask 的 `/api/agent`（SSE），与平台不同源，只作开发参考 |

**不建议**把 `深圳数据/demo/` 整个搬进仓库：那是另一套静态站点（有自己的 map/detail/insight 模块），和 `web/` 是两套前端，合并会制造第二套展示层。

---

## 1. 路线 A：只挂链接（零风险，5 分钟）

大屏右上角或页签加一个入口即可，`app.js` 一行都不用改：

```html
<!-- web/index.html，放在 header 的 .status 旁边 -->
<a class="link" href="agent.html">AI 分析助手</a>
```

适合：课堂演示时想展示「agent 是一个能独立跑通的模块」。

---

## 2. 路线 B：并入大屏「连续执行」页（需要改 4 处）

### 2.1 后端先改：让 `ai_available` 反映真实状态

`engine/server.py` L25 现在是硬编码：

```python
"ai_available":False}
```

改成（6 号负责，等 2 号确认后再动）：

```python
"ai_available": _agent_ready()}
```

**注意顺序**：`ai_available=true` 只是把下拉解锁。如果前端还没改（2.2/2.3），用户选了 AI 模式仍然会调到 `/api/plan` 并收到 400「待接入」——比灰着更糟。**所以先改前端，再打开开关。**

### 2.2 制定方案：AI 模式走 `/api/agent/plan`

`web/app.js` L434 现在固定调 `/api/plan`：

```js
plan=await api("/api/plan",{mode:form.mode,...});
```

改为：

```js
const url = form.mode === "ai" ? "/api/agent/plan" : "/api/plan";
const payload = form.mode === "ai"
  ? {question: form.question,
     parameters: {start_year: form.start, end_year: form.end, region_id: form.region}}
  : {mode: form.mode, start_year: form.start, end_year: form.end,
     region_id: form.region, question: form.question};
plan = await api(url, payload);
```

两边返回都含 `plan_id / steps / corrections / engine_signature`，所以 `renderPlan()`（L431）**不用改**。

### 2.3 执行与轮询：走 `/api/agent/runs`

`web/app.js` L440：

```js
const {run_id} = await api("/api/runs",{plan_id:plan.plan_id,confirmed:true});
sourceJob = await poll(run_id, ...)                  // poll 打的是 /api/runs/{id}
```

改为：

```js
const {run_id} = await api("/api/agent/runs",{plan_id:plan.plan_id,confirmed:true});
sourceJob = await poll(run_id, j=>{sourceJob=j;renderJob(j,"run-slot")},
                       id => `/api/agent/runs/${id}`);   // poll 增加 url 构造参数
```

事件字段两边一致（`step/state/elapsed_ms/message`），`renderJob`（L437 附近）**不用改**。

### 2.4 结果渲染：读通用 `result`

大屏现在按历史专用结构读 `result.stats.*`。agent 返回的是协议通用结构：

```json
{
  "dataset_id": "sz-course-grid-v1",
  "workflow_id": "8f3c…",
  "engine_signature": "174fe92ea0d5d8ca",
  "parameters": {"start_year": 2010, "end_year": 2023, "region_id": "all"},
  "metrics": [{"label":"起始建设用地","value":950.0,"unit":"km²"}, …],
  "artifacts": [{"type":"geojson","relative_url":"/runs/<id>/change.geojson","label":"change_map"}],
  "checks": {"net_identity": true, …},
  "warnings": ["1 km 离散分类整格面积估计…"],
  "summary": "2010–2023 建设用地 950.00→1000.00 km²，净增 +50.00 km²（全域共同有效范围）"
}
```

两种办法任选：

- **A（推荐，改动小）**：`displayResult()` 里加一层适配 —— 若 `result.metrics` 存在，就用 `metrics` 渲染指标卡、用 `artifacts[].relative_url` 渲染下载链接；否则走原来的 `stats` 分支。
- **B（改动大）**：让 6 号在后端同时输出 `stats` 字段（兼容层）。若 2 号希望这样，告知 6 号，10 分钟内可加。

---

## 3. 前端可用到的接口与字段

| 方法与路径 | 入参 | 返回 |
|---|---|---|
| `GET /api/agent/status` | — | `{agent, tools, llm_available, engine_signature, dataset_id, years, regions[{id,label,description}], endpoints[]}` |
| `GET /api/agent/tools` | — | `{count, tools:[{name,description}]}` |
| `POST /api/agent/plan` | `{question, parameters:{start_year,end_year,region_id}}` | `{plan_id, steps[], corrections[], parameters, engine_signature, warnings[], requires_confirmation}` |
| `POST /api/agent/runs` | `{plan_id, confirmed:true}` | `{run_id}`；未确认返回 400 |
| `GET /api/agent/runs/{run_id}` | — | `{run_id, state, events[], result, message, plan}` |
| `POST /api/agent/chat` | `{question}` | `{question, events[], answer, tools_used[]}`（**一次性返回，非 SSE**） |

`llm_available` 是**真实状态**：没配 `DEEPSEEK_API_KEY` 就是 `false`。前端应据此禁用对话区并显示「未配置 key」，而不是假装可用。

---

## 4. 验收（改完自测）

```powershell
.\run.bat                                  # 8011
# 浏览器
http://127.0.0.1:8011/agent.html           # 独立页：应显示「12 个工具 · 模型未配置 key」
http://127.0.0.1:8011/index.html           # 大屏：连续执行页，AI 模式可选

python engine/agent/smoke_test.py          # 接口回归，应全 PASS
python tests/acceptance_api.py             # 历史工作流回归，应 TOTAL: PASS
```

手动验证 2011 门禁：在「连续执行」页把起始年填 **2011** → 制定方案 → 应出现
「2011 年无真实栅格 → 建议 2010 年。确认后才使用建议年份」，且未点确认前不会执行。

---

## 5. 明确不做的

- 不改 `web/app.js` 现有任何一行（由 2 号改）。
- 不把 `agent_min/demo/` 搬进仓库。
- 不在前端存 API key（key 只在 Python 侧读取）。
- 不声称「模型自主规划已验证」：`plan/runs` 是确定性流程，只有 `chat` 用了模型，且当前未联网实测。
