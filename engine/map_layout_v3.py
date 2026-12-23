"""Final map styling. Real projected geometries; no fake scale or data classes."""
from pathlib import Path
import json, math
import numpy as np
from matplotlib import font_manager, rc_context
from matplotlib.figure import Figure
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.patches import Polygon, Patch
from matplotlib.collections import PatchCollection
from pyproj import CRS, Transformer, Geod
from shapely.geometry import shape, box
from shapely.ops import transform, unary_union

THEMES = {'dark':dict(bg='#0b2433',panel='#0b2938',ink='#e6f1f6',edge='#a6d3df',frame='#78aabb'),
          'light':dict(bg='#ffffff',panel='#ffffff',ink='#17364a',edge='#557589',frame='#a8bcc7')}

def fonts():
    names={f.name for f in font_manager.fontManager.ttflist}
    zh=next((f for f in ('SimHei','Microsoft YaHei','Noto Sans CJK SC','Noto Sans CJK JP','WenQuanYi Zen Hei') if f in names),'DejaVu Sans')
    en=next((f for f in ('Arial','Arimo','DejaVu Sans') if f in names),'DejaVu Sans')
    return zh,en

def style(theme='dark'):
    t=THEMES[theme]; zh,en=fonts()
    return rc_context({'font.family':[en,zh],'axes.unicode_minus':False,'svg.fonttype':'path','text.color':t['ink'],'axes.labelcolor':t['ink'],'xtick.color':t['ink'],'ytick.color':t['ink']})

def projected_boundary(path,crs='EPSG:32650'):
    d=json.loads(Path(path).read_text(encoding='utf-8-sig'))
    tr=Transformer.from_crs(4326,crs,always_xy=True)
    return unary_union([transform(tr.transform,shape(f['geometry'])) for f in d['features']])

def outlines(ax,geom,color,lw=.75):
    if geom.geom_type=='Polygon':
        for ring in [geom.exterior,*geom.interiors]: ax.plot(*ring.xy,color=color,lw=lw,zorder=4)
    elif hasattr(geom,'geoms'):
        for g in geom.geoms: outlines(ax,g,color,lw)
    elif geom.geom_type in ('LineString','LinearRing'): ax.plot(*geom.xy,color=color,lw=lw,zorder=4)

def finish_extent(ax,boundary,extra_bounds=None):
    b=np.array(boundary.bounds,float)
    if extra_bounds is not None:
        c=np.asarray(extra_bounds,float); b=np.r_[np.minimum(b[:2],c[:2]),np.maximum(b[2:],c[2:])]
    if not np.isfinite(b).all() or np.any(b[2:]<=b[:2]): raise ValueError('无有效地图范围')
    dx,dy=b[2:]-b[:2]; ax.set(xlim=(b[0]-dx*.025,b[2]+dx*.025),ylim=(b[1]-dy*.045,b[3]+dy*.045),aspect='equal',xlabel='东坐标 (m)',ylabel='北坐标 (m)')

def _data_box(ax,axes_rect):
    x,y,w,h=axes_rect
    p=ax.transData.inverted().transform(ax.transAxes.transform([[x,y],[x+w,y+h]]))
    return box(*p.ravel())

def _bbox_fraction(ax,artist,renderer):
    b=artist.get_window_extent(renderer).transformed(ax.transAxes.inverted())
    return (b.x0,b.y0,b.width,b.height)

