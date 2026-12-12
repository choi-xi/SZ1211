"""Create local display-only geographic backdrop and cached observed-year PNGs.
Input boundary/roads from user's SZ1211 original platform; lon/lat interpreted
as WGS84 as documented there, not independently survey-verified.
Research stats continue to use original Albers rasters.
"""
from pathlib import Path
import json
import numpy as np
from PIL import Image,ImageDraw
import rasterio
from rasterio.warp import reproject,Resampling
from rasterio.transform import from_bounds
ROOT=Path(__file__).resolve().parent.parent
SRC=ROOT/'data'/'basemap_source'
OUT=ROOT/'web'/'maps'
RECT=[112.90,21.90,115.60,23.50]
W,H=3000,1924
PALETTE={1:('耕地','#b9aa7d'),2:('林地','#668978'),3:('草地','#98aa8a'),4:('水域','#60869b'),5:('建设用地','#cf987d'),6:('其他用地','#a6a3a0'),9:('海洋','#354c5c')}
CHANGE={1:('持续非建设用地','#718b89'),2:('新增建设用地','#e7b06f'),3:('转出建设用地','#c78ba7'),4:('持续建设用地','#6fabb1')}
def xy(p):
    return ((p[0]-RECT[0])/(RECT[2]-RECT[0])*(W-1),(RECT[3]-p[1])/(RECT[3]-RECT[1])*(H-1))
def main():
    b=json.loads((SRC/'boundary.json').read_text())
    r=json.loads((SRC/'roads.json').read_text())
    img=Image.new('RGB',(W,H),'#202c35')
    # Optional regional vector context supplied by the group, not synthetic geography.
    # GeoJSON must be WGS84, display-only, and have documented provenance.
    regional=SRC/'regional_context.geojson'
    if regional.exists():
        obj=json.loads(regional.read_text(encoding='utf-8'))
        for feat in obj.get('features',[]):
            g=feat.get('geometry') or {}
            typ=g.get('type'); coords=g.get('coordinates',[])
            if typ in ('Polygon','MultiPolygon'):
                polys=[coords] if typ=='Polygon' else coords
                for rings in polys:
                    mask=np.zeros((H,W),dtype=np.uint8)
                    for ring in rings:
                        temp=Image.new('1',(W,H),0)
                        ImageDraw.Draw(temp).polygon([xy(p) for p in ring],fill=1)
                        mask^=np.asarray(temp,dtype=np.uint8)
                    img.paste('#202c35' if feat.get('properties',{}).get('kind')=='water' else '#303e43',(0,0,W,H),Image.fromarray(mask*255))
            elif typ in ('LineString','MultiLineString'):
                for line in ([coords] if typ=='LineString' else coords):
                    ImageDraw.Draw(img).line([xy(p) for p in line],fill='#405259',width=1)
    # Unmapped surroundings remain neutral background, not asserted as water.
    for area,feats in b.items():
        for rings in feats:
            mask=np.zeros((H,W),dtype=np.uint8)
            for ring in rings:
                temp=Image.new('1',(W,H),0)
                ImageDraw.Draw(temp).polygon([xy(p) for p in ring],fill=1)
                mask^=np.asarray(temp,dtype=np.uint8)
            img.paste('#39484b' if area=='shenzhen' else '#344147',(0,0,W,H),Image.fromarray(mask*255))
    # Rasterize genuine road vectors for consistent rendering in Cesium and SVG.
    road_overlay=Image.new('RGBA',(W,H),(0,0,0,0))
    draw=ImageDraw.Draw(road_overlay)
    p=0
    for i,n in enumerate(r['n']):
        pts=[xy((r['xy'][p+2*j]/10000,r['xy'][p+2*j+1]/10000)) for j in range(n)]
        p+=2*n
        draw.line(pts,fill=(177,191,183,95) if i<1500 else (160,180,175,65),width=2 if i<1000 else 1)
    assert p==len(r['xy'])
    road_overlay.save(OUT/'roads-overlay.png',optimize=True)
    base=Image.alpha_composite(img.convert('RGBA'),road_overlay)
    base.convert('RGB').save(OUT/'basemap-muted.png',optimize=True)
    config=json.loads((ROOT/'engine'/'config.json').read_text())
    dest_transform=from_bounds(*RECT,W,H)
    for year in config['observed_years']:
        path=ROOT/'data'/'landuse'/'rasters'/f'landuse_{year}.tif'
        with rasterio.open(path) as src, rasterio.open(ROOT/'data'/'landuse'/'common_valid_mask.tif') as m:
            data=src.read(1); mask=m.read(1)==1
            grouped=np.where(mask,np.where(data==99,9,data//10),0).astype('uint8')
            dst=np.zeros((H,W),np.uint8)
            reproject(grouped,dst,src_transform=src.transform,src_crs=src.crs,
                      src_nodata=0,dst_transform=dest_transform,dst_crs='EPSG:4326',dst_nodata=0,
                      resampling=Resampling.nearest)
        color=np.zeros((H,W,4),np.uint8)
        for code,(label,c) in PALETTE.items():
            rgb=[int(c[i:i+2],16) for i in (1,3,5)]
            color[dst==code]=[*rgb,65 if code==9 else 196]
        composite=Image.alpha_composite(Image.alpha_composite(img.convert('RGBA'),Image.fromarray(color)),road_overlay).convert('RGB')
        composite.save(OUT/f'frame_{year}.png',optimize=True)
    meta={'rectangle':RECT,'width':W,'height':H,
          'base':'maps/basemap-muted.png','roads_overlay':'maps/roads-overlay.png','regional_context':regional.exists(),'source':'GSHHG/WDBII 区域地理背景（Basemap-data 2.0.0）；原SZ1211深圳/香港边界及20000条抽稀路网。仅展示，不作测量或历史路网。',
          'land_palette':PALETTE,'change_palette':CHANGE,
          'frame_urls':{str(y):f'maps/frame_{y}.png' for y in config['observed_years']}}
    (OUT/'display.json').write_text(json.dumps(meta,ensure_ascii=False,indent=2),encoding='utf-8')
if __name__=='__main__':main()
