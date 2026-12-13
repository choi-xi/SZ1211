# -*- coding: utf-8 -*-
"""planner 的离线自测：用假模型客户端验证抽取 → 校验 → 修正的链路。

跑法（仓库根目录）：
    python engine/agent/test_planner.py

为什么用假客户端：真实调用需要 API key 且会花钱、结果不稳定；
这里要验证的是「模型给什么参数，后端怎么校验和修正」，与模型质量无关。
"""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

HERE = Path(__file__).resolve().parent
for p in (HERE.parent, HERE):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

import planner  # noqa: E402

FAILED: list[str] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"  [{'PASS' if ok else 'FAIL'}] {label}{'：' + detail if detail else ''}")
    if not ok:
        FAILED.append(label)


class FakeClient:
    """模仿 openai 客户端的最小接口：chat.completions.create(...).choices[0].message.content"""

    def __init__(self, content: str | Exception):
        self._content = content
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        if isinstance(self._content, Exception):
            raise self._content
        msg = SimpleNamespace(content=self._content)
        return SimpleNamespace(choices=[SimpleNamespace(message=msg)])


def run() -> int:
    print("1) 正常抽取")
    fake = FakeClient('{"start_year":2000,"end_year":2023,"region_id":"west","reason":"用户问西部样区"}')
    plan = planner.ai_plan("看看西部 2000 到 2023 年的变化", 1980, 2023, "all", client=fake)
    check("标记为模型规划", plan["origin"] == "deepseek_tool_plan", plan["origin"])
    check("带回模型名", plan["model"] == planner.MODEL, str(plan["model"]))
    check("采用了抽取的年份与区域",
          (plan["start_year"], plan["end_year"], plan["region_id"]) == (2000, 2023, "west"),
          f"{plan['start_year']}–{plan['end_year']} {plan['region_id']}")
    check("保留抽取理由", bool(plan.get("extraction_note")), plan.get("extraction_note", ""))

    print("\n2) 模型给不存在的年份 2011 → 必须修正为真实观测年并要人工确认")
    fake = FakeClient('{"start_year":2011,"end_year":2023,"region_id":"all","reason":"用户说2011"}')
    plan = planner.ai_plan("2011 到 2023 年建设用地变化", 2000, 2023, "all", client=fake)
    check("起始年被修正", plan["start_year"] == 2010, str(plan["start_year"]))
    check("保留原始请求年份", plan["requested_years"] == [2011, 2023], str(plan["requested_years"]))
    check("给出修正理由", bool(plan["corrections"]),
          str(plan["corrections"][0]["requested"]) + "→" + str(plan["corrections"][0]["suggested"]))

    print("\n2b) 模型自己就把 2011 换成 2010 → 仍必须让用户看到原年份并要求确认")
    fake = FakeClient('{"requested_start_year":2011,"requested_end_year":2023,'
                      '"start_year":2010,"end_year":2023,"region_id":"west",'
                      '"reason":"2011不在可选年份中，替换为最近的较小年份2010"}')
    plan = planner.ai_plan("2011 到 2023 年西部变化", 2000, 2023, "all", client=fake)
    check("计划采用 2010", plan["start_year"] == 2010, str(plan["start_year"]))
    check("仍记录用户原话年份", plan["requested_years"] == [2011, 2023], str(plan["requested_years"]))
    check("生成修正建议（前端会渲染成「2011 → 建议 2010」）",
          any(c["requested"] == 2011 and c["suggested"] == 2010 for c in plan["corrections"]),
          str(plan["corrections"]))

    print("\n3) 模型给了不存在的区域 → 回退到表单区域并说明")
    fake = FakeClient('{"start_year":2000,"end_year":2023,"region_id":"福田区"}')
    plan = planner.ai_plan("福田区变化", 2000, 2023, "all", client=fake)
    check("区域回退为 all", plan["region_id"] == "all", plan["region_id"])
    check("有说明", any("区域" in w for w in plan["warnings"]), "warnings 已记录")

    print("\n4) 模型调用失败 → 不得伪装成 AI 规划")
    fake = FakeClient(RuntimeError("401 Unauthorized"))
    plan = planner.ai_plan("随便问问", 2000, 2023, "all", client=fake)
    check("origin 标记为 fallback", plan["origin"] == "fallback_form", plan["origin"])
    check("model 为空", plan["model"] is None, str(plan["model"]))
    check("警告写明原因", any("未使用 AI 规划" in w for w in plan["warnings"]),
          next((w for w in plan["warnings"] if "未使用 AI" in w), ""))

    print("\n5) 没有任务描述 → 直接拒绝")
    try:
        planner.ai_plan("   ", 2000, 2023, "all", client=FakeClient("{}"))
        check("空任务被拒绝", False)
    except ValueError as e:
        check("空任务被拒绝", "question" in str(e), str(e))

    print("\n" + ("全部通过" if not FAILED else f"有 {len(FAILED)} 项失败：{FAILED}"))
    return 0 if not FAILED else 1


if __name__ == "__main__":
    sys.exit(run())
