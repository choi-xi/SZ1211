#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""P0 验收：真实 AI 租金规划 → 人工确认执行 → 单类对象迁移（模板复用）。

用法（先启动本地服务）：
    python tests/acceptance_ai_rent_migration.py
记录真实 run_id、参数差异与耗时；结果写入同目录 acceptance_ai_rent_migration.log。
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8011").rstrip("/")
LOG = Path(__file__).resolve().with_suffix(".log")
LINES = []
FAILED = []


def log(msg):
    line = str(msg)
    LINES.append(line)
    print(line, flush=True)


def check(name, condition, detail=""):
    log(f"[{'PASS' if condition else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILED.append(name)
    return bool(condition)


def call(path, body=None, method=None):
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode()
    req = urllib.request.Request(BASE + path, data=data,
                                 method=method or ("POST" if body is not None else "GET"),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        payload = exc.read()
        try:
            return exc.code, json.loads(payload.decode())
        except Exception:
            return exc.code, {"error": payload.decode(errors="replace")}


def poll(run_id, timeout=600):
    deadline = time.time() + timeout
    while time.time() < deadline:
        status, job = call(f"/api/runs/{run_id}")
        if status != 200:
            raise RuntimeError(f"轮询失败：{status} {job}")
        if job.get("state") != "running":
            return job
        time.sleep(0.5)
    raise TimeoutError(run_id)


def confirm(plan):
    status, launched = call("/api/runs", {"plan_id": plan["plan_id"], "confirmed": True})
    if status != 200 or "run_id" not in launched:
        raise RuntimeError(f"确认失败：{status} {launched}")
    job = poll(launched["run_id"])
    if job.get("state") != "success":
        raise RuntimeError(f"运行失败：{job.get('message')}")
    return job


def pin(run_id):
    try:
        call("/api/runs/pin", {"run_id": run_id, "pinned": True})
    except Exception:
        pass


def main():
    log(f"BASE_URL = {BASE}")
    log("=" * 72)
    t0 = time.time()
    status, plan = call("/api/rent/plan", {
        "mode": "ai",
        "question": "请分析2024年办公租金热点，使用标准研究模板、正式用途；先给方案不要直接执行。",
        "datasets": ["office"],
        "parameters": {"model": "standard", "purpose": "formal"},
    })
    check("AI 租金计划生成", status == 200, str(plan.get("error") or ""))
    if status != 200:
        log("TOTAL: FAIL")
        LOG.write_text("\n".join(LINES) + "\n", encoding="utf-8")
        return 1
    check("使用真实模型规划而非回退", plan.get("origin") == "deepseek_rent_plan",
          f"origin={plan.get('origin')} model={plan.get('model')}")
    check("模型建议通过真实 make_plan 校验",
          plan.get("pipeline") == "rent-hotspots-v1" and
          bool(plan.get("expected_artifacts")) and bool(plan.get("input_fingerprints")),
          f"datasets={plan.get('datasets')} params={plan.get('parameters')}")
    t_plan = time.time() - t0
    log(f"AI 租金规划耗时：{t_plan:.2f} s")
    t1 = time.time()
    base = confirm(plan)
    t_base = time.time() - t1
    pin(base["run_id"])
    base_summary = base["result"]["datasets"]["office"]["summary"]
    log(f"基准运行：{base['run_id']}（{t_base:.2f} s）")
    check("基准质量校验通过", all((base_summary.get("checks") or {}).values()),
          str(base_summary.get("checks")))
    check("基准位置 678（标准分支口径）", base_summary["input_quality"]["valid_count"] == 678,
          str(base_summary["input_quality"]["valid_count"]))
    coverage = next((c for c in (base_summary.get("coverage") or []) if c.get("scale_m") == 500), {})
    check("基准 500m 有样本格 439", coverage.get("occupied") == 439, str(coverage.get("occupied")))

    status, migration = call("/api/rent/migration-plan", {
        "source_run_id": base["run_id"], "kind": "dataset", "target": "residential",
    })
    check("生成对象迁移计划", status == 200, str(migration.get("error") or ""))
    if status != 200:
        log("TOTAL: FAIL")
        LOG.write_text("\n".join(LINES) + "\n", encoding="utf-8")
        return 1
    m = migration.get("migration") or {}
    check("迁移采用模板复用", m.get("mode") == "template", str(m.get("mode")))
    check("带宽差异 1020→800 明确记录",
          ((m.get("differences") or {}).get("kde_bandwidth_m") or {}).get("after") == 800,
          str((m.get("differences") or {}).get("kde_bandwidth_m")))
    check("resolved_parameters 含实际带宽 800",
          (m.get("resolved_parameters") or {}).get("kde_bandwidth_m") == 800,
          str((m.get("resolved_parameters") or {}).get("kde_bandwidth_m")))
    check("严格 1020m 模式明确标注不可用",
          ((m.get("limits") or {}).get("strict_mode") or {}).get("available") is False)
    log("参数差异：" + json.dumps(m.get("differences"), ensure_ascii=False))
    t2 = time.time()
    target = confirm(migration)
    t_target = time.time() - t2
    pin(target["run_id"])
    target_summary = target["result"]["datasets"]["residential"]["summary"]
    log(f"目标运行：{target['run_id']}（{t_target:.2f} s）")
    check("目标质量校验通过", all((target_summary.get("checks") or {}).values()),
          str(target_summary.get("checks")))
    check("目标住宅位置 3082（标准分支口径）", target_summary["input_quality"]["valid_count"] == 3082,
          str(target_summary["input_quality"]["valid_count"]))
    tcoverage = next((c for c in (target_summary.get("coverage") or []) if c.get("scale_m") == 500), {})
    check("目标 500m 有样本格 1431", tcoverage.get("occupied") == 1431, str(tcoverage.get("occupied")))
    check("两次运行引擎签名一致",
          base["result"].get("engine_signature") == target["result"].get("engine_signature"),
          str(base["result"].get("engine_signature")))
    check("两次运行参数一致（除数据集）",
          base["plan"].get("parameters") == target["plan"].get("parameters"))
    status, strict = call("/api/rent/migration-plan", {
        "source_run_id": base["run_id"], "kind": "dataset", "target": "residential", "mode": "strict",
    })
    check("严格对象迁移被拒绝", status == 400 and "严格对象迁移不可用" in strict.get("error", ""),
          str(strict.get("error", ""))[:80])
    log(f"总耗时：{time.time() - t0:.2f} s")
    log("=" * 72)
    log(f"TOTAL: {'PASS' if not FAILED else 'FAIL'} — run_id {base['run_id']} → {target['run_id']}")
    LOG.write_text("\n".join(LINES) + "\n", encoding="utf-8")
    return 0 if not FAILED else 1


if __name__ == "__main__":
    sys.exit(main())
