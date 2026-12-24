"""Real data backend smoke test, run from SZ1211 root; no permanent runs, no plot rendering."""
from pathlib import Path
import sys, tempfile, json
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'engine'))
import group_v7 as g
import historical_maps_v3 as hm
import research as r
import composite_full_report as f

with tempfile.TemporaryDirectory() as tmp:
    f.tasks.RUNS=Path(tmp)
    rid='1'*32; root=f.tasks.RUNS/rid
    g.draw_points=g.draw_grid=lambda *a,**k:None
    hm.render_history_run=lambda *a,**k:None
    plan=g.make_plan({'pipeline':'group-v7-full','theme':'dark'})
    result=g.run_workflow(plan,root,lambda e:None)
    job={'state':'success','plan':plan,'result':result,'run_id':rid}
    r.dump(root/'job.json',job)
    rep=f.build(rid)
    json.dumps(rep,ensure_ascii=False,allow_nan=False)
    print('sections:',[s['id'] for s in rep['sections']])
    print('metrics:',rep['key_metrics'])
    print('pairs:',rep['sections'][4]['tables'][0]['rows'])
    print('history/rent rows:',len(rep['sections'][5]['tables'][0]['rows']))
    assert len(rep['sections'])==7 and len(rep['sections'][4]['tables'][0]['rows'])==3
    assert len(rep['sections'][5]['tables'][0]['rows'])>0
    assert len(f.list_runs())==1
    for invalid in ['2'*32,'../bad','']:
        try: f.build(invalid); raise AssertionError('invalid accepted')
        except ValueError: pass
    for state,pipeline in [('error',g.PARAMS),('running',g.PARAMS)]:
        r.dump(root/'job.json',dict(job,state=state))
        try: f.build(rid); raise AssertionError('incomplete accepted')
        except ValueError: pass
    r.dump(root/'job.json',dict(job,plan=dict(plan,pipeline='rent-hotspots-v1')))
    try: f.build(rid); raise AssertionError('rent-only accepted')
    except ValueError: pass
    assert len(f.list_runs())==0
    r.dump(root/'job.json',job)
    (root/'rent/grid500_gi.csv').rename(root/'rent/missing.csv')
    try: f.build(rid); raise AssertionError('missing accepted')
    except ValueError: pass
    print('PASS actual full workflow, 7 sections, 3 pairs, historical join, strict JSON, listing, rejected missing/invalid/rent-only/incomplete. Plot rendering skipped.')
