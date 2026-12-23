"""Common execution registry. Existing historical planning and results stay compatible."""
from importlib import import_module

REGISTRY = {
    "land-change-v1": ("历史空间演变分析", "research"),
    "group-v7-market": ("土地市场与经济背景", "group_v7"),
    "rent-hotspots-v1": ("租金热点分析", "rent.workflow"),
    "group-v7-full": ("全流程研究", "group_v7"),
    "group-v7-rent": ("全组统一租金研究（v7）", "group_v7"),
}

def execute(plan, directory, emit):
    pipeline = plan.get("pipeline")
    if pipeline not in REGISTRY:
        raise ValueError(f"未知工作流：{pipeline}")
    import plan_meta
    problems = plan_meta.verify_plan_inputs(plan)
    if problems:
        raise ValueError("输入数据、模型或代码已变化，计划已失效：" + "；".join(problems))
    _, module = REGISTRY[pipeline]
    result=import_module(module).run_workflow(plan, directory, emit)
    if pipeline=="land-change-v1":
        from historical_maps_v3 import render_history_run
        from pathlib import Path
        import research as r
        folder=Path(directory)
        render_history_run(folder,folder,"dark")
        render_history_run(folder,folder/"light","light")
        # Existing calculation files and metadata are preserved.
        return result
    return result
