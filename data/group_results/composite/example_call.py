# -*- coding: utf-8 -*-
"""实际调用用例：在 composite_tools.py 所在目录运行。

    python example_call.py

调用 analyze_spatial_relationship 重算统一格网、点级 Gi*、热点重叠与相关摘要，
并写示例输出到 ./example_out/（可删除）。约 5—10 秒，只依赖 numpy/pandas/scipy/pyproj。
"""
from pathlib import Path
import json

from composite_tools import analyze_spatial_relationship, run_tool

HERE = Path(__file__).resolve().parent
out = analyze_spatial_relationship(output_dir=HERE / "example_out")
print("ok:", out["ok"], "| locations:", out["n_locations"], "| cells:", out["n_cells"])
for k, v in out["counts"].items():
    print(f"  {k}: locations={v['locations']}, eligible={v['cells_eligible']}, "
          f"hot_points={v['hot_points']}, hot_cells={v['hot_cells']}")
for r in out["overlap"]:
    print(f"  {r['pair']}: J={r['jaccard']} lift={r['lift']} p={r['p_perm']}")
print("files →", HERE / "example_out")
print("run_tool 测试:", run_tool("analyze_spatial_relationship", {"parameters": {"k": 15}}).get("status"))
