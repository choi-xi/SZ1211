# 智析鹏城 · 综合分析｜三类租金统一 500 m 格网综合分析与人口—土地背景

> 深圳城市功能空间格局分析平台 · 综合分析成果
> 平台综合分析成果工作区 · 2026-12-23
> **已接入 `sz1211/data/group_results/composite/`；平台入口 `/composite.html`。**

本工作区为平台“综合分析”成果：统一三类租金的格网/样本/检验口径，完成多类型空间分布、热点重叠、中心位置、
人口活动关联、建成环境与土地背景分析，并整合为报告、汇报与平台“综合分析”大屏、地图探索。
**原始租金专题与工作流 B 独立保留**；两套口径都保留，统一重算仅用于综合比较。

---

## 1. 一句话结论

统一 500 m 格网（同址位置级，4,539 个位置）下，深圳三类租金呈“福田—南山—罗湖核心高值、外围低值连片”的格局：
**住宅—办公高值同源，商业高值相对独立**；热点改为**先 500 m 格网、后格级 Gi\***（点级 Gi\* 仅位置层敏感性）：
格级热点格为商铺 61、办公 110、住宅 308，办住热点重叠最高（J=.133），商办（.075）与商住（.070）接近，
**假设 2 不支持**；日间活动高值区对办公/商业格级热点的覆盖（60.0%/47.5%）明显高于住宅（26.6%），假设 4 支持；
土地开发时长与租金仅弱正相关，土地出让金上升与建设用地扩张放缓并存。
**主分析已取消 n≥3 门槛：n=1 使用全部有样本格**；平台“综合分析”可让用户选 n（1–5，默认 1）。
四个预设判断：**H1 部分支持**（三类均显著；办公＞住宅成立，商业最低）、**H2 不支持**、H3 部分支持、H4 支持（空间共位，非因果）。
手机信令 7 天被拆为“500 m 格 × 24 小时 × 7 天”面板（去重）：周末日总量最低、工作日/周末均 18 时峰值，用户平均活跃 4.18 天；
办公 10 时、商业 15 时的活动—租金相关最强（.343/.312），周末减弱、住宅夜间为负；1 km 上活动—租金总体 .369/.368/.203，
但受建设状态调节：持续建设区三类均为正，新增建设区办公 .447 最强，持续非建设区住宅 −.153（p=.110）不成立或反向。

---

## 2. 数据来源与口径（摘要）

| 项目 | 内容 |
|---|---|
| 研究区 | 深圳市（9 个行政区 + 大鹏新区；1,708 个 500 m 有租金样本格） |
| 分析投影 | EPSG:32650（WGS84 / UTM 50N）；展示 EPSG:4326 |
| 格网 | 500 m × 500 m，`i=floor(E/500)`、`j=floor(N/500)`，格号 `G500_i_j`；**主口径 n≥1（全部有样本格），不再设 n≥3 门槛**；平台 n 可选（1–5，默认 1） |
| 商铺 | 2023 年，5,803 原始 → 779 个同址位置；中位 156.23 元/㎡·月 |
| 办公 | 2024 年，3,623 原始 → 3,544 条挂牌 → 归并 678 个同址位置；中位 54.90（挂牌口径 62.10） |
| 住宅 | 2025-05，3,733 原始 → 3,088 条 → 归并 3,082 个同址位置；中位 62.00 |
| 同址归并 | 同一经纬度（6 位小数）取中位价；n_records 记录归并前条数；总位置 4,539 |
| 热点主口径 | **先 500 m 格网（格中位租金）、后格级 Gi\***，KNN k=15（含自身、二元权重、行标准化），双侧正态 p，BH-FDR q<0.05；格级 q<0.05 且 z>0 为热点格、z<0 为冷点格；k=8/12/25 为邻域敏感性 |
| 位置层敏感性 | 点级 Gi*（同 k=15、含自身、BH）及其“格内≥1个显著点”汇总格；仅作位置层对照，不与格级热点混算（点级热点位置 101/151/575，汇总格 47/86/271） |
| 全局 Moran | 500 m 全部有样本格（n≥1），主口径 KNN k=15（不含自身、行标准化），9,999 次置换，种子 1211；k=8/12/25 为敏感性 |
| 跨类型比较 | 类型内百分位（0—100）；Spearman 用 500 m 共同有样本格（n≥1），1,000 m 与 n=3 为敏感性 |
| 手机信令 | 2024-06-14—20（1/512 抽样，984,070 段/31,739 用户）；2023 home/work COV、人口密度；2019—2025 迁徙指数（仅 2021—2023 完整） |
| 手机信令 7 天时序 | 500 m×24 时×7 天面板；逐日精确重复率 3.0%–13.4%，时序/土地联合用**去重** 10,327,936 点（原始 11,199,200 点仍用于空间格局）；24h 份额 K-Means k=4 节律；1 km 土地联合 |
| 建成环境 | POI 2024（763,298 条）、地铁/公交/道路 2025、AOI 2022、辛普森指数 2024、AI 企业 2024（区级） |
| 土地 | 1 km 土地利用 12 期 1980—2023；出让金 1999—2022（研究修订值）；GDP 1980—2023 |

完整来源、字段、时点与限制见 `config/metadata.json`、`config/data_inventory.csv` 及各 `*_qa.json`。
**统一口径的关键决定**：办公 3,544 条挂牌归并为 678 个位置（避免同一楼宇重复挂牌的伪重复），
与商业（已同址归并）、住宅（3,088→3,082）一致。若沿用挂牌级，办公 500 m n≥3 格为 250 个、
点级 Gi* 热点位置为 860 个；位置级 n≥1 有 439 个格、151 个热点位置（n=3 门槛下为 51 个，仅作对照）。
原成果保留，平台租金模块仍可查看。

