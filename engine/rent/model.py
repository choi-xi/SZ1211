"""Fixed-grid spatial summaries, Gaussian KDE and conditional permutation Gi*."""
from collections import defaultdict
import math

import numpy as np
from rasterio.warp import transform_bounds
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

from .datasets import CONFIG


def describe(values):
    a = np.asarray(values, dtype=float)
    return {"n": len(a), "mean": float(a.mean()) if len(a) else None,
            "median": float(np.median(a)) if len(a) else None,
            "min": float(a.min()) if len(a) else None, "max": float(a.max()) if len(a) else None,
            "std": float(a.std(ddof=1)) if len(a) > 1 else None}


def extent(region):
    left, bottom, right, top = transform_bounds(CONFIG["display_crs"], CONFIG["projection"], *CONFIG["study_bbox"])
    cut = CONFIG["split_easting_m"]
    return (cut if region == "east" else left, bottom, cut if region == "west" else right, top)


def make_grid(rows, scale, region, min_n):
    bounds = extent(region)
    origin_x, origin_y = CONFIG["origin_m"]
    ix0, iy0 = math.floor((bounds[0]-origin_x)/scale), math.floor((bounds[1]-origin_y)/scale)
    ix1, iy1 = math.ceil((bounds[2]-origin_x)/scale), math.ceil((bounds[3]-origin_y)/scale)
    cells = defaultdict(list)
    for row in rows:
        i, j = math.floor((row["x"]-origin_x)/scale), math.floor((row["y"]-origin_y)/scale)
        cells[i, j].append(row["rent_month_m2"])
        row["grid_id"] = f"utm50_{scale}_{i}_{j}"
    for j in range(iy0, iy1):
        for i in range(ix0, ix1):
            values = cells.pop((i, j), ())
            yield {"grid_id": f"utm50_{scale}_{i}_{j}", "i": i, "j": j,
                   "x": origin_x+(i+.5)*scale, "y": origin_y+(j+.5)*scale,
                   "n": len(values), "median": float(np.median(values)) if len(values) else None,
                   "status": "no_samples" if not len(values) else "insufficient" if len(values)<min_n else "untestable",
                   "neighbors": 0, "gi_z": None, "p": None, "q": None}
    if cells:
        raise ValueError("投影点超出计算窗口")


def neighborhoods(cells, params):
    xy = np.array([(c["x"], c["y"]) for c in cells])
    if not len(cells):
        return []
    tree = cKDTree(xy)
    if params["weights"] == "distance":
        return [[j for j in sorted(indices) if j != i] for i, indices in
                enumerate(tree.query_ball_point(xy, params["radius_m"]))]
    k = min(params["neighbors"], len(cells)-1)
    if not k:
        return [[]]
    distances, _ = tree.query(xy, k=k+1)
    # Include ties at the cutoff before sorting, making the choice reproducible.
    candidates = tree.query_ball_point(xy, np.nextafter(distances[:, -1], np.inf))
    return [sorted((j for j in choices if j != i),
                   key=lambda j: (float(np.sum((xy[j]-xy[i])**2)), j))[:k]
            for i, choices in enumerate(candidates)]


def eligible(grid, params):
    cells = [c for c in grid if c["n"] >= params["min_n"]]
    hood = neighborhoods(cells, params)
    variable = len(cells) >= 3 and np.ptp([c["median"] for c in cells]) > 0
    return cells, hood, [i for i, ns in enumerate(hood) if variable and 0 < len(ns) < len(cells)-1]


def assessment(grid, params):
    cells, _, tests = eligible(grid, params)
    # Smallest two-sided Monte Carlo p is 1/(B+1), before BH.
    return {"scale_m": params["scale_m"], "cells": len(grid), "occupied": sum(c["n"] > 0 for c in grid),
            "eligible": len(cells), "testable": len(tests), "untestable": len(cells)-len(tests),
            "samples": sum(c["n"] for c in grid),
            "samples_in_eligible_cells": sum(c["n"] for c in cells),
            "minimum_p": 1/(params["permutations"]+1)}


def bh(p_values):
    p = np.asarray(p_values, dtype=float)
    order = np.argsort(p, kind="stable")
    ranked = np.minimum.accumulate((p[order]*len(p)/np.arange(1, len(p)+1))[::-1])[::-1]
    q = np.empty_like(p)
    q[order] = np.minimum(ranked, 1)
    return q


def gi_star(grid, params):
    cells, hood, tests = eligible(grid, params)
    for c, ns in zip(cells, hood):
        c["neighbors"] = len(ns)
    if not tests:
        return
    values = np.array([c["median"] for c in cells])
    n, mean, sd = len(cells), float(values.mean()), float(values.std())
    starts = np.array([len(hood[i]) for i in tests])
    observed = np.array([values[hood[i]].sum() for i in tests])
    fixed = values[tests]
    expected = starts*(values.sum()-fixed)/(n-1)
    deviation = np.abs(observed-expected)
    exceed = np.zeros(len(tests), dtype=int)
    rng = np.random.default_rng(params["seed"])
    # For each focal cell, remove it from each random permutation. Its own
    # contribution stays fixed, and the first k other values are exchangeable.
    for offset in range(0, params["permutations"], 128):
        size = min(128, params["permutations"]-offset)
        orders = rng.permuted(np.tile(np.arange(n), (size, 1)), axis=1)
        sums = np.cumsum(values[orders], axis=1)
        inverse = np.argsort(orders, axis=1)
        simulated = sums[:, starts-1] + np.where(inverse[:, tests]<starts, values[orders[:, starts]]-fixed, 0)
        exceed += (np.abs(simulated-expected) >= deviation-1e-10).sum(axis=0)
    p = (exceed+1)/(params["permutations"]+1)
    for i, local, prob, corrected in zip(tests, observed, p, bh(p)):
        w = len(hood[i])+1
        z = (local+values[i]-mean*w)/(sd*math.sqrt((n*w-w*w)/(n-1)))
        cells[i].update(gi_z=float(z), p=float(prob), q=float(corrected),
                        status=("hot" if z > 0 else "cold") if corrected<=params["alpha"] and z else "not_significant")


def kde(rows, region, bandwidth):
    pixel = CONFIG["kde_pixel_m"]
    left, bottom, right, top = extent(region)
    x = np.arange(math.floor(left/pixel)*pixel, math.ceil(right/pixel)*pixel+pixel, pixel)
    y = np.arange(math.floor(bottom/pixel)*pixel, math.ceil(top/pixel)*pixel+pixel, pixel)
    bins, _, _ = np.histogram2d([r["y"] for r in rows], [r["x"] for r in rows], bins=(y,x))
    density = gaussian_filter(bins, bandwidth/pixel, mode="constant", truncate=4)*(1_000_000/pixel**2)
    return density, (float(x[0]),float(y[0]),float(x[-1]),float(y[-1]))
