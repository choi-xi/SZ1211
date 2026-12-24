"""Report for a completed full workflow. Reads only that run's artifacts."""
import hashlib
import json
import re
from itertools import combinations
import numpy as np
import pandas as pd
import composite_report as base
import task_service as tasks

PIPELINE = 'group-v7-full'
KINDS = {'commercial':'商铺', 'office':'办公', 'residential':'住宅'}
TESTED = {'hot','cold','not_sig'}


def root_for(rid):
    if not isinstance(rid,str) or not re.fullmatch('[0-9a-f]{32}',rid):
        raise ValueError('运行编号无效')
    job = tasks.find_job(rid)
    if not job or job.get('state') != 'success' or job.get('plan',{}).get('pipeline') != PIPELINE:
        raise ValueError('请选择成功完成的全流程研究')
    root = (tasks.RUNS / rid).resolve()
    if root.parent != tasks.RUNS.resolve() or not root.is_dir():
        raise ValueError('本次运行成果已不存在')
    return root, job


def list_runs():
    rows=[]
    for r in tasks.runs_manage()['rows']:
        if r.get('pipeline') != PIPELINE or r.get('state') != 'success': continue
        try:
            root, job = root_for(r['run_id'])
            p = job['plan']['parameters']
            if not all((root/f).is_file() for f in ('summary.json','history/summary.json','history/transitions.csv','history/change.tif','market/summary.json','market/economy.json','rent/grid500_gi.csv','rent/unified_grid.csv','rent/validation.json')): continue
            tm = base.datetime.fromtimestamp(r['finished_at']).astimezone().isoformat(timespec='seconds') if r.get('finished_at') else ''
            rows.append(dict(r, parameters=p, datasets=list(KINDS), dataset_labels=list(KINDS.values()), region_label='深圳全研究区域',scale_m=p['scale_m'],finished_time=tm,display_label=f"全流程研究 · 三类租金 · {p['scale_m']} m · {tm[:16]} · {r['run_id'][:8]}"))
        except (ValueError, KeyError, OSError): continue
    return rows


