"""Map-side Agent jobs: reuse the existing model loop and research tools.
No second analysis engine. The public events contain tool actions, not hidden reasoning.
Local-only; jobs/session memory is bounded, evidence files are stored under runs/<id>.
"""
from __future__ import annotations
import copy, json, math, re, shutil, threading, time, uuid
from pathlib import Path
from . import adapter  # sets up the existing engine imports
import research as r
import mini_agent as ma

LOCK = threading.RLock()
JOBS, SESSIONS = {}, {}
TERMINAL = {'success', 'error', 'cancelled'}
MAX_JOBS, MAX_SESSIONS = 40, 16
class Cancelled(Exception): pass

def safe_text(v):
    return re.sub(r'sk-[A-Za-z0-9_-]{8,}', 'sk-[hidden]', str(v))

def clean(v):
    # Avoid invalid JSON and redact accidental secret strings from public events.
    if isinstance(v, dict): return {safe_text(k): clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)): return [clean(x) for x in v]
    if isinstance(v, float) and not math.isfinite(v): return None
    if isinstance(v, str): return safe_text(v)
    return v

def nearest(y): return min(r.YEARS, key=lambda n: (abs(n-y), n))
def corrections(years):
    return [{'requested':y, 'suggested':nearest(y)} for y in dict.fromkeys(years) if y not in r.YEARS]

