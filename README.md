# 智析鹏城 · 深圳城市功能空间格局与 AI 研究平台

深圳大学建筑与城市规划学院《数据挖掘》课程六人小组大作业，题目为「基于多类型租金点位与人口活动数据的深圳城市功能空间格局研究」。平台是**真实数据 + 真实 Python 栅格引擎**的 Cesium 地图大屏，不是静态模拟页。

- 仓库：`https://github.com/choi-xi/SZ1211.git`
- 版本：`sz-course-grid-v1`（12 期 1 km 栅格）

## 1. 平台简介

### 做什么

用商业、办公、住宅三类租金点位数据，叠加 1980—2023 年土地利用变化栅格，在统一 500 m / 1 km 网格上分析深圳城市功能空间格局：哪里是租金热点、热点与建设用地扩张是什么关系、中心和热点如何随年份迁移。研究方法包括 KDE、Getis-Ord Gi\*、Moran's I、Jaccard 与标准差椭圆。

### 技术栈

| 层 | 实现 |
|---|---|
| 前端 | 原生 HTML/CSS/JS + 完整本地 CesiumJS 1.147（`web/vendor/cesium/`），不调用 Ion、不加载带字底图；地图全屏，左侧悬浮工具栏，右侧可收起研究面板，底部时间轴 |
| 底图 | `web/maps/basemap-muted.png`，由 GSHHG/WDBII 海岸线与本地边界、抽稀路网离线栅格化的低饱和无文字图片；12 期显示帧 `frame_*.png` 由 `scripts/build_display_maps.py` 预渲染，属 display-only 真实观测帧 |
| 后端 | Python 标准库 `http.server` + `engine/research.py`（rasterio / numpy / pandas），无 Vite、无 FastAPI |
| AI | 本地确定性流程可用；DeepSeek / 6 号 Agent 目前仅 UI 占位，接口明确返回「待接入」，不伪造执行痕迹 |
| 坐标 | 原始 Albers 栅格 → 共同有效范围 → WGS84 显示；未使用 GCJ-02 / BD-09 影像 |

### 四个页面

| 页面 | 内容 |
|---|---|
| 时序演变 | 12 个固定观测年（1980、1990、1995、2000、2005、2008、2010、2013、2015、2018、2020、2023），不插值；底部时间轴支持点选、上一期/下一期、播放/暂停；右侧年度卡、趋势图、历史事件 |
| 土地市场 | 出让金 1999—2022，宏观数据 1980—2023；2023 出让金显示「无数据」；2013 突增与 2019/2020 同值保留核实标记 |
| 连续执行 | 任务 → 检查 → 方案 → 人工确认 → 真实工具执行 → 验证 → 导出。2011 无栅格会先报错并建议 2010/2013；未确认不得执行 |
| 迁移复用 | 西部样区 2000—2023 → 东部样区相同年份，仅改规则网格掩膜（列号 47 分区，不是行政区），真实重跑并对照 run_id、签名、参数与净增 |

### 数据与限制（展示前须知）

- 建设用地编码 51/52/53；共同有效范围 1941 格（2023）；2023 建设用地 1000 km²、名义 GDP 34903.2721 亿元、人口 1779.01 万，出让金无数据（课程表止于 2022）。
- DeepSeek / 6 号 Agent、345 号租金点与跨租金 / 跨城市实验均标记**待接入 / 阻塞**，不要当作已实现功能介绍。
- 2023 宏观数据含 `scope_review_flag=shenshan_inclusion_verified_2025_yearbook`：2017年起GDP含深汕特别合作区已按2025年鉴（编者说明第6条）核对，课堂展示可直接说明该口径。
- 完整本地 Cesium 已放入 `web/vendor/cesium/`，但自动化环境 WebGL 初始化失败，需真机手测；SVG 备用会明确标识，不冒充 Cesium。
- 更细的实现与验收记录见 `docs/WORKBUDDY_V04.md`、`tests/verification_v03_current.json`。

## 2. 启动与验收

### 一键启动（Windows PowerShell）

```powershell
cd E:\GIS\III-1_DataScience\SZ1211
pip install -r config/requirements.txt
.\run.bat
```

打开 `http://127.0.0.1:8011/`。依赖为 `numpy`、`pandas`、`rasterio`、`Pillow`（Pillow 仅复现底图/帧时需要）。

> PowerShell 必须写 `.\run.bat`，不是 `run.bat`。不要直接双击 `web/index.html`：页面需从本地服务读取 API 与图片。

换端口与停止：

```powershell
$env:PORT=8020; .\run.bat     # 换端口
.\stop.bat                    # 停止当前端口上的本项目服务
```

### 故障排查

