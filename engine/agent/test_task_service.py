# -*- coding: utf-8 -*-
"""公共任务服务与「Agent 不能自行提交」的离线自测。

跑法（仓库根目录）：
    python engine/agent/test_task_service.py

验证交接稿 §2/§5 的三条硬约束：
1. 工具只能登记计划，不能执行；模型侧没有任何提交类工具。
2. 确认必须显式给出；计划只能被消费一次；过期计划失效。
3. agent 的 /api/agent/plan|runs 与平台 /api/runs 共用同一份计划登记与执行器。
"""
from __future__ import annotations

import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
for p in (HERE.parent, HERE):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

import task_service                      # noqa: E402
from tools import TOOLS, _REGISTRY, dispatch   # noqa: E402
import adapter                           # noqa: E402
import research as r                     # noqa: E402

FAILED: list[str] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"  [{'PASS' if ok else 'FAIL'}] {label}{'：' + detail if detail else ''}")
    if not ok:
        FAILED.append(label)


def run_dirs() -> set:
    return {d.name for d in r.RUNS.iterdir() if d.is_dir()} if r.RUNS.is_dir() else set()


def run() -> int:
    print("1) 模型侧没有提交/执行类工具")
    names = {t["function"]["name"] for t in TOOLS}
    check("TOOLS 里没有 *_submit", not any(n.endswith("_submit") for n in names),
          " / ".join(sorted(n for n in names if n.startswith("rent_"))))
    check("注册表里没有 rent_submit", "rent_submit" not in _REGISTRY)
    probe = dispatch("rent_submit", {"plan": "x", "confirmed": True})
    check("直接 dispatch rent_submit 只会失败", probe["ok"] is False, probe["summary"][:40])

    print("\n2) rent_plan 只登记计划，不执行")
    before = run_dirs()
    res = dispatch("rent_plan", {"datasets": ["office"], "parameters": {"purpose": "formal"}})
    check("计划生成成功", res["ok"], res["summary"][:60])
    pid = (res.get("data") or {}).get("plan_id")
    check("计划已登记到公共任务服务", task_service.get_plan(pid) is not None, str(pid)[:8])
    check("要求人工确认", (res.get("data") or {}).get("requires_confirmation") is True)
    check("没有产生任何运行目录", run_dirs() == before, f"新增 {len(run_dirs() - before)} 个")

    print("\n3) 未确认 / 过期 / 重复确认一律拒绝")
    for label, args in (("未确认", (pid, False)), ("确认值不是 True", (pid, "true"))):
        try:
            task_service.confirm_and_launch(*args)
            check(f"{label}被拒绝", False, "竟然执行了")
        except ValueError as e:
            check(f"{label}被拒绝", True, str(e)[:40])

    stale = task_service.register_plan({"plan_id": "0" * 32, "pipeline": "rent-hotspots-v1",
                                        "datasets": ["office"], "parameters": {}})
    stale["created_at"] = time.time() - task_service.PLAN_TTL - 5
    task_service.PLANS[stale["plan_id"]] = stale
    try:
        task_service.confirm_and_launch(stale["plan_id"], True)
        check("过期计划被拒绝", False, "竟然执行了")
    except ValueError as e:
        check("过期计划被拒绝", "有效期" in str(e), str(e)[:40])

    print("\n4) 真实确认后由公共执行器运行，且只能消费一次")
    rid = task_service.confirm_and_launch(pid, True)
    check("拿到 run_id", len(rid) == 32, rid[:8] + "…")
    job, state = {}, "running"
    for _ in range(240):
        job = task_service.find_job(rid) or {}
        state = job.get("state")
        if state in ("success", "error"):
            break
        time.sleep(0.25)
    check("执行成功", state == "success", state + " " + str(job.get("message", ""))[:60])
    result = job.get("result") or {}
    ds = (result.get("datasets") or {}).get("office") or {}
    summary = (ds.get("summary") or {})
    stats = summary.get("statistics") or {}
    check("结果来自租金工作流", result.get("pipeline") == "rent-hotspots-v1", str(result.get("pipeline")))
    # 交接稿 §7 的标准分支参考值（办公：位置 678、有样本格 439），仅用于相同数据与完整参数核查
    check("位置数 678（标准分支口径）", (summary.get("input_quality") or {}).get("valid_count") == 678,
          str((summary.get("input_quality") or {}).get("valid_count")))
    cov = next((c for c in (summary.get("coverage") or []) if c.get("scale_m") == 500), {})
    check("500m 有样本格 439", cov.get("occupied") == 439, str(cov.get("occupied")))
    check("样本数与统计一致", int(stats.get("n", 0)) == 678, str(stats.get("n")))
    check("质量校验全通过", all((summary.get("checks") or {}).values()), str(summary.get("checks")))
    try:
        task_service.confirm_and_launch(pid, True)
        check("重复确认被拒绝", False, "竟然又执行了一次")
    except ValueError as e:
        check("重复确认被拒绝", "已执行过一次" in str(e), str(e)[:40])

    print("\n5) rent_result 只能读已完成的运行")
    got = dispatch("rent_result", {"run_id": rid})
    check("读取成功", got["ok"], got["summary"][:60])
    check("产物是绝对路径", all(Path(a).is_absolute() for a in got.get("artifacts") or []),
          f"{len(got.get('artifacts') or [])} 个")
    missing = dispatch("rent_result", {"run_id": "f" * 32})
    check("不存在的运行返回失败", missing["ok"] is False, missing["summary"][:40])

    print("\n6) /api/agent/plan|runs 与平台共用同一份计划登记")
    plan = adapter.post_plan({"question": "2011到2023年建设用地变化",
                              "parameters": {"start_year": 2011, "end_year": 2023, "region_id": "all"}})
    check("计划登记进公共任务服务", task_service.get_plan(plan["plan_id"]) is not None)
    check("年份修正仍生效", plan["parameters"]["start_year"] == 2010, str(plan["parameters"]))
    try:
        adapter.post_runs({"plan_id": plan["plan_id"]})
        check("未确认被拒绝", False, "竟然执行了")
    except ValueError as e:
        check("未确认被拒绝", "确认" in str(e), str(e)[:40])

    print("\n7) 对话里的计划卡片与运行结果读取（WP3）")
    import importlib
    map_chat = importlib.import_module("agent.map_chat")   # 该模块用相对导入，必须按包导入
    before = run_dirs()
    lp = dispatch("land_plan", {"start_year": 2011, "end_year": 2023, "region_id": "west",
                                "question": "2011到2023年西部建设用地变化"})
    check("land_plan 只登记不执行", lp["ok"] and run_dirs() == before, lp["summary"][:50])
    lplan = (lp.get("data") or {}).get("plan") or {}
    check("历史计划带年份修正", lplan.get("start_year") == 2010 and bool(lplan.get("corrections")),
          f"{lplan.get('start_year')} / {len(lplan.get('corrections') or [])} 条修正")
    check("计划已登记", task_service.get_plan(lplan.get("plan_id")) is not None)
    job = {"run_id": "a" * 32, "events": [{}]}
    (r.RUNS / job["run_id"]).mkdir(parents=True, exist_ok=True)
    card = map_chat.evidence(job, {"name": "land_plan", "ok": True, "summary": lp["summary"],
                                   "data": lp.get("data") or {}, "warnings": lp.get("warnings") or [],
                                   "artifacts": lp.get("artifacts") or [], "args": {}})
    pc = card.get("plan_card") or {}
    check("证据里带计划卡片", bool(pc.get("plan_id")) and pc.get("pipeline") == "land-change-v1",
          str(pc.get("pipeline")))
    check("卡片带完整计划对象", bool((pc.get("plan") or {}).get("plan_id")))
    check("卡片指明确认入口", pc.get("confirm_endpoint") == "/api/runs")

    rr = dispatch("run_result", {"run_id": rid})
    check("run_result 读取已完成运行", rr["ok"], rr["summary"][:60])
    rdata = rr.get("data") or {}
    check("带真实统计与校验", bool(rdata.get("datasets")) and bool(rdata.get("checks")),
          str(list((rdata.get("datasets") or {}).keys())))
    out = map_chat.evidence(job, {"name": "run_result", "ok": True, "summary": rr["summary"],
                                  "data": rdata, "warnings": rr.get("warnings") or [],
                                  "artifacts": rr.get("artifacts") or [], "args": {}})
    check("对话输出有指标卡", len(out.get("metrics") or []) >= 3, f"{len(out.get('metrics') or [])} 项")
    check("对话输出有下载链接", len(out.get("artifacts") or []) >= 3, f"{len(out.get('artifacts') or [])} 个")
    check("对话输出可上图", bool(out.get("map")), str((out.get("map") or {}).get("label")))
    import re as _re
    pat = _re.compile(r"^/runs/[a-f0-9]{32}/[A-Za-z0-9_.-]+$")
    urls = [a["url"] for a in out["artifacts"]] + ([out["map"]["url"]] if out.get("map") else [])
    check("链接全部符合前端白名单", all(pat.match(u) for u in urls), f"{len(urls)} 条")

    print("\n8) 计划审计字段、失效与迁移限制（WP1/WP5）")
    p8 = dispatch("land_plan", {"start_year": 2000, "end_year": 2023, "region_id": "west"})
    plan8 = (p8.get("data") or {}).get("plan") or {}
    check("计划带 origin", bool(plan8.get("origin")), str(plan8.get("origin")))
    check("计划带预期成果", bool(plan8.get("expected_artifacts")),
          f"{len(plan8.get('expected_artifacts') or [])} 项")
    check("计划带数据与模型指纹",
          bool((plan8.get("input_fingerprints") or {}).get("digest")) and bool(plan8.get("model_fingerprint")),
          str((plan8.get("input_fingerprints") or {}).get("digest", ""))[:12])
    rej = task_service.reject_plan(plan8["plan_id"], "自测：用户返回修改")
    check("拒绝后计划失效", rej.get("rejected") is True)
    try:
        task_service.confirm_and_launch(plan8["plan_id"], True)
        check("失效计划不能确认", False, "竟然执行了")
    except ValueError as e:
        check("失效计划不能确认", "失效" in str(e), str(e)[:50])

    p9 = task_service.register_plan(r.make_plan(2000, 2023, "east"))
    with task_service.LOCK:
        task_service.PLANS[p9["plan_id"]]["input_fingerprints"]["files"][
            "data/landuse/rasters/landuse_2000.tif"] = "changed"
    try:
        task_service.confirm_and_launch(p9["plan_id"], True)
        check("输入变化后计划失效", False, "竟然执行了")
    except ValueError as e:
        check("输入变化后计划失效", "输入文件已变化" in str(e), str(e)[:80])

    mig = dispatch("rent_migration", {"source_run_id": rid, "kind": "dataset",
                                       "target": "residential"})
    mdata = (mig.get("data") or {}).get("plan") or {}
    m = mdata.get("migration") or {}
    check("标准对象迁移只走模板复用", mig["ok"] and m.get("mode") == "template",
          str(m.get("mode")))
    check("迁移差异含真实带宽 1020→800",
          ((m.get("differences") or {}).get("kde_bandwidth_m") or {}).get("after") == 800,
          str((m.get("differences") or {}).get("kde_bandwidth_m")))
    check("resolved_parameters 含实际带宽",
          (m.get("resolved_parameters") or {}).get("kde_bandwidth_m") == 800,
          str((m.get("resolved_parameters") or {}).get("kde_bandwidth_m")))
    check("严格模式明确标注不可用",
          ((m.get("limits") or {}).get("strict_mode") or {}).get("available") is False)
    from rent import workflow as rent_workflow
    try:
        rent_workflow.migration(task_service.find_job(rid),
                                {"kind": "dataset", "target": "residential", "mode": "strict"})
        check("严格对象迁移被拒绝", False, "竟然允许了")
    except ValueError as e:
        check("严格对象迁移被拒绝", "严格对象迁移不可用" in str(e), str(e)[:50])

    print("\n" + ("全部通过" if not FAILED else f"有 {len(FAILED)} 项失败：{FAILED}"))
    return 0 if not FAILED else 1


if __name__ == "__main__":
    sys.exit(run())
