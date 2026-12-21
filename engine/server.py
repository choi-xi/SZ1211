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
import workflows

ROOT=r.ROOT; WEB=ROOT/"web"; RUNS=r.RUNS
PUBLISHED=ROOT/"data/published_rent"
PLANS={}; JOBS={}; LOCK=threading.RLock()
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
def find_job(rid):
    if not isinstance(rid,str) or len(rid)!=32 or any(c not in "0123456789abcdef" for c in rid):
        return None
    with LOCK:job=copy.deepcopy(JOBS.get(rid))
    if job is not None:return job
    file=RUNS/rid/"job.json"
    if file.is_file():
        job=json.loads(file.read_text(encoding="utf-8"))
        if job["state"]=="running":
            job.update(state="error",message="服务已重启，运行未写入完成记录。")
        return job
    return None

# ---------- 最近 5 次普通连续执行运行管理（P0-5） ----------
RETENTION_FILE=ROOT/"data"/"runs_retention.json"
CLEANUP_LOG=ROOT/"data"/"qa"/"runs_cleanup.log"
KEEP_NORMAL=5
REPARSE_ATTRIBUTE=0x400  # Windows 目录联接/符号链接的 reparse point 标记

def _retention():
    try:
        d=json.loads(RETENTION_FILE.read_text(encoding="utf-8"))
        return d if isinstance(d,dict) else {}
    except Exception:
        return {"auto_cleanup_enabled":False,"pinned":[]}

def _save_retention(d):
    RETENTION_FILE.parent.mkdir(parents=True,exist_ok=True)
    r.dump(RETENTION_FILE,d)

def _published_run_ids():
    ids=set()
    try:
        for f in PUBLISHED.glob("*/publication.json"):
            try:ids.add(json.loads(f.read_text(encoding="utf-8")).get("run_id"))
            except Exception:pass
    except Exception:pass
    return ids

def _referenced_run_ids():
    """被其他运行作为迁移基准或来源引用的运行集合（扫描 job.json，规模小可接受）。"""
    refs=set()
    if RUNS.is_dir():
        for d in RUNS.iterdir():
            f=d/"job.json"
            if not f.is_file():continue
            try:
                job=json.loads(f.read_text(encoding="utf-8"))
                p=job.get("plan") or {}
                approval=p.get("approval") if isinstance(p.get("approval"),dict) else {}
                for src in ((p.get("migration") or {}).get("source_run_id"),approval.get("source_run_id"),job.get("transfer_from")):
                    if src:refs.add(src)
            except Exception:pass
    return refs

def _finished_epoch(job,d):
    t=(job.get("approval") or {}).get("time") if isinstance(job.get("approval"),dict) else None
    if t:
        try:return __import__("datetime").datetime.fromisoformat(t).timestamp()
        except Exception:pass
    try:return d.stat().st_mtime
    except Exception:return 0.0

def _is_link(d):
    try:
        st=os.lstat(d)
        return os.path.islink(d) or bool(getattr(st,"st_file_attributes",0)&REPARSE_ATTRIBUTE)
    except OSError:
        return True

def runs_manage():
    """运行清单与清理预览；只报告，不删除。"""
    ret=_retention();pinned=set(ret.get("pinned",[]))
    published=_published_run_ids();refs=_referenced_run_ids()
    with LOCK:active={rid for rid,j in JOBS.items() if j.get("state")=="running"}
    rows=[];finished=[]
    if RUNS.is_dir():
        for d in sorted(RUNS.iterdir(),key=lambda x:x.stat().st_mtime,reverse=True):
            if not d.is_dir():continue
            rid=d.name
            legal=len(rid)==32 and all(c in "0123456789abcdef" for c in rid)
            job=find_job(rid)
            origin="agent" if (d/"chat_record.json").is_file() else ("migration" if ((job or {}).get("plan") or {}).get("migration") else "workflow")
            reason=None
            if not legal or job is None:reason="无有效运行记录（未能识别归属），不参与清理"
            elif rid in active:reason="正在运行"
            elif rid in pinned:reason="用户固定保留"
            elif origin=="agent":reason="Agent 对话与工具运行证据"
            elif rid in published:reason="已发布正式研究成果"
            elif rid in refs:reason="被迁移或其他运行引用"
            row={"run_id":rid,"state":(job or {}).get("state","unknown"),
                 "pipeline":((job or {}).get("plan") or {}).get("pipeline"),
                 "finished_at":_finished_epoch(job or {},d) if job else None,
                 "pinned":rid in pinned,"origin":origin,"protected":bool(reason),"reason":reason}
            rows.append(row)
            if not reason and row["state"] in ("success","error"):finished.append(row)
    finished.sort(key=lambda x:x["finished_at"] or 0,reverse=True)
    deletable=finished[KEEP_NORMAL:]
    return {"keep_normal":KEEP_NORMAL,"auto_cleanup_enabled":bool(ret.get("auto_cleanup_enabled")),
            "rows":rows,"deletable":[x["run_id"] for x in deletable],
            "finished_count":len(finished)}

