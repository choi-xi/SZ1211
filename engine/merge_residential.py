# -*- coding: utf-8 -*-
"""把住宅租金交付包合并进平台 data/group_results/residential/。

- 图层逐要素补 color/kind/year/unit/label（前端按 props.color 着色）；
- manifest 按实际存在的文件重写（模板里的 overview.png/cleaning.csv 等不存在，不虚构）；
- metadata.json 按 commercial 口径生成，内容全部来自交付包 SPEC/deliver 文档。
"""
import json, shutil
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "data" / "rent_results" / "residential"
DST = Path(__file__).resolve().parent.parent / "data" / "group_results" / "residential"

# ---- 1. 复制基础文件 ----
if DST.exists():
    shutil.rmtree(DST)
DST.mkdir(parents=True)
for sub in ["data", "tables", "figs", "layers"]:
    (DST / sub).mkdir()
    for f in (SRC / sub).iterdir():
        if f.suffix.lower() in {".csv", ".geojson", ".png"}:
            shutil.copy2(f, DST / sub / f.name)
shutil.copy2(SRC / "assoc_table.csv", DST / "assoc_table.csv")

# ---- 2. 图层逐要素着色 ----
YEAR, UNIT = 2025, "元/㎡·月"
# 平台展示分级（沿用交付 Jenks 6 级断点，蓝→红统一色阶）
POINT_CLASSES = ["22-46", "46-66", "66-89", "89-120", "120-170", "170-214"]
POINT_COLORS = ["#4285D4", "#39B8C3", "#EBC969", "#EF925F", "#EB789B", "#D94375"]
HOT_COLORS = {  # Gi* 双侧 90/95/99%
    "hot_99": "#BD263C", "hot_95": "#EF3B2C", "hot_90": "#FC9272",
    "ns": "#ABB9C6",
    "cold_90": "#9ECAE1", "cold_95": "#4292C6", "cold_99": "#08519C",
}
HOT_LABELS = {
    "hot_99": "热点", "hot_95": "热点", "hot_90": "热点",
    "ns": "不显著", "cold_90": "冷点", "cold_95": "冷点", "cold_99": "冷点",
}
GRID_COLORS = [  # 等分 5 级（与 manifest legend 一致）
    (43.0, "#295EA4", "24–<43"),
    (54.0, "#229C9D", "43–<54"),
    (68.0, "#E8B74A", "54–<68"),
    (89.0, "#E07537", "68–<89"),
    (float("inf"), "#A8284C", "≥89"),
]

def grid_color(v):
    for hi, col, _ in GRID_COLORS:
        if v < hi:
            return col
    return GRID_COLORS[-1][1]

# points
p = json.loads((SRC / "layers" / "points.geojson").read_text(encoding="utf-8-sig"))
for f in p["features"]:
    pr = f["properties"]
    pr["kind"], pr["year"], pr["unit"] = "residential", YEAR, UNIT
    pr["color"] = POINT_COLORS[POINT_CLASSES.index(pr["class"])]
    pr["label"] = f"{pr['district']} · {pr['name']} · {pr['value']:.2f} {UNIT}（{pr['class']} 元/㎡·月级）"
(DST / "layers" / "points.geojson").write_text(json.dumps(p, ensure_ascii=False), encoding="utf-8")

# hotspots
h = json.loads((SRC / "layers" / "hotspots.geojson").read_text(encoding="utf-8-sig"))
for f in h["features"]:
    pr = f["properties"]
    pr["kind"], pr["year"], pr["unit"] = "residential", YEAR, UNIT
    pr["color"] = HOT_COLORS[pr["category"]]
    sig = {"hot_99": "99%", "hot_95": "95%", "hot_90": "90%",
           "cold_99": "99%", "cold_95": "95%", "cold_90": "90%"}.get(pr["category"], "")
    pr["label"] = (f"{pr['district']} · {pr['name']} · {pr['value']:.2f} {UNIT} · "
                   f"{HOT_LABELS[pr['category']]}" + (f" {sig}" if sig else "") +
                   f"（z={pr['gi_z']:.2f}）")
(DST / "layers" / "hotspots.geojson").write_text(json.dumps(h, ensure_ascii=False), encoding="utf-8")

# grid1000
g = json.loads((SRC / "layers" / "grid1000.geojson").read_text(encoding="utf-8-sig"))
for f in g["features"]:
    pr = f["properties"]
    pr["kind"], pr["year"], pr["unit"] = "residential", YEAR, UNIT
    if pr["judged"] == "Y":
        pr["color"] = grid_color(pr["value_median"])
        pr["label"] = f"{pr['n']}点 · 中位数 {pr['value_median']:.2f} {UNIT}"
    else:
        pr["color"] = "#C3CAD1"
        pr["label"] = f"{pr['n']}点 · 样本不足，不参与判定"
(DST / "layers" / "grid1000.geojson").write_text(json.dumps(g, ensure_ascii=False), encoding="utf-8")

