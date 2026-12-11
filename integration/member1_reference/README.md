# 给1号：历史空间分析参考成果（真实已运行）

基准：深圳全域共同有效网格，2000—2023；原始 1km Albers 投影。该包复制自平台真实基准计算 `tests/baseline/all`，不是新的租金分析。

- `change.tif`：分类变化栅格，用于叠加/分区统计；`grid_metadata.json` 给出投影、网格、NoData、编码。
- `common_valid_mask.tif`：12期共同有效范围，叠加时先限制有效覆盖。
- `change.geojson` / `centroids.geojson`：Cesium 展示用，WGS84 经纬度；`transitions.csv`、`summary.json`、`trace.json`：面积、重心、质量校验及运行记录。
- `landuse_yearly_stats.csv`、`city_annual.csv`、`land_grant_annual.csv`、`events.csv`：历史参照。宏观和出让金统计口径待核实。

1号先确定租金数据年份、可比较指标、统一空间参考系统、尺度与方法，再在共同覆盖范围开展分析。将不同类型的热点面、租金中心点、标准化网格值与上述建设用地变化进行叠加、距离及相关性计算（必要时检验空间自相关、尺度敏感性）。不同类型租金不能直接比较原始金额；仅有不同年份单期租金时，不直接推断时间迁移或因果。2024/2025租金只能以2023栅格作为历史参照并披露时间错配。

建议交付真实 `summary.json`、`metrics.csv`、`centers.geojson`、`hotspots.geojson`、`overlap.geojson`（如有）与 `metadata.json`、分析函数及测试调用。没有计算的文件不要造，缺项注明。综合工具需由1号实现，再由6号注册。
