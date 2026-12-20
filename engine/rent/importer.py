"""Local rental import core. HTTP transport and approval remain in server.py."""
import hashlib
import io
import json
import math
import re
import uuid
import shutil
import zipfile
from pathlib import Path
from collections import Counter

import pandas as pd
from rasterio.warp import transform
from . import datasets as d

ROOT = d.ROOT / 'data/imported_rent'
MAX_BYTES = 20 * 1024 * 1024
MAX_ROWS = 100_000
ID = re.compile(r'user_[0-9a-f]{32}\Z')
FORMATS = {'.csv', '.xlsx', '.geojson'}


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, allow_nan=False).encode('utf-8')


def parse(blob, suffix, sheet=0):
    if suffix not in FORMATS or not 0 < len(blob) <= MAX_BYTES:
        raise ValueError('文件格式或大小不符合要求')
    if suffix == '.csv':
        for enc in ('utf-8-sig', 'gb18030'):
            try:
                df = pd.read_csv(io.BytesIO(blob), encoding=enc, nrows=MAX_ROWS+1, dtype=str)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ValueError('无法识别 CSV 编码')
    elif suffix == '.xlsx':
        import zipfile
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            if sum(i.file_size for i in z.infolist()) > 100 * 1024 * 1024:
                raise ValueError('Excel 解压体积超限')
        df = pd.read_excel(io.BytesIO(blob), sheet_name=sheet, nrows=MAX_ROWS+1, dtype=str, engine='openpyxl')
    else:
        doc = json.loads(blob.decode('utf-8-sig'))
        if doc.get('type') != 'FeatureCollection' or not isinstance(doc.get('features'), list):
            raise ValueError('需要 GeoJSON FeatureCollection')
        if len(doc['features']) > MAX_ROWS:
            raise ValueError('记录数超限')
        records = []
        for f in doc['features']:
            g = f.get('geometry') or {}
            if g.get('type') != 'Point' or len(g.get('coordinates', [])) < 2:
                raise ValueError('仅支持 Point')
            records.append({**(f.get('properties') or {}), '__x': g['coordinates'][0], '__y': g['coordinates'][1]})
        df = pd.DataFrame(records)
    if len(df.columns)>200 or not df.columns.is_unique:
        raise ValueError('列数超限或重复字段')
    if not 0 < len(df) <= MAX_ROWS:
        raise ValueError('空数据或记录数超限')
    return df


def preview(blob, suffix, sheet=0):
    df = parse(blob, suffix, sheet)
    return {'record_count':len(df), 'columns':[{'name':str(c),'missing':int(df[c].isna().sum())} for c in df.columns],
            'preview':json.loads(df.head(10).to_json(orient='records', force_ascii=False))}


