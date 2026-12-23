"""Platform analysis report: data-driven Q&A report for the composite module.

This is NOT the team's submitted report.  Every number below is read from the
current platform data files on each request; the wording is assembled from the
computed values.  No preset hypotheses / verdicts / "findings" are replayed.

Read-only: this module never edits data, never calls an LLM, and never touches
the AI assistant modules.
"""
from __future__ import annotations

import hashlib
import json
import math
from datetime import datetime
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
COMP = ROOT / "data" / "group_results" / "composite"
IMPORTED = ROOT / "data" / "imported_rent"
WEB = ROOT / "web"

RENT_CN = {"commercial": "商铺", "office": "办公", "residential": "住宅"}
DISTRICTS = ["福田区", "罗湖区", "南山区", "宝安区", "龙岗区", "龙华区", "坪山区", "光明区", "盐田区", "大鹏新区"]
DISTRICT_ALIASES = {"福田": "福田区", "罗湖": "罗湖区", "南山": "南山区", "宝安": "宝安区", "龙岗": "龙岗区",
                    "龙华": "龙华区", "坪山": "坪山区", "光明": "光明区", "盐田": "盐田区", "大鹏": "大鹏新区"}
TOPIC_LABELS = {
    "overview": "数据概览", "pattern": "空间格局", "hotspots": "热点与重叠", "centers": "重心与范围",
    "signal": "手机信令", "land": "活动 × 土地", "built": "建成环境", "quality": "数据质量",
    "data": "数据清单", "imports": "新增数据",
}
# Keywords only select which evidence tables to read. They are not conclusions.
TOPIC_KEYWORDS = {
    "hotspots": ["热点", "重叠", "jaccard", "商办", "办住", "商住", "冷点", "热点格"],
    "pattern": ["moran", "莫兰", "集聚", "空间自相关", "格局", "分布", "租金", "价格", "高值", "高低"],
    "centers": ["重心", "中心", "椭圆", "迁移", "偏移"],
    "signal": ["信令", "手机", "活动", "人流", "时", "小时", "节律", "周末", "工作日", "峰值", "活跃"],
    "land": ["土地", "建设", "新增", "开发", "出让", "背景", "非建设"],
    "built": ["建成", "地铁", "路网", "poi", "配套", "交通", "环境", "设施", "绿地"],
    "quality": ["质量", "局限", "样本", "缺失", "覆盖", "边界", "可信", "缺口", "稀疏"],
    "data": ["数据", "资料", "来源", "更新", "清单", "指标", "有哪些"],
    "imports": ["导入", "新增数据", "新数据", "新加", "上传", "我的数据", "自定义数据"],
}
SUGGESTED = [
    "先给我一个平台数据概览",
    "三类租金在空间上如何集聚？热点主要在哪里？",
    "办公与住宅的热点重叠有多高？",
    "手机信令在一天中哪个时段最活跃？",
    "活动—租金关系是否受土地建设状态影响？",
    "建成环境里，哪些因素与办公租金关系最强？",
    "平台有哪些数据，最新更新到什么时候？",
]
TOPIC_SECTIONS = {
    "overview": ["pattern", "hotspots", "signal", "land", "built"],
    "pattern": ["pattern", "centers"],
    "hotspots": ["hotspots"],
    "centers": ["centers"],
    "signal": ["signal"],
    "land": ["land"],
    "built": ["built"],
    "quality": ["quality"],
    "data": ["data"],
    "imports": ["imports"],
}


def _now():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _csv(name, **kw):
    return pd.read_csv(COMP / name, encoding="utf-8-sig", **kw)


def _json(name):
    p = COMP / name
    return json.loads(p.read_text(encoding="utf-8")) if p.is_file() else {}


def _num(x, nd=3):
    try:
        v = float(x)
    except Exception:
        return "—"
    if not math.isfinite(v):
        return "—"
    if abs(v - round(v)) < 1e-9:
        return f"{int(round(v)):,}"
    return f"{v:.{nd}f}".rstrip("0").rstrip(".")


def _signed(x, nd=3):
    try:
        v = float(x)
    except Exception:
        return "—"
    return f"{v:+.{nd}f}".rstrip("0").rstrip(".")


def _pct(x, nd=1):
    try:
        return f"{float(x) * 100:.{nd}f}%"
    except Exception:
        return "—"


def _haversine(a, b):
    lon1, lat1 = a
    lon2, lat2 = b
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def _file_info(p, label, note=""):
    try:
        st = p.stat()
        return {"label": label, "path": str(p.relative_to(ROOT)).replace("\\", "/"), "bytes": st.st_size,
                "modified": datetime.fromtimestamp(st.st_mtime).astimezone().isoformat(timespec="seconds"),
                "note": note}
    except Exception:
        return {"label": label, "path": str(p), "bytes": 0, "modified": None, "note": note}


