# -*- coding: utf-8 -*-
"""agent 的工具注册表：模型只能看见 TOOLS 里的 JSON Schema，执行走 dispatch。

三条统一约定：
1. 入参只有 JSON 可序列化的字段，且都带默认值 —— 模型漏传也不会崩；
2. 返回值固定是 dict，含 ok / summary / data / artifacts / warnings（见 contract.py）；
3. 只读原始数据、不写文件 —— 落盘由 agent 层统一管，工具保持无状态。

数据位置：
- 历史/宏观/栅格数据在仓库内 data/，由 bridge.py 转调 2 号已有工具，不复制；
- 三类租金原始表体积大且未入 git，用 SZ_DATA_DIR 指向课程原始数据目录（见 resolve_data_dir）。
"""

from __future__ import annotations

import os
from pathlib import Path

import pandas as pd

import bridge
import plan_tools
import rent_tools
from contract import fail, guard, ok

ROOT = Path(__file__).resolve().parents[2]


def resolve_data_dir() -> Path:
    """按优先级找工作区里的课程原始数据目录（含 01类型一… 05类型五）。

    顺序：环境变量 SZ_DATA_DIR → 仓库内 raw/ → 仓库同级 深圳数据/ → 仓库根。
    找不到就直接报错并写清怎么设，不要让工具静默返回空结果。
    """
    candidates: list[Path] = []
    env = os.environ.get("SZ_DATA_DIR")
    if env:
        candidates.append(Path(env))
    candidates += [ROOT / "raw", ROOT.parent / "深圳数据", ROOT]
    for p in candidates:
        if (p / "03类型三：小区信息数据").is_dir():
            return p.resolve()
    raise FileNotFoundError(
        "找不到课程原始数据目录（应包含「03类型三：小区信息数据」）。"
        f"已尝试：{[str(c) for c in candidates]}。"
        "请设置环境变量 SZ_DATA_DIR 指向该目录，或把数据放到仓库的 raw/ 下。")


DATA_DIR = None            # 惰性解析：dry-run 只查历史工具时不需要原始租金数据


def _data_dir() -> Path:
    global DATA_DIR
    if DATA_DIR is None:
        DATA_DIR = resolve_data_dir()
    return DATA_DIR

RENT_FILES = {
    "住宅租金": "03类型三：小区信息数据/7.深圳市小区平均租金数据（2025年5月）/[20250528]深圳市小区平均租金数据（2025年5月）/深圳市2025年小区租金数据.csv",
    "商铺租金": "02类型二：经济社会数据/01商铺租金数据（2023年）/深圳市_商铺租金2023.csv",
    "办公租金": "02类型二：经济社会数据/02办公租金数据（2024年）/深圳市办公出租数据2024年.xlsx",
}


def _resolve(path: str) -> Path:
    """仅允许课程已登记的三类租金文件；不读取任意本机路径。"""
    root = _data_dir().resolve()
    p = Path(path)
    p = (p if p.is_absolute() else root / p).resolve()
    allowed = {(root / rel).resolve() for rel in RENT_FILES.values()}
    if not p.is_relative_to(root) or p not in allowed:
        raise ValueError("仅允许读取 list_datasets 登记的课程租金文件")
    return p


def _read_table(path: str) -> pd.DataFrame:
    p = _resolve(path)
    if not p.exists():
        raise FileNotFoundError(f"找不到文件：{p}")
    if p.suffix.lower() in {".xlsx", ".xls"}:
        return pd.read_excel(p)
    last = None
    for enc in ("utf-8-sig", "gbk", "gb18030"):
        try:
            return pd.read_csv(p, encoding=enc)
        except UnicodeDecodeError as e:      # 课程数据多为 GBK
            last = e
    raise ValueError(f"无法解码 {p.name}：{last}")


@guard
def list_datasets() -> dict:
    """列出三类租金数据的文件位置与是否存在。"""
    data = {}
    for name, rel in RENT_FILES.items():
        p = _data_dir() / rel
        data[name] = {"path": rel, "exists": p.exists(),
                      "size_kb": round(p.stat().st_size / 1024, 1) if p.exists() else 0}
    n = sum(1 for v in data.values() if v["exists"])
    return ok(f"登记 {len(data)} 个租金数据集，其中 {n} 个文件实际存在", data)


