# -*- coding: utf-8 -*-
"""计划审计元数据：数据/模型指纹、预期成果与失效核验。

公共任务服务（server 路由与 agent 工具共用）在登记计划时补齐这些字段；
确认执行与迁移前再次核验，避免「计划生成后数据或代码已变」仍按旧计划执行。
所有指纹都是对真实输入内容的稳定摘要，不依赖样本数等可被忽略替代的元数据。
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

import research as r

ROOT = r.ROOT
ENGINE = r.ENGINE


def _digest_blob(blob: bytes) -> str:
    return hashlib.sha256(blob).hexdigest()


def _sha_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _files_digest(files: dict) -> str:
    """对 {相对路径: sha256} 做稳定摘要；只依赖路径与内容摘要。"""
    blob = json.dumps(sorted((str(k), str(v)) for k, v in files.items()),
                      ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return _digest_blob(blob)


def _relative(path: Path) -> str:
    try:
        return Path(path).resolve().relative_to(ROOT.resolve()).as_posix()
    except (OSError, ValueError):
        return Path(path).resolve().as_posix()


def _model_sources(plan: dict) -> list[Path]:
    pipeline = plan.get("pipeline")
    if pipeline == "land-change-v1":
        return [ENGINE / "research.py", ENGINE / "config.json",
                ENGINE / "historical_maps_v3.py", ENGINE / "workflows.py",
                ENGINE / "transfer_plan.py"]
    if pipeline == "rent-hotspots-v1":
        if plan.get("engine_signature") == "unified-standard":
            return [ENGINE / "rent" / "standard.py", ENGINE / "rent" / "datasets.py",
                    ENGINE / "rent" / "export.py", ENGINE / "group_v7.py",
                    ROOT / "config" / "rent_workflow.json"]
        return (sorted((ENGINE / "rent").glob("*.py"))
                + [ROOT / "config" / "rent_workflow.json"])
    if str(pipeline).startswith("group-v7"):
        return [ENGINE / "group_v7.py", ENGINE / "map_layout_v3.py",
                ENGINE / "advanced_research.py", ENGINE / "history_tools.py"]
    return []


def compute_model_fingerprint(plan: dict) -> str:
    """模型/代码指纹：同一计划确认时必须仍匹配；不含运行时间等非确定内容。"""
    files = {}
    for path in _model_sources(plan):
        p = Path(path)
        if p.is_file():
            files[_relative(p)] = _sha_file(p)
    if not files:
        return str(plan.get("engine_signature") or "")
    return _files_digest(files)


def compute_input_fingerprints(plan: dict) -> dict:
    """数据指纹。

    - 历史：起止栅格 + 共同有效掩膜的真实内容哈希；
    - 租金：每个数据集的 version / metadata_version（适配器已对点位与元数据做哈希）；
    - 统一研究模板：统一位置点位文件哈希；
    - 全流程/市场/统一租金模板：沿用 group_v7 生成时记录的 input_hashes。
    """
    pipeline = plan.get("pipeline")
    if pipeline == "land-change-v1":
        files = {}
        for year in (plan.get("start_year"), plan.get("end_year")):
            p = ROOT / "data" / "landuse" / "rasters" / f"landuse_{year}.tif"
            if p.is_file():
                files[_relative(p)] = _sha_file(p)
        mask = ROOT / "data" / "landuse" / "common_valid_mask.tif"
        if mask.is_file():
            files[_relative(mask)] = _sha_file(mask)
        return {"kind": "files", "files": files, "digest": _files_digest(files)}
    if pipeline == "rent-hotspots-v1":
        if plan.get("engine_signature") == "unified-standard":
            files = {}
            ref = ROOT / "data" / "group_v7_reference" / "unified_points.csv"
            if ref.is_file():
                files[_relative(ref)] = _sha_file(ref)
            return {"kind": "files", "files": files, "digest": _files_digest(files)}
        datasets = {}
        for source in plan.get("sources") or []:
            meta = (source or {}).get("metadata") or {}
            key = meta.get("dataset")
            if key:
                datasets[key] = {"version": meta.get("version"),
                                 "metadata_version": meta.get("metadata_version")}
        digest = _digest_blob(json.dumps(datasets, ensure_ascii=False, sort_keys=True,
                                         separators=(",", ":")).encode("utf-8"))
        return {"kind": "datasets", "datasets": datasets, "digest": digest}
    files = dict(plan.get("input_hashes") or {})
    return {"kind": "files", "files": files, "digest": _files_digest(files)}


def expected_artifacts(plan: dict) -> list[str]:
    """预期成果（相对运行目录）。只列确定性流程会产出的文件，不填任何计算结果值。"""
    pipeline = plan.get("pipeline")
    if pipeline == "land-change-v1":
        return ["change.geojson", "change.tif", "centroids.geojson", "transitions.csv",
                "summary.json", "report.md", "trace.json"]
    if pipeline == "rent-hotspots-v1":
        base = ["plan.json", "summary.json", "validation.json", "manifest.json", "trace.json"]
        per = ["samples.csv", "grid.csv", "districts.csv", "coverage.csv",
               "points.geojson", "grid.geojson", "gi_star.geojson", "summary.json",
               "grid_map.png", "grid_map_light.png", "gi_map.png", "gi_map_light.png",
               "kde_map.png", "kde_map_light.png", "point_map.png", "point_map_light.png"]
        for key in plan.get("datasets") or []:
            base.extend(f"{key}/{name}" for name in per)
        return base
    if str(pipeline).startswith("group-v7"):
        steps = plan.get("steps") or []
        out = ["plan.json", "summary.json"]
        if "history" in steps:
            out.extend(["history/" + n for n in ("change.geojson", "change.tif", "centroids.geojson",
                                                 "transitions.csv", "summary.json", "report.md", "trace.json")])
        if any(str(s).startswith("market_") for s in steps):
            out.extend("market/" + n for n in ("market_series.csv", "market_stages.csv",
                                               "economy.json", "summary.json"))
        if "rent" in steps:
            out.extend("rent/" + n for n in ("unified_points.csv", "unified_grid.csv",
                                             "grid500_gi.csv", "kde_relative.csv", "validation.json"))
        if "handoff" in steps:
            out.append("member1_handoff.json")
        return out
    return []


def enrich_plan(plan: dict) -> dict:
    """登记前补齐公共字段；不覆盖调用方显式提供的值。"""
    plan = plan if isinstance(plan, dict) else {}
    plan.setdefault("plan_id", __import__("uuid").uuid4().hex)
    plan.setdefault("origin", "local")
    plan.setdefault("approval_required", True)
    plan.setdefault("created_at", __import__("time").time())
    plan.setdefault("expires_at", plan["created_at"] + 1800)
    if plan.get("pipeline") == "group-v7-market":
        plan["warnings"] = list(plan.get("warnings") or []) + [
            "土地市场为全市年度名义研究整理值（非官方财政收入）；2013 等阶段节点只是按最大年度同比得到的"
            "阶段分界年按期内最大年度同比确定，不是统计显著断点；不作局部因果推断，也不提供区级/地块级市场迁移。"
        ]
    if plan.get("pipeline") == "group-v7-full":
        plan["warnings"] = list(plan.get("warnings") or []) + [
            "全流程只组织当前已实现的历史、市场、统一租金子任务，并生成综合分析交接清单；"
            "综合空间关系与人口模型由独立模块负责，本流程不重新计算综合关系。"
        ]
    if not plan.get("expected_artifacts"):
        plan["expected_artifacts"] = expected_artifacts(plan)
    plan["warnings"] = list(dict.fromkeys(str(w) for w in (plan.get("warnings") or [])))
    if not plan.get("model_fingerprint"):
        plan["model_fingerprint"] = compute_model_fingerprint(plan)
    if not plan.get("input_fingerprints"):
        plan["input_fingerprints"] = compute_input_fingerprints(plan)
    return plan


def verify_plan_inputs(plan: dict) -> list[str]:
    """返回失效原因列表；空列表表示仍可确认执行。"""
    problems: list[str] = []
    if not isinstance(plan, dict):
        return ["计划为空"]
    stored_model = plan.get("model_fingerprint")
    if stored_model:
        current_model = compute_model_fingerprint(plan)
        if current_model != stored_model:
            problems.append("模型或算法代码已变化")
    stored = plan.get("input_fingerprints") or {}
    if not stored:
        return problems
    pipeline = plan.get("pipeline")
    if pipeline == "land-change-v1":
        current = compute_input_fingerprints(plan)
        old = stored.get("files") or {}
        new = current.get("files") or {}
        for key in sorted(set(old) | set(new)):
            if old.get(key) != new.get(key):
                problems.append(f"输入文件已变化：{key}")
    elif pipeline == "rent-hotspots-v1":
        if plan.get("engine_signature") == "unified-standard":
            current = compute_input_fingerprints(plan)
            if (stored.get("files") or {}) != (current.get("files") or {}):
                problems.append("统一租金点位输入已变化")
        else:
            from rent import datasets

            for key in plan.get("datasets") or []:
                try:
                    data = datasets.ADAPTER.read(key)
                except Exception as exc:  # noqa: BLE001 - 数据缺失同样属于计划失效
                    problems.append(f"数据集 {key} 无法读取：{exc}")
                    continue
                old = (stored.get("datasets") or {}).get(key) or {}
                if (old.get("version") != data.metadata.get("version")
                        or old.get("metadata_version") != data.metadata.get("metadata_version")):
                    problems.append(f"数据集 {key} 内容或元数据已变化")
    elif str(pipeline).startswith("group-v7"):
        try:
            import group_v7
            current_files = group_v7.source_files(pipeline)
        except Exception as exc:  # noqa: BLE001
            problems.append(f"输入指纹无法复核：{exc}")
        else:
            old_files = stored.get("files") if stored.get("files") is not None else plan.get("input_hashes") or {}
            if old_files != current_files:
                problems.append("全流程/市场/统一租金输入文件已变化")
            try:
                import group_v7 as _gv
                if plan.get("engine_signature") and plan.get("engine_signature") != _gv.signature():
                    problems.append("全流程/市场/统一租金代码版本已变化")
            except Exception:
                pass
    return problems
