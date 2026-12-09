#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 rooms.json（+ 框选/围护辨识的侧车）灌进「围护结构参数录入表 v6」。

一房间一行；表里不再有各朝向面积与窗墙比，面积只在 rooms.json 里，
窗墙比由 fill_room_detail.py 计算时自算。

用法：
    python fill_enclosure.py --template <围护结构参数录入表_v6.xlsx> \
        --rooms <rooms.json> --out <填好的表.xlsx> [--ac <ac_rooms 侧车.json>]

只写「能确定」的格：K 值、温湿度、换气次数、附加、门型、面积、净高。
名字/楼层/门宽门高若 rooms.json 没给，就保持表里原样（不编数）。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

try:
    import openpyxl
except ImportError:  # pragma: no cover
    sys.exit("缺少 openpyxl：pip install openpyxl")

SHEET = "围护参数"
FIRST_ROW = 5
LAST_ROW = 44

# 表列 -> rooms.json 取值路径
TEMPS_KEY = {
    "F": ("summer", "tn", 26), "G": ("summer", "rh", 50),
    "H": ("winter", "tn", 20), "I": ("winter", "rh", 40),
}
BETA_KEY = {"U": "N", "V": "E", "W": "S", "X": "W"}
BETA_DEFAULT = {"U": 5, "V": -5, "W": -20, "X": -5}
DOOR_TYPE_ALIAS = {
    "none": "无外门", "无": "无外门", "无外门": "无外门",
    "single": "一道门", "一道门": "一道门", "1": "一道门",
    "two": "两道门（有门斗）", "两道门（有门斗）": "两道门（有门斗）", "2": "两道门（有门斗）",
    "three": "三道门（两个门斗）", "三道门（两个门斗）": "三道门（两个门斗）", "3": "三道门（两个门斗）",
    "main": "公共建筑主要出入口", "主要出入口": "公共建筑主要出入口", "500": "公共建筑主要出入口",
}