@guard
def inspect_table(path: str, preview_rows: int = 3) -> dict:
    """看一张表的规模、字段、缺失和数值分布，用来判断能不能直接分析。"""
    df = _read_table(path)
    numeric = {}
    for col in df.select_dtypes("number").columns:
        s = df[col].dropna()
        if len(s):
            numeric[col] = {"min": float(s.min()), "median": float(s.median()), "max": float(s.max())}
    # Only field names, missing counts and numeric aggregates are sent to the model.
    # Do not send raw records (they may contain private addresses or identifiers).
    preview = []
    return ok(
        f"{Path(path).name}：{len(df)} 行 × {len(df.columns)} 列，数值列 {len(numeric)} 个",
        {"rows": int(len(df)), "cols": int(len(df.columns)), "columns": list(df.columns),
         "missing": {c: int(df[c].isna().sum()) for c in df.columns},
         "numeric": numeric, "preview": preview})


@guard
def grid_median(path: str, value_col: str, lng_col: str = "lng84", lat_col: str = "lat84",
                cell: float = 0.005, min_count: int = 3, top_n: int = 5) -> dict:
    """把点位聚合到网格取中位数（默认 0.005°≈550 m），只保留样本数达标的网格。

    min_count 默认 3：真实数据里 n=1 的网格中位数其实是单个小区的值，
    不能代表 500 米范围，必须先在工具层拦掉，而不是靠模型自觉。
    """
    if not (0.0001 <= cell <= 0.1 and 1 <= min_count <= 10000 and 1 <= top_n <= 50):
        return fail("cell 应为0.0001–0.1度、min_count 为1–10000、top_n 为1–50")
    df = _read_table(path)
    for c in (value_col, lng_col, lat_col):
        if c not in df.columns:
            return fail(f"字段 {c} 不存在", {"columns": list(df.columns)})
    d = df[[value_col, lng_col, lat_col]].apply(pd.to_numeric, errors="coerce").dropna()
    if d.empty:
        return fail("清洗后没有可用记录（数值或坐标为空）")

    d = d.assign(gx=(d[lng_col] / cell).round().astype(int), gy=(d[lat_col] / cell).round().astype(int))
    g = d.groupby(["gx", "gy"])[value_col].agg(["median", "count"]).reset_index()
    total_cells = len(g)
    kept = g[g["count"] >= max(1, min_count)]
    if kept.empty:
        return fail(f"没有任何网格达到 min_count={min_count}；请降低阈值或换更粗的网格",
                    {"cells_total": int(total_cells), "points": int(len(d))})
    top = kept.nlargest(min(top_n, len(kept)), "median").to_dict("records")
    return ok(
        f"{len(d)} 个点落入 {total_cells} 个约 {cell * 111000:.0f} m 网格，"
        f"其中 {len(kept)} 个样本数≥{min_count}；中位数最高 {top[0]['median']:.1f}",
        {"points": int(len(d)), "cells_total": int(total_cells), "cells_kept": int(len(kept)),
         "min_count": int(min_count), "cell_deg": cell, "value_col": value_col,
         "top_cells": [{"lng": round(r["gx"] * cell, 4), "lat": round(r["gy"] * cell, 4),
                        "median": round(float(r["median"]), 2), "n": int(r["count"])} for r in top]},
        warnings=[f"另有 {total_cells - len(kept)} 个网格样本数不足 {min_count} 已剔除，"
                  f"其值不代表 {cell * 111000:.0f} m 范围的租金水平"])


