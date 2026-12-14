# Agent 前端接入清单（6 号 → 2 号）

> **状态：2026-12-13 后端适配并入；2026-12-14 起叠加「AI 前端局部更新补丁」，以补丁前端为准**
> 五个前端文件（`app.js` / `app.css` / `agent.html` / `agent.js` / `agent.css`）已按补丁覆盖；`web/index.html` 仍未改——补丁 `app.js` 通过 `$('panel-content').innerHTML` 动态注入「打开助手」入口，不依赖 `index.html` 新增节点。
> 后端适配路线保留：`mode=ai` 仍由 `agent/planner.py` + `/api/plan` 承接；补丁另提供独立助手页与入口，两者并存属预期行为。
> 原因是 2 号当初就把 `plan.origin === "deepseek_tool_plan"` 和 `plan.model` 的渲染写好了（`app.js` L431），只差后端返回这两个字段。

---

## 1. 三个入口，别搞混

| 入口 | 文件 | 状态 | 用途 |
|---|---|---|---|
| 大屏内的 AI 模式 | `web/app.js` L425 / L434 | ✅ **已可用**（有 key 时下拉解锁） | 课堂演示主线 |
| 独立页 | `web/agent.html` + `agent.js` + `agent.css` | ✅ 可用 | 不依赖 `app.js`，可直接访问 `/agent.html` |
| `agent_min` 自带 demo | `深圳数据/demo/js/agent.js` | ⚠️ 独立 Flask 服务 | 开发参考，不搬进仓库 |

---

## 2. 并入方式：后端适配（历史）+ 前端补丁覆盖（当前）

### 2.1 改了 `engine/server.py` 两处（6 号地盘）

| 位置 | 原来 | 现在 |
|---|---|---|
| `catalog()` | `"ai_available":False`（写死） | `"ai_available":_agent_llm_ready()`，另加 `"agent_available":True` |
| `POST /api/plan` 的 ai 分支 | `raise ValueError("待接入…")` | `from agent.planner import ai_plan`，用模型抽取参数后交给 `research.make_plan` |

`_agent_llm_ready()` 只在「有 key 且 openai 可导入」时返回 `True`，任何异常都当 `False`，所以下拉框不会在没配 key 时假解锁。

### 2.2 新增 `engine/agent/planner.py`

只做一件事：**模型从自然语言里抽取 `start_year / end_year / region_id`**，然后立刻交给 `research.make_plan` 校验。

- 年份仍由 `make_plan` 校正：模型给 2011 也只会得到「建议 2010，须人工确认」；
- 区域非法则回退到表单区域，并写进 `warnings`；
- 模型调用失败 → `origin="fallback_form"`、`model=None`，并在 `warnings` 写明「本次使用表单参数，未使用 AI 规划」——**绝不把降级包装成 AI 规划**。

### 2.3 前端历史状态（补丁覆盖前的逐条对照，留档）

| `app.js` 位置 | 逻辑 | 为什么不用改 |
|---|---|---|
| L425 | `!catalog.ai_available` 时禁用下拉 | 后端现在返回真实值，无需前端改动 |
| L434 | `api("/api/plan",{mode,start_year,end_year,region_id,question})` | 后端 ai 分支已接收这组字段 |
| L431 | `plan.origin==="deepseek_tool_plan"?"DeepSeek 规划 / "+plan.model:"本地确定性规划"` | 后端现在返回 `origin` 与 `model` |
| L440 | `api("/api/runs",{plan_id,confirmed:true})` + `poll` | 执行仍走原引擎，结果结构未变 |
| `displayResult()` | 读 `result.stats.*` | 未改结果结构，`stats` 仍在 |

> ⚠️ 2026-12-14：本节仅为历史记录；五个前端文件已按补丁覆盖，行号与渲染逻辑以现文件为准。

---

## 3. 两种环境下的真实行为

