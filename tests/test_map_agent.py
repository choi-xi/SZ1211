"""No-key regression for map Agent. Real historical computations; mocked model transport only.
Run from complete project root: python tests/test_map_agent.py
"""
import json, sys, time, tempfile
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from agent import map_chat as m
import research as r
import tools

def wait(rid, states):
    for _ in range(400):
        j=m.get(rid)
        if j['state'] in states: return j
        time.sleep(.05)
    raise AssertionError('Timeout: '+rid)

def fake_ask(client,messages):
    # Model transport stub; the tool dispatcher and historical rasters remain real.
    last=messages[-1]
    if last['role']=='user':
        return {'role':'assistant','content':None,'tool_calls':[{'id':'fake_'+str(len(messages)),'type':'function','function':{'name':'compare_landuse','arguments':json.dumps({'start_year':2011,'end_year':2023})}}]}
    return {'role':'assistant','content':'[test model transport] Tool result received.'}

with tempfile.TemporaryDirectory() as tmp, patch.object(r,'RUNS',Path(tmp)):
    req=m.start({'dry_run':True});j=wait(req['run_id'],m.TERMINAL)
    assert j['state']=='success' and j['result']['tools_succeeded']==2,j
    out=j['result']['outputs'][1];assert next(x['value'] for x in out['metrics'] if x['label']=='净增')==399
    for a in out['artifacts']: assert (Path(tmp)/req['run_id']/a['url'].split('/')[-1]).is_file()
    print('PASS fixed no-key tool chain, 399 km², real TIFF/GeoJSON/CSV')
    with patch.object(m.ma,'llm_available',return_value=True),patch.object(m.ma,'_client',return_value=object()),patch.object(m.ma,'_ask',side_effect=fake_ask):
        req=m.start({'question':'比较2011—2023年建设用地变化'});j=wait(req['run_id'],{'awaiting_confirmation'});assert not j['events']; c=j['confirmation'];assert c['corrections']==[{'requested':2011,'suggested':2010}]
        try: m.confirm(req['run_id'],{'confirmation_id':'bad','confirmed':True});raise AssertionError('bad confirmation accepted')
        except ValueError: pass
        m.confirm(req['run_id'],{'confirmation_id':c['confirmation_id'],'confirmed':False});j=wait(req['run_id'],m.TERMINAL);assert j['state']=='cancelled' and not j['events'];print('PASS preflight and cancellation (no calculation)')
        req=m.start({'question':'比较2011—2023年建设用地变化'});j=wait(req['run_id'],{'awaiting_confirmation'});m.confirm(req['run_id'],{'confirmation_id':j['confirmation']['confirmation_id'],'confirmed':True});j=wait(req['run_id'],m.TERMINAL);assert j['state']=='success',j
        assert next(e for e in j['events'] if e['kind']=='tool_call')['args']['start_year']==2010
        assert len(m.SESSIONS[req['session_id']])>=5;print('PASS confirmed correction, real dispatch, bounded session context (mocked model transport)')
        req2=m.start({'question':'再分析相同区间','session_id':req['session_id']});j=wait(req2['run_id'],{'awaiting_confirmation'});assert j['confirmation']['scope']=='compare_landuse';m.confirm(req2['run_id'],{'confirmation_id':j['confirmation']['confirmation_id'],'confirmed':True});j=wait(req2['run_id'],m.TERMINAL);assert j['state']=='success';assert len([v for v in m.SESSIONS[req['session_id']] if v['role']=='user'])==2;print('PASS follow-up tool argument gate and two-turn history')
    # Artificial fixture verifies code path, not actual Shenzhen rent results.
    root=Path(tmp)/'course';root.mkdir();rel=tools.RENT_FILES['住宅租金'];path=root/rel;path.parent.mkdir(parents=True);path.write_text('lng84,lat84,rent\n114.05,22.55,10\n114.05,22.55,20\n114.05,22.55,30\n',encoding='utf-8')
    with patch.object(tools,'DATA_DIR',root):
        try:tools._resolve('/tmp/not-course.csv');raise AssertionError('path restriction failed')
        except ValueError:pass
        d=tools.inspect_table(path=rel);assert d['ok'] and d['data']['preview']==[]
        d=tools.grid_median(path=rel,value_col='rent');assert d['ok'] and d['data']['top_cells'][0]['median']==20
        rid='a'*32;(Path(tmp)/rid).mkdir();result=m.evidence({'run_id':rid,'events':[]},{'name':'grid_median','ok':True,'data':d['data'],'summary':d['summary'],'args':{},'warnings':d['warnings']});assert result['map'] and result['map']['kind']=='vector';print('PASS rent fixture: registered path only, no raw preview, Top-N vector adapter (not research data)')
print('ALL PASS; live model, real rent and WebGL still require local acceptance.')
