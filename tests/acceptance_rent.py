"""Run Workflow B acceptance against the local platform API."""
import argparse
import csv
import io
import json
import statistics
import time
from collections import defaultdict
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def acceptance(base):
    def request(path, body=None, status=200, raw=False):
        kwargs={} if body is None else {"data":json.dumps(body).encode(),"headers":{"Content-Type":"application/json"}}
        try:
            with urlopen(Request(base+path,**kwargs),timeout=20) as response:
                assert response.status==status
                data=response.read()
                return data if raw else json.loads(data)
        except HTTPError as exc:
            assert exc.code==status,(exc.code,exc.read())
            return json.loads(exc.read())

    def run(plan):
        request("/api/runs",{"plan_id":plan["plan_id"],"confirmed":False},400)
        rid=request("/api/runs",{"plan_id":plan["plan_id"],"confirmed":True})["run_id"]
        for _ in range(450):
            job=request("/api/runs/"+rid)
            if job["state"]!="running":
                assert job["state"]=="success",job.get("message")
                return job
            time.sleep(.2)
        raise AssertionError(f"Timed out: {rid}")

    request("/api/rent/plan",{"datasets":["office"],"parameters":{"purpose":"formal"}},400)
    request("/api/rent/plan",{"datasets":["commercial"],"parameters":{"scale_m":300}},400)
    assert request("/api/rent/inspect?dataset=office")["quality"]["valid_count"]==3544
    base_job=run(request("/api/rent/plan",{"datasets":["commercial"]}))
    results={}
    for dataset,count,median in (("commercial",779,156.2321),("office",3544,62.1),("residential",3088,62.0)):
        job=base_job if dataset=="commercial" else run(request("/api/rent/migration-plan",dict(
            source_run_id=base_job["run_id"],kind="dataset",target=dataset)))
        result=job["result"]
        assert result["parameters"]==base_job["result"]["parameters"] and result["engine_signature"]==base_job["result"]["engine_signature"]
        assert result["grid_reference"]==base_job["result"]["grid_reference"]
        if dataset!="commercial":
            assert job["transfer_from"]==base_job["run_id"]
            assert set(result["migration"]["differences"])=={"datasets"}
        item=result["datasets"][dataset]
        summary=item["summary"]
        assert summary["statistics"]["n"]==count and summary["statistics"]["median"]==median
        assert summary["metadata"]["points_path"].startswith("data/rent_results/member")
        assert all(summary["checks"].values())
        assert [entry["scale_m"] for entry in summary["coverage"]]==[500,1000]
        assert [(event["step"],event["state"]) for event in job["events"]]==[
            (step,state) for step in job["plan"]["steps"] for state in ("running","success")]
        prefix="/runs/"+job["run_id"]+"/"
        assert request(prefix+"summary.json")["run_id"]==job["run_id"]
        assert request(prefix+"trace.json")["events"]==job["events"]
        assert all(request(prefix+"validation.json")["checks"][dataset].values())
        assert request(prefix+"plan.json")["grid_reference"]==result["grid_reference"]
        for artifact in item["artifacts"]:
            assert request(prefix+artifact,raw=True)
        rows=list(csv.DictReader(io.StringIO(request(prefix+dataset+"/grid.csv",raw=True).decode("utf-8-sig"))))
        samples=list(csv.DictReader(io.StringIO(request(prefix+dataset+"/samples.csv",raw=True).decode("utf-8-sig"))))
        assert len(samples)==len({row["sample_id"] for row in samples})==count
        assert all(row["rent_type"]==dataset and row["observation_date"] for row in samples)
        by_cell=defaultdict(list)
        for sample in samples:
            by_cell[sample["grid_id"]].append(float(sample["rent_month_m2"]))
        for row in rows:
            values=by_cell.get(row["grid_id"])
            assert (float(row["median"])==statistics.median(values) if values else not row["median"])
        assert sum(int(row["n"]) for row in rows)==count
        assert len({row["grid_id"] for row in rows})==len(rows)
        assert all(row["grid_id"]==f"utm50_500_{row['i']}_{row['j']}" for row in rows)
        features=request(prefix+dataset+"/gi_star.geojson")["features"]
        assert sum(f["properties"]["n"] for f in features)==count
        assert all(-180<x<180 and -90<y<90 for f in features for x,y in f["geometry"]["coordinates"][0])
        results[dataset]={"run_id":job["run_id"],"samples":count,"median":median,
                          "coverage":summary["coverage"],"status_counts":summary["status_counts"],"fonts":summary["fonts"]}
    assert results["commercial"]["status_counts"].get("hot",0)==0
    print(json.dumps(results,ensure_ascii=False),flush=True)
    for kind,target,key in (("region","west","region"),("scale",1000,"scale_m"),("scale",250,"scale_m")):
        job=run(request("/api/rent/migration-plan",dict(source_run_id=base_job["run_id"],kind=kind,target=target)))
        diffs={k:v for k,v in job["plan"]["parameters"].items() if v!=base_job["plan"]["parameters"][k]}
        assert diffs=={key:target} and job["transfer_from"]==base_job["run_id"]
        print(kind,target,job["run_id"],job["result"]["datasets"]["commercial"]["summary"]["statistics"]["n"],flush=True)
    batch=run(request("/api/rent/plan",{"datasets":["all"]}))
    assert set(batch["result"]["datasets"])==set(results)
    for key in results:
        assert batch["result"]["datasets"][key]["summary"]["status_counts"]==results[key]["status_counts"]
    print("PASS batch",batch["run_id"],flush=True)

    historic=run(request("/api/plan",{"start_year":2000,"end_year":2023,"region_id":"west"}))
    rid=request("/api/transfer",{"source_run_id":historic["run_id"],"region_id":"east","confirmed":True})["run_id"]
    for _ in range(100):
        target=request("/api/runs/"+rid)
        if target["state"]!="running":
            break
        time.sleep(.2)
    assert target["state"]=="success" and [j["result"]["stats"]["net_km2"] for j in (historic,target)]==[283,116]
    assert all(item["state"]=="ready" for item in request("/api/group-results") if item["id"]!="composite")
    print("PASS historical run and transfer; three delivered rent modules ready",flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--base-url",default="http://127.0.0.1:8011")
    acceptance(parser.parse_args().base_url.rstrip("/"))
