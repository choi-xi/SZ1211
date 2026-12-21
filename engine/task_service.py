# -*- coding: utf-8 -*-
"""公共任务服务：计划登记、人工确认与原子消费、后台执行、运行查询与运行保护。

server.py 的路由与 engine/agent 的工具共用这一份计划与运行状态：
- Agent 只能登记计划，不能自行确认或执行；确认必须由真实前端请求产生。
- 执行统一走 workflows.execute，不在 Agent 侧另造任务目录和执行器。
"""
from __future__ import annotations

import copy
import json
import os
import threading
import time
import uuid

import research as r
import workflows
import plan_meta

ROOT = r.ROOT
RUNS = r.RUNS
PUBLISHED = ROOT / "data/published_rent"

# ---------- 计划登记与确认 ----------
PLAN_TTL = 1800            # 计划有效期（秒），与 /api/runs 原有语义一致
LOCK = threading.RLock()
PLANS: dict = {}
JOBS: dict = {}


def register_plan(plan: dict) -> dict:
    """登记计划并补齐审计字段；返回深拷贝，调用方后续修改不影响登记内容。"""
    plan_meta.enrich_plan(plan)
    with LOCK:
        plan.setdefault("created_at", time.time())
        PLANS[plan["plan_id"]] = plan
        return copy.deepcopy(plan)


def get_plan(plan_id):
    """取已登记计划的深拷贝；不存在返回 None。"""
    with LOCK:
        p = PLANS.get(plan_id)
        return copy.deepcopy(p) if p is not None else None


def confirm_and_launch(plan_id, confirmed) -> str:
    """真实确认后原子消费计划并启动后台执行。未确认、已消费、已作废、过期一律拒绝。"""
    with LOCK:
        stored = PLANS.get(plan_id)
        if stored is None or confirmed is not True:
            raise ValueError("必须先生成计划并人工确认")
        if stored.get("invalidated"):
            raise ValueError("原计划已失效：" + str(stored.get("invalidated")))
        if (stored.get("approval") or {}).get("consumed"):
            raise ValueError("该计划已执行过一次；如需再次运行，请重新生成计划。")
        created = stored.get("created_at")
        if created and time.time() - created > PLAN_TTL:
            raise ValueError("计划已超过30分钟有效期，请重新生成计划。")
        problems = plan_meta.verify_plan_inputs(stored)
        if problems:
            message = "；".join(problems)
            stored["invalidated"] = message
            raise ValueError("输入数据、模型或代码已变化，原计划已失效，请重新生成计划：" + message)
        p = copy.deepcopy(stored)
        p["approval"] = {"confirmed": True, "time": r.now(),
                         "corrections": p.get("corrections", []), "consumed": True}
        stored["approval"] = p["approval"]      # 消费标记与检查在同一把锁内完成，防止并发重复提交
        return launch(p, (p.get("migration") or {}).get("source_run_id"))


def reject_plan(plan_id, reason="用户修改参数或拒绝执行"):
    """前端返回修改/拒绝后使原计划失效（已消费的计划不受影响）。"""
    if not isinstance(plan_id, str) or not plan_id:
        raise ValueError("plan_id 无效")
    with LOCK:
        plan = PLANS.get(plan_id)
        if plan is None:
            return {"plan_id": plan_id, "rejected": False, "message": "计划不存在或已过期"}
        if (plan.get("approval") or {}).get("consumed"):
            raise ValueError("该计划已执行，不能作废；如需重跑请重新生成计划")
        plan["invalidated"] = str(reason or "用户修改参数或拒绝执行")[:200]
        return {"plan_id": plan_id, "rejected": True, "message": "原计划已失效，需重新生成计划"}


# ---------- 运行查询 ----------
def find_job(rid):
    if not isinstance(rid, str) or len(rid) != 32 or any(c not in "0123456789abcdef" for c in rid):
        return None
    with LOCK:
        job = copy.deepcopy(JOBS.get(rid))
    if job is not None:
        return job
    file = RUNS / rid / "job.json"
    if file.is_file():
        job = json.loads(file.read_text(encoding="utf-8"))
        if job["state"] == "running":
            job.update(state="error", message="服务已重启，运行未写入完成记录。")
        return job
    return None


