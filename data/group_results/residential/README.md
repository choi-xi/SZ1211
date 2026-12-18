# 住宅租金模块（residential）

2026-12-18 由 `data/rent_results/residential/` 交付包合并接入平台。

- 数据来源与清洗口径见 `metadata.json` 与交付包 `SPEC.md`/`deliver_residential.md`；
- 图层 `layers/*.geojson` 在交付包基础上逐要素补充了 `color/kind/year/unit/label` 属性（平台前端按 `props.color` 着色），数值未改动；
- `manifest.json` 仅引用实际存在的文件（模板中的 `figs/overview.png`、`tables/cleaning.csv` 等交付包未提供，未虚构）。