def build(rid):
    root, job = root_for(rid)
    sources=[]; digest=hashlib.sha256()
    def read(path, csv=False):
        p=(root/path).resolve()
        if root not in p.parents or not p.is_file(): raise ValueError(f'本次运行缺少 {path}')
        raw=p.read_bytes(); digest.update(path.encode()); digest.update(raw)
        data=pd.read_csv(p,encoding='utf-8-sig') if csv else json.loads(raw.decode('utf-8-sig'))
        sources.append(dict(label=path,rows=len(data) if csv else '—',modified=base.datetime.fromtimestamp(p.stat().st_mtime).astimezone().isoformat(timespec='seconds')))
        return data
    def num(v,n=3): return base._num(v,n)
    def table(c,cols,rows,note=''): return dict(caption=c,columns=cols,rows=rows,note=note)
    def section(i,t,l,tables=(),figures=(),paragraphs=(),metrics=()): return dict(id=i,title=t,lead=l,tables=list(tables),figures=list(figures),paragraphs=list(paragraphs),metrics=list(metrics))
    def figs(items):
        return [dict(url=f'/runs/{rid}/{p}',caption=c) for p,c in items if (root/p).is_file() and root in (root/p).resolve().parents]
    def metric(k,v): return dict(label=k,value=str(v))
    summary=read('summary.json'); h=read('history/summary.json'); tr=read('history/transitions.csv',True)
    m=read('market/summary.json'); e=read('market/economy.json'); rv=read('rent/validation.json')
    grid=read('rent/unified_grid.csv',True); gi=read('rent/grid500_gi.csv',True)
    if summary.get('pipeline')!=PIPELINE: raise ValueError('成果类型不匹配')
    params=job['plan']['parameters']; scale=params['scale_m']; theme=job['plan'].get('theme','dark')
    if theme not in ('dark','light'): raise ValueError('图件主题无效')
    if rv.get('parameters')!=params or not rv.get('reference_match') or not h.get('checks') or not all(h['checks'].values()): raise ValueError('运行参数或质量核查不一致')
    if not {'gid','i','j','east_m','north_m'}.issubset(grid) or not {'gid','rent_type','i','j','n','median','gi_class'}.issubset(gi): raise ValueError('格网字段不完整')
    if grid.gid.duplicated().any() or gi.duplicated(['rent_type','gid']).any(): raise ValueError('格网编号重复')
    if params.get('crs')!='EPSG:32650' or params.get('origin_m')!=[0,0] or scale!=500: raise ValueError('不支持的全流程格网配置')
    ids='G'+str(scale)+'_'+grid.i.astype(int).astype(str)+'_'+grid.j.astype(int).astype(str)
    if not ids.eq(grid.gid).all() or not np.allclose(grid.east_m,(grid.i+.5)*scale,rtol=0,atol=1e-6) or not np.allclose(grid.north_m,(grid.j+.5)*scale,rtol=0,atol=1e-6): raise ValueError('格网原点或坐标不一致')
    if set(gi.rent_type)!=set(KINDS) or not set(gi.gid)<=set(grid.gid) or not set(gi.gi_class)<=TESTED|{'untestable'}: raise ValueError('租金格网分类异常')
    gref=grid.set_index('gid'); groups={}; rents=[]; rentfig=[]
    for k,label in KINDS.items():
        g=gi[gi.rent_type==k].set_index('gid'); s=rv['summary'][k]; c=g.gi_class.value_counts(); pre=k[:3]
        ref=gref.loc[g.index]
        if not np.array_equal(g[['i','j']].values,ref[['i','j']].values) or not np.allclose(g['median'],ref[pre+'_median']) or not np.array_equal(g.n.values,ref[pre+'_n'].values): raise ValueError(f'{label}格网结果不一致')
        if len(g)!=s['cells'] or int(g.n.sum())!=s['locations'] or int(c.get('hot',0))!=s['hot'] or int(c.get('cold',0))!=s['cold']: raise ValueError(f'{label}汇总与格网不一致')
        groups[k]=g
        rents.append([label,s['locations'],num(s['median_rent'],2),len(g),int(g.gi_class.isin(TESTED).sum()),int(c.get('hot',0)),int(c.get('cold',0)),int(c.get('not_sig',0)),num(s['moran_I'],4),num(s['moran_p'],4)])
        rentfig.extend(figs([(f'rent/{theme}/{k}_{suffix}.png',f'{label} · {title}') for suffix,title in [('grid','格网中位租金'),('gi','显著热点与冷点'),('kde','租金加权核密度')]]))
    pairs=[]
    for a,b in combinations(KINDS,2):
        x,y=groups[a],groups[b]; common=x.index[x.gi_class.isin(TESTED)].intersection(y.index[y.gi_class.isin(TESTED)])
        ha=set(common[x.loc[common,'gi_class'].eq('hot')]); hb=set(common[y.loc[common,'gi_class'].eq('hot')]); union=ha|hb
        # Spearman uses shared observed cells, independent of Gi* test eligibility.
        xy=pd.concat([x['median'],y['median']],axis=1,join='inner').dropna(); rho=None
        if len(xy)>=3 and xy.iloc[:,0].nunique()>1 and xy.iloc[:,1].nunique()>1: rho=xy.iloc[:,0].rank().corr(xy.iloc[:,1].rank())
        pairs.append([KINDS[a],KINDS[b],len(common),len(ha&hb),len(union),num(len(ha&hb)/len(union),4) if union else '不可计算',len(xy),num(rho,4) if rho is not None else '不可计算'])
    # Link actual 500 m cell centres to this run's 1 km historical change raster.
    # This is a descriptive centre-sampling match, not an area-weighted overlay.
    import rasterio
    from pyproj import Transformer
    rp=(root/'history/change.tif').resolve()
    if root not in rp.parents or not rp.is_file(): raise ValueError('本次运行缺少历史变化栅格')
    digest.update(b'history/change.tif'); digest.update(rp.read_bytes())
    with rasterio.open(rp) as src:
        if not src.crs: raise ValueError('历史变化栅格缺少坐标系')
        transformer=Transformer.from_crs(params['crs'],src.crs,always_xy=True)
        xx,yy=transformer.transform(grid.east_m.to_numpy(),grid.north_m.to_numpy())
        values=[]
        for v in src.sample(zip(xx,yy),masked=True):
            values.append(int(v[0]) if not np.ma.is_masked(v[0]) and int(v[0]) in (1,2,3,4) else 0)
        sources.append(dict(label='history/change.tif',rows='—',modified=base.datetime.fromtimestamp(rp.stat().st_mtime).astimezone().isoformat(timespec='seconds')))
    code_by_gid=pd.Series(values,index=grid.gid)
    names={1:'持续非建设',2:'新增建设',3:'建设转出',4:'持续建设',0:'未匹配/无有效历史像元'}
    background=[]
    for k,label in KINDS.items():
        g=groups[k]; codes=code_by_gid.loc[g.index]
        for code,name in names.items():
            gg=g.loc[codes.eq(code)]; n=len(gg)
            if not n: continue
            tested=int(gg.gi_class.isin(TESTED).sum()); hot=int(gg.gi_class.eq('hot').sum())
            background.append([label,name,n,num(gg['median'].median(),2),tested,hot,num(100*hot/tested,2)+'%' if tested else '不可计算'])
    hs=h['stats']; years=h['years']; phase=m['phases']; es=e['summary']; series=m['series']
    if len(phase)!=2 or not series: raise ValueError('土地市场阶段成果不完整')
    if not summary['results']['market']['checks']['pivot_consistent'] or not summary['results']['market']['checks']['phase_years_consistent']: raise ValueError('土地市场质量核查未通过')
    if not np.isfinite(tr.area_km2).all() or (tr.area_km2 < 0).any(): raise ValueError('转移统计异常')
    ratio=phase[1]['mean']/phase[0]['mean'] if phase[0]['mean'] else None
    histlead=f"{years[0]}—{years[1]}年建设用地由{num(hs['start_km2'])}增至{num(hs['end_km2'])} km²，净变化{num(hs['net_km2'])} km²；几何重心首尾位移{num(h['centroids']['shift_km'])} km。"
    marketlead=f"{m['pivot_year']}年为最大同比增长候选节点（{num(m['pivot_growth_pct'],2)}%）；后期阶段均值为前期的{num(ratio,2)}倍。"
    sections=[section('source','研究范围与执行依据',f'指定全流程运行 {rid}。历史、市场与租金均读取该运行，不使用正式成果目录。', [table('本次参数',['参数','值'],[[k,json.dumps(params[k],ensure_ascii=False) if isinstance(params[k],(list,dict)) else str(params[k])] for k in ('crs','origin_m','scale_m','min_n','knn_k','gi_test','fdr','alpha','moran_permutations','kde_bandwidth_m')])]),
      section('history','历史建设空间演变',histlead,[table('建设空间变化',['起始面积 km²','期末面积 km²','新增 km²','转出 km²','净变化 km²','年均净变化 km²'],[[num(hs[k]) for k in ('start_km2','end_km2','gain_km2','loss_km2','net_km2','annual_net_km2')]]),table('地类转移（非零组合）',['期初类型','期末类型','面积 km²'],[[str(a.from_name),str(a.to_name),num(a.area_km2)] for a in tr.itertuples()])],figs([('history/change_map.png','建设空间变化'),('history/centroid_map.png','建设空间几何重心')]),paragraphs=['整格面积估计，几何重心不等于城市经济或功能中心。', *h.get('warnings', [])]),
      section('market','土地市场与经济背景',marketlead,[table('阶段统计',['起始年','结束年','年数','年均金额（亿元）','中位金额（亿元）'],[[p['start_year'],p['end_year'],p['n'],num(p['mean'],2),num(p['median'],2)] for p in phase]),table('年度市场趋势',['年份','金额（亿元）','同比（%）','三年移动均值'],[[a['year'],num(a['land_grant_100m_cny'],2),num(a.get('growth_pct'),2),num(a.get('moving_avg'),2)] for a in series]),table(f"经济结构（{e['start_year']}—{e['end_year']}）",['指标','期初','期末'],[[name,num(es[a],2),num(es[b],2)] for name,a,b in [('GDP（亿元）','gdp_start_100m_cny','gdp_end_100m_cny'),('人口（万人）','population_start_10k','population_end_10k'),('第三产业占比（%）','tertiary_share_start_pct','tertiary_share_end_pct')]])],paragraphs=['名义市场金额为多源研究整理值；阶段候选节点不是显著性断点。', *m.get('warnings', []), *e.get('warnings', [])]),
      section('rent','三类租金空间格局','以本次格网中位数、Gi*分类及Moran结果为依据。图件为本次运行导出，缺失图件不以旧图替代。',[table('三类租金结果',['类型','有效位置','中位租金','有样本格','可检验格','热点','冷点','不显著','Moran I','置换 p'],rents)],rentfig),
      section('relations','跨类型空间关系','基于本次格网重新计算，而不是读取旧综合分析表。',[table('热点重叠与租金相关',['对象A','对象B','共同可检验格','热点交集','热点并集','Jaccard','共同租金格','Spearman'],pairs,'Jaccard限共同可检验格；Spearman限共同有有效租金的格网。两者均为描述性统计，未执行关系显著性检验。')]),
      section('background','历史建设状态与租金格局','将本次500 m租金格网中心转换至历史变化栅格坐标系，匹配1 km像元的建设变化类别。',[table('历史状态分组统计',['类型','历史建设状态','有样本格','格网中位租金的中位数','可检验格','热点','热点占比'],background,'热点占比以组内可检验格为分母；未匹配单独列出。中心点匹配不等于面积加权叠加，结果仅为描述性关联。')],paragraphs=['土地利用历史空间与租金观测时期不同；投影基准转换精度未独立核查。']),
      section('conclusion','综合发现与核查','历史与市场提供长期背景，三类租金及其空间重叠反映不同观测时期的现状截面。',paragraphs=[histlead,marketlead,f'本次共复算 {len(pairs)} 组跨类型关系。' + '；'.join(f'{p[0]}与{p[1]}：Jaccard={p[5]}，Spearman={p[7]}' for p in pairs) + '。','历史面积恒等式、市场阶段检查及租金参考成果核查已通过；历史变化与租金格网已做中心点匹配；人口信令、POI、建成环境、LISA及关系置换检验未在本次运行复算，不引用旧结论。'])]
    rep=dict(ok=True,title='全流程研究 · 综合分析报告',subtitle='历史演变 → 市场背景 → 租金格局 → 空间关系',generated_at=base._now(),interpretation=dict(question=f'全流程研究成果 · {rid}',topic_labels=['全流程运行成果'],area='深圳全研究区域',n=params['min_n'],run_id=rid,dataset_mode='run'),abstract=[histlead,marketlead,f'三类租金共{sum(r[1] for r in rents)}个有效位置，已复算三组空间关系。'],key_metrics=[metric('建设用地净变化',num(hs['net_km2'])+' km²'),metric('市场阶段候选节点',m['pivot_year']),metric('有效租金位置',sum(r[1] for r in rents)),metric('跨类型关系',len(pairs))],sections=sections,further_questions=[],limitations=['不同租金观测时期不一致，不作时间增长或因果推断。','全市年度市场金额不可分配到租金格网。','未重算的人口、建成环境、LISA及关系显著性检验不展示。历史关联采用中心点匹配，不能解释为因果。','本报告不覆盖正式研究成果，不重新执行已完成的历史、市场和租金模型。'],data=dict(signature=digest.hexdigest()[:16],sources=sources,imports=[],note=f'唯一来源：运行 {rid}。报告为确定性计算与整理，不依赖大模型。'))
    rep['markdown']=base._markdown(rep)
    return rep
