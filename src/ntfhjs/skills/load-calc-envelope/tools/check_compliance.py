#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""check_compliance.py —— 公共建筑围护结构节能合规校验（GB50189-2015）

用法：
    python check_compliance.py --zone 夏热冬冷 --class 甲 --S 0.30 \
        --roof-D 2.6 --roof-K 0.45 --wall-D 2.2 --wall-K 0.55 \
        --wwr 0.88 --K 1.84 --SHGC 0.35 --orient E [--json 结果.json] [--quiet]

    python check_compliance.py --zone 夏热冬冷 --class 乙 --wall-K 0.9 --wwr 0.6 --K 2.6 --SHGC 0.48 --orient S

只校验**给了的参数**；给不全就当结论不成立（退出码 3），不拿缺省值凑结论。

判据来源：GB50189-2015 表 3.3.1-1~-6（甲类）与第 3.3.2 条 + 表 3.3.2-1/-2（乙类），
数据文件 `assets/gb50189_limits.json`（逐格带 PDF 页码，抽自规范 PDF 并渲染核对）。

退出码：0 全部满足 / 1 有超限 / 2 该气候区·类别未录入（明确拒答）/ 3 参数不全，结论不成立
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

ZONE_ALIASES = {
    "严寒A": "严寒A、B区", "严寒B": "严寒A、B区", "严寒a": "严寒A、B区", "严寒b": "严寒A、B区",
    "严寒": "严寒A、B区", "严寒C": "严寒C区", "严寒c": "严寒C区",
    "寒冷": "寒冷地区", "寒冷地区": "寒冷地区",
    "夏热冬冷": "夏热冬冷地区", "夏热冬冷地区": "夏热冬冷地区",
    "夏热冬暖": "夏热冬暖地区", "夏热冬暖地区": "夏热冬暖地区",
    "温和": "温和地区", "温和地区": "温和地区",
}


def norm_zone(z: str) -> str:
    z = (z or "").strip()
    return ZONE_ALIASES.get(z) or ZONE_ALIASES.get(z.replace("区", "")) or z


def band_hit(band: str, value: float) -> bool:
    """判断 value 落在 "≤0.20" / "0.20<WWR≤0.30" / "WWR>0.80" 这种档位里。"""
    if band is None:
        return True
    b = str(band).replace("WWR", "x").replace("D", "x").replace(" ", "")
    if b.startswith("≤"):
        return value <= float(b[1:]) + 1e-9
    if b.startswith("<"):
        return value < float(b[1:])
    if b.startswith(">"):
        return value > float(b[1:])
    if "≤x≤" in b or "x≤" in b or "<x≤" in b:
        lo, hi = b.split("x≤", 1)
        lo = lo.replace("x", "").replace("<", "").replace("≤", "")
        hi = hi[1:] if hi.startswith("≤") else hi
        low = float(lo) if lo else 0.0
        return low < value <= float(hi) + 1e-9
    return True


class Checker:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self.fatal = None

    def add(self, item: str, value, limit, ok: bool, basis: str, page=None) -> None:
        self.items.append({"item": item, "value": value, "limit": limit, "ok": ok,
                           "basis": basis, "page_pdf": page})

    @property
    def failed(self) -> list[dict]:
        return [i for i in self.items if not i["ok"]]


