"""Planning, execution and one-parameter migrations for Workflow B."""
from collections import Counter, defaultdict
from pathlib import Path
from time import perf_counter
import uuid

import numpy as np
import research

from . import datasets, model, export, standard

CONFIG = datasets.CONFIG
PIPELINE = "rent-hotspots-v1"
STANDARD_STEPS = ("read_rent", "grid_rent", "kde_rent", "gi_rent", "check_rent", "export_rent")
ENGINE_VERSION = datasets.digest(datasets.CONFIG_PATH.read_bytes()+b"".join(
    p.read_bytes() for p in sorted(Path(__file__).parent.glob("*.py"))))[:16]
STEPS = {
    "read_rent": "读取、标准化与投影",
    "assess_rent": "评估格网覆盖和可检验性",
    "grid_rent": "固定米制格网与描述统计",
    "kde_rent": "租金加权核密度",
    "gi_rent": "格级 Gi* 与显著性校正",
    "check_rent": "核查样本守恒、格网和显著性",
    "export_rent": "生成图件与成果清单",
}
WARNINGS = [
    "从专题研究点位开始。各类样本口径不同，商铺位置中位数、办公挂牌和住宅小区报价不能直接等同。",
    "分析范围为统一经纬度窗口投影后的米制包络。西、东样区按 UTM 东坐标切分，区名沿用数据属性；窗口与规则样区不等于行政边界。",
    "自定义分析参数下，KDE 使用等权样本和网格化高斯卷积，表示样本密度，不代表高租金热点；边缘未校正。",
    "自定义分析参数下，Gi* 使用格网中位数、含自身的二元权重、条件置换双侧检验；BH 在每类、每次运行的可检验格中校正，分辨率和多重比较会影响检出。",
    "三类分别为 2023、2024、2025 年的单期数据。迁移对照不能解释为同一对象的时间变化。",
]


def validate(params):
    if not isinstance(params, dict) or set(params)-set(CONFIG["defaults"]):
        raise ValueError("参数必须是对象，且字段在租金模型配置中")
    p = CONFIG["defaults"] | params
    if p.get("model") not in ("standard", "custom"):
        raise ValueError("无效的分析模型")
    if type(p["scale_m"]) is not int or p["scale_m"] not in CONFIG["scales_m"]:
        raise ValueError("格网只支持 250、500、1000 米")
    if not isinstance(p["region"], str) or p["region"] not in CONFIG["regions"]:
        raise ValueError("未知租金研究区域")
    if p["weights"] not in ("distance","knn") or p["purpose"] not in ("exploratory","formal"):
        raise ValueError("无效空间权重或分析用途")
    for key,(low,high) in CONFIG["limits"].items():
        value=p[key]
        if not (datasets.number(value) if key=="alpha" else type(value) is int) or not low<=value<=high:
            raise ValueError(f"{key} 超出允许范围 [{low}, {high}]")
    return p


def available_input(data, purpose):
    issues = data.quality["issues"]
    if issues:
        raise ValueError("；".join(issues))
    if purpose=="formal" and not data.quality["formal_ready"]:
        raise ValueError(f'{data.metadata["label"]}尚未满足正式分析审核条件。当前仅可执行探索性分析。')


def make_plan(request):
    selected = request.get("datasets")
    registered = datasets.ADAPTER.keys()
    if selected == ["all"]:
        selected = list(CONFIG["datasets"])
    if (not isinstance(selected,list) or not selected or len(selected)>12 or
            any(not isinstance(key,str) or key not in registered for key in selected) or
            len(set(selected))!=len(selected)):
        raise ValueError("请选择合法的内置或已导入租金数据集")
    p=validate(request.get("parameters",{}))
    if p["model"]=="standard":
        if not all(k in standard.KINDS for k in selected):
            raise ValueError("标准研究参数仅支持内置的三类标准化租金数据；自定义数据请使用自定义分析参数")
        sources=[standard.source(k) for k in selected]
        return {"plan_id":uuid.uuid4().hex,"pipeline":PIPELINE,"engine_signature":"unified-standard",
                "parameters":p,"datasets":selected,"sources":sources,"steps":list(STANDARD_STEPS),
                "grid_reference":{"crs":"EPSG:32650","origin_m":[0,0]},
                "warnings":["标准研究参数：500 米格网、KNN k=15 含自身、双侧正态 + BH 校正、租金百分位加权核密度；与统一研究逐格一致。"],
                "approval_required":True}
    sources=[]
    for key in selected:
        data=datasets.ADAPTER.read(key)
        available_input(data,p["purpose"])
        sources.append({"metadata":data.metadata,"quality":data.quality})
    return {"plan_id":uuid.uuid4().hex,"pipeline":PIPELINE,"engine_signature":ENGINE_VERSION,
            "parameters":p,"datasets":selected,"sources":sources,"steps":list(STEPS),
            "grid_reference":{"crs":CONFIG["projection"],"origin_m":CONFIG["origin_m"]},
            "warnings":(WARNINGS if all(k in CONFIG["datasets"] for k in selected) else WARNINGS[1:4]+["用户导入数据仅限探索性分析，样本定义及观测时期见数据登记信息。"]),"approval_required":True}


