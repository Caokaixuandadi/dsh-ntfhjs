#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按需读取表 H.0.1-5 / H.0.1-6 的「构造编号 → 做法 + K + 衰减 + 延迟」。

和 twl_lookup.py 同思路：不预烘焙。项目里第一次遇到某个编号时，由调用方（DSH 读图）
看一页，把层做法交回来；本工具校验后写进缓存，以后都命中缓存。

用法：
  # 1) 打印该查哪一页，并导出那一页的裁剪图
  python encl_lookup.py --kind wall --code 3 --dump
  # 2) 把读到的内容交回来（JSON 字符串或 JSON 文件）
  python encl_lookup.py --kind wall --code 3 --save '{"layers":[{"material":"水泥砂浆","thickness_mm":20}, ...],"K":0.45,"decay":0.28,"delay":8.6}'
  python encl_lookup.py --kind wall --code 3 --save file.json
  # 3) 查缓存 / 列全部已录
  python encl_lookup.py --kind wall --code 3 --show
  python encl_lookup.py --list
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

WALL_RANGE = range(1, 15)   # 外墙 1–14
ROOF_RANGE = range(1, 13)   # 屋面 1–12
# 编号 → (PDF 页, 书内页)：每页约 3 个编号
WALL_PAGES = {1: 253, 2: 253, 3: 253, 4: 254, 5: 254, 6: 254,
              7: 255, 8: 255, 9: 255, 10: 255, 11: 256, 12: 256, 13: 256, 14: 256}
ROOF_PAGES = {1: 257, 2: 257, 3: 257, 4: 258, 5: 258, 6: 258,
              7: 259, 8: 259, 9: 259, 10: 260, 11: 260, 12: 260}


def data_dir() -> Path:
    for env in ("NTFHJS_DATA", "NTFHJS_DATA_DIR"):
        v = os.environ.get(env)
        if v:
            return Path(v)
    home = os.environ.get("DSH_HOME") or os.environ.get("DEEPSEEK_HOME") or str(Path.home() / ".dsh")
    return Path(home) / "ntfhjs" / "_data"


def asset_file() -> Path:
    here = Path(__file__).resolve().parent
    return here.parent / "assets" / "envelope_constructions.json"


def cache_file() -> Path:
    d = data_dir() / "缓存"
    d.mkdir(parents=True, exist_ok=True)
    return d / "envelope_constructions.json"


def load() -> dict:
    base = json.loads(asset_file().read_text(encoding="utf-8")) if asset_file().is_file() else {"wall": {}, "roof": {}}
    if cache_file().is_file():
        try:
            over = json.loads(cache_file().read_text(encoding="utf-8"))
            for kind in ("wall", "roof"):
                for k, v in (over.get(kind) or {}).items():
                    if v.get("layers"):
                        base.setdefault(kind, {})[k] = v
        except Exception:
            pass
    return base


def save(kind: str, code: int, item: dict) -> None:
    cur = {}
    if cache_file().is_file():
        try:
            cur = json.loads(cache_file().read_text(encoding="utf-8"))
        except Exception:
            cur = {}
    cur.setdefault(kind, {})[str(code)] = item
    cache_file().write_text(json.dumps(cur, ensure_ascii=False, indent=1), encoding="utf-8")


def validate(kind: str, code: int, item: dict) -> dict:
    rng = WALL_RANGE if kind == "wall" else ROOF_RANGE
    if code not in rng:
        raise SystemExit("%s 编号应为 %d–%d" % (kind, rng[0], rng[-1]))
    layers = item.get("layers") or []
    if not layers:
        raise SystemExit("layers 不能为空（从外到内的材料层）")
    for ln in layers:
        if not ln.get("material"):
            raise SystemExit("每层必须有 material")
    k = item.get("K")
    if k is not None:
        k = float(k)
        if not 0.05 <= k <= 6.0:
            raise SystemExit("K=%.3f 超出 0.05–6.0，请复核" % k)
    out = {"layers": layers, "K": k,
           "decay": float(item["decay"]) if item.get("decay") is not None else None,
           "delay": float(item["delay"]) if item.get("delay") is not None else None,
           "keywords": item.get("keywords") or [],
           "page_pdf": (WALL_PAGES if kind == "wall" else ROOF_PAGES)[code],
           "page_book": (WALL_PAGES if kind == "wall" else ROOF_PAGES)[code] - 12,
           "level": "A"}
    # 层厚合计与 K 的粗校验：有保温层时 K 通常 < 1.0
    total = sum(float(ln.get("thickness_mm") or 0) for ln in layers)
    if total and not 50 <= total <= 800:
        print("! 层厚合计 %.0f mm 不像常规外墙/屋面，请复核" % total)
    return out


