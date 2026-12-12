"""Real raster analysis engine; one code path for all configured regions.
Source grid: course Albers raster. Web map transforms for visualization only.
"""
from pathlib import Path
import csv, hashlib, json, math, time, uuid
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import rasterio
from rasterio.features import shapes
from rasterio.warp import transform_geom
from rasterio.transform import xy

ROOT=Path(__file__).resolve().parent.parent
ENGINE=Path(__file__).resolve().parent
DATA=ROOT/"data"
RUNS=ROOT/"runs"
CONFIG=json.loads((ENGINE/"config.json").read_text(encoding="utf-8"))
YEARS=tuple(CONFIG["observed_years"])
REGIONS={r["id"]:r for r in CONFIG["regions"]}
CODES=CONFIG["builtup_codes"]
STEPS=("inspect_data","detect_change","calculate_centroids","calculate_transitions","validate_results","export_report")
SIGNATURE=hashlib.sha256(Path(__file__).read_bytes()+(ENGINE/"config.json").read_bytes()).hexdigest()[:16]
WARNINGS=[
    "1 km离散分类整格面积估计，使用12期共同有效范围；不是官方精确建设用地面积。",
    "东、西部样区按固定栅格列号分割，不是行政区；海洋代码99属于有效地类。",
    "原始Krasovsky Albers投影用于计算；地图采用转换后的WGS84，未独立校核基准转换精度。",
    "1980年数据及2013—2015年面积变化待产品一致性复核；历史事件仅作背景。",
    "重心是建设用地几何面积重心，不是商业、办公或住宅功能中心。"]
GROUPS={1:("Cropland","#d5bb75"),2:("Forest","#417d64"),3:("Grassland","#a2b979"),4:("Water","#3789ac"),5:("Built-up","#e8835b"),6:("Other","#9d9cac"),9:("Ocean","#17435c")}
CHANGE_COLORS={1:("Stable non-built","#456470"),2:("New built-up","#ffad58"),3:("Lost built-up","#ce6cb0"),4:("Persistent built-up","#5aafbb")}
def now(): return datetime.now(timezone.utc).isoformat(timespec="milliseconds")
def records(df): return json.loads(df.to_json(orient="records",force_ascii=False))
def dump(path,obj):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(obj,ensure_ascii=False,allow_nan=False,indent=2),encoding="utf-8")
def read_year(year):
    if type(year) is not int or year not in YEARS: raise ValueError("必须使用真实观测年份")
    with rasterio.open(DATA/"landuse"/"rasters"/f"landuse_{year}.tif") as src:
        a=src.read(1); t=src.transform; c=src.crs; nodata=src.nodata
    with rasterio.open(DATA/"landuse"/"common_valid_mask.tif") as src:
        m=src.read(1)==1
        if src.transform!=t or src.crs!=c or m.shape!=a.shape: raise ValueError("网格不一致")
    if c is None or not c.is_projected or c.linear_units.lower() not in ("metre","meter","metres","meters"): raise ValueError("必须使用米制投影")
    if np.any(m & (a==nodata)): raise ValueError("共同有效范围含NoData")
    return a,m,t,c
def region_mask(m,region):
    if region not in REGIONS: raise ValueError("未知研究区域")
    x=np.arange(m.shape[1])[None,:]
    cut=CONFIG["region_split_column"]
    return m & (True if region=="all" else (x<cut if region=="west" else x>=cut))
def cell_area(t): return abs(t.a*t.e-t.b*t.d)/1e6
def geo_features(a,m,t,c,legend,kind):
    fs=[]
    for geom,val in shapes(a.astype("int16"),mask=m,transform=t):
        k=int(val); label,color=legend[k]
        fs.append({"type":"Feature","geometry":transform_geom(c,"EPSG:4326",geom,precision=6),
                   "properties":{"code":k,"label":label,"color":color,"kind":kind}})
    return {"type":"FeatureCollection","features":fs}
def point_center(b,t,c):
    row,col=np.nonzero(b)
    if len(row)==0:return None
    xx,yy=xy(t,row,col,offset="center")
    x,y=float(np.mean(xx)),float(np.mean(yy))
    g=transform_geom(c,"EPSG:4326",{"type":"Point","coordinates":[x,y]},precision=7)
    return {"x_m":x,"y_m":y,"lon":g["coordinates"][0],"lat":g["coordinates"][1]}
