"""Display exports. All calculations and figure coordinates use the registered projection."""
import csv
import json
from pathlib import Path
from threading import Lock

import numpy as np
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import transform, transform_geom

from .datasets import CONFIG, FIELDS, ROOT, UNIT

STYLES = {
    "no_samples": ("无样本", "#34465a"), "insufficient": ("样本不足", "#71899e"),
    "untestable": ("不可检验", "#b39bd6"), "not_significant": ("不显著", "#92abbf"),
    "hot": ("显著热点", "#f28f59"), "cold": ("显著冷点", "#73c9d8"),
}
PLOT_LOCK = Lock()


def json_file(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf-8")


def csv_file(path, rows, fields=None):
    with path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.DictWriter(file, fieldnames=fields or list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def feature(geometry, properties):
    return {"type": "Feature", "geometry": geometry, "properties": properties}


def collection(features):
    return {"type": "FeatureCollection", "features": list(features)}


def grid_geometry(cell, scale):
    x, y, half = cell["x"], cell["y"], scale/2
    return {"type": "Polygon", "coordinates": [[[x-half,y-half],[x+half,y-half],
                                                [x+half,y+half],[x-half,y+half],[x-half,y-half]]]}


def write_results(output, params, rows, grid, districts, density, bounds, summary):
    csv_file(output/"samples.csv", rows, [*FIELDS,"x","y","grid_id"])
    csv_file(output/"grid.csv", grid)
    csv_file(output/"districts.csv", districts, ["district","n","mean","median","min","max","std"])
    csv_file(output/"coverage.csv", summary["coverage"])
    xs,ys = transform(summary["metadata"]["crs"],CONFIG["display_crs"],
                      [r["longitude"] for r in rows],[r["latitude"] for r in rows])
    json_file(output/"points.geojson", collection(
        feature({"type":"Point","coordinates":[x,y]},
                {"sample_id":r["sample_id"],"district":r["district"],"value":r["rent_month_m2"],"unit":UNIT})
        for r,x,y in zip(rows,xs,ys)))
    # The CSV includes all cells. Display vectors omit empty cells to keep the map legible.
    occupied = [c for c in grid if c["n"]]
    transformed = transform_geom(CONFIG["projection"], CONFIG["display_crs"],
                                 [grid_geometry(c,params["scale_m"]) for c in occupied], precision=8)
    breaks = summary["grid_legend"]
    json_file(output/"grid.geojson", collection(
        feature(g, {**c, "label":f'{c["median"]:.2f} {UNIT} · {c["n"]} 条',
                    "color":breaks[np.searchsorted(summary["grid_breaks"],c["median"],side="right").item()]["color"]})
        for c,g in zip(occupied,transformed)))
    json_file(output/"gi_star.geojson", collection(
        feature(g, {**c,"label":STYLES[c["status"]][0],"color":STYLES[c["status"]][1]})
        for c,g in zip(occupied,transformed)))
    height, width = density.shape
    with rasterio.open(output/"kde.tif","w",driver="GTiff",width=width,height=height,count=1,
                       dtype="float32",crs=CONFIG["projection"],transform=from_bounds(*bounds,width,height),
                       compress="deflate") as file:
        file.write(density[::-1].astype("float32"),1)
    with PLOT_LOCK:
        summary["fonts"] = figures(output, params, rows, grid, districts, density, bounds, summary)
    json_file(output/"summary.json", summary)


def figures(output, params, rows, grid, districts, density, bounds, summary):
    from matplotlib import colormaps, font_manager, rc_context
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from matplotlib.patches import Rectangle
    from matplotlib.collections import PatchCollection
    from .model import extent

    fonts = {entry.name for entry in font_manager.fontManager.ttflist}
    chinese = next((name for name in ("SimHei","Microsoft YaHei","Noto Sans CJK SC","WenQuanYi Zen Hei")
                    if name in fonts), None)
    latin = "Arial" if "Arial" in fonts else "DejaVu Sans"
    families = [latin]+([chinese] if chinese else [])
    dark, panel, ink, accent = "#101f30","#142738","#e6eff7","#73c9d8"
    city = json.loads((ROOT/"data/boundary/city_boundary.geojson").read_bytes())
    boundary = transform_geom(CONFIG["display_crs"],CONFIG["projection"],city["features"][0]["geometry"])
    limits = extent(params["region"])
    cmap = colormaps["YlGnBu_r"]
    name = summary["metadata"]["label"]
    titles = {"distribution":("租金频率分布","Rent frequency"),"point_map":("租金点位","Rent locations"),
              "grid_map":("格网中位租金","Grid median rent"),"kde_map":("样本点核密度","Sample KDE"),
              "gi_map":("Gi* 热点与冷点","Gi* hot and cold cells"),"district_chart":("交付分区租金中位数","District median rent")}
    unit = UNIT if chinese else "CNY / m² / month"
    with rc_context({"font.family":families,"axes.unicode_minus":False,"svg.fonttype":"path","text.color":ink,
                     "axes.labelcolor":ink,"xtick.color":ink,"ytick.color":ink}):
        for key,(zh,en) in titles.items():
            if key in ("point_map","grid_map","kde_map","gi_map"):continue
            fig = Figure(figsize=(8,5.3),dpi=125,facecolor=dark,layout="constrained")
            FigureCanvasAgg(fig)
            ax = fig.add_subplot(facecolor=panel)
            ax.set_title((f"{name} · {zh}" if chinese else en),color=ink)
            for spine in ax.spines.values():
                spine.set_color("#385469")
            if key in ("point_map","grid_map","kde_map","gi_map"):
                ax.set(xlim=(limits[0],limits[2]),ylim=(limits[1],limits[3]),aspect="equal",
                       xlabel="Easting (m)",ylabel="Northing (m)")
                for polygon in boundary["coordinates"]:
                    for ring in polygon:
                        x,y = zip(*ring)
                        ax.plot(x,y,color="#9dbdce",lw=.6,zorder=3)
            if key=="distribution":
                ax.hist([r["rent_month_m2"] for r in rows],bins="auto",color=accent)
                ax.set(xlabel=unit,ylabel="样本数" if chinese else "Samples")
            elif key=="point_map":
                dots=ax.scatter([r["x"] for r in rows],[r["y"] for r in rows],c=[r["rent_month_m2"] for r in rows],
                                cmap=cmap,s=7,alpha=.85,linewidths=0)
                fig.colorbar(dots,ax=ax,label=unit)
            elif key in ("grid_map","gi_map"):
                occupied=[c for c in grid if c["n"]]
                scale=params["scale_m"]
                colors=([STYLES[c["status"]][1] for c in occupied] if key=="gi_map" else
                        [summary["grid_legend"][np.searchsorted(summary["grid_breaks"],c["median"],side="right")]["color"]
                         for c in occupied])
                ax.add_collection(PatchCollection([Rectangle((c["x"]-scale/2,c["y"]-scale/2),scale,scale)
                                                   for c in occupied],facecolor=colors,linewidths=0))
                legend=STYLES.values() if key=="gi_map" else [(v["label"],v["color"]) for v in summary["grid_legend"]]
                if key=="gi_map" and not chinese:
                    legend=zip(["No samples","Insufficient","Untestable","Not significant","Hot","Cold"],
                               [v[1] for v in STYLES.values()])
                handles=[Rectangle((0,0),1,1,facecolor=color,label=label) for label,color in legend]
                ax.legend(handles=handles,loc="upper left",facecolor=panel,labelcolor=ink,fontsize=8)
            elif key=="kde_map":
                left,bottom,right,top=bounds
                image=ax.imshow(density,extent=(left,right,bottom,top),origin="lower",cmap=cmap,alpha=.85)
                fig.colorbar(image,ax=ax,label="Samples / km²")
            else:
                labels=[r["district"] for r in districts] if chinese else [str(i) for i in range(1,len(districts)+1)]
                ax.barh(labels,[r["median"] for r in districts],color=accent)
                ax.set_xlabel(unit)
            for suffix in ("png","svg"):
                fig.savefig(output/f"{key}.{suffix}",facecolor=dark)
            fig.clear()
    # Use the same final map style for the four export maps; retain original numeric classes.
    from map_layout_v3 import projected_boundary, draw_grid, draw_points, draw_raster, fonts
    import pandas as pd
    b=projected_boundary(ROOT/"data/boundary/city_boundary.geojson")
    occupied=[c for c in grid if c["n"]];scale=params["scale_m"]
    table=pd.DataFrame({"i":[int(round((c["x"]-scale/2)/scale)) for c in occupied],"j":[int(round((c["y"]-scale/2)/scale)) for c in occupied]})
    values=np.array([c["median"] for c in occupied]);breaks=summary["grid_breaks"];leg=summary["grid_legend"];palette=[v["color"] for v in leg];labels=[v["label"] for v in leg]
    grid_colors=[palette[i] for i in np.searchsorted(breaks,values,side="right")]
    for theme,suffix in (("dark",""),("light","_light")):
        folder=output
        draw_points(folder/("point_map"+suffix),[r["x"] for r in rows],[r["y"] for r in rows],[r["rent_month_m2"] for r in rows],b,name+" · 租金点位",UNIT,breaks,labels,palette,theme)
        draw_grid(folder/("grid_map"+suffix),table,b,values,grid_colors,list(zip(labels,palette)),name+" · 格网中位租金",UNIT,theme,scale=scale)
        draw_grid(folder/("gi_map"+suffix),table,b,values,[STYLES[c["status"]][1] for c in occupied],list(STYLES.values()),name+" · Gi* 热点与冷点","",theme,scale=scale)
        draw_raster(folder/("kde_map"+suffix),density,bounds,b,name+" · 样本点核密度","样本数/km²",theme)
    chinese,latin=fonts()
    return {"chinese":chinese,"latin":latin,
            "note":"未找到中文黑体或替代字体，图件切换英文标签；分区编号按 districts.csv 顺序。" if not chinese else
            ("使用中文黑体。" if chinese=="SimHei" else "未找到 SimHei，采用已安装中文无衬线字体。")}
