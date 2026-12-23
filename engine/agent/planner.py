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
import transfer_plan as tp                # noqa: E402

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
- 字段：
  * requested_start_year / requested_end_year：用户原话里实际说的年份（整数，没有就说 null）。
    即使该年份不可用也照抄原话，这一项用于把「你的替换」告知用户；
  * start_year / end_year：从可选年份里选的、程序实际会用的年份（整数）；
  * region_id：字符串；用户没说区域时用 "all"；
  * reason：一句话中文，说明为什么这样替换；
- 若用户给的年份不在可选列表里，选最近的观测年，并在 reason 里写明替换关系。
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

    years = list(r.YEARS)

    def _form_year(value, default: int) -> int:
        try:
            return int(value)
        except (TypeError, ValueError):
            return default

    missing_form_years = start_year is None or end_year is None
    fallback = {"start_year": _form_year(start_year, years[0]),
                "end_year": _form_year(end_year, years[-1])}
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
    if missing_form_years and not (extraction.get("start_year") and extraction.get("end_year")):
        notes.append(f"请求未提供起止年份且模型未给出，按可选年份首末（{years[0]}—{years[-1]}）回退")
    region = str(extraction.get("region_id") or region_id)
    if region not in r.REGIONS:
        notes.append(f"模型给出的区域 {region} 不在数据目录中，已改用 {region_id}")
        region = region_id

    plan = r.make_plan(s, e, region, origin=origin, question=question)
    plan["model"] = MODEL if origin == "deepseek_tool_plan" else None
    plan["extraction"] = {k: extraction.get(k) for k in
                          ("requested_start_year", "requested_end_year",
                           "start_year", "end_year", "region_id", "reason")}
    plan["warnings"] = list(plan.get("warnings", [])) + notes
    if extraction.get("reason"):
        plan["extraction_note"] = str(extraction["reason"])[:200]

    # 模型自己就把非法年份替换掉时，make_plan 不会再报修正，用户就看不到「原本问的是哪一年」。
    # 这里按模型回抄的原话年份补一条 corrections，保证「建议年份必须人工确认」这一步不被跳过。
    if origin == "deepseek_tool_plan":
        raw_s, raw_e = extraction.get("requested_start_year"), extraction.get("requested_end_year")
        reasons = str(extraction.get("reason") or "模型按最近观测年替换")
        added = []
        if isinstance(raw_s, int) and raw_s != plan["start_year"]:
            added.append({"requested": raw_s, "suggested": plan["start_year"],
                          "reason": f"原话年份无真实观测，模型替换为最近观测年；须人工确认。（{reasons}）"})
        if isinstance(raw_e, int) and raw_e != plan["end_year"]:
            added.append({"requested": raw_e, "suggested": plan["end_year"],
                          "reason": f"原话年份无真实观测，模型替换为最近观测年；须人工确认。（{reasons}）"})
        if added:
            existing = {(c["requested"], c["suggested"]) for c in plan.get("corrections", [])}
            plan["corrections"] = plan.get("corrections", []) + [
                c for c in added if (c["requested"], c["suggested"]) not in existing]
            req = plan.get("requested_years") or [plan["start_year"], plan["end_year"]]
            if isinstance(raw_s, int):
                req = [raw_s, req[1]]
            if isinstance(raw_e, int):
                req = [req[0], raw_e]
            plan["requested_years"] = req
    return plan


# ---------------------------------------------------------------------------
# WP4：结构化任务路由、租金参数建议、迁移建议
# ---------------------------------------------------------------------------

def _call_json(client, system: str, user: str) -> dict:
    resp = client.chat.completions.create(
        model=MODEL,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        temperature=0,
        extra_body={"thinking": {"type": "disabled"}},
    )
    return _parse_json(resp.choices[0].message.content)


def _need_ai_ready(client):
    if client is None and not llm_ready():
        raise ValueError("AI 模式需要配置 DEEPSEEK_API_KEY（环境变量或 engine/agent/.env）；"
                         "未配置时请改用本地确定性流程")


