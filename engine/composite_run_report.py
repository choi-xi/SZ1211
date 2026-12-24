"""Read-only report for one completed rent run; never reads official result tables."""
import hashlib
import json
import re
from itertools import combinations
from urllib.parse import quote

import pandas as pd
import composite_report as base
import task_service as tasks

REGION_CN = {"all": "深圳共同分析窗口", "west": "西部样区（东坐标 < 200000 m）", "east": "东部样区（东坐标 ≥ 200000 m）"}
PARAM_CN = {
    "region": "研究区域", "scale_m": "格网尺度（米）", "min_n": "样本门槛 n", "bandwidth_m": "KDE 带宽（米）",
    "weights": "空间权重", "radius_m": "距离半径（米）", "neighbors": "邻居数", "permutations": "置换次数",
    "alpha": "显著性水平", "seed": "随机种子", "purpose": "分析用途", "model": "计算口径",
    "crs": "投影坐标系", "origin_m": "格网原点（米）", "knn_k": "KNN 邻居数", "gi_self_included": "Gi* 含自身",
    "gi_test": "Gi* 检验", "fdr": "多重比较校正", "moran_permutations": "Moran 置换次数",
    "kde_weights": "KDE 权重", "kde_bandwidth_m": "KDE 带宽（米）", "aggregation": "格网聚合方式",
}
HIDDEN_PARAM_KEYS = {"source", "handoff", "version", "metadata_version", "points_path", "metadata_path",
                     "input_stage", "engine_signature", "expected_count", "coordinate_status", "pending"}
TESTED = {"hot", "cold", "not_significant"}
UNCALCULATED = "人口信令、土地变化、建成环境、重心迁移与标准差椭圆"


def _clean_text(value):
    """避免界面出现成员编号、内部版本编号或开发交接说明。"""
    s = str(value or "")
    s = re.sub(r"(?:member[\s_-]*\d+|成员\s*\d+)", "标准化整理", s, flags=re.I)
    s = re.sub(r"(?:handoff|数据交付包|版本哈希)", "整理记录", s, flags=re.I)
    return s


def _label(key, md):
    return base.RENT_CN.get(md.get("rent_type") or md.get("dataset") or key, md.get("label") or key)


def _region_label(params):
    r = params.get("region")
    return REGION_CN.get(r, r or "全市统一口径")


def _finished_time(job):
    for key in ("completed_at", "time"):
        if isinstance(job.get(key), str) and job[key]:
            return job[key]
    events = job.get("events") or []
    if events and events[-1].get("time"):
        return events[-1]["time"]
    return None


def manifest(rid):
    job = tasks.find_job(rid)
    if not job or job.get("state") != "success" or (job.get("plan") or {}).get("pipeline") != "rent-hotspots-v1":
        raise ValueError("请选择成功完成的租金研究任务")
    if not job.get("result") or not isinstance(job["result"].get("datasets"), dict) or not job["result"]["datasets"]:
        raise ValueError("该运行不包含租金成果，无法生成报告")
    root = tasks.RUNS / rid
    if not root.is_dir() or not (root / "manifest.json").is_file():
        raise ValueError("运行成果目录已不存在，可能已被清理")
    m = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if m.get("run_id") != rid or m.get("pipeline") != "rent-hotspots-v1":
        raise ValueError("运行成果清单不匹配")
    if not isinstance(m.get("datasets"), dict) or not m["datasets"] or not isinstance(m.get("parameters"), dict):
        raise ValueError("运行成果清单缺少必要字段")
    return root, m


