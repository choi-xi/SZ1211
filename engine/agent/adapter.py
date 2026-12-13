# -*- coding: utf-8 -*-
"""agent 与平台之间的适配层（只此一层，不另起第二套任务引擎）。

对应 integration/联调协议.md §4 拟定的通用接口：
    GET  /api/agent/tools                 工具清单（模型能看见的 schema）
    POST /api/agent/plan                  {question,dataset_id,parameters} → 计划（含修正建议）
    POST /api/agent/runs                  {plan_id,confirmed:true}       → run_id
    GET  /api/agent/runs/{run_id}         → {state,events,result,message}
    POST /api/agent/chat                  {question,dry_run}             → LLM 工具链一次闭环

两条路径的分工要写清楚，否则会被误读成「模型自主规划已验证」：
- plan/runs 走 engine/research.py 的确定性流程，真实、可复现、不需要 API key；
- chat 走 DeepSeek 函数调用，模型自己选工具，需要 key，步骤记录在 events 里。

结果结构按协议给的通用 result：
    dataset_id, workflow_id, engine_signature, parameters,
    metrics[], artifacts[], checks{}, warnings[], summary
"""

from __future__ import annotations

import copy
import sys
import threading
import uuid
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
AGENT_DIR = Path(__file__).resolve().parent
for _p in (ENGINE, AGENT_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

from proj_fix import fix_proj            # noqa: E402

fix_proj(verbose=False)                  # 进程内修 PROJ 冲突，见 engine/proj_fix.py

import research as r                     # noqa: E402

PLANS: dict = {}
RUNS: dict = {}
LOCK = threading.RLock()

DATASET_ID = "land-change-v1"


def _now() -> str:
    return r.now()


def _normalize_event(ev: dict) -> dict:
    """把 research 的事件补成协议约定的字段，前端不必猜结构。"""
    out = {
        "step": ev.get("step"),
        "tool": ev.get("step"),          # 历史工作流里 step 即工具，保留两个键方便前端沿用
        "state": ev.get("state"),
        "input": ev.get("inputs") or ev.get("input") or {},
        "output": ev.get("output"),
        "timestamp": ev.get("time") or _now(),
        "elapsed_ms": ev.get("elapsed_ms"),
        "message": ev.get("message"),
    }
    return out


def _adapt_result(run_id: str, plan: dict, raw: dict) -> dict:
    """把 research 的历史专用结果，转成协议要求的通用 result。"""
    s = raw.get("stats") or {}
    metrics = [
        {"label": "起始建设用地", "value": s.get("start_km2"), "unit": "km²"},
        {"label": "结束建设用地", "value": s.get("end_km2"), "unit": "km²"},
        {"label": "新增", "value": s.get("gain_km2"), "unit": "km²"},
        {"label": "转出", "value": s.get("loss_km2"), "unit": "km²"},
        {"label": "净增", "value": s.get("net_km2"), "unit": "km²"},
        {"label": "年均净增", "value": s.get("annual_net_km2"), "unit": "km²/年"},
        {"label": "有效网格数", "value": raw.get("valid_cells"), "unit": "格"},
    ]
    artifacts = [
        {"type": Path(name).suffix.lstrip("."), "relative_url": f"/runs/{run_id}/{name}", "label": k}
        for k, name in (raw.get("artifacts") or {}).items()
    ]
    summary = (f"{raw['years'][0]}–{raw['years'][1]} 建设用地 {s.get('start_km2', 0):.2f}→"
               f"{s.get('end_km2', 0):.2f} km²，净增 {s.get('net_km2', 0):+.2f} km²"
               f"（{raw.get('region', {}).get('label', '')}）")
    return {
        "dataset_id": raw.get("dataset_id", DATASET_ID),
        "workflow_id": run_id,
        "engine_signature": raw.get("engine_signature"),
        "parameters": {"start_year": plan["start_year"], "end_year": plan["end_year"],
                       "region_id": plan["region_id"], "requested_years": plan["requested_years"],
                       "origin": plan.get("origin")},
        "metrics": metrics,
        "artifacts": artifacts,
        "checks": raw.get("checks") or {},
        "warnings": raw.get("warnings") or [],
        "summary": summary,
        "region": raw.get("region"),
        "centroids": raw.get("centroids"),
    }


def handle_get(query_path: str, query: dict) -> dict:
    """GET /api/agent/* 的统一入口，返回可 JSON 序列化的 dict。调用方负责写响应。"""
    if query_path == "/api/agent/status":
        from tools import TOOLS
        try:
            import mini_agent
            llm = mini_agent.llm_available()
        except Exception:                 # noqa: BLE001 - 缺依赖时只是不能走模型，不该让状态接口挂
            llm = False
        return {"agent": True, "tools": len(TOOLS), "llm_available": llm,
                "engine_signature": r.SIGNATURE, "dataset_id": r.CONFIG["dataset_id"],
                "years": list(r.YEARS), "regions": list(r.REGIONS.values()),
                "endpoints": ["/api/agent/tools", "/api/agent/plan", "/api/agent/runs",
                              "/api/agent/runs/{run_id}", "/api/agent/chat"]}

    if query_path == "/api/agent/tools":
        from tools import TOOLS
        return {"count": len(TOOLS),
                "tools": [{"name": t["function"]["name"],
                           "description": t["function"]["description"]} for t in TOOLS]}

    if query_path.startswith("/api/agent/runs/"):
        rid = query_path[len("/api/agent/runs/"):].strip("/")
        with LOCK:
            job = copy.deepcopy(RUNS.get(rid))
        if job is None:
            f = r.RUNS / rid / "job.json"
            if len(rid) == 32 and all(c in "0123456789abcdef" for c in rid) and f.is_file():
                import json
                job = json.loads(f.read_text(encoding="utf-8"))
        if job is None:
            return {"error": "运行不存在"}
        return {"run_id": rid, "state": job.get("state"), "events": job.get("events", []),
                "result": job.get("result"), "message": job.get("message"),
                "plan": job.get("plan")}

    return {"error": "未知 agent 接口"}


def post_plan(body: dict) -> dict:
    """生成计划但不执行；有年份修正时必须人工确认后再跑。"""
    params = body.get("parameters") or {}
    start = params.get("start_year", body.get("start_year"))
    end = params.get("end_year", body.get("end_year"))
    region = params.get("region_id", body.get("region_id", "all"))
    try:
        start, end = int(start), int(end)
    except (TypeError, ValueError):
        raise ValueError("start_year / end_year 必须是整数")
    plan = r.make_plan(start, end, region, question=str(body.get("question", ""))[:2000])
    with LOCK:
        PLANS[plan["plan_id"]] = plan
    return {
        "plan_id": plan["plan_id"],
        "dataset_id": plan["dataset_id"],
        "pipeline": plan["pipeline"],
        "engine_signature": plan["engine_signature"],
        "steps": plan["steps"],
        "parameters": {"start_year": plan["start_year"], "end_year": plan["end_year"],
                       "region_id": plan["region_id"], "requested_years": plan["requested_years"]},
        "corrections": plan["corrections"],
        "warnings": plan["warnings"],
        "requires_confirmation": True,
    }


def post_runs(body: dict) -> dict:
    """确认后启动后台执行，返回 run_id；未确认一律拒绝。"""
    with LOCK:
        plan = copy.deepcopy(PLANS.get(body.get("plan_id")))
    if plan is None:
        raise ValueError("计划不存在，请先调用 /api/agent/plan")
    if body.get("confirmed") is not True:
        raise ValueError("必须人工确认（confirmed:true）后才能执行")
    plan["approval"] = {"confirmed": True, "time": _now(), "corrections": plan["corrections"]}
    return {"run_id": _launch(plan)}


def _launch(plan: dict) -> str:
    rid = uuid.uuid4().hex
    job = {"run_id": rid, "state": "running", "plan": plan, "events": []}
    with LOCK:
        RUNS[rid] = job

    def emit(ev):
        with LOCK:
            job["events"].append(_normalize_event(ev))

    def worker():
        d = r.RUNS / rid
        try:
            d.mkdir(parents=True, exist_ok=True)
            r.dump(d / "plan.json", plan)
            raw = r.run_workflow(plan, d, emit)
            result = _adapt_result(rid, plan, raw)
            r.dump(d / "agent_result.json", result)
            with LOCK:
                job.update(state="success", result=result)
        except Exception as exc:                      # noqa: BLE001
            with LOCK:
                job.update(state="error", message=f"{type(exc).__name__}: {exc}")
        finally:
            import json
            with LOCK:
                (d / "job.json").write_text(
                    json.dumps(job, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf-8")

    threading.Thread(target=worker, daemon=True).start()
    return rid


def post_chat(body: dict) -> dict:
    """LLM 工具链一次闭环。返回完整事件序列与最终回答（v1 非流式，便于前端先跑通）。"""
    question = str(body.get("question") or "").strip()
    if not question:
        raise ValueError("question 不能为空")
    dry = bool(body.get("dry_run"))

    import mini_agent
    events, answer = [], ""
    for ev in mini_agent.run_events(question, dry_run=dry, verbose=False):
        events.append({"kind": ev.get("type"), "timestamp": _now(), **{
            k: v for k, v in ev.items() if k != "type"}})
        if ev["type"] == "answer":
            answer = ev["text"]
    return {"question": question, "dry_run": dry, "events": events, "answer": answer,
            "tools_used": [e["name"] for e in events if e["kind"] == "tool_call"]}
