# V0.4 增量合并与验收记录

日期：2026-12-12  
基准包：`E:/GIS/III-1_DataScience/materials/shenzhen_urban_lab_v04.zip`  
项目：`E:/GIS/III-1_DataScience/SZ1211`  
浏览器：HeadlessChrome/158.0.0.0（真实本地 Cesium WebGL，未使用 SVG fallback）

## 1. 数据核对与备份

V0.4 与本机数据内核同版：12 期 landuse tif、common_valid_mask、boundary、events、landuse CSV、land_grant、official_benchmarks、city_annual、qa、grid_metadata、tests/baseline 均逐字节相同。

本机有 4 个来自 `shenzhen_member2_prepared_data/economy/` 的更新经济 CSV，按用户决策**保留本机更新版，不回退**：

- `city_annual_template_to_fill.csv`（30215 B）
- `shenzhen_gdp_1980_2023.csv`
- `shenzhen_industry_value_added_1980_2023.csv`
- `shenzhen_resident_population_1980_2023.csv`

备份位置：

```text
E:/GIS/III-1_DataScience/materials/backup_v04_merge_20261212/economy/
```

同时备份合并前 `engine/server.py` 与前端三件套到：

```text
E:/GIS/III-1_DataScience/materials/backup_v04_merge_20261212/
E:/GIS/III-1_DataScience/materials/backup_v04_merge_20261212/frontend_before_v04/
```

## 2. 合并范围

新增文件：

- `engine/advanced_research.py`
- `engine/group_results.py`
- `config/advanced_tool_schemas.json`
- `tests/test_v04.py`
- `tests/browser_v04.py`
- `integration/result_manifest.template.json`
- `integration/成果接入规范.md`
- `data/group_results/{commercial,office,residential,composite}/README.md`
- `docs/V04_历史研究方法与结论.md`
- `docs/v04/*.png`（参考图）

`engine/server.py` 以 V0.4 版覆盖：保留 8011 端口、AI 待接入、端口独占/PID 管理，新增 5 个 research/group API；`terminate_old` 采用 V0.4 的 `_is_project_server(old)` 校验。

前端经 diff 验证：V0.4 的 `web/index.html`、`web/app.css`、`web/app.js` 是本地最新 UI 的严格超集（CSS 无删除，HTML 只扩展 nav，JS 只替换必要函数并追加 research/group 函数），因此直接采用 V0.4 三件套，本地风格完整保留：

- 全屏地图、右侧面板 top:16、图例右对齐/间距 9px
- ticker 顶端对齐、单行优先、超宽两行、暂停保留与 × 关闭
- 默认 1980、slider max 修复、safeViewport top=140
- 本地 `web/vendor/cesium/` 未被覆盖，`.gitignore` 仍忽略该目录

## 3. 算法与测试输出

### engine/advanced_research.py

```text
python engine/advanced_research.py
```

输出目录：

```text
E:/GIS/III-1_DataScience/SZ1211/web/research/
```

生成：

- `centroids.geojson`
- `centroids.csv`
- `market_series.csv`
- `market_stages.csv`
- `historical_summary.json`（含 default_matrix）

### test_v04.py

```text
python tests/test_v04.py
```

结果：

```text
PASS: 12 centroids, 66 matrix pairs, area identities, 2013 candidate, invalid years, empty/valid/invalid result manifests.
```

覆盖：

- 12 期重心：12 records / 13 features
- 66 组两期真实栅格转移，面积恒等与 checks 全真
- 1980→2023 = (980, 0, 980)
- 2013 候选节点
- 非法年份抛错
- 成果合同 pending → ready → invalid（含路径越界校验）

### 历史 API 回归

```text
BASE_URL=http://127.0.0.1:8011 python tests/acceptance_api.py
```

结果：

```text
TOTAL: PASS
```

关键值：283 / 116 / 399 km²，签名 `d1bece2df094b13f`，plan/runs/transfer 入口未回退。

## 4. 真实 WebGL 浏览器检查

服务：

```text
python engine/server.py --stop --port 8011
python engine/server.py
```