def list_runs():
    rows = []
    for r in tasks.runs_manage()["rows"]:
        if r["state"] != "success" or r["pipeline"] != "rent-hotspots-v1":
            continue
        try:
            _, m = manifest(r["run_id"])
        except (OSError, ValueError, KeyError):
            continue
        params = m["parameters"]
        labels = [_label(k, (m["datasets"][k].get("summary") or {}).get("metadata", {})) for k in m["datasets"]]
        finished = _finished_time(r)
        if not finished and r.get("finished_at"):
            finished = base.datetime.fromtimestamp(r["finished_at"]).astimezone().isoformat(timespec="seconds")
        region = _region_label(params)
        scale = params.get("scale_m", "—")
        display = f'{" / ".join(labels)} · {region} · {scale} 米 · {str(finished).replace("T", " ")[:16]}'
        rows.append(dict(r, parameters=params, datasets=list(m["datasets"]), dataset_labels=labels,
                         region_label=region, scale_m=scale, finished_time=finished, display_label=display))
    return rows


def _check_grid_consistency(g, scale, ref, key):
    if not {"grid_id", "i", "j", "x", "y", "n", "median", "status"}.issubset(g.columns):
        raise ValueError(f"{key} 的 grid.csv 字段不完整")
    if g.grid_id.isna().any() or g.grid_id.duplicated().any():
        raise ValueError(f"{key} 的格网编号缺失或重复")
    tail = g.grid_id.astype(str).str.rsplit("_", n=2, expand=True)
    if tail.shape[1] != 3:
        raise ValueError(f"{key} 的格网编号格式不一致")
    try:
        gi = tail[1].astype(int).to_numpy()
        gj = tail[2].astype(int).to_numpy()
        prefix = tail[0].astype(str)
    except ValueError:
        raise ValueError(f"{key} 的格网编号格式不一致")
    if not (gi == g.i.to_numpy()).all() or not (gj == g.j.to_numpy()).all():
        raise ValueError(f"{key} 的格网编号与行列号不一致")
    if scale and scale > 0:
        if not (prefix.str.contains(str(int(scale)), regex=False)).all():
            raise ValueError(f"{key} 的格网尺度与编号不一致")
        half = float(scale) / 2
        origin = ref.get("origin_m") or [0, 0]
        if not ((abs(g.x.to_numpy() - (gi * float(scale) + half + float(origin[0]))) < 1e-5).all()
                and (abs(g.y.to_numpy() - (gj * float(scale) + half + float(origin[1]))) < 1e-5).all()):
            raise ValueError(f"{key} 的格网原点、尺度与坐标不一致")


def _check_summary_consistency(s, params, ref, key):
    sref = s.get("grid_reference")
    if not sref:
        sp = s.get("parameters") or {}
        sref = {"crs": sp.get("crs", ref.get("crs")), "origin_m": sp.get("origin_m", ref.get("origin_m"))}
    if sref != ref:
        raise ValueError(f"{key} 的投影或格网原点与运行清单不一致")
    sp = s.get("parameters") or {}
    for k in ("scale_m", "min_n", "region", "bandwidth_m", "weights", "radius_m", "neighbors",
              "permutations", "alpha", "seed", "knn_k", "gi_test", "fdr"):
        if k in sp and k in params and sp[k] != params[k]:
            raise ValueError(f"{key} 的执行参数与运行清单不一致（{k}）")


def _param_rows(params, ref):
    merged = dict(params)
    merged.setdefault("crs", ref.get("crs"))
    merged.setdefault("origin_m", ref.get("origin_m"))
    return [[PARAM_CN.get(k, k), _clean_text(v) if isinstance(v, str) else (json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else str(v))]
            for k, v in merged.items() if k not in HIDDEN_PARAM_KEYS]