def evidence(job, ev):
    """Adapt actual tool return data; only publish server-created files under this run."""
    d = ev.get('data') or {}; args = ev.get('args') or {}; name = ev['name']
    rid=job['run_id']; out=r.RUNS/rid; stem=f"tool_{len(job['events']):02d}"
    result={'summary':ev.get('summary',''), 'metrics':[], 'artifacts':[], 'warnings':ev.get('warnings',[]), 'map':None}
    def metric(label, val, unit=''):
        if isinstance(val,(int,float)) and math.isfinite(val): result['metrics'].append({'label':label,'value':val,'unit':unit})
    def artifact(p,label):
        a={'label':label,'url':f'/runs/{rid}/{p.name}','type':p.suffix[1:]}; result['artifacts'].append(a); return a['url']
    def geo(fc,label,kind,legend=None):
        p=out/(stem+'.geojson'); r.dump(p,fc); url=artifact(p,label)
        result['map']={'url':url,'kind':kind,'label':label,'legend':legend or []}
    if not ev.get('ok'): return result
    if name=='compare_landuse':
        s=d.get('summary',{}); a,b=int(d['start_year']),int(d['end_year'])
        for k,label in [('start_area_km2','期初建设用地'),('end_area_km2','期末建设用地'),('gained_km2','新增'),('lost_km2','转出'),('net_change_km2','净增')]: metric(label,s.get(k),'km²')
        if s.get('start_area_km2'): metric('相对净增率',s['net_change_km2']/s['start_area_km2']*100,'%')
        import rasterio
        src=(r.ROOT/'outputs'/f'land_change_{a}_{b}.tif').resolve()
        if src.is_file() and src.is_relative_to((r.ROOT/'outputs').resolve()):
            p=out/(stem+'.tif'); shutil.copyfile(src,p); artifact(p,'变化栅格 GeoTIFF（下载）')
            with rasterio.open(p) as ds:
                arr=ds.read(1); fc=r.geo_features(arr,arr!=0,ds.transform,ds.crs,r.CHANGE_COLORS,'change')
            geo(fc,f'{a}–{b} 全域建设用地变化','change')
        if d.get('transitions'):
            import pandas as pd
            p=out/(stem+'_transitions.csv'); pd.DataFrame(d['transitions']).to_csv(p,index=False,encoding='utf-8-sig'); artifact(p,'地类转移表 CSV')
    elif name=='grid_median':
        for k,label in [('points','有效点数'),('cells_total','全部格网'),('cells_kept','达标格网')]: metric(label,d.get(k))
        cells=d.get('top_cells') or []; cell=d.get('cell_deg')
        if cells: metric('最高格网中位数',cells[0].get('median'),'原数据单位')
        result['warnings'].append('仅为已有经纬度网格中位数的 Top-N 高值探索，不是统一投影500米格网或显著性热点；单位及坐标需核验。')
        # Only the documented WGS84 coordinate fields support automatic spatial display.
        if str(args.get('lng_col','lng84')).lower()=='lng84' and str(args.get('lat_col','lat84')).lower()=='lat84' and isinstance(cell,(int,float)) and 0<cell<=0.1:
            features=[]; half=cell/2
            for i,c in enumerate(cells):
                x,y=c['lng'],c['lat']
                if not (112.9<=x<=115.6 and 21.9<=y<=23.5): continue
                ring=[[x-half,y-half],[x+half,y-half],[x+half,y+half],[x-half,y+half],[x-half,y-half]]
                features.append({'type':'Feature','properties':{'color':'#e7b06f','label':f'高值格网 {i+1} · {c["median"]} · n={c["n"]}','median':c['median'],'n':c['n']},'geometry':{'type':'Polygon','coordinates':[ring]}})
            if features: geo({'type':'FeatureCollection','features':features},f'租金 Top-{len(features)} 高值格网（探索）','vector',[{'label':'Top-N 高值网格 · 非显著性热点','color':'#e7b06f'}])
        else: result['warnings'].append('坐标字段不能确认是已登记的 WGS84 字段，未自动上图。')
        if cells:
            import pandas as pd
            p=out/(stem+'_top_cells.csv'); pd.DataFrame(cells).to_csv(p,index=False,encoding='utf-8-sig'); artifact(p,'Top-N 格网统计 CSV')
    elif name=='centroid_trajectory':
        import advanced_research as ar
        data=ar.centroid_trajectory(); geo(data['geojson'],'12期建设用地几何重心','vector',[{'label':'建设用地几何重心及轨迹','color':'#f0d4a0'}]); metric('首尾位移',data.get('net_km'),'km'); metric('累计路径',data.get('path_km'),'km')
    elif name=='transition_matrix':
        for k,label in [('gain_km2','新增'),('loss_km2','转出'),('net_km2','净增')]: metric(label,d.get(k),'km²')
    elif name in ('rent_result','run_result'):
        # 已完成运行的真实结果：摘要指标 + 关键产物下载链接 + 可上图图层（租金 Gi* / 历史变化矢量）。
        keep={'gi_star.geojson':'Gi* 热点图层 GeoJSON','grid.csv':'格网统计 CSV','districts.csv':'分区统计 CSV',
              'coverage.csv':'覆盖评估 CSV','gi_map.png':'Gi* 热点图 PNG','grid_map.png':'格网中位租金图 PNG',
              'distribution.png':'租金分布直方图 PNG',
              'change.geojson':'建设用地变化矢量 GeoJSON','transitions.csv':'地类转移表 CSV',
              'centroids.geojson':'重心迁移点位 GeoJSON','summary.json':'运行汇总 JSON',
              'market_series.csv':'土地市场年度序列 CSV','market_stages.csv':'土地市场阶段统计 CSV',
              'economy.json':'经济背景指标 JSON','validation.json':'质量校验 JSON',
              'unified_grid.csv':'统一租金格网 CSV','grid500_gi.csv':'Gi* 检验结果 CSV',
              'kde_relative.csv':'相对核密度 CSV','member1_handoff.json':'综合分析交接清单 JSON'}
        meta=d.get('datasets') or {}
        for key,ds in meta.items():                       # 租金：逐数据集摘要
            if not isinstance(ds,dict): continue
            lab=ds.get('label') or key; unit=ds.get('unit') or ''
            for k,title,u in (('valid_count',f'{lab}有效样本','条'),('median',f'{lab}中位数',unit),('mean',f'{lab}均值',unit)):
                metric(title,ds.get(k),u)
            sc=ds.get('status_counts') or {}
            if isinstance(sc.get('hot'),int): metric(f'{lab}显著高值格',sc['hot'],'个')
            if isinstance(sc.get('testable'),int): metric(f'{lab}可检验格',sc['testable'],'个')
        # 土地市场/全流程：来自 run_result 的真实摘要
        market=d.get('market') or {}
        if isinstance(market,dict) and market:
            metric('阶段分界年',market.get('pivot_year'),'年 · 按最大年度同比确定')
            metric('最大年度同比增幅',market.get('pivot_growth_pct'),'%')
            for i,phase in enumerate((market.get('phases') or [])[:2],1):
                metric(f'阶段{i}年均市场金额',phase.get('mean'),'亿元')
        rent_group=d.get('rent') or {}
        if isinstance(rent_group,dict):
            for key,ds in (rent_group.get('summary') or {}).items():
                if not isinstance(ds,dict): continue
                lab=ds.get('label') or key
                for k,title,u in (('locations',f'{lab}位置数','个'),('cells',f'{lab}有样本格','格'),
                                  ('hot',f'{lab}显著热点','格'),('cold',f'{lab}显著冷点','格'),
                                  ('moran_I',f'{lab}Moran I','')):
                    metric(title,ds.get(k),u)
        st=d.get('stats') or {}                            # 历史：引擎原始统计
        if st:
            for k,label in (('start_km2','期初建设用地'),('end_km2','期末建设用地'),('gained_km2','新增'),
                            ('lost_km2','转出'),('net_km2','净增')): metric(label,st.get(k),'km²')
            shift=(d.get('centroids') or {}).get('shift_km')
            if isinstance(shift,(int,float)): metric('重心迁移距离',shift,'km')
        hist=d.get('history') or {}                        # 全流程中的历史子任务
        if isinstance(hist,dict) and hist.get('stats'):
            hs=hist['stats']
            for k,label in (('start_km2','期初建设用地'),('end_km2','期末建设用地'),('net_km2','净增')):
                metric(f'历史·{label}',hs.get(k),'km²')
        runs_root=r.RUNS.resolve()
        for raw in ev.get('artifacts') or []:
            try: src=Path(raw).resolve()
            except (TypeError,ValueError): continue
            if not src.is_file() or src.name not in keep or not src.is_relative_to(runs_root): continue
            key=src.parent.name; ds=meta.get(key) or {}; lab=ds.get('label')
            dst=out/(f'{stem}_{key}_{src.name}' if (lab or src.parent!=runs_root) else f'{stem}_{src.name}'); shutil.copyfile(src,dst)
            url=artifact(dst,f'{lab} · {keep[src.name]}' if lab else keep[src.name])
            if result.get('map'): continue
            if src.name=='gi_star.geojson':
                legend=ds.get('gi_legend') or []
                if not legend:
                    try: legend=json.loads((src.parent/'summary.json').read_text(encoding='utf-8')).get('gi_legend') or []
                    except Exception: legend=[]
                result['map']={'url':url,'kind':'vector','label':f'{lab or key} · Gi* 热点格','legend':legend}
            elif src.name=='change.geojson':
                result['map']={'url':url,'kind':'change','label':'建设用地变化（真实运行产物）','legend':[]}
    elif name in ('land_plan','rent_plan','rent_migration'):
        # 计划类工具：只出可审核的计划卡片，确认与执行在「连续执行」由真实前端操作完成。
        pc=d.get('plan') or {}
        result['plan_card']={'plan_id':d.get('plan_id') or pc.get('plan_id'),
                             'pipeline':d.get('pipeline') or pc.get('pipeline'),
                             'plan':pc,
                             'corrections':d.get('corrections') or pc.get('corrections') or [],
                             'migration':d.get('migration') or pc.get('migration'),
                             'requires_confirmation':True,
                             'confirm_endpoint':d.get('confirm_endpoint') or '/api/runs'}
    # Raw local result is available as a structured file, not an invented chart.
    p=out/(stem+'_data.json'); r.dump(p,clean(d)); artifact(p,'结构化工具结果 JSON')
    return clean(result)

