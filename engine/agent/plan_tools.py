# -*- coding: utf-8 -*-
"""计划类与只读工具：历史空间演变计划 land_plan、运行结果读取 run_result。

两者都不执行任何计算：
- land_plan 只生成计划并登记进公共任务服务，由用户在「连续执行」确认后由后台执行；
- run_result 只读取已完成的运行记录，用于「执行后查询真实成果再解释」。
"""
from __future__ import annotations

import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
AGENT_DIR = Path(__file__).resolve().parent
for _p in (ENGINE, AGENT_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from proj_fix import fix_proj  # noqa: E402

fix_proj(verbose=False)

import research as r                     # noqa: E402
import task_service                      # noqa: E402
from contract import fail, guard, ok     # noqa: E402

RUNS = r.RUNS


def _is_run_id(value: object) -> bool:
    return isinstance(value, str) and len(value) == 32 and all(c in "0123456789abcdef" for c in value)


@guard
def land_plan(start_year: int = 2000, end_year: int = 2023, region_id: str = "all",
              question: str = "") -> dict:
    """生成历史空间演变（建设用地变化）分析计划，只出计划、不执行。"""
    try:
        s, e = int(start_year), int(end_year)
    except (TypeError, ValueError):
        return fail("start_year / end_year 必须是整数")
    plan = task_service.register_plan(
        r.make_plan(s, e, str(region_id or "all"), question=str(question or "")[:2000]))
    return ok(
        f"已生成历史空间演变计划 {plan['plan_id'][:8]}…：{plan['start_year']}—{plan['end_year']} · "
        f"{plan['region_id']}（待人工确认）",
        {"plan_id": plan["plan_id"], "pipeline": plan["pipeline"], "dataset_id": plan.get("dataset_id"),
         "start_year": plan["start_year"], "end_year": plan["end_year"], "region_id": plan["region_id"],
         "requested_years": plan.get("requested_years"), "corrections": plan.get("corrections") or [],
         "steps": plan.get("steps") or [], "engine_signature": plan.get("engine_signature"),
         "requires_confirmation": True, "confirm_endpoint": "/api/runs", "plan": plan},
        warnings=plan.get("warnings") or [],
    )


@guard
def run_result(run_id: str = "") -> dict:
    """按 run_id 读取已完成运行的结果（只读）。历史与租金工作流都适用。"""
    if not _is_run_id(run_id):
        return fail("run_id 必须是 32 位十六进制字符串")
    job = task_service.find_job(run_id)
    if job is None:
        return fail(f"找不到运行 {run_id} 的记录")
    state = job.get("state")
    if state != "success":
        return fail(f"运行 {run_id} 状态为 {state}：{job.get('message') or '尚未完成'}",
                    {"run_id": run_id, "state": state})
    result = job.get("result") or {}
    plan = job.get("plan") or {}
    run_dir = RUNS / run_id
    data = {"run_id": run_id, "state": state,
            "pipeline": result.get("pipeline") or plan.get("pipeline"),
            "parameters": result.get("parameters") or {k: plan.get(k) for k in
                                                       ("start_year", "end_year", "region_id")},
            "checks": result.get("checks") or {}, "migration": result.get("migration")}
    artifacts: list[str] = []
    if isinstance(result.get("results"), dict):     # 市场 / 统一租金 / 全流程（group_v7）
        sub = result.get("results") or {}
        checks: dict = {}
        notes: list[str] = []
        data["parameters"] = plan.get("parameters") or {}
        briefs: list[str] = []
        if isinstance(sub.get("market"), dict):
            m = sub["market"]
            data["market"] = {
                "start_year": m.get("start_year"), "end_year": m.get("end_year"),
                "pivot_year": m.get("pivot_year"), "pivot_growth_pct": m.get("pivot_growth_pct"),
                "phases": m.get("phases"), "economy": m.get("economy"),
                "checks": m.get("checks") or {},
            }
            checks.update({f"market:{k}": bool(v) for k, v in (m.get("checks") or {}).items()})
            notes.extend(m.get("warnings") or [])
            briefs.append(f"土地市场 {m.get('start_year')}—{m.get('end_year')}，"
                          f"阶段分界年 {m.get('pivot_year')}（最大同比 {m.get('pivot_growth_pct')}%）")
        if isinstance(sub.get("rent"), dict):
            rent = sub.get("rent") or {}
            summary = rent.get("summary") or {}
            from rent.standard import CN as RENT_CN
            rent_summary = {}
            for key, item in (summary or {}).items():
                if not isinstance(item, dict):
                    continue
                item = dict(item)
                item["label"] = RENT_CN.get(key, key)
                rent_summary[key] = item
            data["rent"] = {"summary": rent_summary, "checks": rent.get("checks") or {},
                            "parameters": rent.get("parameters"), "data_stage": rent.get("data_stage")}
            checks.update({f"rent:{k}": bool(v) for k, v in (rent.get("checks") or {}).items()})
            notes.extend(rent.get("warnings") or [])
            briefs.append("统一租金：" + "；".join(
                f"{v.get('label')} 位置{v.get('locations')}/热点{v.get('hot')}/冷点{v.get('cold')}/Moran {v.get('moran_I')}"
                for v in rent_summary.values()))
        if isinstance(sub.get("history"), dict):
            h = sub.get("history") or {}
            stats = h.get("stats") or {}
            data["history"] = {"stats": stats, "years": h.get("years"), "region": h.get("region"),
                               "valid_cells": h.get("valid_cells"), "centroids": h.get("centroids"),
                               "checks": h.get("checks") or {}}
            checks.update({f"history:{k}": bool(v) for k, v in (h.get("checks") or {}).items()})
            notes.extend(h.get("warnings") or [])
            briefs.append(f"历史 {stats.get('net_km2')} km² 净增")
        if isinstance(sub.get("handoff"), dict):
            data["handoff"] = sub["handoff"]
        data["checks"] = checks
        for rel in (result.get("artifacts") or {}).keys():
            p = (run_dir / rel).resolve()
            if p.is_file() and run_dir.resolve() in p.parents:
                artifacts.append(str(p))
        # 运行结果只保留关键产物清单，避免把大量同质图件全部发给模型。
        key_names = {"plan.json", "summary.json", "validation.json", "manifest.json",
                     "change.geojson", "change.tif", "centroids.geojson", "transitions.csv",
                     "market_series.csv", "market_stages.csv", "economy.json", "market/summary.json",
                     "unified_grid.csv", "grid500_gi.csv", "kde_relative.csv",
                     "member1_handoff.json", "report.md"}
        artifacts = [a for a in artifacts if Path(a).name in key_names or "/market/" in Path(a).as_posix()
                     or "/rent/" in Path(a).as_posix() or "/history/" in Path(a).as_posix()]
        artifacts = artifacts[:160]
        brief = "；".join(briefs) or data["pipeline"]
        return ok(f"运行 {run_id[:8]}…（{data['pipeline']}）结果：{brief}", data,
                  artifacts=artifacts, warnings=list(dict.fromkeys(notes)))
    if "datasets" in result:                       # 租金工作流
        from rent_tools import _collect_artifacts, _summarize_datasets
        ds = _summarize_datasets(result.get("datasets") or {})
        data["datasets"] = ds
        if not data["checks"]:                      # 租金工作流的校验在每个数据集里，汇总到顶层便于前端与模型引用
            data["checks"] = {f"{key}:{name}": ok for key, v in ds.items()
                              for name, ok in (v.get("checks") or {}).items()}
        artifacts = _collect_artifacts(run_dir, result)
        brief = "；".join(f"{v['label']} {v['valid_count']}条/中位数{v['median']}" for v in ds.values())
    else:                                          # 历史工作流（引擎原始结果）
        stats = result.get("stats") or {}
        data["stats"] = stats
        data["years"] = result.get("years")
        data["region"] = result.get("region")
        data["centroids"] = result.get("centroids")
        data["valid_cells"] = result.get("valid_cells")
        for name in (result.get("artifacts") or {}).values():
            p = run_dir / name
            if p.is_file():
                artifacts.append(str(p.resolve()))
        years = result.get("years") or ["", ""]
        brief = (f"{years[0]}–{years[1]} 建设用地 {stats.get('start_km2')}→{stats.get('end_km2')} km²，"
                 f"净增 {stats.get('net_km2')} km²")
    return ok(f"运行 {run_id[:8]}…（{data['pipeline']}）结果：{brief}", data,
              artifacts=artifacts, warnings=result.get("warnings") or [])


@guard
def get_group_results(module: str = "composite") -> dict:
    """查询已有综合分析/组员成果（只读），不触发任何新计算。"""
    import group_results as gr
    if module not in gr.MODULES:
        return fail(f"未知成果模块：{module}", {"available": list(gr.MODULES)})
    result = gr.load(module)
    state = result.get("state")
    if state == "ready":
        data = {
            "module": module, "name": result.get("name"), "state": state,
            "metadata": result.get("metadata"), "metrics": result.get("metrics"),
            "findings": result.get("findings"),
            "artifacts": [{"type": a.get("type"), "label": a.get("label"),
                           "url": a.get("url"), "legend": a.get("legend")}
                          for a in (result.get("artifacts") or [])],
            "note": "已有成果查询：只读取已审核登记的文件，不触发新计算。",
        }
        return ok(f"已有成果：{result.get('name')}，{len(data['metrics'])} 项指标、"
                  f"{len(data['artifacts'])} 个成果文件（只读）", data)
    data = {"module": module, "name": result.get("name"), "state": state,
            "message": result.get("message") or "该模块尚无已审核成果",
            "note": "已有成果查询：没有可运行成果；不会用模拟数据补位，也不会触发新计算。"}
    return ok(f"{result.get('name')}：{data['message']}", data,
              warnings=[data["note"]])