# ---------------------------------------------------------------- 工具注册表
# 模型只看得到这份 JSON Schema，看不到函数实现 —— 描述写得越具体，调用越准。
# description 里必须写清「什么时候用 / 什么时候不要用」。
TOOLS = [
    {
        "type": "function",
        "function": {
            "name": "list_datasets",
            "description": "列出三类租金数据（住宅/商铺/办公）的文件相对路径与是否存在。不确定数据在哪时先调这个。只处理租金表，不处理历史/宏观数据。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "inspect_table",
            "description": "检查一张表：行数、列名、缺失值、数值列的 min/median/max；不返回原始记录。用于在分析前判断字段是否可用（例如租金列是不是字符串）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "数据文件路径，可传 list_datasets 返回的相对路径"},
                    "preview_rows": {"type": "integer", "description": "兼容旧参数，原始记录已禁用"},
                },
                "required": ["path"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "grid_median",
            "description": "把租金点位聚合到经纬度网格（默认 0.005 度≈550 米）取中位数，返回高值网格。默认剔除样本数<3 的稀疏网格。只用于租金点位表，不用于栅格。",
            "parameters": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "数据文件路径"},
                    "value_col": {"type": "string", "description": "要聚合的数值列，如 租金_元_月_平米"},
                    "lng_col": {"type": "string", "description": "经度列名", "default": "lng84"},
                    "lat_col": {"type": "string", "description": "纬度列名", "default": "lat84"},
                    "cell": {"type": "number", "description": "网格边长（度），默认 0.005"},
                    "min_count": {"type": "integer", "description": "网格最少样本数，默认 3；调小会引入单点噪声"},
                    "top_n": {"type": "integer", "description": "返回多少个高值网格，默认 5"},
                },
                "required": ["path", "value_col"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_data_catalog",
            "description": "查询深圳历史与宏观模块的数据覆盖范围、真实栅格年份及限制条件。做历史演变或宏观分析前先调这个。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "analyze_economy",
            "description": "查询深圳 1980—2023 年名义 GDP、年末常住人口及三次产业占比的年度序列。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {"type": "integer", "description": "起始年份(1980-2023)，默认1980"},
                    "end_year": {"type": "integer", "description": "结束年份(1980-2023)，默认2023"},
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "analyze_land_revenue",
            "description": "分析深圳 1999—2022 年土地市场金额（研究整理值，非官方财政收入）年度变化、移动平均和阶段分界年，并对照名义 GDP。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {"type": "integer", "description": "起始年份(1999-2022)，默认1999"},
                    "end_year": {"type": "integer", "description": "结束年份(1999-2022)，默认2022"},
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "analyze_land_evolution",
            "description": "计算 1980—2023 年真实观测期深圳建设用地面积变化和投影坐标重心轨迹（不插值）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {"type": "integer", "description": "起始年份(1980-2023)，默认1980"},
                    "end_year": {"type": "integer", "description": "结束年份(1980-2023)，默认2023"},
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "compare_landuse",
            "description": "比较两个真实栅格观测年份的建设用地增减、地类转移矩阵和变化 GeoTIFF 图件。年份必须是 12 个实际观测年之一，没有 2011 等年份。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {
                        "type": "integer",
                        "description": "起始观测年份，可选: 1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023",
                        "enum": [1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023],
                    },
                    "end_year": {
                        "type": "integer",
                        "description": "结束观测年份，可选: 1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023",
                        "enum": [1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023],
                    },
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_history_events",
            "description": "检索深圳 1980—2025 年间重点城市发展历史事件、政策及规划背景节点。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {"type": "integer", "description": "起始年份(1980-2025)，默认1980"},
                    "end_year": {"type": "integer", "description": "结束年份(1980-2025)，默认2025"},
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "transition_matrix",
            "description": "两期地类转移矩阵（行=起始类，列=目标类），给出建设用地新增来源与占比。用于回答「新增建设用地是从什么地类转来的」。",
            "parameters": {
                "type": "object",
                "properties": {
                    "start_year": {"type": "integer", "description": "起始真实观测年，默认 1980"},
                    "end_year": {"type": "integer", "description": "结束真实观测年，默认 2023"},
                },
                "required": ["start_year", "end_year"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "centroid_trajectory",
            "description": "12 期建设用地几何重心轨迹与累计位移。注意：这是建设用地重心，不是商业/办公/住宅租金中心，不能拿来论证租金迁移。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "land_market_stages",
            "description": "土地市场金额（研究整理值）的探索性两阶段划分（按最大年度同比确定阶段分界年），附同期 GDP 指数对照。是描述性分界，不是统计显著断点。",
            "parameters": {"type": "object", "properties": {}, "required": []},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rent_inspect",
            "description": "检查内置租金热点工作流数据集（commercial=商铺 / office=办公 / residential=住宅）的元信息、坐标系、单位与质量状态。做租金热点分析前先调这个；不要用于原始 CSV/XLSX 路径探查（那是 inspect_table）或历史/宏观数据。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "dataset": {
                        "type": "string",
                        "enum": ["commercial", "office", "residential"],
                        "description": "内置租金数据集标识：commercial / office / residential",
                    },
                },
                "required": ["dataset"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rent_plan",
            "description": "生成租金热点分析（Workflow B）执行计划，只出计划、不执行。计划登记后由用户在「连续执行」人工确认，后台才会执行；模型不能自行确认或提交。长度/尺度参数单位均为米（bandwidth_m、radius_m、scale_m）。不要用于历史土地变化分析。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "datasets": {
                        "type": "array",
                        "items": {"type": "string", "enum": ["commercial", "office", "residential", "all"]},
                        "minItems": 1,
                        "maxItems": 3,
                        "uniqueItems": True,
                        "description": "要分析的数据集列表：commercial / office / residential 的子集（1–3 个不重复），或 [\"all\"] 表示全部三类",
                    },
                    "parameters": {
                        "type": "object",
                        "additionalProperties": False,
                        "description": "模型参数（均带默认值，距离与格网单位为米）",
                        "properties": {
                            "min_n": {"type": "integer", "minimum": 1, "maximum": 100, "default": 3, "description": "格网最少样本数"},
                            "bandwidth_m": {"type": "integer", "minimum": 250, "maximum": 10000, "default": 1000, "description": "KDE 高斯核带宽（米）"},
                            "radius_m": {"type": "integer", "minimum": 250, "maximum": 10000, "default": 2000, "description": "Gi* 距离权重半径（米）"},
                            "neighbors": {"type": "integer", "minimum": 1, "maximum": 32, "default": 8, "description": "Gi* knn 权重近邻数"},
                            "permutations": {"type": "integer", "minimum": 99, "maximum": 9999, "default": 999, "description": "条件置换次数"},
                            "alpha": {"type": "number", "minimum": 0.001, "maximum": 0.1, "default": 0.05, "description": "BH 校正显著性阈值"},
                            "seed": {"type": "integer", "minimum": 0, "maximum": 4294967295, "default": 2026, "description": "随机种子"},
                            "scale_m": {"type": "integer", "enum": [250, 500, 1000], "default": 500, "description": "格网边长（米），仅支持 250 / 500 / 1000"},
                            "region": {"type": "string", "enum": ["all", "west", "east"], "default": "all", "description": "研究区域：all / west / east"},
                            "weights": {"type": "string", "enum": ["distance", "knn"], "default": "distance", "description": "空间权重类型：distance / knn"},
                            "purpose": {"type": "string", "enum": ["exploratory", "formal"], "default": "exploratory", "description": "分析用途：exploratory / formal"},
                        },
                    },
                },
                "required": ["datasets"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rent_result",
            "description": "按 32 位十六进制 run_id 查询已完成租金分析运行的结果摘要（样本数、中位数、状态计数、校验结果）与产物绝对路径。不要用来查询尚未提交的计划。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "run_id": {
                        "type": "string",
                        "pattern": "^[0-9a-f]{32}$",
                        "description": "32 位十六进制运行 ID",
                    },
                },
                "required": ["run_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "rent_migration",
            "description": "基于已成功的单类租金基准运行，生成单参数迁移计划，只出计划、不执行；由用户在「连续执行」人工确认后由后台执行，模型不能自行确认或提交。kind 仅支持 dataset / region / scale；scale 目标单位为米（250/500/1000）。不要用于多类基准运行或历史土地演变迁移。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "source_run_id": {
                        "type": "string",
                        "pattern": "^[0-9a-f]{32}$",
                        "description": "已成功的单类租金基准运行 ID（32 位十六进制）",
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["dataset", "region", "scale"],
                        "description": "迁移维度：dataset（换数据集）/ region（换样区）/ scale（换格网边长，单位米）",
                    },
                    "target": {
                        "description": "迁移目标（须与基准不同）：dataset∈commercial|office|residential；region∈all|west|east；scale∈250|500|1000（米）",
                    },
                },
                "required": ["source_run_id", "kind", "target"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_group_results",
            "description": "查询已有的综合分析/组员研究成果（只读）：只读取已审核登记的成果文件与指标；"
                           "不触发任何新计算，没有成果时如实说明。用户问‘综合分析有什么结论’或‘已有的综合成果’时用它；"
                           "不要把它当作新计算或全流程已完成综合计算。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "module": {
                        "type": "string",
                        "enum": ["composite", "commercial", "office", "residential"],
                        "default": "composite",
                        "description": "成果模块：composite=综合分析，commercial/office/residential=组员租金成果",
                    },
                },
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "land_plan",
            "description": "生成历史空间演变（建设用地变化）分析计划，只出计划、不执行。计划登记后由用户在「连续执行」人工确认，"
                           "后台才会执行；模型不能自行确认或提交。用户问建设用地/地类变化、重心或转移并希望先看方案时用它；"
                           "不要用它直接给数字，数字必须来自已完成的运行。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "start_year": {"type": "integer", "description": "起始年份（真实观测年，缺省 2000）"},
                    "end_year": {"type": "integer", "description": "结束年份（真实观测年，缺省 2023）"},
                    "region_id": {"type": "string", "enum": ["all", "west", "east"],
                                  "description": "区域：all=全域，west=西部样区，east=东部样区"},
                    "question": {"type": "string", "description": "用户原始研究问题（可为空）"},
                },
                "required": ["start_year", "end_year", "region_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "run_result",
            "description": "按 32 位十六进制 run_id 读取已完成运行的真实结果（只读）：历史返回面积与转移统计，"
                           "租金返回样本数、中位数与检验状态计数，土地市场/全流程返回市场阶段、统一租金、"
                           "历史子任务与校验摘要，并附产物路径。用户要解释某次运行或引用结果数字时必须先调用它；"
                           "不要凭记忆复述数字。运行不存在或未成功时返回失败。",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "run_id": {"type": "string", "description": "32 位十六进制运行编号"},
                },
                "required": ["run_id"],
            },
        },
    },
]