def dump(page_pdf: int, kind: str, code: int, out: Path) -> None:
    import cv2
    import numpy as np
    import pymupdf

    pdf = Path(data_dir()).parent / "国标" / "GB50736-2012 民用建筑供暖通风与空气调节设计规范（附条文说明）(1).pdf"
    if not pdf.is_file():
        sys.exit("找不到规范 PDF：%s" % pdf)
    doc = pymupdf.open(str(pdf))
    pix = doc[page_pdf - 1].get_pixmap(dpi=250)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    img = cv2.cvtColor(img, cv2.COLOR_RGBA2BGR if pix.n == 4 else cv2.COLOR_RGB2BGR)
    img = np.rot90(img, 3)
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imencode(".png", img)[1].tofile(str(out))
    doc.close()


def main(argv=None):
    ap = argparse.ArgumentParser(description="按需读取表H.0.1-5/-6 的构造做法")
    ap.add_argument("--kind", choices=["wall", "roof"], default="wall")
    ap.add_argument("--code", type=int)
    ap.add_argument("--save", help="JSON 字符串或 JSON 文件路径")
    ap.add_argument("--show", action="store_true")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--dump", action="store_true")
    args = ap.parse_args(argv)

    if args.list:
        d = load()
        for kind in ("wall", "roof"):
            filled = sorted(int(k) for k, v in (d.get(kind) or {}).items() if v.get("layers"))
            miss = [c for c in (WALL_RANGE if kind == "wall" else ROOF_RANGE) if c not in filled]
            print("%s：已录 %s；缺 %s" % (kind, filled or "无", miss or "无"))
        return 0

    if not args.code:
        sys.exit("需要 --code")

    # 越界编号以前直接 KeyError 崩栈；这里给可用范围
    rng = WALL_RANGE if args.kind == "wall" else ROOF_RANGE
    if args.code not in rng:
        sys.exit("[错误] %s 编号只有 %d–%d，没有 %d"
                 % ("外墙" if args.kind == "wall" else "屋面", rng.start, rng.stop - 1, args.code))

    page = (WALL_PAGES if args.kind == "wall" else ROOF_PAGES)[args.code]

    if args.save:
        raw = args.save
        if Path(raw).is_file():
            raw = Path(raw).read_text(encoding="utf-8")
        item = validate(args.kind, args.code, json.loads(raw))
        save(args.kind, args.code, item)
        print("已写入缓存：%s 编号 %d（%d 层，K=%s，PDF p%d）"
              % (args.kind, args.code, len(item["layers"]), item["K"], item["page_pdf"]))
        return 0

    hit = (load().get(args.kind) or {}).get(str(args.code)) or {}
    if (args.show or not args.dump) and hit.get("layers"):
        print("%s 编号 %d：K=%s 衰减=%s 延迟=%s h（PDF p%d / 书内 p%d，A 级）"
              % (args.kind, args.code, hit["K"], hit["decay"], hit["delay"],
                 hit["page_pdf"], hit["page_book"]))
        for ln in hit["layers"]:
            print("   %-12s %6.0f mm  密度 %-6s λ %-6s 热容 %s"
                  % (ln.get("material"), ln.get("thickness_mm") or 0, ln.get("density_kg_m3"),
                     ln.get("lambda_w_mk"), ln.get("heat_capacity_j_kgk")))
        return 0

    print("缓存未命中：%s 编号 %d" % (args.kind, args.code))
    print("请读：表H.0.1-%d（%s）PDF p%d / 书内 p%d，找「编号 %d」那一组材料层，"
          "并把 K / 衰减 / 延迟 一并抄回" % (5 if args.kind == "wall" else 6,
                                          "外墙" if args.kind == "wall" else "屋面",
                                          page, page - 12, args.code))
    print("读回后用 --save 交回（JSON），本工具会校验并缓存。")
    if args.dump:
        out = Path(tempfile.gettempdir()) / "ntfhjs_encl" / (
            "encl_%s%d_p%d.png" % (args.kind, args.code, page))
        dump(page, args.kind, args.code, out)
        print("已导出整页图：%s" % out)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
