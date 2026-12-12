"""Regenerate regional background shoreline GeoJSON from Basemap-data (LGPL).
Optional build dependency: pip install basemap==2.0.0 basemap-data==2.0.0.
This coarse geographic context is display only; never use it for historical statistics.
"""
from pathlib import Path
import json
from mpl_toolkits.basemap import Basemap
ROOT=Path(__file__).resolve().parent.parent
RECT=[112.90,21.90,115.60,23.50]
m=Basemap(projection="cyl",llcrnrlon=RECT[0],llcrnrlat=RECT[1],urcrnrlon=RECT[2],urcrnrlat=RECT[3],resolution="i",area_thresh=0)
features=[]
for (xx,yy),level in sorted(zip(m.coastpolygons,m.coastpolygontypes),key=lambda x:x[1]):
    ring=[[round(float(x),6),round(float(y),6)] for x,y in zip(xx,yy)]
    if len(ring)<3:continue
    if ring[0]!=ring[-1]:ring.append(ring[0])
    features.append({"type":"Feature","properties":{"kind":"land" if level%2 else "water","level":level},"geometry":{"type":"Polygon","coordinates":[ring]}})
# WDBII rivers (as packaged with Basemap-data); only real line segments.
try:
    import matplotlib.pyplot as plt
    fig,ax=plt.subplots()
    m.drawrivers(ax=ax)
    for seg in m.riversegs:
        if len(seg)>1:
            features.append({"type":"Feature","properties":{"kind":"river"},"geometry":{"type":"LineString","coordinates":[[round(float(x),6),round(float(y),6)] for x,y in seg]}})
    plt.close(fig)
except Exception:
    pass
out=ROOT/"data"/"basemap_source"/"regional_context.geojson"
out.write_text(json.dumps({"type":"FeatureCollection","features":features},ensure_ascii=False,separators=(",",":")),encoding="utf-8")
print("Regional vector features:",len(features))