---

## 3. 目录

```
member1_composite_handoff/
├── README.md                       本文件
├── config/
│   ├── requirements.txt            最小依赖 + 全量复跑依赖
│   ├── params.json                 全部模型参数与口径
│   ├── metadata.json               数据来源/年份/单位/坐标系/热点定义/尺度/样本/局限
│   ├── kde_bandwidths.json         统一格网上的 KDE 带宽来源、CV 选带与结果清单
│   └── data_inventory.csv          全数据盘点（用/不用与原因）
├── src/                            分析代码（按编号顺序运行）
│   ├── common.py                   公用：同址归并、格网、Gi*、Moran、SDE、BH 等
│   ├── 01_build_unified_grid.py    统一点位 + 250/500/1000/2000 m 格网
│   ├── 02_core_analysis.py         先500m格网→格级Gi*（主口径）、点级Gi*敏感性、Moran、重叠置换、中心/SDE、相关、类型学
│   ├── 03_extended_analysis.py     KDE + 双变量局部 LISA
│   ├── 03c_kde_bandwidth_select.py 统一格网上按类型 CV 选带宽 + bootstrap 稳定性
│   ├── 03b_hotspot_k_sensitivity.py 格级（主）k=8/12/15/25 与点级（敏感性）k=8/15/25 热点格重叠
│   ├── 04_population.py            手机信令原始轨迹、home/work 推断、COV、人口密度、迁徙
│   ├── 05_built_env.py             POI/地铁/公交/道路/AOI/辛普森/AI 企业 → 500m
│   ├── 06_land_context.py          首次建成年/cohort/变化类型 + 土地市场修订序列
│   ├── 07_legacy_comparison.py     原口径 vs 统一口径逐项核对
│   ├── 08_make_figures.py          报告图 fig_01–fig_12（自包含 .py 生成）
│   ├── 09_land_rent.py             土地—租金 1km 检验
│   ├── 10_auxiliary_analysis.py    住宅小区属性、毛租售比、出让金—扩张
│   ├── 11_built_rent.py            建成环境—租金 Spearman/梯度
│   ├── 13_make_context_figures.py  建成环境/土地图 fig_16–fig_20
│   ├── 14_population_analysis.py   人口—租金相关、热点活动对照、H4 汇总
│   ├── 14_make_population_figures.py fig_13–fig_15、图 A1
│   ├── 15_build_report.py          生成并校验 docx 报告
│   ├── 16_build_ppt.py             生成汇报 PPTX（deck-builder）
│   ├── 17_integrate_platform.py    写入 sz1211/data/group_results/composite 与 config
│   ├── 18_build_n_sweep.py         平台 n=1–5 样本计数/Moran/格级Gi*热点计数交互数据
│   ├── 19_signal_7day.py           手机信令 7 天 24h/逐日/节律聚类 × 三类租金 × 1km 土地联合
│   ├── 20_signal7d_figures.py      手机信令 7 天图 fig_15A–fig_15D（8 张）
│   ├── 21_signal_layers.py         手机信令平台图层：7 天逐日实际观测（1km 热力）+ 4 个分析图层 + 迁移轨迹
│   ├── composite_tools.py          独立可运行的平台综合分析工具（复制到 composite/）
│   └── audit_deliverables.py       交付自审：文件、数值、manifest、docx verify
├── data/                           500m 格网宽表、三个背景特征表、汇总中间表
├── results/
│   ├── summary.json / metrics.csv  主要发现、统计证据；含 rent_type,year,metric,value,unit,method
│   ├── centers.geojson / hotspots.geojson / overlap.geojson
│   ├── layers/                     13 个平台可展示 GeoJSON + _layer_meta.json
│   ├── tables/                     分析结果表（CSV）
│   ├── core_summary.json / population_analysis.json / land_rent_summary.json / auxiliary_summary.json
├── report/
│   ├── 深圳城市功能空间格局综合分析报告.docx   （53 页；docx_cn verify PASS）
│   ├── 深圳城市功能空间格局综合分析报告.pdf    （53 页渲染预览）
│   ├── figures/                    全部图同名 .py + .png + INDEX.md（自包含、内联数据）
│   ├── 深圳城市功能空间格局综合分析汇报_v8_手机信令图层.pptx  （16:9，24 页；最新：在 v7 后新增 P13 手机信令图层专页：7 天实际观测时间条 + 活动重心迁移 + 4 个分析图层；平台 86 artifacts / 24 图层）
│   ├── 深圳城市功能空间格局综合分析汇报_v7_先格网后热点.pptx  （16:9，23 页；上一版：先 500m 格网再格级 Gi* 主口径；点级 Gi* 为位置层敏感性；H2 不支持）
│   ├── 深圳城市功能空间格局综合分析汇报_v6_统一k15.pptx  （16:9，23 页；上一版：全局 Moran / 点级 Gi* / 格级 Gi* / 双变量 LISA 统一 KNN k=15）
│   ├── 深圳城市功能空间格局综合分析汇报_v5_手机信令7天.pptx  （16:9，23 页；上一版：新增 7 天时序、小时×租金、节律聚类、1km 活动×土地 4 页）
│   ├── 深圳城市功能空间格局综合分析汇报_v4_全样本n1.pptx  （16:9，20 页；上一版：取消 n≥3，主样本 n=1，平台 n 可调）
│   ├── 深圳城市功能空间格局综合分析汇报_v3_带宽优选.pptx  （16:9，20 页；上一版：统一格网 + 按类型选带宽）
│   ├── 深圳城市功能空间格局综合分析汇报_v2_统一KDE.pptx  （16:9，20 页；上一版：800m 共同带宽，存档）
│   ├── 深圳城市功能空间格局综合分析汇报.pptx  （16:9，19 页；最早原版，保留）
│   ├── platform_composite_board_top/signal/land.png   v4 综合分析全屏大屏截图（首屏 / 手机信令 / 活动×土地）
│   ├── platform_composite_map_verify_signal/hotspot.png   v4.1 地图验证抽屉（手机信令 / 办公热点）
│   ├── platform_composite_export_dialog.png / platform_composite_print_page1.png / platform_composite_print_preview.pdf   v4.1 导出 dialog、打印阅读版首页与 16 页预览
│   ├── platform_composite_dpr15_signal.png   v4.1 DPR=1.5 手机信令热力对齐验证
│   ├── platform_v5_report_page.png / platform_v5_report_signal_answer.png / platform_v5_report_print_preview.pdf   v5 数据驱动平台分析报告（问答页、信令问题、打印版）
│   ├── platform_v5_24h_signal.png / platform_v5_3d_grid_rent.png / platform_v5_3d_grid_signal.png / platform_v5_data_update_watch.png   v5 24 小时信令、3D 格网、数据更新提示
│   ├── platform_composite_explorer.png / platform_composite_explorer_signal.png   v4 轻量地图探索（默认 / 7 天时间条）
│   ├── platform_composite_top.png / platform_composite_mid.png / platform_composite_signal_timeline.png / platform_composite_migration.png   v3 平台截图（存档）
│   └── ppt_preview/, ppt_QA.md     汇报渲染检查证据
└── audit/                          自审脚本与输出
```