def _available_rent_datasets() -> dict:
    from rent import datasets
    out = {}
    for key in datasets.ADAPTER.keys():
        try:
            meta = datasets.inspect(key)["metadata"]
            out[key] = {"label": meta.get("label", key), "period": meta.get("period"),
                        "imported": bool(str(key).startswith("user_"))}
        except Exception:
            out[key] = {"label": key, "period": None, "imported": bool(str(key).startswith("user_"))}
    return out


def ai_route_task(question: str, client=None) -> dict:
    """结构化任务路由：只选已注册工作流，不生成参数、不执行。"""
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 路由需要研究任务描述（question）")
    _need_ai_ready(client)
    import workflows
    options = "；".join(f'"{key}"={label}' for key, (label, _) in workflows.REGISTRY.items())
    system = ("你是任务路由器。只输出 JSON：{\"pipeline\":\"可选工作流id\",\"reason\":\"一句话中文\","
              "\"needs_more_info\":false}。只能从以下工作流选择：" + options +
              "。用户只问已有成果或概念解释时，pipeline 可为 null。不要编造参数，不要声称已执行。")
    try:
        data = _call_json(client or _client(), system, question)
    except Exception as exc:  # noqa: BLE001
        return {"pipeline": None, "origin": "fallback_form", "model": None,
                "reason": f"模型调用失败（{type(exc).__name__}: {exc}），未使用 AI 路由"}
    pipeline = data.get("pipeline")
    if pipeline is not None and pipeline not in workflows.REGISTRY:
        return {"pipeline": None, "origin": "fallback_form", "model": None,
                "reason": f"模型给出的工作流 {pipeline!r} 不在注册表中，未采用"}
    return {"pipeline": pipeline, "origin": "deepseek_task_route", "model": MODEL,
            "reason": str(data.get("reason") or "")[:300],
            "needs_more_info": bool(data.get("needs_more_info"))}


def ai_rent_plan(question: str, fallback: dict | None = None, client=None) -> dict:
    """AI 只给受约束的租金参数建议，必须通过 rent.workflow.make_plan 的真实校验。

    模型/网络失败或建议未通过校验时，明确回退到调用方给出的本地表单参数，
    并在 warnings 写明「未使用 AI 建议」，不把回退伪装成 AI 规划。
    """
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 模式必须提供研究任务描述（question）")
    _need_ai_ready(client)
    from rent import workflow as rw
    from rent import datasets as rd

    fallback = fallback or {"datasets": ["all"], "parameters": {}}
    base_datasets = list(fallback.get("datasets") or ["all"])
    base_params = dict(fallback.get("parameters") or {})
    available = _available_rent_datasets()
    yaml_like = "\n".join(
        f'- "{k}": {v["label"]}（period={v["period"]}'
        + ("，用户导入，仅探索性" if v["imported"] else "") + "）"
        for k, v in available.items())
    system = f"""你是租金热点分析（Workflow B）的参数建议器。只输出一个 JSON 对象，不要解释、不要代码围栏。
可选数据集（只能从中选，且必须是已注册子集或 ["all"]）：
{yaml_like}
可选参数与默认值/范围：
- model: standard（标准研究模板，仅内置三类）/ custom（自定义模型，可分析导入数据）
- purpose: formal（仅内置且满足正式条件）/ exploratory
- region: {list(rw.CONFIG['regions'])}
- scale_m: {rw.CONFIG['scales_m']}
- min_n: {rw.CONFIG['limits']['min_n']}
- bandwidth_m: {rw.CONFIG['limits']['bandwidth_m']}
- weights: ["knn","distance"]
- radius_m: {rw.CONFIG['limits']['radius_m']}
- neighbors: {rw.CONFIG['limits']['neighbors']}
- permutations: {rw.CONFIG['limits']['permutations']}
- alpha: {rw.CONFIG['limits']['alpha']}
- seed: {rw.CONFIG['limits']['seed']}
- 默认值：{json.dumps(rw.CONFIG['defaults'], ensure_ascii=False)}
输出格式：
{{"datasets":["office"],"parameters":{{...}},"reason":"一句话中文说明依据"}}
规则：用户明确要直接计算时才考虑分析类工具；这里只出计划。用户提到区/街道级市场、固定 1020m 严格对象迁移等当前模型不支持的能力时，
不要编造参数绕过，填写 reason 说明限制。标准模板不能用于导入数据。"""
    try:
        data = _call_json(client or _client(), system, question)
    except Exception as exc:  # noqa: BLE001
        try:
            plan = rw.make_plan({"datasets": base_datasets, "parameters": base_params})
        except ValueError:
            raise
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"模型调用失败（{type(exc).__name__}: {exc}），本次使用本地表单参数，未使用 AI 规划"]
        return plan
    try:
        suggested = rw.make_plan({"datasets": data.get("datasets"), "parameters": data.get("parameters") or {}})
    except Exception as exc:  # noqa: BLE001
        plan = rw.make_plan({"datasets": base_datasets, "parameters": base_params})
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"AI 建议未通过真实 make_plan 校验（{exc}），本次使用本地表单参数，未使用 AI 建议"]
        return plan
    suggested["origin"] = "deepseek_rent_plan"
    suggested["model"] = MODEL
    suggested["extraction"] = {"datasets": data.get("datasets"),
                               "parameters": data.get("parameters"),
                               "reason": str(data.get("reason") or "")[:300]}
    return suggested


