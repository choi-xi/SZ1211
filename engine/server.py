"""Local-only demo server. Run python engine/server.py. No SuperMap, no API key required.
6号 Agent / DeepSeek function-call planning is intentionally left pending.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote, parse_qs
from pathlib import Path
import json, threading, mimetypes, uuid, traceback, copy
import socket, os, sys, time, atexit, signal, subprocess
try:
    import proj_fix; proj_fix.fix_proj(verbose=False)   # 修 PROJ_LIB 被 PostGIS 抢占导致的 EPSG 报错
except ImportError:
    pass
import pandas as pd
import research as r
import advanced_research as ar
import group_results as gr
import composite_report as creport
import composite_run_report as crun
import composite_full_report as cfull
import workflows
import task_service
import transfer_plan
import plan_meta
from task_service import (PLANS, JOBS, LOCK, find_job, launch, runs_manage, runs_cleanup,
                          register_plan, confirm_and_launch, pin_run, reject_plan, _retention)

ROOT=r.ROOT; WEB=ROOT/"web"; RUNS=r.RUNS
def _agent_llm_ready():
    """AI 规划是否真的可用（有 key 且 openai 装得上）。失败一律视为不可用。"""
    try:
        from agent.planner import llm_ready
        return bool(llm_ready())
    except Exception:
        return False
def catalog():
    return {"city":r.CONFIG["city"],"dataset_id":r.CONFIG["dataset_id"],"years":list(r.YEARS),
            "regions":list(r.REGIONS.values()),"engine_signature":r.SIGNATURE,
            "steps":list(r.STEPS),"warnings":r.WARNINGS,"class_legend":r.GROUPS,
            "change_legend":r.CHANGE_COLORS,"cesium_local":(WEB/"vendor"/"cesium"/"Cesium.js").is_file(),
            "ai_available":_agent_llm_ready(),"agent_available":True,
            "workflows":[{"id":key,"label":label} for key,(label,_) in workflows.REGISTRY.items()]}
# find_job / 运行保护 / launch 已迁到 engine/task_service.py（server 路由与 agent 工具共用）
ROOT_STR = str(ROOT)
ROOT_ALT = ROOT_STR.replace("\\", "/")
PID_FILE = ROOT / ".server.pid"
_SERVER = None

class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    """Bind one port exclusively on Windows; prevent duplicate listeners."""
    allow_reuse_address = False
    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()

def _run(argv, timeout=6):
    try:
        return subprocess.run(argv, capture_output=True, text=True,
                              encoding="utf-8", errors="replace",
                              timeout=timeout).stdout.strip()
    except Exception:
        return ""

def _pid_alive(pid):
    out = _run(["tasklist", "/FI", f"PID eq {pid}", "/NH"])
    return str(pid) in out

def _process_name(pid):
    out = _run(["tasklist", "/FI", f"PID eq {pid}", "/NH"])
    low = out.lower()
    if "pythonw.exe" in low: return "pythonw.exe"
    if "python.exe" in low: return "python.exe"
    return ""

def _command_line(pid):
    ps = ["powershell", "-NoProfile", "-Command",
          f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine"]
    return _run(ps, timeout=8)

def _is_project_server(pid):
    name = _process_name(pid)
    if name not in ("python.exe", "pythonw.exe"):
        return False
    cmd = _command_line(pid)
    if not cmd:
        return False
    has_script = "server.py" in cmd.replace("/", "\\")
    has_root = ROOT_STR in cmd or ROOT_ALT in cmd
    return has_script and has_root

def _listening_pids(port):
    out = _run(["netstat", "-ano", "-p", "TCP"], timeout=8)
    pids = set()
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 5 or parts[0] != "TCP":
            continue
        if parts[3] != "LISTENING" or not parts[1].endswith(f":{port}"):
            continue
        try:
            pids.add(int(parts[4]))
        except ValueError:
            pass
    return pids

def _kill(pid):
    _run(["taskkill", "/PID", str(pid), "/F"])

def terminate_old(port):
    """Stop only this project's server.py processes listening on port."""
    stopped = 0
    try:
        data = json.loads(PID_FILE.read_text(encoding="utf-8"))
        old = int(data.get("pid", 0))
        if old and old != os.getpid() and _is_project_server(old):
            _kill(old)
            print(f"[cleanup] stopped old server PID={old} (pid file)", flush=True)
            stopped += 1
    except Exception:
        pass

    for pid in sorted(_listening_pids(port)):
        if pid == os.getpid():
            continue
        if not _is_project_server(pid):
            print(f"[cleanup] skipped PID={pid} on port {port} (not identified as this project)", flush=True)
            continue
        _kill(pid)
        print(f"[cleanup] stopped old server PID={pid} (port {port})", flush=True)
        stopped += 1
    try:
        if PID_FILE.exists():
            PID_FILE.unlink()
    except Exception:
        pass
    return stopped

