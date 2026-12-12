"""V0.4 tests. Run from project root: python tests/test_v04.py"""
from pathlib import Path
import sys, json, math, tempfile, shutil
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"engine"))
import advanced_research as a
import group_results as g
import research as r

def main():
    pairs=0
    t=a.centroid_trajectory()
    assert len(t["records"])==12 and len(t["geojson"]["features"])==13
    assert math.isclose(t["net_km"],4.201311818944679,abs_tol=1e-6)
    assert math.isclose(t["path_km"],8.195699868198874,abs_tol=1e-6)
    for i,y in enumerate(r.YEARS):
        for z in r.YEARS[i+1:]:
            m=a.transition_matrix(y,z)
            assert all(m["checks"].values())
            assert m["total_km2"]==1941
            pairs+=1
    assert pairs==66
    m=a.transition_matrix(1980,2023)
    assert (m["gain_km2"],m["loss_km2"],m["net_km2"])==(980,0,980)
    assert a.land_market_stages()["pivot_year"]==2013
    for x,y in [(2011,2023),(2023,1980),(2000,2000)]:
        try:a.transition_matrix(x,y)
        except ValueError:pass
        else:raise AssertionError("非法年份未拒绝")
    # Test actual renderer input structure in temporary directories only.
    # Use real historical points solely to exercise the contract. Never ship this as rental research.
    old=g.ROOT
    with tempfile.TemporaryDirectory() as td:
        g.ROOT=Path(td)
        try:
            assert all(x["state"]=="pending" for x in g.catalog())
            d=g.ROOT/"composite";d.mkdir()
            (d/"test.geojson").write_text(json.dumps(t["geojson"],ensure_ascii=False))
            manifest={"schema_version":1,"module":"composite","metadata":{"title":"TEST ONLY — actual historical coordinates","period":"1980—2023","source":"历史研究测试数据，不是租金成果","method":"仅测试展示协议","region":"共同有效格网","unit":"km","limitations":"测试用，非综合研究成果","crs":"EPSG:4326"},"metrics":[{"label":"真实历史净位移","value":t["net_km"],"unit":"km"}],"findings":["测试用真实历史数据"],"artifacts":[{"type":"geojson","label":"轨迹","path":"test.geojson","legend":[{"label":"轨迹","color":"#f0d4a0"}]}]}
            (d/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False))
            assert g.load("composite")["state"]=="ready"
            assert g.artifact("composite","test.geojson").is_file()
            manifest["artifacts"][0]["path"]="../secret.geojson"
            (d/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False))
            assert g.load("composite")["state"]=="invalid"
        finally:g.ROOT=old
    print("PASS: 12 centroids, 66 matrix pairs, area identities, 2013 candidate, invalid years, empty/valid/invalid result manifests.")
if __name__=="__main__":main()