def ai_group_plan(question: str, pipeline: str, theme: str = "dark",
                  fallback_theme: str | None = None, client=None) -> dict:
    """市场/统一租金/全流程的 AI 辅助规划：模板固定，AI 只能确认适用性与主题。

    面板模板参数不交由模型改写；AI 判断不适用时明确拒绝，不绕过模型限制。
    """
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 模式必须提供研究任务描述（question）")
    _need_ai_ready(client)
    import group_v7
    if pipeline not in group_v7.PIPELINES:
        raise ValueError("未知研究模板")
    fallback_theme = fallback_theme if fallback_theme in ("dark", "light") else (theme if theme in ("dark", "light") else "dark")
    # 给模型的最小适用性说明，不包含未提供的接口。
    constraints = {
        "group-v7-market": "仅支持深圳全市年度土地市场统计（1999—2022）与经济背景；没有区级/地块级市场数据，不能做区级市场迁移；阶段分界年按期内最大同比确定，不做局部因果推断。",
        "group-v7-rent": "仅支持统一正式口径的三类租金（500米、KNN k=15、Gi*、BH、Moran）；不支持自定义导入数据。",
        "group-v7-full": "只组织当前已实现的历史、市场、统一租金子任务并生成综合分析交接清单；综合关系与人口模型由独立模块负责，不在本流程重算。",
    }
    system = ("你是研究计划审核助手。只输出 JSON："
              "{\"supported\":true|false,\"theme\":\"dark\"|\"light\",\"reason\":\"一句话中文\","
              "\"limitations\":[\"最多两条\"]}。"
              "只能从以下约束判断，不得声称已执行：\n" + constraints.get(pipeline, ""))
    try:
        data = _call_json(client or _client(), system, question)
    except Exception as exc:  # noqa: BLE001
        plan = group_v7.make_plan({"pipeline": pipeline, "theme": fallback_theme})
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"模型调用失败（{type(exc).__name__}: {exc}），本次使用本地固定模板，未使用 AI 规划"]
        return plan
    if data.get("supported") is False:
        raise ValueError("AI 判断当前请求超出该模板支持范围：" + str(data.get("reason") or "模型不支持该任务"))
    selected_theme = data.get("theme") if data.get("theme") in ("dark", "light") else fallback_theme
    plan = group_v7.make_plan({"pipeline": pipeline, "theme": selected_theme})
    plan["origin"] = "deepseek_group_plan"
    plan["model"] = MODEL
    plan["extraction"] = {"supported": True, "theme": selected_theme,
                          "reason": str(data.get("reason") or "")[:300],
                          "limitations": [str(x)[:300] for x in (data.get("limitations") or [])][:2]}
    plan["warnings"] = list(plan.get("warnings") or []) + plan["extraction"]["limitations"]
    return plan