def start(body):
    question=str(body.get('question') or '').strip(); dry=body.get('dry_run') is True
    if dry: question=ma.DEFAULT_TASK
    if not question or len(question)>2000: raise ValueError('问题长度应为1–2000字符')
    if not dry and not ma.llm_available(): raise ValueError('模型未就绪，请配置 Key 并安装依赖；连续执行无需 Key。')
    sid=body.get('session_id') or uuid.uuid4().hex
    if not isinstance(sid,str) or not re.fullmatch('[0-9a-f]{32}',sid): raise ValueError('会话ID无效')
    with LOCK:
        if any(j['session_id']==sid and j['state'] not in TERMINAL for j in JOBS.values()): raise ValueError('本会话已有未完成任务')
        for key in list(JOBS):
            if len(JOBS)<MAX_JOBS: break
            if JOBS[key]['state'] in TERMINAL: del JOBS[key]
        if len(JOBS)>=MAX_JOBS: raise ValueError('任务过多，请稍后再试')
        rid=uuid.uuid4().hex; job={'run_id':rid,'session_id':sid,'question':question,'dry_run':dry,'state':'running','events':[],'result':None,'confirmation':None,'message':None,'elapsed_ms':0}
        JOBS[rid]=job
    gate=threading.Event(); job['_gate']=gate; job['_decision']=None
    started=time.monotonic()
    def emit(event):
        with LOCK: job['events'].append(clean({'timestamp':r.now(),**event}))
    def approve(changes,scope):
        if not changes:return
        with LOCK:
            job['confirmation']={'corrections':changes,'scope':scope,'confirmation_id':uuid.uuid4().hex};job['state']='awaiting_confirmation';job['_decision']=None;gate.clear()
        if not gate.wait(180): raise Cancelled('确认超时，未继续执行')
        with LOCK:
            decision=job['_decision']; job['confirmation']=None
            if decision is not True: raise Cancelled('用户取消，未继续执行待确认操作')
            job['state']='running'
        emit({'kind':'confirmation','summary':'用户已确认建议观测年份','corrections':changes})
    approved={}
    def before_tool(name,args):
        if not isinstance(args,dict): return {}
        if name not in ('compare_landuse','transition_matrix'): return args
        params=dict(args); changes=corrections([v for k,v in params.items() if k in ('start_year','end_year') and type(v) is int]); fresh=[c for c in changes if approved.get(c['requested'])!=c['suggested']]
        approve(fresh,name)
        for c in changes: approved[c['requested']]=c['suggested']
        for k in ('start_year','end_year'):
            if params.get(k) in approved: params[k]=approved[params[k]]
        return params
    def worker():
        maps=[]; results=[]; answer=''; calls=0; successes=0
        try:
            out=r.RUNS/rid; out.mkdir(parents=True,exist_ok=True)
            task=question
            if not dry and re.search('建设用地|土地利用|地类|用地变化',task) and re.search('比较|对比|变化|转移',task):
                ys=[int(y) for y in re.findall(r'(?<!\d)(?:19\d{2}|20\d{2})(?!\d)',task)]
                changes=corrections(ys) if len(ys)==2 else []
                approve(changes,'土地观测年份')
                for c in changes: approved[c['requested']]=c['suggested']
                if changes: task+='\n用户已确认真实观测年份替换：'+str(changes)+'。计算必须采用确认后的年份。'
            with LOCK: hist=copy.deepcopy(SESSIONS.get(sid,[])) if not dry else []
            if not hist: hist=[{'role':'system','content':ma.SYSTEM_PROMPT+'\n本界面只展示可审计的工具执行记录。非观测年比较须经外部确认；不要自行改成未确认年份。不要声称近似经纬度格网是500米投影格网或Gi*热点。'}]
            for ev in ma.run_events(task,dry_run=dry,verbose=False,history=hist,before_tool=before_tool,include_data=True):
                kind=ev['type']; public={k:v for k,v in ev.items() if k not in ('type','data','artifacts')}; public['kind']=kind
                if kind=='tool_call': calls+=1
                if kind=='tool_result':
                    successes+=int(ev.get('ok',False))
                    try: res=evidence(job,ev)
                    except Exception as e: res={'summary':ev.get('summary',''),'metrics':[],'artifacts':[],'warnings':['空间产物适配失败：'+safe_text(e)],'map':None}
                    results.append(res); public['result']=res
                    if res.get('map'): maps.append(res['map'])
                if kind=='answer': answer=ev.get('text','')
                emit(public)
            result={'summary':answer,'tools_called':calls,'tools_succeeded':successes,'outputs':results,'maps':maps,'dry_run':dry}
            with LOCK:
                job.update(state='success',result=clean(result),elapsed_ms=round((time.monotonic()-started)*1000))
                if not dry and hist[-1].get('role')=='assistant' and not hist[-1].get('tool_calls'):
                    # Retain complete turns only; keep the newest four, within a size limit.
                    starts=[i for i,m in enumerate(hist) if m['role']=='user']; cut=starts[max(0,len(starts)-4)] if starts else 1
                    kept=hist[:1]+hist[cut:]
                    while len(json.dumps(kept,ensure_ascii=False))>180000 and len([m for m in kept if m['role']=='user'])>1:
                        nxt=next(i for i,m in enumerate(kept[2:],2) if m['role']=='user');kept=kept[:1]+kept[nxt:]
                    if len(json.dumps(kept,ensure_ascii=False))>180000: kept=hist[:1]
                    SESSIONS[sid]=kept
                    while len(SESSIONS)>MAX_SESSIONS: SESSIONS.pop(next(iter(SESSIONS)))
        except Cancelled as e:
            with LOCK: job.update(state='cancelled',message=str(e),confirmation=None)
        except (Exception,SystemExit) as e:
            with LOCK: job.update(state='error',message=safe_text(e),confirmation=None)
        finally:
            with LOCK: job['elapsed_ms']=round((time.monotonic()-started)*1000); snap=public_job(job)
            try:r.dump(r.RUNS/rid/'chat_record.json',snap)
            except Exception:pass
    threading.Thread(target=worker,daemon=True).start()
    return {'run_id':rid,'session_id':sid,'dry_run':dry}

def public_job(job): return clean(copy.deepcopy({k:v for k,v in job.items() if not k.startswith('_')}))
def get(rid):
    with LOCK:
        if rid in JOBS:return public_job(JOBS[rid])
    if re.fullmatch('[0-9a-f]{32}',rid):
        p=r.RUNS/rid/'chat_record.json'
        if p.is_file():return json.loads(p.read_text(encoding='utf-8'))
    return {'error':'对话运行不存在'}
def confirm(rid,body):
    with LOCK:
        job=JOBS.get(rid)
        if not job or job['state']!='awaiting_confirmation' or not job['confirmation'] or body.get('confirmation_id')!=job['confirmation']['confirmation_id'] or type(body.get('confirmed')) is not bool: raise ValueError('确认卡片已失效或参数错误')
        if job['_decision'] is not None: raise ValueError('已经提交确认')
        job['_decision']=body['confirmed'];job['_gate'].set()
    return {'accepted':True}