汇报版本说明：**v8_手机信令图层 为最新**（16:9，**24 页**；在 v7 后新增 P13 手机信令图层专页：7 天实际观测底部时间条、活动重心迁移、4 个信令分析层；平台 86 artifacts / 24 图层；原 v7 的 23 页数据与结论不动，仅页码顺延）。`v7_先格网后热点`（23 页）、`v6_统一k15`（23 页）、`v5_手机信令7天`（23 页）、`v4_全样本n1`（20 页）、`v3_带宽优选`（20 页）、`v2_统一KDE`（20 页）与原始 19 页 `...汇报.pptx` 均保留；更新时旧版曾被 PowerPoint 打开，故新版本另存新名、未覆盖任何历史版本；`src/16_build_ppt.py` 默认输出 v8。

**平台“综合分析”UI（2026-12-22 v4：大屏与租金格局拆开、手机信令不闪、紧凑地图探索）**
- **拆分**：`综合分析` 成为独立全屏大屏 `web/composite.html`（815 行）+ `composite-dashboard.css/js`（独立设计系统），从 `index.html` 顶部“综合分析”进入；`租金格局` 只剩 `商铺租金 / 办公租金 / 住宅租金` 三个 tab，不再嵌综合 tab。导航互链：大屏可直达租金格局/土地市场/空间演变/AI 助手；各模块可回大屏。
- **全屏大屏（不再挤边栏）**：`Hero`（“办公与住宅，热点最亲近。”+ 5 个大 KPI + 7 天热力大图 + 双 CTA）→ `四条判断`（H1/H3 部分支持、H2 不支持、H4 支持）→ `01 空间格局`（三张自绘 500m 格级热点地图、Jaccard 水平条、自绘多尺度 Moran 柱图）→ `02 手机信令·7 天迁移`（交互 Canvas 1km 活动热力 + 日期滑块/播放、重心迁移放大轨迹、自绘 24h 活动—租金折线、7 天柱状图、四类节律）→ `03 活动×土地 / 建成环境`（土地调节矩阵、自绘建成环境点图）→ `04 方法与边界`（5 步链路、3 条口径边界、可折叠局限）→ `证据库`（19 幅图件 lightbox + 85 项成果抽屉：搜索/筛选/下载）。正文字号提高、留白与章节层级拉开；不再用 9–10px 微字堆满。
- **大屏手机信令无闪**：7 个逐日 1km 图层首日先绘、其余异步预载到 7 个离屏 Canvas；单可见 Canvas 用 `requestAnimationFrame` 整帧 ~300ms 交叉淡入，日期 tick/滑杆/播放/键盘同步；预载状态显示“7 天图层已预载 · 切换无闪”。实测首日就绪 ~1.06s、7 天预载 ~1.9s（1440×900）。
- **地图探索（轻量侧栏）**：`web/app.js::renderCompositeExplorer`，入口 `/index.html?mode=composite&explore=1`；只保留图层选择、n 阈值（仅租金格网层显示）、信号 7 天时间条与“返回大屏”，无长文/表格，侧栏不再长滚动；`研究图层` 仍含 7 个逐日实际观测 + 4 个信令分析层 + 租金格网/热点/点级敏感性/综合层。
- **手机信令切日不闪（地图探索）**：`showSignalSnapshot` 使用 `signalSnapshotLayers` 逐日缓存；新一天 GeoJSON 解析/建层期间旧图层保持显示，完成后同一帧切换显示层；预载其余 6 天。`clearSignalSnapshots` 在离开模块时清理。Selenium 连点/自动播放采样：首日后可见数据层数始终为 1、无空白帧。
- **完整数据仍在**：大屏证据库 19 幅图、85 项公开成果（86 artifacts 扣内部 `n_sweep.json`）；新增 11 个信令图层（7 逐日实际观测 + 4 个分析层：节律类型、7 天活动强度、重心迁移、1 km 活动×土地）；大屏/地图探索均可访问。`n` 默认 1，只对租金格网层生效；点级 Gi* 仍只作位置层敏感性。

