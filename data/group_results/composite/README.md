# 成员1 · 三类租金统一 500 m 格网综合分析与人口—土地背景

> 深圳大学建筑与城市规划学院《数据挖掘》课程六人小组大作业
> 成员1（综合分析）本地交付包 · 2026-12-19
> **本地已接入 `sz1211/data/group_results/composite/`；未推送远端。**

本包对应成员1职责：统一三类租金的格网/样本/检验口径，完成多类型空间分布、热点重叠、中心位置、
人口活动关联、建成环境与土地背景分析，并整合为报告、汇报与平台可读的“综合分析”成果。
**不替代 3/4/5 号专题成果**；两套口径都保留，统一重算仅用于综合比较。

---

## 1. 一句话结论

统一 500 m 格网（同址位置级，4,539 个位置）下，深圳三类租金呈“福田—南山—罗湖核心高值、外围低值连片”的格局：
**住宅—办公高值同源，商业高值相对独立**；三类热点重叠均显著高于随机但商住最低；日间活动高值区对办公/商业热点的
覆盖明显高于住宅（假设 4 获得支持）；土地开发时长与租金仅弱正相关，土地出让金上升与建设用地扩张放缓并存。
**主分析已取消 n≥3 门槛：n=1 使用全部有样本格**；平台“综合分析”可让用户选 n（1–5，默认 1）。
四个预设判断：**H1 部分支持**（三类均显著；办公＞住宅成立，商业最低）、H2 部分支持、H3 部分支持、H4 支持（空间共位，非因果）。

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
| 热点主口径 | 点级 Getis-Ord Gi*，KNN k=15（含自身、二元权重、行标准化），双侧正态 p，BH-FDR q<0.05；格内 ≥1 显著热点为热点格 |
| 全局 Moran | 500 m 全部有样本格（n≥1），KNN k=8（不含自身、行标准化），9,999 次置换，种子 1211 |
| 跨类型比较 | 类型内百分位（0—100）；Spearman 用 500 m 共同有样本格（n≥1），1,000 m 与 n=3 为敏感性 |
| 手机信令 | 2024-06-14—20（1/512 抽样，984,070 段/31,739 用户）；2023 home/work COV、人口密度；2019—2025 迁徙指数（仅 2021—2023 完整） |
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
│   ├── 02_core_analysis.py         Moran、点级/格级 Gi*、重叠置换、中心/SDE、相关、类型学
│   ├── 03_extended_analysis.py     KDE + 双变量局部 LISA
│   ├── 03c_kde_bandwidth_select.py 统一格网上按类型 CV 选带宽 + bootstrap 稳定性
│   ├── 03b_hotspot_k_sensitivity.py 点在 k=8/15/25 下的热点格重叠敏感性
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
│   ├── 18_build_n_sweep.py         平台 n=1–5 样本计数/Moran/热点格覆盖交互数据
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
│   ├── 深圳城市功能空间格局综合分析报告.docx   （46 页；docx_cn verify PASS）
│   ├── 深圳城市功能空间格局综合分析报告.pdf    （46 页渲染预览）
│   ├── figures/                    全部图同名 .py + .png + INDEX.md（自包含、内联数据）
│   ├── 深圳城市功能空间格局综合分析汇报_v4_全样本n1.pptx  （16:9，20 页；最新：取消 n≥3，主样本 n=1，平台 n 可调）
│   ├── 深圳城市功能空间格局综合分析汇报_v3_带宽优选.pptx  （16:9，20 页；上一版：统一格网 + 按类型选带宽）
│   ├── 深圳城市功能空间格局综合分析汇报_v2_统一KDE.pptx  （16:9，20 页；上一版：800m 共同带宽，存档）
│   ├── 深圳城市功能空间格局综合分析汇报.pptx  （16:9，19 页；最早原版，保留）
│   ├── platform_composite_top.png / platform_composite_mid.png  平台综合分析新版截图
│   └── ppt_preview/, ppt_QA.md     汇报渲染检查证据
└── audit/                          自审脚本与输出
```

汇报版本说明：**v4_全样本n1 为最新**（16:9，20 页；取消 n≥3 主样本门槛，H1 改为部分支持，补入土地弱正相关、平台 n 选择器设计；报告 46 页）。`v3_带宽优选` 为上一版（统一格网 + 按类型选带宽），`v2_统一KDE`、原始 19 页 `...汇报.pptx` 均保留；更新时旧版曾被 PowerPoint 打开，故新版本另存新名、未覆盖任何历史版本；`src/16_build_ppt.py` 默认输出 v4。

**平台“综合分析”UI（2026-12-19 改版）**：`sz1211/web/app.js::renderComposite` + `app.css` 的 `.cq-*`。页面按
“一句话结论 → 3 个核心数字 → 研究图层/样本门槛 n → 四条判断 → 核心发现 → 4 幅关键证据 → 折叠明细”组织，
默认折叠更多图表、全部成果文件、数据来源/方法/局限；`n` 下拉默认 1，切换后实时更新三类型格数、共同格数、500m Moran，
并按 `n` 过滤 500m 格网/热点格网地图（点级 Gi* 图层不随 n 过滤）。数据来自 `tables/n_sweep.json`（n=1–5）。

平台接入副本：`sz1211/data/group_results/composite/`（同一内容：manifest.json、metadata.json、metrics.csv、
centers.geojson、hotspots.geojson、overlap.geojson、summary.json、composite_tools.py、layers/、tables/、figs/、
config/、README.md、example_call.py）。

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
python -X utf8 src\15_build_report.py
python -X utf8 src\16_build_ppt.py
python -X utf8 src\18_build_n_sweep.py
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
- **全局 Moran（k=8，全部有样本格）**：250 m .194/.584/.559、500 m **.222/.568/.561**、1,000 m **.241/.625/.589**、
  2,000 m **.217/.667/.598**（商/办/住，均 p<.001）。**所有尺度排序均为办公 > 住宅 > 商业**；“商业 500 m 不显著”仅出现在 n=3 门槛下（.024，p=.202），已不作主结论。
- **热点（点级 k=15，BH）**：热点位置 101/151/575、冷点 17/195/690；热点格 47/86/271、冷点格 13/140/459。
  格级 Gi*（n≥1，k=8）热/冷 **21/0、82/107、180/50**。商业热点只在罗湖 38.6%、福田 28.2%、南山 21.1%；办公福田 89.5%；住宅福田 63.5%、南山 56.1%。
- **重心/SDE**：商铺（114.0087,22.5961；281.7 km²；长轴 11.66 km）、办公（113.9999,22.5879；243.0；10.90）、
  住宅（114.0299,22.5991；344.4；13.68）；两两距离 1.29/2.21/3.33 km。
- **统一 500 m 格网、按类型选 KDE 带宽**：4 号交付办公 0.005/0.0075/0.01°（≈510/765/1020 m；未加权挂牌点密度；主 0.0075°≈765 m），5 号交付住宅 600/800/1200/1600 m（租金值加权、200 m 像元；主 800 m），商业原未交付 KDE。本稿统一 1,708 个 500 m 格心与类型内租金百分位权重，在 14 档候选（510–1,600 m）上用 30 次重复 5 折 CV 的租金加权对数密度独立选带：**商铺 1,020 m、办公 1,020 m、住宅 800 m**（原 765 m 办公被 1,020 m 取代；住宅 800 m 被 CV 确认；商业无原 KDE）。采用带宽峰值：商铺 113.9258,22.5255（南山）、办公 114.0566,22.5415（福田）、住宅 113.9212,22.5119（南山）；高密度区（≥0.5 峰值）占 1,708 个样本格 17.33%/7.85%/33.08%。CV 平台较平（加密最优 960/960/800 m 与采用值差 0.0011/0.0003/0）；bootstrap 面相关 .985/.988/.983、峰值同区率 .800/.775/.625。采用各自带宽的跨类：面相关商办最高 .899、高密度 Jaccard 商住最高 .421、重合系数办住最高 .918（与统一 800 m 对照见报告表 29 注）。KDE 无 p 值，不是热点；详见 `kde_bandwidth_selection.csv`、`kde_bandwidth_cv.csv`、`kde_bandwidth_stability.csv`、`kde_cross_type_at_selected.csv` 与报告表 27–29。
- **热点重叠**：商办 14 格 J=.118 提升 5.92；商住 16 J=.053 提升 2.15；办住 40 J=.126 提升 2.93；p≤.002；
  三类共同热点 8 格。k=8/25 商办略高、k=15 办住更高，商住始终最低；1,000 m 同向。
- **相关/双变量**：500 m n≥1 商办 .287、商住 .314、办住 .496；1,000 m n≥3 .412/.375/.692；
  双变量 I .255/.324/.439；HH（商办 22/23 福田；办住 22/26 南山）。
- **类型学（125 格）**：三高 36、三低 22、办住双高 17、仅商高 12、仅住高 12、商办双高 10、仅办高 8、商住双高 8。
- **手机信令**：2024-06-14—20，984,070 段/31,739 用户；保留 11,199,200 点/29,300 用户；
  日间前 20% 格（342）覆盖商铺热点 66.0%、办公 64.0%、住宅 29.2%（提升 3.29/3.19/1.46）；
  日间活动–租金 ρ **.31★/.35★/.09★**（n=526/439/1,431，均 BH 显著）；职住比–商/办/住 .13★/.22★/.20★。H4 支持（空间共位，非因果）。
- **建成环境（n≥1）**：办公 1500m 地铁 .60★、路网 .47★、金融 POI .32★、交通设施 .35★；住宅地铁 .47★、绿地 .35★、路网 .39★；
  商业地铁 .39★、路网 .35★、交通设施 .28★（不再“仅方向性”）；办公与住宅仍高于商业。POI 总量与商业 .13★、办公 .11★、住宅 −.03。小区得分 ρ=.403、建筑年份 .038、总户数 .060。
  毛租售比 1.04%—1.46%。
- **土地（1 km，全部 500 m 有样本格汇总，无 n≥3）**：1980→2023 建设 20→1,000 km²；2000→2023 新增 399、持续 601、持续非建设 941、转出 0；
  首次建成 1 km cohort 20/532/314/84/50/94/847（曾建后非建单列）；开发时长与租金 **弱正相关**：办公 ρ=.138（p=.026，n=260）、住宅 .102（p=.016，n=554）、商业 −.005（p=.930，n=307）；
  K–W cohort p .432/.104/.003；新增 vs 持续 1km 租金：商业 138.3/146.7（p=.487）、办公 39.9/50.1（p=.006）、住宅 46.5/56.0（p=.005）。
  出让金 24 年（11 年修订，2013 同比 +309.95%）；阶段均值 91.66→739.50 亿元（×8.07）；建设用地净增 2000–05 53.0→2020–23 3.67 km²/年；
  区间相关 −0.767（p=.016，n=9，仅描述）；出让金占 GDP 1.68%→3.07%。
- **n 敏感性（平台 n=1–5，默认 1）**：n=2 时 500 m 有样本格 135/132/727（共同 16），Moran .231/.575/.571；
  n=3 时 57/51/389（共同 4），Moran .024/.345/.580（商业 p=.202）；n=4/5 商办格数≤30，估计不稳。
  主结论一律 n=1；n 由用户在平台选择，不用于报告的主推断。
- **H 判定**：**H1 部分支持**（三类均显著；办公＞住宅成立，商业最低）；H2 部分支持；H3 部分支持；H4 支持（空间共位非因果）。

---

## 6. 质量检查（真实执行）

- 统一口径：4,539 位置均无空值，坐标在深圳范围；中位租金 156.23/54.90/62.00（20–400 合理区间）。
- 商业 500 m 与原交付逐格一致：526/526，最大绝对差 0.0000。
- 土地：88/88 checks，`all_checks_passed=true`（12 年与 yearly_stats 一致；change 计数 941/399/0/601；500 m 映射 1678/1708=98.24%）。
- 建成环境：16/16 checks；POI 763,298 全落格；POI 合计=14 类之和；AOI share∈[0,1]；无缺失。
- 手机信令：逐日展开=num_point 总和；保留 11,199,200 点；日期窗严格 06-14—20；home/work 推断与去重敏感性记录齐全。
- 平台：`engine/group_results.py::load('composite')` 返回 `state=ready`，**50 个 artifacts、136 条 metrics、8 条 findings** 全部通过 schema/坐标/图例校验；
  `tables/n_sweep.json` 已注册，`metadata.composite_ui` 提供 n 默认值/选项与精选图表；`tests/test_composite_results.py` 全过。
- 报告：`docx_cn.py verify` 退出码 0（OMML 3 个；无字面星号/项目符号/页眉页脚/页码；全部图溯源）。
- 独立复核：`src/audit_deliverables.py` → **AUDIT PASS 62/62**（含统一格网 KDE 按类型选带、CV/bootstrap、n=1–5 sweep、平台 UI 与 v3/v4 PPT 检查；见 `audit/audit_report.md` 与 `audit_results.json`）。
- 汇报：20 页 16:9 最新版 `_v4_全样本n1`（v3/v2 存档、原 19 页保留）；`report/ppt_QA.md` 记录逐页渲染检查（0 溢出/遮挡/越界）与修复；`report/ppt_preview/` 为 20 页 PNG + contact_sheet。

## 7. 已知限制（要点）

1. 三类租金为 2023/2024/2025-05 单期截面（商铺/办公挂牌、住宅小区月租），时点差 1—2 年，不能做时间变化或迁移判断。
2. 商业样本稀疏：779 位置覆盖 526 个 500 m 有样本格，其中 391 格只有 1 个位置（不设 n≥3 门槛）；盐田无商业样本，坪山 9、光明 26；办公坪山 5、光明 23。
   单点格噪声大；平台可选 n（默认 1）查看门槛敏感性——n=2 时 500 m Moran 为 .231/.575/.571，n=3 时商业降至 .024（p=.202），n≥4 商办格数≤30。
3. 500 m 格共享 1 km 土地属性：1,708 格 → 737 个共同有效 1 km 格；所有土地检验都在 1 km 单元上做。
4. 土地 12 期不连续；2013→2015 建设用地 975→956 待复核；94 个 1 km 格曾建成后退出；“新增”中 8 格首建 1995。
5. 手机信令 1/512 抽样，7 天含 2 个周末；home/work 为活动主格推断，48.0% 同格；COV/人口密度单位未确认；不能用 2024 轨迹推真实人口。
6. POI 2024、AOI 2022、地铁/公交/道路 2025（含规划/在建站）、土地 2023、出让金 2022 与租金时点错配；仅横截面关联，非因果。
7. 空间统计对尺度/邻域/覆盖敏感；Jaccard 与重合系数对重叠排序不同；统一的是 500 m 格网，KDE 带宽按类型 CV 选（商/办 1,020 m、住 800 m），但 CV 平台较平（960–1,020 m 差<0.002）、bootstrap 峰值同区率仅 0.625–0.800、办公 1,020 m 相对 765 m 的稳定性有代价；KDE 无 p 值、非热点；报告以“跨尺度方向一致”为稳健标准。
8. 2014 年出让金含前海招拍挂合同总额；2000 年疑似插值；2017+ GDP 含深汕；2013 仅“最大同比候选节点”，非统计断点。

## 8. 本地接入与 Git 状态

- 平台副本：`sz1211/data/group_results/composite/`（由 `17_integrate_platform.py` 写入）。
- 校验：`python sz1211/engine ...` 的 `group_results.load('composite')` → `ready`；`sz1211/tests/test_composite_results.py` 运行通过。
- **本地分支 `feature/member1-composite`，本地 commit；未执行 `git push`。** 远端 `choi-xi/SZ1211` 未被修改。
- 原 `data/group_results/{commercial,office,residential}` 与 3/4/5 号成果未改动；`composite/README.md` 的待接入占位已替换为交付说明。
- 回滚：`git -C sz1211 switch main` 即可回到远端 main（`b3e4c2c`），或 `git -C sz1211 diff main --stat` 查看本次本地增量。