- `run.bat` 启动时会自动停止本项目的旧 `engine/server.py`（通过 `.server.pid` 或端口 + 命令行精确识别），再独占绑定端口；不会再出现多个监听导致 `ERR_EMPTY_RESPONSE (-324)`。
- 若端口被其他程序占用且无法确认是本项目服务，服务器会明确报错并退出，不会伪装启动成功；此时换端口，例如 `$env:PORT=8012; .\run.bat`。
- 浏览器仍显示旧页面空响应时，先 `.\stop.bat` 再 `.\run.bat`，并确认地址与终端打印的端口一致。
- 若 `python` 不在 PATH，可用 `py -3.11 engine/server.py --port 8011`；机器上没有 3.11 时直接用已安装的 `python`。
- `.server.pid` 只是本地 PID 记录，已加入 `.gitignore`，不要提交。

### 验收

```powershell
python tests/acceptance_api.py
# 或指定端口
$env:BASE_URL="http://127.0.0.1:8011"; python tests/acceptance_api.py
```

脚本覆盖 12 期、2023 三值、2011 门禁、未确认拒绝、错误/反向年份、未知 API、缺失文件、真实 2000→2023 执行、西部 283 / 东部 116 / 全域 399、签名一致与文件下载，结果见 `tests/acceptance_api.log`。

V0.3 增量验收以 `tests/verification_v03_current.json` 为准，含真实 WebGL canvas 证据、三档分辨率安全区检查与双缓冲不先清旧帧检查，截图在 `docs/acceptance/`。完整两轮播放和快速拖动仍需你在 GPU 浏览器按 `docs/acceptance/WEBGL_MANUAL_CHECKLIST.md` 手动确认并保存实际截图 / 录屏。

### 目录

```
SZ1211/
├── engine/         server.py / research.py / history_tools.py / config.json
├── web/            前端、本地 Cesium、无字底图与 12 期显示帧
├── data/           栅格、CSV、边界、QA 与 group_results
├── integration/    联调协议、成果接入规范、member1_reference
├── tests/          基线、验收脚本与日志
├── docs/           验收截图、WebGL 手测清单与 V0.4 说明
└── runs/           真实运行输出（.gitignore 已忽略）
```

## 3. 1 号 × 6 号对接

本节为摘要，完整约定见 `integration/联调协议.md` 与 `integration/成果接入规范.md`。**先读这两份原文再动手**，以下只是可照做的要点索引。

### 分工边界

| 成员 | 职责 |
|---|---|
| 1 号 | 定义共同研究区、尺度、租金指标、热点及中心定义，完成三类租金与历史空间的综合分析，核验结论 |
| 6 号 | 负责**唯一主 Agent**、工具注册、连续执行、输入输出传递、人工确认、异常恢复及运行记录；将结果通过 API 交给 2 号 |
| 2 号 | 历史数据和工具、Cesium 前端、统一展示、汇报；**不再独立写第二个 Agent** |
| 3/4/5 号 | 提供真实清洗数据、字段与坐标元数据、各专项工具和验证结果；不能用空数据、示意图冒充已完成结果 |

### 1 号要交付什么

参考成果在 `integration/member1_reference/`，优先用 `change.tif` 与 `common_valid_mask.tif` 做空间分析，`change.geojson` 和 `centroids.geojson` 用于展示。网格编码：1=持续非建设用地，2=新增建设用地，3=转出建设用地，4=持续建设用地，0=NoData。需要别的年份时由 2 号或 6 号重跑 `engine/research.py`，不要插值。

请 1 号返回以下文件（放进 `data/group_results/composite/` 前须经成员审核）：

| 文件 | 内容 |
|---|---|
| `metadata.json` | 数据来源、年份、租金单位、坐标系、研究区、热点定义、尺度、有效样本数、局限 |
| `metrics.csv` | `rent_type,year,metric,value,unit,method`（实际计算；缺项注明） |
| `centers.geojson` | 真实中心点，属性 `rent_type,year,method,unit`，**中心坐标为 WGS84** |
| `hotspots.geojson` | 热点面，属性 `rent_type,year,method,threshold` |
| `overlap.geojson`（如有） | 统一空间尺度下实际叠加结果 |
| `summary.json` | 主要发现、统计证据、质量检查、限制 |
| `composite_tools.py` | 可独立执行的综合分析函数，附 `config/requirements.txt` 与一个实际调用用例 |

方法学红线（原文摘录要点）：

- `grid_metadata.json` 内有真实网格尺寸、仿射变换和原始投影 WKT。先校验租金原坐标是 GCJ-02 / BD-09 / WGS84，再转换；**不能只修改 CRS 标签**。距离 / 面积在核实后的米制投影中计算。
- 不同类型租金要统一可比指标或分别标准化（原始单位可能不同）；点密度不等于高租金热点；热点重叠可用交并比与有效面积，中心差异可用距离。
- 单期不同年份数据的中心差异不能论证时间迁移；2024/25 租金配 2023 土地利用必须注明时间错配。建设用地几何重心不是租金或功能中心。
- 推荐函数名 `analyze_spatial_relationship(...)` 仅为建议合同，当前尚无 1 号代码，实际签名由 1、6 号确认。