def build(rid, question=""):
    root, m = manifest(rid)
    params = m["parameters"]
    ref = m["grid_reference"]
    scale = params.get("scale_m")
    sources, figures, rows, grids, labels, details = [], [], [], {}, {}, []
    digest = hashlib.sha256()
    digest.update((root / "manifest.json").read_bytes())
    for key, item in m["datasets"].items():
        folder = (root / key).resolve()
        if folder.parent != root.resolve():
            raise ValueError("无效成果目录")
        sp = folder / "summary.json"
        gp = folder / "grid.csv"
        if not sp.is_file() or not gp.is_file():
            raise ValueError(f"{key} 缺少 summary.json 或 grid.csv")
        s = json.loads(sp.read_text(encoding="utf-8"))
        _check_summary_consistency(s, params, ref, key)
        digest.update(sp.read_bytes())
        digest.update(gp.read_bytes())
        g = pd.read_csv(gp, encoding="utf-8-sig")
        _check_grid_consistency(g, scale, ref, key)
        g = g.set_index("grid_id")
        grids[key] = g
        md = s.get("metadata", {})
        label = _label(key, md)
        labels[key] = label
        c = g.status.value_counts()
        hot, cold, ns = [int(c.get(k, 0)) for k in ("hot", "cold", "not_significant")]
        stats = s.get("statistics", {})
        valid_n = stats.get("n")
        if valid_n is None:
            valid_n = int(g.n.sum())
        median = stats.get("median")
        if median is None:
            med = g.loc[g.n > 0, "median"].dropna()
            median = float(med.median()) if len(med) else None
        moran = s.get("moran_I")
        moran_text = base._num(moran) if moran is not None else "未计算"
        rows.append([label, base._num(valid_n), base._num(median), int((g.n > 0).sum()),
                     hot + cold + ns, hot, cold, ns, moran_text])
        details.append([label, md.get("period") or md.get("observation_date") or "—",
                        md.get("unit") or "元/㎡·月", _clean_text(md.get("source") or md.get("sample_definition") or "—"),
                        f"{key}/summary.json；{key}/grid.csv"])
        for p in (sp, gp):
            sources.append(dict(label=f"{label} · {p.name}", rows=len(g) if p == gp else "—",
                                modified=base.datetime.fromtimestamp(p.stat().st_mtime).astimezone().isoformat(timespec="seconds")))
        for name, title in [("grid_map.png", "格网中位租金图"), ("kde_map.png", "KDE 图"), ("gi_map.png", "Gi* 热点冷点图")]:
            if (folder / name).is_file():
                figures.append(dict(url=f'/runs/{rid}/{quote(key, safe="")}/{name}', caption=f"{label} · {title}"))

    pairrows = []
    for a, b in combinations(grids, 2):
        x, y = grids[a], grids[b]
        common = x.index[x.status.isin(TESTED)].intersection(y.index[y.status.isin(TESTED)])
        ha = set(common[x.loc[common, "status"].eq("hot")])
        hb = set(common[y.loc[common, "status"].eq("hot")])
        union = ha | hb
        jaccard = len(ha & hb) / len(union) if union else None
        xy = pd.concat([x.loc[common, "median"], y.loc[common, "median"]], axis=1).dropna()
        rho = None
        if len(xy) >= 3 and xy.iloc[:, 0].nunique() > 1 and xy.iloc[:, 1].nunique() > 1:
            r = xy.iloc[:, 0].rank().corr(xy.iloc[:, 1].rank())
            if pd.notna(r):
                rho = float(r)
        pairrows.append([labels[a], labels[b], len(common), len(ha & hb), len(union),
                         base._num(jaccard) if jaccard is not None else "不可计算",
                         len(xy), base._num(rho) if rho is not None else "不可计算"])

    def section(id, title, lead, tables=(), figs=(), paragraphs=()):
        return dict(id=id, title=title, lead=lead, paragraphs=list(paragraphs), metrics=[],
                    tables=list(tables), figures=list(figs))

    region = _region_label(params)
    source_sec = section(
        "source", "数据来源与执行参数",
        f"运行编号：{rid}；研究区域：{region}；格网尺度：{scale} 米；投影与原点：{ref}。",
        [dict(caption="数据来源与观测时期", columns=["研究对象", "观测时期", "单位", "数据来源与样本口径", "读取文件"], rows=details),
         dict(caption="本次真实执行参数", columns=["参数", "取值"], rows=_param_rows(params, ref))],
        paragraphs=["本报告只读取本次运行的 manifest.json、各数据集 summary.json 与 grid.csv，以及本次运行已生成的图件；不读取平台正式研究成果表。",
                    "已核查投影、格网原点、格网尺度、研究区域与格网编号的一致性；不一致时报告停止生成。"
                    f"本次运行未重新计算：{UNCALCULATED}，相关章节不作展示，不混入旧结果。"])
    stat_sec = section(
        "pattern", "本次运行统计与图件",
        "有效样本数、中位租金与格网统计均来自本次运行的 summary.json 与 grid.csv；Moran 指标仅在本次运行 summary.json 已包含时展示，否则标注「未计算」。",
        [dict(caption="本次运行统计（热点 / 冷点 / 不显著格数与 grid.csv 一致）",
              columns=["对象", "有效样本", "中位租金", "有样本格", "可检验格", "热点", "冷点", "不显著", "Moran I"],
              rows=rows, note="可检验格 = 热点 + 冷点 + 不显著；有样本格从 grid.csv 的 n > 0 统计。")],
        figures)
    if pairrows:
        pair_sec = section(
            "hotspots", "跨对象空间关系",
            "仅在两类租金共同可检验格网内计算；空热点并集时 Jaccard 显示「不可计算」，样本不足或变量为常量时 Spearman 显示「不可计算」。",
            [dict(caption="共同可检验格网复算", columns=["对象 A", "对象 B", "共同格网", "热点交集", "热点并集", "Jaccard", "相关样本格", "Spearman"],
                  rows=pairrows, note="以上指标仅作描述性统计，未执行置换显著性检验，不给出显著性结论。")])
    else:
        pair_sec = section("hotspots", "跨对象空间关系",
                           "本次运行仅包含单一租金对象，不展示跨类型关系。")
    sections = [source_sec, stat_sec, pair_sec]
    limits = [
        f"数据来源：指定运行 {rid}（{region}、{scale} 米格网）；不读取平台正式研究成果表，不覆盖旧结果。",
        f"方法边界：{UNCALCULATED} 在本次运行中未重新计算，本报告不展示相关旧结果。",
        "跨对象 Jaccard 与 Spearman 仅在共同可检验格网内做描述性统计，未执行置换显著性检验，不给出显著性或因果结论。",
        "Moran 指标仅展示本次运行 summary.json 中已有的数值；未包含时标注「未计算」。",
        "本报告由指定运行的真实计算结果驱动，问题文本仅作研究记录，不接入自由问答。",
    ]
    rep = dict(
        ok=True, generated_at=base._now(), title="指定租金运行成果综合分析报告",
        subtitle="连续执行 / 迁移复用成果 · 数据驱动",
        interpretation=dict(question=f"指定运行成果 · 运行编号 {rid}", topic_labels=["指定运行成果"],
                            area=region, n=params.get("min_n", 1), run_id=rid, dataset_mode="run"),
        abstract=[f"读取运行 {rid} 的 {len(grids)} 个租金数据集，统计热点、冷点与不显著格网，并复算 {len(pairrows)} 组跨对象关系。",
                  f"研究区域：{region}；格网尺度：{scale} 米；{UNCALCULATED} 本次未计算。"],
        key_metrics=[{"label": "数据集", "value": str(len(grids))},
                     {"label": "研究区域", "value": region},
                     {"label": "格网尺度", "value": f"{scale} 米"},
                     {"label": "样本门槛 n", "value": str(params.get("min_n", "—"))}],
        sections=sections, further_questions=[], limitations=limits,
        data=dict(signature=digest.hexdigest()[:16], sources=sources, imports=[],
                  note=f"运行编号：{rid}；参数：{json.dumps(params, ensure_ascii=False)}；格网参考：{ref}；方法边界见「方法边界与读法」。"))
    rep["markdown"] = base._markdown(rep)
    return rep
