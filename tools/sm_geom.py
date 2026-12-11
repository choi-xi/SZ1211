"""
sm_geom.py — 只读解析 SuperMap UDBX(SQLite/SpatiaLite 容器) 里的 SmGeometry BLOB

结构（逆向自本项目 SZMS.udbx / POI_dataset.udbx / POI_poem.udbx，已全量验证）:

    offset 0      : 0x00              几何起始标记
    offset 1      : 0x01              小端
    offset 2..5   : int32   SRID
    offset 6..37  : 4×double  MBR(minx,miny,maxx,maxy)
    offset 38..41 : int32   类码(0x017C 点 / 0x057C 线 / 0x067C 面)
    offset 42     : 1 byte  标志(恒 0)
    点几何         : offset 43 起直接是 (x,y) double 对，尾部 1 字节结束标记
    多部件几何     : offset 43..46 int32 = 部件数 N
                     之后每个部件:
                       4B 类型标记(0x269 线段 / 0x369 面环)
                       1B 0x00
                       [可选 4B 闭合标志]  —— 面环有，线没有
                       4B 点数 n
                       16×n 坐标对流式(小端 double)
                     全部部件结束后可能残留 1 字节结束标记

坐标一律为经纬度(WGS84/GCGS2000，面数据 SRID=0 但坐标明显是深圳经纬度)。
"""
import struct

__all__ = ["parse_geometry", "bbox_of", "UNKNOWN"]

UNKNOWN = None


def _i32(b, o):
    return struct.unpack_from("<i", b, o)[0]


def _pts(b, o, n, mbr, eps=1e-3):
    """读取 n 个坐标对；任何一点越出 MBR 则判失败返回 None。"""
    minx, miny, maxx, maxy = mbr
    out = []
    for i in range(n):
        x, y = struct.unpack_from("<dd", b, o + 16 * i)
        if not (minx - eps <= x <= maxx + eps and miny - eps <= y <= maxy + eps):
            return None
        out.append((round(x, 6), round(y, 6)))
    return out


def parse_geometry(blob):
    """返回 {'srid','mbr','parts':[[(x,y)...]...],'consumed'}；无法解析时 parts=[]。"""
    if not blob or len(blob) < 43:
        return {"srid": 0, "mbr": None, "parts": [], "consumed": 0}

    srid = _i32(blob, 2)
    mbr = tuple(struct.unpack_from("<4d", blob, 6))
    n = len(blob)

    # ── 点几何：头部 43 字节后直接是坐标 ──
    for start in (43, 44):
        if n - start >= 16 and (n - start) % 16 in (0, 1):
            pts = _pts(blob, start, (n - start) // 16, mbr)
            if pts:
                return {"srid": srid, "mbr": mbr, "parts": [pts], "consumed": n}

    # ── 多部件几何 ──
    nparts = _i32(blob, 43)
    if not (1 <= nparts <= 100000):
        return {"srid": srid, "mbr": mbr, "parts": [], "consumed": 0}

    parts, pos = [], 47
    for _ in range(nparts):
        placed = False
        # 部件头：4B 标记 + 1B 0x00 [+ 4B 闭合标志] + 4B 点数
        for skip in (5, 9, 4, 8, 6, 10):
            p = pos + skip
            if p + 4 > n:
                continue
            cnt = _i32(blob, p)
            if not (1 <= cnt <= 400000) or p + 4 + 16 * cnt > n:
                continue
            pts = _pts(blob, p + 4, cnt, mbr)
            if pts:
                parts.append(pts)
                pos = p + 4 + 16 * cnt
                placed = True
                break
        if not placed:
            break

    if parts and n - pos <= 8:
        return {"srid": srid, "mbr": mbr, "parts": parts, "consumed": pos}
    if parts:  # 部分成功也接受（渲染足够），但标记未消费字节
        return {"srid": srid, "mbr": mbr, "parts": parts, "consumed": pos}
    return {"srid": srid, "mbr": mbr, "parts": [], "consumed": 0}


def bbox_of(parts):
    xs = [p[0] for part in parts for p in part]
    ys = [p[1] for part in parts for p in part]
    return [min(xs), min(ys), max(xs), max(ys)] if xs else None
