#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""把 rooms.json（+ 框选/围护辨识的侧车）灌进「围护结构参数录入表 v7」。

一房间一行；表里不再有各朝向面积与窗墙比，窗墙比由 fill_room_detail.py
计算时自算。幕墙列写 SHGC（v7 起由 SC 改名），rooms.json 若只给 SC 则按
SHGC = 0.87×SC 换算；若同时给 SHGC/SC，以 SHGC 为准。
v7 新增的「围护结构详细」页会从 rooms.json / --env 侧车补各朝向面积、
内墙（邻空调/邻非空调）面积与邻室温度（默认 27.5/18、30/12）。

用法：
    python fill_enclosure.py --template <围护结构参数录入表_v7.xlsx> \
        --rooms <rooms.json> --out <填好的表.xlsx> [--ac <ac_rooms 侧车.json>] \
        [--env <围护详细侧车.json>]

--env 支持两种写法（都按 code 或 name 匹配房间）：
  1) 显式面积：每项含 wall/window/door/curtain（{E,S,W,N} 或 [{F,orient}]）、
     inner_wall_ac/inner_wall_nonac、inner_window_ac/inner_window_nonac（m²），
     可选 t_ac_summer/t_ac_winter/t_nonac_summer/t_nonac_winter；
  2) 长度：含 外墙/幕墙/外窗/内墙1/内墙2（m）与 L_E/L_S/L_W/L_N（m），
     外墙/幕墙/外窗按 L_* 比例分摊到东南西北，乘以 height_ext（或层高/净高/房间height），
     内墙1/内墙2 乘以 height_net（或净高/房间height）；
     也可用 wall_E/wall_S/wall_W/wall_N 这类平铺面积名。

只写「能确定」的格：K 值、SHGC、温湿度、换气次数、附加、门型、面积、净高。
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
DETAIL_SHEET = "围护结构详细"
FIRST_ROW = 5
LAST_ROW = 44
DETAIL_FIRST_ROW = 4
DETAIL_LAST_ROW = 43
SHGC_PER_SC = 0.87

# 表列 -> rooms.json 取值路径（v7：J 列邻室温度已删，列位左移）
TEMPS_KEY = {
    "F": ("summer", "tn", 26), "G": ("summer", "rh", 50),
    "H": ("winter", "tn", 20), "I": ("winter", "rh", 40),
}
BETA_KEY = {"T": "N", "U": "E", "V": "S", "W": "W"}
BETA_DEFAULT = {"T": 5, "U": -5, "V": -20, "W": -5}
# 传热系数列
KMAP = {
    "wall": "J", "curtain": "K", "roof": "M", "inner_wall": "N",
    "inner_window": "O", "inner_door": "P", "slab": "Q", "ground": "R",
}
DOOR_TYPE_ALIAS = {
    "none": "无外门", "无": "无外门", "无外门": "无外门",
    "single": "一道门", "一道门": "一道门", "1": "一道门",
    "two": "两道门（有门斗）", "两道门（有门斗）": "两道门（有门斗）", "2": "两道门（有门斗）",
    "three": "三道门（两个门斗）", "三道门（两个门斗）": "三道门（两个门斗）", "3": "三道门（两个门斗）",
    "main": "公共建筑主要出入口", "主要出入口": "公共建筑主要出入口", "500": "公共建筑主要出入口",
}
ORIS = ("E", "S", "W", "N")
ORI_CN = {"E": "东", "S": "南", "W": "西", "N": "北"}