def register(blob, suffix, mapping, meta, sheet=0, root=ROOT):
    """Call only after user confirms mapping; no arbitrary file paths or script execution."""
    df = parse(blob, suffix, sheet)
    for k in ('label','period','source','sample_definition'):
        if not isinstance(meta.get(k), str) or not meta[k].strip():
            raise ValueError(f'请填写 {k}')
    if meta['period'].lstrip().startswith(('=', '+', '-', '@')):
        raise ValueError('观测时期不合法')
    if meta.get('rent_type') not in ('commercial','office','residential','custom'):
        raise ValueError('未知租金类型')
    crs = meta.get('source_crs')
    if crs not in ('EPSG:4326','EPSG:4490') or meta.get('confirmed') is not True:
        raise ValueError('请确认真实坐标基准及映射')
    unit = meta.get('unit')
    if unit not in ('CNY/m2/month','CNY/m2/day','CNY/unit/month'):
        raise ValueError('未知租金单位')
    required = ['longitude','latitude','rent'] + (['area'] if unit=='CNY/unit/month' else [])
    if any(mapping.get(k) not in df.columns for k in required):
        raise ValueError('缺少必需字段映射')
    for k in ('district','sample_id'):
        if mapping.get(k) is not None and mapping[k] not in df.columns:
            raise ValueError(f'无效字段: {k}')
    days = meta.get('days_per_month') if unit=='CNY/m2/day' else 1
    if type(days) not in (int,float) or not math.isfinite(days) or not 0 < days <= 31:
        raise ValueError('请确认日租换算系数')
    key = 'user_'+uuid.uuid4().hex
    rows, invalid, ids = [], Counter(), set()
    west,south,east,north = d.CONFIG['study_bbox']
    for i, raw in enumerate(df.to_dict('records'),1):
        x,y,rent = [d.numeric_text(raw[mapping[k]]) for k in required[:3]]
        if not all(math.isfinite(v) for v in (x,y,rent)) or not (-180<=x<=180 and -90<=y<=90):
            invalid['invalid_numeric_or_coordinate']+=1; continue
        if unit=='CNY/unit/month':
            area=d.numeric_text(raw[mapping['area']])
            if not math.isfinite(area) or area<=0:
                invalid['invalid_area']+=1; continue
            rent/=area
        else:
            rent*=days
        if not math.isfinite(rent) or rent<=0:
            invalid['invalid_rent']+=1; continue
        if crs!='EPSG:4326':
            xx,yy=transform(crs,'EPSG:4326',[x],[y]); x,y=xx[0],yy[0]
        if not (west<=x<=east and south<=y<=north):
            invalid['outside_study_bbox']+=1; continue
        sid = raw.get(mapping.get('sample_id')) if mapping.get('sample_id') else str(i)
        sid = '' if pd.isna(sid) else str(sid).strip()
        if not sid or sid in ids:
            invalid['invalid_or_duplicate_id']+=1; continue
        if sid.startswith(('=', '+', '-', '@', '\t', '\r', '\n')):
            invalid['unsafe_sample_id']+=1; continue
        district=raw.get(mapping.get('district')) if mapping.get('district') else None
        district = '未分区' if pd.isna(district) else str(district).strip() or '未分区'
        if district.startswith(('=', '+', '-', '@', '\t', '\r', '\n')):
            invalid['unsafe_district']+=1; continue
        ids.add(sid)
        rows.append(dict(zip(d.FIELDS,(sid,meta['rent_type'],x,y,rent,meta['period'],district,None))))
    if not rows or (invalid and meta.get('allow_drop_invalid') is not True):
        raise ValueError(f'无有效记录或需确认剔除规则: {dict(invalid)}')
    data=encode(rows)
    quality={'input_count':len(df),'valid_count':len(rows),'fields':list(d.FIELDS),'invalid':dict(invalid),'issues':[],
             'coordinate_duplicates':len(rows)-len({(r['longitude'],r['latitude']) for r in rows}),
             'analysis_ready':True,'formal_ready':False}
    metadata={'dataset':key,'label':meta['label'],'period':meta['period'],'source':meta['source'],'unit':d.UNIT,
              'year':None,'crs':'EPSG:4326','source_crs':crs,'display_crs':'EPSG:4326','input_stage':'user_import',
              'sample_definition':meta['sample_definition'],'rent_type':meta['rent_type'],'coordinate_status':'user_declared',
              'pending':['用户声明的坐标、单位及样本口径尚需独立复核；仅限探索性分析。'],
              'version':d.digest(data),'source_hash':d.digest(blob),'mapping':mapping,'import_options':meta,'quality':quality}
    parent=Path(root); parent.mkdir(parents=True,exist_ok=True)
    directory=parent/('.pending_'+key)
    directory.mkdir(exist_ok=False)
    try:
        (directory/('source'+suffix)).write_bytes(blob)
        (directory/'rows.json').write_bytes(data)
        pd.DataFrame(rows,columns=d.FIELDS).to_csv(directory/'standardized.csv',index=False,encoding='utf-8-sig')
        (directory/'metadata.json').write_bytes(encode(metadata))
        directory.rename(parent/key)
    except Exception:
        shutil.rmtree(directory,ignore_errors=True)
        raise
    return {'dataset_id':key,'metadata':metadata,'quality':quality}


class ImportedAdapter:
    def __init__(self, root=ROOT): self.root=Path(root)
    def keys(self):
        return sorted(p.name for p in self.root.glob('user_*') if ID.fullmatch(p.name) and (p/'metadata.json').is_file())
    def read(self,key):
        if not isinstance(key,str) or not ID.fullmatch(key): raise ValueError('无效数据集ID')
        directory=self.root/key
        if not directory.is_dir(): raise ValueError('导入数据集不存在')
        raw=(directory/'rows.json').read_bytes(); mb=(directory/'metadata.json').read_bytes()
        meta=json.loads(mb); rows=json.loads(raw)
        if meta['dataset']!=key or d.digest(raw)!=meta['version'] or len(rows)!=meta['quality']['valid_count']:
            raise ValueError('导入数据版本或完整性校验失败')
        meta['metadata_version']=d.digest(mb)
        return d.RentData(meta,rows,meta['quality'])


class CombinedAdapter:
    def __init__(self,builtin, imported=None): self.builtin=builtin; self.imported=imported or ImportedAdapter()
    def read(self,key):
        return self.builtin.read(key) if key in d.CONFIG['datasets'] else self.imported.read(key)
    def keys(self): return list(d.CONFIG['datasets'])+self.imported.keys()
