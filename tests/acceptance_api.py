#!/usr/bin/env python3
"""智析鹏城 API 与真实执行链验收脚本（仅用标准库）。

用法：
    python tests/acceptance_api.py
    BASE_URL=http://127.0.0.1:8011 python tests/acceptance_api.py

会把逐项结果同时打印并写入 tests/acceptance_api.log。
"""
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8011").rstrip("/")
ROOT = Path(__file__).resolve().parent
LOG = ROOT / "acceptance_api.log"
LINES = []


def log(msg):
    line = str(msg)
    LINES.append(line)
    print(line, flush=True)


def call(path, body=None, method=None, raw=False):
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(
        BASE + path,
        data=data,
        method=method or ("POST" if body is not None else "GET"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = resp.read()
            if raw:
                return resp.status, payload
            return resp.status, json.loads(payload.decode())
    except urllib.error.HTTPError as exc:
        payload = exc.read()
        if raw:
            return exc.code, payload
        try:
            return exc.code, json.loads(payload.decode())
        except Exception:
            return exc.code, {"error": payload.decode(errors="replace")}


def check(name, condition, detail=""):
    log(f"[{'PASS' if condition else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))
    return bool(condition)


def poll(run_id, timeout=120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        status, job = call(f"/api/runs/{run_id}")
        if status != 200:
            raise RuntimeError(f"轮询失败：{status} {job}")
        if job.get("state") != "running":
            return job
        time.sleep(0.4)
    raise TimeoutError(f"运行超时：{run_id}")


def main():
    ok = True
    log(f"BASE_URL = {BASE}")
    log("=" * 72)

    status, cat = call("/api/catalog")
    ok &= check("GET /api/catalog", status == 200)
    ok &= check("12 个固定观测年", cat.get("years") == [1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023])
    ok &= check("AI 开关为真实布尔值（与 key 配置一致）", isinstance(cat.get("ai_available"), bool), f"ai_available={cat.get('ai_available')}")
    ok &= check("agent 接口在线（/api/agent/*）", cat.get("agent_available") is True)
    ok &= check("本地 Cesium 1.147 已安装（cesium_local=true）", cat.get("cesium_local") is True)

    status, hist = call("/api/history")
    land23 = next((r for r in hist["land"] if r["year"] == 2023), {})
    econ23 = next((r for r in hist["economy"] if r["year"] == 2023), {})
    ok &= check("GET /api/history", status == 200)
    ok &= check("2023 建设用地 1000 km²", land23.get("builtup_grid_area_common_km2") == 1000.0)
    ok &= check("2023 名义 GDP 34903.2721 亿元", econ23.get("gdp_100m_cny") == 34903.2721)
    ok &= check("2023 常住人口 1779.01 万人", econ23.get("resident_population_10k") == 1779.01)
    ok &= check("土地出让金止于 2022（2023 无数据）", max(r["year"] for r in hist["revenue"]) == 2022)

    status, plan2011 = call("/api/plan", {"mode": "local", "start_year": 2011, "end_year": 2023, "region_id": "all", "question": ""})
    ok &= check("2011→2023 未观测年给出建议", status == 200 and any(c["requested"] == 2011 and c["suggested"] == 2010 for c in plan2011["corrections"]), str(plan2011.get("corrections")))
    status, denied = call("/api/runs", {"plan_id": plan2011["plan_id"]})
    ok &= check("未人工确认不得执行", status == 400 and ("确认" in denied.get("error", "") or "confirmed" in denied.get("error", "")), str(denied))

    status, bad = call("/api/plan", {"mode": "local", "start_year": 2020, "end_year": 2000, "region_id": "all"})
    ok &= check("反向年份被拒绝", status != 200)
    status, bad2 = call("/api/plan", {"mode": "local", "start_year": "2010", "end_year": 2023, "region_id": "all"})
    ok &= check("错误年份类型被拒绝", status != 200)
    status, ai = call("/api/plan", {"mode": "ai", "question": "分析2010到2023"})
    if cat.get("ai_available"):
        ok &= check("AI 模式已接入（有 key 时返回模型规划）",
                    status == 200 and ai.get("origin") == "deepseek_tool_plan", str(ai.get("origin")))
    else:
        ok &= check("AI 模式无 key 时被拒绝，不伪造模型规划",
                    status == 400 and "api_key" in ai.get("error", "").lower(), str(ai.get("error")))
    status, unknown = call("/api/nonexistent")
    ok &= check("未知 API 返回 404", status == 404)

    status, plan = call("/api/plan", {"mode": "local", "start_year": 2000, "end_year": 2023, "region_id": "west", "question": "西部样区2000—2023"})
    ok &= check("制定全域/样区计划", status == 200)
    status, launched = call("/api/runs", {"plan_id": plan["plan_id"], "confirmed": True})
    ok &= check("人工确认后真实执行", status == 200 and "run_id" in launched)
    source = poll(launched["run_id"])
    ok &= check("连续执行成功", source.get("state") == "success", source.get("message", ""))
    summary = source.get("result", {}).get("stats", {})
    ok &= check("西部净增 283 km²", summary.get("net_km2") == 283.0, str(summary))
    ok &= check("面积恒等校验全通过", all(source["result"]["checks"].values()))
    artifacts = source.get("result", {}).get("artifacts", {})
    ok &= check("run 目录含 7 项结果文件", len(artifacts) == 7, str(sorted(artifacts)))
    for name in list(artifacts.values()) + ["plan.json"]:
        status, _ = call(f"/runs/{source['run_id']}/{name}", raw=True)
        ok &= check(f"可下载 {name}", status == 200)
    status, _ = call(f"/runs/{source['run_id']}/missing.file", raw=True)
    ok &= check("缺失文件返回 404", status == 404)

    status, transfer_plan = call("/api/transfer", {"source_run_id": source["run_id"], "region_id": "east"})
    ok &= check("迁移先生成待确认计划", status == 200 and bool(transfer_plan.get("plan_id")) and
                bool((transfer_plan.get("migration") or {}).get("differences")))
    ok &= check("迁移计划带实际参数与兼容检查",
                bool((transfer_plan.get("migration") or {}).get("resolved_parameters")) and
                bool((transfer_plan.get("migration") or {}).get("compatibility")))
    ok &= check("迁移计划带数据与模型指纹",
                bool((transfer_plan.get("input_fingerprints") or {}).get("digest")) and
                bool(transfer_plan.get("model_fingerprint")))
    status, denied_transfer = call("/api/runs", {"plan_id": transfer_plan["plan_id"], "confirmed": False})
    ok &= check("迁移未人工确认不得执行", status == 400 and "确认" in denied_transfer.get("error", ""),
                str(denied_transfer))
    status, transfer = call("/api/runs", {"plan_id": transfer_plan["plan_id"], "confirmed": True})
    ok &= check("迁移真实重跑", status == 200 and "run_id" in transfer)
    target = poll(transfer["run_id"])
    ok &= check("迁移执行成功", target.get("state") == "success", target.get("message", ""))
    ok &= check("东部净增 116 km²", target["result"]["stats"]["net_km2"] == 116.0)
    ok &= check("两次运行签名一致", source["result"]["engine_signature"] == target["result"]["engine_signature"], source["result"]["engine_signature"])
    ok &= check("全域恒等 283 + 116 = 399", source["result"]["stats"]["net_km2"] + target["result"]["stats"]["net_km2"] == 399.0)
    ok &= check("基准与迁移区域不同", source["result"]["region"]["id"] != target["result"]["region"]["id"])

    log("=" * 72)
    log(f"TOTAL: {'PASS' if ok else 'FAIL'} — 详见 {LOG}")
    LOG.write_text("\n".join(LINES) + "\n", encoding="utf-8")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
