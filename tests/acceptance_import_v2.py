"""Real HTTP + Workflow B smoke test; run from repository root with fixture directory argument.
Writes new imported datasets/runs on an ordinary project; use an isolated copy for testing.
"""
import json, sys, time, threading, tempfile
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"engine"))
import server
from rent import importer, datasets
from http.server import ThreadingHTTPServer


def main(fixtures):
    # isolate new test inputs and outputs; do not touch existing research data
    with tempfile.TemporaryDirectory() as tmp:
        temp=Path(tmp)
        importer.ROOT=temp/'imports'
        # default constructor binds original ROOT, so explicitly substitute test adapter
        datasets.ADAPTER=importer.CombinedAdapter(datasets.DeliveredHandoffs(),importer.ImportedAdapter(importer.ROOT))
        server.RUNS=temp/'runs'
        http=ThreadingHTTPServer(('127.0.0.1',0),server.Handler)
        thread=threading.Thread(target=http.serve_forever,daemon=True);thread.start()
        base='http://127.0.0.1:'+str(http.server_port)
        def req(path,data=None,raw=False):
            headers={}
            if data is not None:
                headers['Content-Type']='application/octet-stream' if raw else 'application/json'
                if not raw:data=json.dumps(data).encode()
            with urlopen(Request(base+path,data=data,headers=headers),timeout=120) as r:return json.load(r)
        def fail(path,data):
            try:req(path,data)
            except HTTPError as e:assert e.code==400;return
            raise AssertionError('expected rejection')
        ids=[]
        try:
            for k,period,n,median in [('commercial','2023',779,156.2321),('office','2024',3544,62.1),('residential','2025-05',3088,62.0)]:
                preview=req('/api/rent/import/inspect?suffix=.csv',(fixtures/(k+'_display_points.csv')).read_bytes(),True)
                assert preview['record_count']==n
                body={'upload_id':preview['upload_id'],'mapping':{'longitude':'longitude','latitude':'latitude','rent':'rent_month_m2','sample_id':'sample_id','district':'district'},'metadata':{'label':k,'period':period,'source':'latest display points','sample_definition':'display records','rent_type':k,'source_crs':'EPSG:4326','unit':'CNY/m2/month','confirmed':True}}
                result=req('/api/rent/import/register',body);key=result['dataset_id'];ids.append(key)
                assert result['quality']['valid_count']==n and not result['quality']['formal_ready']
                assert key in req('/api/rent/datasets')
                fail('/api/rent/import/register',body)
                fail('/api/rent/plan',{'datasets':[key],'parameters':{'purpose':'formal'}})
                print('REGISTER',k,n,flush=True)
            def run(plan):
                fail('/api/runs',{'plan_id':plan['plan_id'],'confirmed':False})
                rid=req('/api/runs',{'plan_id':plan['plan_id'],'confirmed':True})['run_id']
                deadline=time.monotonic()+180
                while time.monotonic()<deadline:
                    j=req('/api/runs/'+rid)
                    if j['state']=='success':return j
                    if j['state']=='error':raise AssertionError(j.get('message'))
                    time.sleep(.3)
                raise TimeoutError(rid)
            baseplan=req('/api/rent/plan',{'datasets':[ids[0]],'parameters':{'permutations':99}})
            j=run(baseplan)
            for i,n,median in [(0,779,156.2321),(1,3544,62.1),(2,3088,62.0)]:
                if i:
                    plan=req('/api/rent/migration-plan',{'source_run_id':j['run_id'],'kind':'dataset','target':ids[i]})
                    assert plan['parameters']==baseplan['parameters'];job=run(plan)
                else:job=j
                s=job['result']['datasets'][ids[i]]['summary'];assert s['statistics']['n']==n and abs(s['statistics']['median']-median)<1e-7
                assert all(s['checks'].values())
                print('RUN',i,job['run_id'],s['statistics']['n'],s['statistics']['median'],s['status_counts'],flush=True)
            print('PASS: import/register/confirmation/actual execution/two migrations',flush=True)
        finally:http.shutdown();http.server_close()

if __name__=='__main__':main(Path(sys.argv[1]).resolve())