**平台 v4.1（2026-12-22 第二轮，针对用户反馈：底图融入阅读、手机信令 DPR 错位、滚动条、导出报告）**
- **底图不再分裂**：大屏加入 `地图验证` 抽屉（94vw×92vh iframe，`/index.html?mode=composite&explore=1&embed=1&layer=<层>&ctx=<章节>`），不离开报告；顶部、Hero、三张热点地图、Jaccard、Moran、手机信令、活动×土地、方法边界共 15+ 个“在底图上验证”入口，直接带对应图层与章节上下文。Explorer 在 `embed=1` 时隐藏平台头部/面板导航，只留精简探索面板 + 全幅地图 + 底部时间条；`layer` 自动选中指定图层，`ctx` 决定“← 返回报告”的章节锚点，`target="_top"` 返回阅读页。抽屉标题栏有上下文、新窗口打开完整探索、Esc/遮罩关闭；关闭后保持原滚动位置与触发器焦点（Selenium 已测）。
- **修复手机信令图层偏离**：根因是大屏 Canvas 在 `devicePixelRatio>1`（如 Windows 125%/150% 缩放）时 `ctx` 未按 DPR 变换——热力层按 CSS 像素绘制而边界/overlay 按设备像素，导致图斑向一隅收缩错位。已改为 `ctx.setTransform(dpr,0,0,dpr,0,0)` 后统一按 CSS 尺寸画缓存/边界/重心。`--force-device-scale-factor=1.25/1.5` 复测热力覆盖与 1x 一致（截图 `platform_composite_dpr15_signal.png`）。
- **滚动条不抢戏**：大屏 `html/body` 滚动条完全隐藏（保留顶部 scroll progress、滚轮/键盘/触控滚动）；成果库/lightbox/横滑图组用 5–7px 低对比细条。Selenium 确认隐藏后仍能滚动与关闭抽屉。
- **导出与打印**（v4.1 初版，v5 重构）：topbar / Hero 新增“分析报告”入口与“导出 / 打印”dialog；dialog 提供 ① 打开按问题生成的 **平台分析报告**（见下 v5）② 当前大屏 `打印 / 另存为 PDF`（`window.print()`，展开全部图件/折叠、隐藏导航与交互控件，16 页 A4 阅读版，`report/platform_composite_print_preview.pdf`）③ Markdown 摘要与关键指标 CSV 下载。v5 已移除“53 页最终提交报告”的平台下载入口：那份报告是课程最终提交件，不属平台生成报告（已恢复原样）。
- **平台署名范围**：平台生成的报告（`/composite-report.html`）、方法说明（`web/composite-assets/README.md`）、导出 dialog、Markdown 摘要、地图/租金页相关文案均使用“智析鹏城 / 平台分析”口径，不含成员1、课程或小组字样；**最终提交的 53 页报告保持原课程交付署名，原样保留，不从平台导出**。`audit` 平台署名检查范围限定在平台生成物，不再要求最终提交报告改为平台署名。
- **验收**：`audit/dashboard_selenium_test.py` 回归 **186 项**（1700×1200、1440×900、390×844 等；含 DPR、滚动条、导出 dialog/打印 PDF、地图验证抽屉/iframe/scroll-restore、全部图层入口、移动端）→ **186/186 PASS，0 failed**；v5 新功能验收 `audit/platform_v5_test.py` → **61/61 PASS**；`src/audit_deliverables.py` → **99/99 PASS**。

**平台 v5（2026-12-23：合并 tv0321 最新 main + 平台分析报告、24h 信令、3D 格网、动态数据）**
- **先合并 tv0321 的 AI/迁移更新**：`git merge origin/main`（`origin/main` = `b9d303e`，含 PR #12 execution、#13 earth-part、#14 AI handoff complete；`9db61b0` 完成 AI 接入与迁移复用闭环）→ merge commit `c08d52a`。`engine/agent/*`、`web/agent.js`、`web/map-agent.js` 等 AI 助手文件**未修改**（直接采用远端最新版）；本分支仅解决 `web/app.css` 冲突（双方样式并集）。
- **平台生成报告（与最终提交报告分开）**：新增 `/composite-report.html` + `engine/composite_report.py` + `/api/composite/report` / `meta`。用户在页面输入问题、选区域/主题/n/租金类型；后端每次**从当前平台表实时读取并计算**（Moran、Gi* 热点与 Jaccard、重心距离、7 天/24h 信令、建成环境显著相关等），按问题选择证据表，生成“数据回答”报告。**不读取 `findings` / `verdicts` / 四条判断，不预设结论**；表格、指标、图件可追溯；可打印 / 存为 PDF（A4，12 页样例）与下载 Markdown。最终提交的 53 页报告已恢复原样并保留在 `report/`，平台不再链接/下载它。
- **24 小时信令（日内变化）**：新增 `src/22_signal_hourly.py` → `web/composite-assets/signal_hourly_1km.json`（1 km、7 天同时段、去重；总计 10,327,936 点；含全部 7 天 / 5 个工作日 / 2 个周末三套 24h 序列与逐时重心）。大屏“手机信令”新增《一天里，活动怎样起落》面板：24 小时地图热力 + 滑块/播放、24h 活动曲线、峰值/低谷/占比/重心位移读数；可切换全部/工作日/周末。初值 18 时，峰值 71.8 万点（占全天 7.0%，折合日均 10.26 万）；04 时谷值。
- **3D 格网拉伸**：在地图探索 / 地图验证 iframe 中，点击左侧「视角」由 2D 平面切换到 3D 格网（按钮变为「2D」）：对当前多边形格网（租金格网 / 热点 / 重叠 / 类型学 / 7 天或逐日 1 km 信令等）按数值生成 `extrudedHeight` 柱体（租金→格中位租金、热点→|z|、信令→活动点等）；再点回 2D 还原平面。3D 视角下切换图层保持三维；点/线图层自动回平面并提示。截图 `platform_v5_3d_grid_rent.png`（526 格）与 `platform_v5_3d_grid_signal.png`（2,568 格）。
- **随新数据实时分析**：报告页每 12 秒检查数据签名；新增/修改数据（含 `data/imported_rent/user_*` 新导入数据、composite 表）后自动按当前问题重新分析并提示；大屏每 15 秒检查签名，出现“平台数据有更新 · 按最新数据生成分析报告”提示条。数据清单/报告“新加数据”会列出导入数据集（仅探索性、不并入统一 500 m 口径）。已验证：临时导入 → 签名变化 → 大屏提示 → 报告自动刷新 → 删除后签名恢复。
- **文案清理**：移除平台可见的“7 天图层已预载 · 切换无闪”“正在装载交互底图”“展示性重制”等实现口径字样；加载完成后预载徽标直接隐藏，只保留读取/失败状态；报告页与导出 dialog 去掉“不预设结论”等设计说明式文案；租金页“小组研究成果”改为“专题研究成果”。

