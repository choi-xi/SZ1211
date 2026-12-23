"""Member 2: local, deterministic tools for Shenzhen urban-history analysis.

No LLM, API key, network or PDF needed at runtime. Python 3.10+.
Data paths are relative to this module. Each tool returns a JSON-compatible dict.
"""
from pathlib import Path
import json
import math
import pandas as pd
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
ECON = DATA / "economy"
LAND = DATA / "landuse"
OBSERVED_YEARS = (1980,1990,1995,2000,2005,2008,2010,2013,2015,2018,2020,2023)
ECON_WARNING = "当年价GDP；同比是名义变化率，不是实际经济增速。2017年起地区生产总值及分行业增加值含深汕特别合作区，增速按同口径计算（2025年鉴编者说明第6条）；1995—2016年GDP按研发支出纳入核算及第三次农业普查修订、2023年地区生产总值及相关指标按第五次全国经济普查修订，2018年起行业分类改用GB/T4754-2017（2025年鉴表2-1、表2-2注）。"
LAND_WARNING = "1km离散地类整格面积估计，12期共同有效范围；1980及2013—2015变化需复核，不代表精确地块或租金中心。"
REVENUE_WARNING = "土地市场金额（1999—2022）为混合来源研究整理值（亿元，名义金额），非官方财政收入；2007—2016及2020年采用外部参考修订，2014年549亿元为深圳规划国土委公布的含前海招拍挂合同总额，与其他年份成交价款统计可能存在口径差异；全序列尚未完全同口径核实。"
SOURCE_YEARBOOK = "https://tjj.sz.gov.cn/zwgk/zfxxgkml/tjsj/tjnj/content/post_12647191.html"

def _read(path):
    return pd.read_csv(path, encoding="utf-8-sig")

def _records(df):
    return json.loads(df.to_json(orient="records", force_ascii=False, double_precision=10))

def _range(start_year, end_year, low, high):
    if type(start_year) is not int or type(end_year) is not int:
        raise ValueError("年份必须为整数")
    if not low <= start_year <= end_year <= high:
        raise ValueError(f"需满足 {low} <= start_year <= end_year <= {high}")

def _years(df, start_year, end_year):
    return df[df.year.between(start_year,end_year)].copy()

def get_data_catalog():
    """Return available temporal coverage and data-quality caveats."""
    return {"city":"深圳","economy_years":[1980,2023],
            "land_revenue_years":[1999,2022],"landuse_observed_years":list(OBSERVED_YEARS),
            "history_years":[1980,2025],"builtup_codes":[51,52,53],
            "sources":{"economy":SOURCE_YEARBOOK,"landuse":"课程原始中科院栅格及分类字典",
                       "land_revenue":"土地市场金额研究整理序列（课程原值+外部参考修订；详见 web/research/data_quality_issues.json）","history":"data/history/events.csv 各条官方来源"},
            "warnings":[ECON_WARNING,LAND_WARNING,REVENUE_WARNING,
                        "区级仅有6个历史分组；当前租金结果及规划中心边界未纳入。"]}

def analyze_economy(start_year:int=1980,end_year:int=2023):
    """Annual nominal GDP, year-end residents, three industry shares and changes."""
    _range(start_year,end_year,1980,2023)
    df = _years(_read(ECON/"city_annual.csv"),start_year,end_year)
    first,last=df.iloc[0],df.iloc[-1]
    return {"city":"深圳","start_year":start_year,"end_year":end_year,
            "units":{"gdp_and_industry":"亿元（当年价）","population":"万人","shares_and_yoy":"%"},
            "summary":{"gdp_start_100m_cny":float(first.gdp_100m_cny),
                       "gdp_end_100m_cny":float(last.gdp_100m_cny),
                       "population_start_10k":float(first.resident_population_10k),
                       "population_end_10k":float(last.resident_population_10k),
                       "tertiary_share_start_pct":round(float(first.tertiary_share_pct),4),
                       "tertiary_share_end_pct":round(float(last.tertiary_share_pct),4)},
            "records":_records(df),"source":SOURCE_YEARBOOK,
            "warnings":[ECON_WARNING,"2025年鉴PDF已核对（编者说明第6条及表2-1、表2-2注）；三份CSV内部一致性及部分官方节点已通过。同比基于完整年度序列计算。"]}

