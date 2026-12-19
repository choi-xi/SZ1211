"""Publication gate for unified rent results. Copies, never overwrites:
member handoffs and data/rent_results / data/group_results stay untouched."""
from csv import DictReader
from datetime import datetime, timezone
import json
import shutil
import uuid
from pathlib import Path

import numpy as np

from . import datasets, export, workflow

ROOT = datasets.ROOT
RUNS = ROOT / "runs"
PUB_ROOT = ROOT / "data/published_rent"
REQUIRED = ("summary.json", "points.geojson", "grid.geojson", "gi_star.geojson", "kde.tif")
BATCH = list(datasets.CONFIG["datasets"])
CANDIDATE_NOTE = ("500 米为统一候选分析尺度；未经最终参数确认前，本发布标记为探索性成果，"
                  "不作为正式研究结论。")


def now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _job_dir(run_id):
    if not isinstance(run_id, str) or not run_id or "/" in run_id or "\\" in run_id:
        raise ValueError("无效运行编号")
    return RUNS / run_id


def load_job(run_id):
    directory = _job_dir(run_id)
    file = directory / "job.json"
    if not file.is_file():
        raise ValueError("运行不存在或未写入完成记录")
    return json.loads(file.read_text(encoding="utf-8"))


def preview(job):
    """Quality gate results for a candidate run. No side effects."""
    if not isinstance(job, dict):
        raise ValueError("无效运行")
    checks = {
        "run_success": job.get("state") == "success",
        "pipeline_match": job.get("plan", {}).get("pipeline") == workflow.PIPELINE,
        "batch_complete": job.get("plan", {}).get("datasets") == BATCH
                          and job.get("result", {}).get("datasets")
                          and set(job["result"]["datasets"]) == set(BATCH),
    }
    checks["artifacts_present"] = checks["batch_complete"] and all(
        all((_job_dir(job["run_id"]) / ds / name).is_file() for name in REQUIRED)
        for ds in BATCH)
    result = job.get("result") or {}
    summaries = {ds: result["datasets"][ds]["summary"] for ds in BATCH} if checks["batch_complete"] else {}
    checks["parameters_identical"] = bool(summaries) and all(
        summaries[ds]["parameters"] == summaries[BATCH[0]]["parameters"]
        and summaries[ds]["grid_reference"] == summaries[BATCH[0]]["grid_reference"]
        and summaries[BATCH[0]]["grid_reference"]["crs"] == datasets.CONFIG["projection"]
        and summaries[BATCH[0]]["grid_reference"]["origin_m"] == datasets.CONFIG["origin_m"]
        for ds in BATCH)
    checks["version_traceable"] = bool(summaries) and all(
        summaries[ds]["engine_signature"] == workflow.ENGINE_VERSION
        and all(summaries[ds]["metadata"][k] == datasets.inspect(ds)["metadata"].get(k)
                for k in datasets.VERSIONS)
        for ds in BATCH)
    checks["quality_passed"] = bool(summaries) and all(
        all(summaries[ds]["checks"].values())
        and not summaries[ds]["input_quality"]["issues"]
        for ds in BATCH)
    purpose = summaries[BATCH[0]]["parameters"]["purpose"] if summaries else None
    checks["purpose_recorded"] = purpose in ("exploratory", "formal")
    return {"run_id": job.get("run_id"), "checks": checks,
            "parameters": summaries[BATCH[0]]["parameters"] if summaries else None,
            "purpose": purpose,
            "scale_status": "exploratory_candidate" if purpose == "exploratory" else "formal",
            "candidate_note": CANDIDATE_NOTE,
            "publishable": all(checks.values())}


def _unified_breaks(run_dir):
    """Absolute unified grade thresholds across all three datasets (grid medians)."""
    values = []
    for ds in BATCH:
        with (run_dir / ds / "grid.csv").open(encoding="utf-8-sig", newline="") as file:
            values += [float(row["median"]) for row in DictReader(file)
                       if row["median"] and float(row["n"] or 0) > 0]
    if not values:
        raise ValueError("没有可用格网中位数")
    return sorted(float(x) for x in np.quantile(values, [.2, .4, .6, .8]))


