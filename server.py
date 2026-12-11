"""Local-only demo server. Run python server.py. No SuperMap, no API key required.
6号 Agent / DeepSeek function-call planning is intentionally left pending.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, unquote
from pathlib import Path
import json, threading, mimetypes, uuid, traceback, copy
import pandas as pd
import research as r

ROOT=r.ROOT; WEB=ROOT/"web"; RUNS=r.RUNS
PLANS={}; JOBS={}; LOCK=threading.RLock()
def catalog():
    return {"city":r.CONFIG["city"],"dataset_id":r.CONFIG["dataset_id"],"years":list(r.YEARS),
            "regions":list(r.REGIONS.values()),"engine_signature":r.SIGNATURE,
            "steps":list(r.STEPS),"warnings":r.WARNINGS,"class_legend":r.GROUPS,
            "change_legend":r.CHANGE_COLORS,"cesium_local":(WEB/"vendor"/"cesium"/"Cesium.js").is_file(),
            "ai_available":False}
def launch(plan,transfer_from=None):
    rid=uuid.uuid4().hex
    job={"run_id":rid,"state":"running","plan":plan,"events":[],"transfer_from":transfer_from}
    with LOCK:JOBS[rid]=job
    def emit(ev):
        with LOCK:job["events"].append(ev)
    def worker():
        d=RUNS/rid
        try:
            d.mkdir(parents=True,exist_ok=True)
            r.dump(d/"plan.json",plan)
            result=r.run_workflow(plan,d,emit)
            with LOCK:job.update(state="success",result=result)
        except Exception as exc:
            with LOCK:job.update(state="error",message=str(exc))
        finally:
            with LOCK:r.dump(d/"job.json",job)
    threading.Thread(target=worker,daemon=True).start()
    return rid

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
    def do_GET(self):
        path=unquote(urlparse(self.path).path)
        try:
            if path=="/api/catalog":return self.respond(catalog())
            if path=="/api/history":
                stats=pd.read_csv(r.DATA/"landuse"/"landuse_yearly_stats.csv")
                econ=pd.read_csv(r.DATA/"economy"/"city_annual.csv")
                land=pd.read_csv(r.DATA/"economy"/"land_grant_annual.csv")
                ev=pd.read_csv(r.DATA/"history"/"events.csv")
                plans=pd.read_csv(r.DATA/"history"/"plans.csv")
                return self.respond({"land":r.records(stats),"economy":r.records(econ),"revenue":r.records(land),"events":r.records(ev),"plans":r.records(plans)})
            if path.startswith("/api/runs/"):
                rid=path.split("/")[-1]
                with LOCK:job=copy.deepcopy(JOBS.get(rid))
                if job is None and len(rid)==32 and all(c in "0123456789abcdef" for c in rid):
                    f=RUNS/rid/"job.json"
                    if f.is_file():job=json.loads(f.read_text(encoding="utf-8"))
                return self.respond(job if job else {"error":"运行不存在"},200 if job else 404)
            if path.startswith("/runs/"):return self.sendfile(RUNS,path[len("/runs/"):])
            if path.startswith("/api/"):return self.respond({"error":"未知API"},404)
            return self.sendfile(WEB,path.lstrip("/") or "index.html")
        except Exception as exc:return self.respond({"error":str(exc)},500)
    def do_POST(self):
        path=urlparse(self.path).path
        try:
            length=int(self.headers.get("Content-Length",0))
            if length>100000:raise ValueError("输入过长")
            b=json.loads(self.rfile.read(length))
            if path=="/api/plan":
                if b.get("mode")=="ai":raise ValueError("DeepSeek / 6号 Agent 待接入；请使用本地确定性流程")
                else:p=r.make_plan(b["start_year"],b["end_year"],b["region_id"],question=b.get("question",""))
                with LOCK:PLANS[p["plan_id"]]=p
                return self.respond(p)
            if path=="/api/runs":
                with LOCK:p=copy.deepcopy(PLANS.get(b.get("plan_id")))
                if p is None or b.get("confirmed") is not True:raise ValueError("必须先生成计划并人工确认")
                p["approval"]={"confirmed":True,"time":r.now(),"corrections":p["corrections"]}
                return self.respond({"run_id":launch(p)})
            if path=="/api/transfer":
                with LOCK:src=copy.deepcopy(JOBS.get(b.get("source_run_id")))
                if not src or src["state"]!="success":raise ValueError("须先有成功的基准运行")
                if b.get("confirmed") is not True:raise ValueError("请确认迁移")
                target=b.get("region_id")
                if target==src["plan"]["region_id"] or target not in r.REGIONS:raise ValueError("目标区域必须不同且可用")
                p=r.make_plan(src["plan"]["start_year"],src["plan"]["end_year"],target,origin="transfer")
                p["approval"]={"confirmed":True,"time":r.now(),"source_run_id":src["run_id"]}
                return self.respond({"run_id":launch(p,src["run_id"])})
            return self.respond({"error":"未知API"},404)
        except Exception as exc:return self.respond({"error":str(exc)},400)
def serve(port=8000):
    srv=ThreadingHTTPServer(("127.0.0.1",port),Handler)
    print(f"Urban Spatial Lab: http://127.0.0.1:{port}",flush=True)
    srv.serve_forever()
if __name__=="__main__":
    import argparse
    ap=argparse.ArgumentParser();ap.add_argument("--port",type=int,default=8000);args=ap.parse_args()
    serve(args.port)