**2026-12-20 远端新源合并**：已把 `origin/main`（`cf10127`，含 PR #9–#11：租金工作流B、连续执行/迁移更新、6 号租金工具与界面样式）合并入 `feature/member1-composite`（merge `7e41004`）；v1–v8 与 composite 数据不变。合并后 `tests/test_map_agent.py` 全过；`tests/test_rent_workflow.py` 6 项中 5 项通过，唯一一项需本地 `data/rent_results/{member3,4,5}_handoff` 的清洗数据（Git 不携带、当前工作区未解压），不影响综合分析模块。v4 起综合分析与租金格局已拆为独立页面，通过顶部导航与大屏内链接互相进入（`/index.html?mode=rent`、`/index.html?mode=composite&explore=1`）；三个租金 tab 与综合分析不再混排。

**平台性能修复（随 11 个信令图层加入）**：`engine/group_results.py::load` 增加按 manifest 与各 artifact 的 mtime/size 指纹自失效的校验缓存，`engine/server.py` 启动时预热 `gr.catalog()`，避免每次 `/api/group-results` 或图片请求都重复全量校验所有 GeoJSON（86 artifacts 时约 6–9 s/次 → 约 0.2 s/次）。

平台接入副本：`sz1211/data/group_results/composite/`（同一内容：manifest.json、metadata.json、metrics.csv、
centers.geojson、hotspots.geojson、overlap.geojson、summary.json、composite_tools.py、layers/、tables/、figs/、
config/、README.md、example_call.py）。

平台文件（v5，2026-12-23）：`sz1211/web/composite.html`、`composite-dashboard.css/js`、`composite-hourly.css/js`（24h 信令面板）、`composite-watch.js`（数据签名监测）、`composite-report.html/css/js`（数据驱动平台分析报告）、`composite-assets/`（自绘深色热点/热力底图、报告图版、`signal_hourly_1km.json`、平台版方法说明 `README.md`；`/group-results/composite/README.md` 静态路由 404，页内链接用 `/composite-assets/README.md`）。新增 `engine/composite_report.py` 与 `/api/composite/report`、`/api/composite/report/meta`。地图探索在 `web/app.js::renderCompositeExplorer`（`layer`/`ctx`/`embed=1` 深链、3D 格网 `applyGrid3D`/`toggleGrid3D`）；手机信令快照缓存仍在 `showSignalSnapshot` / `signalSnapshotLayers` / `ensureSignalSnapshotLayer`；`web/index.html` 顶部“综合分析”进入大屏。v5 已合并 `origin/main` `b9d303e`（merge `c08d52a`）；AI 助手/Agent 文件未改。`composite-dashboard.js` 仍只读 `/api/group-results`，未新增伪造数据；7 天逐日 1 km 图层与 4 个分析图层沿用 86 artifacts，另加静态 24h 紧凑数据（不改变 artifact 计数）。

---

## 4. 复现

环境：Windows + Python 3.12（`D:\python\python.exe`），已装 numpy/pandas/scipy/pyproj/shapely/matplotlib/
fiona/rasterio/openpyxl/python-docx/python-pptx/Pillow。首次运行 `04_population.py` 需约 100—130 秒（全量 7 天
轨迹、1,400 万点，分块解析）；有 `data/interim/pop_*` 缓存后约 1—2 秒。

```powershell
cd "C:\Users\ggggg\Desktop\作业\数据挖掘\member1_composite_handoff"
python -X utf8 src\01_build_unified_grid.py
python -X utf8 src\02_core_analysis.py
python -X utf8 src\03_extended_analysis.py
python -X utf8 src\03b_hotspot_k_sensitivity.py
python -X utf8 src\04_population.py            # --refresh 强制重算
python -X utf8 src\05_built_env.py
python -X utf8 src\06_land_context.py
python -X utf8 src\07_legacy_comparison.py
python -X utf8 src\08_make_figures.py
python -X utf8 src\09_land_rent.py
python -X utf8 src\10_auxiliary_analysis.py
python -X utf8 src\11_built_rent.py
python -X utf8 src\13_make_context_figures.py
python -X utf8 src\14_population_analysis.py
python -X utf8 src\14_make_population_figures.py
python -X utf8 src\19_signal_7day.py
python -X utf8 src\20_signal7d_figures.py
python -X utf8 src\18_build_n_sweep.py
python -X utf8 src\15_build_report.py
python -X utf8 src\16_build_ppt.py
python -X utf8 src\17_integrate_platform.py
python -X utf8 src\audit_deliverables.py
```

