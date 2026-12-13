#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按需读取 GB50736 附录 H 表 H.0.1-1~4 的「外墙/屋面逐时冷负荷计算温度」。

设计原则：**不预烘焙**。表是扫描图，一个项目通常只用「某城市 + 某编号 + 某朝向」的一行；
第一次用到时由调用方（DSH 的读图能力）看一眼那一页，把 24 个数交回来，本工具负责
校验 + 落缓存；以后所有项目直接命中缓存。读不到就用 4.1.11 的近似，计算书里标 B 级。

用法：
  # 1) 打印该查哪一页、页内第几行（并导出裁剪图，供读图用）
  python twl_lookup.py --city 北京 --kind wall --code 3 --orient E --dump
  # 2) 把读到的 24 个数交回来（逗号分隔，按 1:00–24:00）
  python twl_lookup.py --city 北京 --kind wall --code 3 --orient E --values 36.5,35.4,...
  # 3) 查缓存 / 输出可直接粘进 rooms.json 的片段
  python twl_lookup.py --city 北京 --kind wall --code 3 --orient E --show
  python twl_lookup.py --city 北京 --kind wall --code 3 --orient E --emit-json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

# 表H.0.1-1~4：城市 → 表号、PDF 页、书内页、页内「编号段」
TABLES = {
    "北京": dict(no="H.0.1-1", pdf=[236, 237, 238, 239], book=[224, 225, 226, 227]),
    "西安": dict(no="H.0.1-2", pdf=[241, 242, 243, 244], book=[229, 230, 231, 232]),
    "上海": dict(no="H.0.1-3", pdf=[245, 246, 247, 248], book=[233, 234, 235, 236]),
    "广州": dict(no="H.0.1-4", pdf=[249, 250, 251, 252], book=[237, 238, 239, 240]),
}
# 页内每页 4 个编号：第 1 页 1–2、第 2 页 3–6、第 3 页 7–10、第 4 页 11–14
PAGE_CODES = [(1, 2), (3, 6), (7, 10), (11, 14)]
ORIENTS = ["E", "S", "W", "N"]          # 印刷顺序：东、南、西、北
ORIENT_CN = {"E": "东", "S": "南", "W": "西", "N": "北"}
# 屋面逐时表（表H.0.1-2/-3 的屋面段）没有可靠版式：以前按 per_page=16 猜，
# 实测 --kind roof --code 1 落到外墙页。这里只认人工核过的索引；没有就拒绝。
# 格式：屋面编号 -> (PDF 页在 TABLES[city]["pdf"] 里的下标, 页内 0 基行号)
ROOF_INDEX: dict = {}


def _to_day8(seq):
    """时刻 1…24 → 8:00→次日 7:00（与 city_params.to_day8 同口径）。"""
    vals = [float(x) for x in seq]
    if len(vals) != 24:
        return vals
    return [vals[(i + 7) % 24] for i in range(24)]
# 同组回退：与《规范参数库.json》表H.0.3「适用城市规则」保持同一套分组，
# 否则同一个城市在 city_params（C_clc）与 twl（t_wlq）会落到不同的代表城市。
GROUP = {
    "北京": ["北京", "天津", "石家庄", "太原", "呼和浩特", "沈阳", "大连", "长春",
             "哈尔滨", "银川", "乌鲁木齐"],
    "西安": ["西安", "济南", "郑州", "兰州", "青岛", "西宁"],
    "上海": ["上海", "南京", "合肥", "成都", "武汉", "杭州", "拉萨", "重庆", "南昌",
             "长沙", "宁波"],
    "广州": ["广州", "贵阳", "福州", "台北", "昆明", "南宁", "海口", "厦门", "深圳"],
}


def data_dir() -> Path:
    for env in ("NTFHJS_DATA", "NTFHJS_DATA_DIR"):
        v = os.environ.get(env)
        if v:
            return Path(v)
    home = os.environ.get("DSH_HOME") or os.environ.get("DEEPSEEK_HOME") or str(Path.home() / ".dsh")
    return Path(home) / "ntfhjs" / "_data"


