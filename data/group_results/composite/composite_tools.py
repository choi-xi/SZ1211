# -*- coding: utf-8 -*-
"""成员1 综合分析工具（可独立运行；平台“综合分析”模块用）。

位置：sz1211/data/group_results/composite/composite_tools.py（本文件由交付包 src/ 复制而来）
职责：从 3/4/5 号交付的 points.geojson 出发，按统一口径（同址中位价 + 500 m EPSG:32650 格网
→ 格级 Getis-Ord Gi* k=15 + BH q<0.05）重算三类租金综合比较；点级 Gi* 仅作位置层敏感性。
不读取任何模拟数据。

对外函数：
build_unified_grid(cell_m=500, min_n=1) -> pandas.DataFrame
point_gistar(points, k=15, seed=1211) -> pandas.DataFrame
grid_gistar(grid, k=15) -> pandas.DataFrame
hotspot_overlap_summary(grid, grid_gi, min_n=1) -> pandas.DataFrame
  analyze_spatial_relationship(rent_artifacts=None, historical_change_path=None,
                               region_id="all", output_dir=None, parameters=None) -> dict
  run_tool(name, arguments) -> dict   # 给 6 号 Function Calling 适配用
命令行：
  python composite_tools.py --demo           # 打印关键结果 JSON（不写文件）
  python composite_tools.py --out DIR        # 同时写 unified_grid.csv / point_hotspots.csv / overlap.csv / summary.json
依赖：numpy、pandas、scipy、pyproj（见 config/requirements.txt）。
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer
from scipy.spatial import cKDTree
from scipy.stats import norm, spearmanr

KINDS = ("commercial", "office", "residential")
KIND_CN = {"commercial": "商铺", "office": "办公", "residential": "住宅"}
KIND_YEAR = {"commercial": 2023, "office": 2024, "residential": 2025}
SEED = 1211
PERM = 9999


def find_repo() -> Path:
    """从本文件位置向上查找仓库根（含 data/group_results/commercial 的目录）。"""
    here = Path(__file__).resolve()
    for p in [here.parent, *here.parents]:
        if (p / "data" / "group_results" / "commercial" / "layers" / "points.geojson").is_file():
            return p
        if (p / "sz1211" / "data" / "group_results" / "commercial" / "layers" / "points.geojson").is_file():
            return p / "sz1211"
    raise FileNotFoundError("找不到 sz1211 仓库或 data/group_results/commercial 目录")


def _load_points(repo: Path) -> pd.DataFrame:
    """读取三类交付 points.geojson，并按同址（经纬度 6 位小数）归并为位置中位价。"""
    frames = []
    for k in KINDS:
        p = repo / "data" / "group_results" / k / "layers" / "points.geojson"
        d = json.loads(p.read_text(encoding="utf-8"))
        rec = []
        for f in d["features"]:
            x, y = f["geometry"]["coordinates"][:2]
            pr = f.get("properties") or {}
            rec.append({"lng": float(x), "lat": float(y), "value": float(pr["value"])})
        df = pd.DataFrame(rec)
        df["lng"] = df["lng"].round(6); df["lat"] = df["lat"].round(6)
        g = df.groupby(["lng", "lat"], as_index=False).agg(value=("value", "median"),
                                                             n_records=("value", "size"))
        g["kind"] = k
        frames.append(g)
    pts = pd.concat(frames, ignore_index=True)
    tr = Transformer.from_crs("EPSG:4326", "EPSG:32650", always_xy=True)
    pts["E"], pts["N"] = tr.transform(pts["lng"].to_numpy(), pts["lat"].to_numpy())
    pts["i"] = np.floor(pts["E"] / 500.0).astype(int)
    pts["j"] = np.floor(pts["N"] / 500.0).astype(int)
    pts["gid"] = "G500_" + pts["i"].astype(str) + "_" + pts["j"].astype(str)
    return pts


def build_unified_grid(cell_m: float = 500.0, min_n: int = 1, repo: Path | None = None) -> pd.DataFrame:
    """同址归并点位 → 统一米制格网（宽表，每格一行）。

    列：i,j,gid,lng,lat, 每类 n/median/mean/q25/q75/min/max/eligible，common_n1, common_n3, common_min_n。
    主口径 min_n=1（全部有样本格）；min_n=3 仅作用户可选对照。
    """
    repo = repo or find_repo()
    pts = _load_points(repo)
    tr_inv = Transformer.from_crs("EPSG:32650", "EPSG:4326", always_xy=True)
    out = None
    for k in KINDS:
        p = pts[pts["kind"] == k].copy()
        p["i"] = np.floor(p["E"] / cell_m).astype(int)
        p["j"] = np.floor(p["N"] / cell_m).astype(int)
        gb = p.groupby(["i", "j"])["value"]
        z = pd.DataFrame({"n": gb.size(), "median": gb.median(), "mean": gb.mean(),
                          "q25": gb.quantile(.25), "q75": gb.quantile(.75),
                          "min": gb.min(), "max": gb.max()}).reset_index()
        z = z.rename(columns={c: f"{k[:3]}_{c}" for c in ["n", "median", "mean", "q25", "q75", "min", "max"]})
        out = z if out is None else out.merge(z, on=["i", "j"], how="outer")
    out["gid"] = "G500_" + out["i"].astype(str) + "_" + out["j"].astype(str)
    x = (out["i"].to_numpy(float) + 0.5) * cell_m
    y = (out["j"].to_numpy(float) + 0.5) * cell_m
    out["east_m"], out["north_m"] = x, y
    out["lng"], out["lat"] = tr_inv.transform(x, y)
    for k in KINDS:
        out[f"{k[:3]}_eligible"] = out[f"{k[:3]}_n"] >= min_n
    out["common_n1"] = out[[f"{k[:3]}_n" for k in KINDS]].notna().all(axis=1)
    out["common_n3"] = out[[f"{k[:3]}_n" for k in KINDS]].ge(3).all(axis=1)
    out["common_min_n"] = out[[f"{k[:3]}_eligible" for k in KINDS]].all(axis=1)
    return out.sort_values(["j", "i"]).reset_index(drop=True)


def _knn(coords, k, self_include=True):
    coords = np.asarray(coords, float); n = len(coords)
    kk = min(k if self_include else k + 1, n)
    _, idx = cKDTree(coords).query(coords, k=kk)
    W = np.zeros((n, n), float)
    for a in range(n):
        nb = np.atleast_1d(idx[a])
        if self_include:
            W[a, nb[:k]] = 1.0
        else:
            W[a, [b for b in nb if b != a][:k]] = 1.0
    s = W.sum(1, keepdims=True); s[s == 0] = 1.0
    return W / s


def _bh(p):
    p = np.asarray(p, float); out = np.full(len(p), np.nan); ok = np.isfinite(p); pv = p[ok]; m = len(pv)
    if m == 0:
        return out
    o = np.argsort(pv); q = np.minimum.accumulate((pv[o] * m / np.arange(1, m + 1))[::-1])[::-1]
    tmp = np.empty(m); tmp[o] = np.clip(q, 0, 1); out[ok] = tmp
    return out


def point_gistar(points: pd.DataFrame | None = None, k: int = 15, repo: Path | None = None) -> pd.DataFrame:
    """点级 Getis-Ord Gi*（含自身、二元权重、行标准化）→ z,p,q_BH,gi_class（hot/cold/not_sig）。"""
    if points is None:
        points = _load_points(repo or find_repo())
    out = []
    for kind in KINDS:
        g = points[points["kind"] == kind].reset_index(drop=True).copy()
        W = _knn(np.c_[g["E"], g["N"]], k, self_include=True)
        x = g["value"].to_numpy(float); n = len(x); xb = x.mean()
        s = math.sqrt(max(float(np.sum(x * x) / n - xb * xb), 0.0))
        s1 = W.sum(1); s2 = (W * W).sum(1)
        den = s * np.sqrt(np.clip((n * s2 - s1 * s1) / (n - 1), 0, None))
        with np.errstate(invalid="ignore", divide="ignore"):
            z = (W @ x - xb * s1) / den
        p = 2 * norm.sf(np.abs(z)); q = _bh(p)
        g["z_gi"] = z; g["p_gi"] = p; g["q_bh"] = q
        g["gi_class"] = np.where((q < .05) & (z > 0), "hot", np.where((q < .05) & (z < 0), "cold", "not_sig"))
        out.append(g)
    return pd.concat(out, ignore_index=True)


def grid_gistar(grid: pd.DataFrame, k: int = 15) -> pd.DataFrame:
    """主口径：先 500m 格网（格中位租金）→ 格级 Getis-Ord Gi*（含自身、二元、行标准化）。"""
    out = []
    for kind in KINDS:
        pre = kind[:3]
        e = grid[grid[f"{pre}_n"] >= 1].reset_index(drop=True).copy()
        if "east_m" in e.columns and "north_m" in e.columns:
            E, N = e["east_m"].to_numpy(float), e["north_m"].to_numpy(float)
        else:
            tr = Transformer.from_crs("EPSG:4326", "EPSG:32650", always_xy=True)
            E, N = tr.transform(e["lng"].to_numpy(), e["lat"].to_numpy())
        W = _knn(np.c_[E, N], k, self_include=True)
        x = e[f"{pre}_median"].to_numpy(float); n = len(x); xb = x.mean()
        s = math.sqrt(max(float(np.sum(x * x) / n - xb * xb), 0.0))
        s1 = W.sum(1); s2 = (W * W).sum(1)
        den = s * np.sqrt(np.clip((n * s2 - s1 * s1) / (n - 1), 0, None))
        with np.errstate(invalid="ignore", divide="ignore"):
            z = (W @ x - xb * s1) / den
        p = 2 * norm.sf(np.abs(z)); q = _bh(p)
        e["rent_type"] = kind; e["n"] = e[f"{pre}_n"].astype(int)
        e["median"] = e[f"{pre}_median"].astype(float)
        e["z_gi"] = z; e["p_gi"] = p; e["q_bh"] = q
        e["gi_class"] = np.where((q < .05) & (z > 0), "hot", np.where((q < .05) & (z < 0), "cold", "not_sig"))
        cols = ["gid", "i", "j"] + (["district"] if "district" in e.columns else []) + \
               ["rent_type", "n", "median", "z_gi", "p_gi", "q_bh", "gi_class"]
        out.append(e[cols])
    return pd.concat(out, ignore_index=True)


def hotspot_overlap_summary(grid: pd.DataFrame, grid_gi: pd.DataFrame, min_n: int = 1) -> pd.DataFrame:
    """主口径热点格重叠：500m 格级 Gi* 的热点格；置换总体=1,708 个有租金样本格。"""
    rows = []
    hot = {}
    for k in KINDS:
        s = grid_gi[grid_gi["rent_type"] == k]
        hot[k] = set(s.loc[s["gi_class"] == "hot", "gid"])
    N = len(grid); universe = list(grid["gid"])
    rng = np.random.default_rng(SEED)
    for a, b in [("commercial", "office"), ("commercial", "residential"), ("office", "residential")]:
        A, B = hot[a], hot[b]
        inter = len(A & B); union = len(A | B); obs = inter / union if union else float("nan")
        exp_i = len(A) * len(B) / N; exp_j = exp_i / (len(A) + len(B) - exp_i) if (len(A) + len(B) - exp_i) else float("nan")
        ge = 0
        for _ in range(PERM):
            ia = rng.choice(N, len(A), replace=False); ib = rng.choice(N, len(B), replace=False)
            ii = len(set(ia.tolist()) & set(ib.tolist()))
            jj = ii / (len(A) + len(B) - ii) if (len(A) + len(B) - ii) else 0.0
            ge += int(jj >= obs)
        rows.append({"pair": f"{a}-{b}", "n_A": len(A), "n_B": len(B), "intersection": inter, "union": union,
                     "jaccard": round(obs, 4), "expected_jaccard": round(exp_j, 4),
                     "lift": round(inter / exp_i, 2) if exp_i > 0 else float("nan"),
                     "p_perm": (ge + 1) / (PERM + 1), "overlap_coef": round(inter / min(len(A), len(B)), 3)})
    return pd.DataFrame(rows)


def analyze_spatial_relationship(rent_artifacts=None, historical_change_path=None, region_id="all",
                                 output_dir=None, parameters=None):
    """综合分析主入口（推荐给 6 号注册的函数）。

    rent_artifacts: 可传 {"commercial": path, "office": path, "residential": path} 或 None（用仓库默认图层）。
    historical_change_path: 保留参数以兼容联调协议；本函数只做租金综合比较，不把它作为格网租金变量。
    region_id: 当前仅支持 "all"（深圳全域有样本格）。
    output_dir: 若给出，写 unified_grid.csv / point_hotspots.csv / hotspot_overlap.csv / summary.json。
    parameters: {"cell_m":500, "min_n":1, "k":15}（min_n 默认 1；n=3 仅可选对照）
    """
    p = {"cell_m": 500.0, "min_n": 1, "k": 15}
    if parameters:
        p.update(parameters)
    if region_id != "all":
        return {"ok": False, "error": "region_id 仅支持 'all'（当前统一格网为深圳全域有样本格）"}
    repo = find_repo()
    if rent_artifacts is None:
        pts = _load_points(repo)
    else:
        frames = []
        for k in KINDS:
            path = rent_artifacts.get(k) if isinstance(rent_artifacts, dict) else None
            if not path:
                return {"ok": False, "error": f"rent_artifacts 缺少 {k}"}
            # 兼容 points.geojson 或标准点位 csv
            path = Path(path)
            if path.suffix.lower() == ".geojson":
                d = json.loads(path.read_text(encoding="utf-8")); rec = []
                for f in d["features"]:
                    x, y = f["geometry"]["coordinates"][:2]
                    rec.append({"lng": float(x), "lat": float(y), "value": float(f["properties"]["value"])})
                df = pd.DataFrame(rec)
            else:
                df = pd.read_csv(path); df = df[["lng", "lat", "value"]].copy()
            df["lng"] = df["lng"].round(6); df["lat"] = df["lat"].round(6)
            g = df.groupby(["lng", "lat"], as_index=False).agg(value=("value", "median"), n_records=("value", "size"))
            g["kind"] = k; frames.append(g)
        pts = pd.concat(frames, ignore_index=True)
        tr = Transformer.from_crs("EPSG:4326", "EPSG:32650", always_xy=True)
        pts["E"], pts["N"] = tr.transform(pts["lng"].to_numpy(), pts["lat"].to_numpy())
        pts["i"] = np.floor(pts["E"] / float(p["cell_m"])).astype(int)
        pts["j"] = np.floor(pts["N"] / float(p["cell_m"])).astype(int)
        pts["gid"] = "G" + str(int(p["cell_m"])) + "_" + pts["i"].astype(str) + "_" + pts["j"].astype(str)
    grid = build_unified_grid(float(p["cell_m"]), int(p["min_n"]), repo=repo)
    pg = point_gistar(pts, int(p["k"]))
    gg = grid_gistar(grid, int(p["k"]))
    ov = hotspot_overlap_summary(grid, gg, int(p["min_n"]))
    # 位置层敏感性：点级热点点汇总到格
    ph, pc = {}, {}
    for k in KINDS:
        pre = k[:3]
        s = pg[(pg["kind"] == k)]
        ph[k] = int(s.loc[s["gi_class"] == "hot", "gid"].nunique())
        pc[k] = int(s.loc[s["gi_class"] == "cold", "gid"].nunique())
    counts = {}
    for k in KINDS:
        pre = k[:3]
        counts[k] = {"locations": int((pts["kind"] == k).sum()),
                     "cells_any": int(grid[f"{pre}_n"].notna().sum()),
                     "cells_eligible": int(grid[f"{pre}_eligible"].sum()),
                     "hot_points": int(((pg["kind"] == k) & (pg["gi_class"] == "hot")).sum()),
                     "cold_points": int(((pg["kind"] == k) & (pg["gi_class"] == "cold")).sum()),
                     "hot_cells": int(((gg["rent_type"] == k) & (gg["gi_class"] == "hot")).sum()),
                     "cold_cells": int(((gg["rent_type"] == k) & (gg["gi_class"] == "cold")).sum()),
                     "point_sensitivity_hot_cells": ph[k],
                     "point_sensitivity_cold_cells": pc[k]}
    out = {"ok": True, "tool": "analyze_spatial_relationship", "parameters": p,
           "n_locations": int(len(pts)), "n_cells": int(len(grid)),
           "counts": counts, "overlap": ov.to_dict(orient="records"),
           "notes": ["主口径：先 500m 格网（格中位租金）→ 格级 Gi* KNN k=15（含自身，行标准化），双侧 p，BH q<0.05；格级 q<0.05 且 z>0 为热点格。",
                     "点级 Gi* k=15 与“格内≥1显著热点点”汇总格仅作位置层敏感性（见 point_sensitivity_* 字段），不与格级热点混算。",
                     "historical_change_path 仅为联调协议兼容参数；本工具不将 1km 土地栅格当作 500m 租金变量。",
                     "单期不同年份租金只能做近似截面比较，不能推断时间迁移或因果。"]}
    if output_dir:
        od = Path(output_dir); od.mkdir(parents=True, exist_ok=True)
        grid.to_csv(od / "unified_grid.csv", index=False, encoding="utf-8-sig")
        gg.to_csv(od / "grid_hotspots.csv", index=False, encoding="utf-8-sig")
        pg.to_csv(od / "point_hotspots.csv", index=False, encoding="utf-8-sig")
        ov.to_csv(od / "hotspot_overlap.csv", index=False, encoding="utf-8-sig")
        (od / "summary.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        out["output_dir"] = str(od)
    return out


TOOLS = {"analyze_spatial_relationship": analyze_spatial_relationship,
         "build_unified_grid": lambda **kw: {"ok": True, "rows": int(len(build_unified_grid(**kw)))},
         "point_gistar": lambda **kw: {"ok": True, "rows": int(len(point_gistar(**kw)))},
         "grid_gistar": lambda **kw: {"ok": True, "rows": int(len(grid_gistar(**kw)))},
         "hotspot_overlap_summary": lambda **kw: {"ok": True, "rows": int(len(hotspot_overlap_summary(**kw)))}}


def run_tool(name, arguments):
    """6 号统一 tool 入口：不 eval；返回 status/tool/data 或 error。"""
    if name not in TOOLS or not isinstance(arguments, dict):
        return {"status": "error", "tool": name, "message": "未注册工具或参数非对象"}
    try:
        res = TOOLS[name](**arguments)
        if isinstance(res, pd.DataFrame):
            return {"status": "success", "tool": name, "data": {"rows": int(len(res))}}
        return {"status": "success", "tool": name, "data": res}
    except (ValueError, TypeError, KeyError, FileNotFoundError) as exc:
        return {"status": "error", "tool": name, "message": str(exc)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=None, help="输出目录（可选）")
    ap.add_argument("--demo", action="store_true", help="只打印 JSON 摘要，不写文件")
    a = ap.parse_args()
    res = analyze_spatial_relationship(output_dir=a.out)
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
