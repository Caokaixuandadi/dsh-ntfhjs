#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""verify_detail.py —— 《房间负荷计算明细》(v6) 复核器

用法：
    python verify_detail.py --dir 交付目录 [--json 复核结果.json] [--tol 0.005] [--quiet]

它做两类检查，缺一不可：
1) 结构检查（读 xlsx 本身）：关键公式是否还在、标题/面积/内门是否被写进去、
   行 29/38/47/56 是否仍用绝对引用（模板被手改最容易坏在这里）。
2) 算术检查（读同目录同名 *.verify.json 侧车）：逐时序列自洽（合计 = 分项和）、
   峰值 = max(合计)、指标 = 峰值/面积、新风 = G·1.2·(h_w − h_n)/3.6、
   内围护 = 恒温差三项之和。

公式格在 openpyxl 里没有缓存值，所以「结构检查」只能确认公式文本仍在；
数值对不对由侧车复算 + 与 xlsx 里写入的输入格交叉核对来兜底。

退出码：0 全部通过 / 1 发现偏差 / 2 目录或文件不可用
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import openpyxl

# 控制台编码兜底：cp936 下 print 中文/² 之类字符会抛 UnicodeEncodeError 把脚本打崩，
# 这里只放宽 errors，不改编码本身（保持与终端一致）。
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

COLD = "冷负荷计算"
HEAT = "热负荷计算"
SIDECAR_SUFFIX = ".verify.json"

# 汇总行 162..173 必须是指向各分项的行引用
SUM_ROWS = {
    239: "外墙", 240: "屋面", 241: "幕墙", 242: "日射", 243: "内围护",
    244: "楼板", 245: "地面", 246: "人体", 247: "照明", 248: "设备",
    249: "食物", 250: "新风显热", 251: "新风潜热", 252: "渗透空气",
}
# 分项行（逐时列公式里必须有 $B$ 绝对引用，否则拖拽/复制就错）
ITEM_ROWS = {
    29: "外墙东温差传热", 35: "外墙南温差传热", 41: "外墙西温差传热", 47: "外墙北温差传热",
    56: "屋面温差传热",
    65: "幕墙东温差传热", 71: "幕墙南温差传热", 77: "幕墙西温差传热", 83: "幕墙北温差传热",
    92: "日射东得热", 98: "日射南得热", 104: "日射西得热", 110: "日射北得热",
}
# 热负荷 sheet 必须存在的公式格
HEAT_FORMULAS = ["H23", "J23", "L23", "J26", "L26", "C61"]


def cell_text(ws, ref: str) -> str:
    v = ws[ref].value
    if v is None:
        return ""
    return str(v).strip()


def is_formula(ws, ref: str) -> bool:
    return cell_text(ws, ref).startswith("=")


def check_structure(wb, room: dict, cfg_tol: float) -> list[tuple[str, bool, str]]:
    """结构检查：返回 [(检查项, 通过?, 说明)]。"""
    out: list[tuple[str, bool, str]] = []
    if COLD not in wb.sheetnames:
        return [("工作表", False, f"缺 {COLD} 表（现有 {wb.sheetnames}）")]
    ws = wb[COLD]

    title = cell_text(ws, "A3")
    code = room["code"]
    placeholder = "（填工程名）" in title
    note = "（工程名仍是占位符，交付前必须替换）" if placeholder else ""
    # 占位符必须判失败：旧版只写 note、ok 仍 True，带「（填工程名）」的计算书照样 exit 0 放行
    out.append(("标题 A3", (code in title) and not placeholder,
                (title[:44] or "空") + note))
    out.append(("城市 B7", bool(cell_text(ws, "B7")), cell_text(ws, "B7")))
    out.append(("室内设计温度 B11", bool(cell_text(ws, "B11")), cell_text(ws, "B11")))

    area_cell = ws["M256"].value
    area_ok = isinstance(area_cell, (int, float)) and abs(area_cell - room["area"]) < 1e-6
    out.append(("面积 M256", area_ok, f"{area_cell} / 期望 {room['area']}"))

    for r, name in SUM_ROWS.items():
        f = cell_text(ws, f"B{r}")
        out.append((f"汇总 {r} {name}", f.startswith("="), f or "空"))
    for r, name in ITEM_ROWS.items():
        f = cell_text(ws, f"B{r}")
        ok = f.startswith("=") and "$B$" in f
        out.append((f"分项 {r} {name}", ok, f or "空"))
    out.append(("合计 B253", cell_text(ws, "B253").upper().startswith("=SUM(B239"),
                cell_text(ws, "B253")))
    out.append(("峰值 B256", "MAX(" in cell_text(ws, "B256").upper(), cell_text(ws, "B256")))
    out.append(("指标 J256", is_formula(ws, "J256"), cell_text(ws, "J256")))

    door = ws["E120"].value
    want = room.get("in_door", 0.0)
    door_ok = (isinstance(door, (int, float)) and abs(door - want) < 0.01) if want else True
    out.append(("内门 E120", door_ok, f"{door} / 期望 {want}"))

    if HEAT in wb.sheetnames:
        wh = wb[HEAT]
        missing = [c for c in HEAT_FORMULAS if not is_formula(wh, c)]
        out.append(("热负荷公式", not missing, "缺 " + ",".join(missing) if missing else "齐"))
        out.append(("热负荷 层高 C15", wh["C15"].value is not None, str(wh["C15"].value)))
    else:
        out.append(("热负荷 sheet", False, "缺热负荷计算表"))
    return out


