"""土地市场数据修订验收测试。运行：python tests/test_land_revision.py

覆盖任务验收表 14 项指标、24 年序列完整性、派生文件一致性、
疑点配置完整性（18 条）及数据保护基线（重心/矩阵不变）。
"""
from pathlib import Path
import json, math, sys
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine"))
import history_tools as ht
import advanced_research as ar

FAILS = []


def check(name, cond, detail=""):
    print(("PASS" if cond else "FAIL") + f"  {name}" + (f"  ({detail})" if detail and not cond else ""))
    if not cond:
        FAILS.append(name)


def isclose(a, b, tol=0.005):
    return a is not None and b is not None and math.isclose(float(a), float(b), abs_tol=tol)


def main():
    csv = pd.read_csv(ROOT / "data" / "economy" / "land_grant_annual.csv", encoding="utf-8-sig")
    row = lambda y: csv[csv.year == y].iloc[0]

    # —— 验收表 ——
    check("2012年金额=118.75", isclose(row(2012).land_grant_100m_cny, 118.75))
    check("2013年金额=486.82", isclose(row(2013).land_grant_100m_cny, 486.82))
    check("2013年同比=309.95%", isclose(row(2013).yoy_pct, 309.95))
    check("2014年金额=549.00", isclose(row(2014).land_grant_100m_cny, 549.00))
    check("2020年金额=1053.71", isclose(row(2020).land_grant_100m_cny, 1053.71))
    check("2020年同比=48.29%", isclose(row(2020).yoy_pct, 48.29))
    check("2021年同比=6.05%", isclose(row(2021).yoy_pct, 6.05))
    pre = csv[csv.year <= 2012].land_grant_100m_cny
    post = csv[csv.year >= 2013].land_grant_100m_cny
    check("1999—2012均值=91.66", isclose(pre.mean(), 91.66))
    check("1999—2012中位数=72.83", isclose(pre.median(), 72.83))
    check("2013—2022均值=739.50", isclose(post.mean(), 739.50))
    check("2013—2022中位数=735.99", isclose(post.median(), 735.99))
    check("全期最低=2002年", int(csv.loc[csv.land_grant_100m_cny.idxmin(), "year"]) == 2002)
    check("全期最高=2021年", int(csv.loc[csv.land_grant_100m_cny.idxmax(), "year"]) == 2021)
    check("最大同比候选=2013年", int(csv.loc[csv.yoy_pct.idxmax(), "year"]) == 2013)

    # —— 序列完整性 ——
    check("24年完整无缺年", list(csv.year) == list(range(1999, 2023)))
    check("无新增虚假年份(无2023)", 2023 not in set(csv.year))
    check("原值字段保留", {"original_value_100m_cny", "external_reference_100m_cny", "verification_status", "review_flag", "source_url", "review_note"}.issubset(csv.columns))
    check("2014原值保留678.70556", isclose(row(2014).original_value_100m_cny, 678.70556))
    check("2014疑点标注L06", "L06" in str(row(2014).review_flag))
    check("2020疑点标注L07", "L07" in str(row(2020).review_flag))

    # —— 后端引擎一致性 ——
    eng = ht.run_tool("analyze_land_revenue", {"start_year": 1999, "end_year": 2022})["data"]
    eng13 = next(r for r in eng["records"] if r["year"] == 2013)
    check("引擎2013同比=309.95%", isclose(eng13["land_grant_yoy_pct"], 309.95))
    check("引擎候选节点=2013", eng["summary"]["largest_yoy_candidate"]["year"] == 2013)
    check("引擎min_year=2002/max_year=2021", eng["summary"]["min_year"] == 2002 and eng["summary"]["max_year"] == 2021)
    stages = ar.land_market_stages()
    check("阶段pivot=2013/309.95%", stages["pivot_year"] == 2013 and isclose(stages["pivot_growth_pct"], 309.95))
    check("阶段均值91.66/739.50", isclose(stages["phases"][0]["mean"], 91.66) and isclose(stages["phases"][1]["mean"], 739.50))

    # —— 派生导出文件一致性 ——
    series = pd.read_csv(ROOT / "web" / "research" / "market_series.csv", encoding="utf-8-sig")
    merged = csv.merge(series, on="year", suffixes=("_csv", "_web"))
    check("CSV与web序列金额一致", all(isclose(a, b) for a, b in zip(merged.land_grant_100m_cny_csv, merged.land_grant_100m_cny_web)))
    stages_csv = pd.read_csv(ROOT / "web" / "research" / "market_stages.csv", encoding="utf-8-sig")
    check("阶段CSV均值一致", isclose(stages_csv.iloc[0]["mean"], 91.66) and isclose(stages_csv.iloc[1]["mean"], 739.50))
    summary = json.loads((ROOT / "web" / "research" / "historical_summary.json").read_text(encoding="utf-8"))
    check("summary pivot=2013/309.95%", summary["market"]["pivot_year"] == 2013 and isclose(summary["market"]["pivot_growth_pct"], 309.95))

    # —— 疑点配置 ——
    issues = json.loads((ROOT / "web" / "research" / "data_quality_issues.json").read_text(encoding="utf-8"))["issues"]
    check("疑点共18条", len(issues) == 18)
    check("疑点编号齐全", {i["id"] for i in issues} == {f"L{n:02d}" for n in range(1, 9)} | {f"E{n:02d}" for n in range(1, 4)} | {f"S{n:02d}" for n in range(1, 7)} | {"H01"})
    check("CSV疑点编号均在配置内", set(";".join(csv.review_flag.dropna().astype(str)).split(";")) <= {i["id"] for i in issues})

    # —— 数据保护基线：重心/矩阵/事件 ——
    old = json.loads((ROOT / "backup_land_revision_20261215" / "historical_summary.json").read_text(encoding="utf-8"))
    new = ar.centroid_trajectory()
    check("12期重心轨迹不变", [r["year"] for r in new["records"]] == [r["year"] for r in old["centroids"]["records"]]
          and isclose(new["net_km"], old["centroids"]["net_km"], 1e-6))
    m = ar.transition_matrix(1980, 2023)
    check("1980—2023默认矩阵不变", m["matrix"] == old["default_matrix"]["matrix"] and m["total_km2"] == 1941)
    events = pd.read_csv(ROOT / "data" / "history" / "events.csv", encoding="utf-8-sig")
    check("历史事件保持38条", len(events) == 38)
    check("bold字段保留", "bold" in events.columns)
    check("E031结论已同步309.95%", "309.95" in events[events.event_id == "E031"].iloc[0].research_relevance)

    print("\n" + ("全部通过 ✓" if not FAILS else f"失败 {len(FAILS)} 项：{FAILS}"))
    return 1 if FAILS else 0


if __name__ == "__main__":
    raise SystemExit(main())