STANDARD_BANDWIDTH_M = {"commercial": 1020, "office": 1020, "residential": 800}


def migration(source, request):
    if not source or source["state"]!="success" or source["plan"]["pipeline"]!=PIPELINE:
        raise ValueError("基准必须是成功的租金运行")
    old=source["plan"]
    if len(old["datasets"])!=1:
        raise ValueError("迁移需要选择单类基准运行")
    if old["engine_signature"] not in (ENGINE_VERSION, "unified-standard"):
        raise ValueError("基准使用旧版租金算法，请在当前版本重跑基准")
    # 输入指纹：新计划由公共任务服务登记了真实内容/代码指纹，确认迁移前先核验基准。
    try:
        import plan_meta
        problems=plan_meta.verify_plan_inputs(old)
    except Exception:
        problems=[]
    if problems:
        raise ValueError("基准输入、模型或代码已变化，请重新运行基准："+"；".join(problems))
    standard_source=old["engine_signature"]=="unified-standard"
    if standard_source:
        # 旧版基准可能没有 version 字段；保留样本数回退检查。
        cur=standard.source(old["datasets"][0])
        snapshot=old["sources"][0]
        if (snapshot.get("metadata",{}).get("version") and
                cur["metadata"].get("version")!=snapshot["metadata"].get("version")):
            raise ValueError("标准研究点位输入已变化，请重新运行基准")
        if cur["quality"]["valid_count"]!=snapshot.get("quality",{}).get("valid_count"):
            raise ValueError("基准输入版本已变化，请重新运行基准")
    else:
        current=datasets.inspect(old["datasets"][0])["metadata"]
        snapshot=old["sources"][0]["metadata"]
        if any(current[k]!=snapshot.get(k) for k in datasets.VERSIONS):
            raise ValueError("基准输入版本已变化，请重新运行基准")
    params=old["parameters"].copy()
    selected=old["datasets"].copy()
    kind=request.get("kind")
    field={"dataset":"datasets","region":"region","scale":"scale_m"}.get(kind) if isinstance(kind,str) else None
    if field is None:
        raise ValueError("未知租金迁移类型")
    target=request.get("target")
    if field=="scale" and type(target) is str and target.isdigit():
        target=int(target)
    before=selected[0] if field=="datasets" else params[field]
    if target==before:
        raise ValueError("迁移目标必须与基准不同")
    mode=request.get("mode") or ("template" if standard_source and kind=="dataset" else "strict")
    if mode not in ("strict","template"):
        raise ValueError("迁移模式只能是 strict 或 template")
    if standard_source and kind in ("region","scale"):
        raise ValueError("标准研究模板固定为 500 米格网、全市统一口径，不支持该维度的迁移；"
                         "请使用自定义分析模型建立基准后再做对应迁移，不静默切换模型。")
    if standard_source and mode!="template":
        raise ValueError("严格对象迁移不可用：标准研究模板按租金类型固定 KDE 带宽"
                         "（商铺/办公 1020 米、住宅 800 米），当前不支持固定带宽覆盖；"
                         "只开放模板复用，带宽差异会在迁移计划中明确标注。")
    if standard_source and target not in standard.KINDS:
        raise ValueError("标准研究模板仅支持内置的三类标准化租金数据；迁移到用户导入数据"
                         "需要平台负责人补齐参数化模型，不能由本入口绕过限制。")
    if not standard_source and mode=="template":
        raise ValueError("模板复用仅适用于标准研究模板；自定义模型迁移保持全部实际参数（严格迁移）。")
    if field=="datasets":
        selected=[target]
    else:
        params[field]=target
    try:
        plan=make_plan({"datasets":selected,"parameters":params})
    except ValueError as exc:
        if standard_source and field=="datasets":
            raise ValueError("标准研究模板迁移目标不可用："+str(exc)) from exc
        raise
    differences={("dataset" if field=="datasets" else field):{"before":before,"after":target}}
    compatibility={
        "source_success":{"ok":True,"detail":"基准运行成功"},
        "source_model_current":{"ok":True,"detail":"基准与当前租金模型版本一致"},
        "input_fingerprint":{"ok":True,"detail":"基准输入内容与元数据未变化"},
        "target_supported":{"ok":True,"detail":"目标通过真实 make_plan 校验"},
    }
    if standard_source:
        before_bw=STANDARD_BANDWIDTH_M.get(before)
        after_bw=STANDARD_BANDWIDTH_M.get(target)
        differences["kde_bandwidth_m"]={"before":before_bw,"after":after_bw,"unit":"米"}
        compatibility["template_reuse"]={"ok":True,"detail":"按目标类型标准模板复用，带宽随类型规则变化"}
        resolved={
            "model":"standard","scale_m":500,"min_n":1,"weights":"knn","neighbors":15,
            "gi_self_included":True,"gi_test":"normal_two_sided","fdr":"BH","alpha":0.05,
            "kde_bandwidth_m":after_bw,"kde_bandwidth_policy":"按目标类型固定",
            "grid_reference":{"crs":"EPSG:32650","origin_m":[0,0]},
            "datasets":selected,
        }
        warnings=list(plan.get("warnings") or [])+[
            "对象迁移采用模板复用：保持 500 米格网、原点、最低样本数、Gi* 邻域与 BH 校正规则；"
            f"KDE 带宽按目标类型规则由 {before_bw} 米调整为 {after_bw} 米。",
            "严格 1020 米带宽模式在当前标准分支不可用，未静默切换为旧条件置换模型。",
        ]
    else:
        resolved=dict(plan.get("parameters") or {})
        resolved["grid_reference"]=plan.get("grid_reference")
        resolved["datasets"]=selected
        warnings=list(plan.get("warnings") or [])
        if kind=="dataset":
            warnings.append("对象迁移保持同一自定义模型及全部参数；仅更换租点数据集。")
        elif kind=="scale":
            warnings.append("格网尺度迁移会真实重建格网与空间权重并重新计算 Gi* 与校正；属于参数敏感性分析，不等同跨对象迁移。")
    plan["origin"]="transfer"
    plan["migration"]={
        "kind":kind,"source_run_id":source["run_id"],"mode":mode,
        "differences":differences,
        "resolved_parameters":resolved,
        "compatibility":compatibility,
        "limits":({"strict_mode":{"available":False,
                                  "reason":"标准研究模板固定按类型带宽，不支持固定 1020 米覆盖"}}
                  if standard_source else {}),
        "baseline":{
            "run_id":source["run_id"],"plan_id":old.get("plan_id"),
            "pipeline":old.get("pipeline"),"engine_signature":old.get("engine_signature"),
            "datasets":old.get("datasets"),
            "parameters":{k:old.get("parameters",{}).get(k) for k in
                          ("model","region","scale_m","min_n","bandwidth_m","weights","neighbors")},
        },
        "notes":[],
    }
    plan["resolved_parameters"]=resolved
    plan["warnings"]=warnings
    return plan