# ---- 3. metadata.json ----
metadata = {
    "period": "2025年5月单月截面（月份列唯一值=5）",
    "source": "课程经济社会数据《深圳市2025年小区租金数据.csv》，住宅小区月租金报价（元/㎡·月），非成交价。原始表17列、编码GBK，经人工清洗为16列3585行版本；发布平台与采集口径未提供。",
    "original_rows": 3733,
    "valid_rows": 3088,
    "effective_rate_pct": 82.7,
    "cleaning": "3733行先删“类型_建筑类型为空且总户数=0”148条，得3585行；再剔非住宅100条（办公72、厂房15、商业7、工厂4、酒店2，保留商住楼271与类型空白40），得3485行；按“名称+lng84(6位)+lat84(6位)”去重241组、冗余397条，得3088行。累计净剔645条（17.3%）。",
    "conversion": "租金列单位已为元/㎡·月，换算系数1（不乘30）。1%/99%分位缩尾至23.00–213.64，仅用于加权与检验，点位图层保留原值。",
    "unit": "元/㎡·月",
    "price_nature": "未标注。原始表无价格类型字段，按小区月租金报价理解；不排除部分为挂牌价或评估参考价。",
    "raw_crs": "lng84/lat84（WGS84近似，EPSG:4490），无需纠偏；越界[113.7,114.6]×[22.4,22.9]行数为0。",
    "transform": "度量统一投影EPSG:4547（CGCS2000 / 3°带 CM114°E，米制），输出反投影至EPSG:4326。",
    "grid": "1000米格网，格值为格内点位租金中位数；n<3不参与判定（316格不判定）。680个有样本格平均4.5点/格、最密34点/格。",
    "hotspot": "Getis-Ord Gi*：KNN k=15（含自身、二元权重行标准化，敏感性k=8/25），解析z值，阈值1.65/1.96/2.58对应90/95/99%，未作多重检验校正；在3088个点上计算（非格网）。",
    "kde": "高斯核，带宽800米（敏感性600/1200/1600）、像元200米，权重为缩尾租金，结果只报相对密度（峰值=1.00），不做显著性。",
    "limits_table": "坪山60点、大鹏41点样本偏少（≥30但约为福田455的1/10），分区均值置信区间较宽，只宜作趋势描述。",
    "limitations": "大鹏无独立区界，图上仅为标签；人口、POI、二手房均价、地铁站点数据全缺，不能给出配套或房价对租金的影响结论；单月截面不能推断涨跌；价格性质（挂牌/参考/成交）未标注；建筑年份缺160条、总户数缺449条；坪山60点、大鹏41点样本偏少，分区均值置信区间较宽；大鹏半岛东部与深汕合作区无样本。",
    "crs": "EPSG:4326",
    "module": "residential",
    "region": "深圳市（10个行政区 + 大鹏新区；底图按现行9区区界绘制，大鹏功能区并入龙岗界线）",
    "trim_limits": [23.00, 213.64],
    "grid_m": 1000,
    "min_n": 3,
    "hotspot_method": "KNN k=15（点级 Gi*）",
    "kde_bandwidth_m": 800,
    "district_merge": "布吉区并入龙岗区。",
}
(DST / "metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")