def _num(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _get(d, *keys):
    if not isinstance(d, dict):
        return None
    for k in keys:
        if k in d and d[k] not in (None, ""):
            return d[k]
    return None


def as_items(v):
    if v is None:
        return []
    if isinstance(v, dict):
        return [v]
    if isinstance(v, list):
        return v
    return []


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


def glass_shgc(items):
    """优先取 SHGC；只有 SC 时按 SHGC = 0.87×SC 换算。"""
    for it in as_items(items):
        if not isinstance(it, dict):
            continue
        shgc = _num(it.get("SHGC")) if _num(it.get("SHGC")) is not None else None
        if shgc is not None:
            return shgc
        sc = _num(it.get("SC"))
        if sc is not None:
            return round(sc * SHGC_PER_SC, 4)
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


# ---------------------------------------------------------------- 围护详细页
def _vec_from_items(items):
    """把 [{F, orient}, ...] 累加为 E/S/W/N 向量。"""
    v = {o: 0.0 for o in ORIS}
    for it in as_items(items):
        if not isinstance(it, dict):
            continue
        f = _num(_get(it, "F", "area", "面积"))
        if f is None:
            continue
        o = str(_get(it, "orient", "orientation", "朝向") or "").upper()
        if o in ("东", "E"):
            v["E"] += f
        elif o in ("南", "S"):
            v["S"] += f
        elif o in ("西", "W"):
            v["W"] += f
        elif o in ("北", "N"):
            v["N"] += f
    return v


def _vec_from_mapping(m):
    v = {o: 0.0 for o in ORIS}
    if not isinstance(m, dict):
        return v
    for o in ORIS:
        val = _num(_get(m, o, o.lower(), ORI_CN[o]))
        if val is not None:
            v[o] = val
    return v


def _vec_any(d, *names):
    """取 {E,S,W,N} 面积（dict 或 [{F,orient}] 列表）。"""
    if not isinstance(d, dict):
        return {o: 0.0 for o in ORIS}
    for n in names:
        val = d.get(n)
        if val is None:
            continue
        if isinstance(val, dict):
            v = _vec_from_mapping(val)
            if any(v.values()):
                return v
        elif isinstance(val, list):
            v = _vec_from_items(val)
            if any(v.values()):
                return v
        elif isinstance(val, (int, float)):
            # 平铺标量（无朝向）不在这里处理，避免覆盖长度模式
            continue
    # 平铺键：wall_E / 外墙E / 外墙东 / 外墙_E
    v = {o: 0.0 for o in ORIS}
    hit = False
    for n in names:
        for o in ORIS:
            for key in (f"{n}_{o}", f"{n}{o}", f"{n}_{ORI_CN[o]}", f"{n}{ORI_CN[o]}"):
                if key in d:
                    val = _num(d.get(key))
                    if val is not None:
                        v[o] = val
                        hit = True
    return v if hit else {o: 0.0 for o in ORIS}


def _inner_is_ac(it, room):
    if not isinstance(it, dict):
        return False
    for k in ("neighbor", "neighbor_type", "nei_type", "class", "ac", "邻室"):
        if k in it and it[k] not in (None, ""):
            s = str(it[k]).strip().lower()
            if s in ("ac", "air", "空调", "yes", "true", "1", "内墙1", "邻空调"):
                return True
            if s in ("nonac", "non_ac", "non-ac", "非空调", "no", "false", "0", "内墙2", "邻非空调"):
                return False
    name = str(_get(it, "name", "type", "名称") or "")
    name_n = name.replace(" ", "")
    if "内墙1" in name_n or "内墙 1" in name or "邻空调" in name:
        return True
    if "内墙2" in name_n or "内墙 2" in name or "非空调" in name:
        return False
    tn = _num(it.get("t_neighbor"))
    if tn is not None:
        tn_in = _num((room.get("summer") or {}).get("tn")) or 26.0
        return abs(tn - tn_in) <= 3.0
    return False


def detail_areas(room, env_row):
    """返回 v7「围护结构详细」页需要的一行：各朝向面积 + 内围护 + 邻室温度。"""
    env = room.get("envelope") or {}
    ev = env_row if isinstance(env_row, dict) else {}
    out = {
        "wall": {o: 0.0 for o in ORIS},
        "window": {o: 0.0 for o in ORIS},
        "door": {o: 0.0 for o in ORIS},
        "curtain": {o: 0.0 for o in ORIS},
        "iw_ac": 0.0, "iw_non": 0.0,
        "iwin_ac": 0.0, "iwin_non": 0.0,
        "t_ac_s": 27.5, "t_ac_w": 18.0,
        "t_non_s": 30.0, "t_non_w": 12.0,
    }
    # 邻室温度（可覆盖）
    out["t_ac_s"] = _num(_get(ev, "t_ac_summer", "t_ac_s", "ac_summer")) or out["t_ac_s"]
    out["t_ac_w"] = _num(_get(ev, "t_ac_winter", "t_ac_w", "ac_winter")) or out["t_ac_w"]
    out["t_non_s"] = _num(_get(ev, "t_nonac_summer", "t_non_s", "nonac_summer")) or out["t_non_s"]
    out["t_non_w"] = _num(_get(ev, "t_nonac_winter", "t_non_w", "nonac_winter")) or out["t_non_w"]

    # 长度模式（如 env38_color.json）：外墙/幕墙/外窗/内墙1/内墙2 + L_E..L_N
    cn_len_keys = ("外墙", "幕墙", "外窗", "内墙1", "内墙2")
    length_mode = any(k in ev for k in cn_len_keys)
    if length_mode:
        def hval(*keys):
            for src in (ev, room):
                v = _num(_get(src, *keys))
                if v is not None and v > 0:
                    return v
            return _num(room.get("height")) or 0.0

        h_ext = hval("height_ext", "storey_height", "层高", "height")
        h_net = hval("height_net", "height", "净高")
        Ls = {o: _num(ev.get("L_" + o)) or 0.0 for o in ORIS}
        tot = sum(Ls.values())
        if tot > 0:
            share = {o: Ls[o] / tot for o in ORIS}
        else:
            share = {o: (1.0 if o == "E" else 0.0) for o in ORIS}

        def split_len(val, h):
            n = _num(val)
            if n is None:
                return {o: 0.0 for o in ORIS}
            return {o: n * h * share[o] for o in ORIS}

        out["wall"] = split_len(ev.get("外墙"), h_ext)
        out["curtain"] = split_len(ev.get("幕墙"), h_ext)
        out["window"] = split_len(ev.get("外窗"), h_ext)
        if "外门" in ev:
            out["door"] = split_len(ev.get("外门"), h_ext)
        out["iw_ac"] = (_num(ev.get("内墙1")) or 0.0) * h_net
        out["iw_non"] = (_num(ev.get("内墙2")) or 0.0) * h_net
        iw1 = (_num(ev.get("内墙1")) or 0.0) * h_net
        iw2 = (_num(ev.get("内墙2")) or 0.0) * h_net
        # 内窗若给了长度，按同高度算；没有则 0
        if "内窗1" in ev or "内窗2" in ev:
            out["iwin_ac"] = (_num(ev.get("内窗1")) or 0.0) * h_net
            out["iwin_non"] = (_num(ev.get("内窗2")) or 0.0) * h_net
        return out

    # 显式面积模式（优先）: wall/window/door/curtain 可为 {E,S,W,N} 或 [{F,orient}]
    out["wall"] = _vec_any(ev, "wall", "外墙面积", "外墙")
    out["window"] = _vec_any(ev, "window", "外窗面积", "外窗", "outer_window")
    out["door"] = _vec_any(ev, "door", "外门面积", "外门", "outer_door")
    out["curtain"] = _vec_any(ev, "curtain", "幕墙面积", "玻璃幕墙", "幕墙")

    def inner_area(keys):
        for k in keys:
            if k in ev:
                v = _num(ev.get(k))
                if v is not None:
                    return v
        return None

    iw_ac = inner_area(("inner_wall_ac", "内墙1面积", "内墙邻空调", "内墙1"))
    iw_non = inner_area(("inner_wall_nonac", "内墙2面积", "内墙邻非空调", "内墙2"))
    iwin_ac = inner_area(("inner_window_ac", "内窗1面积", "内窗邻空调", "内窗1"))
    iwin_non = inner_area(("inner_window_nonac", "内窗2面积", "内窗邻非空调", "内窗2"))

    if any(v is not None for v in (iw_ac, iw_non, iwin_ac, iwin_non)):
        out["iw_ac"] = iw_ac or 0.0
        out["iw_non"] = iw_non or 0.0
        out["iwin_ac"] = iwin_ac or 0.0
        out["iwin_non"] = iwin_non or 0.0
        return out

    # 回退：直接用 rooms.json 的标准 envelope
    if not any(out["wall"].values()):
        out["wall"] = _vec_from_items(env.get("wall"))
    if not any(out["curtain"].values()):
        out["curtain"] = _vec_from_items(env.get("curtain"))
    if not any(out["window"].values()):
        out["window"] = _vec_from_items(_get(env, "window", "outer_window") or [])
    if not any(out["door"].values()):
        dgrp = _get(env, "door", "outer_door")
        if dgrp:
            out["door"] = _vec_from_items(dgrp)
        else:
            door = _get(room, "door") or {}
            if isinstance(door, dict) and _num(door.get("F")) is not None:
                o = str(door.get("orient") or door.get("orientation") or "").upper()
                if o in ORIS:
                    out["door"][o] = _num(door.get("F")) or 0.0

    for grp, target_ac, target_non in (
        ("inner_wall", "iw_ac", "iw_non"),
        ("inner_window", "iwin_ac", "iwin_non"),
    ):
        ac = non = 0.0
        for it in as_items(env.get(grp)):
            if not isinstance(it, dict):
                continue
            f = _num(_get(it, "F", "area", "面积"))
            if f is None:
                continue
            if _inner_is_ac(it, room):
                ac += f
            else:
                non += f
        out[target_ac] += ac
        out[target_non] += non
    return out


def write_detail_row(ws, row, d):
    """写「围护结构详细」一行（A 列公式由模板保留）。"""
    for i, o in enumerate(ORIS):
        ws.cell(row=row, column=2 + i).value = round(d["wall"][o], 2)     # B–E 外墙 东/南/西/北
        ws.cell(row=row, column=6 + i).value = round(d["window"][o], 2)   # F–I 外窗
        ws.cell(row=row, column=10 + i).value = round(d["door"][o], 2)    # J–M 外门
        ws.cell(row=row, column=14 + i).value = round(d["curtain"][o], 2) # N–Q 玻璃幕墙
    # R–T 内墙（邻空调）：面积 / 邻室夏 / 邻室冬
    ws.cell(row=row, column=18).value = round(d["iw_ac"], 2)
    ws.cell(row=row, column=19).value = d["t_ac_s"]
    ws.cell(row=row, column=20).value = d["t_ac_w"]
    # U–W 内墙（邻非空调）
    ws.cell(row=row, column=21).value = round(d["iw_non"], 2)
    ws.cell(row=row, column=22).value = d["t_non_s"]
    ws.cell(row=row, column=23).value = d["t_non_w"]
    # X–Z 内窗（邻空调）
    ws.cell(row=row, column=24).value = round(d["iwin_ac"], 2)
    ws.cell(row=row, column=25).value = d["t_ac_s"]
    ws.cell(row=row, column=26).value = d["t_ac_w"]
    # AA–AC 内窗（邻非空调）
    ws.cell(row=row, column=27).value = round(d["iwin_non"], 2)
    ws.cell(row=row, column=28).value = d["t_non_s"]
    ws.cell(row=row, column=29).value = d["t_non_w"]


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
    for grp, col in KMAP.items():
        k = first_k(as_items(env.get(grp)))
        if k is not None:
            ws[f"{col}{row}"] = k

    shgc = glass_shgc(env.get("curtain"))
    if shgc is not None:
        ws[f"L{row}"] = shgc

    w = room.get("winter") or {}
    infil = w.get("infil") or room.get("infil") or {}
    ach = _num(infil.get("ach")) if isinstance(infil, dict) else None
    if ach is None and isinstance(infil, dict) and infil.get("method") in (None, "ach"):
        ach = 0.5          # 表里已预设 0.5；老 rooms.json 没写就当 0.5，别空着
    if ach is not None:
        ws[f"S{row}"] = ach
    beta = w.get("beta") or room.get("beta") or {}
    for col, orient in BETA_KEY.items():
        v = _num(beta.get(orient))
        ws[f"{col}{row}"] = v if v is not None else BETA_DEFAULT[col]
    bf = _num(beta.get("wind"))
    ws[f"X{row}"] = bf if bf is not None else 0

    door = w.get("door") or room.get("door") or {}
    dtype = norm_door(door.get("type"))
    if dtype is None and not door:
        dtype = "无外门"   # 老 rooms.json 没有门信息：先按无外门，用户按图改
    if dtype:
        ws[f"AA{row}"] = dtype
    n = _num(door.get("n_floors"))
    if n:
        ws[f"AB{row}"] = int(n)
    width = _num(door.get("width")) or _num((room.get("envelope") or {}).get("door_width"))
    height = _num(door.get("height")) or _num((room.get("envelope") or {}).get("door_height"))
    if width:
        ws[f"AC{row}"] = width
    if height:
        ws[f"AD{row}"] = height
    kd = _num(door.get("K"))
    if kd is not None:
        ws[f"AE{row}"] = kd

    missing = []
    if not item["area"]:
        missing.append("面积")
    if not item["floor"]:
        missing.append("楼层")
    if ach is None:
        missing.append("换气次数")
    if not dtype:
        missing.append("外门类型")
    return missing, notes


def main(argv=None):
    ap = argparse.ArgumentParser(description="把 rooms.json 灌进围护结构参数录入表 v7")
    ap.add_argument("--template", required=True, help="围护结构参数录入表_v7.xlsx")
    ap.add_argument("--rooms", required=True, help="rooms.json（列表）")
    ap.add_argument("--ac", help="ac_rooms.py 的侧车 JSON（可选，补面积/楼层/名称）")
    ap.add_argument("--env", help="围护详细侧车 JSON（可选，补各朝向围护面积/内墙分类/邻室温度）")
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
    ws2 = wb[DETAIL_SHEET] if DETAIL_SHEET in wb.sheetnames else None
    if ws2 is None and env_rows:
        print("! 模板里没有「%s」工作表，围护详细数据不写" % DETAIL_SHEET)

    rows = build_rows(rooms, ac_rooms)
    max_rows = LAST_ROW - FIRST_ROW + 1
    if len(rows) > max_rows:
        print("! rooms.json 有 %d 间，表里只有 %d 行（%d–%d），多余的不写"
              % (len(rows), max_rows, FIRST_ROW, LAST_ROW))
        rows = rows[:max_rows]

    all_missing = []
    for i, item in enumerate(rows):
        r = FIRST_ROW + i
        missing, _ = apply_row(ws, r, item)
        if missing:
            all_missing.append((item["code"], missing))
        if ws2 is not None:
            dr = DETAIL_FIRST_ROW + i
            ev = env_rows.get(item["code"]) or env_rows.get(item["name"]) or {}
            write_detail_row(ws2, dr, detail_areas(item["room"], ev))

    wb.save(args.out)
    print("写入 %d 间 → %s" % (len(rows), args.out))
    if all_missing:
        print("下面这些格没数据、保持原样（请在表里补）：")
        for code, miss in all_missing:
            print("  - %-10s %s" % (code, "、".join(miss)))
    if len(rows) < max_rows:
        print("提醒：第 %d–%d 行仍是空的，用不到可留空或删行。"
              % (FIRST_ROW + len(rows), LAST_ROW))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