def step(emit, dataset, name, inputs, fn):
    start=perf_counter()
    event={"dataset":dataset,"step":name,"state":"running","time":research.now(),"inputs":inputs}
    emit(event)
    try:
        value=fn()
    except Exception as exc:
        emit({**event,"state":"error","time":research.now(),"message":str(exc),
              "elapsed_ms":round((perf_counter()-start)*1000,2)})
        raise
    emit({**event,"state":"success","time":research.now(),"elapsed_ms":round((perf_counter()-start)*1000,2)})
    return value


def assess(rows, params):
    return [model.assessment(list(model.make_grid([row.copy() for row in rows],scale,params["region"],params["min_n"])),
                             params | {"scale_m":scale}) for scale in CONFIG["assessment_scales_m"]]


def quality_checks(rows, grid, params):
    ids={c["grid_id"] for c in grid}
    counts=Counter(r["grid_id"] for r in rows)
    checked=[c for c in grid if c["q"] is not None]
    checks={
        "sample_balance":sum(c["n"] for c in grid)==len(rows) and all(c["n"]==counts[c["grid_id"]] for c in grid),
        "grid_ids_unique":len(ids)==len(grid) and set(counts)<=ids,
        "p_and_q_valid":all(0<c["p"]<=c["q"]<=1 for c in checked),
        "test_state_valid":all((c["n"]==0 and c["status"]=="no_samples") or
            (0<c["n"]<params["min_n"] and c["status"]=="insufficient") or
            (c["n"]>=params["min_n"] and (
                (c["q"] is None and c["status"]=="untestable") or
                (c["q"] is not None and c["status"]==(
                    ("hot" if c["gi_z"]>0 else "cold") if c["q"]<=params["alpha"] and c["gi_z"] else "not_significant"))))
            for c in grid),
    }
    if not all(checks.values()):
        raise ValueError(f"租金运行质量核查失败：{checks}")
    return checks


