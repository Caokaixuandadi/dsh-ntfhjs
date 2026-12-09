#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
draw_boxes.py —— 按房间顶点 JSON 直接画房间框（粗线 + 编号），不跑栅格

用途
    ac_rooms.py 负责「从图纸里认房间」，本脚本负责「把已经定好的房间顶点画成框」。
    典型场景：
      · 用 ac_rooms.py 出的 rooms_final.json 重画一版框（换线宽/换图层/换文件名）；
      · 人工按 SKILL.md「异形房间：人工纠偏」调好顶点后，直接出图，不必重跑栅格；
      · 把框叠到原图 DXF 上（--base 给底图），交付带底图的版本。
    SKILL.md 的六步流程里没有这一步，它是个补画/返工工具，不进主链路。

输入兼容（由 ac_rooms.load_rooms 统一解析，两种结构都行）
    A. ac_rooms.py 产出：ac_rooms.json / rooms_final.json
       {"rooms": [{"id": "AC-01", "pts": [[x, y], ...]}, ...]}
    B. 人工简表：{"AC-01": [[x, y], ...], ...}

用法
    python draw_boxes.py rooms_final.json --out 输出目录
    python draw_boxes.py rooms_final.json --out 输出目录 --base 原图.dxf --width 300
    python draw_boxes.py override.json --out 输出目录 --name 空调房间框_返工

    输出 DWG 需要环境变量 NTFHJS_ACAD 指向 accoreconsole.exe；
    没有 CAD 时只输出 DXF（不算失败）。

产出（都在 --out 目录）
    <--name>.dxf（默认 空调房间框.dxf）、<--name>.dwg / _2013.dwg（有 CAD 时）

退出码
    0  正常
    1  输入有问题（JSON/底图找不到、JSON 结构不认识、顶点围不出面积）
    2  环境缺失（缺 ezdxf/shapely/numpy 等、DWG 输入但没有可用 CAD）
    3  结果校验不通过（一个图元都没画出来）
