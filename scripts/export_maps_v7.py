"""Repaint real spatial artifacts without changing analysis or georeferenced images."""
import argparse,sys,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'engine'))
import research as r
from map_layout_v3 import draw_geojson,projected_boundary
from historical_maps_v3 import render_year,render_history_run
p=argparse.ArgumentParser();p.add_argument('mode',choices=['history','history-run','geojson']);p.add_argument('--source');p.add_argument('--output',required=True);p.add_argument('--theme',choices=['dark','light'],default='dark');p.add_argument('--title');p.add_argument('--unit',default='');p.add_argument('--legend',help='JSON file containing [[label,color], ...]; required for arbitrary value attributes');args=p.parse_args();out=Path(args.output);out.mkdir(parents=True,exist_ok=True)
if args.mode=='history':
    for year in r.YEARS:render_year(year,out,args.theme)
elif args.mode=='history-run':
    if not args.source:p.error('--source required')
    render_history_run(Path(args.source),out,args.theme)
else:
    if not args.source or not args.title:p.error('--source and --title required')
    labels=json.loads(Path(args.legend).read_text(encoding='utf-8')) if args.legend else None
    draw_geojson(out/Path(args.source).stem,Path(args.source),projected_boundary(r.DATA/'boundary/city_boundary.geojson'),args.title,args.theme,labels,args.unit)