def cache_path() -> Path:
    d = data_dir() / "缓存"
    d.mkdir(parents=True, exist_ok=True)
    return d / "twl.json"


def load_cache() -> dict:
    f = cache_path()
    if f.is_file():
        try:
            return json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_cache(c: dict) -> None:
    cache_path().write_text(json.dumps(c, ensure_ascii=False, indent=1), encoding="utf-8")


def resolve(city: str) -> tuple[str, str]:
    """返回 (代表城市, 回退说明)。"""
    if city in TABLES:
        return city, ""
    for base, members in GROUP.items():
        if city in members:
            return base, "「%s」不在四张代表城市表里，按附录 H 注归到「%s」" % (city, base)
    return "上海", "「%s」不在附录 H 的组里，先按夏热冬冷代表城市「上海」；请核对热工分区" % city


def key(city: str, kind: str, code: int, orient: str = "") -> str:
    return "%s|%s|%d|%s" % (city, kind, code, orient if kind == "wall" else "")


def locate(city: str, kind: str, code: int, orient: str,
           pdf_page: int | None = None, row: int | None = None):
    t = TABLES[city]
    if kind == "wall":
        if not 1 <= code <= 14:
            raise SystemExit("外墙编号应为 1–14（见表H.0.1-5）")
        for i, (a, b) in enumerate(PAGE_CODES):
            if a <= code <= b:
                row = (code - a) * 4 + ORIENTS.index(orient)
                return t["pdf"][i], t["book"][i], row, (b - a + 1) * 4
        raise SystemExit("编号超出范围")
    if not 1 <= code <= 12:
        raise SystemExit("屋面编号应为 1–12（见表 H.0.1-5/-6）")
    if code in ROOF_INDEX:
        i, row0 = ROOF_INDEX[code]
        return t["pdf"][i], t["book"][i], row0, 0
    if pdf_page is not None and row is not None:
        off = t["pdf"][0] - t["book"][0]
        return pdf_page, pdf_page - off, row, 0
    raise SystemExit(
        "屋面逐时表没有建立可靠的页/行索引（旧版按 per_page=16 猜，会把外墙行当屋面）。\n"
        "拒绝猜算。人工在 PDF 里找到该编号的屋面行后，用 --pdf-page <PDF 页> --row <页内 0 基行号> "
        "指定，或者直接把 24 个数用 --values 交回本工具缓存。")