def runs_cleanup(confirm=False):
    """首次调用返回预览；confirm=True 时执行删除并启用后续自动清理。"""
    manage=runs_manage()
    ret=_retention()
    if not confirm:
        manage["action"]="preview"
        manage["message"]="预览：以下未受保护运行将按完成时间排序，仅保留最近 %d 次；确认后删除并启用自动清理。" % KEEP_NORMAL
        return manage
    if not manage["deletable"]:
        ret["auto_cleanup_enabled"]=True;_save_retention(ret)
        manage["action"]="noop";manage["deleted"]=[];manage["message"]="没有可清理的运行。"
        return manage
    deleted=[]
    with LOCK:
        active={rid for rid,j in JOBS.items() if j.get("state")=="running"}
        published=_published_run_ids();refs=_referenced_run_ids()
        for rid in manage["deletable"]:
            d=RUNS/rid
            if not (len(rid)==32 and all(c in "0123456789abcdef" for c in rid)):continue
            base=RUNS.resolve()
            if not d.resolve().is_relative_to(base) or not d.is_dir():continue
            if _is_link(d) or rid in active or rid in published or rid in refs:continue
            try:
                import shutil;shutil.rmtree(d)
                JOBS.pop(rid,None);deleted.append(rid)
                CLEANUP_LOG.parent.mkdir(parents=True,exist_ok=True)
                with open(CLEANUP_LOG,"a",encoding="utf-8") as log:
                    log.write("%s deleted %s (%s)\n"%(r.now(),rid,"auto"))
            except OSError as exc:
                with open(CLEANUP_LOG,"a",encoding="utf-8") as log:
                    log.write("%s FAILED %s %s\n"%(r.now(),rid,exc))
        ret["auto_cleanup_enabled"]=True;_save_retention(ret)
    manage["action"]="deleted";manage["deleted"]=deleted
    manage["message"]="已删除 %d 次运行并启用自动清理（固定、发布、导入、Agent 与被引用成果不在清理范围）。"%len(deleted)
    return manage


def launch(plan,transfer_from=None):
    rid=uuid.uuid4().hex
    job={"run_id":rid,"state":"running","plan":plan,"events":[],"transfer_from":transfer_from}
    d=RUNS/rid
    d.mkdir(parents=True)
    r.dump(d/"plan.json",plan)
    def persist():
        tmp=d/"job.pending.json"
        r.dump(tmp,job)
        tmp.replace(d/"job.json")
    persist()
    with LOCK:JOBS[rid]=job
    def emit(ev):
        with LOCK:
            job["events"].append(ev)
            persist()
    def worker():
        try:
            result=workflows.execute(plan,d,emit)
            with LOCK:
                job.update(state="success",result=result)
                persist()
        except Exception as exc:
            with LOCK:
                job.pop("result",None)
                job.update(state="error",message=str(exc))
                persist()
        finally:
            # 运行真实结束且 job.json 已持久化后才触发自动清理；未启用时仅记录预览。
            try:
                if _retention().get("auto_cleanup_enabled"):runs_cleanup(confirm=True)
            except Exception:pass
    threading.Thread(target=worker,daemon=True).start()
    return rid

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
                p=group_v7.make_plan(b)
                with LOCK:p.setdefault("created_at",time.time());PLANS[p["plan_id"]]=p
                return self.respond(p)
            if path in ("/api/rent/plan","/api/rent/migration-plan"):
                from rent import workflow
                p=(workflow.make_plan(b) if path=="/api/rent/plan" else
                   workflow.migration(find_job(b.get("source_run_id")),b))
                with LOCK:p.setdefault("created_at",time.time());PLANS[p["plan_id"]]=p
                return self.respond(p)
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
                with LOCK:p.setdefault("created_at",time.time());PLANS[p["plan_id"]]=p
                return self.respond(p)
            if path=="/api/runs":
                with LOCK:p=copy.deepcopy(PLANS.get(b.get("plan_id")))
                if p is None or b.get("confirmed") is not True:raise ValueError("必须先生成计划并人工确认")
                if (p.get("approval") or {}).get("consumed"):raise ValueError("该计划已执行过一次；如需再次运行，请重新生成计划。")
                created=p.get("created_at")
                if created and time.time()-created>1800:raise ValueError("计划已超过30分钟有效期，请重新生成计划。")
                p["approval"]={"confirmed":True,"time":r.now(),"corrections":p.get("corrections",[]),"consumed":True}
                with LOCK:
                    stored=PLANS.get(p["plan_id"])
                    if stored is not None:stored["approval"]=p["approval"]
                return self.respond({"run_id":launch(p,p.get("migration",{}).get("source_run_id"))})
            if path=="/api/transfer":
                src=find_job(b.get("source_run_id"))
                if not src or src["state"]!="success" or src["plan"]["pipeline"]!="land-change-v1":raise ValueError("须先有成功的历史基准运行")
                if b.get("confirmed") is not True:raise ValueError("请确认迁移")
                target=b.get("region_id")
                if target==src["plan"]["region_id"] or target not in r.REGIONS:raise ValueError("目标区域必须不同且可用")
                p=r.make_plan(src["plan"]["start_year"],src["plan"]["end_year"],target,origin="transfer")
                p["approval"]={"confirmed":True,"time":r.now(),"source_run_id":src["run_id"]}
                return self.respond({"run_id":launch(p,src["run_id"])})
            if path=="/api/runs/pin":
                rid=b.get("run_id")
                if not find_job(rid):raise ValueError("运行不存在")
                with LOCK:
                    ret=_retention();pins=set(ret.get("pinned",[]))
                    (pins.add if b.get("pinned") else pins.discard)(rid)
                    ret["pinned"]=sorted(pins);_save_retention(ret)
                return self.respond(runs_manage())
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