def check_jia(cl: Checker, q: dict, a) -> None:
    """甲类：表 3.3.1-x。q 是 quick_lookup 的扁平结构。"""
    tno = q.get("table", "")
    if a.roof_k is not None:
        if a.roof_d is None:
            cl.fatal = ("roof", "屋面 K 给了但没给热惰性 D —— 表按 D≤2.5 / D>2.5 两行，缺 D 判不了")
        else:
            lim = q["roof"]["D_le_2.5"] if a.roof_d <= 2.5 else q["roof"]["D_gt_2.5"]
            cl.add(f"屋面 K（D={a.roof_d:g}）", a.roof_k, lim, a.roof_k <= lim + 1e-9,
                   f"{tno} 屋面", q["roof"].get("page_pdf"))
    if a.wall_k is not None:
        if a.wall_d is None:
            cl.fatal = ("wall", "外墙 K 给了但没给热惰性 D —— 同上，缺 D 判不了")
        else:
            lim = q["wall"]["D_le_2.5"] if a.wall_d <= 2.5 else q["wall"]["D_gt_2.5"]
            cl.add(f"外墙 K（D={a.wall_d:g}）", a.wall_k, lim, a.wall_k <= lim + 1e-9,
                   f"{tno} 外墙", q["wall"].get("page_pdf"))
    if a.slab_air_k is not None and q.get("slab_air"):
        lim = q["slab_air"]["K"]
        cl.add("架空/外挑楼板 K", a.slab_air_k, lim, a.slab_air_k <= lim + 1e-9,
               f"{tno} 架空楼板", q["slab_air"].get("page_pdf"))
    if a.wwr is not None:
        band = next((b for b in q["window_by_WWR"] if band_hit(b["WWR"], a.wwr)), None)
        if band is None:
            cl.fatal = ("window", f"窗墙比 {a.wwr} 落不进任何档位")
            return
        if a.k is not None:
            cl.add(f"外窗/透光幕墙 K（WWR={a.wwr:g}）", a.k, band["K"], a.k <= band["K"] + 1e-9,
                   f"{tno} 外窗 {band['WWR']}", band.get("page_pdf"))
        if a.shgc is None:
            cl.fatal = ("shgc", "没给 SHGC —— 甲类外窗有 SHGC 限值，缺它结论不成立")
        else:
            key = "SHGC_N" if (a.orient or "E").upper().startswith("N") else "SHGC_ESW"
            lim = band.get(key)
            if lim is None:
                cl.fatal = ("shgc", f"{band['WWR']} 档规范未给 SHGC 限值（原文为「—」），该项不判")
            else:
                orient = "北" if key == "SHGC_N" else "东/南/西"
                cl.add(f"外窗 SHGC（{orient} 向）", a.shgc, lim, a.shgc <= lim + 1e-9,
                       f"{tno} 外窗 {band['WWR']}", band.get("page_pdf"))
    if a.roof_glazing:
        rg = q.get("roof_glazing") or {}
        if a.k is not None and rg.get("K") is not None:
            cl.add("屋顶透光 K", a.k, rg["K"], a.k <= rg["K"] + 1e-9, f"{tno} 屋顶透光", rg.get("page_pdf"))
        if a.shgc is not None and rg.get("SHGC_ESW") is not None:
            cl.add("屋顶透光 SHGC", a.shgc, rg["SHGC_ESW"], a.shgc <= rg["SHGC_ESW"] + 1e-9,
                   f"{tno} 屋顶透光", rg.get("page_pdf"))


def check_yi(cl: Checker, q: dict, a) -> None:
    """乙类：表 3.3.2-1/-2，单列 K，SHGC 不分朝向。"""
    tno = q.get("table", "3.3.2")
    if a.roof_k is not None and q.get("roof_K") is not None:
        cl.add("屋面 K", a.roof_k, q["roof_K"], a.roof_k <= q["roof_K"] + 1e-9, f"{tno} 屋面")
    if a.wall_k is not None and q.get("wall_K") is not None:
        cl.add("外墙 K", a.wall_k, q["wall_K"], a.wall_k <= q["wall_K"] + 1e-9, f"{tno} 外墙")
    if a.slab_air_k is not None and q.get("slab_air_K") is not None:
        cl.add("架空/外挑楼板 K", a.slab_air_k, q["slab_air_K"], a.slab_air_k <= q["slab_air_K"] + 1e-9,
               f"{tno} 架空楼板")
    if a.k is not None and q.get("single_facade_K") is not None:
        cl.add("单一立面外窗 K", a.k, q["single_facade_K"], a.k <= q["single_facade_K"] + 1e-9,
               f"{tno} 外窗")
    if a.shgc is not None:
        lim = q.get("single_facade_SHGC")
        if lim is None:
            cl.fatal = ("shgc", "该气候区乙类规范未给 SHGC 限值（原文为「—」），该项不判")
        else:
            cl.add("单一立面外窗 SHGC（不分朝向）", a.shgc, lim, a.shgc <= lim + 1e-9, f"{tno} 外窗")
    if a.roof_glazing:
        if a.k is not None and q.get("roof_glazing_K") is not None:
            cl.add("屋顶透光 K", a.k, q["roof_glazing_K"], a.k <= q["roof_glazing_K"] + 1e-9,
                   f"{tno} 屋顶透光")
        if a.shgc is not None and q.get("roof_glazing_SHGC") is not None:
            cl.add("屋顶透光 SHGC", a.shgc, q["roof_glazing_SHGC"],
                   a.shgc <= q["roof_glazing_SHGC"] + 1e-9, f"{tno} 屋顶透光")


