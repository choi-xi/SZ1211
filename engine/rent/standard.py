"""Unified standard rent computation.

The verified Gi*/Moran/KDE core lives in group_v7.rent_run (checked cell-by-cell
against the reference study). This module is the single adapter that exposes
that computation through the public rent-workflow artifact contract, so both
the rent analysis entry and the full research pipeline share one implementation.
"""
from pathlib import Path
import json
import shutil

import numpy as np
import pandas as pd
from rasterio.warp import transform_geom

from . import datasets, export

KINDS = ("commercial", "office", "residential")
CN = dict(zip(KINDS, ("商铺", "办公", "住宅")))
PERIOD = {"commercial": "2023", "office": "2024", "residential": "2025"}
PALETTE = ["#4285d4", "#36bfc5", "#f2ce65", "#f28f59", "#e84c80"]
STYLES = export.STYLES
STATUS = {"hot": "hot", "cold": "cold", "not_sig": "not_significant",
          "untestable": "untestable"}


def _legend(breaks):
    labels = [f"<{breaks[0]:.2f}",
              *[f"{a:.2f}–<{b:.2f}" for a, b in zip(breaks, breaks[1:])],
              f"≥{breaks[-1]:.2f}"]
    return [{"label": label, "color": color}
            for label, color in zip(labels, PALETTE[:len(labels)])]


def _source(kind, count, version=None, metadata_version=None):
    return {"metadata": {
        "dataset": kind, "label": CN[kind] + " · 标准化租金数据", "period": PERIOD[kind],
        "crs": datasets.CONFIG["display_crs"], "unit": datasets.UNIT,
        "pending": [], "sample_definition": "经纬度六位小数同址归并，每位置等权，同址取中位数",
        "version": version, "metadata_version": metadata_version,
    }, "quality": {"valid_count": int(count)}}


REF = Path(__file__).resolve().parents[2] / "data/group_v7_reference"


def source(kind):
    """Plan-time source descriptor for the unified standard data (content-versioned)."""
    blob = (REF / "unified_points.csv").read_bytes()
    version = datasets.digest(blob)
    import io
    pts = pd.read_csv(io.BytesIO(blob), usecols=["kind"])
    count = int((pts.kind == kind).sum())
    return _source(kind, count, version, version)


def _describe(values):
    a = np.asarray(values, dtype=float)
    return {"n": len(a), "mean": float(a.mean()) if len(a) else None,
            "median": float(np.median(a)) if len(a) else None,
            "min": float(a.min()) if len(a) else None,
            "max": float(a.max()) if len(a) else None,
            "std": float(a.std(ddof=1)) if len(a) > 1 else None}


