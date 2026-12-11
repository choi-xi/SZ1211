# 智析鹏城 · 深圳城市功能空间格局与 AI 研究平台

基于 `shenzhen_cesium_demo_v02.zip` 的前端悬浮式地图大屏与 v0.1 研究引擎合并而成。保留原 SZ1211 的青蓝玻璃拟态、时间轴交互语义，移除伪登录、APEC、诗词、文化 POI、小忆等非研究模块。当前是**真实数据 + 真实 Python 栅格引擎**的课程展示平台，不是静态模拟页。

## 1. 技术架构

- 前端：原生 HTML/CSS/JS + **完整本地 CesiumJS 1.147**（`web/vendor/cesium/`），不调用 Ion，不加载带字底图；地图全屏，左侧 49px 悬浮玻璃工具栏，右侧可收起研究面板，底部约 68px 时间轴。
- 底图：`web/maps/basemap-muted.png`，由原 SZ1211 边界/抽稀路网生成的低饱和蓝灰无文字图片，用 `SingleTileImageryProvider` 显示；路网只作现代背景，不作历史证据或测量底图。
- 12 期显示帧：`web/maps/frame_*.png` 由 `build_display_maps.py` 基于原始 Albers 栅格重投影到 WGS84 离线预渲染，属 display-only 真实观测帧，不是实时 GIS 渲染。
- 播放/图层：新帧先加入 → `postRender` + `globe.tilesLoaded` 稳定 → 渐显提交 → 再清旧层；`mapToken` 取消过期请求，失败保留旧帧；`playGeneration` + 递归 `setTimeout` 推进播放，不用重叠 `setInterval`。
- 后端：Python 标准库 `http.server` + `research.py`（rasterio/numpy/pandas），无 Vite、无 FastAPI、无前端正式面积计算。
- AI：本地确定性流程可用；DeepSeek/6 号 Agent 仅保留 UI 占位，接口明确返回“待接入”，不伪造执行痕迹。
- 坐标：原始 Albers 栅格 → 共同有效范围 → WGS84 显示；未使用 GCJ-02 影像。

## 2. 一键启动（Windows）

项目依赖：`numpy`、`pandas`、`rasterio`、`Pillow`（Pillow 仅复现底图/帧时需要）。

```powershell
cd E:\GIS\III-1_DataScience\SZ1211
pip install -r requirements.txt
.\run.bat
```

若 `python` 不在 PATH，用 `py -3.11 server.py --port 8011`；机器上没有 3.11 时可直接使用已安装的 `python`。默认地址 `http://127.0.0.1:8011/`，改端口：

```powershell
$env:PORT=8020; .\run.bat
```

> PowerShell 必须用 `.\run.bat`，不是 `run.bat`。不要直接双击 `web/index.html`：页面需从本地服务读取 API 与图片。

### 启动 / 停止 / 故障排查

- `run.bat` 启动时会**自动停止本项目的旧 server.py**（通过 `.server.pid` 或端口+命令行精确识别），再独占绑定端口；不会再出现多个监听导致 `ERR_EMPTY_RESPONSE (-324)`。
- 若端口被其他程序占用且无法确认是本项目服务，服务器会明确报错并退出，不会伪装启动成功。此时换端口：

```powershell
$env:PORT=8012; .\run.bat
```

- 手动停止当前端口上的本项目服务：

```powershell
.\stop.bat
```

- 如果浏览器仍显示旧页面空响应，执行 `.\stop.bat` 后重新 `.\run.bat`，并确认地址与终端打印的端口一致。
- `.server.pid` 只是本地 PID 记录，已加入 `.gitignore`，不要提交。

## 3. 四个页面