_REGISTRY = {
    "list_datasets": list_datasets,
    "inspect_table": inspect_table,
    "grid_median": grid_median,
    "get_data_catalog": bridge.get_data_catalog,
    "analyze_economy": bridge.analyze_economy,
    "analyze_land_revenue": bridge.analyze_land_revenue,
    "analyze_land_evolution": bridge.analyze_land_evolution,
    "compare_landuse": bridge.compare_landuse,
    "get_history_events": bridge.get_history_events,
    "transition_matrix": bridge.transition_matrix,
    "centroid_trajectory": bridge.centroid_trajectory,
    "land_market_stages": bridge.land_market_stages,
    "rent_inspect": rent_tools.rent_inspect,
    "rent_plan": rent_tools.rent_plan,
    "rent_result": rent_tools.rent_result,
    "rent_migration": rent_tools.rent_migration,
    "land_plan": plan_tools.land_plan,
    "run_result": plan_tools.run_result,
    "get_group_results": plan_tools.get_group_results,
}


def dispatch(name: str, args: dict) -> dict:
    """按名字执行工具。任何异常都转成 ok=false 的结构化结果，绝不让 loop 崩掉。"""
    fn = _REGISTRY.get(name)
    if fn is None:
        return fail(f"没有叫 {name} 的工具", {"available": list(_REGISTRY)})
    try:
        return fn(**(args or {}))
    except Exception as e:              # noqa: BLE001 - 模型需要看到错误原因才能自我修正
        return fail(f"{type(e).__name__}: {e}", {"tool": name})
