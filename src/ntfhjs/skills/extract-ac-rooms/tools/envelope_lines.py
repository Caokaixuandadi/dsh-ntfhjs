#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
envelope_lines.py —— 把空调房间框炸开，按三种围护类型染色

  外墙             ：框线另一侧是室外
  内墙1（邻空调）  ：框线另一侧是另一间空调房间
  内墙2（邻非空调）：框线另一侧是走廊/卫生间/井道/机房等非空调空间

用途
    读原图（DWG/DXF）+ 房间顶点 JSON，逐边按法线两侧采样判邻接关系，
    把框线切成小段分别画到「围护-外墙 / 围护-内墙1-邻空调 /
    围护-内墙2-邻非空调」三个图层，并出预览图和边判定明细。

用法
    python envelope_lines.py 原图.dxf --rooms rooms_final.json --out 输出目录
    python envelope_lines.py 原图.dwg --rooms ac_rooms.json --out 输出目录 --width 300 --min-len 800

    --rooms 兼容两种结构（由 ac_rooms.load_rooms 统一解析）：
      A. ac_rooms.py 产出的 ac_rooms.json / rooms_final.json：{"rooms": [{"id", "pts"}, ...]}
      B. 人工编辑的简表：{"AC-01": [[x, y], ...], ...}
    输入是 DWG 时需要环境变量 NTFHJS_ACAD 指向 accoreconsole.exe；
    只给 DXF 时不需要 CAD，也只输出 DXF（不生成 DWG）。

产出（都在 --out 目录）
    围护分类.dxf / .dwg（有 CAD 时 2018+2013 双版本）、围护分类_preview.png、
    边判定明细.tsv（每条边的中点/长度/类型，逐条核对用）

退出码
    0  正常
    1  输入有问题（图纸/JSON 找不到、JSON 结构不认识、图纸里没有墙线）
    2  环境缺失（缺 ezdxf/shapely/cv2/numpy、DWG 输入但没有可用 CAD）
    3  结果校验不通过（一条围护线都没判出来）