### 6 号怎么接

已实现六个历史工具，注册信息在 `engine/tool_schemas.json`：`get_data_catalog()`、`analyze_economy(start_year,end_year)`、`analyze_land_revenue(start_year,end_year)`、`analyze_land_evolution(start_year,end_year)`、`compare_landuse(start_year,end_year)`、`get_history_events(start_year,end_year)`。收到函数名与 JSON 参数后用 `history_tools.run_tool(name, arguments)` 调用，**不要 eval**；完整连续流程用 `research.make_plan / run_workflow`，须人工确认后再执行，每次用独立 run_id 输出目录。

```python
import json
from pathlib import Path
from history_tools import run_tool
from research import make_plan, run_workflow

schemas = json.loads(Path("engine/tool_schemas.json").read_text(encoding="utf-8"))
print(run_tool("get_history_events", {"start_year": 2000, "end_year": 2023}))
plan = make_plan(start_year=2000, end_year=2023, region_id="all")
plan["approval"] = {"confirmed": True}   # 前端收到人工确认后才置 true
result = run_workflow(plan, Path("outputs/confirmed_demo"), emit=lambda event: print(event))
```

接口现状（**不要虚构未实现的接口**）：

- 已实现且仅支持历史土地利用工作流：`GET /api/catalog`、`GET /api/history`、`POST /api/plan`、`POST /api/runs`、`GET /api/runs/{run_id}`、`POST /api/transfer`、`GET /runs/{run_id}/{file}`。前端结果结构也是历史专用，不要把任意租金结果硬塞进去。
- 6 号通用 `/api/agent/*`（plan / runs / resume / transfer）**仅拟定，未实现**。若 6 号已有独立 Agent，保留其实现，在本平台同一服务下增加适配层；不要同时维护两套任务引擎。
- `GET /api/group-results` 是真实成果**展示**接口，不是 Agent 调度接口。

成果进入展示的通路：1 号成果经审核复制到 `data/group_results/composite/`（3/4/5 号对应 `commercial/`、`office/`、`residential/`），每目录附一份 `manifest.json`（模板 `integration/result_manifest.template.json`），由 `GET /api/group-results` 读取。必填 metadata 含 title、period、source、method、region、unit、limitations、crs；metrics、findings、artifacts 均需非空且不得填模拟数据；GeoTIFF / KDE 栅格须先按正确坐标转为可展示矢量或图片。

### 实际联调顺序

1. 三人先确定字段、坐标、工具接口和一个任务样例。
2. 1 号跑通叠加工具并产出上述文件。
3. 6 号注册工具，并把上一步输出作为下一步输入。
4. 2 号使用实际 job / result 渲染地图与日志。

先联通一类租金，再迁移到其他真实租金对象。仅完成固定顺序执行，不能宣称模型自主选择已验证。没有 3 号数据前，只有历史工作流真实可运行。

## 4. Git 基本协作规定

仓库：`https://github.com/choi-xi/SZ1211.git`。以下是必须遵守的极简清单。

1. **先 pull 后 push**：动手改之前先 `git pull`，避免基于旧版本改。
2. **一次改动一个主题**，commit 信息写清「谁做了什么」，例如 `feat(1号): 添加租金热点叠加结果`。
3. **提交前 `git status` 扫一眼**：不提交 `.server.pid`、`runs/`、`.env*`、`.env.*`、`*.log`、密钥、`__pycache__/`（多数已在 `.gitignore`）。API key 走环境变量，不写进源码。
4. **大文件与数据压缩包不入 git**，走交付包（如 `Shenzhen_Urban_Lab_for_ChatGPT.zip`）。
5. **冲突先沟通再改**，不覆盖别人已提交的内容。
6. **commit / push 由本人执行**，推送前确认远端是 `choi-xi/SZ1211`。
7. **不改 git 历史**：不 force push、不 reset 他人提交。
8. **创建自己的分支**

常用命令速查：

```bash
git clone https://github.com/choi-xi/SZ1211.git   # 首次克隆
git status                       # 看当前改动
git pull                         # 拉取远端最新
git add <file>  /  git add .     # 暂存指定文件 / 全部改动
git commit -m "说明本次改动"      # 提交
git push                         # 推送到远端
git log --oneline                # 看提交历史
git switch -c <分支名>            # 新建并切换分支
git switch <分支名>              # 切换分支
```

冲突处理三步：`git pull` → 打开冲突文件保留双方正确内容并删掉 `<<<<<<<`/`=======`/`>>>>>>>` 标记 → `git add <文件>` 后 `git commit -m "解决冲突"` 并 `git push`。拿不准时先问组内，不要强行提交。

---

文中相对路径均以 `SZ1211/` 项目根目录为基准。1 号与 6 号的完整约定、字段定义与接口细节，一律以 `integration/联调协议.md`、`integration/成果接入规范.md` 为准。