def decorations(ax,crs,ink):
    """True north at map center, two-tone arrow. Ground distance at scale-bar latitude."""
    crs=CRS.from_user_input(crs)
    if not crs.is_projected or any(abs(a.unit_conversion_factor-1)>1e-8 for a in crs.axis_info[:2]): raise ValueError('比例尺要求米制投影')
    to_geo=Transformer.from_crs(crs,4326,always_xy=True); to_map=Transformer.from_crs(4326,crs,always_xy=True); geod=Geod(ellps='WGS84')
    xl,xr=ax.get_xlim(); yb,yt=ax.get_ylim(); dx=xr-xl; dy=yt-yb
    x=(xl+xr)/2; y=(yb+yt)/2; lon,lat=to_geo.transform(x,y); lon2,lat2,_=geod.fwd(lon,lat,0,1000); ex,ey=to_map.transform(lon2,lat2)
    ax.figure.canvas.draw(); a=ax.transData.transform([x,y]); b=ax.transData.transform([ex,ey]); v=b-a; v=v/np.linalg.norm(v); perp=np.array([v[1],-v[0]])
    origin=ax.transAxes.transform([.955,.88]); h=ax.bbox.height*.065; w=h*.30
    tip=origin+v*h; notch=origin+v*h*.22; left=origin-perp*w; right=origin+perp*w
    inv=ax.transAxes.inverted(); col=ax.get_facecolor()
    for vertices,fill in [([tip,left,notch],ink),([tip,notch,right],col)]:
        ax.add_patch(Polygon(inv.transform(vertices),transform=ax.transAxes,closed=True,facecolor=fill,edgecolor=ink,lw=.8,zorder=20))
    text=inv.transform(tip+v*5); ax.text(*text,'N',transform=ax.transAxes,ha='center',va='bottom',fontsize=10,color=ink,zorder=21)
    # 10 km where it fits, otherwise 1-2-5 sequence. Right-aligned and computed by geodesic distance.
    end=xr-dx*.035; yy=yb+dy*.045; choices=[100,200,500,1000,2000,5000,10000,20000,50000]
    target=max([v for v in choices if v<=dx*.18] or [100]); lo=0.; hi=dx*.35
    e_lon,e_lat=to_geo.transform(end,yy)
    for _ in range(45):
        mid=(lo+hi)/2; slon,slat=to_geo.transform(end-mid,yy); d=geod.inv(slon,slat,e_lon,e_lat)[2]
        if d<target:lo=mid
        else:hi=mid
    start=end-(lo+hi)/2; hh=dy*.008
    ax.plot([start,end],[yy,yy],color=ink,lw=1.15,zorder=22)
    for xx in (start,(start+end)/2,end):ax.plot([xx,xx],[yy-hh,yy+hh],color=ink,lw=1,zorder=22)
    ax.text((start+end)/2,yy+hh*1.3,f'{target/1000:g} km' if target>=1000 else f'{target:g} m',color=ink,ha='center',va='bottom',fontsize=9,zorder=22)
    return box(start-dx*.012,yy-dy*.025,end+dx*.012,yy+dy*.055)

def place_legend(ax,handles,unit,boundary,scale_box,theme='dark'):
    """Measure real legend; test empty areas. Prefer user's south-central sea gap."""
    t=THEMES[theme]; title='图例'+ ('\n单位：'+unit if unit else '')
    legend=None
    # Inside candidates anchored lower left; actual bbox checked against geometry and scale.
    for x,y in [(0.60,.065),(.58,.06),(.55,.055),(.47,.05),(.72,.62),(.04,.06),(.04,.68)]:
        if legend:legend.remove()
        legend=ax.legend(handles=handles,title=title,loc='lower left',bbox_to_anchor=(x,y),bbox_transform=ax.transAxes,frameon=True,facecolor=t['panel'],edgecolor=t['frame'],labelcolor=t['ink'],fontsize=8,title_fontsize=8.5,borderpad=.6,labelspacing=.3,handlelength=1.1,framealpha=.96)
        legend.get_title().set_color(t['ink']);ax.figure.canvas.draw()
        a,b,w,h=_bbox_fraction(ax,legend,ax.figure.canvas.get_renderer())
        if a<0 or b<0 or a+w>1 or b+h>.94:continue
        g=_data_box(ax,(a,b,w,h))
        if not g.intersects(boundary) and not g.intersects(scale_box):return legend
    # Never cover study data just to enforce an internal position.
    legend.remove(); legend=ax.legend(handles=handles,title=title,loc='lower left',bbox_to_anchor=(1.01,0),frameon=True,facecolor=t['panel'],edgecolor=t['frame'],labelcolor=t['ink'],fontsize=8,title_fontsize=8.5)
    legend.get_title().set_color(t['ink']);return legend

def draw_grid(path,frame,boundary,values,colors,labels,title,unit='',theme='dark',scale=500,continuous=False):
    """frame has real i,j indices; values are numeric or categories, never changed by style."""
    from matplotlib import colormaps
    t=THEMES[theme]; path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with style(theme):
        fig=Figure(figsize=(9.4,6.5),dpi=150,facecolor=t['bg'],layout='constrained');FigureCanvasAgg(fig);ax=fig.add_subplot(facecolor=t['panel'])
        ax.set_title(title,fontsize=15,fontweight='bold',color=t['ink'],pad=7)
        for s in ax.spines.values():s.set_color(t['frame'])
        x=frame.i.to_numpy()*scale;y=frame.j.to_numpy()*scale
        patches=[Polygon([[a,b],[a+scale,b],[a+scale,b+scale],[a,b+scale]],closed=True) for a,b in zip(x,y)]
        if continuous:
            coll=PatchCollection(patches,cmap=colormaps['YlGnBu_r' if theme=='dark' else 'YlGnBu'],linewidths=0);coll.set_array(np.asarray(values,float));ax.add_collection(coll);fig.colorbar(coll,ax=ax,label=unit,shrink=.58,pad=.025)
        else:ax.add_collection(PatchCollection(patches,facecolor=colors,linewidths=0))
        outlines(ax,boundary,t['edge']); finish_extent(ax,boundary,[x.min(),y.min(),x.max()+scale,y.max()+scale]);fig.canvas.draw()
        sb=decorations(ax,'EPSG:32650',t['ink'])
        if not continuous:place_legend(ax,[Patch(facecolor=c,label=l) for l,c in labels],unit,boundary,sb,theme)
        for ext in ('png','svg'):fig.savefig(path.with_suffix('.'+ext),dpi=300,facecolor=t['bg'])
        fig.clear()