def make_plan(start_year,end_year,region_id,origin="local",question=""):
    if type(start_year) is not int or type(end_year) is not int or region_id not in REGIONS:
        raise ValueError("年份应为整数且区域必须在数据目录中")
    if start_year>=end_year: raise ValueError("起始年份必须小于结束年份")
    requested=[start_year,end_year]
    used=[min(YEARS,key=lambda v:(abs(v-y),v)) for y in requested]
    if used[0]>=used[1]:
        raise ValueError("相邻观测年不能构成有效对比，请重新选择两个不同观测年")
    corrections=[{"requested":y,"suggested":v,"reason":"无该期真实观测，建议采用最近观测年；须人工确认"} for y,v in zip(requested,used) if y!=v]
    return {"plan_id":uuid.uuid4().hex,"dataset_id":CONFIG["dataset_id"],"pipeline":"land-change-v1",
            "engine_signature":SIGNATURE,"origin":origin,"question":str(question)[:2000],
            "requested_years":requested,"start_year":used[0],"end_year":used[1],
            "region_id":region_id,"corrections":corrections,"steps":list(STEPS),
            "warnings":WARNINGS,"approval_required":True}
def run_workflow(plan,run_dir,emit=lambda e:None):
    """Execute after human approval. Each next step consumes prior actual outputs."""
    p=plan; a_year,b_year=p["start_year"],p["end_year"]; region=p["region_id"]
    if a_year not in YEARS or b_year not in YEARS or a_year>=b_year or region not in REGIONS:
        raise ValueError("未经校验的参数")
    run_dir=Path(run_dir); run_dir.mkdir(parents=True,exist_ok=True)
    ctx={}; trace=[]; outputs={}
    def step(name,inputs,fn):
        begin=time.perf_counter()
        start={"step":name,"state":"running","time":now(),"inputs":inputs}
        emit(start);trace.append(start)
        try:
            summary=fn()
            end={"step":name,"state":"success","time":now(),"elapsed_ms":round((time.perf_counter()-begin)*1000,2),"output":summary}
        except Exception as exc:
            end={"step":name,"state":"error","time":now(),"elapsed_ms":round((time.perf_counter()-begin)*1000,2),"message":str(exc)}
            emit(end);trace.append(end);dump(run_dir/"trace.json",trace);raise
        emit(end);trace.append(end)
        dump(run_dir/"trace.json",trace)
        return summary
    def inspect():
        a,m,t,c=read_year(a_year);b,m2,t2,c2=read_year(b_year)
        if t!=t2 or c!=c2 or not np.array_equal(m,m2): raise ValueError("两个栅格未对齐")
        m=region_mask(m,region)
        if not m.any():raise ValueError("区域无有效网格")
        ctx.update(a=a,b=b,m=m,t=t,c=c,cell=cell_area(t))
        return {"valid_cells":int(m.sum()),"cell_area_km2":ctx["cell"],"region":REGIONS[region],"grid_shape":list(a.shape)}
    step("inspect_data",{"region":region,"years":[a_year,b_year]},inspect)
    def detect():
        a,b,m,t,c,area=(ctx[k] for k in ["a","b","m","t","c","cell"])
        x=np.isin(a,CODES)&m;y=np.isin(b,CODES)&m
        gain=(~x)&y&m;loss=x&(~y)&m;stable=x&y
        change=np.zeros(a.shape,np.uint8);change[m]=1;change[gain]=2;change[loss]=3;change[stable]=4
        s={"start_km2":float(x.sum()*area),"end_km2":float(y.sum()*area),
           "gain_km2":float(gain.sum()*area),"loss_km2":float(loss.sum()*area),
           "net_km2":float((int(gain.sum())-int(loss.sum()))*area),
           "persistent_km2":float(stable.sum()*area)}
        s["annual_net_km2"]=s["net_km2"]/(b_year-a_year)
        ctx.update(x=x,y=y,change=change,stats=s)
        dump(run_dir/"change.geojson",geo_features(change,m,t,c,CHANGE_COLORS,"change"))
        with rasterio.open(run_dir/"change.tif","w",driver="GTiff",height=a.shape[0],width=a.shape[1],count=1,
                           dtype="uint8",crs=c,transform=t,nodata=0,compress="deflate") as dst:dst.write(change,1)
        outputs.update(change_map="change.geojson",change_tif="change.tif")
        return s|{"artifacts":["change.geojson","change.tif"]}
    step("detect_change",{"from_step":"inspect_data","builtup_codes":CODES},detect)
    def centers():
        c1=point_center(ctx["x"],ctx["t"],ctx["c"]);c2=point_center(ctx["y"],ctx["t"],ctx["c"])
        shift=None if c1 is None or c2 is None else math.hypot(c2["x_m"]-c1["x_m"],c2["y_m"]-c1["y_m"])/1000
        fs=[]
        for y,c in [(a_year,c1),(b_year,c2)]:
            if c:fs.append({"type":"Feature","geometry":{"type":"Point","coordinates":[c["lon"],c["lat"]]},"properties":{"label":str(y),"color":"#fff3b0"}})
        if c1 and c2:fs.append({"type":"Feature","geometry":{"type":"LineString","coordinates":[[c1["lon"],c1["lat"]],[c2["lon"],c2["lat"]]]},"properties":{"label":"Centroid shift","color":"#fff3b0"}})
        dump(run_dir/"centroids.geojson",{"type":"FeatureCollection","features":fs})
        outputs["centroids"]="centroids.geojson";ctx["centers"]={"start":c1,"end":c2,"shift_km":shift}
        return ctx["centers"]|{"artifact":"centroids.geojson"}
    step("calculate_centroids",{"from_step":"detect_change"},centers)
    def transitions():
        m=ctx["m"];pairs,counts=np.unique(np.column_stack((ctx["a"][m],ctx["b"][m])),axis=0,return_counts=True)
        names=pd.read_csv(DATA/"landuse"/"class_lookup.csv").set_index("class_code")["class_name"].to_dict()
        ts=[{"from_code":int(i),"to_code":int(j),"from_name":names.get(int(i),str(i)),"to_name":names.get(int(j),str(j)),"area_km2":float(n*ctx["cell"])} for (i,j),n in zip(pairs,counts)]
        pd.DataFrame(ts).to_csv(run_dir/"transitions.csv",encoding="utf-8-sig",index=False)
        ctx["transitions"]=ts;outputs["transitions"]="transitions.csv"
        return {"nonzero_pairs":len(ts),"area_sum_km2":sum(t["area_km2"] for t in ts),"artifact":"transitions.csv"}
    step("calculate_transitions",{"from_step":"inspect_data","region":region},transitions)
    def validate():
        s=ctx["stats"]; expected=float(ctx["m"].sum()*ctx["cell"])
        checks={"net_identity":abs(s["end_km2"]-s["start_km2"]-s["net_km2"])<1e-7,
                "gain_loss_identity":abs(s["gain_km2"]-s["loss_km2"]-s["net_km2"])<1e-7,
                "transition_area_identity":abs(sum(t["area_km2"] for t in ctx["transitions"])-expected)<1e-7,
                "change_area_identity":int(np.count_nonzero(ctx["change"]))==int(ctx["m"].sum()),
                "artifacts_exist":all((run_dir/f).is_file() for f in outputs.values())}
        if not all(checks.values()):raise ValueError(str(checks))
        ctx["checks"]=checks
        return checks
    step("validate_results",{"from_steps":["detect_change","calculate_transitions","calculate_centroids"]},validate)
    def report():
        s=ctx["stats"]
        events=records(pd.read_csv(DATA/"history"/"events.csv").query("@a_year <= year <= @b_year"))
        outputs.update(summary="summary.json",report="report.md",trace="trace.json")
        result={"region":REGIONS[region],"years":[a_year,b_year],"pipeline":p["pipeline"],"engine_signature":SIGNATURE,
                "dataset_id":CONFIG["dataset_id"],"origin":p["origin"],"requested_years":p["requested_years"],
                "approval":p.get("approval"),"stats":s,"centroids":ctx["centers"],"checks":ctx["checks"],
                "valid_cells":int(ctx["m"].sum()),"historical_context":events,
                "warnings":WARNINGS,"artifacts":outputs}
        dump(run_dir/"summary.json",result)
        report_text=f"""# 深圳建设用地变化分析\n\n区域：{REGIONS[region]['label']}（{REGIONS[region]['description']}）\n\n实际观测年份：{a_year}—{b_year}；计划来源：{p['origin']}\n\n起始 {s['start_km2']:.2f} km²，结束 {s['end_km2']:.2f} km²；新增 {s['gain_km2']:.2f} km²，转出 {s['loss_km2']:.2f} km²，净增 {s['net_km2']:.2f} km²。\n\n质量校验：{ctx['checks']}\n\n## 限制\n"""+"\n".join("- "+w for w in WARNINGS)
        (run_dir/"report.md").write_text(report_text,encoding="utf-8")
        ctx["result"]=result
        return {"artifacts":list(outputs.values())}
    step("export_report",{"from_step":"validate_results","passed":True},report)
    return ctx["result"]

def prepare_web_data():
    out=ROOT/"web"/"maps";out.mkdir(parents=True,exist_ok=True)
    for year in YEARS:
        a,m,t,c=read_year(year)
        grouped=np.where(a==99,9,a//10)
        dump(out/f"land_{year}.geojson",geo_features(grouped,m,t,c,GROUPS,"landuse"))
    city=json.loads((DATA/"boundary"/"city_boundary.geojson").read_text(encoding="utf-8-sig"))
    fs=[]
    for f in city["features"]:
        g=f["geometry"];polys=[g["coordinates"]] if g["type"]=="Polygon" else g["coordinates"] if g["type"]=="MultiPolygon" else []
        for poly in polys:
            fs.append({"type":"Feature","geometry":{"type":"MultiLineString","coordinates":poly},"properties":{"label":"Provided city boundary","color":"#66e8ff"}})
    dump(out/"boundary.geojson",{"type":"FeatureCollection","features":fs})
if __name__=="__main__":prepare_web_data()