def analyze_land_revenue(start_year:int=1999,end_year:int=2022):
    """Land grant amounts, YoY, trailing moving mean and largest YoY rise."""
    _range(start_year,end_year,1999,2022)
    rev=_read(ECON/"land_grant_annual.csv").rename(columns={"yoy_pct":"land_grant_yoy_pct"})
    df=_years(rev,start_year,end_year)
    macro=_read(ECON/"city_annual.csv")[["year","gdp_100m_cny","gdp_nominal_yoy_pct","resident_population_10k"]]
    df=df.merge(macro,on="year",validate="one_to_one")
    df["land_grant_index_start_100"]=df.land_grant_100m_cny/df.land_grant_100m_cny.iloc[0]*100
    df["gdp_index_start_100"]=df.gdp_100m_cny/df.gdp_100m_cny.iloc[0]*100
    yoy=df[df.year>start_year].dropna(subset=["land_grant_yoy_pct"])
    pivot=None
    if len(yoy):
        r=yoy.loc[yoy.land_grant_yoy_pct.idxmax()]
        pivot={"year":int(r.year),"yoy_pct":float(r.land_grant_yoy_pct),
               "method":"所选区间内部最大年度同比，描述性阶段分界年，并非统计显著断点"}
    return {"city":"深圳","start_year":start_year,"end_year":end_year,
            "units":{"land_grant_and_gdp":"亿元（名义金额）","yoy":"%","index":"区间首年=100"},
            "summary":{"min_year":int(df.loc[df.land_grant_100m_cny.idxmin(),"year"]),
                       "max_year":int(df.loc[df.land_grant_100m_cny.idxmax(),"year"]),
                       "largest_yoy_candidate":pivot},
            "records":_records(df),
            "warnings":[REVENUE_WARNING,ECON_WARNING,"同比及三年后向均值基于完整原始序列；不证明土地市场与GDP存在因果关系。"]}

def _raster(year):
    import rasterio
    if type(year) is not int or year not in OBSERVED_YEARS:
        raise ValueError(f"无该期真实栅格。可用年份：{list(OBSERVED_YEARS)}")
    with rasterio.open(LAND/"rasters"/f"landuse_{year}.tif") as src:
        arr=src.read(1)
        transform,crs,nodata=src.transform,src.crs,src.nodata
        profile=src.profile.copy()
    with rasterio.open(LAND/"common_valid_mask.tif") as src:
        mask=src.read(1)==1
        if src.transform!=transform or src.crs!=crs or mask.shape!=arr.shape:
            raise ValueError("共同有效掩膜与栅格空间网格不一致")
    if crs is None or not crs.is_projected or crs.linear_units.lower() not in ("metre","meter","metres","meters"):
        raise ValueError("需要米制投影栅格")
    if np.any((arr==nodata)&mask):
        raise ValueError("共同有效范围内含NoData")
    cell_area=abs(transform.a*transform.e-transform.b*transform.d)/1e6
    return arr,mask,transform,crs,cell_area,profile

def _center(built,transform):
    import rasterio
    row,col=np.nonzero(built)
    if len(row)==0:
        return None
    xx,yy=rasterio.transform.xy(transform,row,col,offset="center")
    return {"x_m":float(np.mean(xx)),"y_m":float(np.mean(yy))}

def analyze_land_evolution(start_year:int=1980,end_year:int=2023):
    """Real observation years only; area and area-weighted centroid trajectory."""
    _range(start_year,end_year,1980,2023)
    years=[y for y in OBSERVED_YEARS if start_year<=y<=end_year]
    if not years:
        raise ValueError("所选区间无真实栅格观测")
    results=[]
    last_center=None
    last_area=None
    last_year=None
    for y in years:
        a,mask,tr,crs,cell_area,_=_raster(y)
        built=np.isin(a,[51,52,53])&mask
        area=float(built.sum()*cell_area)
        c=_center(built,tr)
        delta=None if last_area is None else area-last_area
        results.append({"year":y,"builtup_grid_area_km2":area,"centroid":c,
                        "delta_from_previous_selected_km2":delta,
                        "annualized_net_change_km2":None if delta is None else delta/(y-last_year),
                        "centroid_shift_km":None if c is None or last_center is None else math.hypot(c["x_m"]-last_center["x_m"],c["y_m"]-last_center["y_m"])/1000,
                        "raster_path":f"data/landuse/rasters/landuse_{y}.tif"})
        last_center,last_area,last_year=c,area,y
    return {"city":"深圳","actual_observed_years":years,"records":results,
            "centroid_crs_wkt":crs.to_wkt(),"common_valid_cells":int(mask.sum()),
            "warnings":[LAND_WARNING,"坐标为原始Albers投影米制坐标；与其他租金底图叠加前需校核基准及投影。"]}

