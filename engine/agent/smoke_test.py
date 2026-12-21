# -*- coding: utf-8 -*-
"""agent 接口自测：计划(含2011修正) → 未确认应拒绝 → 确认执行 → 结果结构校验 → 产物下载。

跑法（仓库根目录）：
    python engine/agent/smoke_test.py

会自己起一个临时服务（默认 8022 端口），跑完自动关掉，不需要手动开服务。
"""

from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PORT = 8022
BASE = f"http://127.0.0.1:{PORT}"
FAILED: list[str] = []

# Windows 控制台默认 GBK，打印 summary 里的 ㎡ / ² 会 UnicodeEncodeError；改用替换符，保住中文可读
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(errors="replace")
    except Exception:  # noqa: BLE001 - 老 Python / 被重定向的流拿不到 reconfigure
        pass


def call(path: str, payload: dict | None = None, timeout: float = 30) -> dict:
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(BASE + path, data=data,
                                 headers={"Content-Type": "application/json"},
                                 method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def status(path: str) -> int:
    try:
        with urllib.request.urlopen(BASE + path, timeout=15) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:
        return 0


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"  [{'PASS' if ok else 'FAIL'}] {label}{'：' + detail if detail else ''}")
    if not ok:
        FAILED.append(label)


def wait_ready(proc: subprocess.Popen, seconds: int = 25) -> bool:
    for _ in range(seconds * 2):
        if proc.poll() is not None:
            return False
        try:
            call("/api/catalog", timeout=3)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def main() -> int:
    print(f"启动临时服务 127.0.0.1:{PORT} …")
    proc = subprocess.Popen([sys.executable, str(ROOT / "engine" / "server.py"), "--port", str(PORT)],
                            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        if not wait_ready(proc):
            print("服务未能启动，先单独跑一次 python engine/server.py 看报错。")
            return 1

        print("\n1) 计划：故意给不存在的 2011 年")
        plan = call("/api/agent/plan", {"question": "2011到2023年建设用地变化",
                                        "parameters": {"start_year": 2011, "end_year": 2023,
                                                       "region_id": "all"}})
        p = plan["parameters"]
        check("年份被修正为真实观测年", [p["start_year"], p["end_year"]] == [2010, 2023],
              f"{p['start_year']}→{p['end_year']}（原请求 {p['requested_years']}）")
        check("返回修正说明", bool(plan["corrections"]),
              json.dumps(plan["corrections"], ensure_ascii=False))
        check("要求人工确认", plan["requires_confirmation"] is True)

        print("\n2) 未确认就执行")
        try:
            call("/api/agent/runs", {"plan_id": plan["plan_id"]})
            check("未确认被拒绝", False, "竟然执行了")
        except urllib.error.HTTPError as e:
            msg = json.loads(e.read().decode())["error"]
            check("未确认被拒绝", "确认" in msg, msg)

        print("\n3) 确认后执行")
        run = call("/api/agent/runs", {"plan_id": plan["plan_id"], "confirmed": True})
        rid = run["run_id"]
        check("拿到 run_id", len(rid) == 32, rid[:8] + "…")

        print("\n4) 等待执行")
        job, state = {}, "running"
        for _ in range(120):
            job = call(f"/api/agent/runs/{rid}")
            state = job.get("state")
            if state in ("success", "error"):
                break
            time.sleep(0.5)
        check("执行成功", state == "success", state + (" / " + job.get("message", "") if state == "error" else ""))

        print("\n5) 结果结构（联调协议 §4 通用 result）")
        r = job.get("result") or {}
        need = ["dataset_id", "workflow_id", "engine_signature", "parameters",
                "metrics", "artifacts", "checks", "warnings", "summary"]
        missing = [k for k in need if k not in r]
        check("字段齐全", not missing, "缺 " + str(missing) if missing else "9/9")
        check("质量校验全通过", bool(r.get("checks")) and all(r["checks"].values()),
              json.dumps(r.get("checks"), ensure_ascii=False))
        check("metrics 非空", bool(r.get("metrics")), f"{len(r.get('metrics', []))} 项")
        check("artifacts 非空", bool(r.get("artifacts")), f"{len(r.get('artifacts', []))} 个")
        check("事件有记录", len(job.get("events", [])) >= 6, f"{len(job.get('events', []))} 条")
        print("  summary:", r.get("summary"))
        for m in r.get("metrics", [])[:4]:
            print(f"    · {m['label']}: {m['value']} {m['unit']}")

        print("\n6) 产物下载")
        for f in ("change.geojson", "transitions.csv", "summary.json"):
            code = status(f"/runs/{rid}/{f}")
            check(f"/runs/<run>/{f}", code == 200, str(code))

        print("\n7) 工具清单")
        tools = call("/api/agent/tools")
        check("工具已注册", tools["count"] >= 9,
              " / ".join(t["name"] for t in tools["tools"]))
        check("模型没有提交/执行类工具", not any(t["name"].endswith("_submit") for t in tools["tools"]),
              "确认与执行只走公共任务服务")

        print("\n8) 状态接口（前端据此决定对话区是否可用）")
        st = call("/api/agent/status")
        check("status 字段齐全",
              all(k in st for k in ("agent", "tools", "llm_available", "regions", "years")))
        check("llm_available 是布尔真实值", isinstance(st.get("llm_available"), bool),
              f"llm_available={st.get('llm_available')}（未配 key 时为 False 属正常）")
        check("区域目录非空", bool(st.get("regions")), ", ".join(r["id"] for r in st.get("regions", [])))

    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()

    print("\n" + ("全部通过" if not FAILED else f"有 {len(FAILED)} 项失败：{FAILED}"))
    return 0 if not FAILED else 1


if __name__ == "__main__":
    sys.exit(main())