def write_pid(port):
    PID_FILE.write_text(json.dumps({"pid": os.getpid(), "port": port}), encoding="utf-8")

def cleanup_pid():
    try:
        data = json.loads(PID_FILE.read_text(encoding="utf-8"))
        if int(data.get("pid", 0)) == os.getpid():
            PID_FILE.unlink()
    except Exception:
        pass

def _signal_handler(signum, frame):
    cleanup_pid()
    if _SERVER is not None:
        try:
            _SERVER.server_close()
        except Exception:
            pass
    sys.exit(0)

class Handler(BaseHTTPRequestHandler):
    def respond(self,obj,status=200):
        payload=json.dumps(obj,ensure_ascii=False,allow_nan=False).encode()
        self.send_response(status);self.send_header("Content-Type","application/json; charset=utf-8")
        self.send_header("Content-Length",str(len(payload)));self.send_header("Cache-Control","no-store")
        self.end_headers();self.wfile.write(payload)
    def sendfile(self,folder,rel):
        path=(folder/rel).resolve()
        if not path.is_relative_to(folder.resolve()) or not path.is_file():return self.respond({"error":"文件不存在"},404)
        data=path.read_bytes()
        ct={"geojson":"application/geo+json","js":"text/javascript","wasm":"application/wasm","css":"text/css"}.get(path.suffix[1:],mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_response(200);self.send_header("Content-Type",ct);self.send_header("Content-Length",str(len(data)))
        if path.suffix[1:].lower() in ("html","js","css"):
            self.send_header("Cache-Control","no-store")
        self.end_headers();self.wfile.write(data)
    def send_run_archive(self,tail):
        """打包某次运行（可指定子目录如 commercial）为 zip 下载。不依赖内存 JOBS，重启后旧运行仍可下载。"""
        import io,zipfile
        rid,_,sub=tail.partition("/")
        if len(rid)!=32 or any(c not in "0123456789abcdef" for c in rid):return self.respond({"error":"运行不存在"},404)
        base=(RUNS/rid).resolve()
        target=((base/sub).resolve() if sub else base)
        if not target.is_dir() or not target.is_relative_to(base):return self.respond({"error":"运行产物不存在"},404)
        buf=io.BytesIO()
        with zipfile.ZipFile(buf,"w",zipfile.ZIP_DEFLATED) as zf:
            for f in sorted(target.rglob("*")):
                if f.is_file():zf.write(f,f.relative_to(target))
        data=buf.getvalue()
        self.send_response(200)
        self.send_header("Content-Type","application/zip")
        self.send_header("Content-Disposition","attachment; filename=rent_"+(sub+"_" if sub else "")+rid[:8]+".zip")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers();self.wfile.write(data)
    def do_GET(self):
        path=unquote(urlparse(self.path).path)
        try:
            if path=="/api/catalog":return self.respond(catalog())
            if path=="/api/research/summary":
                return self.respond({"centroids":{k:v for k,v in ar.centroid_trajectory().items() if k!="geojson"},"market":ar.land_market_stages(),"default_matrix":ar.transition_matrix(r.YEARS[0],r.YEARS[-1])})
            if path=="/api/research/matrix":
                q=parse_qs(urlparse(self.path).query)
                try:
                    a,b=int(q["start"][0]),int(q["end"][0])
                    return self.respond(ar.transition_matrix(a,b))
                except (ValueError,KeyError,IndexError) as e:return self.respond({"error":str(e)},400)
            if path=="/api/research/centroids":
                return self.respond(ar.centroid_trajectory()["geojson"])
            if path=="/api/composite/report/meta":
                return self.respond(creport.meta())
            if path=="/api/composite/report/runs":
                return self.respond(cfull.list_runs())
            if path=="/api/composite/report":
                qs=parse_qs(urlparse(self.path).query, keep_blank_values=True)
                rid=(qs.get("run_id") or [""])[0].strip()
                try:
                    if "run_id" in qs:
                        return self.respond(cfull.build(rid))
                    return self.respond(creport.build(
                        question=(qs.get("q") or [""])[0], topic=(qs.get("topic") or ["auto"])[0],
                        area=(qs.get("area") or [""])[0],
                        n=(qs.get("n") or ["1"])[0],
                        rent_type=(qs.get("rent") or [""])[0]))
                except (ValueError, KeyError, FileNotFoundError, OSError) as e:
                    return self.respond({"ok":False,"error":f"指定运行报告生成失败：{e}"},400)
                except Exception as e:
                    traceback.print_exc()
                    return self.respond({"ok":False,"error":f"报告生成失败：{e}"},500)
            if path=="/api/group-results":return self.respond(gr.catalog())
            if path=="/api/rent/datasets":
                from rent.import_http import catalog as rent_catalog, check_origin
                check_origin(self)
                return self.respond(rent_catalog())
            if path=="/api/rent/catalog":
                from rent.workflow import CONFIG, STEPS, ENGINE_VERSION
                from rent.import_http import catalog as rent_catalog
                return self.respond({"datasets":rent_catalog(),"defaults":CONFIG["defaults"],
                                     "scales_m":CONFIG["scales_m"],"regions":CONFIG["regions"],
                                     "steps":STEPS,"engine_signature":ENGINE_VERSION})
            if path=="/api/rent/inspect":
                from rent.datasets import inspect
                try:return self.respond(inspect(parse_qs(urlparse(self.path).query).get("dataset",[""])[0]))
                except (ValueError,OSError) as exc:return self.respond({"error":str(exc)},400)
            if path=="/api/rent/baselines":
                from rent.workflow import ENGINE_VERSION, PIPELINE
                found=[]
                if RUNS.is_dir():
                    for directory in sorted(RUNS.iterdir(),key=lambda d:d.stat().st_mtime,reverse=True):
                        job=find_job(directory.name)
                        if (job and job["state"]=="success" and job["plan"]["pipeline"]==PIPELINE
                                and job["plan"]["engine_signature"] in (ENGINE_VERSION,"unified-standard") and len(job["plan"]["datasets"])==1):
                            if plan_meta.verify_plan_inputs(job["plan"]):continue   # 只列出仍兼容的基准
                            found.append({"run_id":job["run_id"],"plan":job["plan"],
                                          "engine_signature":job["plan"]["engine_signature"],
                                          "state":job["state"]})
                return self.respond(found)
            if path=="/api/baselines":
                """持久化成功基准列表：从 runs 目录 job.json 读取，页面刷新与重启后仍可用。"""
                pipeline=parse_qs(urlparse(self.path).query).get("pipeline",[""])[0]
                found=[]
                if RUNS.is_dir() and pipeline:
                    for directory in sorted(RUNS.iterdir(),key=lambda d:d.stat().st_mtime,reverse=True):
                        if not directory.is_dir():continue
                        job=find_job(directory.name)
                        if job and job.get("state")=="success" and (job.get("plan") or {}).get("pipeline")==pipeline:
                            if plan_meta.verify_plan_inputs(job["plan"]):continue   # 只列出仍兼容的基准
                            found.append({"run_id":job["run_id"],"plan":job["plan"],"state":job["state"]})
                        if len(found)>=20:break
                return self.respond(found)
            if path=="/api/rent/publications":
                from rent import publish
                return self.respond(publish.catalog())
            if path=="/api/rent/publish-check":
                from rent import publish
                try:return self.respond(publish.preview(publish.load_job(parse_qs(urlparse(self.path).query).get("run_id",[""])[0])))
                except ValueError as exc:return self.respond({"error":str(exc)},400)
            if path.startswith("/published-rent/"):
                from rent import publish
                return self.sendfile(publish.PUB_ROOT,path[len("/published-rent/"):])
            if path.startswith("/group-results/"):
                try:
                    _,module,rel=path.strip("/").split("/",2)
                    f=gr.artifact(module,rel)
                    return self.sendfile(f.parent,f.name)
                except (ValueError,KeyError):return self.respond({"error":"成果文件未注册或不可用"},404)
            if path=="/api/history":
                stats=pd.read_csv(r.DATA/"landuse"/"landuse_yearly_stats.csv")
                econ=pd.read_csv(r.DATA/"economy"/"city_annual.csv")
                land=pd.read_csv(r.DATA/"economy"/"land_grant_annual.csv")
                ev=pd.read_csv(r.DATA/"history"/"events.csv")
                plans=pd.read_csv(r.DATA/"history"/"plans.csv")
                return self.respond({"land":r.records(stats),"economy":r.records(econ),"revenue":r.records(land),"events":r.records(ev),"plans":r.records(plans)})
            if path=="/api/runs/manage":return self.respond(runs_manage())
            if path.startswith("/api/runs/"):
                job=find_job(path.split("/")[-1])
                return self.respond(job if job else {"error":"运行不存在"},200 if job else 404)
            if path.startswith("/runs/") and path.endswith("/archive.zip"):return self.send_run_archive(path[len("/runs/"):-len("/archive.zip")])
            if path.startswith("/runs/"):return self.sendfile(RUNS,path[len("/runs/"):])
            if path.startswith("/api/agent/chat/runs/"):
                from agent import map_chat
                res=map_chat.get(path.split("/")[-1]);return self.respond(res,404 if res.get("error") else 200)
            if path.startswith("/api/agent"):
                from agent import adapter
                res=adapter.handle_get(path,parse_qs(urlparse(self.path).query))
                return self.respond(res,404 if res.get("error") else 200)
            if path.startswith("/api/"):return self.respond({"error":"未知API"},404)
            return self.sendfile(WEB,path.lstrip("/") or "index.html")
        except Exception as exc:return self.respond({"error":str(exc)},500)
    def do_POST(self):
        path=urlparse(self.path).path
        try:
            if path.startswith("/api/rent/import/"):
                from rent import import_http
                import_http.check_origin(self)
                if path=="/api/rent/import/inspect":return self.respond(import_http.inspect_upload(self))
            length=int(self.headers.get("Content-Length",0))
            if length>100000:raise ValueError("输入过长")
            b=json.loads(self.rfile.read(length))
            if path in ("/api/rent/import/register","/api/rent/import/preview"):
                return self.respond(import_http.staged(b,path.endswith("/register")))
            if path=="/api/group-v7/plan":
                import group_v7
                if b.get("mode")=="ai":
                    from agent.planner import ai_group_plan
                    p=ai_group_plan(b.get("question",""),b.get("pipeline"),b.get("theme","dark"),
                                    b.get("theme","dark"))
                else:
                    p=group_v7.make_plan(b)
                return self.respond(register_plan(p))
            if path in ("/api/rent/plan","/api/rent/migration-plan"):
                from rent import workflow
                if path=="/api/rent/plan":
                    if b.get("mode")=="ai":
                        from agent.planner import ai_rent_plan
                        p=ai_rent_plan(b.get("question",""),
                                       {"datasets":b.get("datasets") or ["all"],
                                        "parameters":b.get("parameters") or {}})
                    else:
                        p=workflow.make_plan(b)
                else:
                    source=find_job(b.get("source_run_id"))
                    if b.get("ai") is True:
                        from agent.planner import ai_rent_migration
                        p=ai_rent_migration(source,b.get("question",""),b)
                    else:
                        p=workflow.migration(source,b)
                return self.respond(register_plan(p))
            if path=="/api/workflow/route":
                from agent.planner import ai_route_task
                return self.respond(ai_route_task(b.get("question","")))
            if path=="/api/rent/publish":
                from rent import publish
                job=find_job(b.get("run_id")) or publish.load_job(b.get("run_id"))
                record=publish.publish(job,b.get("confirmed") is True)
                return self.respond({"publication_id":record["publication_id"],"run_id":record["run_id"],
                                     "published_at":record["published_at"],"checks":record["checks"],
                                     "usage":record["usage"],"scale_status":record["scale_status"]})
            if path=="/api/plan":
                if b.get("mode")=="ai":
                    from agent.planner import ai_plan
                    p=ai_plan(b.get("question",""),b.get("start_year"),b.get("end_year"),
                              b.get("region_id","all"))
                else:p=r.make_plan(b["start_year"],b["end_year"],b["region_id"],question=b.get("question",""))
                return self.respond(register_plan(p))
            if path=="/api/runs":
                return self.respond({"run_id":confirm_and_launch(b.get("plan_id"),b.get("confirmed"))})
            if path=="/api/plans/reject":
                return self.respond(reject_plan(b.get("plan_id"),b.get("reason") or "用户返回修改或拒绝执行"))
            if path=="/api/transfer":
                src=find_job(b.get("source_run_id"))
                if not src or src["state"]!="success" or src["plan"]["pipeline"]!="land-change-v1":
                    raise ValueError("须先有成功的历史基准运行")
                import plan_meta
                problems=plan_meta.verify_plan_inputs(src["plan"])
                if problems:
                    raise ValueError("基准运行依赖的输入或模型已变化，请重新运行基准："+"；".join(problems))
                if b.get("ai") is True:
                    from agent.planner import ai_transfer_plan
                    p=ai_transfer_plan(src,b.get("question",""),b.get("region_id"))
                else:
                    p=transfer_plan.make_transfer_plan(src,b.get("region_id"))
                p=register_plan(p)
                # 兼容旧的手动入口：旧前端直接带 confirmed=true 时，仍走同一公共确认服务
                # 原子消费计划后再启动执行；新前端应使用计划卡确认并调用 /api/runs。
                if b.get("confirmed") is True:
                    return self.respond({"run_id":confirm_and_launch(p["plan_id"],True),
                                         "plan_id":p["plan_id"],"plan":p})
                return self.respond(p)
            if path=="/api/runs/pin":
                return self.respond(pin_run(b.get("run_id"),b.get("pinned")))
            if path=="/api/runs/cleanup":
                return self.respond(runs_cleanup(b.get("confirm") is True))
            if path=="/api/agent/chat/runs":
                from agent import map_chat
                return self.respond(map_chat.start(b))
            if path.startswith("/api/agent/chat/runs/") and path.endswith("/confirm"):
                from agent import map_chat
                return self.respond(map_chat.confirm(path.split("/")[-2],b))
            if path.startswith("/api/agent/"):
                from agent import adapter
                if path=="/api/agent/plan":return self.respond(adapter.post_plan(b))
                if path=="/api/agent/runs":return self.respond(adapter.post_runs(b))
                if path=="/api/agent/chat":return self.respond(adapter.post_chat(b))
                return self.respond({"error":"未知agent接口"},404)
            return self.respond({"error":"未知API"},404)
        except Exception as exc:return self.respond({"error":str(exc)},400)
def serve(port=8011):
    global _SERVER
    for attempt in range(3):
        terminate_old(port)
        try:
            _SERVER=ExclusiveThreadingHTTPServer(("127.0.0.1",port),Handler)
            break
        except OSError as exc:
            if attempt == 2:
                print(f"FAILED to bind 127.0.0.1:{port}: {exc}. "
                      "Close the program using this port or set PORT to another value.",
                      file=sys.stderr, flush=True)
                sys.exit(1)
            time.sleep(1)
    write_pid(port)
    atexit.register(cleanup_pid)
    signal.signal(signal.SIGINT, _signal_handler)
    signal.signal(signal.SIGTERM, _signal_handler)
    print(f"Urban Spatial Lab: http://127.0.0.1:{port}",flush=True)
    # 启动安全检查：仅在用户已启用自动清理时，按同一套保护规则清理；否则只统计。
    try:
        if _retention().get("auto_cleanup_enabled"):runs_cleanup(confirm=True)
        else:print("[runs] 自动清理未启用；可在连续执行面板查看运行管理并确认。",flush=True)
    except Exception:
        pass
    # 预热 group_results 校验缓存（含 7 个逐日信令图层），避免首屏 /api/group-results 和首张地图排队过久。
    try:
        gr.catalog()
    except Exception:
        pass
    try:
        _SERVER.serve_forever()
    finally:
        cleanup_pid()
        _SERVER.server_close()
if __name__=="__main__":
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument("--port",type=int,default=8011)
    ap.add_argument("--stop",action="store_true",help="stop this project's server on the given port and exit")
    args=ap.parse_args()
    if args.stop:
        n=terminate_old(args.port)
        print(f"[stopped {n} process(es)]" if n else
              f"Port {args.port} is not occupied by this project's server.py.",flush=True)
    else:
        serve(args.port)