def _imports():
    out = []
    if IMPORTED.is_dir():
        for d in sorted(IMPORTED.glob("user_*")):
            mp = d / "metadata.json"
            if not mp.is_file():
                continue
            try:
                m = json.loads(mp.read_text(encoding="utf-8"))
                rows = json.loads((d / "rows.json").read_text(encoding="utf-8"))
                vals = [float(r[4]) for r in rows if len(r) > 4 and r[4] not in (None, "")]
                vals = sorted(v for v in vals if math.isfinite(v))
                out.append({
                    "id": d.name, "label": m.get("label") or m.get("dataset") or "导入数据",
                    "period": m.get("period") or "—", "rent_type": RENT_CN.get(m.get("rent_type"), m.get("rent_type") or "—"),
                    "source": m.get("source") or "—", "valid_count": len(rows),
                    "median": round(vals[len(vals) // 2], 2) if vals else None,
                    "quality": m.get("quality", {}).get("analysis_ready", None),
                    "modified": datetime.fromtimestamp(mp.stat().st_mtime).astimezone().isoformat(timespec="seconds"),
                    "note": "用户导入；仅作探索性分析，未并入统一 500 m 综合口径。",
                })
            except Exception:
                continue
    return out


def data_signature():
    """Hash the current analysis inputs (mtimes + sizes) to detect new/updated data."""
    files = []
    if COMP.is_dir():
        for pat in ("*.json", "tables/*.csv", "tables/*.json", "layers/*.geojson", "config/*.json"):
            files.extend(COMP.glob(pat))
    for sub in ("commercial", "office", "residential"):
        p = ROOT / "data" / "group_results" / sub / "metadata.json"
        if p.is_file():
            files.append(p)
    if IMPORTED.is_dir():
        files.extend(IMPORTED.glob("user_*/metadata.json"))
        files.extend(IMPORTED.glob("user_*/rows.json"))
    hourly_asset = WEB / "composite-assets" / "signal_hourly_1km.json"
    if hourly_asset.is_file():
        files.append(hourly_asset)
    hsig = hashlib.sha1()
    for p in sorted(set(files), key=lambda x: str(x)):
        try:
            st = p.stat()
            hsig.update(str(p.relative_to(ROOT)).encode("utf-8"))
            hsig.update(str(st.st_mtime_ns).encode())
            hsig.update(str(st.st_size).encode())
        except Exception:
            pass
    return hsig.hexdigest()[:16]


def sources():
    names = [
        ("tables/unified_points.csv", "统一同址位置点（4,539）", "三类租金同址归并位置"),
        ("tables/grid500_gi_k15.csv", "500 m 格级 Gi* 主口径", "格级热点/冷点结果"),
        ("tables/moran_global.csv", "多尺度全局 Moran", "空间自相关"),
        ("tables/hotspot_overlap.csv", "格级热点重叠", "Jaccard 与置换检验"),
        ("tables/centers_sde.csv", "重心与标准差椭圆", "三类租金中心"),
        ("tables/signal_7day_city_daily.csv", "手机信令 7 天逐日", "2024-06-14—20"),
        ("tables/signal_7day_city_hourly.csv", "手机信令 24 小时节律", "工作日 / 周末"),
        ("tables/signal_7day_hourly_rent_rho.csv", "逐小时活动—租金相关", "Spearman"),
        ("tables/signal_7day_landuse_activity_rent.csv", "1 km 活动—租金 × 建设状态", "分地类"),
        ("tables/built_env_spearman.csv", "建成环境—租金相关", "POI / 地铁 / 路网等"),
        ("summary.json", "综合摘要", "指标与口径索引"),
        ("metadata.json", "综合元数据", "口径与局限"),
    ]
    out = []
    for rel, label, note in names:
        p = COMP / rel
        if p.is_file():
            try:
                n = None
                if p.suffix == ".csv":
                    n = sum(1 for _ in p.open("r", encoding="utf-8-sig")) - 1
                out.append({**_file_info(p, label, note), "rows": n})
            except Exception:
                out.append(_file_info(p, label, note))
    return out


def meta():
    imps = _imports()
    return {
        "ok": True, "generated_at": _now(), "data_signature": data_signature(),
        "sources": sources(), "imports": imps,
        "available_topics": [{"id": k, "label": v} for k, v in TOPIC_LABELS.items()],
        "suggested_questions": SUGGESTED,
        "districts": DISTRICTS, "rent_types": [{"id": k, "label": v} for k, v in RENT_CN.items()],
        "n_options": [1, 2, 3, 4, 5],
        "note": "报告由平台当前数据即时生成；数据文件变化后会自动提示并重新分析。",
    }


def detect_area(question, area=None):
    if area:
        for k, v in DISTRICT_ALIASES.items():
            if k in area or v == area:
                return v
    for k, v in DISTRICT_ALIASES.items():
        if k in (question or ""):
            return v
    return None


def detect_topics(question, topic=None):
    q = (question or "").lower()
    if topic and topic != "auto":
        return TOPIC_SECTIONS.get(topic, ["data"])
    if any(k in q for k in ("概览", "总览", "全面分析", "整体情况")):
        return TOPIC_SECTIONS["overview"]
    hits = [t for t, kws in TOPIC_KEYWORDS.items() if any(k.lower() in q for k in kws)]
    # "时" is a common character; only treat it as a signal word together with activity words.
    if "signal" in hits and not any(k in q for k in ("信令", "手机", "24", "小时", "时段", "节律", "一天")):
        hits.remove("signal")
    order = ["hotspots", "pattern", "centers", "signal", "land", "built", "quality", "data", "imports"]
    hits = sorted(set(hits), key=lambda x: order.index(x) if x in order else 99)
    if not hits:
        return TOPIC_SECTIONS["overview"]
    if "data" in hits and len(hits) == 1:
        return ["data"]
    if "imports" in hits:
        return ["imports", "data"] + ([x for x in hits if x not in ("imports", "data")][:1])
    # Keep the answer focused but allow multi-topic questions.
    return hits[:4]


def _base_ctx(question, topic, area, n, rent_type):
    n = max(1, min(5, int(n or 1)))
    area = detect_area(question, area)
    topics = detect_topics(question, topic)
    ctx = {"question": question or "", "topic": topic or "auto", "area": area, "n": n,
           "rent_type": rent_type if rent_type in RENT_CN else None, "topics": topics}
    ctx["gi"] = _csv("tables/grid500_gi_k15.csv")
    ctx["unified"] = _csv("tables/unified_points.csv")
    ctx["nsweep"] = _json("tables/n_sweep.json")
    ctx["sw"] = next((x for x in ctx["nsweep"].get("sweep", []) if int(x["n"]) == n), None)
    if ctx["area"]:
        ctx["gi_a"] = ctx["gi"][ctx["gi"]["district"] == ctx["area"]]
        ctx["uni_a"] = ctx["unified"][ctx["unified"]["district"] == ctx["area"]]
    else:
        ctx["gi_a"] = ctx["gi"]
        ctx["uni_a"] = ctx["unified"]
    ctx["gi_n"] = ctx["gi_a"][ctx["gi_a"]["n"] >= n]
    return ctx


def _scope_line(ctx, citywide=False):
    bits = []
    if ctx["area"]:
        bits.append(f"区域：{ctx['area']}")
    else:
        bits.append("区域：深圳全市（平台共同分析域）")
    bits.append(f"样本门槛：n≥{ctx['n']}")
    if citywide and ctx["area"]:
        bits.append("该表为全市口径，不能按区过滤")
    return "；".join(bits)


def _hot_counts(ctx):
    g = ctx["gi_n"]
    out = {}
    for k in RENT_CN:
        x = g[g["rent_type"] == k]
        out[k] = {"hot": int((x["gi_class"] == "hot").sum()), "cold": int((x["gi_class"] == "cold").sum()),
                  "cells": int(len(x))}
    return out


def _jaccard(ctx):
    sets = {}
    for k in RENT_CN:
        sets[k] = set(ctx["gi_n"][(ctx["gi_n"]["rent_type"] == k) & (ctx["gi_n"]["gi_class"] == "hot")]["gid"])
    pairs = [("office", "residential", "办住"), ("commercial", "office", "商办"), ("commercial", "residential", "商住")]
    out = []
    for a, b, label in pairs:
        inter = len(sets[a] & sets[b])
        union = len(sets[a] | sets[b])
        out.append({"pair": label, "a": a, "b": b, "intersection": inter, "union": union,
                    "jaccard": (inter / union) if union else 0.0})
    out.sort(key=lambda x: -x["jaccard"])
    return out


# ----------------------------- section builders -----------------------------

def _sec_pattern(ctx):
    sw = ctx["sw"] or {}
    m = sw.get("moran", {})
    cells = sw.get("cells", {})
    p = [f"在 500 m 格网、n≥{ctx['n']} 的样本门槛下，进入 Moran 计算的格数为商铺 {cells.get('commercial', '—')}、"
         f"办公 {cells.get('office', '—')}、住宅 {cells.get('residential', '—')}。"]
    if m:
        vals = {k: float(m[k]["I"]) for k in RENT_CN if k in m}
        order = sorted(vals, key=lambda k: -vals[k])
        parts = "、".join(f"{RENT_CN[k]} {vals[k]:.3f}" for k in order)
        p.append(f"全局 Moran's I（KNN k=15，9,999 次置换）由高到低为：{parts}；最高与最低相差 {vals[order[0]] - vals[order[-1]]:.3f}。")
        ps = [float(m[k]["p"]) for k in RENT_CN if k in m]
        if ps:
            p.append("置换显著性 p 值范围 " + f"{min(ps):.4f}–{max(ps):.4f}。" if max(ps) - min(ps) > 1e-9 else f"置换显著性 p 值均为 {min(ps):.4f}。")
    if ctx["area"]:
        ua = ctx["uni_a"]
        med = ua.groupby("kind")["value"].median()
        p.append(f"在 {ctx['area']}，统一同址位置共 {len(ua):,} 个（" +
                 "、".join(f"{RENT_CN[k]} {int((ua['kind'] == k).sum()):,}" for k in RENT_CN) +
                 "）；位置租金中位数为 " + "、".join(f"{RENT_CN[k]} {med.get(k, float('nan')):.2f}" for k in RENT_CN) + " 元/㎡·月。")
        p.append("注：全局 Moran 为全市口径；区县内 Moran 未单独重算。")
    if ctx["rent_type"]:
        p.append(f"当前提问限定的租金类型为：{RENT_CN[ctx['rent_type']]}。")
    rows = []
    for k in RENT_CN:
        if k in m:
            rows.append([RENT_CN[k], str(cells.get(k, "—")), f"{float(m[k]['I']):.3f}", f"{float(m[k]['p']):.4f}"])
    sec = {"id": "pattern", "kicker": "SPATIAL STRUCTURE", "title": "空间格局：全局空间自相关",
           "lead": "从多尺度 Moran's I 读取三类租金的整体集聚强度；下方同时列出重心位置用于空间定位。",
           "answer": p[1] if len(p) > 1 else p[0], "paragraphs": p,
           "metrics": [{"label": f"{RENT_CN[k]} Moran's I", "value": f"{float(m[k]['I']):.3f}"} for k in RENT_CN if k in m],
           "tables": [{"caption": "500 m 全局 Moran's I（KNN k=15）", "columns": ["租金类型", "样本格", "Moran I", "置换 p"],
                       "rows": rows, "note": "数据：tables/n_sweep.json / moran_global.csv；由平台当前数据实时读取。"}] if rows else [],
           "figures": [{"url": "/group-results/composite/figs/moran_scale.png", "caption": "多尺度全局 Moran's I（平台图件）"}]}
    return sec


def _sec_centers(ctx):
    p = COMP / "tables" / "centers_sde.csv"
    if not p.is_file():
        return None
    c = pd.read_csv(p, encoding="utf-8-sig")
    c = c[c["variant"] == "primary_rentweighted"]
    rec = {r["rent_type"]: r for _, r in c.iterrows()}
    parts = []
    for k in RENT_CN:
        if k in rec:
            r = rec[k]
            parts.append(f"{RENT_CN[k]}重心 {float(r['center_lng']):.4f}°E, {float(r['center_lat']):.4f}°N（1σ 面积 {float(r['area_1sd_km2']):.1f} km²）")
    paras = ["三类租金加权重心与 1σ 标准差椭圆（500 m 格中位租金加权）：" + "；".join(parts) + "。"]
    ds = []
    keys = [k for k in RENT_CN if k in rec]
    for i in range(len(keys)):
        for j in range(i + 1, len(keys)):
            a, b = keys[i], keys[j]
            d = _haversine((float(rec[a]["center_lng"]), float(rec[a]["center_lat"])),
                           (float(rec[b]["center_lng"]), float(rec[b]["center_lat"])))
            ds.append((f"{RENT_CN[a]}—{RENT_CN[b]}", d))
    if ds:
        ds.sort(key=lambda x: -x[1])
        paras.append("重心两两距离：" + "、".join(f"{a} {d:.2f} km" for a, d in ds) + "。")
        widest = max(keys, key=lambda k: float(rec[k]["area_1sd_km2"]))
        tight = min(keys, key=lambda k: float(rec[k]["area_1sd_km2"]))
        paras.append(f"1σ 椭圆面积最大的是{RENT_CN[widest]}（{float(rec[widest]['area_1sd_km2']):.1f} km²），最小的是{RENT_CN[tight]}（{float(rec[tight]['area_1sd_km2']):.1f} km²）。")
    rows = [[RENT_CN[k], f"{float(rec[k]['center_lng']):.4f}", f"{float(rec[k]['center_lat']):.4f}",
             f"{float(rec[k]['area_1sd_km2']):.1f}"] for k in keys]
    return {"id": "centers", "kicker": "CENTERS & SDE", "title": "中心位置与分散范围",
            "lead": "用 500 m 格中位租金加权的重心和 1σ 标准差椭圆定位三类租金的价值中心。",
            "answer": paras[0], "paragraphs": paras,
            "metrics": [{"label": "重心最远间距", "value": f"{ds[0][1]:.2f} km"} if ds else None],
            "tables": [{"caption": "500 m 租金加权重心与 1σ 椭圆", "columns": ["类型", "经度", "纬度", "1σ 面积 km²"], "rows": rows,
                        "note": "来源：tables/centers_sde.csv（primary_rentweighted）。"}],
            "figures": [{"url": "/group-results/composite/figs/centers_sde.png", "caption": "三类租金重心与标准差椭圆（平台图件）"}]}


def _sec_hotspots(ctx):
    hc = _hot_counts(ctx)
    jac = _jaccard(ctx)
    g = ctx["gi_n"]
    parts = [f"在 500 m 格网、n≥{ctx['n']} 下，格级 Gi*（KNN k=15，BH q<0.05）识别出热点格 " +
             "、".join(f"{RENT_CN[k]} {hc[k]['hot']}" for k in RENT_CN) +
             "，冷点格 " + "、".join(f"{RENT_CN[k]} {hc[k]['cold']}" for k in RENT_CN) + "。"]
    if jac:
        top = jac[0]
        parts.append("三类热点格两两重叠（Jaccard）为 " + "、".join(f"{x['pair']} {x['jaccard']:.3f}" for x in jac) +
                     f"；最高为{top['pair']}（{top['jaccard']:.3f}），对应交集 {top['intersection']} 格。")
        parts.append("重叠数来自同一批格级热点集合的交集 / 并集；不是相关系数，也不表示因果。")
    if ctx["area"] or ctx["n"] > 1:
        if ctx["area"]:
            parts.append(f"以上为{ctx['area']}范围内的格级结果（当前 n≥{ctx['n']}）。")
        else:
            parts.append("按 n 阈值过滤后仅对 n_points 不足的格做显示过滤，未重算 Gi*；因此热点数量随 n 变化是样本门槛敏感性，不是新的 Gi* 结果。")
    # district ranking (for the selected area scope)
    gd = g[g["gi_class"] == "hot"].groupby(["district", "rent_type"]).size().unstack(fill_value=0)
    dist_rows = []
    for d, row in gd.iterrows():
        dist_rows.append([d] + [str(int(row.get(k, 0))) for k in RENT_CN])
    dist_rows.sort(key=lambda r: -(sum(int(x) for x in r[1:])))
    paras = parts
    if dist_rows:
        # compute the top district per rent type & overall, no preselected conclusion
        tops = {k: gd[k].idxmax() if k in gd and gd[k].max() > 0 else "—" for k in RENT_CN}
        parts.append("按行政区汇总的热点格数（当前范围）：" +
                     "、".join(f"{RENT_CN[k]}最多为{tops[k]} {int(gd[k].max()) if k in gd else 0} 格" for k in RENT_CN) + "。")
    rows = [[RENT_CN[k], str(hc[k]["hot"]), str(hc[k]["cold"]), str(hc[k]["cells"])] for k in RENT_CN]
    jrows = [[x["pair"], str(x["intersection"]), str(x["union"]), f"{x['jaccard']:.3f}"] for x in jac]
    return {"id": "hotspots", "kicker": "HOTSPOTS & OVERLAP", "title": "格级热点与热点重叠",
            "lead": "先 500 m 格网、后格级 Gi*；点级 Gi* 只作位置层敏感性，不与格级热点相加。",
            "answer": parts[1] if len(parts) > 1 else parts[0], "paragraphs": paras,
            "metrics": [{"label": "格级热点格", "value": " / ".join(str(hc[k]["hot"]) for k in RENT_CN)},
                        {"label": "最高 Jaccard", "value": f"{jac[0]['pair']} {jac[0]['jaccard']:.3f}"} if jac else None],
            "tables": [{"caption": "格级 Gi* 热点 / 冷点格数", "columns": ["类型", "热点格", "冷点格", "参与格"], "rows": rows,
                        "note": "来源：tables/grid500_gi_k15.csv；当前按 n 阈值过滤。"},
                       {"caption": "格级热点格两两重叠", "columns": ["热点对", "交集格", "并集格", "Jaccard"], "rows": jrows,
                        "note": "交集 / 并集基于当前 n 阈值下的三类 hot 格集合。"},
                       {"caption": "分区热点格数", "columns": ["行政区"] + [RENT_CN[k] for k in RENT_CN], "rows": dist_rows,
                        "note": "按当前 n 阈值由格级结果直接汇总。"}],
            "figures": [{"url": "/group-results/composite/figs/hotspot_overlap.png", "caption": "三类格级热点叠合（平台图件）"},
                        {"url": "/group-results/composite/figs/activity_hotspot.png", "caption": "高活动格与三类热点（平台图件）"}]}


def _sec_signal(ctx):
    daily = _csv("tables/signal_7day_city_daily.csv")
    hourly = _csv("tables/signal_7day_city_hourly.csv")
    hrho = _csv("tables/signal_7day_hourly_rent_rho.csv")
    summ = _json("tables/signal_7day_summary.json")
    pts = daily["points"].astype(float)
    lo, hi = daily.loc[pts.idxmin()], daily.loc[pts.idxmax()]
    n_wd = int(daily["is_weekday"].astype(bool).sum()); n_we = int(len(daily) - n_wd)
    wd_s = hourly[hourly["is_weekday"] == True].set_index("hour")["points_per_day"]
    we_s = hourly[hourly["is_weekday"] == False].set_index("hour")["points_per_day"]
    allh = ((n_wd * wd_s.reindex(range(24), fill_value=0) + n_we * we_s.reindex(range(24), fill_value=0)) / max(1, len(daily))).sort_index()
    peak_h = int(allh.idxmax()); low_h = int(allh.idxmin())
    paras = [f"2024-06-14—20 共 {len(daily)} 天（{n_wd} 个工作日、{n_we} 个周末）、1/512 抽样、去重后 {int(pts.sum()):,} 个活动点。"
             f"逐日去重活动点最少为 {lo['date']}（{lo['weekday']}，{float(lo['points'])/1e4:.1f} 万），最多为 {hi['date']}（{hi['weekday']}，{float(hi['points'])/1e4:.1f} 万）。"]
    paras.append(f"把 7 天按小时加权汇总，全市活动量在 {peak_h:02d} 时达到一天中的峰值（该小时日均 {float(allh.max())/1e4:.2f} 万点），"
                 f"谷值在 {low_h:02d} 时（日均 {float(allh.min())/1e4:.2f} 万点）；峰值是谷值的 {float(allh.max())/max(1, float(allh.min())):.1f} 倍。")
    wh = hourly[hourly["is_weekday"] == True].sort_values("hour")
    we = hourly[hourly["is_weekday"] == False].sort_values("hour")
    if len(wh) and len(we):
        paras.append(f"工作日与周末的峰值时段分别为 {int(wh.loc[wh['points_per_day'].idxmax(),'hour']):02d} 时、"
                     f"{int(we.loc[we['points_per_day'].idxmax(),'hour']):02d} 时；"
                     f"峰值小时活动为 {float(wh['points_per_day'].max())/1e4:.2f} 万 / {float(we['points_per_day'].max())/1e4:.2f} 万点。")
    hr_parts = []
    for k in RENT_CN:
        x = hrho[hrho["rent_type"] == k]
        if len(x):
            mx = x.loc[x["rho_points"].idxmax()]; mn = x.loc[x["rho_points"].idxmin()]
            hr_parts.append(f"{RENT_CN[k]} {int(mx['hour']):02d} 时 {float(mx['rho_points']):+.3f}（最小 {int(mn['hour']):02d} 时 {float(mn['rho_points']):+.3f}）")
    if hr_parts:
        paras.append("逐小时活动—租金 Spearman ρ（去重活动点）：" + "；".join(hr_parts) + "。")
    if ctx["area"]:
        paras.append("手机信令为全市口径，未按行政区单独重算；区县只影响租金/热点相关表。")
    rows = [[r["date"], r["weekday"], f"{float(r['points'])/1e4:.1f}", f"{float(r['points_raw'])/1e4:.1f}", f"{float(r['peak_hour']):.0f}"] for _, r in daily.iterrows()]
    hrows = [[f"{int(h):02d}", f"{float(v)/1e4:.2f}"] for h, v in allh.items()]
    rrows = []
    for k in RENT_CN:
        x = hrho[hrho["rent_type"] == k].sort_values("hour")
        if len(x):
            mx = x.loc[x["rho_points"].idxmax()]
            rrows.append([RENT_CN[k], f"{int(mx['hour']):02d} 时", f"{float(mx['rho_points']):+.3f}", f"{float(mx['p_points']):.4f}"])
    return {"id": "signal", "kicker": "MOBILE SIGNAL · 7 DAYS × 24 HOURS", "title": "手机信令：逐日与一天中的时段变化",
            "lead": "逐日看规模与周末回落，逐小时看一天中的起落；小时层按 7 天同时段汇总。",
            "answer": paras[1], "paragraphs": paras,
            "metrics": [{"label": "7 天日均活动点", "value": f"{float(pts.mean())/1e4:.1f} 万"},
                        {"label": "日内峰值时段", "value": f"{peak_h:02d} 时"},
                        {"label": "逐时活动—租金峰值", "value": "；".join(f"{RENT_CN[k]} {int(hrho[hrho['rent_type']==k].loc[hrho[hrho['rent_type']==k]['rho_points'].idxmax(),'hour']):02d} 时" for k in RENT_CN if len(hrho[hrho['rent_type']==k]))}],
            "tables": [{"caption": "7 天逐日去重活动点", "columns": ["日期", "星期", "去重活动点（万）", "原始活动点（万）", "峰值时"], "rows": rows,
                        "note": "来源：tables/signal_7day_city_daily.csv。"},
                       {"caption": "24 小时活动节律（7 天同时段合计）", "columns": ["小时", "日均活动点（万）"], "rows": hrows,
                        "note": "来源：tables/signal_7day_city_hourly.csv。"},
                       {"caption": "逐小时活动—租金相关峰值", "columns": ["租金类型", "峰值时", "Spearman ρ", "p"], "rows": rrows,
                        "note": "来源：tables/signal_7day_hourly_rent_rho.csv；ρ 为 7 天逐时去重活动点与格中位租金的相关。"}],
            "figures": [{"url": "/group-results/composite/figs/signal_hourly.png", "caption": "24 小时活动节律：工作日 vs 周末（平台图件）"},
                        {"url": "/group-results/composite/figs/signal_hour_rho.png", "caption": "逐小时活动—三类租金 Spearman（平台图件）"},
                        {"url": "/group-results/composite/figs/signal_daily.png", "caption": "7 天逐日活动规模（平台图件）"}]}


def _sec_land(ctx):
    p = COMP / "tables" / "signal_7day_landuse_activity_rent.csv"
    if not p.is_file():
        return None
    d = pd.read_csv(p, encoding="utf-8-sig")
    allr = d[d["scope"] == "全部 1km 单元"]
    paras = ["1 km 单元上活动—租金 Spearman ρ（全部单元）：" +
             "、".join(f"{RENT_CN[r['rent_type']]} {float(r['rho_total']):.3f}（n={int(r['n'])}）" for _, r in allr.iterrows()) + "。"]
    # only describe scope-level differences that are computable and significant; no verdict.
    for k in RENT_CN:
        x = d[d["rent_type"] == k]
        if not len(x):
            continue
        top = x.loc[x["rho_total"].idxmax()]; low = x.loc[x["rho_total"].idxmin()]
        paras.append(f"{RENT_CN[k]}：分建设状态中 ρ 最高为{top['scope']}（{float(top['rho_total']):+.3f}，n={int(top['n'])}），"
                     f"最低为{low['scope']}（{float(low['rho_total']):+.3f}，n={int(low['n'])}）。")
    rows = [[r["scope"], RENT_CN[r["rent_type"]], int(r["n"]), f"{float(r['rho_total']):+.3f}", f"{float(r['p_total']):.4f}"] for _, r in d.iterrows()]
    return {"id": "land", "kicker": "ACTIVITY × LAND", "title": "1 km 活动—租金关系与建设状态",
            "lead": "用 1 km 建设变化类型分层，比较活动强度与三类租金的相关；分层结果只作探索性关联。",
            "answer": paras[0], "paragraphs": paras,
            "metrics": [{"label": "全部 1 km 单元 ρ", "value": " / ".join(f"{float(r['rho_total']):.3f}" for _, r in allr.iterrows())}],
            "tables": [{"caption": "1 km 活动—租金相关：总体与分建设类型", "columns": ["建设状态", "租金类型", "n", "Spearman ρ", "p"], "rows": rows,
                        "note": "来源：tables/signal_7day_landuse_activity_rent.csv；ρ 为活动强度与 1 km 租金。"}],
            "figures": [{"url": "/group-results/composite/figs/signal_land_rho.png", "caption": "1 km 活动—租金相关：总体与分建设类型（平台图件）"},
                        {"url": "/group-results/composite/figs/signal_land_activity.png", "caption": "分建设类型 1 km 活动强度（平台图件）"}]}


def _sec_built(ctx):
    p = COMP / "tables" / "built_env_spearman.csv"
    if not p.is_file():
        return None
    b = pd.read_csv(p, encoding="utf-8-sig")
    b = b[b["scope"] == "all_n1"]
    paras = []
    rows = []
    for k in RENT_CN:
        x = b[b["rent_type"] == k].copy()
        if not len(x):
            continue
        x = x[x["q_bh"] < 0.05].sort_values("rho", ascending=False)
        top = x.head(5)
        if len(top):
            paras.append(f"{RENT_CN[k]}与建成环境显著相关（BH q<0.05、全部有样本格）最强的前五项：" +
                         "、".join(f"{r['feature_cn']}（ρ={float(r['rho']):+.2f}，n={int(r['n'])}）" for _, r in top.iterrows()) + "。")
            rows.extend([[RENT_CN[k], r["feature_cn"], int(r["n"]), f"{float(r['rho']):+.3f}", f"{float(r['q_bh']):.4f}"] for _, r in top.iterrows()])
    if ctx["area"]:
        paras.append("建成环境相关表为全市 500 m 格口径，未按行政区重算。")
    if not paras:
        paras.append("当前数据中没有通过 BH 校正的显著建成环境相关项。")
    return {"id": "built", "kicker": "BUILT ENVIRONMENT", "title": "建成环境与租金的相关",
            "lead": "在全部有样本格（n≥1）上读取建成环境变量与租金的相关，只列 BH q<0.05 的显著项；相关不等于因果。",
            "answer": paras[0], "paragraphs": paras,
            "metrics": [{"label": "显著相关变量组", "value": str(sum(1 for r in rows))}],
            "tables": [{"caption": "建成环境—租金显著相关前五项（按类型）", "columns": ["类型", "变量", "n", "ρ", "q_BH"], "rows": rows[:15],
                        "note": "来源：tables/built_env_spearman.csv（scope=all_n1）；q<0.05。"}],
            "figures": [{"url": "/group-results/composite/figs/built_metro_gradient.png", "caption": "地铁距离—租金梯度（平台图件）"}]}


def _sec_quality(ctx):
    u = ctx["uni_a"]
    g = ctx["gi_a"]
    rows = []
    paras = []
    for k in RENT_CN:
        uk = u[u["kind"] == k]
        gk = g[g["rent_type"] == k]
        n1 = int((gk["n"] == 1).sum())
        rows.append([RENT_CN[k], f"{len(uk):,}", f"{float(uk['value'].median()):.2f}" if len(uk) else "—",
                     str(int((gk["n"] >= ctx["n"]).sum())), str(n1),
                     str(int(uk["district"].nunique())) if len(uk) else "0"])
        paras.append(f"{RENT_CN[k]}有 {len(uk):,} 个统一位置、{len(uk['district'].unique()) if len(uk) else 0} 个区县覆盖；"
                     f"500 m 网格中仅 1 个位置的格有 {n1} 个。")
    paras.append(f"当前范围（{ctx['area'] or '全市'}）共有 {len(u):,} 个位置、{u['district'].nunique()} 个区县；"
                 f"三类租金样本量差异明显，跨类型比较应以统一 500 m 格网和同一 n 门槛为准。")
    paras.append("局限：三类租金是不同年份的单期挂牌/报价，不是成交价；商业样本最稀疏；手机信令为 1/512 抽样且仅 1 周；"
                 "土地为 1 km 栅格且时点与租金不完全匹配。所有相关均为探索性证据，不作因果解释。")
    return {"id": "quality", "kicker": "COVERAGE & LIMITS", "title": "数据覆盖、样本门槛与边界",
            "lead": "先看当前数据能支持什么、不能支持什么；本节的覆盖数由当前文件直接统计。",
            "answer": paras[-2], "paragraphs": paras,
            "metrics": [{"label": "当前范围位置", "value": f"{len(u):,}"}, {"label": "单点格（商铺/办公/住宅）", "value": " / ".join(str(int((g[g['rent_type']==k]['n']==1).sum())) for k in RENT_CN)}],
            "tables": [{"caption": "三类租金覆盖与样本门槛", "columns": ["类型", "统一位置", "位置租金中位", "n≥门槛格", "单点格", "覆盖区县"], "rows": rows,
                        "note": "由 unified_points.csv 与 grid500_gi_k15.csv 实时统计。"}],
            "figures": []}


def _sec_data(ctx):
    c = _json("summary.json")
    m = _json("metadata.json")
    man = _json("manifest.json")
    arts = man.get("artifacts", [])
    imports = _imports()
    srcs = sources()
    paras = [f"平台综合分析当前登记 {len(arts)} 个成果文件（含图层、表格、图件与摘要）；"
             f"本次报告读取了 {len([s for s in srcs if s.get('rows') is not None])} 个表，生成时间 {_now()}。"]
    if imports:
        paras.append(f"检测到 {len(imports)} 个用户导入数据集：" + "、".join(f"{x['label']}（{x['valid_count']} 条，{x['period']}）" for x in imports) +
                     "；导入数据只在租金模块单独探索，尚未并入统一 500 m 综合口径。")
    else:
        paras.append("当前没有用户导入的租金数据集；如通过「租金导入」新增数据，这里会自动列出并更新数据签名。")
    latest = max((s["modified"] for s in srcs if s.get("modified")), default=None)
    paras.append(f"数据清单最新文件时间为 {latest or '—'}；包含 7 天逐日/逐时手机信令（含新增的 24 小时格网数据）、三类租金、建成环境与土地相关表。")
    rows = [[s["label"], s.get("rows") if s.get("rows") is not None else "—", (s.get("modified") or "")[:16].replace("T", " ")] for s in srcs]
    imp_rows = [[x["label"], x["rent_type"], str(x["valid_count"]), x["period"], f"{x['median']:.2f}" if x["median"] is not None else "—"] for x in imports]
    return {"id": "data", "kicker": "DATA INVENTORY", "title": "平台数据与成果清单",
            "lead": "本节清单来自平台当前文件与成果注册表；数据变化时数据签名会改变，报告会自动重新分析。",
            "answer": paras[0], "paragraphs": paras,
            "metrics": [{"label": "登记成果", "value": str(len(arts))}, {"label": "本次数据表", "value": str(len(srcs))}, {"label": "用户导入", "value": str(len(imports))}],
            "tables": [{"caption": "本次报告读取的数据表", "columns": ["数据", "行数", "更新时间"], "rows": rows, "note": "完整字段与来源见平台成果库与 metadata.json。"},
                       {"caption": "用户导入数据集", "columns": ["名称", "类型", "有效记录", "时期", "中位租金"], "rows": imp_rows,
                        "note": "导入数据仅作探索性分析；不自动并入统一综合口径。"}] if imp_rows else [],
            "figures": []}


def _sec_imports(ctx):
    imports = _imports()
    paras = []
    if imports:
        paras.append(f"平台当前有 {len(imports)} 个用户导入数据集。导入数据只进入租金模块的探索性分析，未并入统一 500 m 综合口径；"
                     "下方列出其规模与中位租金，便于判断是否值得进一步合并分析。")
        rows = [[x["label"], x["rent_type"], str(x["valid_count"]), x["period"], f"{x['median']:.2f}" if x["median"] is not None else "—", x["source"]] for x in imports]
    else:
        paras.append("当前没有用户导入数据集。可以在租金模块的「导入数据」中上传 CSV / XLSX / GeoJSON；导入成功后，"
                     "平台会更新数据签名，本报告会自动重新分析并在数据清单中列出新数据。")
        rows = []
    return {"id": "imports", "kicker": "NEW DATA", "title": "新加 / 导入数据",
            "lead": "平台会检测新导入的租金数据；报告按需重新读取当前数据。",
            "answer": paras[0], "paragraphs": paras,
            "metrics": [{"label": "用户导入数据集", "value": str(len(imports))}],
            "tables": [{"caption": "用户导入数据集", "columns": ["名称", "类型", "有效记录", "时期", "中位租金", "来源"], "rows": rows}] if rows else [],
            "figures": []}


BUILDERS = {"pattern": _sec_pattern, "centers": _sec_centers, "hotspots": _sec_hotspots, "signal": _sec_signal,
            "land": _sec_land, "built": _sec_built, "quality": _sec_quality, "data": _sec_data, "imports": _sec_imports}


def _markdown(rep):
    out = [f"# {rep['title']}", "", f"> {rep['interpretation']['question'] or '平台数据概览'}",
           f"> 生成时间：{rep['generated_at']} · 数据签名：{rep['data']['signature']}", ""]
    if rep.get("abstract"):
        out += ["## 本次回答要点", ""] + [f"- {x}" for x in rep["abstract"]] + [""]
    for s in rep["sections"]:
        out += [f"## {s['title']}", "", s["lead"], ""]
        out += [p + "\n" for p in s.get("paragraphs", [])]
        for t in s.get("tables", []):
            out += [f"**{t['caption']}**", "", "| " + " | ".join(t["columns"]) + " |", "| " + " | ".join(["---"] * len(t["columns"])) + " |"]
            out += ["| " + " | ".join(str(c) for c in r) + " |" for r in t["rows"]]
            if t.get("note"):
                out += ["", f"注：{t['note']}"]
            out.append("")
        for f in s.get("figures", []):
            out += [f"![{f['caption']}]({f['url']})", ""]
    out += ["## 方法边界", ""] + [f"- {x}" for x in rep.get("limitations", [])] + [""]
    out += ["## 继续追问", ""] + [f"- {q}" for q in rep.get("further_questions", [])]
    return "\n".join(out)


def build(question="", topic="auto", area="", n=1, rent_type=""):
    q = (question or "").strip()[:600]
    ctx = _base_ctx(q, topic, area, n, rent_type)
    topic_label = TOPIC_LABELS.get(topic if topic in TOPIC_LABELS else "auto", "自动识别")
    interp = {
        "question": q, "topic": topic or "auto", "topic_label": topic_label,
        "topics": ctx["topics"], "topic_labels": [TOPIC_LABELS.get(x, x) for x in ctx["topics"]],
        "area": ctx["area"], "n": ctx["n"], "rent_type": ctx["rent_type"],
        "note": "问题只决定读取哪些证据表；以下数值均在本次请求中从平台当前文件重新读取并计算，不读取预置结论。",
    }
    sections = []
    for t in ctx["topics"]:
        fn = BUILDERS.get(t)
        if not fn:
            continue
        try:
            sec = fn(ctx)
        except Exception as e:
            sec = {"id": t, "title": TOPIC_LABELS.get(t, t), "lead": "", "paragraphs": [f"本节读取失败：{e}"],
                   "answer": f"本节读取失败：{e}", "metrics": [], "tables": [], "figures": []}
        if sec:
            sec["metrics"] = [m for m in sec.get("metrics", []) if m]
            sections.append(sec)
    if not sections:
        sections = [_sec_data(ctx)]
    abstract = [f"{s['title']}：{s.get('answer', '')}" for s in sections[:4] if s.get("answer")]
    key_metrics = []
    for s in sections[:3]:
        key_metrics.extend(s.get("metrics", [])[:3])
    further = []
    for t in ctx["topics"]:
        further += {
            "pattern": ["三类租金的 Moran 差异有多大？", "租金重心和标准差椭圆在哪里？"],
            "hotspots": ["热点格数随 n 门槛怎样变化？", "哪个区的热点最多？"],
            "signal": ["手机信令在 24 小时中哪个时段最活跃？", "活动—租金相关在几点最强？"],
            "land": ["新增建设用地上的活动—租金关系如何？", "土地背景的解释力有多大？"],
            "built": ["哪些建成环境变量与办公租金关系最强？", "POI 多样性对租金有影响吗？"],
        }.get(t, [])
    further = [x for i, x in enumerate(dict.fromkeys(further)) if i < 5]
    further += [x for x in SUGGESTED if x not in further][:2]
    limits = ["三类租金为不同年份单期挂牌/报价，不是成交价；跨类型比较必须先统一 500 m 格网与样本门槛。",
              "全局 Moran、Jaccard、Spearman 等均为统计关联；不构成因果推断。",
              "手机信令为 1/512 抽样、仅 1 周（周末 2 天）；活动点是去重展开点，不代表真实人口。",
              "当前 n 阈值只过滤格级样本；格级 Gi* 不随 n 重算，点级 Gi* 仅作位置层敏感性。",
              "土地为 1 km 栅格、时点与租金不完全匹配；结果只作探索性解释。",
              "用户导入数据仅作探索性分析，未并入统一综合口径。"]
    rep = {"ok": True, "generated_at": _now(), "title": "深圳城市功能空间格局平台分析报告",
           "subtitle": "深圳城市功能空间格局分析平台 · 综合分析",
           "interpretation": interp, "abstract": abstract, "key_metrics": key_metrics, "sections": sections,
           "further_questions": further, "limitations": limits,
           "data": {"signature": data_signature(), "sources": sources(), "imports": _imports(),
                    "note": "按用户问题读取当前数据并即时计算；非预先撰写的结论。"}}
    rep["markdown"] = _markdown(rep)
    return rep