页面：`http://127.0.0.1:8011/`

真实 WebGL 证据：

- `#map canvas` 存在
- `#fallback.hidden === true`
- `engine.textContent === "CesiumJS · 本地底图"`
- `catalog.cesium_local === true`
- `catalog.ai_available === false`

API 状态：

- `/api/catalog` 200
- `/api/history` 200
- `/api/research/summary` 200
- `/api/research/matrix?start=1980&end=2023` 200
- `/api/research/centroids` 200
- `/api/group-results` 200

功能检查：

| 项目 | 结果 |
|---|---|
| 六模块导航 | PASS，history/market/rent/composite/workflow/transfer |
| 默认年份 | PASS，1980，slider 0/11 |
| history 三视图 | PASS，时序总览/重心迁移/转移矩阵 |
| 12 期重心轨迹 | PASS，12 行，当前年份高亮 1 行，图例含“建设用地重心” |
| 66 组矩阵 | PASS，API 测试通过；UI 矩阵面板支持任意两期选择 |
| 2013 候选与警告 | PASS，market 面板显示 2013 候选、462.28%、口径待核实 |
| rent pending | PASS，纯底图、无虚构图层、图例隐藏、时间轴禁用、ticker 关闭 |
| composite pending | PASS，同上 |
| 切换清理 | PASS，rent/composite 切回 history 后 activeLayers=0、currentKind=landuse、时间轴恢复 |
| 图例/ticker 本地微调 | PASS，图例右对齐与 ticker 规则保留 |
| workflow | PASS，连续执行实验入口与方案确认存在 |
| transfer | PASS，迁移复用入口存在，AI 待接入 |

## 5. 截图

- `docs/acceptance/v04_merge_01_six_nav.png` — 六模块导航与初始 WebGL
- `docs/acceptance/v04_merge_02_trajectory.png` — 12 期重心轨迹与当前年份高亮
- `docs/acceptance/v04_merge_03_matrix.png` — 转移矩阵面板
- `docs/acceptance/v04_merge_04_rent_pending.png` — 租金模块 pending 纯底图
- `docs/acceptance/v04_merge_05_composite_pending.png` — 综合模块 pending 纯底图
- `docs/acceptance/v04_merge_06_switch_clean.png` — 切回 history 后图层清理
- `docs/acceptance/v04_merge_07_webgl_cesium.png` — 真实 Cesium WebGL 证据
- `docs/acceptance/v04_merge_08_market_2013.png` — 2013 候选节点与警告

### GDP/深汕口径核对闭合（后续增补）

- 依据：本地 `raw_data/2025年鉴.pdf`（文本可提取）。编者说明第6条："2017 年起……地区生产总值及分行业增加值……包含深汕特别合作区计入数，增速按同口径计算"；表2-1注"2023 年地区生产总值及相关指标根据第五次全国经济普查结果进行修订"；表2-2注"当年价、2018 年起用 GB/T 4754-2017、1995—2016 年按研发支出纳入核算及第三次农业普查修订"。
- 核对结果：`data/economy/city_annual.csv` 2016—2023 GDP 与年鉴表2-2逐格一致（抄录无误）；第一产业 2016→2017 跳升为口径变化痕迹，非抄录错误。原 ECON_WARNING 中"2025年鉴原注仍待核对"已升级为"已核对并附依据"，前端市场面板与 engine 警告文案同步更新。
- 范围：仅改文案/标记，不改任何 GDP/出让金数值；土地市场前 3 项警告（口径待核实、2013 突增、2019/2020 同值）保持不变。

## 6. 未完成事项

- 组员真实成果尚未交付：`data/group_results/*/` 只有 README，无 manifest；因此只验收 pending/invalid/读取逻辑，不伪造 ready 成果展示。
- 用户需在自己的浏览器中按本记录逐项最终验收；本记录中的截图由自动化真实 WebGL 浏览器生成。
- git commit / push 由用户自行执行；本次未提交、未推送、未改写 git 历史。
- `web/vendor/cesium/` 本地完整保留但被 `.gitignore` 忽略；对外打包交付时需单独带上。
