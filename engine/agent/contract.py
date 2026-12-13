# -*- coding: utf-8 -*-
"""接口契约：所有人交付的分析函数都按这一份写，agent 才能不改一行地接上。

交给组员时只需说三句话：
1. 函数签名固定为 (dataset: str, **params) → dict，不要 *args，不要交互输入；
2. 返回值必须用 ok() / fail() 造，不许自己拼字典；
3. 函数上不加 try/except，异常交给 guard 统一兜。

自己写完，跑一下 python contract.py 自检，通过才算交付。
"""

from __future__ import annotations

import json
from pathlib import Path

REQUIRED_KEYS = ("ok", "summary", "data", "artifacts", "warnings")


def ok(summary: str, data: dict | None = None,
       artifacts: list[str] | None = None, warnings: list[str] | None = None) -> dict:
    """成功返回。summary 是给人看的一句话结论，data 是给模型看的结构化结果。"""
    return {"ok": True, "summary": summary, "data": data or {},
            "artifacts": artifacts or [], "warnings": warnings or []}


def fail(summary: str, data: dict | None = None) -> dict:
    """失败返回。summary 要写清“为什么失败 + 模型下一步可以怎么改”，它会照着读。"""
    return {"ok": False, "summary": summary, "data": data or {},
            "artifacts": [], "warnings": []}


def check(result) -> dict:
    """校验返回值合同。不合格直接报错，避免带病函数混进 agent。"""
    if not isinstance(result, dict):
        raise TypeError(f"返回值必须是 dict，实际是 {type(result).__name__}")
    missing = [k for k in REQUIRED_KEYS if k not in result]
    if missing:
        raise ValueError(f"缺少必需字段 {missing}，用 ok()/fail() 构造返回值")
    if not isinstance(result["summary"], str) or not result["summary"].strip():
        raise ValueError("summary 必须是非空字符串")
    if not isinstance(result["data"], dict):
        raise ValueError("data 必须是 dict")
    if not isinstance(result["artifacts"], list):
        raise ValueError("artifacts 必须是 list（图/表的相对路径）")
    for p in result["artifacts"]:
        if not Path(p).exists():
            raise FileNotFoundError(f"artifacts 里写的文件不存在：{p}")
    json.dumps(result, ensure_ascii=False)   # 必须能被 agent 直接序列化回填给模型
    return result


def guard(fn):
    """把任何异常转成 fail()。agent 的循环不能因为一个函数报错就整体崩掉。"""
    def wrapper(**kwargs):
        try:
            return check(fn(**kwargs))
        except Exception as e:  # noqa: BLE001
            return fail(f"{fn.__name__} 执行失败：{type(e).__name__}: {e}")
    wrapper.__name__ = getattr(fn, "__name__", "tool")
    wrapper.__doc__ = getattr(fn, "__doc__", "")
    return wrapper


def self_test(fn, **sample_kwargs) -> str:
    """交付前自检：结构对不对、能不能序列化、异常有没有被兜住。"""
    r = fn(**sample_kwargs)
    check(r)
    bad = fn(**{"dataset": "__不存在的__"})       # 故意传错，应当返回 ok=False 而不是抛异常
    assert bad["ok"] is False, "传错参数时应当返回 fail()，不要抛异常"
    return f"✓ {fn.__name__} 通过：ok={r['ok']}，data 键={list(r['data'])[:6]}"


if __name__ == "__main__":
    @guard
    def demo(dataset: str = "residential", **params):
        """样例函数，说明一个合格的工具长什么样。"""
        if dataset != "residential":
            return fail(f"不认识的数据集 {dataset}", {"supported": ["residential"]})
        return ok(f"{dataset}：假数据 {params.get('n', 10)} 行", {"rows": params.get("n", 10)})

    print(self_test(demo, dataset="residential"))