| 场景 | `catalog.ai_available` | 下拉框 | 点「制定方案」 |
|---|---|---|---|
| 未配 `DEEPSEEK_API_KEY` | `false` | 灰置，提示「AI 入口待 6 号接入」 | 无法选择（前端挡住） |
| 配了 key，但 key 无效 | `true` | 可用 | 返回计划但 `origin="fallback_form"`，warnings 记录 401 原因 |
| 配了有效 key | `true` | 可用 | `origin="deepseek_tool_plan"`，显示「DeepSeek 规划 / deepseek-v4-flash」 |

第二行是关键设计：**有 key 但调不通时不会假装成功**，也不会报错卡住用户，而是明确降级并留痕。

---

## 4. 测试相应更新（`tests/acceptance_api.py`）

原脚本有两条断言是**针对「未接入」写的**，行为变了必须跟着改：

| 行 | 原断言 | 现断言 |
|---|---|---|
| L78 | `ai_available is False` | `ai_available` 是布尔值 + `agent_available is True` |
| L99-100 | `status==400 and "待接入" in error` | 有 key → 断言 `origin=="deepseek_tool_plan"`；无 key → 断言 400 且错误含 `api_key` |

⚠️ 注意：**如果本机配了有效 key，L99 那条会真的调用模型**（花钱、耗时、受网络影响）。批量回归时建议不设 key，把联网验证单独做。

本机验证结果（无 key）：`TOTAL: PASS`；
`python engine/agent/test_planner.py` 5 组离线用例全 PASS（含 2011 修正、非法区域回退、调用失败降级）。

---

## 5. `/api/agent/*` 仍然独立可用

大屏走的是适配路径，但通用接口没有废弃，独立页与外部调用仍在用：

| 路径 | 说明 |
|---|---|
| `GET /api/agent/status` | 工具数、`llm_available`、区域目录 |
| `GET /api/agent/tools` | 12 个工具清单 |
| `POST /api/agent/plan` | 确定性计划（不调模型） |
| `POST /api/agent/runs` | 确认后执行，返回 `run_id` |
| `GET /api/agent/runs/{id}` | 状态 + 事件 + 通用 `result`（`metrics/artifacts/checks`） |
| `POST /api/agent/chat` | LLM 工具链一次闭环（非 SSE） |

**若将来要让大屏显示通用 `result`（指标卡 + 产物下载链接）**，才需要改 `displayResult()`：按 `result.metrics` / `result.artifacts[].relative_url` 渲染。这是可选升级，不是当前必需。

补丁覆盖后，独立助手页 `agent.js` 已成为 `/api/agent/*` 的实际消费方，本节接口表仍然有效。

---

## 6. 验收

```powershell
.\run.bat
# 浏览器打开（必须走 http，不能双击 html 文件）
http://127.0.0.1:8011/index.html          # 大屏 → 连续执行页
http://127.0.0.1:8011/agent.html          # 独立页

python engine/agent/test_planner.py       # 离线：抽取/修正/降级
python engine/agent/smoke_test.py         # 接口：plan→确认→执行→结果
python tests/acceptance_api.py            # 平台回归
```

手动验证 2011 门禁：连续执行页把起始年填 **2011** → 制定方案 → 应出现「2011 年无真实栅格 → 建议 2010 年」，未点确认不执行。

---

## 7. 遗留建议（不阻塞）

1. ~~`renderPlan()` 不显示 `plan.warnings`~~（补丁已处理：展示真实方案修正 / 降级警告；以现文件为准）。
2. 大屏 `displayResult()` 仍按历史 `stats` 渲染，通用 `metrics` 暂未用上——见第 5 节。
3. `ai_available` 每次 `/api/catalog` 会读一次 `.env`（几毫秒），量级可忽略。

---

## 8. 明确不做的

- 不搬 `agent_min/demo/` 进仓库（那会变成第二套展示层）。
- 不在前端存 API key（key 只在 Python 侧读取）。补丁同样未在前端存 Key（补丁 README 明确）；填写仍只在 `engine/agent/.env`。
- 不声称「模型自主规划已验证」：`plan/runs` 是确定性执行，只有参数抽取用了模型。
