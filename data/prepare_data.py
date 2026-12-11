from pathlib import Path
import argparse, zipfile, tempfile, json, shutil
from xml.etree import ElementTree as ET
import numpy as np
import pandas as pd
import rasterio
from rasterio.crs import CRS
import fiona
from fiona.transform import transform_geom

def decoded_name(info):
    name = info.filename
    if not info.flag_bits & 2048:
        try:
            name = name.encode("cp437").decode("gb18030")
        except (UnicodeError, LookupError):
            pass
    return name

def csvsave(df, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path,index=False,encoding="utf-8-sig")

def prepare(archive, output):
    output = Path(output)
    for sub in ["landuse/rasters", "boundary", "economy", "qa"]:
        (output/sub).mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as t:
        root=Path(t)
        with zipfile.ZipFile(archive) as z:
            for info in z.infolist():
                name=decoded_name(info)
                # Only extract core files; keep original archive unchanged.
                if info.is_dir() or not any(s in name for s in
                    ["01行政区划数据","5.中科院土地利用数据","06土地出让金数据"]):
                    continue
                if name.lower().endswith(".pdf"):
                    continue
                target=(root/name).resolve()
                if not target.is_relative_to(root.resolve()):
                    raise ValueError("Unsafe archive member")
                target.parent.mkdir(parents=True,exist_ok=True)
                target.write_bytes(z.read(info))

        # 1. Annual land market table.
        revenue_path=next(root.rglob("深圳市土地出让金数据*.xlsx"))
        revenue=pd.read_excel(revenue_path)
        revenue=revenue.loc[revenue["citycode"]==440300].copy()
        valcol=next(c for c in revenue if "土地出让金" in str(c))
        r=pd.DataFrame({"year":pd.to_numeric(revenue["year"],errors="raise").astype(int),
                        "city_code":revenue["citycode"].astype(str),
                        "land_grant_10k_cny":pd.to_numeric(revenue[valcol],errors="raise")})
        r=r.sort_values("year").reset_index(drop=True)
        if r.year.duplicated().any() or r.land_grant_10k_cny.isna().any() or (r.land_grant_10k_cny<0).any():
            raise ValueError("Land revenue duplicate/missing/negative: manual review")
        r["land_grant_100m_cny"]=r.land_grant_10k_cny/10000
        annual=r.year.diff().eq(1)
        r["yoy_pct"]=(r.land_grant_100m_cny.pct_change(fill_method=None)*100).where(annual)
        r["trailing_3yr_avg_100m_cny"]=r.land_grant_100m_cny.rolling(3,min_periods=3).mean().where(annual & annual.shift(1,fill_value=False))
        r["review_flag"]=np.where(annual & r.land_grant_10k_cny.eq(r.land_grant_10k_cny.shift()),"same_as_previous_year_check_source","")
        r["source"]="课程原始土地出让金表；未注明合同金额或财政收入等具体口径"
        csvsave(r,output/"economy/land_grant_annual.csv")

        # 2. Extract the original classification dictionary.
        dictpath=next(root.rglob("土地利用分类数据.xlsx"))
        raw=pd.read_excel(dictpath,header=None)
        labels=[]
        parent_code=None
        parent_name=None
        for row in raw.iloc[2:].itertuples(index=False,name=None):
            a,b,c,d,e=row[:5]
            try:
                parent_code=int(a)
                parent_name=str(b) if pd.notna(b) else "海洋"
            except (TypeError,ValueError):
                pass
            try:
                code=int(c)
            except (TypeError,ValueError):
                continue
            labels.append({"class_code":code,"group_code":parent_code,"group_name":parent_name,
                           "class_name":str(d),"definition":str(e) if pd.notna(e) else "",
                           "is_builtup":int(code in (51,52,53)),"is_ocean":int(code==99)})
        lookup=pd.DataFrame(labels).sort_values("class_code")
        csvsave(lookup,output/"landuse/class_lookup.csv")

        # 3. Restore the CRS from the ADF's companion XML, preserve native grid.
        land_root=dictpath.parent/"深圳市"
        years=sorted(int(p.name) for p in land_root.iterdir() if p.is_dir() and p.name.isdigit())
        arrays, audit = [], []
        reference=None
        known=set(lookup.class_code)
        for y in years:
            path=land_root/str(y)
            wkt=ET.parse(land_root/f"{y}.aux.xml").findtext("SRS")
            if not wkt:
                raise ValueError(f"CRS missing for {y}")
            crs=CRS.from_wkt(wkt)
            with rasterio.open(path) as src:
                a=src.read(1,masked=True)
                arr=a.filled(255).astype("uint8")
                grid=(src.shape,src.transform,crs)
                if reference is None:
                    reference=grid
                if grid!=reference:
                    raise ValueError(f"Grid mismatch for {y}: align before change analysis")
                unknown=set(np.unique(arr))-known-{255}
                if unknown:
                    raise ValueError(f"Unclassified values in {y}: {unknown}")
                profile=dict(driver="GTiff",width=src.width,height=src.height,count=1,dtype="uint8",
                             nodata=255,crs=crs,transform=src.transform,compress="deflate")
                with rasterio.open(output/"landuse/rasters"/f"landuse_{y}.tif","w",**profile) as dst:
                    dst.write(arr,1)
                    dst.update_tags(observation_year=str(y),crs_source=f"{y}.aux.xml",source="course ADF raster",note="No reprojection")
                arrays.append(arr)
                audit.append({"year":y,"height":src.height,"width":src.width,
                    "pixel_width_m":src.res[0],"pixel_height_m":src.res[1],
                    "nodata_value":255,"valid_cells":int((arr!=255).sum()),
                    "ocean_cells":int((arr==99).sum()),
                    "source_crs_read_by_rasterio":str(src.crs or ""),
                    "restored_crs":crs.to_string(),"crs_source":f"{y}.aux.xml",
                    "native_transform":str(src.transform),"unknown_class_codes":""})
        stack=np.stack(arrays)
        common=np.all(stack!=255,axis=0)
        shape_,transform,crs=reference
        pixel_area=abs(transform.a*transform.e-transform.b*transform.d)/1e6
        if not common.any():
            raise ValueError("No all-period common valid pixels")
        with rasterio.open(output/"landuse/common_valid_mask.tif","w",driver="GTiff",
                width=shape_[1],height=shape_[0],count=1,dtype="uint8",
                transform=transform,crs=crs,nodata=0,compress="deflate") as dst:
            dst.write(common.astype("uint8"),1)
            dst.update_tags(description="1=valid in every observation; 0=excluded")
        stat,byclass=[],[]
        for y,a in zip(years,arrays):
            built=np.isin(a,[51,52,53])
            valid=a!=255
            non_ocean=common & (a!=99)
            stat.append({"year":y,"raw_valid_cells":int(valid.sum()),
                "common_valid_cells":int(common.sum()),"cell_area_km2":pixel_area,
                "builtup_cells_raw":int((built & valid).sum()),
                "builtup_cells_common":int((built & common).sum()),
                "builtup_grid_area_common_km2":int((built & common).sum())*pixel_area,
                "urban_51_grid_area_common_km2":int(((a==51)&common).sum())*pixel_area,
                "ocean_99_grid_area_common_km2":int(((a==99)&common).sum())*pixel_area,
                "builtup_pct_common_non_ocean":100*(built&common).sum()/non_ocean.sum() if non_ocean.any() else None})
            for item in lookup.itertuples(index=False):
                n=int(((a==item.class_code)&common).sum())
                byclass.append({"year":y,"class_code":item.class_code,"class_name":item.class_name,
                      "group_name":item.group_name,"cell_count_common":n,"grid_area_km2":n*pixel_area})
        s=pd.DataFrame(stat)
        s["years_since_previous"]=s.year.diff()
        s["net_change_km2"]=s.builtup_grid_area_common_km2.diff()
        s["annualized_net_change_km2"]=s.net_change_km2/s.years_since_previous
        csvsave(s,output/"landuse/landuse_yearly_stats.csv")
        csvsave(pd.DataFrame(byclass),output/"landuse/landuse_by_class.csv")
        csvsave(pd.DataFrame(audit),output/"qa/raster_audit.csv")

        # 4. Export supplied boundaries for geographic display; do not rename six groups into modern districts.
        bounds=[]
        candidates=[
          ("深圳市行政区划_地理坐标.shp","city_boundary.geojson","shi"),
          ("深圳市区县行政区划.shp","district_groups_original.geojson","xian"),
          ("深圳市乡镇街道边界.shp","street_groups_original.geojson","xiang")]
        for name,target,key in candidates:
            shp=next(root.rglob(name))
            features=[]
            with fiona.open(shp) as src:
                src_crs=src.crs_wkt or src.crs
                for item in src:
                    geom=transform_geom(src_crs,"EPSG:4326",item["geometry"])
                    features.append({"type":"Feature","geometry":dict(geom),
                                     "properties":dict(item["properties"])})
                bounds.append({"file":name,"features":len(features),
                       "source_crs":str(src.crs),"output_crs":"EPSG:4326",
                       "names":"、".join(str(f["properties"][key]) for f in features)})
            (output/"boundary"/target).write_text(json.dumps(
                  {"type":"FeatureCollection","features":features},ensure_ascii=False),encoding="utf-8")
        csvsave(pd.DataFrame(bounds),output/"qa/boundary_audit.csv")
    return {"years":years,"common_valid_cells":int(common.sum()),"land_grant_rows":len(r)}

if __name__=="__main__":
    parser=argparse.ArgumentParser(description="Prepare Shenzhen land history data")
    parser.add_argument("archive")
    parser.add_argument("output")
    args=parser.parse_args()
    print(prepare(args.archive,args.output))
