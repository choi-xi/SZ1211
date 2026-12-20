"""Read-only, local group result contracts. No synthetic results."""
from pathlib import Path
import json, math, re, hashlib
import research as r
ROOT=r.DATA/"group_results"
MODULES={"commercial":("商铺租金",3),"office":("办公租金",4),"residential":("住宅租金",5),"composite":("综合分析",1)}
TYPES={"geojson":{".geojson"},"csv":{".csv"},"json":{".json"},"image":{".png",".jpg",".jpeg",".webp"}}
HEX=re.compile(r"^#[0-9a-fA-F]{6}$")
_LOAD_CACHE={}
def _file(module,path):
    if module not in MODULES or not isinstance(path,str) or not path or "\\" in path:
        raise ValueError("无效成果路径")
    base=(ROOT/module).resolve(); f=(base/path).resolve()
    if not f.is_relative_to(base) or not f.is_file():raise ValueError("成果文件不存在或路径越界："+path)
    return f
def _json(f):
    if f.stat().st_size>20*1024*1024:raise ValueError("JSON 超过20MB，请提供抽稀展示数据")
    return json.loads(f.read_text(encoding="utf-8-sig"),parse_constant=lambda x: (_ for _ in ()).throw(ValueError("无效JSON数值")))
def _coords(c,depth):
    if depth==0:
        if not isinstance(c,list) or len(c) not in (2,3) or not all(type(v) in (int,float) and math.isfinite(v) for v in c):raise ValueError("无效经纬度")
        if not -180<=c[0]<=180 or not -90<=c[1]<=90:raise ValueError("GeoJSON 必须为 WGS84 经纬度")
    else:
        if not isinstance(c,list) or not c:raise ValueError("空坐标")
        for sub in c:_coords(sub,depth-1)
def _geo(f):
    obj=_json(f)
    if obj.get("type")!="FeatureCollection" or not isinstance(obj.get("features"),list) or not obj["features"]:raise ValueError("需要非空 GeoJSON FeatureCollection")
    depths={"Point":0,"MultiPoint":1,"LineString":1,"MultiLineString":2,"Polygon":2,"MultiPolygon":3}
    for feat in obj["features"]:
        g=feat.get("geometry") or {}; typ=g.get("type")
        if typ not in depths:raise ValueError("不支持的空间类型："+str(typ))
        _coords(g.get("coordinates"),depths[typ])
        props=feat.get("properties") or {}
        if not isinstance(props,dict):raise ValueError("properties 必须为对象")
        if props.get("color") is not None and not HEX.fullmatch(str(props["color"])):raise ValueError("color 应为 #RRGGBB")
    return obj
def _text(v,label):
    if not isinstance(v,str) or not v.strip():raise ValueError("缺少 "+label)
    return v
def load(module):
    name,owner=MODULES[module]
    basic={"id":module,"name":name,"owner":owner}
    manifest=ROOT/module/"manifest.json"
    if not manifest.is_file():return {**basic,"state":"pending","message":"尚未收到该成员审核后的真实成果。"}
    try:
        d=_json(manifest)
        if d.get("schema_version")!=1 or d.get("module")!=module:raise ValueError("manifest 版本或 module 不匹配")
        meta=d["metadata"]
        for k in ["title","period","source","method","region","unit","limitations"]:
            _text(meta.get(k),k)
        if meta.get("crs")!="EPSG:4326":raise ValueError("展示坐标系应声明为 EPSG:4326；需实际转换")
        metrics=d["metrics"];findings=d["findings"];arts=d["artifacts"]
        if not isinstance(metrics,list) or not metrics or not isinstance(findings,list) or not findings or not isinstance(arts,list) or not arts:raise ValueError("必须提供真实指标、结论和成果文件")
        # Cache the validated payload by manifest + artifact stat fingerprint.  Large GeoJSON
        # layers (daily signal snapshots) are expensive to re-validate on every API/file request;
        # mtimes make the cache self-invalidating whenever 17/builder or a manual edit changes a file.
        fp=[module,manifest.stat().st_mtime_ns,manifest.stat().st_size]
        for art in arts:
            try:
                ff=_file(module,art.get("path"));fp.extend([art.get("path"),ff.stat().st_mtime_ns,ff.stat().st_size])
            except Exception:
                fp.extend([art.get("path") if isinstance(art,dict) else None,None,None])
        key=tuple(fp)
        hit=_LOAD_CACHE.get(module)
        if hit and hit[0]==key:return hit[1]
        for metric in metrics:
            _text(metric.get("label"),"指标名称");_text(metric.get("unit"),"指标单位")
            if type(metric.get("value")) not in (int,float) or not math.isfinite(metric["value"]):raise ValueError("指标值必须为有限数值")
        for f in findings:_text(f,"研究发现")
        checked=[];seen=set()
        for art in arts:
            path=art["path"];typ=art["type"];label=_text(art.get("label"),"成果名称")
            f=_file(module,path)
            if path in seen or typ not in TYPES or f.suffix.lower() not in TYPES[typ]:raise ValueError("成果文件重复或类型不匹配")
            seen.add(path)
            if typ=="geojson":_geo(f)
            legend=art.get("legend",[])
            if not isinstance(legend,list):raise ValueError("legend 必须为数组")
            for item in legend:
                _text(item.get("label"),"图例名称")
                if not HEX.fullmatch(str(item.get("color"))):raise ValueError("无效图例颜色")
            # Use a content version to invalidate map caches when the group updates results.
            from urllib.parse import quote
            version=hashlib.sha256(f.read_bytes()).hexdigest()[:12]
            checked.append({"type":typ,"label":label,"path":path,"legend":legend,
                            "url":"/group-results/"+module+"/"+quote(path,safe="/")+"?v="+version})
        result={**basic,"state":"ready","metadata":meta,"metrics":metrics,"findings":findings,"artifacts":checked}
        _LOAD_CACHE[module]=(key,result)
        return result
    except Exception as e:return {**basic,"state":"invalid","message":str(e)}
def catalog():
    return [load(k) for k in MODULES]
def artifact(module,path):
    d=load(module)
    if d["state"]!="ready" or path not in [a["path"] for a in d["artifacts"]]:raise ValueError("未注册的成果文件")
    return _file(module,path)
