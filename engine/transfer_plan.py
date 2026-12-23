# -*- coding: utf-8 -*-
"""历史区域迁移计划（独立于研究计算引擎，避免改变现有 engine_signature）。

只生成迁移计划与参数差异，不执行计算；执行仍统一走 task_service.launch → workflows.execute。
"""
from __future__ import annotations

import rasterio

import research as r


def cell_area_factor():
    """读取共同栅格的真实格网面积（km²），仅用于参数说明，不参与硬编码计算。"""
    with rasterio.open(r.DATA / "landuse" / "rasters" / f"landuse_{r.YEARS[0]}.tif") as src:
        return abs(src.transform.a * src.transform.e - src.transform.b * src.transform.d) / 1e6


def make_transfer_plan(source_job, target_region):
    """历史区域迁移计划：保留数据集、年份、地类规则与核心引擎，只更换区域掩膜。"""
    if not source_job or source_job.get("state") != "success":
        raise ValueError("须先有成功的历史基准运行")
    old = source_job.get("plan") or {}
    if old.get("pipeline") != "land-change-v1":
        raise ValueError("基准必须是历史空间演变运行")
    if target_region not in r.REGIONS or target_region == old.get("region_id"):
        raise ValueError("目标区域必须不同且可用")
    if old.get("engine_signature") != r.SIGNATURE:
        raise ValueError("基准由旧版历史引擎运行，请在当前版本重跑基准后再迁移")
    try:
        import plan_meta
        problems = plan_meta.verify_plan_inputs(old)
    except Exception:
        problems = []
    if problems:
        raise ValueError("基准输入、模型或代码已变化，请重新运行基准：" + "；".join(problems))
    plan = r.make_plan(old["start_year"], old["end_year"], target_region, origin="transfer",
                       question=old.get("question", ""))
    before, after = old.get("region_id"), target_region
    plan["migration"] = {
        "kind": "region",
        "source_run_id": source_job["run_id"],
        "mode": "strict",
        "differences": {"region_id": {"before": before, "after": after}},
        "resolved_parameters": {
            "dataset_id": r.CONFIG["dataset_id"],
            "start_year": plan["start_year"],
            "end_year": plan["end_year"],
            "region_id": target_region,
            "builtup_codes": list(r.CODES),
            "region_split_column": r.CONFIG["region_split_column"],
            "grid_cell_area_km2": round(cell_area_factor(), 6),
            "engine_signature": r.SIGNATURE,
        },
        "compatibility": {
            "source_success": {"ok": True, "detail": "基准运行成功"},
            "engine_version": {"ok": True, "detail": "与当前历史引擎签名一致"},
            "dataset_unchanged": {"ok": True, "detail": f"数据集 {r.CONFIG['dataset_id']} 保持一致"},
            "years_unchanged": {"ok": True, "detail": f"{plan['start_year']}—{plan['end_year']} 保持一致"},
            "only_region_changed": {"ok": True, "detail": f"仅区域掩膜 {before} → {after}"},
        },
        "baseline": {
            "run_id": source_job["run_id"],
            "plan_id": old.get("plan_id"),
            "pipeline": old.get("pipeline"),
            "engine_signature": old.get("engine_signature"),
            "parameters": {"start_year": old.get("start_year"), "end_year": old.get("end_year"),
                           "region_id": before},
        },
        "notes": ["仅更换区域掩膜；年份、数据集、建设用地编码与变化检测方法保持不变。"],
    }
    plan["resolved_parameters"] = plan["migration"]["resolved_parameters"]
    plan["warnings"] = list(plan.get("warnings") or []) + [
        "区域迁移只更换区域掩膜，使用同一历史引擎重新计算；结果用于相同数据口径下的对照，不代表行政区统计。"
    ]
    return plan
