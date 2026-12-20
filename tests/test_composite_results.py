# -*- coding: utf-8 -*-
"""成员1 综合分析接入校验：manifest 合同 + 关键数字 + 工具复算。

运行：python -X utf8 tests/test_composite_results.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
import group_results as gr  # noqa: E402

COMP = ROOT / "data" / "group_results" / "composite"


def check(ok, msg):
    print(("[OK]   " if ok else "[FAIL] ") + msg)
    if not ok:
        raise AssertionError(msg)


def main():
    d = gr.load("composite")
    check(d.get("state") == "ready", f"group_results.load('composite') state={d.get('state')} {d.get('message','')}")
    check(len(d["artifacts"]) >= 60, f"artifacts={len(d['artifacts'])}")
    check(len(d["metrics"]) >= 25, f"metrics={len(d['metrics'])}")
    check(len(d["findings"]) >= 10, f"findings={len(d['findings'])}")

    for f in ["manifest.json", "metadata.json", "metrics.csv", "centers.geojson", "hotspots.geojson",
              "overlap.geojson", "summary.json", "composite_tools.py", "README.md",
              "config/params.json", "config/requirements.txt", "example_call.py"]:
        check((COMP / f).is_file(), f"root file exists: {f}")

    man = json.loads((COMP / "manifest.json").read_text(encoding="utf-8"))
    check(man["module"] == "composite" and man["schema_version"] == 1, "manifest schema/module")
    check(man["metadata"]["crs"] == "EPSG:4326", "display CRS EPSG:4326")
    size_ok = all((COMP / a["path"]).stat().st_size < 20 * 1024 * 1024 for a in man["artifacts"] if a["path"].endswith(".geojson"))
    check(size_ok, "all GeoJSON artifacts < 20MB")
    geos = [a for a in man["artifacts"] if a["type"] == "geojson"]
    check(len(geos) >= 10, f"geojson layers={len(geos)}")

    # 关键数字与统一重算结果
    import pandas as pd
    up = pd.read_csv(COMP / "tables/unified_points.csv")
    counts = up["kind"].value_counts().to_dict()
    check(counts == {"residential": 3082, "commercial": 779, "office": 678}, f"unified locations={counts}")
    g = pd.read_csv(COMP / "tables/grid500_eligible_summary.csv")
    check(len(g) == 3 and g["cells_eligible_n_ge_3"].sum() == 497, "eligible cells total 497")
    check(g["cells_any"].sum() == 2396, "all sample cells sum 526+439+1431=2396")
    ui = man["metadata"].get("composite_ui", {})
    check(ui.get("n_default") == 1 and ui.get("n_options") == [1, 2, 3, 4, 5], "composite_ui n default 1 / options 1-5")
    check(any(a["path"] == "tables/n_sweep.json" for a in man["artifacts"]), "n_sweep artifact registered")
    sweat = json.loads((COMP / "tables/n_sweep.json").read_text(encoding="utf-8"))
    s1 = [r for r in sweat["sweep"] if r["n"] == 1][0]
    s3 = [r for r in sweat["sweep"] if r["n"] == 3][0]
    check(s1["cells"] == {"commercial": 526, "office": 439, "residential": 1431} and s1["common"] == 125,
          f"n=1 sample counts {s1['cells']} common={s1['common']}")
    check(abs(s1["moran"]["commercial"]["I"] - 0.196) < 0.002 and abs(s1["moran"]["office"]["I"] - 0.540) < 0.002
          and abs(s1["moran"]["residential"]["I"] - 0.527) < 0.002 and s1["moran"]["commercial"]["p"] < 0.001,
          "n=1 Moran k=15 .196/.540/.527 all significant")
    check(s3["cells"] == {"commercial": 57, "office": 51, "residential": 389} and s3["moran"]["commercial"]["p"] > 0.05,
          "n=3 optional comparison retains commercial non-significance")
    sm = json.loads((COMP / "summary.json").read_text(encoding="utf-8"))
    check(sm["core"]["grid_gi_k15"]["commercial"]["hot"] == 61 and sm["core"]["grid_gi_k15"]["office"]["hot"] == 110
          and sm["core"]["grid_gi_k15"]["residential"]["hot"] == 308,
          "grid Gi* k=15 hot counts 61/110/308")
    check(any("7 天" in f for f in d["findings"]), "7-day signal finding present")
    check(any(i["path"] == "figs/signal_hour_rho.png" for i in ui.get("featured_images", [])),
          "7-day signal featured figure configured")
    s7 = json.loads((COMP / "tables/signal_7day_summary.json").read_text(encoding="utf-8"))
    check(s7["user_activity"]["mean_active_days"] == 4.18 and s7["user_activity"]["share_all7_pct"] == 38.6,
          "7-day user activity: mean 4.18 days, 38.6% all 7 days")
    check(abs(s7["hourly_rent"]["office"]["rho_peak"] - 0.343) < 1e-6 and
          abs(s7["hourly_rent"]["commercial"]["rho_peak"] - 0.312) < 1e-6 and
          abs(s7["hourly_rent"]["residential"]["rho_min"] + 0.127) < 1e-6,
          "7-day hourly rent peaks: office 10h .343 / commercial 15h .312 / residential min -.127")
    s7l = pd.read_csv(COMP / "tables/signal_7day_landuse_activity_rent.csv")
    check(abs(s7l[(s7l["scope"] == "新增建设用地") & (s7l["rent_type"] == "office")]["rho_total"].iloc[0] - 0.447) < 0.002,
          "1km new-built office activity-rent rho .447")

    # 用平台内置 composite_tools 复算（只读原 points.geojson）
    sys.path.insert(0, str(COMP))
    import composite_tools as ct  # noqa
    res = ct.analyze_spatial_relationship(parameters={"cell_m": 500, "min_n": 1, "k": 15})
    check(res["parameters"]["min_n"] == 1, f"tool default min_n=1 (got {res['parameters']['min_n']})")
    check(res["ok"] and res["n_locations"] == 4539 and res["n_cells"] == 1708,
          f"recompute locations={res['n_locations']} cells={res['n_cells']}")
    cc = res["counts"]
    check(cc["commercial"]["hot_points"] == 101 and cc["office"]["hot_points"] == 151 and cc["residential"]["hot_points"] == 575,
          "recompute point hot counts 101/151/575")
    check(cc["commercial"]["hot_cells"] == 61 and cc["office"]["hot_cells"] == 110 and cc["residential"]["hot_cells"] == 308,
          "recompute grid-first hot cells 61/110/308")
    check(cc["commercial"]["point_sensitivity_hot_cells"] == 47 and cc["office"]["point_sensitivity_hot_cells"] == 86
          and cc["residential"]["point_sensitivity_hot_cells"] == 271,
          "recompute point sensitivity hot cells 47/86/271")
    ov = {r["pair"]: r for r in res["overlap"]}
    check(abs(ov["commercial-office"]["jaccard"] - 0.0755) < 1e-4 and
          abs(ov["commercial-residential"]["jaccard"] - 0.0696) < 1e-4 and
          abs(ov["office-residential"]["jaccard"] - 0.1328) < 1e-4,
          "recompute grid Jaccard 0.075/0.070/0.133")
    print("ALL COMPOSITE CHECKS PASSED")


if __name__ == "__main__":
    main()
