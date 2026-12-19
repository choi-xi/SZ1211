"""Common execution registry. Existing historical planning and results stay compatible."""
from importlib import import_module

REGISTRY = {
    "land-change-v1": ("历史空间演变分析", "research"),
    "rent-hotspots-v1": ("租金热点分析", "rent.workflow"),
}

def execute(plan, directory, emit):
    pipeline = plan.get("pipeline")
    if pipeline not in REGISTRY:
        raise ValueError(f"未知工作流：{pipeline}")
    _, module = REGISTRY[pipeline]
    return import_module(module).run_workflow(plan, directory, emit)