def _num(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def norm_door(v):
    if v in (None, ""):
        return None
    key = str(v).strip().lower()
    return DOOR_TYPE_ALIAS.get(key) or DOOR_TYPE_ALIAS.get(str(v).strip())


def first_k(items):
    """从 [{'K':0.45,...}, ...] 取第一条的 K（同构造通常同 K）。"""
    for it in items or []:
        k = _num((it or {}).get("K"))
        if k is not None:
            return k
    return None


def floor_of(room):
    for key in ("floor", "storey", "level", "楼层"):
        if room.get(key) not in (None, ""):
            v = room[key]
            if isinstance(v, (int, float)):
                return int(v)
            m = re.search(r"(\d+)", str(v))
            if m:
                return int(m.group(1))
    code = str(room.get("code") or room.get("name") or "")
    m = re.match(r"\s*(\d+)\s*[FfＦ层]", code)
    if m:
        return int(m.group(1))
    return None


def build_rows(rooms, ac_rooms):
    """按 code 合并：rooms.json 为主，ac 侧车补 面积/名称/楼层。"""
    ac_idx = {}
    for r in ac_rooms or []:
        key = str(r.get("code") or r.get("name") or "").strip()
        if not key:
            continue
        if key in ac_idx:
            sys.stderr.write(
                "警告: ac 侧车里键 {} 重复（ac_rooms 新版会输出 code=id，"
                "重名房间请改 rooms_final 里的名称）\n".format(key))
        ac_idx[key] = r
    out = []
    for r in rooms:
        code = str(r.get("code") or r.get("name") or "").strip()
        ac = ac_idx.get(code) or {}
        area = _num(r.get("area")) or _num(ac.get("area"))
        name = r.get("name") or ac.get("name")
        out.append({"room": r, "ac": ac, "code": code, "name": name,
                    "area": area, "floor": floor_of(r) or floor_of(ac)})
    return out


def apply_row(ws, row, item):
    room, ac = item["room"], item["ac"]
    notes = []
    ws[f"A{row}"] = item["code"] + ("　" + str(item["name"]) if item["name"] and item["name"] != item["code"] else "")
    if item["floor"]:
        ws[f"B{row}"] = item["floor"]
    if item["area"]:
        ws[f"C{row}"] = round(item["area"], 2)
    h = _num(room.get("height")) or _num(ac.get("height")) or _num((room.get("envelope") or {}).get("height"))
    if h:
        ws[f"D{row}"] = h

    for col, (grp, key, dflt) in TEMPS_KEY.items():
        v = _num((room.get(grp) or {}).get(key))
        if v is not None:
            ws[f"{col}{row}"] = v

    env = room.get("envelope") or {}
    # J 列是「邻室（非空调）温度」：明细侧用的是各内围护自己的 t_neighbor，
    # 这里取第一个有值的（内墙 → 内门 → 内窗 → 楼板），不再让模板默认 12 ℃ 冒充。
    j_nei = None
    for grp in ("inner_wall", "inner_door", "inner_window", "slab"):
        for it in env.get(grp) or []:
            if isinstance(it, dict):
                v = _num(it.get("t_neighbor"))
                if v is not None:
                    j_nei = v
                    break
        if j_nei is not None:
            break
    if j_nei is not None:
        ws[f"J{row}"] = j_nei

    kmap = {"K": [env.get("wall")], "L": [env.get("curtain")], "N": [env.get("roof")],
            "O": [env.get("inner_wall")], "P": [env.get("inner_window")],
            "Q": [env.get("inner_door")], "R": [env.get("slab")], "S": [env.get("ground")]}
    for col, groups in kmap.items():
        items = []
        for g in groups:
            if isinstance(g, list):
                items.extend(g)
            elif isinstance(g, dict):
                items.append(g)
        k = first_k(items)
        if k is not None:
            ws[f"{col}{row}"] = k
    sc = None
    for it in env.get("curtain") or []:
        if isinstance(it, dict) and _num(it.get("SC")) is not None:
            sc = _num(it.get("SC"))
            break
    if sc is not None:
        ws[f"M{row}"] = sc

    w = room.get("winter") or {}
    infil = w.get("infil") or {}
    ach = _num(infil.get("ach")) if isinstance(infil, dict) else None
    if ach is None and isinstance(infil, dict) and infil.get("method") in (None, "ach"):
        ach = 0.5          # 表里已预设 0.5；老 rooms.json 没写就当 0.5，别空着
    if ach is not None:
        ws[f"T{row}"] = ach
    beta = w.get("beta") or {}
    for col, orient in BETA_KEY.items():
        v = _num(beta.get(orient))
        ws[f"{col}{row}"] = v if v is not None else BETA_DEFAULT[col]
    bf = _num(beta.get("wind"))
    ws[f"Y{row}"] = bf if bf is not None else 0

    door = w.get("door") or {}
    dtype = norm_door(door.get("type"))
    if dtype is None and not door:
        dtype = "无外门"   # 老 rooms.json 没有门信息：先按无外门，用户按图改
    if dtype:
        ws[f"AB{row}"] = dtype
    n = _num(door.get("n_floors"))
    if n:
        ws[f"AC{row}"] = int(n)
    width = _num(door.get("width")) or _num((room.get("envelope") or {}).get("door_width"))
    height = _num(door.get("height")) or _num((room.get("envelope") or {}).get("door_height"))
    if width:
        ws[f"AD{row}"] = width
    if height:
        ws[f"AE{row}"] = height
    kd = _num(door.get("K"))
    if kd is not None:
        ws[f"AF{row}"] = kd

    missing = []
    if not item["area"]:
        missing.append("面积")
    if not item["floor"]:
        missing.append("楼层")
    if ach is None:
        missing.append("换气次数")
    if not dtype:
        missing.append("外门类型")
    if j_nei is None and any(env.get(g) for g in ("inner_wall", "inner_door", "inner_window", "slab")):
        missing.append("邻室温度")
    return missing, notes


def main(argv=None):
    ap = argparse.ArgumentParser(description="把 rooms.json 灌进围护结构参数录入表 v6")
    ap.add_argument("--template", required=True, help="围护结构参数录入表_v6.xlsx")
    ap.add_argument("--rooms", required=True, help="rooms.json（列表）")
    ap.add_argument("--ac", help="ac_rooms.py 的侧车 JSON（可选，补面积/楼层/名称）")
    ap.add_argument("--env", help="envelope_lines.py 的侧车 JSON（可选，补各朝向围护面积/窗墙比）")
    ap.add_argument("--out", required=True, help="输出 xlsx")
    args = ap.parse_args(argv)

    tpl = Path(args.template)
    if not tpl.is_file():
        sys.exit("找不到模板：%s" % tpl)
    rooms = json.loads(Path(args.rooms).read_text(encoding="utf-8"))
    if isinstance(rooms, dict):
        rooms = rooms.get("rooms") or []
    ac_rooms = []
    if args.ac:
        raw = json.loads(Path(args.ac).read_text(encoding="utf-8"))
        ac_rooms = raw.get("rooms") if isinstance(raw, dict) else raw
        ac_rooms = ac_rooms or []

    env_rows = {}
    if args.env:
        # v6 表已取消各朝向面积/窗墙比列，--env 只为兼容老命令行保留，不再写任何格
        print("! --env 已忽略：v6 表不再有各朝向围护面积/窗墙比列，面积只在 rooms.json 里")
        raw = json.loads(Path(args.env).read_text(encoding="utf-8"))
        seq = raw.get("rooms") if isinstance(raw, dict) else raw
        for r in seq or []:
            k = str(r.get("code") or r.get("name") or "").strip()
            if k:
                env_rows[k] = r

    wb = openpyxl.load_workbook(str(tpl))
    if SHEET not in wb.sheetnames:
        sys.exit("模板里没有「%s」工作表" % SHEET)
    ws = wb[SHEET]

    rows = build_rows(rooms, ac_rooms)
    if len(rows) > LAST_ROW - FIRST_ROW + 1:
        print("! rooms.json 有 %d 间，表里只有 %d 行（%d–%d），多余的不写"
              % (len(rows), LAST_ROW - FIRST_ROW + 1, FIRST_ROW, LAST_ROW))
        rows = rows[: LAST_ROW - FIRST_ROW + 1]

    all_missing = []
    for i, item in enumerate(rows):
        r = FIRST_ROW + i
        missing, _ = apply_row(ws, r, item)
        if missing:
            all_missing.append((item["code"], missing))

    wb.save(args.out)
    print("写入 %d 间 → %s" % (len(rows), args.out))
    if all_missing:
        print("下面这些格没数据、保持原样（请在表里补）：")
        for code, miss in all_missing:
            print("  - %-10s %s" % (code, "、".join(miss)))
    if len(rows) < LAST_ROW - FIRST_ROW + 1:
        print("提醒：第 %d–%d 行仍是空的，用不到可留空或删行。"
              % (FIRST_ROW + len(rows), LAST_ROW))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