def dump_page(pdf_page: int, row: int, out_png: Path) -> None:
    import cv2
    import numpy as np
    import pymupdf

    pdf = Path(data_dir()).parent / "国标" / "GB50736-2012 民用建筑供暖通风与空气调节设计规范（附条文说明）(1).pdf"
    if not pdf.is_file():
        sys.exit("找不到规范 PDF：%s" % pdf)
    doc = pymupdf.open(str(pdf))
    pix = doc[pdf_page - 1].get_pixmap(dpi=250)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
    img = cv2.cvtColor(img, cv2.COLOR_RGBA2BGR if pix.n == 4 else cv2.COLOR_RGB2BGR)
    img = np.rot90(img, 3)
    h = img.shape[0]
    band = max(60, h // 22)
    y0 = max(0, 120 + row * band - 30)
    crop = img[y0:y0 + band + 40, :]
    out_png.parent.mkdir(parents=True, exist_ok=True)
    cv2.imencode(".png", crop)[1].tofile(str(out_png))
    doc.close()


def validate(vals) -> list:
    if len(vals) != 24:
        raise SystemExit("需要 24 个数（1:00–24:00），收到 %d 个" % len(vals))
    vals = [float(v) for v in vals]
    if not all(15.0 <= v <= 55.0 for v in vals):
        raise SystemExit("有数值越界（15–55 ℃），请复核")
    worst = max(abs(vals[i + 1] - vals[i]) for i in range(23))
    if worst > 1.8:
        raise SystemExit("相邻时刻突变 %.1f ℃ > 1.8，像是串行了，请复核" % worst)
    return vals


def main(argv=None):
    ap = argparse.ArgumentParser(description="按需读取表H.0.1-1~4 的逐时冷负荷计算温度")
    ap.add_argument("--city", required=True)
    ap.add_argument("--kind", choices=["wall", "roof"], default="wall")
    ap.add_argument("--code", type=int, required=True, help="外墙 1–14 / 屋面 1–12（表H.0.1-5）")
    ap.add_argument("--orient", choices=ORIENTS, default="E", help="外墙朝向；屋面忽略")
    ap.add_argument("--values", help="24 个数，逗号分隔（1:00–24:00），用于写入缓存")
    ap.add_argument("--show", action="store_true", help="只查缓存")
    ap.add_argument("--emit-json", action="store_true", help="输出可粘进 rooms.json 的片段")
    ap.add_argument("--dump", action="store_true", help="导出该行的裁剪图，便于读图")
    ap.add_argument("--pdf-page", type=int, default=None,
                    help="（屋面）人工核过表后指定 PDF 页；与 --row 一起用")
    ap.add_argument("--row", type=int, default=None,
                    help="（屋面）人工核过表后指定页内 0 基行号")
    args = ap.parse_args(argv)

    base, why = resolve(args.city)
    if why:
        print("! " + why)
    t = TABLES[base]
    pdf_page, book_page, row, _ = locate(base, args.kind, args.code, args.orient,
                                         args.pdf_page, args.row)
    k = key(base, args.kind, args.code, args.orient)
    cache = load_cache()

    if args.values:
        vals = validate([v for v in args.values.replace("，", ",").split(",") if v.strip()])
        cache[k] = {"city": base, "kind": args.kind, "code": args.code,
                    "orient": args.orient if args.kind == "wall" else "",
                    "values": vals, "table": t["no"], "pdf_page": pdf_page,
                    "book_page": book_page, "level": "A"}
        save_cache(cache)
        print("已写入缓存：%s（%d 个值，%s PDF p%d）" % (k, len(vals), t["no"], pdf_page))
        return 0

    if args.show or args.emit_json:
        hit = cache.get(k)
        if args.emit_json:
            field = "t_wlq" if args.kind == "wall" else "t_wlm"
            if hit:
                # rooms.json 的 t_wlq/t_wlm 按「8:00→次日7:00」解释；缓存是 1:00–24:00，
                # 原样输出会让外墙逐时错位 +7 h（东墙 10 时峰值跑到 17 时）。
                print('"%s": %s,' % (field, json.dumps([round(v, 1) for v in _to_day8(hit["values"])])))
                print("// 以上已转成 8:00 起时序，可直接粘进 rooms.json；缓存里仍是 1:00–24:00")
            else:
                print("# 缓存里没有；先 --dump 然后用 --values 交回")
            return 0
        if hit:
            print("%s  表%s  PDF p%d / 书内 p%d  A 级" % (k, hit["table"], hit["pdf_page"], hit["book_page"]))
            print(json.dumps(hit["values"]))
        else:
            print("缓存里没有：%s" % k)
            print("查表位置：表%s（%s）PDF p%d / 书内 p%d，页内第 %d 行；朝向=%s"
                  % (t["no"], base, pdf_page, book_page, row + 1, ORIENT_CN.get(args.orient, "-")))
        return 0

    hit = cache.get(k)
    if hit:
        print("缓存命中：%s（表%s PDF p%d）" % (k, hit["table"], hit["pdf_page"]))
        print(json.dumps(hit["values"]))
        return 0
    print("缓存未命中：%s" % k)
    print("请读：表%s（%s）PDF p%d / 书内 p%d，页内第 %d 行，%s向 24 个值（1:00–24:00）"
          % (t["no"], base, pdf_page, book_page, row + 1, ORIENT_CN.get(args.orient, "-")))
    print("读回后用 --values 交回本工具，它会校验并缓存。")
    if args.dump:
        out = Path(tempfile.gettempdir()) / "ntfhjs_twl" / (
            "twl_%s_%s%d%s.png" % (base, args.kind, args.code,
                                   args.orient if args.kind == "wall" else ""))
        dump_page(pdf_page, row, out)
        print("已导出裁剪图：%s" % out)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
