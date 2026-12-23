"""Export maps using existing course raster / change results; analysis is unchanged."""
from pathlib import Path
import json
import numpy as np
import research as r
from map_layout_v3 import draw_geojson, projected_boundary

CN_GROUPS={1:'耕地',2:'林地',3:'草地',4:'水域',5:'建设用地',6:'其他用地',9:'海洋'}
CN_CHANGE={1:'持续非建设',2:'新增建设',3:'建设转出',4:'持续建设'}
def boundary():return projected_boundary(r.DATA/'boundary/city_boundary.geojson')
def render_history_run(source,out,theme='dark'):
    source=Path(source);out=Path(out);out.mkdir(parents=True,exist_ok=True);b=boundary()
    summary=json.loads((source/'summary.json').read_text(encoding='utf-8'));years=summary['years'];region=summary['region']['label']
    draw_geojson(out/'change_map',source/'change.geojson',b,f'{years[0]}—{years[1]}年建设用地变化 · {region}',theme,[(CN_CHANGE[k],v[1]) for k,v in r.CHANGE_COLORS.items()])
    draw_geojson(out/'centroid_map',source/'centroids.geojson',b,f'{years[0]}—{years[1]}年建设用地几何重心 · {region}',theme,[('几何重心及迁移','#fff3b0')])
def render_year(year,out,theme='dark'):
    a,m,t,c=r.read_year(year);grouped=np.where(a==99,9,a//10);doc=r.geo_features(grouped,m,t,c,r.GROUPS,'landuse')
    draw_geojson(Path(out)/f'landuse_{year}',doc,boundary(),f'深圳 · {year}年土地利用',theme,[(CN_GROUPS[k],v[1]) for k,v in r.GROUPS.items()])
