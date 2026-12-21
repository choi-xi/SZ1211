# -*- coding: utf-8 -*-
"""6 号 Agent 主循环：自然语言任务 → DeepSeek 解析 → 调本地工具 → 回填 → 出结论。

跑法（在仓库根目录）：
    PowerShell:  $env:DEEPSEEK_API_KEY="sk-xxx"
    python engine/agent/mini_agent.py                 # 交互模式
    python engine/agent/mini_agent.py "2000到2023建设用地变化"   # 单次
    python engine/agent/mini_agent.py --dry-run       # 不联网，验证工具链路

设计要点见文末注释。数字全部来自工具返回值，模型只做「选什么工具 + 怎么组织」。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

from tools import TOOLS, dispatch

MODEL = os.environ.get("DS_MODEL", "deepseek-v4-flash")
BASE_URL = "https://api.deepseek.com"
MAX_ROUNDS = 8

# 不带参数运行时用的任务。改这一行就能改默认行为。
DEFAULT_TASK = "比较 2000 年和 2023 年深圳建设用地变化，并说明新增建设用地主要来自哪些地类"

SYSTEM_PROMPT = """你是「深圳城市功能空间格局与历史演变」研究的数据分析助手。按以下规则工作：

1. 凡是需要数据事实，必须调用工具获取；不允许凭记忆、常识或猜测给出数字。
2. 先根据需求选择工具分类：
   - 租金空间分布：先看数据位置（list_datasets），再看表结构（inspect_table），确认字段可用后再做网格聚合（grid_median）。
   - 城市历史与宏观分析：先查数据目录（get_data_catalog），再按需调用宏观经济（analyze_economy）、土地市场金额（analyze_land_revenue）、建设用地演变（analyze_land_evolution）、用地对比（compare_landuse）与历史事件（get_history_events）。
   - 地类转移与重心：transition_matrix 看新增建设用地的来源地类；centroid_trajectory 看建设用地几何重心轨迹；land_market_stages 看出让金的两阶段描述。
3. 年份只能用真实观测年：1980, 1990, 1995, 2000, 2005, 2008, 2010, 2013, 2015, 2018, 2020, 2023。用户给了 2011 这类年份时，工具会报错并给可用年份，照它给的建议年重试，不要插值。
4. 一次只做当前必要的一步，拿到结果再决定下一步。
5. 工具返回 ok=false 时，读 summary 里的错误信息，换参数或换工具重试一次；不要原样重复调用。
6. 最终用中文回答，写清三件事：用了哪些工具、关键数值是多少、结论的边界与注意事项（warnings）。
7. 建设用地重心不是租金中心；单期不同年份的中心差异不能论证时间迁移；不同类型租金单位可能不同。这些边界必须写进结论。
8. 数据不足就直接说不足，不要编造。
9. 先查证再规划：不确定数据是否存在、字段、口径或可用模型时，先用 list_datasets / get_data_catalog / rent_inspect 查证，再谈方案。
10. 研究类问题先出计划：需要跑工作流时，调用计划类工具（land_plan / rent_plan / rent_migration）生成计划，把计划卡片交给用户，
    并说明「计划待确认，请到『连续执行』核对后确认执行」。你不能确认或执行计划，也不要声称已经执行或编造结果数字。
11. 解释结果必须基于真实运行：用户要解读某次运行时，先用 run_result(run_id) 取回真实统计与产物再解释；
    回答里写出 run_id，所有数字来自工具返回。运行不存在或未成功时如实说明，不要用计划参数代替结果。
12. 计划类工具只出计划；分析类工具（compare_landuse、transition_matrix、centroid_trajectory、grid_median 等）会真实计算，
    仅在用户明确要求直接计算或需要补充证据时使用，并在回答里写明这是即时计算、不是已确认的计划运行。
13. 土地市场口径：金额是全市年度名义研究整理值（非官方财政收入），2013 只是按最大年度同比得到的探索性候选节点，
    不是统计显著断点；不得据此做局部因果推断或区级/地块级归因。
14. 综合分析边界：get_group_results 只查询已有且审核登记的成果，不触发新计算；全流程只组织当前已实现的子任务，
    不要把它说成已完成综合关系或人口模型计算。