def _legend(breaks):
    colors = ["#4285d4", "#36bfc5", "#f2ce65", "#f28f59", "#e84c80"]
    labels = [f"<{breaks[0]:g}", *(f"{a:g}–<{b:g}" for a, b in zip(breaks, breaks[1:])),
              f"≥{breaks[-1]:g}"]
    return {"breaks": breaks, "title": "格网中位租金（元/㎡·月）· 统一绝对分级",
            "legend": [{"label": label, "color": color} for label, color in zip(labels, colors)]}


def _rent_color(value, breaks, colors=("4285d4",)):
    from bisect import bisect_right
    return "#" + colors[min(bisect_right(breaks, value), len(colors) - 1)]


def _enrich_grid(source, target, breaks):
    """Recolor grid cells with the unified absolute grades so the map matches
    the unified legend instead of each dataset's own relative quantiles."""
    doc = json.loads(source.read_text(encoding="utf-8-sig"))
    colors = ("4285d4", "36bfc5", "f2ce65", "f28f59", "e84c80")
    for feature in doc["features"]:
        props = feature["properties"]
        props["color"] = _rent_color(props["median"], breaks, colors)
        props["grade"] = "绝对租金统一分级"
    target.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")


def _enrich_points(source, target, ds, breaks):
    """Add kind/name/label/year/color so the existing point, popup and 3D
    column machinery keeps working; the run artifact itself is not modified."""
    doc = json.loads(source.read_text(encoding="utf-8-sig"))
    entry = datasets.CONFIG["datasets"][ds]
    colors = ("4285d4", "36bfc5", "f2ce65", "f28f59", "e84c80")
    for i, feature in enumerate(doc["features"]):
        props = feature["properties"]
        props["kind"] = ds
        props["name"] = props.get("sample_id") or f"{ds}-{i+1}"
        props["district"] = props.get("district") or "未分区"
        props["year"] = entry["year"]
        props["label"] = f'{props["sample_id"]} · {props["value"]:.2f} 元/㎡·月'
        props["color"] = _rent_color(props["value"], breaks, colors)
    target.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")


def _enrich_gi(source, target):
    """Expose status as hotspot_class so the existing opacity styles apply."""
    doc = json.loads(source.read_text(encoding="utf-8-sig"))
    for feature in doc["features"]:
        feature["properties"]["hotspot_class"] = feature["properties"]["status"]
    target.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")


def _kde_overlay(tif_path, out_png, out_json):
    """Render the georeferenced kde.tif into a lon/lat RGBA overlay. The plain
    figure PNGs stay in the artifact list as images, never as map layers."""
    import rasterio
    from rasterio.warp import transform_bounds
    from matplotlib import colormaps
    from matplotlib.image import imsave
    with rasterio.open(tif_path) as src:
        density = src.read(1)
        bounds = transform_bounds(src.crs, "EPSG:4326", *src.bounds, densify_pts=21)
    positive = density[density > 0]
    if not positive.size:
        raise ValueError("KDE 栅格没有正密度")
    vmax = float(np.quantile(positive, .99))
    norm = np.clip(density / vmax, 0, 1)
    rgba = (np.array(colormaps["YlGnBu_r"](norm)) * 255).astype("uint8")
    rgba[..., 3] = np.where(density > 0, np.clip(90 + 165 * norm, 0, 255), 0).astype("uint8")
    imsave(out_png, rgba)
    out_json.write_text(json.dumps({
        "bounds_wgs84": [float(v) for v in bounds], "crs": "EPSG:4326",
        "source": "kde.tif", "colormap": "YlGnBu_r", "vmax_samples_per_km2": vmax,
        "note": "由已发布 kde.tif 按地理配准渲染；零密度透明。"}, ensure_ascii=False), encoding="utf-8")


