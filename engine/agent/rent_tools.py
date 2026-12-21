# -*- coding: utf-8 -*-
"""Workflow B（租金热点分析）Agent 工具封装：全部走 @guard + contract.ok/fail。

只提供「查数据 / 出计划 / 读结果」，不提供提交或执行：
计划登记进公共任务服务后，必须由真实用户在「连续执行」确认，才由后台统一执行。
"""

from __future__ import annotations

import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
ROOT = ENGINE.parent
AGENT_DIR = Path(__file__).resolve().parent
for _p in (ENGINE, AGENT_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from proj_fix import fix_proj  # noqa: E402

fix_proj(verbose=False)

import research  # noqa: E402
import task_service  # noqa: E402  公共计划登记/确认/执行；工具只登记计划，不能自行提交
from contract import fail, guard, ok  # noqa: E402
from rent import datasets, workflow  # noqa: E402

RUNS = research.RUNS


def _is_run_id(value: object) -> bool:
    return isinstance(value, str) and len(value) == 32 and all(c in "0123456789abcdef" for c in value)


def _collect_artifacts(run_dir: Path, result: dict) -> list[str]:
    rels: list[str] = list(result.get("artifacts") or [])
    for item in (result.get("datasets") or {}).values():
        if isinstance(item, dict):
            rels.extend(item.get("artifacts") or [])
    paths: list[str] = []
    seen: set[str] = set()
    for rel in rels:
        p = (run_dir / rel).resolve()
        s = str(p)
        if s not in seen and p.is_file():
            seen.add(s)
            paths.append(s)
    return paths


def _summarize_datasets(ds_map: dict) -> dict:
    out: dict[str, dict] = {}
    for key, item in (ds_map or {}).items():
        s = item.get("summary") if isinstance(item, dict) and "summary" in item else item
        if not isinstance(s, dict):
            continue
        meta = s.get("metadata") or {}
        qual = s.get("input_quality") or {}
        stats = s.get("statistics") or {}
        out[key] = {
            "label": meta.get("label", key),
            "year": meta.get("year"),
            "unit": meta.get("unit"),
            "valid_count": qual.get("valid_count", stats.get("count")),
            "median": stats.get("median"),
            "mean": stats.get("mean"),
            "min": stats.get("min"),
            "max": stats.get("max"),
            "status_counts": s.get("status_counts") or {},
            "checks": s.get("checks") or {},
        }
    return out


@guard
def rent_inspect(dataset: str = "residential") -> dict:
    """检查内置租金数据集的元信息与数据质量（commercial / office / residential）。"""
    info = datasets.inspect(dataset)
    meta = info["metadata"]
    qual = info["quality"]
    data = {
        "dataset": dataset,
        "label": meta.get("label"),
        "year": meta.get("year"),
        "period": meta.get("period"),
        "unit": meta.get("unit"),
        "crs": meta.get("crs"),
        "valid_count": qual.get("valid_count"),
        "input_count": qual.get("input_count"),
        "coordinate_duplicates": qual.get("coordinate_duplicates"),
        "analysis_ready": qual.get("analysis_ready"),
        "formal_ready": qual.get("formal_ready"),
        "issues": qual.get("issues") or [],
    }
    status = "可分析" if data["analysis_ready"] else "存在质量问题"
    return ok(
        f"{data['label']}（{dataset}，{data['year']}年）：有效样本 {data['valid_count']} 条，"
        f"单位 {data['unit']}，坐标系 {data['crs']}，{status}",
        data,
        warnings=data["issues"],
    )


@guard
def rent_plan(datasets: list[str] | None = None, parameters: dict | None = None) -> dict:
    """生成租金热点分析执行计划（不立即执行，需人工确认后提交）。"""
    if not datasets:
        return fail("请指定至少一个数据集（commercial / office / residential 或 ['all']）")
    plan = task_service.register_plan(
        workflow.make_plan({"datasets": datasets, "parameters": parameters or {}}))
    p = plan["parameters"]
    counts = {s["metadata"]["dataset"]: s["quality"]["valid_count"] for s in plan["sources"]}
    return ok(
        f"已生成租金分析计划 {plan['plan_id'][:8]}…：数据集 {plan['datasets']}，"
        f"区域 {p['region']}，格网 {p['scale_m']} m，用途 {p['purpose']}（待人工确认）",
        {
            "plan_id": plan["plan_id"],
            "pipeline": plan["pipeline"],
            "datasets": plan["datasets"],
            "parameters": p,
            "sample_counts": counts,
            "requires_confirmation": True,
            "confirm_endpoint": "/api/runs",
            "plan": plan,
        },
        warnings=plan.get("warnings") or [],
    )


@guard
def rent_result(run_id: str = "") -> dict:
    """查询已完成租金分析运行的结果摘要与产物路径。"""
    if not _is_run_id(run_id):
        return fail("run_id 必须是 32 位十六进制字符串")
    run_dir = RUNS / run_id
    job = task_service.find_job(run_id)
    if job is None:
        return fail(f"找不到运行 {run_id} 的结果记录")
    state = job.get("state")
    if state != "success":
        return fail(f"运行 {run_id} 状态为 {state}：{job.get('message', '')}", {"run_id": run_id, "state": state})
    result = job.get("result") or {}

    ds_summary = _summarize_datasets(result.get("datasets") or {})
    artifacts = _collect_artifacts(run_dir, result)
    brief = "；".join(
        f"{v['label']} {v['valid_count']}条/中位数{v['median']}" for v in ds_summary.values()
    )
    return ok(
        f"运行 {run_id[:8]}… 状态 {state}：{brief}",
        {
            "run_id": run_id,
            "state": state,
            "parameters": result.get("parameters"),
            "datasets": ds_summary,
            "migration": result.get("migration"),
        },
        artifacts=artifacts,
        warnings=result.get("warnings") or [],
    )


@guard
def rent_migration(source_run_id: str = "", kind: str = "dataset", target: str | int = "") -> dict:
    """基于已有成功的单类租金运行，生成单参数迁移计划（kind: dataset / region / scale）。"""
    if not _is_run_id(source_run_id):
        return fail("source_run_id 必须是 32 位十六进制字符串")
    source = task_service.find_job(source_run_id)
    if source is None:
        return fail(f"找不到基准运行 {source_run_id}")
    plan = task_service.register_plan(
        workflow.migration(source, {"source_run_id": source_run_id, "kind": kind, "target": target}))
    return ok(
        f"已生成租金迁移计划 {plan['plan_id'][:8]}…（{kind} → {target}，待人工确认）",
        {
            "plan_id": plan["plan_id"],
            "datasets": plan["datasets"],
            "parameters": plan["parameters"],
            "migration": plan["migration"],
            "requires_confirmation": True,
            "confirm_endpoint": "/api/runs",
            "plan": plan,
        },
        warnings=plan.get("warnings") or [],
    )