15. 数据与失败边界：用户原始上传数据不默认发送外部模型，只传必要元数据与摘要；不输出或猜测任何密钥；
    模型/网络失败时明确说明本地回退与未使用 AI 的事实，不伪造成功；未经用户再次确认不重新计算。"""


def _load_key() -> str | None:
    """先读环境变量，再读本目录下的 .env（每行一个 KEY=VALUE）。"""
    key = os.environ.get("DEEPSEEK_API_KEY")
    if key:
        return key.strip()
    env_file = Path(__file__).with_name(".env")
    if env_file.exists():
        # utf-8-sig：PowerShell 写出的文件可能带 BOM，普通 utf-8 读出来键名会带 \ufeff
        for line in env_file.read_text(encoding="utf-8-sig").splitlines():
            line = line.strip().lstrip("\ufeff")
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            if k.strip() == "DEEPSEEK_API_KEY":
                return v.strip().strip('"').strip("'")
    return None


def _client():
    key = _load_key()
    if not key:
        sys.exit("未找到 DEEPSEEK_API_KEY（设环境变量，或在本目录 .env 里写一行）")
    try:
        from openai import OpenAI          # 延迟导入：dry-run 不需要装 openai
    except ImportError as e:
        sys.exit(f"导入 openai 失败（{e}）\n"
                 f"用这个解释器装：{sys.executable} -m pip install -r config/agent_requirements.txt")
    return OpenAI(api_key=key, base_url=BASE_URL, timeout=60.0, max_retries=1)


def llm_available() -> bool:
    """给接口层判断「能不能走模型」用：有 key 且 openai 装得上，才算可用。"""
    if not _load_key():
        return False
    try:
        import openai  # noqa: F401
    except ImportError:
        return False
    return True


def _dry_run_message(round_no: int):
    """模拟模型的第一轮规划：先查数据目录，再跑一次真实的两期对比。"""
    if round_no == 1:
        return {
            "role": "assistant",
            "content": None,
            "tool_calls": [{
                "id": "call_demo_1", "type": "function",
                "function": {"name": "get_data_catalog", "arguments": "{}"},
            }],
        }
    if round_no == 2:
        return {
            "role": "assistant",
            "content": None,
            "tool_calls": [{
                "id": "call_demo_2", "type": "function",
                "function": {"name": "compare_landuse", "arguments": json.dumps(
                    {"start_year": 2000, "end_year": 2023})},
            }],
        }
    return {"role": "assistant",
            "content": "（dry-run）以上是模型在真实调用时会收到的 JSON。接上 API 后，这一轮由模型生成结论。",
            "tool_calls": None}


def _ask(client, messages):
    resp = client.chat.completions.create(
        model=MODEL,
        messages=messages,
        tools=TOOLS,
        tool_choice="auto",
        temperature=0.2,
        extra_body={"thinking": {"type": "disabled"}},   # 关思考模式：函数调用更稳、更快
    )
    return resp.choices[0].message.model_dump()


def run_events(task: str, dry_run: bool = False, verbose: bool = True,
               history: list | None = None, client=None, *, before_tool=None, include_data=False):
    """一次完整闭环，把过程逐步 yield 出来，供网页端做流式展示。

    事件类型：tool_call / tool_result / answer
    """
    if not dry_run and client is None:
        client = _client()
    # history 不为空说明在多轮对话里，沿用同一个 messages 列表（模型靠它记住上文）
    messages = history if history is not None else [{"role": "system", "content": SYSTEM_PROMPT}]
    messages.append({"role": "user", "content": task})

    for rnd in range(1, MAX_ROUNDS + 1):
        msg = _dry_run_message(rnd) if dry_run else _ask(client, messages)
        calls = msg.get("tool_calls") or []

        if not calls:
            if history is not None and include_data:
                messages.append({"role": "assistant", "content": msg.get("content") or ""})
            yield {"type": "answer", "text": msg.get("content") or ""}
            return

        # 关键：assistant 这条消息必须原样放回 messages，否则下一轮会 400
        messages.append({k: msg[k] for k in ("role", "content", "tool_calls", "reasoning_content")
                         if msg.get(k) is not None})

        for call in calls:
            name = call["function"]["name"]
            raw = call["function"].get("arguments") or "{}"
            try:
                args = json.loads(raw)
            except json.JSONDecodeError:
                args = {}
            if before_tool is not None:
                args = before_tool(name, args)
            yield {"type": "tool_call", "round": rnd, "name": name, "args": args, "call_id": call["id"]}
            if verbose:
                print(f"[{rnd}] 调用 {name}({json.dumps(args, ensure_ascii=False)})")

            import time
            started = time.perf_counter()
            result = dispatch(name, args)
            event = {"type": "tool_result", "round": rnd, "name": name, "call_id": call["id"],
                     "ok": bool(result.get("ok")), "summary": result.get("summary") or "",
                     "artifacts": result.get("artifacts") or [],
                     "elapsed_ms": round((time.perf_counter() - started) * 1000, 2)}
            if include_data:
                event.update(data=result.get("data") or {}, warnings=result.get("warnings") or [], args=args)
            yield event
            if verbose:
                print(f"     → {'OK' if result.get('ok') else 'FAIL'}：{result.get('summary')}")

            # 工具结果必须是字符串，并且带 tool_call_id 才能对上号；
            # 发送给模型前再次脱敏，避免异常信息里意外出现的密钥。
            content = json.dumps(result, ensure_ascii=False)
            content = re.sub(r"sk-[A-Za-z0-9_-]{8,}", "sk-[hidden]", content)
            messages.append({
                "role": "tool",
                "tool_call_id": call["id"],
                "content": content,
            })

    yield {"type": "answer",
           "text": f"超过 {MAX_ROUNDS} 轮仍未收敛，已中止（通常是任务太笼统，拆小一点再问）。"}


def run(task: str, dry_run: bool = False, verbose: bool = True,
        history: list | None = None, client=None) -> str:
    """命令行用的薄封装：吃掉事件流，只返回最终文字。"""
    answer = ""
    for ev in run_events(task, dry_run=dry_run, verbose=verbose, history=history, client=client):
        if ev["type"] == "answer":
            answer = ev["text"]
    return answer


def _friendly(e: Exception) -> str:
    """把常见的失败翻译成一句人话，而不是抛一大段栈。"""
    msg = str(e)
    if "401" in msg or "Authentication" in msg:
        return "API 返回 401：key 无效或没配好。"
    if "402" in msg or "Insufficient" in msg:
        return "API 返回 402：账户余额不足。"
    if "output_buffer_limit" in msg:
        return '解压库版本过旧。执行：pip install -U "brotlicffi>=1.2.0"'
    return f"{type(e).__name__}: {msg}"


def repl(verbose: bool = True) -> None:
    """交互模式：一行一行问，上下文在会话内保留。"""
    print("=" * 58)
    print("交互模式：直接输入你的分析需求，回车即执行。")
    print("  /help 看能问什么    /reset 清空上下文    /exit 退出")
    print("=" * 58)

    try:
        client = _client()                 # 只建一次，不用每轮都读环境变量
    except SystemExit as e:
        print(f"\n{e}")
        return

    history = [{"role": "system", "content": SYSTEM_PROMPT}]
    while True:
        try:
            task = input("\n你> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\n已退出。")
            return
        if not task:
            continue
        if task in {"/exit", "/quit", "exit", "quit"}:
            print("已退出。")
            return
        if task == "/reset":
            history = [{"role": "system", "content": SYSTEM_PROMPT}]
            print("（上下文已清空，下一句重新开始）")
            continue
        if task == "/help":
            print("可以这样问：\n"
                  "  · 深圳 1980 到 2023 年 GDP 和人口变化趋势\n"
                  "  · 比较 2000 年和 2023 年深圳建设用地变化\n"
                  "  · 新增建设用地主要来自哪些地类\n"
                  "  · 建设用地重心这些年往哪个方向移动\n"
                  "  · 查查 2000 到 2010 年深圳有什么城市规划与重大事件\n"
                  "  · 住宅租金按 500 米网格看高租金集中在哪（需先配 SZ_DATA_DIR）\n"
                  "现有工具：" + " / ".join(t["function"]["name"] for t in TOOLS))
            continue
        try:
            answer = run(task, verbose=verbose, history=history, client=client)
        except Exception as e:              # noqa: BLE001
            print(f"[出错] {_friendly(e)}")
            continue
        print("\n助手> " + answer)


def main():
    ap = argparse.ArgumentParser(description="6 号 Agent（Python 直连 DeepSeek）。不带参数进入交互模式。")
    ap.add_argument("task", nargs="?", default=None, help="一句话任务，直接单次执行；不填则进入交互模式")
    ap.add_argument("--dry-run", action="store_true", help="不联网，用预设任务验证工具链路")
    ap.add_argument("--quiet", action="store_true", help="不打印每轮工具调用")
    a = ap.parse_args()

    if a.task is None and not a.dry_run:
        repl(verbose=not a.quiet)
        return

    task = a.task or DEFAULT_TASK
    print(f"[任务] {task}\n")
    try:
        answer = run(task, dry_run=a.dry_run, verbose=not a.quiet)
    except Exception as e:                  # noqa: BLE001
        sys.exit(_friendly(e))
    print("\n===== 最终回答 =====")
    print(answer)


if __name__ == "__main__":
    main()

# ---------------------------------------------------------------------------
# 为什么这样写（对应报告 4.3 的「一个循环 + 一组工具」）：
# 1. 模型只负责「理解任务 + 决定下一步调什么」，算数全部落在 Python 里 —— 这是可信的前提。
# 2. 每轮都把 assistant(tool_calls) 和 tool(结果) 成对写回 messages，模型才知道自己调过什么。
# 3. 工具失败也返回结构化的 ok=false，模型能读到原因并自我修正，而不是整个流程崩掉。
# 4. MAX_ROUNDS 是硬闸门：没有它，参数写错时会无限循环、白烧 token。
# 5. 想加分析能力，只需在 tools.py 里加函数 + 在 TOOLS 里加 schema，loop 一行都不用改。
# ---------------------------------------------------------------------------