def ai_rent_migration(source: dict, question: str, fallback: dict | None = None, client=None) -> dict:
    """租金迁移建议：AI 只建议 kind/target/mode，仍由 workflow.migration 校验。"""
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 迁移建议需要研究任务描述（question）")
    _need_ai_ready(client)
    from rent import workflow as rw
    old = (source or {}).get("plan") or {}
    standard = old.get("engine_signature") == "unified-standard"
    fallback = fallback or {}
    allowed = ("当前为自定义模型基准，可迁移 dataset / region / scale，mode 固定 strict。"
               if not standard else
               "当前为标准研究模板基准：只允许 dataset 维度的模板复用（template）；"
               "严格模式（strict）和 region/scale 迁移不可用，不要建议这些。")
    system = ("你是迁移计划建议器。只输出 JSON："
              "{\"kind\":\"dataset|region|scale\",\"target\":...,\"mode\":\"strict|template\",\"reason\":\"一句话\"}。"
              + allowed + " 不得声称已执行。")
    try:
        data = _call_json(client or _client(), system, question + "\n基准数据：" + str(old.get("datasets")))
    except Exception as exc:  # noqa: BLE001
        body = dict(fallback) if fallback else {}
        if not body.get("kind") or body.get("target") in (None, ""):
            raise ValueError(f"模型调用失败（{type(exc).__name__}: {exc}），且未提供本地迁移参数可回退")
        plan = rw.migration(source, body)
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"模型调用失败（{type(exc).__name__}: {exc}），本次使用表单迁移参数，未使用 AI 建议"]
        return plan
    try:
        plan = rw.migration(source, {"kind": data.get("kind"), "target": data.get("target"),
                                     "mode": data.get("mode")})
    except Exception as exc:  # noqa: BLE001
        body = dict(fallback) if fallback else {}
        if not body.get("kind") or body.get("target") in (None, ""):
            raise ValueError(f"AI 迁移建议未通过真实校验（{exc}），且未提供本地迁移参数可回退") from exc
        plan = rw.migration(source, body)
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"AI 迁移建议未通过真实校验（{exc}），本次使用表单迁移参数，未使用 AI 建议"]
        return plan
    plan["origin"] = "deepseek_rent_plan"
    plan["model"] = MODEL
    plan["extraction"] = {"kind": data.get("kind"), "target": data.get("target"),
                          "mode": data.get("mode"),
                          "reason": str(data.get("reason") or "")[:300]}
    return plan


def ai_transfer_plan(source: dict, question: str, fallback_region: str | None = None, client=None) -> dict:
    """历史区域迁移建议：AI 只能建议目标区域，仍由真实迁移计划校验。"""
    question = (question or "").strip()
    if not question:
        raise ValueError("AI 迁移建议需要研究任务描述（question）")
    _need_ai_ready(client)
    old = (source or {}).get("plan") or {}
    available = [k for k in r.REGIONS if k != old.get("region_id")]
    system = ("你是历史区域迁移建议器。只输出 JSON：{\"region_id\":\"可选区域id\",\"reason\":\"一句话\"}。"
              f"可选区域：{available}；基准区域：{old.get('region_id')}。不得声称已执行。")
    try:
        data = _call_json(client or _client(), system, question)
    except Exception as exc:  # noqa: BLE001
        if not fallback_region:
            raise ValueError(f"模型调用失败（{type(exc).__name__}: {exc}），且未提供目标区域可回退")
        plan = tp.make_transfer_plan(source, fallback_region)
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"模型调用失败（{type(exc).__name__}: {exc}），本次使用表单目标区域，未使用 AI 建议"]
        return plan
    try:
        plan = tp.make_transfer_plan(source, data.get("region_id"))
    except Exception as exc:  # noqa: BLE001
        if not fallback_region:
            raise ValueError(f"AI 迁移建议未通过真实校验（{exc}），且未提供目标区域可回退") from exc
        plan = tp.make_transfer_plan(source, fallback_region)
        plan["origin"] = "fallback_form"
        plan["model"] = None
        plan["warnings"] = list(plan.get("warnings") or []) + [
            f"AI 迁移建议未通过真实校验（{exc}），本次使用表单目标区域，未使用 AI 建议"]
        return plan
    plan["origin"] = "deepseek_transfer_plan"
    plan["model"] = MODEL
    plan["extraction"] = {"region_id": data.get("region_id"),
                          "reason": str(data.get("reason") or "")[:300]}
    return plan