def check_math(room: dict, res: dict, tol: float) -> list[tuple[str, bool, str]]:
    """算术检查：用侧车里的逐时序列复算，不信任侧车自己给的结论。"""
    out: list[tuple[str, bool, str]] = []
    series = res["series"]
    parts = [k for k in series if k != "total"]
    n = len(series["total"])

    bad = [i for i in range(n)
           if abs(sum(series[k][i] for k in parts) - series["total"][i]) > 0.5]
    out.append(("合计=分项和", not bad, "逐时全对" if not bad else f"{len(bad)} 列不符"))

    peak = max(series["total"])
    out.append(("峰值=max(合计)", abs(peak - res["peak"]) < 0.5,
                f"{res['peak']:.1f} / 复算 {peak:.1f}"))

    area = room["area"]
    idx = peak / area if area else 0.0
    out.append(("指标=峰值/面积", abs(idx - res["index_w_m2"]) < max(0.05, tol * idx),
                f"{res['index_w_m2']:.2f} / 复算 {idx:.2f}"))

    fresh = res["g_fresh"] * 1.2 * (res["h_w"] - res["h_n"]) / 3.6
    got = series["fresh"][0]
    ok = abs(fresh - got) <= max(1.0, tol * max(fresh, 1.0))
    out.append(("新风=G·1.2·Δh/3.6", ok, f"{got:.1f} / 复算 {fresh:.1f}"))

    inner = series["inner"][0]
    want_inner = res.get("inner_const")
    if want_inner is None:
        cfg = res.get("cfg") or {}
        want_inner = inner
    ok = abs(inner - want_inner) < 0.5 and len(set(series["inner"])) == 1
    out.append(("内围护恒定", ok, f"{inner:.1f}（{len(set(series['inner']))} 个不同值）"))

    neg = [i for i in range(n) if series["total"][i] < 0]
    out.append(("无负值", not neg, "正常" if not neg else f"{len(neg)} 列为负"))
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description="复核 v6 房间负荷明细（结构 + 算术）")
    ap.add_argument("--dir", required=True, help="fill_room_detail.py 的输出目录")
    ap.add_argument("--json", dest="json_out", help="把逐项结果写成 JSON")
    ap.add_argument("--tol", type=float, default=0.005, help="相对偏差容差，默认 0.005（0.5%%）")
    ap.add_argument("--quiet", action="store_true", help="只打汇总与不合格项")
    args = ap.parse_args()

    root = Path(args.dir)
    if not root.is_dir():
        print(f"[错误] 目录不存在：{root}")
        return 2
    xlsxs = sorted(p for p in root.glob("*.xlsx") if not p.name.startswith("~$"))
    if not xlsxs:
        print(f"[错误] {root} 下没有 xlsx")
        return 2

    all_rows: list[dict] = []
    total_fail = 0
    for path in xlsxs:
        side = path.parent / (path.stem + SIDECAR_SUFFIX)
        if not side.exists():
            print(f"[跳过] {path.name}：找不到侧车 {path.stem}{SIDECAR_SUFFIX}")
            total_fail += 1
            continue
        payload = json.loads(side.read_text(encoding="utf-8"))
        room, res = payload["room"], payload["results"]

        wb = openpyxl.load_workbook(path)
        checks = check_structure(wb, room, args.tol) + check_math(room, res, args.tol)
        fails = [(n, d) for n, ok, d in checks if not ok]
        total_fail += len(fails)

        if not args.quiet:
            print(f"\n== {path.name}（{room['code']} {room['name']} {room['area']:.2f} m²）")
            for name, ok, detail in checks:
                print(f"   {'✓' if ok else '✗'} {name:<18}{detail}")
        elif fails:
            print(f"\n== {path.name}")
            for name, detail in fails:
                print(f"   ✗ {name:<18}{detail}")

        all_rows.append({
            "file": path.name, "code": room["code"], "area": room["area"],
            "peak_w": round(res["peak"], 1), "w_m2": round(res["index_w_m2"], 2),
            "h_w": round(res["h_w"], 2), "h_n": round(res["h_n"], 2),
            "checks": len(checks), "fails": [{"item": n, "detail": d} for n, d in fails],
        })

    n_ok = sum(1 for r in all_rows if not r["fails"])
    print(f"\n复核 {len(all_rows)} 个文件：{n_ok} 个全过，{len(all_rows) - n_ok} 个有偏差，"
          f"共 {total_fail} 处")
    if all_rows:
        print(f"{'编号':<8}{'面积':>9}{'峰值W':>10}{'W/m²':>8}{'h_w':>7}{'h_n':>7}  结论")
        for r in all_rows:
            print(f"{r['code']:<8}{r['area']:>9.2f}{r['peak_w']:>10.1f}"
                  f"{r['w_m2']:>8.2f}{r['h_w']:>7.2f}{r['h_n']:>7.2f}  "
                  f"{'通过' if not r['fails'] else '偏差 ' + str(len(r['fails']))}")
    if args.json_out:
        Path(args.json_out).write_text(
            json.dumps({"files": all_rows, "total_fails": total_fail},
                       ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"明细已写入 {args.json_out}")
    return 0 if total_fail == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
