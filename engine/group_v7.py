"""Member 2 orchestration; v7 rent stage. No writes to member 1 composite module."""
from pathlib import Path
import hashlib, uuid, json
import numpy as np
import pandas as pd
from scipy.spatial import cKDTree
from scipy.stats import norm
from scipy.sparse import csr_matrix
from pyproj import Transformer
import research as r
import advanced_research as ar
import history_tools as ht
from map_layout_v3 import projected_boundary, draw_grid, draw_geojson, draw_points
ROOT=r.ROOT
REF=ROOT/'data/group_v7_reference'
KINDS=('commercial','office','residential'); CN=dict(zip(KINDS,('商铺','办公','住宅')))
BW=dict(zip(KINDS,(1020,1020,800)))
PIPELINES={'group-v7-full','group-v7-rent','group-v7-market'}
PARAMS={'crs':'EPSG:32650','origin_m':[0,0],'scale_m':500,'min_n':1,'aggregation':'median','knn_k':15,'gi_self_included':True,'gi_test':'normal_two_sided','fdr':'BH','alpha':.05,'moran_permutations':9999,'seed':1211,'kde_bandwidth_m':BW,'kde_weights':'within_type_grid_rent_percentile','source':'member1_v7_harmonised_points'}
# 土地市场按真实执行阶段拆分；事件按这些名称如实发射，不伪造进度。
MARKET_STEPS=('market_read','market_trend','market_stage','market_economy','market_check','market_export')
MARKET_CN={'market_read':'年度数据读取与质量检查','market_trend':'土地市场趋势分析','market_stage':'同比增长与阶段统计','market_economy':'经济及产业结构分析','market_check':'结果核查','market_export':'成果整理与导出'}
MARKET_PARAMS={'scope':'全市年度统计（不做地块级或区级金额分配）','unit':'亿元（名义金额，研究采用值）','stage_method':'期内最大年度同比增长，据此确定阶段分界年，非显著性断点检验','economy_indicators':['GDP（亿元，当年价）','常住人口（万人）','三次产业结构（%）'],'source_files':['data/economy/land_grant_annual.csv','data/economy/city_annual.csv']}
COLORS=['#4285d4','#36bfc5','#f2ce65','#f28f59','#e84c80']