def main() -> int:
    ap = argparse.ArgumentParser(description="GB50189-2015 围护结构热工合规校验（甲类/乙类）")
    ap.add_argument("--zone", default="夏热冬冷", help="气候区：严寒A/严寒B/严寒C/寒冷/夏热冬冷/夏热冬暖/温和")
    ap.add_argument("--class", dest="cls", default="甲", choices=["甲", "乙", "甲类", "乙类"], help="建筑类别")
    ap.add_argument("--S", type=float, help="体形系数（严寒/寒冷表要）")
    ap.add_argument("--roof-D", type=float, dest="roof_d", help="屋面热惰性指标 D")
    ap.add_argument("--roof-K", type=float, dest="roof_k", help="屋面传热系数 K")
    ap.add_argument("--wall-D", type=float, dest="wall_d", help="外墙热惰性指标 D")
    ap.add_argument("--wall-K", type=float, dest="wall_k", help="外墙传热系数 K")
    ap.add_argument("--slab-air-K", type=float, dest="slab_air_k", help="架空/外挑楼板 K")
    ap.add_argument("--wwr", type=float, help="单一立面窗墙面积比 WWR")
    ap.add_argument("--K", type=float, dest="k", help="外窗/透光幕墙传热系数")
    ap.add_argument("--SHGC", type=float, dest="shgc", help="太阳得热系数")
    ap.add_argument("--orient", default="E", help="立面朝向 E/S/W/N（甲类 SHGC 分档用）")
    ap.add_argument("--roof-glazing", action="store_true", help="校验屋顶透光部分")
    ap.add_argument("--limits", help="gb50189_limits.json 路径（默认用技能自带 assets）")
    ap.add_argument("--json", dest="json_out", help="把结果写成 JSON")
    ap.add_argument("--quiet", action="store_true", help="只打结论")
    args = ap.parse_args()

    limits_path = Path(args.limits) if args.limits else Path(__file__).resolve().parent.parent / "assets" / "gb50189_limits.json"
    if not limits_path.exists():
        print(f"[错误] 找不到限值库：{limits_path}（应随技能放在 assets/ 下）")
        return 2
    limits = json.loads(limits_path.read_text(encoding="utf-8"))

    zone = norm_zone(args.zone)
    cls = "甲类" if args.cls.startswith("甲") else "乙类"
    ql = limits.get("quick_lookup") or {}
    q = None
    for cand in (f"{zone}_{cls}", f"{zone.replace('地区', '')}_{cls}", f"{zone.replace('区', '')}_{cls}"):
        if cand in ql:
            q = ql[cand]
            break
    if q is None:
        print(f"[拒答] {zone}·{cls} 的限值未录入（已录入：{', '.join(ql)}）。")
        print("       不拿别的气候区/类别凑数；要补就把该表的行列录进 assets/gb50189_limits.json。")
        return 2

    cl = Checker()
    if cls == "甲类":
        check_jia(cl, q, args)
    else:
        check_yi(cl, q, args)

    if cl.fatal:
        where, why = cl.fatal
        print(f"[结论不成立] {why}")
        if not args.quiet and cl.items:
            print("已判项：")
            for i in cl.items:
                print(f"  {'✓' if i['ok'] else '✗'} {i['item']}：{i['value']:g} ≤ {i['limit']:g}"
                      f"　（{i['basis']}" + (f" PDF p{i['page_pdf']}" if i.get("page_pdf") else "") + "）")
        return 3

    if not cl.items:
        print("[拒答] 没有给任何可校验的参数（K / SHGC / WWR / D）。")
        return 3

    for i in cl.items:
        mark = "✓" if i["ok"] else "✗"
        page = f"（PDF p{i['page_pdf']}）" if i.get("page_pdf") else ""
        print(f"  {mark} {i['item']}：{i['value']:g} ≤ {i['limit']:g}　{i['basis']}{page}")

    fail = cl.failed
    if fail:
        print(f"\n[超限] {len(fail)} 项不满足 {zone}·{cls} 限值：")
        for i in fail:
            print(f"  - {i['item']}：实测 {i['value']:g}，限值 {i['limit']:g}，超 {i['value'] - i['limit']:+.3f}")
        print("  处置：换做法/玻璃，或按 GB50189 第 3.4 节做权衡判断（本项目未做，不能口头放行）。")
    else:
        print(f"\n[通过] {len(cl.items)} 项全部满足 {zone}·{cls} 限值。")

    if args.json_out:
        Path(args.json_out).write_text(json.dumps({
            "zone": zone, "class": cls, "table": q.get("table"),
            "items": cl.items, "passed": not fail, "failed": len(fail),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"结果已写入 {args.json_out}")

    return 0 if not fail else 1


if __name__ == "__main__":
    sys.exit(main())