# ---------- 最近 5 次普通连续执行运行管理（P0-5） ----------
RETENTION_FILE = ROOT / "data" / "runs_retention.json"
CLEANUP_LOG = ROOT / "data" / "qa" / "runs_cleanup.log"
KEEP_NORMAL = 5
REPARSE_ATTRIBUTE = 0x400  # Windows 目录联接/符号链接的 reparse point 标记


def _retention():
    try:
        d = json.loads(RETENTION_FILE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {"auto_cleanup_enabled": False, "pinned": []}


def _save_retention(d):
    RETENTION_FILE.parent.mkdir(parents=True, exist_ok=True)
    r.dump(RETENTION_FILE, d)


def _published_run_ids():
    ids = set()
    try:
        for f in PUBLISHED.glob("*/publication.json"):
            try:
                ids.add(json.loads(f.read_text(encoding="utf-8")).get("run_id"))
            except Exception:
                pass
    except Exception:
        pass
    return ids


def _referenced_run_ids():
    """被其他运行作为迁移基准或来源引用的运行集合（扫描 job.json，规模小可接受）。"""
    refs = set()
    if RUNS.is_dir():
        for d in RUNS.iterdir():
            f = d / "job.json"
            if not f.is_file():
                continue
            try:
                job = json.loads(f.read_text(encoding="utf-8"))
                p = job.get("plan") or {}
                approval = p.get("approval") if isinstance(p.get("approval"), dict) else {}
                for src in ((p.get("migration") or {}).get("source_run_id"),
                            approval.get("source_run_id"), job.get("transfer_from")):
                    if src:
                        refs.add(src)
            except Exception:
                pass
    return refs


def _finished_epoch(job, d):
    t = (job.get("approval") or {}).get("time") if isinstance(job.get("approval"), dict) else None
    if t:
        try:
            return __import__("datetime").datetime.fromisoformat(t).timestamp()
        except Exception:
            pass
    try:
        return d.stat().st_mtime
    except Exception:
        return 0.0


def _is_link(d):
    try:
        st = os.lstat(d)
        return os.path.islink(d) or bool(getattr(st, "st_file_attributes", 0) & REPARSE_ATTRIBUTE)
    except OSError:
        return True


def runs_manage():
    """运行清单与清理预览；只报告，不删除。"""
    ret = _retention()
    pinned = set(ret.get("pinned", []))
    published = _published_run_ids()
    refs = _referenced_run_ids()
    with LOCK:
        active = {rid for rid, j in JOBS.items() if j.get("state") == "running"}
    rows = []
    finished = []
    if RUNS.is_dir():
        for d in sorted(RUNS.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if not d.is_dir():
                continue
            rid = d.name
            legal = len(rid) == 32 and all(c in "0123456789abcdef" for c in rid)
            job = find_job(rid)
            origin = ("agent" if (d / "chat_record.json").is_file()
                      else ("migration" if ((job or {}).get("plan") or {}).get("migration") else "workflow"))
            reason = None
            if not legal or job is None:
                reason = "无有效运行记录（未能识别归属），不参与清理"
            elif rid in active:
                reason = "正在运行"
            elif rid in pinned:
                reason = "用户固定保留"
            elif origin == "agent":
                reason = "Agent 对话与工具运行证据"
            elif rid in published:
                reason = "已发布正式研究成果"
            elif rid in refs:
                reason = "被迁移或其他运行引用"
            row = {"run_id": rid, "state": (job or {}).get("state", "unknown"),
                   "pipeline": ((job or {}).get("plan") or {}).get("pipeline"),
                   "finished_at": _finished_epoch(job or {}, d) if job else None,
                   "pinned": rid in pinned, "origin": origin, "protected": bool(reason), "reason": reason}
            rows.append(row)
            if not reason and row["state"] in ("success", "error"):
                finished.append(row)
    finished.sort(key=lambda x: x["finished_at"] or 0, reverse=True)
    deletable = finished[KEEP_NORMAL:]
    return {"keep_normal": KEEP_NORMAL, "auto_cleanup_enabled": bool(ret.get("auto_cleanup_enabled")),
            "rows": rows, "deletable": [x["run_id"] for x in deletable],
            "finished_count": len(finished)}


def runs_cleanup(confirm=False):
    """首次调用返回预览；confirm=True 时执行删除并启用后续自动清理。"""
    manage = runs_manage()
    ret = _retention()
    if not confirm:
        manage["action"] = "preview"
        manage["message"] = "预览：以下未受保护运行将按完成时间排序，仅保留最近 %d 次；确认后删除并启用自动清理。" % KEEP_NORMAL
        return manage
    if not manage["deletable"]:
        ret["auto_cleanup_enabled"] = True
        _save_retention(ret)
        manage["action"] = "noop"
        manage["deleted"] = []
        manage["message"] = "没有可清理的运行。"
        return manage
    deleted = []
    with LOCK:
        active = {rid for rid, j in JOBS.items() if j.get("state") == "running"}
        published = _published_run_ids()
        refs = _referenced_run_ids()
        for rid in manage["deletable"]:
            d = RUNS / rid
            if not (len(rid) == 32 and all(c in "0123456789abcdef" for c in rid)):
                continue
            base = RUNS.resolve()
            if not d.resolve().is_relative_to(base) or not d.is_dir():
                continue
            if _is_link(d) or rid in active or rid in published or rid in refs:
                continue
            try:
                import shutil
                shutil.rmtree(d)
                JOBS.pop(rid, None)
                deleted.append(rid)
                CLEANUP_LOG.parent.mkdir(parents=True, exist_ok=True)
                with open(CLEANUP_LOG, "a", encoding="utf-8") as log:
                    log.write("%s deleted %s (%s)\n" % (r.now(), rid, "auto"))
            except OSError as exc:
                with open(CLEANUP_LOG, "a", encoding="utf-8") as log:
                    log.write("%s FAILED %s %s\n" % (r.now(), rid, exc))
        ret["auto_cleanup_enabled"] = True
        _save_retention(ret)
    manage["action"] = "deleted"
    manage["deleted"] = deleted
    manage["message"] = "已删除 %d 次运行并启用自动清理（固定、发布、导入、Agent 与被引用成果不在清理范围）。" % len(deleted)
    return manage


def pin_run(rid, pinned):
    """固定或取消固定某次运行；返回更新后的运行清单。"""
    if not find_job(rid):
        raise ValueError("运行不存在")
    with LOCK:
        ret = _retention()
        pins = set(ret.get("pinned", []))
        (pins.add if pinned else pins.discard)(rid)
        ret["pinned"] = sorted(pins)
        _save_retention(ret)
    return runs_manage()


# ---------- 后台执行 ----------
def launch(plan, transfer_from=None):
    rid = uuid.uuid4().hex
    job = {"run_id": rid, "state": "running", "plan": plan, "events": [], "transfer_from": transfer_from}
    d = RUNS / rid
    d.mkdir(parents=True)
    r.dump(d / "plan.json", plan)

    def persist():
        tmp = d / "job.pending.json"
        r.dump(tmp, job)
        tmp.replace(d / "job.json")

    persist()
    with LOCK:
        JOBS[rid] = job

    def emit(ev):
        with LOCK:
            job["events"].append(ev)
            persist()

    def worker():
        try:
            result = workflows.execute(plan, d, emit)
            with LOCK:
                job.update(state="success", result=result)
                persist()
        except Exception as exc:
            with LOCK:
                job.pop("result", None)
                job.update(state="error", message=str(exc))
                persist()
        finally:
            # 运行真实结束且 job.json 已持久化后才触发自动清理；未启用时仅记录预览。
            try:
                if _retention().get("auto_cleanup_enabled"):
                    runs_cleanup(confirm=True)
            except Exception:
                pass

    threading.Thread(target=worker, daemon=True).start()
    return rid