| 页面 | 内容 |
|---|---|
| 时序演变 | 12 个固定观测年（1980、1990、1995、2000、2005、2008、2010、2013、2015、2018、2020、2023），不插值；底部时间轴支持点选、上一期/下一期、播放/暂停；右侧年度卡、趋势图、历史事件。 |
| 土地市场 | 出让金 1999—2022，宏观数据 1980—2023；2023 出让金显示“无数据”；2013 突增与 2019/2020 同值保留核实标记。 |
| 连续执行 | 任务 → 检查 → 方案 → 人工确认 → 真实工具执行 → 验证 → 导出。2011 无栅格会先报错并建议 2010/2013；未确认不得执行。 |
| 迁移复用 | 西部样区 2000—2023 → 东部样区相同年份，仅改规则网格掩膜（列号 47 分区，不是行政区），真实重跑并对照 run_id、签名、参数与净增。 |

## 4. API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/catalog` | 年份、区域、图例、引擎签名、渲染模式、AI 状态 |
| GET | `/api/history` | 年度建设用地、宏观、出让金、事件、规划 |
| POST | `/api/plan` | 生成计划；`mode=ai` 返回“待接入” |
| POST | `/api/runs` | `confirmed:true` 才启动真实运行 |
| GET | `/api/runs/{run_id}` | 运行日志、耗时、阶段状态、结果 |
| POST | `/api/transfer` | 跨样区迁移，须人工确认 |
| GET | `/runs/{run_id}/{file}` | 下载成果文件 |

每次运行独立目录写入 `plan.json`、`trace.json`、`summary.json`、`change.geojson`、`change.tif`、`centroids.geojson`、`transitions.csv`、`report.md`。

## 5. 验收

```powershell
python tests/acceptance_api.py
# 或指定端口
$env:BASE_URL="http://127.0.0.1:8020"; python tests/acceptance_api.py
```

脚本覆盖 12 期、2023 三值、2011 门禁、未确认拒绝、错误/反向年份、未知 API、缺失文件、真实 2000→2023 执行、西部 283 / 东部 116 / 全域 399、签名一致与文件下载。结果见 `tests/acceptance_api.log`。

自动化浏览器已验证本地 Cesium WebGL 初始化、本地无字底图、12 期节点、年份切换、播放/暂停、面板收起恢复与 49px/68px 布局（截图 `docs/acceptance/11-v02-layout.png`、`12-v02-cesium-1980.png`）；**完整两轮播放和 16:9 遮挡等仍需你在有 GPU 的 Chrome/Edge 手动验收**，按 `docs/acceptance/WEBGL_MANUAL_CHECKLIST.md` 执行并保存实际截图/录屏。不要把预设截图当作实测证据。

## 6. 数据与限制

- 数据版本：`sz-course-grid-v1`；12 期 1 km 栅格；建设用地编码 51/52/53；共同有效范围 1941 格（2023）。
- 2023 建设用地 1000 km²、名义 GDP 34903.2721 亿元、人口 1779.01 万；2023 年土地出让金无数据（课程表止于 2022）。
- 迁移样区是规则网格列号分区，不是行政区；质量校验针对共同有效范围与投影网格。
- 完整本地 Cesium 已安装于 `web/vendor/cesium/`，但自动化环境 WebGL 初始化失败，需真机手测；SVG 备用会明确标识，不冒充 Cesium。
- DeepSeek/6 号 Agent、345 号租金点与跨租金、跨城市实验均标记**待接入/阻塞**。
- 2023 宏观数据含 `scope_review_flag=verify_shenshan_inclusion`，课堂展示须说明口径待复核。

## 7. 目录

```
SZ1211/
├── server.py / research.py / history_tools.py / config.json
├── web/                    前端、本地 Cesium、无字底图与 12 期显示帧
├── data/                   栅格、CSV、边界、QA（来自 prepared_data）
├── tests/                  基线、验收脚本与日志
├── docs/reference/         旧版截图与 v0.1 预览，仅作设计参考
├── docs/acceptance/        SVG/布局截图与 WebGL 手动检查清单
└── runs/                   真实运行输出（.gitignore 已忽略）
```

原始 `SZ1211.zip`、两个交付包与 `shenzhen_member2_prepared_data/` 均未改动；git 提交由使用者自行执行。