# ---- 4. manifest.json（按实际文件重写） ----
manifest = {
    "schema_version": 1,
    "module": "residential",
    "metadata": {
        "title": metadata["title"] if "title" in metadata else "深圳市住宅小区租金及空间集聚",
        "period": metadata["period"],
        "source": metadata["source"],
        "region": metadata["region"],
        "crs": metadata["crs"],
        "unit": metadata["unit"],
        "limitations": metadata["limitations"],
        "method": "3733行先删“类型_建筑类型为空且总户数=0”148条，得3585行；再剔非住宅100条（办公72、厂房15、商业7、工厂4、酒店2，保留商住楼271与类型空白40），得3485行；按“名称+lng84+lat84（6位）”去重241组、冗余397条，得3088行。租金列单位已为元/㎡·月，换算系数1（不乘30）；1%/99%分位缩尾至23.00–213.64，仅用于加权与检验，原值保留。坐标按lng84/lat84（WGS84近似，EPSG:4490）读入，度量统一投影EPSG:4547（CGCS2000 3°带CM114°E，米制），输出反投影至EPSG:4326。核密度为高斯核，带宽800米（敏感性600/1200/1600）、像元200米，权重为缩尾租金，结果只报相对密度（峰值=1.00），不做显著性。Getis-Ord Gi* 用KNN k=15（含自身、二元权重行标准化，敏感性k=8/25），解析z值，阈值1.65/1.96/2.58对应90/95/99%，未作多重检验校正。格网1000米，n<3不参与判定。分区归并：布吉区并入龙岗区。",
        "rent_thresholds": [46, 66, 89, 120, 170],
        "rent_threshold_source": "交付的住宅租金点位 Jenks 6 级分级",
    },
    "metrics": [
        {"label": "原始记录", "value": 3733, "unit": "条"},
        {"label": "有效样本", "value": 3088, "unit": "点"},
        {"label": "有效样本率", "value": 82.7, "unit": "%"},
        {"label": "租金中位数", "value": 62.0, "unit": "元/㎡·月"},
        {"label": "租金均值", "value": 70.26, "unit": "元/㎡·月"},
        {"label": "有样本网格", "value": 680, "unit": "格"},
        {"label": "至少3点", "value": 364, "unit": "格"},
        {"label": "显著热点", "value": 509, "unit": "点"},
        {"label": "显著冷点", "value": 606, "unit": "点"},
    ],
    "findings": [
        "福田、南山中位租金分别为95和94元/㎡·月，是坪山40、光明39、大鹏34的2.4–2.8倍；两区99%热点占比75.2%和67.0%，其余8区均不足9%。",
        "606个99%冷点高度连片分布：光明100%、坪山98.3%、大鹏95.1%、龙岗68.4%，呈“外围低值连片、核心高值簇状”的两极格局。",
        "680个1000米格中仅364格达到3点门槛（另316格不参与判定），平均4.5点/格、最密34点/格；KNN k由8增至25时显著占比由34.0%升至56.1%，热点边界随k变化，结论需标注k口径。",
    ],
    "artifacts": [
        {
            "path": "layers/points.geojson",
            "type": "geojson",
            "label": "住宅小区租金点位（元/㎡·月，Jenks 6级）",
            "legend": [
                {"color": POINT_COLORS[0], "label": "22–46"},
                {"color": POINT_COLORS[1], "label": "46–66"},
                {"color": POINT_COLORS[2], "label": "66–89"},
                {"color": POINT_COLORS[3], "label": "89–120"},
                {"color": POINT_COLORS[4], "label": "120–170"},
                {"color": POINT_COLORS[5], "label": "170–214"},
            ],
        },
        {
            "path": "layers/grid1000.geojson",
            "type": "geojson",
            "label": "1000米网格租金中位数（等分5级，元/㎡·月）",
            "legend": [
                {"color": "#295EA4", "label": "24–<43"},
                {"color": "#229C9D", "label": "43–<54"},
                {"color": "#E8B74A", "label": "54–<68"},
                {"color": "#E07537", "label": "68–<89"},
                {"color": "#A8284C", "label": "≥89"},
                {"color": "#C3CAD1", "label": "不足3点（316格）"},
            ],
        },
        {
            "path": "layers/hotspots.geojson",
            "type": "geojson",
            "label": "Gi* 检验结果（点级 KNN k=15，含不显著点）",
            "legend": [
                {"color": "#BD263C", "label": "热点 99%（509点）"},
                {"color": "#EF3B2C", "label": "热点 95%（129点）"},
                {"color": "#FC9272", "label": "热点 90%（59点）"},
                {"color": "#ABB9C6", "label": "不显著 1415点"},
                {"color": "#9ECAE1", "label": "冷点 90%（138点）"},
                {"color": "#4292C6", "label": "冷点 95%（232点）"},
                {"color": "#08519C", "label": "冷点 99%（606点）"},
            ],
        },
        {"path": "data/residential_rent_clean.csv", "type": "csv", "label": "标准点位表（lng,lat,value,kind，主分析）"},
        {"path": "figs/fig1_distribution.png", "type": "image", "label": "租金频率分布与分区箱线图"},
        {"path": "figs/fig2_points.png", "type": "image", "label": "点位分级图（含区界底图）"},
        {"path": "figs/fig3_kde.png", "type": "image", "label": "租金加权核密度（800米/200米）"},
        {"path": "figs/fig4_hotspot.png", "type": "image", "label": "Gi* 热点冷点图"},
        {"path": "metadata.json", "type": "json", "label": "来源、清洗、单位和坐标说明"},
        {"path": "tables/district_summary.csv", "type": "csv", "label": "全市与分区统计"},
        {"path": "tables/hotspot_district.csv", "type": "csv", "label": "检验结果分区汇总"},
        {"path": "tables/hotspot_cells_1000m.csv", "type": "csv", "label": "1000米格子检验明细（含混合格）"},
        {"path": "tables/kde_bandwidth_sensitivity.csv", "type": "csv", "label": "KDE 带宽敏感性（4档）"},
        {"path": "assoc_table.csv", "type": "csv", "label": "与房龄、规模、区位代理变量的相关表"},
    ],
}
(DST / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

# ---- 5. README ----
(DST / "README.md").write_text(
    "# 住宅租金模块（residential）\n\n"
    "2026-12-18 由 `data/rent_results/residential/` 交付包合并接入平台。\n\n"
    "- 数据来源与清洗口径见 `metadata.json` 与交付包 `SPEC.md`/`deliver_residential.md`；\n"
    "- 图层 `layers/*.geojson` 在交付包基础上逐要素补充了 `color/kind/year/unit/label` 属性（平台前端按 `props.color` 着色），数值未改动；\n"
    "- `manifest.json` 仅引用实际存在的文件（模板中的 `figs/overview.png`、`tables/cleaning.csv` 等交付包未提供，未虚构）。\n",
    encoding="utf-8")

print("合并完成")
for f in sorted(DST.rglob("*")):
    if f.is_file():
        print(" ", f.relative_to(DST), f.stat().st_size)
