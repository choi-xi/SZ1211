# engine/agent —— 6 号 Agent

唯一主 Agent 层。职责见 `integration/联调协议.md` §1：**工具注册、连续执行、输入输出传递、人工确认、异常恢复、运行记录**，结果通过 API 交给 2 号。
不另起第二套任务引擎，计算全部复用 `engine/research.py`。

## 目录

```
engine/agent/
├── contract.py     接口契约：ok()/fail()/guard/check。所有工具必须按它返回
├── bridge.py       把 2 号已有的 history_tools / advanced_research 转成契约形状（不复制数据）
├── tools.py        工具注册表：12 个工具的 JSON Schema + dispatch
├── mini_agent.py   Agent 主循环（DeepSeek 函数调用），命令行 REPL
├── adapter.py      /api/agent/* 适配层，把结果转成协议通用 result
└── smoke_test.py   自测：计划 → 确认 → 执行 → 结果校验
```

## 跑起来

```powershell
# 仓库根目录
pip install -r config/requirements.txt -r config/agent_requirements.txt

python engine/agent/smoke_test.py        # 不需要 key，验证接口与计算链路
python engine/agent/mini_agent.py --dry-run   # 不需要 key，验证工具链路
python engine/agent/test_planner.py      # 不需要 key，验证 AI 规划的抽取与修正逻辑
.\run.bat                                # 平台本体，agent 接口在同端口下
```

要用模型（大屏 AI 模式 / 对话），配一次 key，二选一：

```powershell
# 方式 A：当前窗口临时生效
$env:DEEPSEEK_API_KEY="sk-你的key"

# 方式 B（推荐）：复制模板后填自己的 key，长期生效
Copy-Item engine/agent/.env.example engine/agent/.env
# 然后编辑 engine/agent/.env 填入 DEEPSEEK_API_KEY=sk-...
```

`.env` 已被 `.gitignore` 忽略，不会提交也不会随仓库分发；`.env.example` 里只有占位符。
**每个人填自己的 key**，不要把别人的 key 写进仓库或模板。

不配 key 也能用：AI 下拉会灰置（这是真实状态，不是故障），「连续执行」的确定性流程完整可用。

租金类工具需要课程原始数据目录（含 `03类型三：小区信息数据`）。仓库里没有这些大文件，按以下顺序自动查找，也可显式指定：

```powershell
$env:SZ_DATA_DIR="D:\文件\课程\大三上\数据挖掘导论\深圳数据"
```

查找顺序：`SZ_DATA_DIR` → `<repo>/raw` → `<repo 同级>/深圳数据` → 仓库根。

## 接口

两条路径分工不同，**不要混淆成「模型自主规划已验证」**：

| 接口 | 说明 | 需要 key |
|---|---|---|
| `GET /api/agent/tools` | 已注册工具清单 | 否 |
| `POST /api/agent/plan` | `{question,parameters:{start_year,end_year,region_id}}` → 计划 + 年份修正建议 + `requires_confirmation` | 否 |
| `POST /api/agent/runs` | `{plan_id,confirmed:true}` → `run_id`；未确认一律拒绝 | 否 |
| `GET /api/agent/runs/{run_id}` | `{state,events,result,message}` | 否 |
| `POST /api/agent/chat` | `{question,dry_run}` → LLM 工具链一次闭环，返回事件序列 + 回答 | 是 |

`plan/runs` 走 `research.make_plan / run_workflow` 的确定性流程：可复现、有质量校验、2011 这类无效年会被修正并要求人工确认。
`chat` 走 DeepSeek 函数调用：模型自己选工具，每一步计入 events，可在前端逐条展示。

结果结构（协议 §4 通用 result）：

```json
{"dataset_id","workflow_id","engine_signature","parameters",
 "metrics":[...],"artifacts":[...],"checks":{},"warnings":[],"summary"}
```

产物通过既有 `GET /runs/{run_id}/{file}` 下载，不新开静态目录。

## 加一个新工具（三步）

1. 在 `tools.py` 写函数，用 `@guard`，返回 `ok() / fail()`；
2. 在 `TOOLS` 里加 schema —— `description` 必须写清「什么时候用 / 什么时候不要用」，这是模型唯一的决策依据；
3. 在 `_REGISTRY` 里登记函数名。

不要改 `mini_agent.py` 的循环。用 `python engine/agent/smoke_test.py` 回归。

## 已知限制（写进报告，不要藏）

- `/api/agent/chat` 是一次性返回，不是流式；前端要逐字效果需要再补 SSE。
- `chat` 的步骤记录没有做 run_id 目录落盘，只有 `plan/runs` 有完整 trace。
- 三类租金的坐标基准（WGS84 / GCJ-02）与时点（2023/2024/2025）尚未统一，跨类型比较在此之前不可用。
- 租金工具只在原始数据目录存在时可用；仓库内只有历史与栅格数据。
- `tools.py` 的 `grid_median` 默认 `min_count=3`，会剔除稀疏网格；这与旧版（不过滤）结果不同，属于口径修正。

## 环境坑

- `PROJ_LIB` 被 PostGIS/PostgreSQL 设成它自己的旧 proj 目录时，rasterio 所有坐标转换会报
  `The EPSG code is unknown ... from another PROJ installation`。
  `engine/proj_fix.py` 已在进程内改指回 rasterio 自带 proj_data；如果需要彻底解决，把系统环境变量 `PROJ_LIB` 删掉。
- `contract.py` 的 `@guard` 只接受关键字参数（`fn(**kwargs)`），调用工具时一律 `fn(**args)`，不要传位置参数。
