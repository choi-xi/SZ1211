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

    print("\n6) 请求不带起止年份（表单缺省）→ 不崩溃，年份由模型抽取")
    fake = FakeClient('{"start_year":2000,"end_year":2023,"region_id":"all","reason":"用户只说比较2000与2023"}')
    plan = planner.ai_plan("比较 2000 和 2023 年建设用地", None, None, "all", client=fake)
    check("不抛异常并采用模型年份", (plan["start_year"], plan["end_year"]) == (2000, 2023),
          f"{plan['start_year']}–{plan['end_year']}")
    check("不留多余回退警告", not any("回退" in w for w in plan["warnings"]), "warnings 干净")

    print("\n7) 请求不带年份且模型失败 → 按可选年份首末回退并留痕，不伪装 AI")
    fake = FakeClient(RuntimeError("network down"))
    plan = planner.ai_plan("随便看看变化", None, None, "all", client=fake)
    check("origin 为 fallback", plan["origin"] == "fallback_form", plan["origin"])
    check("回退到首末观测年", (plan["start_year"], plan["end_year"]) == (min(planner.r.YEARS), max(planner.r.YEARS)),
          f"{plan['start_year']}–{plan['end_year']}")
    check("写明回退原因", any("回退" in w for w in plan["warnings"]),
          next((w for w in plan["warnings"] if "回退" in w), ""))

    print("\n8) 租金参数建议必须通过 make_plan；失败明确回退")
    fake = FakeClient('{"datasets":["office"],"parameters":{"model":"standard","purpose":"formal"},'
                      '"reason":"用户要办公标准模板"}')
    plan = planner.ai_rent_plan("分析办公租金热点，标准模板", {"datasets": ["office"], "parameters": {}},
                                client=fake)
    check("标记为 AI 租金规划", plan["origin"] == "deepseek_rent_plan", plan["origin"])
    check("采用建议的集与参数", plan["datasets"] == ["office"] and
          plan["parameters"]["model"] == "standard", str((plan["datasets"], plan["parameters"].get("model"))))
    fake = FakeClient(RuntimeError("network down"))
    plan = planner.ai_rent_plan("分析办公租金", {"datasets": ["office"], "parameters": {"model": "standard"}},
                                client=fake)
    check("调用失败回退本地表单", plan["origin"] == "fallback_form" and plan["model"] is None,
          plan["origin"])
    check("回退留痕", any("未使用 AI" in w for w in plan["warnings"]),
          next((w for w in plan["warnings"] if "未使用 AI" in w), ""))

    print("\n9) 市场/全流程 AI 只能确认固定模板适用性")
    fake = FakeClient('{"supported":true,"theme":"light","reason":"全市年度市场",'
                      '"limitations":["仅全市年度"]}')
    plan = planner.ai_group_plan("分析深圳土地市场阶段", "group-v7-market", "dark", client=fake)
    check("AI 规划采用建议主题", plan["theme"] == "light", plan["theme"])
    check("固定模板参数不可被模型改写", plan["pipeline"] == "group-v7-market" and
          plan["parameters"]["scope"].startswith("全市年度统计"), str(plan["parameters"].get("scope"))[:20])
    fake = FakeClient('{"supported":false,"reason":"没有区级数据"}')
    try:
        planner.ai_group_plan("做区级土地市场迁移", "group-v7-market", "dark", client=fake)
        check("不适用请求被拒绝", False)
    except ValueError as e:
        check("不适用请求被拒绝", "区级" in str(e), str(e)[:50])

    print("\n10) 迁移建议仍由真实迁移校验")
    source_plan = planner.ai_plan("西部历史规划", 2000, 2023, "west", client=FakeClient(
        '{"start_year":2000,"end_year":2023,"region_id":"west","reason":"test"}'))
    source_job = {"run_id": "a" * 32, "state": "success", "plan": source_plan}
    fake = FakeClient('{"region_id":"east","reason":"迁移到东部"}')
    tp = planner.ai_transfer_plan(source_job, "把西部方案迁移到东部", "east", client=fake)
    check("历史迁移建议生效", tp["origin"] == "deepseek_transfer_plan" and
          tp["migration"]["differences"]["region_id"]["after"] == "east", tp["origin"])
    fake = FakeClient('{"pipeline":"rent-hotspots-v1","reason":"租金"}')
    route = planner.ai_route_task("分析租金热点", client=fake)
    check("任务路由只选注册工作流", route["pipeline"] == "rent-hotspots-v1" and
          route["origin"] == "deepseek_task_route", route["origin"])

    print("\n11) 无 Key 时 AI 入口明确拒绝，不伪装模型规划")
    from unittest.mock import patch
    with patch.object(planner, "llm_ready", return_value=False):
        for label, call in (
            ("历史 AI 规划", lambda: planner.ai_plan("2000到2023", 2000, 2023, "all")),
            ("租金 AI 规划", lambda: planner.ai_rent_plan("分析办公租金")),
            ("市场 AI 规划", lambda: planner.ai_group_plan("分析市场", "group-v7-market")),
            ("任务 AI 路由", lambda: planner.ai_route_task("分析租金")),
        ):
            try:
                call()
                check(f"{label}被拒绝", False)
            except ValueError as e:
                check(f"{label}被拒绝", "API_KEY" in str(e), str(e)[:60])

    print("\n" + ("全部通过" if not FAILED else f"有 {len(FAILED)} 项失败：{FAILED}"))
    return 0 if not FAILED else 1


if __name__ == "__main__":
    sys.exit(run())