最小可运行工具（仅 numpy/pandas/scipy/pyproj）：

```powershell
cd "C:\Users\ggggg\Desktop\作业\数据挖掘\sz1211\data\group_results\composite"
python composite_tools.py --demo
python composite_tools.py --out .\tmp_out
```

`composite_tools.py` 的 `analyze_spatial_relationship(rent_artifacts=None, historical_change_path=None,
region_id="all", output_dir=None, parameters=None)` 与 `run_tool(name, arguments)` 可直接给 6 号注册；
它会从交付 points.geojson 重新计算：4,539 位置、1,708 格、热点 101/151/575、热点格 47/86/271、
Jaccard 0.118/0.053/0.126（与报告一致）。`historical_change_path` 仅为联调协议兼容参数，
本工具不把 1 km 土地栅格当作 500 m 租金变量。

---

## 5. 关键结果（与报告一致）

- **统一样本（主口径 n≥1，不再设 n≥3 门槛）**：4,539 个同址位置（779/678/3,082）；1,708 个有样本格；
  商铺/办公/住宅有样本格 **526 / 439 / 1,431**；三类共同 **125** 格。平台可选 n=3 对照为 57/51/389、共同 4 格；
  1,000 m 有样本格 337/286/680（共同 n≥1 167），250 m 为 660/572/2,326，2,000 m 为 180/155/292。
- **原口径核对**：商业 500 m 逐格 526/526 一致（中位差 0）；住宅 1,000 m 680 个有样本格；
  办公挂牌级→位置级变化最大（n≥3 格 250→51；热点位置 860→151；位置级 n≥1 为 439 格）。
- **全局 Moran（主 k=15，全部有样本格）**：250 m .174/.559/.520、500 m **.196/.540/.527**、1,000 m **.195/.593/.563**、
  2,000 m **.196/.638/.565**（商/办/住，均 p<.001）。**所有尺度排序均为办公 > 住宅 > 商业**；500 m 敏感性 k8 .222/.568/.561、k12 .207/.552/.538、k25 .175/.528/.511。“商业 500 m 不显著”仅出现在 n=3 门槛下（.016，p=.159），已不作主结论。
- **热点（主口径：先 500m 格网 → 再格级 Gi\* k=15，BH）**：格级热点格 **61/110/308**、冷点格 **33/129/412**（商/办/住；格级 k8 21/0、82/107、180/50；k12 44/12、100/128、269/311；k25 105/126、143/139、383/549）。
  点级 Gi\*（位置层敏感性）：热点位置 101/151/575、冷点位置 17/195/690；“格内≥1显著点”汇总格 47/86/271、冷点汇总格 13/140/459——**不与格级热点混算**。
  格级热点分区占该区有样本格：商铺南山 36.4%、福田 20.3%、罗湖 19.4%；办公福田 100%、罗湖 69.0%、南山 28.3%；住宅福田 75.9%、南山 74.3%、宝安 11.0%。
- **重心/SDE**：商铺（114.0087,22.5961；281.7 km²；长轴 11.66 km）、办公（113.9999,22.5879；243.0；10.90）、
  住宅（114.0299,22.5991；344.4；13.68）；两两距离 1.29/2.21/3.33 km。
- **统一 500 m 格网、按类型选 KDE 带宽**：4 号交付办公 0.005/0.0075/0.01°（≈510/765/1020 m；未加权挂牌点密度；主 0.0075°≈765 m），5 号交付住宅 600/800/1200/1600 m（租金值加权、200 m 像元；主 800 m），商业原未交付 KDE。本稿统一 1,708 个 500 m 格心与类型内租金百分位权重，在 14 档候选（510–1,600 m）上用 30 次重复 5 折 CV 的租金加权对数密度独立选带：**商铺 1,020 m、办公 1,020 m、住宅 800 m**（原 765 m 办公被 1,020 m 取代；住宅 800 m 被 CV 确认；商业无原 KDE）。采用带宽峰值：商铺 113.9258,22.5255（南山）、办公 114.0566,22.5415（福田）、住宅 113.9212,22.5119（南山）；高密度区（≥0.5 峰值）占 1,708 个样本格 17.33%/7.85%/33.08%。CV 平台较平（加密最优 960/960/800 m 与采用值差 0.0011/0.0003/0）；bootstrap 面相关 .985/.988/.983、峰值同区率 .800/.775/.625。采用各自带宽的跨类：面相关商办最高 .899、高密度 Jaccard 商住最高 .421、重合系数办住最高 .918（与统一 800 m 对照见报告表 29 注）。KDE 无 p 值，不是热点；详见 `kde_bandwidth_selection.csv`、`kde_bandwidth_cv.csv`、`kde_bandwidth_stability.csv`、`kde_cross_type_at_selected.csv` 与报告表 27–29。
- **格级热点重叠（主口径）**：商办 12 格 J=.075 提升 3.05；商住 24 J=.070 提升 2.18；办住 49 J=.133 提升 2.47（p≤.0005）；三类共同热点 6 格。
  办住在 k=8/12/15/25 与 1,000 m 格级 Gi* 下均最高；商办只在 k=8/12/15 略高于商住、k=25 反转 → **H2 不支持**。
- **相关/双变量**：500 m n≥1 商办 .287、商住 .314、办住 .496；1,000 m n≥3 .412/.375/.692；
  双变量局部 LISA 主 k=15：全局 I .225/.319/.426；HH 31/66/64、LL 21/68/64（k8 敏感性 .255/.324/.439）。
