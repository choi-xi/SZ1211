r"""
export_static.py — 把母库里的 SuperMap 数据「静态化」成前端可直接 fetch 的 JSON

输入（只读，绝不修改母库）:
    ..\2成果数据\SZMS.udbx          T440300(深圳行政区) T810000(香港行政区)
                                    深圳路网 nine_line provinace_line city_line1 city_line2
                                    city_in_migration_2020 Province_in_migration_2020
    ..\2成果数据\POI_dataset.udbx   poi_dataset_import_P (19 个记忆点)
    ..\2成果数据\POI_poem.udbx      poem (98 首)
    ..\2成果数据\public\data\*.json timeline / apec_story / apec_countries / poi_images
    ..\2成果数据\public\images\**   老照片 / POI 图 / APEC 图（缩放后复制）

输出（站点根，可直接托管到 GitHub Pages）:
    ..\data\poi.json  poems.json  boundary.json  roads.json  migration.json
             timeline.json  apec.json  meta.json
    ..\media\{history,poi,apec}\*

用法:
    python tools\export_static.py            # 全量导出
    python tools\export_static.py --probe    # 只打印统计，不写文件
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import struct
import sys

from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sm_geom import parse_geometry  # noqa: E402

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))          # new1211
ROOT = os.path.dirname(HERE)                                                # PD+k9wMgtvGcF
SRC = os.path.join(ROOT, "2成果数据")
OUT = HERE
DATA = os.path.join(OUT, "data")
MEDIA = os.path.join(OUT, "media")

# 站点地图范围（深圳 + 香港，留边）
VIEW = (113.70, 22.36, 114.68, 22.90)


# ───────────────────────── 几何工具 ─────────────────────────
def rdp(points, tol):
    """Douglas-Peucker 抽稀。"""
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        norm = dx * dx + dy * dy
        best_i, best_d = -1, -1.0
        for i in range(a + 1, b):
            px, py = points[i]
            if norm == 0:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = ((px - ax) * dx + (py - ay) * dy) / norm
                t = 0.0 if t < 0 else (1.0 if t > 1 else t)
                d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d2 > best_d:
                best_i, best_d = i, d2
        if best_d > t2:
            keep[best_i] = True
            stack.append((a, best_i))
            stack.append((best_i, b))
    return [p for p, k in zip(points, keep) if k]


def rows(cur, table, cols="*", where=""):
    sql = f'select {cols} from "{table}"' + (f" where {where}" if where else "")
    return cur.execute(sql).fetchall()


def geom_parts(blob):
    return parse_geometry(blob)["parts"]


# ───────────────────────── 各数据集导出 ─────────────────────────
def export_poi():
    con = sqlite3.connect(f"file:{SRC}/POI_dataset.udbx?mode=ro", uri=True)
    cur = con.cursor()
    img_map = {}
    p = os.path.join(SRC, "public/data/poi_images.json")
    if os.path.exists(p):
        img_map = json.load(open(p, encoding="utf-8"))

    out = []
    for r in rows(
        cur,
        "poi_dataset_import_P",
        "SmID,POI_NAME,TYPE_TAGS,RATING,DETAILED_ADDRESS,REGION,INTRODUCTION,"
        "HISTORICAL_CHANGES,NETWORK_INTRODUCTION,ESTABLISH_YEAR,SmGeometry",
    ):
        sid, name, tags, rating, addr, region, intro, hist, net, year, blob = r
        parts = geom_parts(blob)
        if not parts or not parts[0]:
            continue
        lng, lat = parts[0][0]
        out.append(
            {
                "id": sid,
                "name": (name or "").strip(),
                "tags": (tags or "").strip(),
                "rating": rating,
                "address": (addr or "").strip(),
                "region": (region or "").strip(),
                "intro": (intro or "").strip(),
                "history": (hist or "").strip(),
                "network": (net or "").strip(),
                "year": str(year) if year not in (None, "") else "",
                "lng": round(lng, 6),
                "lat": round(lat, 6),
                "images": img_map.get(str(sid), []),
            }
        )
    con.close()
    return out


def export_poems():
    con = sqlite3.connect(f"file:{SRC}/POI_poem.udbx?mode=ro", uri=True)
    cur = con.cursor()
    out = []
    for r in rows(cur, "poem", 'SmID,"序号","深圳地名___景点","体裁","标题","作者","诗文",SmGeometry'):
        sid, no, place, genre, title, author, text, blob = r
        parts = geom_parts(blob)
        if not parts or not parts[0]:
            continue
        lng, lat = parts[0][0]
        out.append(
            {
                "id": sid,
                "no": no,
                "place": (place or "").strip(),
                "genre": (genre or "").strip(),
                "title": (title or "").strip(),
                "author": (author or "").strip(),
                "text": (text or "").strip(),
                "lng": round(lng, 6),
                "lat": round(lat, 6),
            }
        )
    con.close()
    return out


def export_boundary(cur):
    """深圳(9 面) + 香港(18 面)，每面可能多环。"""
    out = {}
    for key, table, tol in (("shenzhen", "T440300", 0.0006), ("hongkong", "T810000", 0.0012)):
        feats = []
        for sid, blob in rows(cur, table, "SmID,SmGeometry"):
            rings = []
            for ring in geom_parts(blob):
                pts = rdp(ring, tol)
                if len(pts) >= 3:
                    rings.append([[round(x, 5), round(y, 5)] for x, y in pts])
            if rings:
                feats.append(rings)
        out[key] = feats
    return out


def export_roads(cur, max_lines=20000, tol=0.00035):
    """路网 129805 条太多：按长度取前 N 条 + 抽稀。"""
    cand = []
    for sid, blob in rows(cur, "深圳路网", "SmID,SmGeometry"):
        parts = geom_parts(blob)
        if not parts:
            continue
        pts = parts[0]
        if len(pts) < 2:
            continue
        x0, y0 = pts[0]
        x1, y1 = pts[-1]
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        span = max(max(xs) - min(xs), max(ys) - min(ys))
        n = 0.0
        for i in range(1, len(pts)):
            n += abs(pts[i][0] - pts[i - 1][0]) + abs(pts[i][1] - pts[i - 1][1])
        cand.append((span * 0.7 + n, sid, pts, (x0, y0, x1, y1)))
    cand.sort(key=lambda t: -t[0])
    keep = cand[:max_lines]

    flat, lens = [], []
    for score, sid, pts, _ in keep:
        s = rdp(pts, tol)
        if len(s) < 2:
            continue
        s = s[:64]
        lens.append(len(s))
        for x, y in s:
            flat.append(int(round(x * 10000)))
            flat.append(int(round(y * 10000)))
    return {"n": lens, "xy": flat, "total_src": len(cand), "kept": len(lens)}


def export_migration(cur):
    def _real(name):
        s = str(name or "").strip()
        return bool(s) and s.lower() != "total" and not s.startswith("其余")

    lines = {}
    for key, table, tol in (
        ("city", "city_line2", 0.004),
        ("province", "nine_line", 0.004),
        ("shenzhen", "city_line1", 0.002),
    ):
        feats = []
        for sid, blob in rows(cur, table, "SmID,SmGeometry"):
            for part in geom_parts(blob):
                pts = rdp(part, tol)
                if len(pts) >= 2:
                    feats.append([[round(x, 4), round(y, 4)] for x, y in pts])
        lines[key] = feats

    city = [
        {"name": r[0], "value": int(str(r[1]).replace(",", "")), "rank": int(r[2] or 0)}
        for r in rows(cur, "city_in_migration_2020", "city_name,Numbers,rank")
        if _real(r[0])
    ]
    prov = [
        {"name": r[0], "value": int(str(r[1]).replace(",", "")), "rank": int(r[2] or 0)}
        for r in rows(cur, "Province_in_migration_2020", "province_name,Numbers,rank")
        if _real(r[0])
    ]
    city.sort(key=lambda d: -d["value"])
    prov.sort(key=lambda d: -d["value"])
    return {"lines": lines, "cities": city, "provinces": prov}


# ───────────────────────── 媒体处理 ─────────────────────────
def shrink(src, dst, max_w=1100, quality=78):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    try:
        im = Image.open(src)
        im = im.convert("RGB") if im.mode not in ("RGB", "L") else im
        if im.width > max_w:
            im = im.resize((max_w, round(im.height * max_w / im.width)), Image.LANCZOS)
        if dst.lower().endswith((".jpg", ".jpeg")):
            im.save(dst, "JPEG", quality=quality, optimize=True, progressive=True)
        else:
            im.save(dst, "PNG", optimize=True)
        return os.path.getsize(dst)
    except Exception as e:  # 坏图不阻塞
        print(f"   ! 图片跳过 {os.path.basename(src)}: {e}")
        return 0


def export_media():
    stats = {"history": 0, "poi": 0, "apec": 0}
    # 老照片
    hs = os.path.join(SRC, "public/images/history")
    if os.path.isdir(hs):
        for fn in sorted(os.listdir(hs)):
            if os.path.splitext(fn)[1].lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            dst = os.path.join(MEDIA, "history", os.path.splitext(fn)[0] + ".jpg")
            stats["history"] += shrink(os.path.join(hs, fn), dst, 1200)
    # POI 图（POI_images/<id>/*）
    ps = os.path.join(SRC, "public/images/POI_images")
    if os.path.isdir(ps):
        for sub in sorted(os.listdir(ps)):
            d = os.path.join(ps, sub)
            if not os.path.isdir(d):
                continue
            for fn in sorted(os.listdir(d)):
                if os.path.splitext(fn)[1].lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                    continue
                dst = os.path.join(MEDIA, "poi", sub, os.path.splitext(fn)[0] + ".jpg")
                stats["poi"] += shrink(os.path.join(d, fn), dst, 900, 76)
    # APEC 图
    aps = os.path.join(SRC, "public/images/apec")
    if os.path.isdir(aps):
        for fn in sorted(os.listdir(aps)):
            if os.path.splitext(fn)[1].lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            dst = os.path.join(MEDIA, "apec", os.path.splitext(fn)[0] + ".jpg")
            stats["apec"] += shrink(os.path.join(aps, fn), dst, 900, 76)
    # APEC 经济体旗帜
    fls = os.path.join(aps, "flags")
    if os.path.isdir(fls):
        for fn in sorted(os.listdir(fls)):
            if os.path.splitext(fn)[1].lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            dst = os.path.join(MEDIA, "flags", os.path.splitext(fn)[0] + ".jpg")
            stats["apec"] += shrink(os.path.join(fls, fn), dst, 160, 82)
    # 原版标注图标（POI / 诗词 billboard），静态版直接画在 Canvas 上
    for fn, out in (("poi_icon.png", "poi_icon.png"), ("poem_icon.png", "poem_icon.png")):
        src = os.path.join(SRC, "public/images", fn)
        if os.path.exists(src):
            dst = os.path.join(MEDIA, "ui", out)
            stats["ui"] = stats.get("ui", 0) + shrink(src, dst, 96, 88)
    # 数字人「小忆」：从逐帧序列里取第一帧做成静态立绘（保留透明通道）
    spr = os.path.join(SRC, "public/images/xiaoyi_frames/anim/sprite_to_speak.png")
    if os.path.exists(spr):
        try:
            im = Image.open(spr)
            frame = im.crop((0, 0, im.width, im.width)).convert("RGBA")   # 竖排帧条，取第一帧
            dst = os.path.join(MEDIA, "ui", "xiaoyi.png")
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            frame.save(dst, "PNG", optimize=True)
            stats["ui"] = stats.get("ui", 0) + os.path.getsize(dst)
        except Exception as e:
            print("   ! 小忆立绘生成失败:", e)
    return stats


def mediaify(path):
    """把母库里的 images/... 引用换成缩放后的 media/... 引用。"""
    if not path:
        return ""
    p = path.replace("\\", "/")
    if p.startswith("images/history/"):
        return "media/history/" + os.path.splitext(os.path.basename(p))[0] + ".jpg"
    if p.startswith("images/apec/flags/"):
        return "media/flags/" + os.path.splitext(os.path.basename(p))[0] + ".jpg"
    if p.startswith("images/apec/"):
        return "media/apec/" + os.path.splitext(os.path.basename(p))[0] + ".jpg"
    return p


# 母库里个别引用与文件名不一致（历史遗留），做一次显式别名 + 模糊匹配兜底
IMG_ALIAS = {"mcdonalds_1990": "麦当劳"}


def resolve_history(path, stems):
    """把 images/history/xxx.png 解析成实际存在的 media/history/<stem>.jpg。"""
    if not path:
        return ""
    base = os.path.splitext(os.path.basename(path.replace("\\", "/")))[0]
    for cand in (base, IMG_ALIAS.get(base)):
        if cand and cand in stems:
            return f"media/history/{cand}.jpg"
    for stem in stems:
        if stem and (stem in base or base in stem):
            return f"media/history/{stem}.jpg"
    print(f"   ! 转场图片无法解析，已跳过: {path}")
    return ""



def rewrite_poi_images(poi):
    """把 poi 里的图片名映射到缩放后的 media/poi/<id>/<name>.jpg，丢弃不存在的。"""
    n = 0
    for item in poi:
        imgs = []
        for fn in item.get("images", []):
            rel = f"media/poi/{item['id']}/{os.path.splitext(fn)[0]}.jpg"
            if os.path.exists(os.path.join(OUT, rel.replace("/", os.sep))):
                imgs.append(rel)
                n += 1
        item["images"] = imgs
    return n


def rewrite_media_refs():
    """（兼容旧调用）磁盘上的 poi.json 也同步一次。"""
    p = os.path.join(DATA, "poi.json")
    if not os.path.exists(p):
        return 0
    poi = json.load(open(p, encoding="utf-8"))
    n = rewrite_poi_images(poi)
    json.dump(poi, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    return n



# ───────────────────────── 主流程 ─────────────────────────
def dump(name, obj, pretty=False):
    os.makedirs(DATA, exist_ok=True)
    p = os.path.join(DATA, name)
    with open(p, "w", encoding="utf-8") as f:
        if pretty:
            json.dump(obj, f, ensure_ascii=False, indent=1)
        else:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    return os.path.getsize(p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--skip-media", action="store_true")
    a = ap.parse_args()

    con = sqlite3.connect(f"file:{SRC}/SZMS.udbx?mode=ro", uri=True)
    cur = con.cursor()

    poi = export_poi()
    poems = export_poems()
    boundary = export_boundary(cur)
    roads = export_roads(cur)
    migration = export_migration(cur)
    con.close()

    src_data = os.path.join(SRC, "public/data")
    timeline = json.load(open(os.path.join(src_data, "timeline.json"), encoding="utf-8"))
    apec_story = json.load(open(os.path.join(src_data, "apec_story.json"), encoding="utf-8"))
    apec_countries = json.load(open(os.path.join(src_data, "apec_countries.json"), encoding="utf-8"))

    for ph in timeline["phases"]:
        if ph.get("image"):
            ph["image"] = mediaify(ph["image"])
    for c in apec_countries:
        if c.get("flag"):
            c["flag"] = mediaify(c["flag"])

    print(f"POI            {len(poi):5d} 条")
    print(f"诗词            {len(poems):5d} 首 / {len({p['place'] for p in poems})} 个地名")
    print(f"边界            深圳 {len(boundary['shenzhen'])} 面 / 香港 {len(boundary['hongkong'])} 面")
    print(f"路网            {roads['kept']} 条（源 {roads['total_src']} 条）/ {len(roads['xy'])//2} 点")
    print(f"迁徙            市 {len(migration['cities'])} / 省 {len(migration['provinces'])} / 航线 {len(migration['lines'])}")
    print(f"时光长河         {len(timeline['phases'])} 纪元")
    print(f"APEC            {len(apec_story['phases'])} 篇章 / {len(apec_countries)} 经济体")

    if a.probe:
        return

    # 先落媒体，才能把 JSON 里的图片引用解析成真实存在的文件名
    media = {"history": 0, "poi": 0, "apec": 0}
    if not a.skip_media:
        media = export_media()
        rewrite_poi_images(poi)

    hist_dir = os.path.join(MEDIA, "history")
    stems = {os.path.splitext(f)[0] for f in os.listdir(hist_dir)} if os.path.isdir(hist_dir) else set()
    for ph in timeline["phases"]:
        ph["image"] = resolve_history(ph.get("image"), stems) if ph.get("image") else ""

    sizes = {
        "poi.json": dump("poi.json", poi),
        "poems.json": dump("poems.json", poems),
        "boundary.json": dump("boundary.json", boundary),
        "roads.json": dump("roads.json", roads),
        "migration.json": dump("migration.json", migration),
        "timeline.json": dump("timeline.json", timeline),
        "apec.json": dump("apec.json", {"story": apec_story, "countries": apec_countries}),
    }


    meta = {
        "title": "智绘鹏城 · 深圳市历史文化记忆数字孪生平台（Web 静态版）",
        "counts": {
            "poi": len(poi),
            "poems": len(poems),
            "places": len({p["place"] for p in poems}),
            "eras": len(timeline["phases"]),
            "apecPhases": len(apec_story["phases"]),
            "countries": len(apec_countries),
            "roads": roads["kept"],
        },
        "bbox": list(VIEW),
        "built": True,
    }
    dump("meta.json", meta, pretty=True)

    print("\n数据体积:")
    tot = 0
    for k, v in sizes.items():
        tot += v
        print(f"  {k:16s} {v/1024:9.1f} KB")
    for k, v in media.items():
        tot += v
        print(f"  media/{k:10s} {v/1024:9.1f} KB")
    print(f"  {'合计':14s} {tot/1024/1024:9.2f} MB")


if __name__ == "__main__":
    main()