def hash_file(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def source_files(pipeline):
    files=[]
    if pipeline in ('group-v7-rent','group-v7-full'):files.extend([REF/'unified_points.csv',REF/'reference_gi.csv',REF/'reference_grid.csv',REF/'reference_moran.csv',REF/'reference_kde.csv',ROOT/'data/boundary/city_boundary.geojson'])
    if pipeline in ('group-v7-market','group-v7-full'):files.extend([ROOT/'data/economy/land_grant_annual.csv',ROOT/'data/economy/city_annual.csv'])
    if pipeline=='group-v7-full':files.extend(sorted((ROOT/'data/landuse/rasters').glob('*.tif')));files.append(ROOT/'data/landuse/common_valid_mask.tif')
    return {str(p.relative_to(ROOT)):hash_file(p) for p in files}
def signature():return hashlib.sha256(Path(__file__).read_bytes()+Path(__file__).with_name('map_layout_v3.py').read_bytes()).hexdigest()[:16]
def make_plan(req):
    pipeline=req.get('pipeline'); theme=req.get('theme','dark')
    if pipeline not in PIPELINES or theme not in ('dark','light'):raise ValueError('无效研究模板或主题')
    # Immutable research template; select all three for exact common KDE evaluation set.
    steps=(['history']+list(MARKET_STEPS)+['rent','handoff'] if pipeline=='group-v7-full'
           else list(MARKET_STEPS) if pipeline=='group-v7-market' else ['rent','handoff'])
    parameters=MARKET_PARAMS if pipeline=='group-v7-market' else PARAMS
    return {'plan_id':uuid.uuid4().hex,'pipeline':pipeline,'parameters':parameters,'theme':theme,'steps':steps,'engine_signature':signature(),'input_hashes':source_files(pipeline),'approval_required':True,'warnings':[]}
def knn(coords,k,self_include):
    n=len(coords);_,idx=cKDTree(coords).query(coords,k=min(k if self_include else k+1,n))
    W=np.zeros((n,n),float)
    for a in range(n):
        nb=np.atleast_1d(idx[a]); W[a,nb[:k] if self_include else [b for b in nb if b!=a][:k]]=1
    return W/W.sum(1,keepdims=True)
def bh(p):
    out=np.full(len(p),np.nan);good=np.isfinite(p);pv=p[good];o=np.argsort(pv);q=np.minimum.accumulate((pv[o]*len(pv)/np.arange(1,len(pv)+1))[::-1])[::-1];tmp=np.empty(len(pv));tmp[o]=np.clip(q,0,1);out[good]=tmp;return out

def rent_run(out,theme):
    pts=pd.read_csv(REF/'unified_points.csv'); needed={'kind','lng','lat','value'}
    if not needed<=set(pts) or not np.isfinite(pts[['lng','lat','value']]).all().all() or (pts.value<=0).any():raise ValueError('v7位置数据异常')
    if pts.duplicated(['kind','lng','lat']).any():raise ValueError('v7输入并非唯一位置')
    tr=Transformer.from_crs(4326,32650,always_xy=True);pts['E'],pts['N']=tr.transform(pts.lng.to_numpy(),pts.lat.to_numpy());pts['i']=np.floor(pts.E/500).astype(int);pts['j']=np.floor(pts.N/500).astype(int)
    grid=None
    for k in KINDS:
        g=pts[pts.kind==k].groupby(['i','j']).value.agg(['size','median']).reset_index().rename(columns={'size':k[:3]+'_n','median':k[:3]+'_median'})
        grid=g if grid is None else grid.merge(g,on=['i','j'],how='outer')
    grid=grid.sort_values(['j','i']).reset_index(drop=True);grid['gid']='G500_'+grid.i.astype(str)+'_'+grid.j.astype(str);grid['east_m']=(grid.i+.5)*500;grid['north_m']=(grid.j+.5)*500
    coords=grid[['east_m','north_m']].to_numpy();boundary=projected_boundary(ROOT/'data/boundary/city_boundary.geojson');ref=pd.read_csv(REF/'reference_gi.csv');mref=pd.read_csv(REF/'reference_moran.csv').query('scale_m==500 and k==15');gref=pd.read_csv(REF/'reference_grid.csv')
    kr=pd.read_csv(REF/'reference_kde.csv').set_index('gid');checks={};summaries={};gi_tables=[];kde=grid[['gid','i','j','east_m','north_m']].copy();out.mkdir(parents=True,exist_ok=True);pts.to_csv(out/'unified_points.csv',index=False,encoding='utf-8-sig')
    for k in KINDS:
        pre=k[:3];e=grid[grid[pre+'_n']>=1].copy();x=e[pre+'_median'].to_numpy();n=len(x);xy=e[['east_m','north_m']].to_numpy();W=knn(xy,15,True);xb=x.mean();s=np.sqrt(max(float(np.sum(x*x)/n-xb*xb),0));s1=W.sum(1);s2=(W*W).sum(1);den=s*np.sqrt(np.clip((n*s2-s1*s1)/(n-1),0,None));z=np.divide(W@x-xb*s1,den,out=np.full(n,np.nan),where=den>0);p=2*norm.sf(abs(z));q=bh(p)
        e['rent_type']=k;e['n']=e[pre+'_n'].astype(int);e['median']=x;e['z_gi']=z;e['p_gi']=p;e['q_bh']=q;e['gi_class']=np.where(~np.isfinite(z),'untestable',np.where((q<.05)&(z>0),'hot',np.where((q<.05)&(z<0),'cold','not_sig')))
        gi_tables.append(e[['gid','i','j','rent_type','n','median','z_gi','p_gi','q_bh','gi_class']]);rr=ref[ref.rent_type==k].set_index('gid').sort_index();ee=e.set_index('gid').sort_index()
        checks[k+'_gi']=bool(rr.index.equals(ee.index) and (rr.gi_class==ee.gi_class).all() and np.allclose(rr.z_gi,ee.z_gi,rtol=1e-8,atol=1e-8,equal_nan=True) and np.allclose(rr.q_bh,ee.q_bh,rtol=1e-8,atol=1e-8,equal_nan=True))
        checks[k+'_balance']=bool(e.n.sum()==(pts.kind==k).sum())
        # Moran identical KNN convention, sparse matrix only accelerates multiplication.
        M=csr_matrix(knn(xy,15,False));v=x-x.mean();d=float(v@v);I=float(v@(M@v)/d);rng=np.random.default_rng(1211);ge=0
        for _ in range(9999):
            vv=rng.permutation(v);ge+=int(float(vv@(M@vv)/d)>=I)
        pm=(ge+1)/10000;mr=mref[mref.rent_type==k].iloc[0];checks[k+'_moran']=bool(np.isclose(I,mr.I,atol=1e-10) and np.isclose(pm,mr.p_perm,atol=1e-10))
        w=pd.Series(x).rank(pct=True).to_numpy();dens=np.zeros(len(grid));bw=BW[k]
        for lo in range(0,n,256):
            ds=((coords[:,None,:]-xy[None,lo:lo+256,:])**2).sum(2);dens+=(np.exp(-.5*ds/bw**2)*w[None,lo:lo+256]).sum(1)
        kde[pre+'_kde']=dens/dens.max();checks[k+'_kde']=bool(np.allclose(kde[pre+'_kde'].to_numpy(),kr.loc[grid.gid,pre+'_kde_'+str(bw)].to_numpy(),atol=5.1e-5,rtol=0));grid[pre+'_pctile']=grid[pre+'_median'].rank(pct=True)*100
        counts=e.gi_class.value_counts();summaries[k]={'locations':int((pts.kind==k).sum()),'median_rent':float(pts.loc[pts.kind==k,'value'].median()),'cells':n,'hot':int(counts.get('hot',0)),'cold':int(counts.get('cold',0)),'moran_I':I,'moran_p':pm,'kde_bw':bw}
        # Fixed data-driven percentile thresholds; do not copy reference mock-up numbers.
        breaks=np.unique(np.quantile(x,[.2,.4,.6,.8]));labels=[f'<{breaks[0]:.2f}',*[f'{a:.2f}–<{b:.2f}' for a,b in zip(breaks,breaks[1:])],f'≥{breaks[-1]:.2f}'];pal=COLORS[:len(labels)];cols=[pal[j] for j in np.searchsorted(breaks,x,side='right')]
        gi_pal={'hot':'#f28f59','cold':'#73c9d8','not_sig':'#92abbf','untestable':'#b39bd6'};gi_lbl={'hot':'显著热点','cold':'显著冷点','not_sig':'不显著','untestable':'不可检验'}
        for th in (theme, 'light' if theme=='dark' else 'dark'):
            folder=out/th;pp=pts[pts.kind==k];draw_points(folder/(k+'_points'),pp.E,pp.N,pp.value,boundary,CN[k]+' · 位置租金','元/㎡·月',breaks,labels,pal,th);draw_grid(folder/(k+'_grid'),e,boundary,x,cols,list(zip(labels,pal)),CN[k]+' · 格网中位租金','元/㎡·月',th)
            draw_grid(folder/(k+'_gi'),e,boundary,z,[gi_pal[a] for a in e.gi_class],[(gi_lbl[a],gi_pal[a]) for a in gi_pal],CN[k]+' · Gi* 热点与冷点','',th)
            draw_grid(folder/(k+'_kde'),grid,boundary,kde[pre+'_kde'],None,None,CN[k]+' · 租金加权核密度','相对密度（无量纲）',th,continuous=True)
    g0=grid.set_index('gid').sort_index();g1=gref.set_index('gid').sort_index();checks['grid_ids_and_medians']=bool(g0.index.equals(g1.index) and all(np.allclose(g0[k[:3]+'_median'],g1[k[:3]+'_median'],equal_nan=True) for k in KINDS))
    grid=grid.merge(gref[['gid','lng','lat','district']],on='gid',how='left',validate='one_to_one');grid['common_n1']=grid[[k[:3]+'_n' for k in KINDS]].notna().all(axis=1);grid['common_n3']=grid[[k[:3]+'_n' for k in KINDS]].ge(3).all(axis=1);grid.to_csv(out/'unified_grid.csv',index=False,encoding='utf-8-sig');pd.concat(gi_tables).to_csv(out/'grid500_gi.csv',index=False,encoding='utf-8-sig');kde.to_csv(out/'kde_relative.csv',index=False,encoding='utf-8-sig')
    result={'data_stage':'member1_v7_harmonised_points_recomputed','parameters':PARAMS,'union_cells':len(grid),'summary':summaries,'checks':checks,'reference_match':all(checks.values())};r.dump(out/'validation.json',result)
    # Export standard spatial layers for member 1; WGS84 coordinates and stable G500 IDs.
    from shapely.geometry import box, mapping
    from shapely.ops import transform
    to_geo=Transformer.from_crs(32650,4326,always_xy=True)
    for k in KINDS:
        pre=k[:3]; sub=pd.concat(gi_tables).query('rent_type==@k'); points=pts[pts.kind==k]; folder=out/k;folder.mkdir(exist_ok=True)
        def write_features(name,items):r.dump(folder/name,{'type':'FeatureCollection','features':items})
        write_features('points.geojson',[{'type':'Feature','geometry':{'type':'Point','coordinates':[float(a.lng),float(a.lat)]},'properties':{'value':float(a.value),'point_id':a.point_id,'unit':'元/㎡·月'}} for a in points.itertuples()])
        features=[]
        for a in sub.itertuples():
            geom=mapping(transform(to_geo.transform,box(a.i*500,a.j*500,(a.i+1)*500,(a.j+1)*500)))
            features.append({'type':'Feature','geometry':geom,'properties':{'gid':a.gid,'median':float(a.median),'n':int(a.n),'gi_class':a.gi_class,'z_gi':float(a.z_gi) if np.isfinite(a.z_gi) else None,'q_bh':float(a.q_bh) if np.isfinite(a.q_bh) else None}})
        write_features('grid_gi.geojson',features)
    if not all(checks.values()):raise ValueError('v7复现未通过：'+str(checks))
    return result

def run_workflow(plan, directory, emit):
    d=Path(directory);d.mkdir(parents=True,exist_ok=True)
    if plan.get('engine_signature')!=signature() or plan.get('input_hashes')!=source_files(plan['pipeline']):raise ValueError('源数据或代码变化，需重新制定计划')
    results={}
    def step(name,fn,inputs=None):
        event={'step':name,'state':'running','time':r.now(),**( {'inputs':inputs} if inputs else {})};emit(event)
        try:res=fn();results[name]=res;emit({**event,'state':'success','time':r.now()});return res
        except Exception as exc:emit({**event,'state':'error','message':str(exc),'time':r.now()});raise
    if 'history' in plan['steps']:
        def history():
            p=r.make_plan(2000,2023,'all');p['approval']=plan.get('approval');result=r.run_workflow(p,d/'history',lambda e:emit({**e,'stage':'history'})); from historical_maps_v3 import render_history_run; render_history_run(d/'history',d/'history',plan['theme']);return result
        step('history',history)
    if any(s in plan['steps'] for s in MARKET_STEPS):
        def market():
            dest=d/'market';dest.mkdir(parents=True,exist_ok=True)
            # 1) 读取与质量检查：land_market_stages 内部校验缺年与金额为正，失败即报错。
            m=step('market_read',ar.land_market_stages,{'source':'data/economy/land_grant_annual.csv + city_annual.csv'})
            years=[int(x['year']) for x in m['series']]
            # 2) 趋势整理：校验年度连续性并给出统计时期与单位口径。
            def trend():
                gaps=[b-a for a,b in zip(years,years[1:]) if b-a!=1]
                if gaps:raise ValueError('年度序列存在缺年：'+str(gaps))
                return {'start_year':years[0],'end_year':years[-1],'n_years':len(years),'unit':'亿元（名义金额）'}
            info=step('market_trend',trend,{'range':f"{years[0]}—{years[-1]}"})
            # 3) 阶段统计：直接引用已计算的探索性两阶段，不重新建模。
            phases=step('market_stage',lambda:m['phases'],{'pivot_year':m['pivot_year'],'method':'期内最大年度同比，阶段分界年'})
            # 4) 经济及产业结构：真实调用 history_tools，区间与市场序列一致。
            e=step('market_economy',lambda:ht.analyze_economy(info['start_year'],info['end_year']),{'source':'data/economy/city_annual.csv'})
            # 5) 结果核查：最大同比一致性、阶段年数守恒。
            def check():
                s=pd.DataFrame(m['series']);g=s.land_grant_100m_cny.pct_change()*100
                peak=int(s.loc[g.idxmax(),'year'])
                if peak!=m['pivot_year'] or not np.isclose(float(g.max()),m['pivot_growth_pct'],rtol=1e-8):raise ValueError('最大同比与汇总不一致')
                if sum(p['n'] for p in m['phases'])!=len(years):raise ValueError('阶段年数与序列长度不一致')
                return {'pivot_consistent':True,'phase_years_consistent':True}
            checks=step('market_check',check,{'items':'最大同比一致性、阶段年数守恒'})
            # 6) 成果导出：保持既有文件名与格式。
            def export():
                pd.DataFrame(m['series']).to_csv(dest/'market_series.csv',index=False,encoding='utf-8-sig')
                pd.DataFrame(m['phases']).to_csv(dest/'market_stages.csv',index=False,encoding='utf-8-sig')
                r.dump(dest/'economy.json',e);r.dump(dest/'summary.json',m)
                return {'files':['market_series.csv','market_stages.csv','economy.json','summary.json']}
            files=step('market_export',export,{'dest':'market/'})
            return {'start_year':info['start_year'],'end_year':info['end_year'],'pivot_year':m['pivot_year'],
                    'pivot_growth_pct':m['pivot_growth_pct'],'phases':phases,'economy':e['summary'],
                    'checks':checks,'artifacts':files['files'],'warnings':m['warnings']}
        results['market']=market()
    if 'rent' in plan['steps']:step('rent',lambda:rent_run(d/'rent',plan['theme']))
    if 'handoff' in plan['steps']:
        def handoff():
            h={'schema':'member1-v7-input-v1','stage':'inputs_only','run_id':d.name,'parameters':PARAMS,'rent_grid':'rent/unified_grid.csv','rent_gi':'rent/grid500_gi.csv','rent_layers':'rent/{rent_type}/grid_gi.geojson','rent_kde':'rent/kde_relative.csv','history_change':'history/change.geojson' if 'history' in results else None,'market':'market/summary.json' if 'market' in results else None,'note':'综合空间关系分析由独立模块负责；本任务未重新计算综合关系或人口模型。'};r.dump(d/'member1_handoff.json',h);return h
        step('handoff',handoff)
    result={'pipeline':plan['pipeline'],'results':results,'artifacts':{str(p.relative_to(d)):str(p.relative_to(d)) for p in d.rglob('*') if p.is_file() and p.name not in ('job.json','job.pending.json')}};r.dump(d/'summary.json',result);result['artifacts']['summary.json']='summary.json';return result