def publish(job, confirmed):
    if confirmed is not True:
        raise ValueError("发布需要人工确认")
    gate = preview(job)
    failed = [k for k, ok in gate["checks"].items() if not ok]
    if failed:
        raise ValueError("发布核查未通过：" + "、".join(failed))
    run_dir = _job_dir(job["run_id"])
    publication_id = uuid.uuid4().hex
    out = PUB_ROOT / publication_id
    try:
        out.mkdir(parents=True)
        summaries = {ds: job["result"]["datasets"][ds]["summary"] for ds in BATCH}
        unified = _legend(_unified_breaks(run_dir))
        published = {}
        for ds in BATCH:
            directory = out / ds
            directory.mkdir()
            names = []
            for name in sorted(job["result"]["datasets"][ds]["artifacts"]):
                file = run_dir / ds / Path(name).name
                if not file.is_file():
                    raise ValueError(f"成果文件缺失：{ds}/{name}")
                shutil.copy2(file, directory / file.name)
                names.append(f"{ds}/{file.name}")
            _enrich_points(run_dir / ds / "points.geojson", directory / "points.geojson", ds,
                           unified["breaks"])
            _enrich_grid(run_dir / ds / "grid.geojson", directory / "grid.geojson", unified["breaks"])
            _enrich_gi(run_dir / ds / "gi_star.geojson", directory / "gi_star.geojson")
            _kde_overlay(run_dir / ds / "kde.tif", directory / "kde_overlay.png",
                         directory / "kde_overlay.json")
            published[ds] = {"artifacts": names, "summary": summaries[ds],
                             "data_version": summaries[ds]["metadata"]["version"],
                             "metadata_version": summaries[ds]["metadata"]["metadata_version"]}
        params = summaries[BATCH[0]]["parameters"]
        record = {
            "publication_id": publication_id, "run_id": job["run_id"],
            "pipeline": workflow.PIPELINE, "engine_signature": workflow.ENGINE_VERSION,
            "grid_reference": summaries[BATCH[0]]["grid_reference"],
            "parameters": params, "purpose": params["purpose"],
            "scale_status": gate["scale_status"], "usage": (
                "商铺、办公、住宅同一分析口径（统一投影/格网原点/尺度/模型参数）下的统一成果，"
                "用于跨租金类型的空间格局比较。" + (CANDIDATE_NOTE if params["purpose"] == "exploratory" else "")),
            "published_at": now(),
            "datasets": {ds: {"data_version": published[ds]["data_version"],
                              "metadata_version": published[ds]["metadata_version"],
                              "artifacts": published[ds]["artifacts"],
                              "coordinate_status": summaries[ds]["metadata"]["coordinate_status"],
                              "pending": summaries[ds]["metadata"]["pending"]} for ds in BATCH},
            "unified_grid_legend": unified,
            "gi_legend": [{"label": label, "color": color} for label, color in export.STYLES.values()],
            "warnings": job["result"].get("warnings", []),
            "checks": gate["checks"], "candidate_note": CANDIDATE_NOTE,
        }
        (out / "publication.json").write_text(json.dumps(record, ensure_ascii=False, indent=2),
                                              encoding="utf-8")
        _index()
    except Exception:
        shutil.rmtree(out, ignore_errors=True)
        raise
    return record


def _index():
    """Append-only listing of publications; reruns and migrations never overwrite."""
    PUB_ROOT.mkdir(parents=True, exist_ok=True)
    entries = []
    for directory in sorted(PUB_ROOT.iterdir()):
        file = directory / "publication.json"
        if not file.is_file():
            continue
        record = json.loads(file.read_text(encoding="utf-8-sig"))
        entries.append({k: record[k] for k in ("publication_id", "run_id", "published_at",
                                               "purpose", "scale_status", "engine_signature")})
    (PUB_ROOT / "index.json").write_text(json.dumps(entries, ensure_ascii=False, indent=2),
                                         encoding="utf-8")
    return entries


