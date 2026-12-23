"""V0.4 historical research. Derived from original projected common-grid data.
No spatial interpolation or model-generated results.
"""
from functools import lru_cache
from pathlib import Path
import math, json
import numpy as np
import pandas as pd
import research as r

CLASSES = [1,2,3,4,5,6,9]
NAMES = ["耕地","林地","草地","水域","建设用地","其他用地","海洋"]
COLORS = ["#b9aa7d","#668978","#98aa8a","#60869b","#cf987d","#a6a3a0","#354c5c"]

@lru_cache(maxsize=12)
def _year(y):
    a,m,t,c=r.read_year(y)
    return a,m,t,c

def _aligned(a,b):
    x,m,t,c=_year(a);y,n,u,d=_year(b)
    if x.shape!=y.shape or t!=u or c!=d or not np.array_equal(m,n):
        raise ValueError("栅格或共同有效范围未对齐")
    return x,y,m,t,c

@lru_cache(maxsize=80)
def transition_matrix(start_year:int,end_year:int):
    """Rows=origin, columns=destination. Both years must be actual observations."""
    if type(start_year)!=int or type(end_year)!=int or start_year>=end_year:
        raise ValueError("请选择两个不同的真实观测年份，起始年必须早于结束年")
    a,b,m,t,c=_aligned(start_year,end_year)
    cell=r.cell_area(t)
    ga=np.where(a==99,9,a//10);gb=np.where(b==99,9,b//10)
    if not np.isin(ga[m],CLASSES).all() or not np.isin(gb[m],CLASSES).all():
        raise ValueError("存在未识别的地类")
    mat=np.array([[np.count_nonzero(m&(ga==i)&(gb==j))*cell for j in CLASSES] for i in CLASSES])
    row=mat.sum(axis=1);col=mat.sum(axis=0)
    total=float(m.sum()*cell)
    built=CLASSES.index(5)
    gain=float(col[built]-mat[built,built]);loss=float(row[built]-mat[built,built])
    checks={"total_area":bool(np.isclose(mat.sum(),total)),
            "origin_margins":bool(np.allclose(row,[np.count_nonzero(m&(ga==i))*cell for i in CLASSES])),
            "destination_margins":bool(np.allclose(col,[np.count_nonzero(m&(gb==i))*cell for i in CLASSES])),
            "net_gain_identity":bool(np.isclose(gain-loss,col[built]-row[built]))}
    if not all(checks.values()):raise ValueError("矩阵面积校验失败")
    return {"years":[start_year,end_year],"unit":"km²","class_codes":CLASSES,"labels":NAMES,"colors":COLORS,
            "matrix":mat.tolist(),"row_totals":row.tolist(),"column_totals":col.tolist(),"total_km2":total,
            "gain_km2":gain,"loss_km2":loss,"net_km2":gain-loss,
            "gain_sources":[{"label":NAMES[i],"color":COLORS[i],"area_km2":float(mat[i,built]),
                             "share_pct":float(mat[i,built]/gain*100) if gain else None}
                            for i in range(len(CLASSES)) if i!=built],
            "checks":checks,"warnings":r.WARNINGS[:4]}

@lru_cache(maxsize=1)
def centroid_trajectory():
    rows=[];features=[];prev=None;first=None
    for y in r.YEARS:
        a,m,t,c=_year(y)
        b=np.isin(a,r.CODES)&m;center=r.point_center(b,t,c)
        if center is None:raise ValueError(f"{y}年无建设用地")
        if first is None:first=center
        step=math.hypot(center["x_m"]-prev["x_m"],center["y_m"]-prev["y_m"])/1000 if prev else None
        row={"year":y,**center,"area_km2":float(b.sum()*r.cell_area(t)),"step_km":step,
             "dx_km":(center["x_m"]-first["x_m"])/1000,"dy_km":(center["y_m"]-first["y_m"])/1000}
        rows.append(row);prev=center
    coords=[[x["lon"],x["lat"]] for x in rows]
    features.append({"type":"Feature","geometry":{"type":"LineString","coordinates":coords},
                     "properties":{"label":"建设用地重心轨迹","color":"#f0d4a0","kind":"trajectory"}})
    for row,coord in zip(rows,coords):
        features.append({"type":"Feature","geometry":{"type":"Point","coordinates":coord},
                         "properties":{"year":row["year"],"label":str(row["year"]),"color":"#f0d4a0"}})
    return {"records":rows,"net_km":math.hypot(rows[-1]["dx_km"],rows[-1]["dy_km"]),
            "path_km":sum(x["step_km"] or 0 for x in rows),"crs_wkt":c.to_wkt(),
            "geojson":{"type":"FeatureCollection","features":features},
            "warnings":r.WARNINGS}

@lru_cache(maxsize=1)
def land_market_stages():
    """Exploratory two-stage split at largest internal annual growth; not a causal or significance test."""
    rev=pd.read_csv(r.DATA/"economy"/"land_grant_annual.csv").sort_values("year")
    econ=pd.read_csv(r.DATA/"economy"/"city_annual.csv")
    d=rev.merge(econ[["year","gdp_100m_cny"]],on="year",validate="one_to_one")
    if not np.array_equal(d.year.to_numpy(),np.arange(d.year.min(),d.year.max()+1)):raise ValueError("年度序列存在缺年")
    if not (d.land_grant_100m_cny>0).all():raise ValueError("金额须为正")
    d["growth_pct"]=d.land_grant_100m_cny.pct_change()*100
    d["moving_avg"]=d.land_grant_100m_cny.rolling(3,min_periods=3).mean()
    d["land_index"]=100*d.land_grant_100m_cny/d.land_grant_100m_cny.iloc[0]
    d["gdp_index"]=100*d.gdp_100m_cny/d.gdp_100m_cny.iloc[0]
    pivot=d.loc[d.growth_pct.idxmax()];year=int(pivot.year)
    phases=[]
    for label,g in [(f"{year} 年之前",d[d.year<year]),(f"{year} 年及之后",d[d.year>=year])]:
        if g.empty:raise ValueError("阶段无数据")
        v=g.land_grant_100m_cny
        phases.append({"label":label,"start_year":int(g.year.min()),"end_year":int(g.year.max()),
                       "n":len(g),"mean":float(v.mean()),"median":float(v.median()),
                       "min":float(v.min()),"max":float(v.max())})
    return {"pivot_year":year,"pivot_growth_pct":float(pivot.growth_pct),"phases":phases,
            "series":r.records(d[["year","land_grant_100m_cny","growth_pct","moving_avg","land_index","gdp_index"]]),
            "warnings":["阶段分界年按期内最大年度同比确定，作探索性两阶段描述，不是经显著性检验的结构断点。",
                        "土地市场金额为混合来源研究整理值（研究采用值，非官方财政收入）；2014年549亿元为规划国土委公布的含前海招拍挂合同总额，口径可能不同于其他年份；所有金额为名义金额。",
                        "同期GDP趋势只作描述性背景，不能说明因果，也不能替代土地成交单价或租金。"]}

def build_exports():
    out=r.ROOT/"web"/"research";out.mkdir(parents=True,exist_ok=True)
    cent=centroid_trajectory();market=land_market_stages()
    r.dump(out/"centroids.geojson",cent["geojson"])
    pd.DataFrame(cent["records"]).to_csv(out/"centroids.csv",index=False,encoding="utf-8-sig")
    pd.DataFrame(market["series"]).to_csv(out/"market_series.csv",index=False,encoding="utf-8-sig")
    pd.DataFrame(market["phases"]).to_csv(out/"market_stages.csv",index=False,encoding="utf-8-sig")
    r.dump(out/"historical_summary.json",{"centroids":{k:v for k,v in cent.items() if k!="geojson"},"market":market,
          "dataset_id":r.CONFIG["dataset_id"],"source_engine_signature":r.SIGNATURE,"default_matrix":transition_matrix(r.YEARS[0],r.YEARS[-1])})
    return out

if __name__=="__main__":
    print(build_exports())

ADVANCED_TOOLS={"centroid_trajectory":centroid_trajectory,"transition_matrix":transition_matrix,"land_market_stages":land_market_stages}
def run_advanced_tool(name,arguments):
    if name not in ADVANCED_TOOLS or not isinstance(arguments,dict):
        return {"status":"error","tool":name,"message":"未注册工具或参数非对象"}
    try:return {"status":"success","tool":name,"data":ADVANCED_TOOLS[name](**arguments)}
    except (ValueError,TypeError,FileNotFoundError,KeyError) as exc:
        return {"status":"error","tool":name,"message":str(exc)}