"""
from __future__ import annotations

import argparse
import atexit
import io
import os
import shutil
import sys
import tempfile

try:
    import numpy as np
    import cv2
    import ezdxf
    from ezdxf import bbox as ezb
    from shapely.geometry import Polygon, Point, MultiPolygon
    from shapely.ops import unary_union
except ImportError as _exc:                       # pragma: no cover
    sys.stderr.write(
        "环境缺失: 缺少依赖库（{}）\n"
        "需要 ezdxf / shapely / opencv-python-headless / numpy。\n".format(_exc))
    raise SystemExit(2)

# 与本目录的 ac_rooms.py 共用常量/加载器/入口，别再各写一份——两版口径分叉就是这么来的
from ac_rooms import (ACAD_ENV, NAME_LAYERS_DEFAULT, EnvError, InputError,
                      ResultError, _ArgParser, acad_exe, dxf_to_dwg,
                      dwg_to_dxf, load_rooms, run_main)

S, R, HALF = 30.0, 20, 125.0
WALL_LAYERS = ("WALL", "CURTWALL", "COLUMN", "RAIL", "STAIR", "EVTR")
OPEN_LAYERS = ("WINDOW", "DOOR", "DOOR_FIRE", "WDoor")
OPEN_KEY = ("$WINLIB", "$DorLib", "$TDoor", "WIN", "DOOR")
PROBE = 1200.0       # 法线采样偏移 mm（必须 > 膨胀600 + 半墙125 + 窗块补线150 = 875）
LINE_W = 300.0
NAME_LAYERS = tuple(x.strip() for x in NAME_LAYERS_DEFAULT.split(",") if x.strip())

LAYERS = {
    "外墙": (1, 150),         # 红
    "内墙1": (2, 150),        # 黄
    "内墙2": (5, 150),        # 蓝
}
LNAME = {"外墙": "围护-外墙", "内墙1": "围护-内墙1-邻空调", "内墙2": "围护-内墙2-邻非空调"}


def build_parser() -> argparse.ArgumentParser:
    ap = _ArgParser(
        prog="envelope_lines.py",
        description="把空调房间框线按围护类型炸开染色：外墙 / 内墙1（邻空调）/ "
                    "内墙2（邻非空调）。",
        epilog="退出码：0 正常 / 1 输入有问题 / 2 环境缺失 / 3 结果校验不通过。\n"
               "DWG 输入需要环境变量 NTFHJS_ACAD；DXF 输入不需要。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("dwg", help="原图（.dwg 或 .dxf）")
    ap.add_argument("--rooms", required=True,
                    help="房间顶点 JSON：ac_rooms.json / rooms_final.json，"
                         "或人工简表 {编号: [[x,y],...]}")
    ap.add_argument("--out", default=".", help="输出目录，默认当前目录")
    ap.add_argument("--probe", type=float, default=PROBE,
                    help="法线采样偏移 mm，必须 >875（默认 %(default)s）")
    ap.add_argument("--width", type=float, default=LINE_W,
                    help="染色线宽 mm（模型单位，默认 %(default)s）")
    ap.add_argument("--min-len", type=float, default=800.0,
                    help="短于此长度的段被相邻段吞并（mm，默认 %(default)s）")
    ap.add_argument("--name-layers", default=NAME_LAYERS_DEFAULT,
                    help="房间名文字图层，逗号分隔（默认 %(default)s）")
    ap.add_argument("--allow-dxf", action="store_true",
                    help="没有 AutoCAD 时只交 DXF（默认不允许：围护图必须交 .dwg）")
    ap.add_argument("--keep-proxy", action="store_true",
                    help="回写前不清天正/鸿业代理对象（默认清）")
    return ap


def lines_only_dxf(path: str, edges, width: float) -> str:
    """只把围护线写成干净的小 DXF（原图带崩整图另存时的兜底交付件）。"""
    import ezdxf
    d = ezdxf.new("R2013", setup=True)
    m = d.modelspace()
    for kind, (color, lw) in LAYERS.items():
        L = d.layers.add(LNAME[kind], color=color)
        L.dxf.lineweight = lw
    for p1, p2, kind, _k in edges:
        pl = m.add_lwpolyline([(p1.x, p1.y), (p2.x, p2.y)],
                              dxfattribs={"layer": LNAME[kind], "color": LAYERS[kind][0],
                                          "lineweight": LAYERS[kind][1]})
        pl.dxf.const_width = width
    d.saveas(path)
    return path


def main() -> int:
    args = build_parser().parse_args()

    src = os.path.abspath(args.dwg)
    if not os.path.isfile(src):
        raise InputError("找不到图纸：{}".format(src))
    # 先读房间 JSON：坏了立刻中文报错，别等栅格跑完才炸
    ac = {k: Polygon(v) for k, v in load_rooms(args.rooms).items()}
    print("空调房间 %d 间: %s" % (len(ac), ", ".join(sorted(ac))))

    name_layers = tuple(x.strip() for x in args.name_layers.split(",") if x.strip())
    out = os.path.abspath(args.out)
    try:
        os.makedirs(out, exist_ok=True)
    except OSError as exc:
        raise InputError("建不了输出目录 {}：{}".format(out, exc))
    work = tempfile.mkdtemp(prefix="envln_")
    atexit.register(shutil.rmtree, work, True)   # 退出即清临时目录

    dxf = dwg_to_dxf(src, work)
    try:
        doc = ezdxf.readfile(dxf)
    except (IOError, OSError) as exc:
        raise InputError("DXF 读不了：{}（{}）".format(dxf, exc))
    except Exception as exc:
        raise InputError("DXF 结构不对：{}（{}）".format(dxf, exc))
    msp = doc.modelspace()

    # ── 栅格：墙 + 门窗补洞 ──────────────────────────
    xs, ys = [], []
    for e in msp:
        if e.dxf.layer not in WALL_LAYERS:
            continue
        t = e.dxftype()
        if t == "LINE":
            xs += [e.dxf.start[0], e.dxf.end[0]]; ys += [e.dxf.start[1], e.dxf.end[1]]
        elif t == "LWPOLYLINE":
            for p in e.get_points("xy"):
                xs.append(p[0]); ys.append(p[1])
    if not xs:
        raise InputError("图纸里没有墙线：WALL/CURTWALL/COLUMN/RAIL/STAIR/EVTR "
                         "图层都没有几何，检查图纸或图层名")
    # ── 定平面范围：粗栅格最大连通簇（排除防火分区示意图、图框等远处元素）──
    # 不能用 x 坐标间隙聚类：大房间内部没有墙线，会在 x 上留下 >5 m 的假空隙，
    # 把一栋楼切成好几段（实测 (49411,54761)、(81411,88361) 两处，XMAX 被截到 50911）。
    C = 200.0
    gx0, gx1 = min(xs) - 3000, max(xs) + 3000
    gy0, gy1 = min(ys) - 3000, max(ys) + 3000
    cw = int((gx1 - gx0) / C) + 2; ch = int((gy1 - gy0) / C) + 2
    cm = np.zeros((ch, cw), np.uint8)
    ctp = lambda x, y: (int((x - gx0) / C), int((gy1 - y) / C))
    for e in msp:
        if e.dxf.layer not in WALL_LAYERS:
            continue
        t = e.dxftype()
        try:
            if t == "LINE":
                cv2.line(cm, ctp(e.dxf.start[0], e.dxf.start[1]), ctp(e.dxf.end[0], e.dxf.end[1]), 255, 1)
            elif t == "LWPOLYLINE":
                pts = [ctp(p[0], p[1]) for p in e.get_points("xy")]
                for i in range(len(pts) - 1):
                    cv2.line(cm, pts[i], pts[i + 1], 255, 1)
        except Exception:
            pass
    cm = cv2.dilate(cm, np.ones((3, 3), np.uint8))
    _, _, cst, _ = cv2.connectedComponentsWithStats(cm, connectivity=8)
    b = 1 + int(np.argmax(cst[1:, 4]))
    x0 = gx0 + cst[b, 0] * C; x1 = gx0 + (cst[b, 0] + cst[b, 2]) * C
    y1 = gy1 - cst[b, 1] * C; y0 = gy1 - (cst[b, 1] + cst[b, 3]) * C
    XMIN, XMAX = x0 - 1500, x1 + 1500
    YMIN, YMAX = y0 - 1500, y1 + 1500
    print("平面范围 X %.0f~%.0f  Y %.0f~%.0f  (%.1f x %.1f m)"
          % (XMIN, XMAX, YMIN, YMAX, (XMAX - XMIN) / 1000, (YMAX - YMIN) / 1000))

    W = int(round((XMAX - XMIN) / S)); H = int(round((YMAX - YMIN) / S))
    tp = lambda x, y: (int(round((x - XMIN) / S)), int(round((YMAX - y) / S)))

    mask = np.zeros((H, W), np.uint8)
    for e in msp:
        lay = e.dxf.layer
        if lay not in WALL_LAYERS:
            continue
        t = e.dxftype()
        try:
            if t == "LINE":
                cv2.line(mask, tp(e.dxf.start[0], e.dxf.start[1]), tp(e.dxf.end[0], e.dxf.end[1]), 255, 2)
            elif t == "LWPOLYLINE":
                pts = [tp(p[0], p[1]) for p in e.get_points("xy")]
                for i in range(len(pts) - 1):
                    cv2.line(mask, pts[i], pts[i + 1], 255, 2)
                if e.closed and len(pts) > 2:
                    cv2.line(mask, pts[-1], pts[0], 255, 2)
            elif t == "CIRCLE":
                cv2.circle(mask, tp(e.dxf.center[0], e.dxf.center[1]), max(int(e.dxf.radius / S), 1), 255, 2)
            elif t == "INSERT" and lay == "COLUMN":
                bb = ezb.extents([e], fast=True)
                cv2.rectangle(mask, tp(bb.extmin.x, bb.extmax.y), tp(bb.extmax.x, bb.extmin.y), 255, -1)
        except Exception:
            pass
    for e in msp:
        if e.dxftype() != "INSERT":
            continue
        nm = (e.dxf.name or "").upper()
        if not (e.dxf.layer in OPEN_LAYERS or any(k.upper() in nm for k in OPEN_KEY)):
            continue
        p = e.dxf.insert
        if not (XMIN <= p[0] <= XMAX and YMIN <= p[1] <= YMAX):
            continue
        try:
            bb = ezb.extents([e], fast=True)
        except Exception:
            continue
        w, h = bb.size.x, bb.size.y
        if max(w, h) < 300:
            continue
        a, b = tp(bb.extmin.x, bb.extmax.y), tp(bb.extmax.x, bb.extmin.y)
        if w >= h:
            y = (a[1] + b[1]) // 2; cv2.line(mask, (a[0], y), (b[0], y), 255, 10)
        else:
            x = (a[0] + b[0]) // 2; cv2.line(mask, (x, a[1]), (x, b[1]), 255, 10)

    # 注意 borderValue=0：cv2.dilate 默认把画布外当成 255（墙），会让画布边缘
    # 整整一圈变成墙，外部空白与边缘不连通，outside 永远判 False（首版即踩此坑）。
    sealed = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_RECT, (R * 2 + 1, R * 2 + 1)),
                        borderType=cv2.BORDER_CONSTANT, borderValue=0)
    free = (sealed == 0).astype(np.uint8)

    # ── 建筑外部 = 与画布边缘连通的空白像素 ────────────
    nb, lb = cv2.connectedComponents(free, connectivity=4)
    edge_lab = set(lb[0, :]) | set(lb[-1, :]) | set(lb[:, 0]) | set(lb[:, -1])
    edge_lab.discard(0)
    outside = np.isin(lb, sorted(edge_lab))
    print("边缘标签 %s, 外部空白 %.1f m2, 连通域 %d" % (sorted(int(x) for x in edge_lab),
                                                outside.sum() * S * S / 1e6, nb))

    # ── 全部房间（含非空调），按连通域编号建库，不用名字做 key（重名会互相覆盖）──
    nlab, labels, stats, _ = cv2.connectedComponentsWithStats(free, connectivity=4)
    names = []
    for e in msp:
        if e.dxftype() not in ("TEXT", "MTEXT"):
            continue
        p = e.dxf.insert
        if not (XMIN <= p[0] <= XMAX and YMIN <= p[1] <= YMAX):
            continue
        t = (e.dxf.text if e.dxftype() == "TEXT" else e.text).strip()
        if t and e.dxf.layer in name_layers:
            names.append((t, float(p[0]), float(p[1])))
    labname = {}
    for t, X, Y in names:
        px, py = tp(X, Y)
        if 0 <= px < W and 0 <= py < H:
            lab = int(labels[py, px])
            if lab:
                labname.setdefault(lab, t)

    world = lambda px, py: (XMIN + px * S, YMAX - py * S)
    grid = {}
    for i in range(1, nlab):
        x, y, w, h, area = stats[i]
        if area < 800:
            continue
        m = (labels[y:y + h, x:x + w] == i).astype(np.uint8)
        cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        polys = []
        for c in cnts:
            if cv2.contourArea(c) < 300:
                continue
            c2 = cv2.approxPolyDP(c, 2.0, True).reshape(-1, 2)
            pts = [world(px + x, py + y) for px, py in c2]
            if len(pts) >= 3:
                P = Polygon(pts)
                if P.is_valid and P.area > 0:
                    polys.append(P)
        if not polys:
            continue
        G = unary_union(polys).buffer(R * S + HALF, join_style=2)
        if isinstance(G, MultiPolygon):
            G = max(G.geoms, key=lambda g: g.area)
        if not G.is_empty:
            grid[i] = (labname.get(i, "?#%d" % i), G)

    # ── 空调房间（前面已按统一口径 load_rooms 读入并由用户改过的版本优先）──

    def in_ac(pt):
        for k, P in ac.items():
            if P.contains(pt):
                return k
        return None

    def in_grid(pt):
        px, py = tp(pt.x, pt.y)
        if not (0 <= px < W and 0 <= py < H):
            return None
        g = grid.get(int(labels[py, px]))
        return g[0] if g else None

    def push_out(inner, outer, use="mask"):
        """采样点落进墙里（lab==0）时沿外法线继续推，直到踩到真正的空白/房间"""
        dx, dy = outer.x - inner.x, outer.y - inner.y
        for i in range(1, 5):
            q = Point(outer.x + dx * 0.4 * i, outer.y + dy * 0.4 * i)
            px, py = tp(q.x, q.y)
            if not (0 <= px < W and 0 <= py < H):
                return q
            if use == "mask":
                if mask[py, px] == 0:
                    return q
            else:
                if sealed[py, px] == 0:
                    return q
        return outer

    def is_outside(pt):
        px, py = tp(pt.x, pt.y)
        if not (0 <= px < W and 0 <= py < H):
            return True
        return bool(outside[py, px])

    # ── 炸开 + 分类 ───────────────────────────────
    if os.environ.get("ENV_DBG"):
        for lbl, X, Y in [("AC-02右上外", 98165, -31925), ("AC-08上外", 88676, -16282),
                          ("AC-01下外", 50306, -43600), ("室外左", 27500, -30000),
                          ("室外右", 98500, -30000), ("室外上", 60000, -16000)]:
            px, py = tp(X, Y)
            ok = 0 <= px < W and 0 <= py < H
            print("  %-10s px(%4d,%4d) in=%s lab=%-4s out=%s"
                  % (lbl, px, py, ok, lb[py, px] if ok else "-",
                     outside[py, px] if ok else "-"))
    edges = []
    DBG = []
    seen = set()

    def kind_at(mx, my, dx, dy, P):
        """给边上的一个采样点判类型：外墙 / 内墙1 / 内墙2"""
        nl = (dx * dx + dy * dy) ** 0.5 or 1.0
        nx, ny = -dy / nl, dx / nl
        A = Point(mx + nx * args.probe, my + ny * args.probe)
        B = Point(mx - nx * args.probe, my - ny * args.probe)
        c = P.centroid
        if P.contains(A) and not P.contains(B):
            inner, outer = A, B
        elif P.contains(B) and not P.contains(A):
            inner, outer = B, A
        else:
            inner, outer = (A, B) if A.distance(c) < B.distance(c) else (B, A)
        q = in_ac(outer)
        _px, _py = tp(outer.x, outer.y)
        # 判「是否埋在墙里」必须用未膨胀的 mask：走道只有 1.2~1.4 m 宽，
        # 被 600 mm 膨胀吃掉后几乎整条变墙，用 sealed/lb 判会把走道点当成墙点，
        # 再外推就穿到隔壁空调房去了（AC-05/06 北边被判黄就是这么来的）。
        in_wall = (0 <= _px < W and 0 <= _py < H and int(mask[_py, _px]) > 0)
        if in_wall and not q:
            outer = push_out(inner, outer)
            q = in_ac(outer)
        if q:
            return ("内墙1", q, is_outside(outer))
        if in_wall:
            outer = push_out(inner, outer, "mask")
        if is_outside(outer):
            return ("外墙", None, True)
        # 还埋在 600 mm 膨胀墙里时 outside 一定是 False，会把它误判成内墙2；
        # AC-02 东墙与右下斜墙就是这么错的，继续推到膨胀墙外再判一次。
        _px2, _py2 = tp(outer.x, outer.y)
        if 0 <= _px2 < W and 0 <= _py2 < H and int(sealed[_py2, _px2]) != 0:
            outer = push_out(inner, outer, "sealed")
        if is_outside(outer):
            return ("外墙", None, True)
        return ("内墙2", None, False)

    # 一条边可能一半贴室外、一半贴走道（AC-08 左边就是这样：上半邻 AC-09、
    # 下半邻走道），按中点整体判会把一半涂错、另一半丢掉。改成每 600 mm 采样
    # 切段，连续同类型再合并。不再做「编号小的房间保留」那种去重，因为两间房
    # 的边端点常差 100~200 mm，删掉一条会在墙上留缺口。
    STEP = 600.0

    def _same_dir(a1, b1, a2, b2):
        d1x, d1y = b1.x - a1.x, b1.y - a1.y
        d2x, d2y = b2.x - a2.x, b2.y - a2.y
        n1 = (d1x * d1x + d1y * d1y) ** 0.5
        n2 = (d2x * d2x + d2y * d2y) ** 0.5
        if n1 < 1e-6 or n2 < 1e-6:
            return False
        return abs(d1x * d2x + d1y * d2y) / (n1 * n2) > 0.99

    for k, P in ac.items():
        co = list(P.exterior.coords)[:-1]
        ne = len(co)
        pts = [Point(c) for c in co]
        segs = [None] * ne
        lens = [pts[i].distance(pts[(i + 1) % ne]) for i in range(ne)]

        # ① 逐边切段判类
        for i in range(ne):
            p1, p2 = pts[i], pts[(i + 1) % ne]
            L = lens[i]
            if L < 150:
                continue
            n = max(1, int(L / STEP + 0.999))
            dx, dy = p2.x - p1.x, p2.y - p1.y
            parts = []
            for j in range(n):
                t0, t1 = j / n, (j + 1) / n
                a = Point(p1.x + dx * t0, p1.y + dy * t0)
                b = Point(p1.x + dx * t1, p1.y + dy * t1)
                knd = kind_at((a.x + b.x) / 2, (a.y + b.y) / 2, dx, dy, P)[0]
                if parts and parts[-1][2] == knd:
                    parts[-1] = (parts[-1][0], b, knd)
                else:
                    parts.append((a, b, knd))
            # 段内短段跟着前一段走（没有前一段就跟后一段）
            for m in range(len(parts)):
                a, b, knd = parts[m]
                if a.distance(b) < args.min_len:
                    if m > 0:
                        parts[m] = (a, b, parts[m - 1][2])
                    elif m + 1 < len(parts):
                        parts[m] = (a, b, parts[m + 1][2])
            segs[i] = parts

        # ② 整条边都短（< min_len）的，判不出东西——两侧采样点往往都落在房间
        #    内（典型是 AC-02 东墙上 690 mm 的凹口/墙垛）。直接继承左右的类型
        #    补上，不能删，删了外墙就在那儿断一截
        for i in range(ne):
            if not segs[i] or lens[i] >= args.min_len:
                continue
            donor = None
            for d in (1, -1, 2, -2, 3, -3):
                j = (i + d) % ne
                if segs[j] and lens[j] >= args.min_len:
                    donor = max(segs[j], key=lambda t: t[0].distance(t[1]))[2]
                    break
            if donor:
                segs[i] = [(pts[i], pts[(i + 1) % ne], donor)]

        # ③ 只合并共线段（台阶段是水平的、两侧墙是竖的，硬合并会画成一条斜线
        #    把 690 mm 的错位抹平，看着像少了一段）
        for i in range(ne):
            if not segs[i]:
                continue
            merged = []
            for a, b, knd in segs[i]:
                if (merged and merged[-1][2] == knd
                        and _same_dir(merged[-1][0], merged[-1][1], a, b)):
                    merged[-1] = (merged[-1][0], b, knd)
                else:
                    merged.append((a, b, knd))
            for a, b, knd in merged:
                key = (round(a.x), round(a.y), round(b.x), round(b.y), knd)
                rkey = (round(b.x), round(b.y), round(a.x), round(a.y), knd)
                if key in seen or rkey in seen:
                    continue
                seen.add(key)
                DBG.append((k, round((a.x + b.x) / 2), round((a.y + b.y) / 2),
                            round(a.distance(b)), knd))
                edges.append((a, b, knd, k))

    # ── 写回 DXF ──────────────────────────────────
    if not edges:
        raise ResultError("一条围护线都没判出来：检查 --rooms 顶点是否和图纸对得上、"
                          "--probe 是否够大（>875）")
    for kind, (color, lw) in LAYERS.items():
        if LNAME[kind] not in doc.layers:
            L = doc.layers.add(LNAME[kind], color=color)
            L.dxf.lineweight = lw
    # 预建「门」「窗」空图层：第 4 步让用户在【原图】画线后 PASTEORIG 粘回来，
    # 图层已存在，粘贴时线会直接落进去，不会散落到 0 层。
    for nm, col in (("门", 1), ("窗", 4)):
        if nm not in doc.layers:
            L = doc.layers.add(nm, color=col)
            L.dxf.lineweight = 35
    for p1, p2, kind, k in edges:
        pl = msp.add_lwpolyline([(p1.x, p1.y), (p2.x, p2.y)],
                                dxfattribs={"layer": LNAME[kind], "color": LAYERS[kind][0],
                                            "lineweight": LAYERS[kind][1]})
        pl.dxf.const_width = args.width
    print("线宽 %.0f mm（1:100 打印 %.2f mm）" % (args.width, args.width/100.0))
    dxf_out = os.path.join(out, "围护分类.dxf")
    doc.saveas(dxf_out)

    # ── 回写 DWG：这是交付物本身，必须产出 ─────────────────────────
    expected = max(1, len(edges))
    acad = None
    try:
        acad = acad_exe()
    except EnvError as exc:
        if not args.allow_dxf:
            raise EnvError(
                "{}\n围护辨认图必须交付 .dwg。确实只想先看 DXF，可加 --allow-dxf。".format(exc))
        sys.stderr.write("警告: {}（--allow-dxf：只交 DXF）\n".format(exc))

    dwgs = []
    standalone = False
    if acad:
        dxf_for_dwg = dxf_out
        try:
            p = dxf_to_dwg(dxf_for_dwg, work, "2018", acad=acad,
                           strip_proxy=not args.keep_proxy,
                           expected_entities=expected)
        except EnvError as exc:
            sys.stderr.write("提示: 整图另存 DWG 失败（{}）\n"
                             "      改成只含围护线型的独立 DWG（可叠在原图上用）\n"
                             .format(str(exc).splitlines()[0]))
            dxf_for_dwg = lines_only_dxf(os.path.join(out, "围护分类_独立.dxf"),
                                         edges, args.width)
            standalone = True
            p = dxf_to_dwg(dxf_for_dwg, work, "2018", acad=acad, strip_proxy=False,
                           expected_entities=expected)
        shutil.copy2(p, os.path.join(out, "围护分类.dwg"))
        dwgs.append("围护分类.dwg")
        try:
            p13 = dxf_to_dwg(dxf_for_dwg, work, "2013", acad=acad,
                             strip_proxy=False, expected_entities=expected)
            shutil.copy2(p13, os.path.join(out, "围护分类_2013.dwg"))
            dwgs.append("围护分类_2013.dwg")
        except EnvError as exc:
            sys.stderr.write("提示: 2013 版没生成（{}），2018 版可正常交付\n".format(exc))
        if standalone:
            print("交付说明: 围护分类.dwg 只含围护线型（原图数据带崩了整图另存），"
                  "把它参照/叠进原图即可")
    elif not args.allow_dxf:
        raise EnvError("没有产出 DWG，交付不完整")

    # ── 预览图 ────────────────────────────────────
    img = np.full((H, W, 3), 255, np.uint8)
    img[sealed > 0] = (205, 205, 205)
    col = {"外墙": (40, 40, 230), "内墙1": (0, 200, 255), "内墙2": (230, 140, 40)}
    pw = max(3, int(round(args.width / S)))   # 预览线宽跟着 const_width 走
    for p1, p2, kind, k in edges:
        cv2.line(img, tp(p1.x, p1.y), tp(p2.x, p2.y), col[kind], pw, cv2.LINE_AA)
    for k, P in ac.items():
        c = P.centroid
        cv2.putText(img, k, (tp(c.x, c.y)[0] - 20, tp(c.x, c.y)[1]), cv2.FONT_HERSHEY_SIMPLEX,
                    0.6, (0, 120, 0), 2, cv2.LINE_AA)
    ok, buf = cv2.imencode(".png", img)
    io.open(os.path.join(out, "围护分类_preview.png"), "wb").write(buf.tobytes())

    # ── 统计 ─────────────────────────────────────
    with io.open(os.path.join(out, "边判定明细.tsv"), "w", encoding="utf-8") as f:
        f.write("房间\t中点X\t中点Y\t长度mm\t类型\n")
        for r in sorted(DBG, key=lambda r: (r[0], -r[2], r[1])):
            f.write("\t".join(str(x) for x in r) + "\n")
    tot = {"外墙": 0.0, "内墙1": 0.0, "内墙2": 0.0}
    for p1, p2, kind, k in edges:
        tot[kind] += p1.distance(p2) / 1000
    print("\n条数/长度:")
    for kind in ("外墙", "内墙1", "内墙2"):
        n = len([e for e in edges if e[2] == kind])
        print("  %-4s %3d 条  %8.2f m   图层 %s" % (kind, n, tot[kind], LNAME[kind]))
    print("  合计 %3d 条  %8.2f m" % (len(edges), sum(tot.values())))
    print("外墙: %8.2f m   内墙1: %8.2f m   内墙2: %8.2f m"
          % (tot["外墙"], tot["内墙1"], tot["内墙2"]))
    print("输出:", out)
    if not dwgs:
        print("（未生成 DWG，只交 DXF）")
    return 0


if __name__ == "__main__":
    sys.exit(run_main(main))
