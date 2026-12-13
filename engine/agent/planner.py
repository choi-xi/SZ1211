# -*- coding: utf-8 -*-
"""AI 规划：让模型从自然语言任务里抽取结构化参数，再交给确定性规划器校验。

为什么这样分层（而不是让模型直接算）：
- 模型只做「理解 + 抽取」，年份与区域必须落在真实取值域内；
- 真正的计划、修正建议、执行步骤仍由 research.make_plan 产出，可复现、可审计；
- 模型抽取出错时回退到表单参数，并在 warnings 里写明「本次未使用模型」，
  绝不把回退包装成 AI 规划（这正是 README 反复强调的边界）。

对应大屏 app.js 的两个字段：
- plan.origin === "deepseek_tool_plan" → 前端显示「DeepSeek 规划 / 模型名」
- 其他 origin → 显示「本地确定性规划」
"""

from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

ENGINE = Path(__file__).resolve().parents[1]
AGENT_DIR = Path(__file__).resolve().parent
for _p in (ENGINE, AGENT_DIR):
    if str(_p) not in sys.path:
        sys.path.insert(0, str(_p))

import research as r                      # noqa: E402

MODEL = os.environ.get("DS_MODEL", "deepseek-v4-flash")
BASE_URL = "https://api.deepseek.com"
TIMEOUT_S = 30


def _key() -> str | None:
    if os.environ.get("DEEPSEEK_API_KEY"):
        return os.environ["DEEPSEEK_API_KEY"].strip()
    env = AGENT_DIR / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip().lstrip("\ufeff")
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                if k.strip() == "DEEPSEEK_API_KEY":
                    return v.strip().strip('"').strip("'")
    return None


def llm_ready() -> bool:
    """能真正调用模型才算可用：有 key 且 openai 可导入。"""
    if not _key():
        return False
    try:
        import openai  # noqa: F401
    except ImportError:
        return False
    return True


def _client():
    from openai import OpenAI
    return OpenAI(api_key=_key(), base_url=BASE_URL, timeout=TIMEOUT_S)


SYSTEM_PROMPT = """你是一个参数抽取器，只做一件事：把用户的研究任务翻译成结构化参数。

可选年份（必须从中选，不要编造）：{years}
可选区域：{regions}

输出要求：
- 只输出一个 JSON 对象，不要任何解释、不要 markdown 代码围栏；
- 字段：start_year（整数）、end_year（整数）、region_id（字符串）、reason（一句话，中文）；
- 用户没提年份时，用 {default_start} 和 {default_end}；
- 用户没说区域时用 "all"；
- 若用户给的年份不在可选列表里，选最近的较小年份作为 start_year、最近的较大年份作为 end_year，
  并在 reason 里写明替换关系。
"""


def _build_prompt(question: str, fallback: dict) -> str:
    regions = "；".join(f'"{k}"={v["label"]}（{v["description"]}）' for k, v in r.REGIONS.items())
    return SYSTEM_PROMPT.format(
        years=list(r.YEARS), regions=regions,
        default_start=fallback["start_year"], default_end=fallback["end_year"])


def _parse_json(text: str) -> dict:
    """容错解析：模型偶尔会带代码围栏或多余说明。"""
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?|```$", "", text, flags=re.M).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", text, flags=re.S)
        if not m:
            raise ValueError(f"模型没有返回 JSON：{text[:160]}")
        return json.loads(m.group(0))


def ai_plan(question: str, start_year: int, end_year: int, region_id: str = "all",
            client=None) -> dict:
    """返回可直接交给前端确认的 plan，字段与 research.make_plan 一致，额外带 model/extraction。"""
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 模式必须提供研究任务描述（question）")
    if client is None and not llm_ready():
        # 没配 key 就直接拒绝，而不是静默降级成「用表单参数」——
        # 否则用户会以为自己在用 AI，实际是本地参数，属于伪装。
        raise ValueError("AI 模式需要配置 DEEPSEEK_API_KEY（环境变量或 engine/agent/.env）；"
                         "未配置时请改用本地确定性流程")

    fallback = {"start_year": int(start_year), "end_year": int(end_year)}
    notes: list[str] = []
    extraction: dict = {}
    origin = "deepseek_tool_plan"

    try:
        cli = client or _client()
        resp = cli.chat.completions.create(
            model=MODEL,
            messages=[{"role": "system", "content": _build_prompt(question, fallback)},
                      {"role": "user", "content": question}],
            temperature=0,
            extra_body={"thinking": {"type": "disabled"}},
        )
        extraction = _parse_json(resp.choices[0].message.content)
    except Exception as exc:                      # noqa: BLE001
        # 失败不伪装成 AI 规划：改用表单参数，并明确记录原因
        extraction = {}
        origin = "fallback_form"
        notes.append(f"模型抽取失败（{type(exc).__name__}: {exc}），本次使用表单参数，未使用 AI 规划")

    def _int(key: str, default: int) -> int:
        try:
            return int(extraction.get(key, default))
        except (TypeError, ValueError):
            return default

    s = _int("start_year", fallback["start_year"])
    e = _int("end_year", fallback["end_year"])
    region = str(extraction.get("region_id") or region_id)
    if region not in r.REGIONS:
        notes.append(f"模型给出的区域 {region} 不在数据目录中，已改用 {region_id}")
        region = region_id

    plan = r.make_plan(s, e, region, origin=origin, question=question)
    plan["model"] = MODEL if origin == "deepseek_tool_plan" else None
    plan["extraction"] = {k: extraction.get(k) for k in ("start_year", "end_year", "region_id", "reason")}
    plan["warnings"] = list(plan.get("warnings", [])) + notes
    if extraction.get("reason"):
        plan["extraction_note"] = str(extraction["reason"])[:200]
    return plan