"""
from __future__ import annotations

import argparse
import atexit
import os
import shutil
import sys
import tempfile

try:
    import ezdxf
    from ezdxf.enums import TextEntityAlignment
    from shapely.geometry import Polygon
except ImportError as _exc:                       # pragma: no cover
    sys.stderr.write(
        "环境缺失: 缺少依赖库（{}）\n"
        "需要 ezdxf / shapely / numpy / opencv-python-headless"
        "（与 ac_rooms.py 共用加载器）。\n".format(_exc))
    raise SystemExit(2)

# 共用 ac_rooms.py 的 JSON 加载器、CAD 调用和统一入口：
# 三个脚本吃同一份房间 JSON，结构校验和退出码不能再各写一套。
from ac_rooms import (ACAD_ENV, EnvError, InputError, ResultError, _ArgParser,
                      acad_exe, dxf_to_dwg, load_rooms, run_main)

DEFAULT_LAYER_BOX = "空调房间框"
DEFAULT_LAYER_NUM = "空调房间编号"
TXT_H = 700.0


def build_parser() -> argparse.ArgumentParser:
    ap = _ArgParser(
        prog="draw_boxes.py",
        description="把房间顶点 JSON 直接画成闭合 LWPolyline + 编号文字，不跑栅格。",
        epilog="退出码：0 正常 / 1 输入有问题 / 2 环境缺失 / 3 结果校验不通过。\n"
               "输入可以是 ac_rooms.json / rooms_final.json，也可以是 "
               "{'AC-01': [[x,y],...]} 这种人工简表。\n"
               "本脚本不在 SKILL.md 的六步主流程里，用来重画/返工/叠底图。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("rooms", help="房间顶点 JSON（ac_rooms.json / rooms_final.json / 人工简表）")
    ap.add_argument("--out", default=".", help="输出目录，默认当前目录")
    ap.add_argument("--width", type=float, default=300.0,
                    help="框线宽 mm（模型单位，默认 %(default)s）")
    ap.add_argument("--name", default=DEFAULT_LAYER_BOX,
                    help="输出文件名（不含扩展名，默认 %(default)s）")
    ap.add_argument("--base", default="",
                    help="原图 DXF；给了就画在它上面（交付必须带底图）")
    ap.add_argument("--layer-box", default=DEFAULT_LAYER_BOX,
                    help="框线图层名（默认 %(default)s）")
    ap.add_argument("--layer-num", default=DEFAULT_LAYER_NUM,
                    help="编号图层名（默认 %(default)s）")
    ap.add_argument("--text-height", type=float, default=TXT_H,
                    help="编号字高 mm（默认 %(default)s）")
    return ap


def main() -> int:
    args = build_parser().parse_args()

    rooms = load_rooms(args.rooms)                 # 坏 JSON 在这里就是中文 + 退出码 1
    out = os.path.abspath(args.out)
    try:
        os.makedirs(out, exist_ok=True)
    except OSError as exc:
        raise InputError("建不了输出目录 {}：{}".format(out, exc))
    work = tempfile.mkdtemp(prefix="boxes_")
    atexit.register(shutil.rmtree, work, True)   # 退出即清临时目录

    if args.base:
        base = os.path.abspath(args.base)
        if not os.path.isfile(base):
            raise InputError("找不到底图：{}".format(base))
        if base.lower().endswith(".dwg"):
            raise InputError("--base 只支持 DXF 底图（{}）；"
                             "请先用 CAD 另存为 DXF，或用 ac_rooms.py 处理 DWG".format(base))
        try:
            doc = ezdxf.readfile(base)
        except (IOError, OSError) as exc:
            raise InputError("底图读不了：{}（{}）".format(base, exc))
        except Exception as exc:
            raise InputError("底图结构不对：{}（{}）".format(base, exc))
        msp = doc.modelspace()
    else:
        doc = ezdxf.new("R2013", setup=True)
        msp = doc.modelspace()
    for lay, col, lw in ((args.layer_box, 1, 150), (args.layer_num, 2, 35)):
        if lay not in doc.layers:
            doc.layers.add(lay, color=col).dxf.lineweight = lw

    total = 0.0
    entities = 0
    for key, pts in rooms.items():
        P = Polygon(pts)
        if not P.is_valid:
            P = P.buffer(0)
        if P.is_empty or P.area <= 0:
            raise InputError("房间 {} 的顶点围不出有效多边形".format(key))
        total += P.area / 1e6
        pl = msp.add_lwpolyline(pts, close=True,
                                dxfattribs={"layer": args.layer_box, "color": 1})
        pl.dxf.const_width = args.width
        entities += 1
        c = P.centroid
        t = msp.add_text(key, height=args.text_height,
                         dxfattribs={"layer": args.layer_num, "color": 2})
        t.set_placement((c.x, c.y), align=TextEntityAlignment.MIDDLE_CENTER)
        entities += 1
        print("  %-6s %8.2f m2  %d 点" % (key, P.area / 1e6, len(pts)))

    if entities == 0:
        raise ResultError("一个图元都没画出来：房间清单是空的")

    dxf = os.path.join(out, args.name + ".dxf")
    doc.saveas(dxf)

    # DWG 是可选产出：没有 CAD 就只交 DXF
    try:
        acad = acad_exe()
    except EnvError as exc:
        sys.stderr.write("警告: {}（跳过 DWG，只交 DXF）\n".format(exc))
        acad = None
    dwgs = []
    if acad:
        for ver, nm in (("2018", args.name + ".dwg"), ("2013", args.name + "_2013.dwg")):
            p = dxf_to_dwg(dxf, work, ver, acad=acad)
            if p:
                try:
                    shutil.copy2(p, os.path.join(out, nm))
                    dwgs.append(nm)
                except PermissionError:
                    print("!! %s 被占用，跳过" % nm)
    else:
        print("提示: 没有可用的 AutoCAD（环境变量 {}），跳过 DWG，只交 DXF。".format(ACAD_ENV))

    if not os.path.getsize(dxf):
        raise ResultError("输出的 DXF 是空文件：{}".format(dxf))

    print("\n合计 %.2f m2 / %d 间，线宽 %.0f mm，图元 %d 个" % (
        total, len(rooms), args.width, entities))
    print("输出:", out)
    if dwgs:
        print("DWG:  " + "、".join(dwgs))
    return 0


if __name__ == "__main__":
    sys.exit(run_main(main))
