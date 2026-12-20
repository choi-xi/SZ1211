"""Local single-user import transport; bounded in-memory staging, no client paths."""
import threading, time, uuid
from urllib.parse import urlparse, parse_qs
from . import importer as m, datasets as d
LOCK=threading.RLock()
STAGED={}
TTL=900
MAX_STAGED=60*1024*1024

def clean():
    for key in list(STAGED):
        if time.monotonic()-STAGED[key][0]>TTL: del STAGED[key]

def catalog():
    result={k:{**v,"imported":False} for k,v in d.CONFIG['datasets'].items()}
    for key in d.ADAPTER.imported.keys():
        try:
            data=d.ADAPTER.read(key)
            result[key]={"label":data.metadata['label'],"period":data.metadata['period'],"imported":True,"quality":data.quality}
        except (ValueError,OSError,KeyError): continue
    return result

def inspect_upload(handler):
    q=parse_qs(urlparse(handler.path).query)
    suffix=q.get('suffix',[''])[0].lower()
    length=int(handler.headers.get('Content-Length','0'))
    if suffix not in m.FORMATS or not 0<length<=m.MAX_BYTES: raise ValueError('文件格式或大小不符合要求')
    if handler.headers.get('Content-Type')!='application/octet-stream': raise ValueError('需要二进制文件请求')
    blob=handler.rfile.read(length)
    if len(blob)!=length: raise ValueError('上传不完整')
    result=m.preview(blob,suffix)
    if suffix=='.xlsx':
        import pandas as pd, io
        with pd.ExcelFile(io.BytesIO(blob),engine='openpyxl') as book: result['sheets']=book.sheet_names
    with LOCK:
        clean()
        if len(STAGED)>=24 or sum(len(v[1]) for v in STAGED.values())+length>MAX_STAGED: raise ValueError('暂存容量已满，请稍后重试')
        key=uuid.uuid4().hex; STAGED[key]=(time.monotonic(),blob,suffix)
    return {**result,'upload_id':key}

def staged(body, register=False):
    key=body.get('upload_id')
    if not isinstance(key,str): raise ValueError('上传ID无效')
    with LOCK:
        clean()
        if key not in STAGED: raise ValueError('上传已过期，请重新选择文件')
        _,blob,suffix=STAGED[key]
        sheet=body.get('sheet',0)
        if type(sheet) not in (int,str) or (type(sheet) is int and sheet<0): raise ValueError('工作表无效')
        if not register: return m.preview(blob,suffix,sheet)
        result=m.register(blob,suffix,body['mapping'],body['metadata'],sheet,root=m.ROOT)
        del STAGED[key]
        return result

def check_origin(handler):
    origin=handler.headers.get('Origin')
    if origin and origin not in ('http://'+handler.headers.get('Host',''), 'https://'+handler.headers.get('Host','')): raise ValueError('禁止跨站上传')
    if handler.headers.get('Host','').split(':')[0] not in ('localhost','127.0.0.1'): raise ValueError('仅支持本地服务')
