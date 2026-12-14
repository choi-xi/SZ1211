# 修改记录：6 号 Agent 接入 SZ1211（供第三方审查）

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/choi-xi/SZ1211.git` |
| 本地路径 | `D:\文件\课程\大三上\数据挖掘导论\SZ1211` |
| 分支 | `feat/6-agent`（基于 `main` @ `775d5ff`） |
| 提交 | `a3c2cd0` — `feat(6号): 接入唯一主 Agent 与 /api/agent/* 通用接口` |
| 时间 | 2026-12-13 21:18:20 +0800 |
| 规模 | 当时 12 个文件 +1353/−0；全分支最终 22 个文件 +2886/−4（见第 9 节） |
| 完整 diff | 不在仓库内，现场生成：`git diff origin/main..HEAD` |
| 审查状态 | 已 push 到 `feat/6-agent` 并创建 PR |

> 给审查者：本文件描述的是「一次提交的全貌」。请按第 5 节的检查清单逐条验证，凡是结论与代码不符的，以代码为准。

---

## 1. 这次改动做了什么、没做什么

**做的是**：把原本独立在 `深圳数据/agent_min/` 的最小 Agent，按 `integration/联调协议.md` 第 3、4 节接进平台，形成 `engine/agent/` 子包 + `/api/agent/*` 接口；顺带修了一个会让整台机器上所有坐标转换失效的环境问题。

**没做的是**（刻意保持边界，避免和队友冲突）：

- 未改 `web/`（前端归 2 号）、未改 `data/`（数据归 1/3/4/5 号）【注：此为 `a3c2cd0` 当时边界；2026-12-14 已用补丁覆盖 5 个 web 文件，见第 10 节】
- 未改 `engine/research.py`、`engine/history_tools.py`、`engine/advanced_research.py`、`engine/group_results.py`
- 未改 `README.md`、`integration/*`、`tests/*`（唯一例外：`.gitignore` 追加 6 行）
- 未接入任何租金数据（三类租金原始表仍在仓库外）
- 未实现 SSE 流式、未实现 `/api/agent/resume`、`/api/agent/transfer`

---

## 2. 变更清单

| 文件 | 类型 | 行数 | 作用 |
|---|---|---|---|
| `engine/agent/__init__.py` | 新增 | 8 | 包说明与职责边界 |
| `engine/agent/contract.py` | 新增 | 82 | 接口契约 `ok/fail/guard/check`，从 `agent_min/contract.py` 原样搬入 |
| `engine/agent/bridge.py` | 新增 | 140 | 把 2 号已有工具转成契约形状，**不复制数据** |
| `engine/agent/tools.py` | 新增 | 343 | 12 个工具的 JSON Schema + `dispatch` 白名单 |
| `engine/agent/mini_agent.py` | 新增 | 266 | DeepSeek 函数调用主循环 + REPL + dry-run |
| `engine/agent/adapter.py` | 新增 | 215 | `/api/agent/*` 实现，结果转通用 `result` |
| `engine/agent/smoke_test.py` | 新增 | 143 | 端到端自测：计划→门禁→确认→执行→校验→下载 |
| `engine/agent/README.md` | 新增 | 84 | 运行方式、接口表、加工具三步、已知限制 |
| `engine/proj_fix.py` | 新增 | 40 | 进程内修正 `PROJ_LIB` 冲突 |
| `config/agent_requirements.txt` | 新增 | 12 | agent 额外依赖，避开改 2 号的 `requirements.txt` |
| `engine/server.py` | **修改** | +14 | 3 处挂钩（1 行 proj_fix + 3 行 GET + 6 行 POST） |
| `.gitignore` | **修改** | +6 | 追加 `outputs/`、`.venv/` |

`engine/server.py` 的三处改动位置：

- `L9-12`：`try: import proj_fix; proj_fix.fix_proj(...)` —— 包在 `try/except ImportError` 里，缺文件不阻断启动
- `L210-213`：`GET` 分支，`path.startswith("/api/agent")` → 懒加载 `from agent import adapter`
- `L242-247`：`POST` 分支，`/api/agent/plan|runs|chat` 三个子路径分发

---

## 3. 逐文件说明

### 3.1 `engine/agent/contract.py`（原地搬运）

与 `深圳数据/agent_min/contract.py` 逐字一致，**不是新写的**。契约五条：签名 `fn(dataset, **params)`、只用 `ok()/fail()`、`summary` 一句话结论、`artifacts` 文件必须存在、函数体内不写 `try/except`（交给 `@guard`）。

- `guard` 在 `L53`，实现为 `def wrapper(**kwargs)`：**只接受关键字参数**，传位置参数会 `TypeError`。这是审查时容易踩的点，见第 5 节 C4。
- `check` 在 `L33`，用 `Path(p).exists()` 校验 artifacts —— 依赖**当前工作目录**。

### 3.2 `engine/agent/bridge.py`（桥接，本次设计核心）

`engine/history_tools.py` 返回 `{"status":"success","tool":...,"data":...}`，`advanced_research.py` 同族口径；agent 需要 `{ok,summary,data,artifacts,warnings}`。`bridge.py` 只做「形状转换 + 写一句中文 summary」，**不重算任何数字**。

- `_unwrap()` @ `L33`：把 `status != "success"` 抬成异常，交给 `@guard` 转 `fail()`，模型能读到原工具的报错原文
- 9 个包装函数：`get_data_catalog`(L41)、`analyze_economy`(L53)、`analyze_land_revenue`(L64)、`analyze_land_evolution`(L78)、`compare_landuse`(L92)、`get_history_events`(L105)、`transition_matrix`(L114)、`centroid_trajectory`(L125)、`land_market_stages`(L135)
- 设计取舍：**不复制 `data/`**。原 `agent_min/` 自带一份数据副本，搬进仓库会形成两份数据各自漂移，故改为转调。副作用：租金工具仍需仓库外的原始数据，见 3.3。

### 3.3 `engine/agent/tools.py`（工具注册表）

- `resolve_data_dir()` @ `L27`：按 `SZ_DATA_DIR` → `<repo>/raw` → `<repo同级>/深圳数据` → 仓库根 依次查找含 `03类型三：小区信息数据` 的目录，找不到就抛 `FileNotFoundError`，不静默返回空结果
- `DATA_DIR` 惰性解析 @ `L47-53`：只用历史工具时不需要原始租金数据
- `grid_median` @ `L114`：**新增 `min_count: int = 3`**，剔除样本数不足的网格。这是口径修正（见第 4 节 R2）
- `TOOLS` @ `L151`：12 个 schema；`_REGISTRY` @ `L319`；`dispatch` @ `L335` —— 白名单查表，`fn(**(args or {}))`，异常统一转 `fail()`，**不使用 `eval`**
- `inspect_table` 接受任意路径，**未做白名单**：沿用 `agent_min` 的已知缺陷，本地单机只读场景下暂不修，见第 4 节 R3

### 3.4 `engine/agent/mini_agent.py`（主循环）

与 `agent_min/mini_agent.py` 同构，改了四处：`DEFAULT_TASK`(L28) 换成仓库内真实可跑的任务；`_dry_run_message`(L75) 改走 `get_data_catalog` + `compare_landuse`；`SYSTEM_PROMPT` 补 3 个新工具与年份红线；`_client` 报错指向 `config/agent_requirements.txt`。

`run_events`(L113)：`MAX_ROUNDS = 8` 硬闸门；每轮把 `assistant(tool_calls)` 原样写回 messages 再追 `tool` 结果；`extra_body={"thinking":{"type":"disabled"}}` 关思考模式。

### 3.5 `engine/agent/adapter.py`（接口层）

| 函数 | 行 | 职责 |
|---|---|---|
| `handle_get` | 102 | `/api/agent/tools`、`/api/agent/runs/{id}`；服务器重启后从 `runs/{id}/job.json` 兜底读取 |
| `post_plan` | 128 | 调 `research.make_plan`，返回 `corrections` / `requires_confirmation` |
| `post_runs` | 155 | 校验 `confirmed is True`，否则抛错拒绝 |
| `_launch` | 167 | 起后台线程跑 `research.run_workflow`，事件经 `_normalize_event` 入库并落盘 |
| `post_chat` | 200 | 跑 `mini_agent.run_events`，返回 `events + answer + tools_used` |
| `_adapt_result` | 66 | 历史专用结果 → 协议通用 `result`（9 个字段） |

`_normalize_event`(L51) 把 research 的事件补成协议字段 `step/tool/state/input/output/timestamp/elapsed_ms/message`，前端不必猜结构。

### 3.6 `engine/proj_fix.py`

问题：本机 `PROJ_LIB` 被指向 `D:\tool\postSQL\pg\share\contrib\postgis-3.4\proj`，其 `proj.db` 是旧版 `DATABASE.LAYOUT`，rasterio 报 `The EPSG code is unknown ... from another PROJ installation`，导致**所有** EPSG:4326 互转、重心计算、GeoJSON 导出失效，且报错形似数据问题。

做法：只在当前进程内把 `PROJ_LIB`/`PROJ_DATA` 改指 rasterio 自带的 `proj_data`，不写系统环境变量，改了就打印一行提示，不静默改行为。`server.py` L9-12 与 `agent/bridge.py`、`agent/adapter.py` 各调用一次（幂等）。

---

## 4. 风险与需人工确认的清单

| 编号 | 内容 | 严重度 | 建议处理人 |
|---|---|---|---|
| R1 | `compare_landuse` 的 artifacts 返回**绝对路径**，偏离契约「相对路径」约定（因 `check()` 依赖 cwd，相对路径在别的 cwd 下会误判失败） | 中 | 6 号 |
| R2 | `grid_median` 默认 `min_count=3`，与旧版（不过滤）结果不可直接对比；早期口头/文档里的 top 表格需重跑 | 中 | 6 号 + 1 号确认口径 |
| R3 | `inspect_table(path)` 无路径白名单，可读本机任意可访问文件 | 中 | 6 号（本地单机可接受，若要部署必须修） |
| R4 | `RESULT.metrics` 单位与 `stats` 字段名做了映射，若有前端直接读 `result.stats` 会拿不到 | 低 | 2 号 |
| R5 | `post_chat` 走 LLM，一次请求耗时可达数十秒，`http.server` 单线程处理该连接期间其他请求排队 | 中 | 6 号（SSE/线程池后续补） |
| R6 | `PLANS` 只在内存，服务重启后 `plan_id` 失效（`runs` 有 `job.json` 兜底，`plans` 没有） | 低 | 6 号 |
| R7 | `resolve_data_dir()` 回退链含 `<repo同级>/深圳数据`，带个人机器路径假设；队友需显式设 `SZ_DATA_DIR` | 低 | 全组 |
| R8 | 三类租金的坐标基准（WGS84/GCJ-02）与时点（2023/2024/2025）尚未统一，跨类型比较此刻不可用 | 高 | 1/3/4/5 号 |

---

## 5. 给审查 AI 的检查清单

请逐条核对代码，不要只看文档结论。

**A. 是否伪造执行痕迹（本课程最敏感的一条）**

- A1. `bridge.py` 里是否有任何写死的数字或 `return ok(...)` 中的常量结论？应当全部来自 `history_tools` / `advanced_research` 的返回。
- A2. `adapter.py` `_adapt_result` 是否只做字段搬运，没有补造 `checks`？
- A3. `mini_agent.py` 的 `SYSTEM_PROMPT` 是否禁止模型自造数字；工具失败是否返回 `ok=false` 而非崩掉。

**B. 是否引入第二套任务引擎 / 数据副本**

- B1. `grep -rn "rasterio.open\|pd.read_csv" engine/agent/` —— 只应出现在 `tools.py` 的租金表读取里；栅格读取必须仍走 `research.py`/`history_tools.py`。
- B2. 仓库内是否存在第二份 `data/` 副本（本次刻意不复制）。
- B3. `adapter.py` 是否复用了 `research.run_workflow`，而不是另写执行器。

**C. 契约一致性**

- C1. 每个工具返回值是否恰好包含 `ok/summary/data/artifacts/warnings` 五键（多键会破坏契约）。
- C2. `summary` 是否都是非空中文结论，且与 `data` 里的数字一致（抽查 `analyze_economy`）。
- C3. `artifacts` 中的文件是否真的存在（`compare_landuse` 实测见第 6 节）。
- C4. `contract.guard` 只接 `**kwargs`：所有调用点是否都用了关键字参数（`dispatch` 内为 `fn(**args)`，符合）。**若用位置参数会 `TypeError`**。
- C5. 函数体内是否混入 `try/except`（`bridge.py`/`tools.py` 中不应有，`adapter.py` 的 `worker` 里允许，因为要落盘错误状态）。

**D. 门禁与人工确认**

- D1. `post_runs` 是否对 `confirmed is not True` 一律拒绝（注意 `1`/`"true"` 也应拒绝，代码用 `is not True` 满足）。
- D2. 2011 这类无效年份是否走 `make_plan` 的 `corrections` 而非静默替换。
- D3. 是否只有 `research.run_workflow` 在 `approval.confirmed` 之后才执行。

**E. 安全性**

- E1. `dispatch` 是否白名单查表 + 无 `eval/exec`。
- E2. `GET /runs/{id}/{file}` 的文件穿越防护是否仍由原 `sendfile` 的 `is_relative_to` 保证（本次未改该函数）。
- E3. `/api/agent/chat` 是否可能返回 API key（不应，key 只在 `_load_key` 后传给 client）。
- E4. `.env` 是否被 `.gitignore` 覆盖（`git check-ignore -v engine/agent/.env` 应命中 `.env` 规则）。

**F. 可移植性**

- F1. `proj_fix` 在 `PROJ_LIB` 正常时应为 no-op（`fix_proj` 里先比较 `bundled`，相同则 `return None`）。
- F2. 缺 `proj_fix.py` 时 `server.py` 是否仍能启动（`try/except ImportError`）。
- F3. 未装 `openai/pydantic` 时，`/api/agent/plan`、`/api/agent/runs` 是否仍可用（`openai` 为延迟导入，应可用）。

**G. 回归**

- G1. `python tests/acceptance_api.py` 是否仍 `TOTAL: PASS`。
- G2. `engine_signature` 是否仍为 `174fe92ea0d5d8ca`（本次未改 `research.py`/`config.json`，签名应不变）。
- G3. `git diff HEAD~1 HEAD -- engine/server.py` 是否只有 14 行新增、0 行删除。

---

## 6. 验证记录（可复现）

环境：Windows 11 / Git Bash、Python 3.13.14、rasterio 1.5.2、pydantic 2.14.4、openai 3.59.0、pandas 3.1.1。

**6.1 工具链 dry-run（不需要 API key）**

```bash
python engine/agent/mini_agent.py --dry-run
```

实测输出（节选）：

```
[1] 调用 get_data_catalog({})
     → OK：数据覆盖：经济 1980–2023，出让金 1999–2022，真实栅格 12 期（1980–2023）
[2] 调用 compare_landuse({"start_year": 2000, "end_year": 2023})
     → OK：2000→2023 建设用地 601.0→1000.0 km²；新增 399.0、转出 0.0、净增 +399.0 km²
```

**6.2 接口端到端自测**

```bash
python engine/agent/smoke_test.py     # 自起 8022 端口，跑完自动关
```

实测 7 组全 PASS：

```
1) 计划：故意给 2011 年
   [PASS] 年份被修正为真实观测年：2010→2023（原请求 [2011, 2023]）
   [PASS] 返回修正说明：[{"requested":2011,"suggested":2010,"reason":"无该期真实观测…须人工确认"}]
   [PASS] 要求人工确认
2) [PASS] 未确认被拒绝：必须人工确认（confirmed:true）后才能执行
3) [PASS] 拿到 run_id
4) [PASS] 执行成功：success
5) [PASS] 字段齐全 9/9
   [PASS] 质量校验全通过 {net_identity:true, gain_loss_identity:true,
          transition_area_identity:true, change_area_identity:true, artifacts_exist:true}
   [PASS] metrics 非空 7 项 / artifacts 非空 7 个 / 事件 12 条
   summary: 2010–2023 建设用地 950.00→1000.00 km²，净增 +50.00 km²（全域共同有效范围）
6) [PASS] change.geojson 200 / transitions.csv 200 / summary.json 200
7) [PASS] 工具已注册（12 个）
全部通过
```

**6.3 原平台验收未回归**

```bash
python engine/server.py --port 8035 &
BASE_URL="http://127.0.0.1:8035" python tests/acceptance_api.py
```

结果：`37 项 PASS`、`TOTAL: PASS`、`两次运行签名一致 — 174fe92ea0d5d8ca`。
（该脚本会覆写 `tests/acceptance_api.log`，本次已 `git checkout` 还原，未纳入提交。）

**6.4 未验证项（请审查者注意，不要当成已验证）**

- 真实 DeepSeek 调用：**本机未配 key，`/api/agent/chat` 只验证了 `dry_run=true`**。联网链路的真实输出尚未取得。
- 前端渲染：~~`web/` 未改，`/api/agent/*` 尚无页面消费~~ → 2026-12-14 补丁已覆盖 5 个 web 文件，`agent.js` 消费 `/api/agent/*`，见第 10 节。
- 浏览器 WebGL/Cesium 相关：与本次改动无关，未测。

---

## 7. 复现审查的最短路径

```bash
git clone https://github.com/choi-xi/SZ1211.git && cd SZ1211
# 若已 push 分支：
git switch feat/6-agent        # 或 git fetch origin feat/6-agent && git switch feat/6-agent
pip install -r config/requirements.txt -r config/agent_requirements.txt
python engine/agent/smoke_test.py

# 生成全分支差异（仓库不存快照，避免过时）：
git diff origin/main..HEAD -- . ':(exclude)docs/agent_changelog.diff'
```

---

## 8. 附：本文件未覆盖的内容

- 完整的代码差异**不在仓库里**（快照会过时，且一个文件就占 3000 行，会把 PR 撑爆）。
  需要时现场生成：`git diff origin/main..HEAD`，或逐提交看 `git log -p origin/main..HEAD`。
- 更细的运行说明见 `engine/agent/README.md`；接口约定原文见 `integration/联调协议.md`、`integration/成果接入规范.md`。
- 上一版 Agent 的实现与踩坑记录在 `深圳数据/agent_min/HANDOFF.md`（未入库，属开发副本）。

---

## 9. 后续变更（本文档第 1—7 节描述的是 `a3c2cd0`）

第 1—7 节写于 `a3c2cd0` 当时，未随后续提交更新，**以代码为准**；最新状态见第 10 节（2026-12-14 前端补丁覆盖）。之后的 5 个提交如下：

| 提交 | 内容 |
|---|---|
| `9381c33` | 新增本文件、`docs/GIT_协作速查.md`、diff 快照 |
| `745ddee` | 新增独立页 `web/agent.html` / `agent.js` / `agent.css`（不改 `app.js`）；`/api/agent/status`；`mini_agent.llm_available()` |
| `091c661` | **大屏 AI 模式真正接入**：`catalog.ai_available` 改为真实判断、`/api/plan` 的 `mode=ai` 转交新增的 `agent/planner.py`；`tests/acceptance_api.py` 两条断言随行为更新 |
| `9545aba` | 修「模型静默替换年份导致人工确认被跳过」：`planner` 回抄 `requested_*_year` 并补 `corrections` |
| `243cfa5` | 速查卡补充 ZIP/clone 区别与 CRLF 假差异 |

### 9.1 验证状态的变化（重要）

第 6.4 节说「`/api/agent/chat` 未真实调用」——**这条仍然成立**。
但 **AI 规划路径已真实调用验证**：本机配置 key 后请求 `/api/plan?mode=ai`，
模型返回 `requested_start_year=2011 / start_year=2010 / region_id=west`，
`origin="deepseek_tool_plan"`、`model="deepseek-v4-flash"`、`corrections` 非空。

### 9.2 新增风险

| 编号 | 内容 | 处理 |
|---|---|---|
| R9 | 本机配了**有效** key 时跑 `tests/acceptance_api.py` 会真调模型（花钱、依赖网络、结果不稳定） | 批量回归不设 key；联网验证单独做 |
| R10 | `ai_available` 依赖本机 `.env`。队友拉代码后默认 `false`，下拉灰置，容易被误认为「没接入」 | PR 说明里写明；或统一发一个测试 key |
| R11 | `web/agent.html` 等 3 个文件属 2 号前端地盘（本次为新增、未修改其文件） | 2026-12-14 用户决定以补丁为准，5 个文件已覆盖，独立页保留。 |

---

## 10. 前端局部更新补丁覆盖（2026-12-14）

| 项 | 值 |
|---|---|
| 补丁包 | `E:\GIS\III-1_DataScience\materials\智析鹏城_AI前端更新补丁.zip` |
| 决策 | 直接覆盖 5 个文件，以补丁为准；不做逐文件 diff，不保留旧路线 |
| 覆盖文件 | `web/app.js`、`web/app.css`、`web/agent.html`、`web/agent.js`、`web/agent.css` |
| 未覆盖 | `web/index.html`（补丁不含；入口由 `app.js` 动态注入到 `#panel-content`）、`README.md`（补丁 README 是说明文档，非替换项目 README）、`data/`、`web/maps/`、`web/vendor/`、`engine/`、`.env` |
| 备份 | `E:\GIS\III-1_DataScience\_patch_backups\SZ1211_<时间戳>\original\`（项目外，需按实际执行时的时间戳定位） |
| 验证 | `node --check` 两 JS 通过；5 文件 SHA256 与暂存区一致且与原文件不同；API 冒烟 `index/agent/catalog/agent-status/agent-tools` 均 200；`/api/agent/tools` 返回 12 项工具 |
| 运行前置 | `engine/agent/.env` 需用户填 `DEEPSEEK_API_KEY`；`DS_MODEL=deepseek-flash` 环境变量；pip 依赖见补丁 README。未配置时 `llm_available=false`，助手页左侧对话不可用，右侧本地流程不受影响 |
| 路线并存 | 大屏 `mode=ai` 后端适配仍保留；补丁新增的独立助手页与 `/api/agent/*` 通用接口并存，属预期行为 |