- **类型学（125 格）**：三高 36、三低 22、办住双高 17、仅商高 12、仅住高 12、商办双高 10、仅办高 8、商住双高 8。
- **手机信令**：2024-06-14—20，984,070 段/31,739 用户；保留 11,199,200 点/29,300 用户；
  日间前 20% 格（342）覆盖格级热点 47.5%/60.0%/26.6%（提升 2.37/3.00/1.33）；
  日间活动–租金 ρ **.31★/.35★/.09★**（n=526/439/1,431，均 BH 显著）；职住比–商/办/住 .13★/.22★/.20★。H4 支持（空间共位，非因果）。
- **手机信令 7 天时序（去重，2024-06-14—20）**：逐日去重 122.2–160.5 万点（周末最低，6/16 周日 122.2 万；原始 6/14、6/20 被 12.9%/13.4% 重复点抬高）；工作日/周末均 18 时峰值（10.97/8.47 万点/日），工作日另有 8 时、12 时次峰；
  用户平均活跃 4.18 天（中位 4；38.6% 全 7 天、49.6% ≥5 天、29.1% 仅 1 天）。逐时活动—租金：办公 10 时 .343、商业 15 时 .312 最强，住宅 1 时 −.127（夜间为负）；逐日：工作日 ρ=.287/.273/.052 → 周末 .209/.218/.004（均减弱）。
  1,708 格 24h 份额 K-Means k=4：工作日日间型 343 格（租金中位 175/60/67；周末/工作日比 .51）、傍晚混合型 703、晚间—居住型 645（126/43/52；.94）、低活动边缘型 17；Kruskal 租金 p=.0015/<.001/<.001，节律×土地 χ²=63.9（p<.001）。
- **建成环境（n≥1）**：办公 1500m 地铁 .60★、路网 .47★、金融 POI .32★、交通设施 .35★；住宅地铁 .47★、绿地 .35★、路网 .39★；
  商业地铁 .39★、路网 .35★、交通设施 .28★（不再“仅方向性”）；办公与住宅仍高于商业。POI 总量与商业 .13★、办公 .11★、住宅 −.03。小区得分 ρ=.403、建筑年份 .038、总户数 .060。
  毛租售比 1.04%—1.46%。
- **土地（1 km，全部 500 m 有样本格汇总，无 n≥3）**：1980→2023 建设 20→1,000 km²；2000→2023 新增 399、持续 601、持续非建设 941、转出 0；
  首次建成 1 km cohort 20/532/314/84/50/94/847（曾建后非建单列）；开发时长与租金 **弱正相关**：办公 ρ=.138（p=.026，n=260）、住宅 .102（p=.016，n=554）、商业 −.005（p=.930，n=307）；
  K–W cohort p .432/.104/.003；新增 vs 持续 1km 租金：商业 138.3/146.7（p=.487）、办公 39.9/50.1（p=.006）、住宅 46.5/56.0（p=.005）。
  1 km 活动—租金：总体 ρ=.369/.368/.203；持续建设区 .335/.317/.272、新增建设区 .394/.447/.233、持续非建设区 .459/.206/−.153；同地类高/低活动租金差只在建成区明确（持续建设区商 171.3 vs 93.8、办 54.7 vs 39.9、住 64.5 vs 50.0），持续非建设区办公/住宅反向（59.2 vs 104.0；53.5 vs 75.0）。土地状态是活动—租金关系的调节变量。
  出让金 24 年（11 年修订，2013 同比 +309.95%）；阶段均值 91.66→739.50 亿元（×8.07）；建设用地净增 2000–05 53.0→2020–23 3.67 km²/年；
  区间相关 −0.767（p=.016，n=9，仅描述）；出让金占 GDP 1.68%→3.07%。
- **n 敏感性（平台 n=1–5，默认 1；Moran 主 k=15）**：n=2 时 500 m 有样本格 135/132/727（共同 16），Moran .186/.502/.554；
  n=3 时 57/51/389（共同 4），Moran .016/.223/.546（商业 p=.159；办公 p=.0005）；n=4/5 商办格数≤30，估计不稳。
  主结论一律 n=1；n 由用户在平台选择，不用于报告的主推断。
- **H 判定**：**H1 部分支持**（三类均显著；办公＞住宅成立，商业最低）；**H2 不支持**（办住最高，商办并非最高、商办>商住不稳健）；H3 部分支持；H4 支持（空间共位非因果，办公 60.0% 高于商业 47.5%）。

---

## 6. 质量检查（真实执行）

- 统一口径：4,539 位置均无空值，坐标在深圳范围；中位租金 156.23/54.90/62.00（20–400 合理区间）。
- 商业 500 m 与原交付逐格一致：526/526，最大绝对差 0.0000。
- 土地：88/88 checks，`all_checks_passed=true`（12 年与 yearly_stats 一致；change 计数 941/399/0/601；500 m 映射 1678/1708=98.24%）。
- 建成环境：16/16 checks；POI 763,298 全落格；POI 合计=14 类之和；AOI share∈[0,1]；无缺失。
- 手机信令：逐日展开=num_point 总和；保留 11,199,200 点、去重 10,327,936 点；日期窗严格 06-14—20；home/work 推断与去重敏感性记录齐全；
  7 天逐时/逐日/城市小时三套缓存求和均与 11,199,200 对账（`trajectory.temporal_caches`）；去重后城市小时与原始 ρ=.9845；用户活跃天数 29,300 行、11,322 人全 7 天。