def compare_landuse(start_year:int,end_year:int):
    """Compare two real observation years; transition matrix and change GeoTIFF."""
    if type(start_year) is not int or type(end_year) is not int or start_year>=end_year:
        raise ValueError("起始年份必须小于结束年份，且均为实际观测年份")
    a,m,t,c,area,profile=_raster(start_year)
    b,m2,t2,c2,area2,_=_raster(end_year)
    if t!=t2 or c!=c2 or a.shape!=b.shape or not np.array_equal(m,m2):
        raise ValueError("两个年份网格或有效范围不一致")
    x=np.isin(a,[51,52,53])&m
    y=np.isin(b,[51,52,53])&m
    gain=(~x)&y&m
    loss=x&(~y)&m
    stable=x&y
    pairs,counts=np.unique(np.column_stack((a[m],b[m])),axis=0,return_counts=True)
    lookup=_read(LAND/"class_lookup.csv").set_index("class_code").class_name.to_dict()
    transitions=[{"from_code":int(k),"to_code":int(l),"from_name":lookup.get(k,str(k)),
                  "to_name":lookup.get(l,str(l)),"area_km2":float(n*area)} for (k,l),n in zip(pairs,counts)]
    # Four-class categorical raster. No interpolation or external downloads.
    import rasterio
    change=np.zeros(a.shape,dtype="uint8")
    change[m]=1; change[gain]=2; change[loss]=3; change[stable]=4
    outdir=ROOT/"outputs"; outdir.mkdir(exist_ok=True)
    out=outdir/f"land_change_{start_year}_{end_year}.tif"
    profile.update(driver="GTiff",dtype="uint8",count=1,nodata=0,compress="deflate")
    with rasterio.open(out,"w",**profile) as dst:
        dst.write(change,1)
    gained,lost=float(gain.sum()*area),float(loss.sum()*area)
    return {"city":"深圳","start_year":start_year,"end_year":end_year,
            "summary":{"start_area_km2":float(x.sum()*area),"end_area_km2":float(y.sum()*area),
                       "gained_km2":gained,"lost_km2":lost,"net_change_km2":gained-lost,
                       "annualized_net_change_km2":(gained-lost)/(end_year-start_year),
                       "persistent_builtup_km2":float(stable.sum()*area)},
            "transitions":transitions,"change_raster":str(out.relative_to(ROOT)),
            "legend":{"0":"NoData","1":"Stable non-built-up","2":"New built-up","3":"Lost built-up","4":"Persistent built-up"},
            "warnings":[LAND_WARNING,"海洋为有效地类，转为建设用地不必然等同真实填海；变化矩阵基于共同有效像元。"]}

def get_history_events(start_year:int=1980,end_year:int=2025):
    """Source-linked historical events within a specified interval."""
    _range(start_year,end_year,1980,2025)
    df=_years(_read(DATA/"history"/"events.csv"),start_year,end_year)
    return {"city":"深圳","start_year":start_year,"end_year":end_year,"records":_records(df),
            "warnings":["事件与规划节点是背景及解释线索，不是对空间变化的因果检验。规划目标不等于已实现结果。"]}

TOOL_REGISTRY={f.__name__:f for f in [get_data_catalog,analyze_economy,analyze_land_revenue,
                                    analyze_land_evolution,compare_landuse,get_history_events]}

def run_tool(name:str,arguments:dict):
    """Safe allowlisted dispatcher. Never eval model-generated code."""
    if name not in TOOL_REGISTRY:
        return {"status":"error","tool":name,"error":"unknown_tool","message":"未注册工具"}
    if not isinstance(arguments,dict):
        return {"status":"error","tool":name,"error":"invalid_arguments","message":"参数须为JSON对象"}
    try:
        return {"status":"success","tool":name,"data":TOOL_REGISTRY[name](**arguments)}
    except (ValueError,TypeError,FileNotFoundError,KeyError) as e:
        return {"status":"error","tool":name,"error":type(e).__name__,"message":str(e)}
    except Exception as e:
        return {"status":"error","tool":name,"error":type(e).__name__,"message":"本地分析失败："+str(e)}

if __name__=="__main__":
    import argparse
    ap=argparse.ArgumentParser()
    ap.add_argument("tool",choices=TOOL_REGISTRY)
    ap.add_argument("--args",default="{}",help="JSON object")
    args=ap.parse_args()
    result=run_tool(args.tool,json.loads(args.args))
    print(json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False))
    raise SystemExit(0 if result["status"]=="success" else 1)
