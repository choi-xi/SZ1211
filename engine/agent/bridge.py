# -*- coding: utf-8 -*-
"""把 engine/ 下已有的历史与高级研究工具，桥接成 agent 的 ok/fail 契约。

为什么要有这一层：
- engine/history_tools.py 返回 {"status":"success","tool":...,"data":...}，是 2 号的口径；
- engine/advanced_research.py 返回 {"status":"success","data":...}，同口径；
- agent 要的是 {"ok","summary","data","artifacts","warnings"}，且 summary 必须是一句中文结论。

所以这里只做「形状转换 + 写一句人话总结」，不重算任何数字、不改任何数据路径。
数字全部来自被调用的原工具，可回溯。
"""

from __future__ import annotations

import sys
from pathlib import Path

from contract import fail, guard, ok

ENGINE = Path(__file__).resolve().parents[1]
ROOT = ENGINE.parent
if str(ENGINE) not in sys.path:          # server.py 作为入口时已在 sys.path，独立跑时补上
    sys.path.insert(0, str(ENGINE))

from proj_fix import fix_proj            # noqa: E402

fix_proj()                               # 必须在 import rasterio 依赖链之前

import advanced_research as ar          # noqa: E402
import history_tools as ht              # noqa: E402


def _unwrap(result: dict):
    """统一解包 2 号工具的 status 口径；失败原样抬成异常交给 @guard 转 fail()。"""
    if result.get("status") != "success":
        raise ValueError(result.get("message") or "本地分析失败")
    return result.get("data", {})


@guard
def get_data_catalog() -> dict:
    """查询历史与宏观模块的数据覆盖范围、真实栅格年份与限制。"""
    d = _unwrap(ht.run_tool("get_data_catalog", {}))
    yrs = d.get("landuse_observed_years", [])
    return ok(
        f"数据覆盖：经济 {d['economy_years'][0]}–{d['economy_years'][1]}，"
        f"出让金 {d['land_revenue_years'][0]}–{d['land_revenue_years'][1]}，"
        f"真实栅格 {len(yrs)} 期（{yrs[0]}–{yrs[-1]}）",
        d, warnings=d.get("warnings", []))


@guard
def analyze_economy(start_year: int = 1980, end_year: int = 2023) -> dict:
    """深圳名义 GDP、年末常住人口与三次产业占比的年度序列。"""
    d = _unwrap(ht.run_tool("analyze_economy", {"start_year": start_year, "end_year": end_year}))
    s = d["summary"]
    return ok(
        f"深圳 {start_year}–{end_year} 年：GDP {s['gdp_start_100m_cny']:.1f}→{s['gdp_end_100m_cny']:.1f} 亿元，"
        f"常住人口 {s['population_start_10k']:.1f}→{s['population_end_10k']:.1f} 万人（当年价，非实际增速）",
        d, warnings=d.get("warnings", []))


@guard
def analyze_land_revenue(start_year: int = 1999, end_year: int = 2022) -> dict:
    """土地市场金额年度变化与阶段分界年（描述性，非显著性检验）。"""
    d = _unwrap(ht.run_tool("analyze_land_revenue", {"start_year": start_year, "end_year": end_year}))
    s = d["summary"]
    tail = ""
    if s.get("largest_yoy_candidate"):
        p = s["largest_yoy_candidate"]
        tail = f"；区间内最大同比在 {p['year']} 年（+{p['yoy_pct']:.1f}%），据此确定阶段分界年"
    return ok(
        f"土地市场金额（研究整理值） {start_year}–{end_year}：峰值 {s['max_year']} 年、谷值 {s['min_year']} 年{tail}",
        d, warnings=d.get("warnings", []))


@guard
def analyze_land_evolution(start_year: int = 1980, end_year: int = 2023) -> dict:
    """建设用地面积与面积重心轨迹，只用真实观测年，不插值。"""
    d = _unwrap(ht.run_tool("analyze_land_evolution", {"start_year": start_year, "end_year": end_year}))
    rec = d.get("records") or []
    if not rec:
        return fail(f"{start_year}–{end_year} 区间内没有真实栅格观测年", {"observed": d.get("actual_observed_years", [])})
    a, b = rec[0], rec[-1]
    return ok(
        f"建设用地 {a['year']} 年 {a['builtup_grid_area_km2']:.1f} km² → "
        f"{b['year']} 年 {b['builtup_grid_area_km2']:.1f} km²（{len(rec)} 期真实观测，未插值）",
        d, warnings=d.get("warnings", []))


@guard
def compare_landuse(start_year: int = 2000, end_year: int = 2023) -> dict:
    """两期真实观测的建设用地增减、地类转移与变化栅格。"""
    d = _unwrap(ht.run_tool("compare_landuse", {"start_year": start_year, "end_year": end_year}))
    s = d["summary"]
    art = d.get("change_raster")
    artifacts = [str(ROOT / art)] if art and (ROOT / art).is_file() else []
    return ok(
        f"{start_year}→{end_year} 建设用地 {s['start_area_km2']:.1f}→{s['end_area_km2']:.1f} km²；"
        f"新增 {s['gained_km2']:.1f}、转出 {s['lost_km2']:.1f}、净增 {s['net_change_km2']:+.1f} km²",
        d, artifacts=artifacts, warnings=d.get("warnings", []))


@guard
def get_history_events(start_year: int = 1980, end_year: int = 2025) -> dict:
    """检索城市发展事件、政策与规划背景节点。"""
    d = _unwrap(ht.run_tool("get_history_events", {"start_year": start_year, "end_year": end_year}))
    n = len(d.get("records") or [])
    return ok(f"{start_year}–{end_year} 年共 {n} 条城市发展与规划事件（背景线索，非因果证据）",
              d, warnings=d.get("warnings", []))


@guard
def transition_matrix(start_year: int = 1980, end_year: int = 2023) -> dict:
    """两期地类转移矩阵（行=起始类，列=目标类）。"""
    d = _unwrap(ar.run_advanced_tool("transition_matrix",
                                     {"start_year": start_year, "end_year": end_year}))
    return ok(
        f"{start_year}→{end_year} 转移矩阵：建设用地新增 {d['gain_km2']:.1f}、"
        f"转出 {d['loss_km2']:.1f}、净增 {d['net_km2']:+.1f} km²",
        d, warnings=d.get("warnings", []))


@guard
def centroid_trajectory() -> dict:
    """12 期建设用地几何重心轨迹（不是租金或功能中心）。"""
    d = _unwrap(ar.run_advanced_tool("centroid_trajectory", {}))
    return ok(
        f"建设用地重心 1980→2023 累计位移 {d['net_km']:.2f} km，轨迹总长 {d['path_km']:.2f} km",
        {k: v for k, v in d.items() if k != "geojson"},
        warnings=d.get("warnings", []))


@guard
def land_market_stages() -> dict:
    """土地市场金额的探索性两阶段划分（按最大年度同比，非结构断点检验）。"""
    d = _unwrap(ar.run_advanced_tool("land_market_stages", {}))
    return ok(
        f"土地市场金额阶段分界年 {d['pivot_year']} 年（同比 +{d['pivot_growth_pct']:.1f}%），据此划分两阶段作描述",
        d, warnings=d.get("warnings", []))