- 平台：`engine/group_results.py::load('composite')` 返回 `state=ready`，**86 个 artifacts、186 条 metrics、10 条 findings** 全部通过 schema/坐标/图例校验；其中 24 个研究图层（13 个租金/热点/综合层 + 7 个逐日实际信令层 + 4 个信令分析层）；
  `tables/n_sweep.json` 已注册，`metadata.composite_ui` 提供 n 默认值/选项与精选图表；`tests/test_composite_results.py` 全过。
- 报告：`docx_cn.py verify` 退出码 0（OMML 3 个；无字面星号/项目符号/页眉页脚/页码；全部图溯源）。
- 独立复核：`src/audit_deliverables.py` → **AUDIT PASS 99/99**（含先格网后热点主口径、k=15 统一邻域、KDE 按类型选带、CV/bootstrap、n=1–5 sweep、7 天时序×土地、平台 UI / 平台分析报告/24h 信令/3D 格网/动态数据检查与 v3–v8 PPT 检查；见 `audit/audit_report.md` 与 `audit_results.json`）。
- 平台前端回归（v5）：`audit/dashboard_selenium_test.py`（Selenium，1700×1200 / 1440×900 / 390×844 等 15 档宽度）→ **186/186 PASS，0 failed，约 229 s**；覆盖大屏锚点/吸顶导航、7 天信令滑块/播放/无空白帧、1km 悬停、图库 lightbox、成果库搜索/筛选/Esc、移动端菜单、`?mode=` 联动与无横向溢出、DPR=1.25/1.5 对齐、滚动条隐藏后仍可滚、导出 dialog/平台报告链接/打印阅读版、地图验证抽屉/iframe/上下文图层/关闭恢复滚动；结果见 `audit/dashboard_selenium_report.json`。另 `audit/platform_v5_test.py` → **61/61 PASS**（119 s）：数据驱动平台报告（问题/区域/n 过滤、无预设结论、Markdown/打印 PDF、自动刷新）、24h 信令面板、3D 格网拉伸（526 格租金 / 2,568 格信令）、新导入数据触发签名变化与大屏提示；见 `audit/platform_v5_report.json`。地图探索另以 `_work/test_signal_noblank.py` 采样：首日后快速连点/自动播放期间可见数据层恒为 1、无空白帧。
- 汇报：**24 页 16:9 最新版 `_v8_手机信令图层`**（新增 P13；v7/v6/v5/v4/v3/v2 存档、原 19 页保留）；`report/ppt_QA.md` 记录逐页渲染检查（0 溢出/遮挡/越界）；`report/ppt_preview/` 为 24 页 PNG + contact_sheet。

## 7. 已知限制（要点）

1. 三类租金为 2023/2024/2025-05 单期截面（商铺/办公挂牌、住宅小区月租），时点差 1—2 年，不能做时间变化或迁移判断。
2. 商业样本稀疏：779 位置覆盖 526 个 500 m 有样本格，其中 391 格只有 1 个位置（不设 n≥3 门槛）；盐田无商业样本，坪山 9、光明 26；办公坪山 5、光明 23。
   单点格噪声大；平台可选 n（默认 1）查看门槛敏感性——n=2 时 500 m Moran 为 .186/.502/.554，n=3 时商业降至 .016（p=.159），n≥4 商办格数≤30。
3. 500 m 格共享 1 km 土地属性：1,708 格 → 737 个共同有效 1 km 格；所有土地检验都在 1 km 单元上做。
4. 土地 12 期不连续；2013→2015 建设用地 975→956 待复核；94 个 1 km 格曾建成后退出；“新增”中 8 格首建 1995。
5. 手机信令 1/512 抽样，仅 1 周、周末只有 2 天；逐日精确重复率 3.0%–13.4%，时序/土地联合分析用去重 10,327,936 点，空间格局仍用原始 11,199,200 点；home/work 为活动主格推断，48.0% 同格；COV/人口密度单位未确认；不能用 2024 轨迹推真实人口；1 km 分地类活动—租金样本有限（持续非建设 n=22/111），聚类/分层均为探索性。
6. POI 2024、AOI 2022、地铁/公交/道路 2025（含规划/在建站）、土地 2023、出让金 2022 与租金时点错配；仅横截面关联，非因果。
7. 空间统计对尺度/邻域/覆盖敏感；主口径为“先 500 m 格网、后格级 Gi*”，点级 Gi* 仅作位置层敏感性，两套热点数不可混算；格级热点下 H2 不支持、H4 支持。Jaccard 与重合系数对重叠排序不同；统一的是 500 m 格网，KDE 带宽按类型 CV 选（商/办 1,020 m、住 800 m），但 CV 平台较平（960–1,020 m 差<0.002）、bootstrap 峰值同区率仅 0.625–0.800、办公 1,020 m 相对 765 m 的稳定性有代价；KDE 无 p 值、非热点；报告以“跨尺度方向一致”为稳健标准。
8. 2014 年出让金含前海招拍挂合同总额；2000 年疑似插值；2017+ GDP 含深汕；2013 仅“最大同比候选节点”，非统计断点。

## 8. 本地接入与 Git 状态

- 平台副本：`sz1211/data/group_results/composite/`（由 `17_integrate_platform.py` 写入）。
- 校验：`python sz1211/engine ...` 的 `group_results.load('composite')` → `ready`；`sz1211/tests/test_composite_results.py` 运行通过。
- **本地分支 `feature/member1-composite`，本地 commit；未执行 `git push`。** 远端 `choi-xi/SZ1211` 未被修改。
- 原 `data/group_results/{commercial,office,residential}` 与 3/4/5 号成果未改动；`composite/README.md` 的待接入占位已替换为交付说明。
- 回滚：`git -C sz1211 switch main` 即可回到远端 main（`b3e4c2c`），或 `git -C sz1211 diff main --stat` 查看本次本地增量。