def _poly_patch(poly):
    from matplotlib.path import Path as MPath
    from matplotlib.patches import PathPatch
    from shapely.geometry.polygon import orient
    poly=orient(poly,sign=1.0)
    verts=[]; codes=[]
    for ring in [poly.exterior,*poly.interiors]:
        p=list(ring.coords);verts+=p;codes += [MPath.MOVETO]+[MPath.LINETO]*(len(p)-2)+[MPath.CLOSEPOLY]
    return PathPatch(MPath(verts,codes))

def _flatten(g):
    if g.geom_type.startswith('Multi') or g.geom_type=='GeometryCollection':
        for part in g.geoms:yield from _flatten(part)
    elif not g.is_empty:yield g

def make_axes(title,theme):
    t=THEMES[theme];fig=Figure(figsize=(9.4,6.5),dpi=150,facecolor=t['bg'],layout='constrained');FigureCanvasAgg(fig);ax=fig.add_subplot(facecolor=t['panel'])
    ax.set_title(title,fontsize=15,fontweight='bold',color=t['ink'],pad=7)
    for spine in ax.spines.values():spine.set_color(t['frame'])
    return fig,ax

def save_both(fig,path,theme):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    for ext in ('png','svg'):fig.savefig(path.with_suffix('.'+ext),dpi=300,facecolor=THEMES[theme]['bg'])
    fig.clear()

def draw_geojson(path,geojson,boundary,title,theme='dark',labels=None,unit='',crs='EPSG:4326',context='all'):
    """Existing features only: no edits to source data or class thresholds. Accept dict or file."""
    doc=json.loads(Path(geojson).read_text(encoding='utf-8-sig')) if isinstance(geojson,(str,Path)) else geojson
    tr=Transformer.from_crs(crs,'EPSG:32650',always_xy=True);t=THEMES[theme];geoms=[];polys=[];pcolors=[];inferred={}
    with style(theme):
        fig,ax=make_axes(title,theme)
        for f in doc['features']:
            p=f.get('properties') or {};g=transform(tr.transform,shape(f['geometry']));color=p.get('color',t['edge']);label=p.get('label','')
            if labels is None and label:inferred[label]=color
            for part in _flatten(g):
                geoms.append(part)
                if part.geom_type=='Polygon':polys.append(_poly_patch(part));pcolors.append(color)
                elif part.geom_type=='Point':ax.scatter(part.x,part.y,c=[color],s=9,lw=0,zorder=6)
                elif part.geom_type=='LineString':ax.plot(*part.xy,c=color,lw=1.5,zorder=5)
        if not geoms:raise ValueError('无可绘制的空间要素')
        if polys:ax.add_collection(PatchCollection(polys,facecolor=pcolors,linewidths=0))
        outlines(ax,boundary,t['edge']); occupied=unary_union(geoms)
        finish_extent(ax,boundary,occupied.bounds);fig.canvas.draw();sb=decorations(ax,'EPSG:32650',t['ink'])
        items=labels if labels is not None else list(inferred.items())
        if items:place_legend(ax,[Patch(facecolor=c,label=l) for l,c in items],unit,unary_union([boundary,occupied]),sb,theme)
        save_both(fig,path,theme)

def draw_points(path,x,y,values,boundary,title,unit,breaks,labels,palette,theme='dark'):
    t=THEMES[theme];x=np.asarray(x);y=np.asarray(y);v=np.asarray(values)
    with style(theme):
        fig,ax=make_axes(title,theme);ax.scatter(x,y,c=[palette[i] for i in np.searchsorted(breaks,v,side='right')],s=9,lw=0,alpha=.9,zorder=5)
        outlines(ax,boundary,t['edge']);finish_extent(ax,boundary,[x.min(),y.min(),x.max(),y.max()]);fig.canvas.draw();sb=decorations(ax,'EPSG:32650',t['ink']);place_legend(ax,[Patch(facecolor=c,label=l) for l,c in zip(labels,palette)],unit,boundary,sb,theme);save_both(fig,path,theme)

def draw_raster(path,array,bounds,boundary,title,unit,theme='dark',cmap='YlGnBu_r'):
    t=THEMES[theme];left,bottom,right,top=bounds
    with style(theme):
        fig,ax=make_axes(title,theme);im=ax.imshow(array,extent=(left,right,bottom,top),origin='lower',cmap=cmap,alpha=.85,zorder=2)
        outlines(ax,boundary,t['edge']);finish_extent(ax,boundary,bounds);fig.colorbar(im,ax=ax,label=unit,shrink=.58,pad=.025);fig.canvas.draw();decorations(ax,'EPSG:32650',t['ink']);save_both(fig,path,theme)