def compute(plan, run_dir, emit):
    """Run the verified unified core and adapt its artifacts to the rent contract."""
    import group_v7

    selected = [k for k in plan["datasets"] if k in KINDS]
    core = run_dir / "_standard_core"
    core.mkdir(parents=True, exist_ok=True)
    group_v7.rent_run(core, "dark")

    validation = json.loads((core / "validation.json").read_text(encoding="utf-8"))
    gi = pd.read_csv(core / "grid500_gi.csv")
    gridref = pd.read_csv(core / "unified_grid.csv")
    pts = pd.read_csv(core / "unified_points.csv")
    params = group_v7.PARAMS
    steps = list(plan["steps"])

    def stage(name, kind, fn=None):
        emit({"dataset": kind, "step": name, "state": "running"})
        value = fn() if fn else None
        emit({"dataset": kind, "step": name, "state": "success"})
        return value

    results = {}
    for kind in selected:
        tag = kind[:3]
        kind_pts = pts[pts.kind == kind].copy()
        n_locations = int(len(kind_pts))

        for name in steps:
            stage(name, kind)

        kind_gi = gi[gi.rent_type == kind].copy()
        cells = gridref[gridref[tag + "_n"].notna() & (gridref[tag + "_n"] >= 1)].copy()
        med = pd.to_numeric(kind_pts.value, errors="coerce").median()
        values = pd.to_numeric(cells[tag + "_median"], errors="coerce").dropna().to_numpy()
        breaks = (np.unique(np.quantile(values, [.2, .4, .6, .8]))
                  if len(values) else np.array([0., 1.]))
        legend = _legend(breaks)

        dest = run_dir / kind
        dest.mkdir(parents=True, exist_ok=True)

        sample_rows = []
        for row in kind_pts.itertuples(index=False):
            sample_rows.append({"sample_id": row.point_id, "rent_type": kind,
                                "longitude": float(row.lng), "latitude": float(row.lat),
                                "rent_month_m2": float(row.value),
                                "observation_date": PERIOD[kind],
                                "district": row.district, "source_count": None})
        export.csv_file(dest / "samples.csv", sample_rows,
                        [*datasets.FIELDS, "x", "y", "grid_id"])

        merged = cells.merge(kind_gi[["gid", "z_gi", "q_bh", "gi_class", "n"]],
                             on="gid", how="left")
        grid_rows = []
        for row in merged.itertuples(index=False):
            d = row._asdict()
            gi_class = row.gi_class if isinstance(row.gi_class, str) else "untestable"
            mv = d.get(tag + "_median")
            grid_rows.append({
                "grid_id": row.gid, "i": int(row.i), "j": int(row.j),
                "x": float(row.east_m), "y": float(row.north_m),
                "n": int(row.n) if pd.notna(row.n) else 0,
                "median": float(mv) if pd.notna(mv) else None,
                "status": STATUS.get(gi_class, "untestable"),
                "neighbors": params["knn_k"],
                "gi_z": float(row.z_gi) if pd.notna(row.z_gi) else None,
                "p": None, "q": float(row.q_bh) if pd.notna(row.q_bh) else None})
        export.csv_file(dest / "grid.csv", grid_rows,
                        ["grid_id", "i", "j", "x", "y", "n", "median", "status",
                         "neighbors", "gi_z", "p", "q"])

        district_groups = {}
        for row in kind_pts.itertuples(index=False):
            district_groups.setdefault(row.district, []).append(float(row.value))
        districts = [{"district": name, **_describe(vals)}
                     for name, vals in sorted(district_groups.items())]
        export.csv_file(dest / "districts.csv", districts,
                        ["district", "n", "mean", "median", "min", "max", "std"])

        counts = kind_gi.gi_class.value_counts().to_dict() if len(kind_gi) else {}
        hot, cold = int(counts.get("hot", 0)), int(counts.get("cold", 0))
        not_sig, untestable = int(counts.get("not_sig", 0)), int(counts.get("untestable", 0))
        occupied = int(cells[tag + "_n"].notna().sum())
        coverage = [{"scale_m": params["scale_m"], "cells": len(gridref),
                     "occupied": occupied, "testable": hot + cold + not_sig,
                     "eligible": occupied, "untestable": untestable}]
        export.csv_file(dest / "coverage.csv", coverage,
                        ["scale_m", "cells", "occupied", "testable", "eligible", "untestable"])

        feats_grid, feats_gi = [], []
        for cell in grid_rows:
            half = params["scale_m"] / 2
            x, y = cell["x"], cell["y"]
            proj_geom = {"type": "Polygon", "coordinates": [[
                [x - half, y - half], [x + half, y - half],
                [x + half, y + half], [x - half, y + half], [x - half, y - half]]]}
            geom = transform_geom(datasets.CONFIG["projection"], datasets.CONFIG["display_crs"],
                                  proj_geom, precision=8)
            props = {k: cell[k] for k in ("grid_id", "n", "median", "status")}
            props["label"] = (f'{cell["median"]:.2f} {datasets.UNIT} · {cell["n"]} 条'
                              if cell["median"] is not None else "无有效样本")
            idx = (int(np.searchsorted(breaks, cell["median"], side="right"))
                   if cell["median"] is not None else 0)
            props["color"] = PALETTE[min(idx, len(PALETTE) - 1)]
            feats_grid.append(export.feature(geom, props))
            gi_props = dict(props)
            gi_props["label"] = STYLES.get(cell["status"], STYLES["untestable"])[0]
            gi_props["color"] = STYLES.get(cell["status"], STYLES["untestable"])[1]
            feats_gi.append(export.feature(geom, gi_props))
        export.json_file(dest / "grid.geojson", export.collection(feats_grid))
        export.json_file(dest / "gi_star.geojson", export.collection(feats_gi))
        src_points = core / kind / "points.geojson"
        if src_points.is_file():
            shutil.copyfile(src_points, dest / "points.geojson")

        rename = {"grid": "grid_map", "gi": "gi_map", "kde": "kde_map", "points": "point_map"}
        for variant, suffix in (("dark", ""), ("light", "_light")):
            for base, target in rename.items():
                src = core / variant / f"{kind}_{base}.png"
                if src.is_file():
                    shutil.copyfile(src, dest / f"{target}{suffix}.png")

        kind_summary = validation["summary"].get(kind, {})
        source = _source(kind, n_locations)
        summary = {
            "run_id": run_dir.name, "metadata": source["metadata"],
            "input_quality": {"valid_count": n_locations},
            "parameters": dict(params, purpose="formal", model="standard"),
            "grid_reference": {"crs": "EPSG:32650", "origin_m": [0, 0]},
            "engine_signature": "unified-standard", "coverage": coverage,
            "statistics": {"n": n_locations,
                           "median": float(med) if pd.notna(med) else None},
            "status_counts": {"hot": hot, "cold": cold, "not_significant": not_sig,
                              "untestable": untestable, "no_samples": len(gridref) - occupied},
            "checks": {"reference_match": validation.get("reference_match", False)},
            "warnings": ["统一研究口径：500 米格网，KNN k=15 含自身，双侧正态 + BH 校正；"
                         "KDE 为租金百分位加权的相对密度，无量纲。"],
            "grid_breaks": breaks.tolist(), "grid_legend": legend,
            "gi_legend": [{"label": v[0], "color": v[1]} for v in STYLES.values()],
            "kde_bandwidth_m": params["kde_bandwidth_m"][kind],
            "data_stage": validation.get("data_stage"), "model": "standard",
            "moran_I": kind_summary.get("moran_I"), "moran_p": kind_summary.get("moran_p"),
        }
        export.json_file(dest / "summary.json", summary)
        results[kind] = {"summary": summary,
                         "artifacts": sorted(f"{kind}/{p.name}" for p in dest.iterdir() if p.is_file())}

    result = {"run_id": run_dir.name, "pipeline": "rent-hotspots-v1",
              "engine_signature": "unified-standard",
              "parameters": dict(params, model="standard"),
              "grid_reference": {"crs": "EPSG:32650", "origin_m": [0, 0]},
              "datasets": results, "warnings": [],
              "artifacts": ["plan.json", "summary.json", "validation.json",
                            "manifest.json", "trace.json"]}
    export.json_file(run_dir / "summary.json", result | {
        "datasets": {k: v["summary"] for k, v in results.items()}})
    export.json_file(run_dir / "validation.json", {
        "run_id": run_dir.name,
        "checks": {k: v["summary"]["checks"] for k, v in results.items()}})
    export.json_file(run_dir / "manifest.json", result)
    return result
