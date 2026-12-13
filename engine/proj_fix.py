# -*- coding: utf-8 -*-
"""启动前的投影库自愈（engine 级，server.py 与 agent 共用）。

已知坑（本机实测）：装过 PostGIS / PostgreSQL 后，系统环境变量会留下
    PROJ_LIB = D:\\tool\\postSQL\\pg\\share\\contrib\\postgis-3.4\\proj
该目录的 proj.db 是旧版 DATABASE.LAYOUT，rasterio 会报
    "The EPSG code is unknown ... It comes from another PROJ installation."
后果：所有坐标转换（EPSG:4326 互转、重心、GeoJSON 导出）全部失败，
但报错看起来像数据问题，极易误判。

这里不修改系统环境变量，只在当前 Python 进程内把 PROJ_LIB / PROJ_DATA
指回 rasterio 自带的 proj_data，并打印一行提示，不静默改变行为。
"""

from __future__ import annotations

import os
from pathlib import Path


def fix_proj(verbose: bool = True) -> str | None:
    """把 PROJ 数据目录指回 rasterio 自带版本；返回改成的路径（没改则 None）。"""
    try:
        import rasterio
    except ImportError:
        return None

    bundled = Path(rasterio.__file__).resolve().parent / "proj_data"
    if not bundled.is_dir():
        return None

    current = os.environ.get("PROJ_LIB") or os.environ.get("PROJ_DATA")
    if current and Path(current).resolve() == bundled:
        return None

    os.environ["PROJ_LIB"] = str(bundled)
    os.environ["PROJ_DATA"] = str(bundled)
    if verbose:
        print(f"[env] PROJ 数据目录从 {current or '(未设置)'} 改指到 rasterio 自带版本", flush=True)
    return str(bundled)