def _validity(record):
    out = PUB_ROOT / record["publication_id"]
    if not all((out / ds / name).is_file() for ds in BATCH for name in REQUIRED):
        return "broken", "已发布成果文件缺失"
    for ds in BATCH:
        current = datasets.inspect(ds)["metadata"]
        stored = {"version": "data_version", "metadata_version": "metadata_version"}
        if any(record["datasets"][ds][stored[k]] != current.get(k) for k in datasets.VERSIONS):
            return "stale", f'{datasets.CONFIG["datasets"][ds]["label"]}输入数据版本已变化，请用当前数据重新运行并发布'
    return "valid", ""


def catalog():
    """List publications with validity states; only valid ones feed the UI."""
    entries = []
    if not PUB_ROOT.is_dir():
        return entries
    for directory in sorted(PUB_ROOT.iterdir(), key=lambda d: d.name):
        file = directory / "publication.json"
        if not file.is_file():
            continue
        try:
            record = json.loads(file.read_text(encoding="utf-8-sig"))
            state, message = _validity(record)
            entries.append({
                "publication_id": record["publication_id"], "run_id": record["run_id"],
                "published_at": record["published_at"], "purpose": record["purpose"],
                "scale_status": record["scale_status"], "parameters": record["parameters"],
                "usage": record["usage"], "candidate_note": record["candidate_note"],
                "engine_signature": record["engine_signature"], "state": state, "message": message,
                "grid_reference": record["grid_reference"],
                "warnings": record.get("warnings", []),
                "unified_grid_legend": record["unified_grid_legend"],
                "datasets": {ds: {"coordinate_status": value["coordinate_status"],
                                  "pending": value["pending"],
                                  "data_version": value["data_version"][:12],
                                  "metadata_version": value["metadata_version"][:12],
                                  "points_url": f"/published-rent/{record['publication_id']}/{ds}/points.geojson",
                                  "grid_url": f"/published-rent/{record['publication_id']}/{ds}/grid.geojson",
                                  "gi_star_url": f"/published-rent/{record['publication_id']}/{ds}/gi_star.geojson",
                                  "kde_overlay_url": f"/published-rent/{record['publication_id']}/{ds}/kde_overlay.png",
                                  "kde_overlay_meta_url": f"/published-rent/{record['publication_id']}/{ds}/kde_overlay.json",
                                  "summary": _summary_view(record, ds)} for ds, value in record["datasets"].items()},
            })
        except (ValueError, KeyError, OSError):
            entries.append({"publication_id": directory.name, "state": "broken",
                            "message": "发布清单损坏或缺少字段"})
    return entries


def _summary_view(record, ds):
    """Compact per-dataset view for the rent map panel."""
    summary = _published_summary(record, ds)
    if summary is None:
        return None
    return {"label": summary["metadata"]["label"], "period": summary["metadata"]["period"],
            "year": summary["metadata"]["year"],
            "observation_date": summary["metadata"]["observation_date"],
            "sample_definition": summary["metadata"]["sample_definition"],
            "metadata": {k: summary["metadata"][k] for k in
                         ("label", "period", "year", "observation_date", "sample_definition")},
            "unit": "元/㎡·月", "n": summary["statistics"]["n"],
            "median": summary["statistics"]["median"], "mean": summary["statistics"]["mean"],
            "status_counts": summary["status_counts"],
            "coverage": summary["coverage"], "scale_m": summary["parameters"]["scale_m"],
            "parameters": summary["parameters"], "grid_legend": summary["grid_legend"],
            "gi_legend": summary["gi_legend"],
            "images": [f"{ds}/{Path(name).name}" for name in record["datasets"][ds]["artifacts"]
                       if Path(name).suffix in (".png", ".svg")]}


def _published_summary(record, ds):
    """Read the copied summary.json so the panel always matches published files."""
    file = PUB_ROOT / record["publication_id"] / ds / "summary.json"
    if not file.is_file():
        return None
    return json.loads(file.read_text(encoding="utf-8-sig"))
