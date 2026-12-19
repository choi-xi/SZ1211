# 工作流 B 最小可用版交接

## 已接入的输入

根目录为 data/rent_results。各包的标准表保留 sample_id、rent_type、longitude、latitude、rent_month_m2、observation_date，以及可选的 district 和 source_count。统一租金单位为元/㎡·月，source_count 用于追溯，统计仍为样本等权。分析读取原包文件，标准化副本和成果写入 runs/<run_id>/。

| 对象 | 包内原始输入与清洗表 | 已核实的样本、观测及坐标 |
|---|---|---|
| 3 号商铺 · member3_commercial_handoff | data/raw.csv → data/cleaned.csv，原始坐标 x_84、y_84 | 2023 年、月份未提供。5,803 原始行中保留 1,459 条挂牌，同址取中位数后为 779 个位置。WGS84（EPSG:4326）。 |
| 4 号办公 · member4_office_handoff | data/raw_original.xlsx → data/upstream_office_rent_clean.xlsx → data/cleaned.csv，源列经度、纬度 | 2024 年、月份未提供。3,623 → 3,560 → 3,544 条挂牌；同址多挂牌保留。日单价文本位于源表总价列。点位按 WGS84 试读，原始基准和转换历史未确证，正式分析拦截。 |
| 5 号住宅 · member5_residential_handoff | data/raw.csv → data/cleaned.csv，源列 lng84、lat84 | 2025 年 5 月，3,733 → 3,088 个小区。按名称及六位经纬度去重，保留最小 OBJECTID。按交付程序的 EPSG:4490 输入定义投影，输出 GeoJSON 为 EPSG:4326。读取原小区报价；既有展示层有 54 条缩尾值，与交付原值不同。 |

成员代码留在各包内供后续比较。主工作流未导入这些脚本。

- 3 号的 run.py 和 src/preprocess.py、src/analysis.py 可独立复算清洗、500 米格网、KDE 和 Gi*。成员参数为 2 km 邻域、9,999 次置换及 BH，附挂牌来源映射和原始文件 SHA-256。依赖见其 requirements.txt。
- 4 号的 src/preprocess.py、src/analysis.py、datasets/office.py 可从 3,560 条上游表复算；上游原始清洗脚本待补。成员使用 0.005° 格网、KNN k=8、双侧正态近似，未做 BH；Excel 依赖 openpyxl。
- 5 号的 src/preprocess.py、src/analysis.py 提供原表清洗、1 公里格网、800 米租金加权 KDE 及点级 Gi*（KNN k=15，无 BH），投影依赖 pyproj。旧 smoke_test.py 缺对应 datasets 模块；正式复跑入口为 src/ 下的四个脚本。

## 执行与验收

在仓库根目录执行以下命令。浏览器打开 http://127.0.0.1:8011/，使用「AI 智能助手 → 连续执行 / 迁移复用 → 租金热点分析」。

```powershell
py -3.11 -m pip install -r config/requirements.txt
py -3.11 engine/server.py --port 8011
# 在另一个终端验收
py -3.11 tests/acceptance_rent.py
py -3.11 -m unittest discover -s tests -p test_rent_workflow.py
```

默认探索配置为 EPSG:32650、固定原点 (0,0)、500 米、最少 3 个样本。复用现有统一统计、KDE、Gi* 与 BH。无样本网格的租金为空，质检区分样本不足、不可检验及各检验状态。

| 真实运行 | run_id | 有效样本 | 租金中位数 |
|---|---|---:|---:|
| 商铺基准 | ec51dab63b9e4f7c80eb466f9b54a837 | 779 | 156.2321 |
| 商铺 → 办公 | 8596366a703a4d548911d54090d92e14 | 3,544 | 62.10 |
| 商铺 → 住宅 | fea06b51d9ab4c6cb45f05283a8b5813 | 3,088 | 62.00 |

三次运行的公共参数、格网原点及算法版本一致。已通过逐格样本数守恒、中位数复算、格网 ID、坐标与成果下载核验。也跑通了批量、250 米和 1 公里尺度复用、西部样区及历史区域迁移。6 项统计与数据测试、历史 66 组组合及免 Key Agent 回归通过。图件实际使用 SimHei 和 Arial。本轮基于本地 HTTP 验收和脚本测试，未重做浏览器性能或在线模型测试。

## 代码与后续交接

- 本轮修改包括 .gitignore、config/rent_workflow.json、engine/rent/{datasets,model,workflow,export}.py、engine/server.py、web/rent-workflow.js、integration/rent_workflow.schemas.json、tests/{test_rent_workflow,acceptance_rent}.py 和本文。提交候选还应包含当前未提交、供本轮依赖的第一阶段文件，如 engine/workflows.py、engine/rent/__init__.py、config/requirements.txt、web/app.js、web/index.html 和 integration/工作流B.md。
- 公共接口 operationId 为 inspect_rent_dataset、prepare_rent_plan、submit_workflow、get_workflow_result、transfer_workflow，详见 Schema。6 号可据此注册，当前没有开放为模型工具。
- 统一 KDE、Gi*、PNG/SVG、GeoJSON 和 CSV 已随运行产出。后续可审查边缘修正、租金与样本密度解释、检验假设及统一正式图件；从原始数据一键清洗、成员口径全文复核和办公正式坐标确认留待下一阶段。
- 交给下一阶段时附上代码、三份包的 data/cleaned.csv 与 config/metadata.json、成员 README 和分析脚本，以及上述运行的 plan.json、summary.json、validation.json、trace.json。现有 packup_zyq.txt 默认排除 data/rent_results，单独提供这些输入文件方可复跑。交付原始包、运行结果和本地密钥配置继续由 Git 忽略。