def run_workflow(plan, run_dir, emit):
    events=[]
    def record(event):
        events.append(event)
        emit(event)
    try:
        return _compute(plan,run_dir,record)
    finally:
        export.json_file(run_dir/"trace.json",{"run_id":run_dir.name,"events":events})


def _compute(plan, run_dir, emit):
    if plan["parameters"].get("model")=="standard":
        if plan["engine_signature"]!="unified-standard":
            raise ValueError("研究参数版本已变化，请重新生成计划")
        return standard.compute(plan, run_dir, emit)
    if plan["engine_signature"]!=ENGINE_VERSION:
        raise ValueError("租金计算版本已变化，请重新生成计划")
    params=validate(plan["parameters"])
    results={}
    for key,expected in zip(plan["datasets"],plan["sources"]):
        def read():
            data=datasets.ADAPTER.read(key)
            available_input(data,params["purpose"])
            if any(data.metadata[k]!=expected["metadata"].get(k) for k in datasets.VERSIONS):
                raise ValueError("输入版本已变化，请重新生成计划")
            rows=datasets.project(data,params["region"])
            if not rows:
                raise ValueError("选定区域没有有效样本")
            return data,rows
        def perform(name, fn, inputs=None):
            return step(emit,key,name,inputs or {},fn)
        data,rows=perform("read_rent",read,{"dataset":key,"region":params["region"]})
        coverage=perform("assess_rent",lambda:assess(rows,params))
        def gridding():
            grid=list(model.make_grid(rows,params["scale_m"],params["region"],params["min_n"]))
            groups=defaultdict(list)
            for row in rows:
                groups[row["district"]].append(row["rent_month_m2"])
            districts=[{"district":k,**model.describe(v)} for k,v in sorted(groups.items())]
            return grid,districts,model.describe([r["rent_month_m2"] for r in rows])
        grid,districts,stats=perform("grid_rent",gridding,{"scale_m":params["scale_m"]})
        density,bounds=perform("kde_rent",lambda:model.kde(rows,params["region"],params["bandwidth_m"]),
                               {"bandwidth_m":params["bandwidth_m"]})
        perform("gi_rent",lambda:model.gi_star(grid,params),
                {k:params[k] for k in ("weights","radius_m","neighbors","permutations","alpha","seed")})
        checks=perform("check_rent",lambda:quality_checks(rows,grid,params))
        values=[c["median"] for c in grid if c["n"]]
        breaks=sorted(set(float(x) for x in np.quantile(values,[.2,.4,.6,.8])))
        colors=["#4285d4","#36bfc5","#f2ce65","#f28f59","#e84c80"]
        labels=[f"<{breaks[0]:g}",*(f"{a:g}–<{b:g}" for a,b in zip(breaks,breaks[1:])),f"≥{breaks[-1]:g}"]
        summary={"run_id":run_dir.name,"metadata":data.metadata,"input_quality":data.quality,"parameters":params,
                 "grid_reference":plan["grid_reference"],
                 "engine_signature":ENGINE_VERSION,"coverage":coverage,"statistics":stats,
                 "status_counts":dict(Counter(c["status"] for c in grid)),
                 "checks":checks,"warnings":plan["warnings"],"grid_breaks":breaks,
                 "grid_legend":[{"label":label,"color":color} for label,color in zip(labels,colors)],
                 "gi_legend":[{"label":label,"color":color} for label,color in export.STYLES.values()]}
        directory=run_dir/key
        directory.mkdir()
        perform("export_rent",lambda:export.write_results(directory,params,rows,grid,districts,density,bounds,summary))
        results[key]={"summary":summary,"artifacts":[f"{key}/{f.name}" for f in sorted(directory.iterdir())]}
    result={"run_id":run_dir.name,"pipeline":PIPELINE,"engine_signature":ENGINE_VERSION,"parameters":params,
            "grid_reference":plan["grid_reference"],"datasets":results,"migration":plan.get("migration"),
            "warnings":plan["warnings"],"artifacts":["plan.json","summary.json","validation.json","trace.json","manifest.json"]}
    export.json_file(run_dir/"summary.json",result | {
        "datasets":{key:item["summary"] for key,item in results.items()}})
    export.json_file(run_dir/"validation.json",{"run_id":run_dir.name,
        "checks":{key:item["summary"]["checks"] for key,item in results.items()}})
    export.json_file(run_dir/"manifest.json",result)
    return result
