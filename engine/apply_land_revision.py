"""按 materials/land_market_revision.csv 以 year 为唯一键合并修订 data/economy/land_grant_annual.csv。

- 采用值 land_grant_100m_cny 以修订 CSV 为准（亿元）；
- 同比、三年后向均值按修订后完整序列重算；
- 保留原值、外部参考值、数据来源、核查状态、疑点编号；
- 不触碰课程原始 Excel，不生成虚假年份。
运行：python engine/apply_land_revision.py <revision_csv> [--dry-run]
"""
from pathlib import Path
import sys
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "data" / "economy" / "land_grant_annual.csv"

COLUMNS = ["year", "city_code", "land_grant_10k_cny", "land_grant_100m_cny",
           "yoy_pct", "trailing_3yr_avg_100m_cny", "review_flag", "source",
           "original_value_100m_cny", "external_reference_100m_cny",
           "verification_status", "source_url", "review_note"]


def main(argv):
    args = [a for a in argv[1:] if a != "--dry-run"]
    rev_path = Path(args[0]) if args else ROOT.parent / "materials" / "land_market_revision.csv"
    dry = "--dry-run" in argv
    rev = pd.read_csv(rev_path, encoding="utf-8-sig")
    cur = pd.read_csv(TARGET, encoding="utf-8-sig")
    if set(rev.year) != set(cur.year):
        raise SystemExit("修订序列与现有CSV年份集合不一致，拒绝覆盖")
    rev = rev.sort_values("year").reset_index(drop=True)
    cur = cur.set_index("year")

    out = rev[["year"]].copy()
    out["city_code"] = cur.loc[rev.year, "city_code"].to_numpy()
    out["land_grant_10k_cny"] = (rev.land_grant_100m_cny * 1e4).round(2)
    out["land_grant_100m_cny"] = rev.land_grant_100m_cny
    out["yoy_pct"] = (rev.land_grant_100m_cny / rev.land_grant_100m_cny.shift(1) - 1) * 100
    out["trailing_3yr_avg_100m_cny"] = rev.land_grant_100m_cny.rolling(3, min_periods=3).mean()
    out["review_flag"] = rev.review_flag
    out["source"] = rev.source
    out["original_value_100m_cny"] = rev.original_value_100m_cny
    out["external_reference_100m_cny"] = rev.external_reference_100m_cny
    out["verification_status"] = rev.verification_status
    out["source_url"] = rev.source_url
    out["review_note"] = rev.review_note
    out = out[COLUMNS]

    if dry:
        print(out[["year", "land_grant_100m_cny", "yoy_pct", "trailing_3yr_avg_100m_cny"]].to_string(index=False))
        return
    out.to_csv(TARGET, index=False, encoding="utf-8-sig", float_format="%.10g")
    print(f"已写入 {TARGET}（{len(out)} 年，字段：{','.join(COLUMNS)}）")


if __name__ == "__main__":
    main(sys.argv)
