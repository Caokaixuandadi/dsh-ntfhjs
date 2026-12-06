#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""fill_room_detail.py —— 按 v5 模板填《房间负荷计算明细》（冷负荷 + 热负荷两张表）

用法：
    python fill_room_detail.py --room room.json --out 交付目录 [--template 模板.xlsx]
                               [--city-db 城市气象库.json] [--param-db 规范参数库.json]
                               [--tn-summer 26] [--tn-winter 20] [--quiet]
    python fill_room_detail.py --rooms rooms.json --out 交付目录      # 批量，rooms 是数组

房间 JSON（一个房间一个对象，字段缺省有默认值，但 K/F/面积必须给）：
{
  "code": "AC-01", "name": "商铺A", "area": 102.56, "in_door_area": 0,
  "city": "长沙",
  "summer": {"tn": 26, "rh": 50},
  "winter": {"tn": 20, "rh": 40, "twn": -1.9, "v0": 2.4},
  "envelope": {
    "wall":    [{"K": 0.6, "F": 12.0}],                       # 不透光外墙，需给 t_wlq
    "roof":    [{"K": 0.5, "F": 0.0}],                        # 需给 t_wlm
    "curtain": [{"K": 1.84, "F": 90.0, "orient": "E", "SC": 0.40}],
    "inner_wall":   [{"name": "内墙 2", "K": 2.0, "F": 30.0, "t_neighbor": 30, "alpha": 0.4}],
    "inner_window": [{"name": "内窗", "K": 3.0, "F": 0.0, "t_neighbor": 30, "alpha": 0.4}],
    "inner_door":   [{"name": "内门", "K": 2.5, "F": 0.0, "t_neighbor": 30, "alpha": 0.4}],
    "slab":         [{"name": "上层楼板", "K": 2.0, "F": 0.0, "t_neighbor": 26, "alpha": 0.9}],
    "ground":       [{"name": "地面", "K": 1.0, "F": 0.0, "t_neighbor": -1.9, "alpha": 1.0}]
  },
  "t_wlq": [24 个数，可省，省了按 tsh+修正 近似并告警],
  "t_wlm": [24 个数，可省],
  "people": {"n": 34, "phi": 0.93, "qs": 61, "qq": 73, "clq": "24h"},
  "light":  {"scheme": 1, "n1": 1.0, "n0": 0.8, "N": 1100, "X": "24h"},
  "equip":  {"q_f": 13, "X": "24h", "n1": 1, "n2": 1, "n3": 1, "n4": 1, "N": 0, "eta": 0.9},
  "food":   {"n": 0, "per_person": 17.4},
  "fresh":  {"L": 1020, "h_w": 88.21, "h_n": 53.17},
  "winter_add": [{"item": "朝向修正 北", "rate": 0.05}]
}

设计口径：
- 夏季按 GB50736 7.2.4 冷负荷系数法（外墙/屋面/外窗三式 + 日射 + 内围护稳态 + 室内热源）；
- 冬季按式(5.2.4) Q=α·K·F·(tn−twn) 基本耗热 + 附加 + 渗透，四段分开写；
- 逐时系数（t_wc / C_clc / D_jmax）全部从规范参数库读，不写死；
- 只写黄底输入格，公式行一律不动；写完同步输出 *.verify.json 侧车给 verify_detail.py 复核。

退出码：0 成功 / 1 输入有问题（房间数据缺项）/ 2 环境问题（模板、数据缺失）/ 3 复核不过
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

try:
    import openpyxl
except ImportError:  # pragma: no cover
    print("[错误] 缺 openpyxl：pip install openpyxl")
    sys.exit(2)

# ---- v5 模板固定行号（改模板必须先改这里） ----------------------------------
COLD = "冷负荷计算"
HEAT = "热负荷计算"

R = {
    "title": "A3",
    "city": "B7", "twb": "B8", "twb_2": "B9", "tdp": "B10",
    "tn_pair": "B11", "K_curtain": "B12", "SC": "B13", "Cz": "B14",
    "K_inner": "B15", "src_twlc": "B16", "src_cclc": "B17", "src_djmax": "B18",
    "rh_pair": "B19",
    # 2.1.1 外墙 24-29 / 2.1.2 屋面 33-38 / 2.1.3 幕墙 42-47 / 2.1.4 日射 51-56
    "wall": (24, 25, 26, 27, 28),
    "roof": (33, 34, 35, 36, 37),
    "curtain": (42, 43, 44, 45, 46),
    "solar": (51, 52, 53, 54, 55),
    # 2.2.1 内墙 61-63 / 内窗 65 / 内门 66 / 楼板 69-70 / 地面 74-75
    "inner_wall_rows": [61, 62, 63],
    "inner_window_row": 65,
    "inner_door_row": 66,
    "slab_rows": [69, 70],
    "ground_rows": [74, 75],
    # 3.1 人员 81-85 / 3.2 照明三选一 / 3.3 设备 / 3.4 食物
    "people": (81, 82, 83, 84, 85),
    "light": {1: (92, 93, 94), 2: (98, 99, 100), 3: (104, 105, 106, 107)},
    "equip_qs": {1: (113, 114, 115, 116, 117), 2: (121, 122, 123, 124, 125), 3: (130,)},
    "equip_total": 134, "equip_X": 135,
    "food": (140, 141, 142),
    # 新风
    "fresh_L": "F153", "fresh_hw": "F155", "fresh_hn": "F156",
    "area": "M175", "peak": "B175", "index": "J175",
    # 热负荷
    "w_city": "C7", "w_twn": "C8", "w_rh": "C9", "w_p": "C10", "w_v0": "C11",
    "w_tn_pair": "C12", "w_K_curtain": "C13", "w_K_inner": "C14",
    "w_heights": "C15", "w_run": "C16", "w_rh_pair": "C17",
    "w_rows": [20, 21, 22, 23, 24, 25],
    "w_add_rows": [30, 31, 32, 33],
    "w_leak_rows": [38, 39, 40],
    "w_sum": {"basic": "C56", "fixed": "C57", "add": "C58", "leak": "C59", "total": "C60", "index": "C61"},
}

HOURS = 24
COL_START = 2  # B 列 = 8:00


def hourly_col(i: int) -> int:
    return COL_START + i


def write_hourly(ws, row: int, values) -> None:
    vals = list(values)[:HOURS]
    if len(vals) < HOURS:
        vals += [vals[-1] if vals else 0] * (HOURS - len(vals))
    for i, v in enumerate(vals):
        ws.cell(row=row, column=hourly_col(i)).value = v


def flat(v, n: int = HOURS, default=0.0):
    """把 "24h" / 标量 / 24 数组统一成 24 个数的列表。"""
    if isinstance(v, (int, float)):
        return [float(v)] * n
    if isinstance(v, (list, tuple)):
        out = [float(x) for x in v[:n]]
        out += [out[-1] if out else default] * (n - len(out))
        return out
    return [float(default)] * n


def shift_profile(arr, offset: int):
    """把「8:00 起」的 24 个逐时系数整体平移 offset 小时（使用时段不从 8:00 开始时用）。"""
    if not offset:
        return list(arr)
    return [arr[(i - offset) % HOURS] for i in range(HOURS)]


# 附录 H 的逐时表（表H.0.2 t_wlc、表H.0.3 C_clc）列头是「时刻 1…24」，
# 而明细的逐时列是「8:00 → 次日 7:00」。取表行时必须右旋 7 位，
# 否则整条曲线错 7 小时（1.2.x 及以前就是这么错的：t_wlc 峰值出现在 21:00 而不是 14:00）。
TABLE_ROTATE = 7


def table_to_8507(seq):
    """把附录 H（时刻 1…24）的 24 个值转成明细的 8:00→次日7:00 时序。"""
    vals = [float(x) for x in seq]
    if len(vals) != HOURS:
        return vals
    return [vals[(i + TABLE_ROTATE) % HOURS] for i in range(HOURS)]


def parse_use_hours(text):
    """'8-18' / '8:00-18:00' / '8:00-12:00,13:00-18:00' → 使用小时集合（0…23，末端不含）。

    例：'8-18' = 8:00 上班 18:00 下班，使用 8…17 时共 10 个整点；跨夜写 '22-7'。
    """
    hours = set()
    for part in str(text).replace("，", ",").replace("~", "-").split(","):
        part = part.strip()
        if not part:
            continue
        a, _, b = part.partition("-")
        h1 = int(float(a.split(":")[0]) or 0)
        h2 = int(float(b.split(":")[0])) if b else (h1 + 1)
        if h2 == h1:
            h2 = h1 + 1
        h, guard = h1, 0
        while guard < 25:
            hours.add(h % 24)
            guard += 1
            h += 1
            if h % 24 == h2 % 24:
                break
    return hours


def folded_hours(use_hours):
    """返回需要折叠的 24 小时里「非使用」的那些（按 8:00→7:00 顺序的整点）。"""
    if not use_hours:
        return []
    return [h for h in ((8 + i) % 24 for i in range(HOURS)) if h not in use_hours]


def hours_text(hours) -> str:
    """{8..17} → "08:00—18:00"；跨 24 点的时段合成一段，如 "16:00—08:00"。"""
    s = set(hours or ())
    if not s:
        return "—"
    order = [(8 + i) % HOURS for i in range(HOURS)]
    runs, cur = [], []
    for h in order:
        if h in s:
            cur.append(h)
        elif cur:
            runs.append(cur)
            cur = []
    if cur:
        runs.append(cur)
    return "、".join(f"{r[0]:02d}:00—{(r[-1] + 1) % HOURS:02d}:00" for r in runs)


def peak_hour_label(series) -> str:
    """峰值出现时刻，按明细列（8:00→次日7:00）。"""
    t = series.get("total") or []
    if not t:
        return "—"
    return f"{(8 + t.index(max(t))) % HOURS:02d}:00"


_SAID: set[str] = set()


def warn(msg: str) -> None:
    """打印一次告警（同一句只出现一次，批量时不会刷屏）。"""
    if msg in _SAID:
        return
    _SAID.add(msg)
    print(f"  ! {msg}")


def fold_detail_hours(ws, use_hours) -> list[int]:
    """把非使用时段的时间列折叠（隐藏）并在表尾写一句说明。返回被折叠的时刻。

    只隐藏列、不改数值：值仍算在表里，侧车 *.verify.json 也照样是全 24 列，
    复核脚本和计算书取值都不受影响；交付时想看就右键取消隐藏。
    """
    folded = folded_hours(use_hours)
    if not folded:
        return []
    from openpyxl.styles import Alignment
    from openpyxl.utils import get_column_letter

    for h in folded:
        ws.column_dimensions[get_column_letter(hourly_col((h - 8) % HOURS))].hidden = True
    row = 184
    ws.cell(row=row, column=1).value = (
        f"注 7　非使用时段（{hours_text(folded)}）已折叠：这些列只是隐藏，"
        f"值仍在表里（侧车 JSON 全 24 列）。本房间使用时段 {hours_text(use_hours)}；"
        f"要显示就选中 B:Y 右键「取消隐藏」。")
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=25)
    c = ws.cell(row=row, column=1)
    c.alignment = Alignment(wrap_text=True, vertical="center")
    ws.row_dimensions[row].height = 32
    return folded


# ---------------------------------------------------------------- 数据加载

def load_json(p: Path, what: str):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"[错误] 找不到{what}：{p}")
        sys.exit(2)
    except json.JSONDecodeError as e:
        print(f"[错误] {what} 不是合法 JSON：{p}（{e}）")
        sys.exit(2)


def city_params(city_db: dict, city: str) -> dict:
    """从城市气象库取夏/冬室外参数；找不到就报错（不许猜）。"""
    cities = city_db.get("cities") or {}
    hit = None
    for k, v in cities.items():
        if k == city or k.endswith("|" + city):
            hit = v
            break
    if hit is None:
        hit = (city_db.get("by_name") or {}).get(city)
    if hit is None:
        near = [k.split("|")[-1] for k in list(cities)[:8]]
        print(f"[错误] 城市气象库里没有「{city}」。示例：{', '.join(near)}")
        sys.exit(1)
    return hit


def pick(d: dict, *keys, default=None):
    for k in keys:
        if isinstance(d, dict) and k in d and d[k] not in (None, ""):
            return d[k]
    return default


def deep(d, dotted: str, default=None):
    """按 "summer.dry_bulb_C" 这种点号路径取值。"""
    cur = d
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return default
        cur = cur[part]
    return cur if cur not in (None, "") else default


ZONE_TO_GROUP = (
    ("严寒", "北京"),
    ("寒冷", "北京"),
    ("夏热冬暖", "广州"),
    ("夏热冬冷", "上海"),
    ("温和", "上海"),
)


def as_list(value) -> list:
    """兼容「、」分隔的字符串与列表两种写法。"""
    if isinstance(value, (list, tuple, set)):
        return [str(x).strip() for x in value if str(x).strip()]
    if isinstance(value, str):
        out = []
        for part in value.replace("，", "、").replace(",", "、").split("、"):
            part = part.strip()
            if part:
                out.append(part)
        return out
    return []


def province_index(city_db: dict) -> dict:
    """省/自治区 → 该省在气象库里的城市名集合（用于「同省代表城市」回退）。"""
    idx: dict = {}
    for key, row in (city_db.get("cities") or {}).items():
        prov = str(row.get("province") or "")
        if not prov:
            continue
        idx.setdefault(prov, set()).add(str(row.get("name") or key.split("|")[-1]))
    return idx


def same_province_group(rule: dict, idx: dict, city_row: dict):
    """表H.0.3 注没列本城市时，看同省有没有被列进去的城市。"""
    prov = str((city_row or {}).get("province") or "")
    if not prov:
        return None
    same = idx.get(prov) or set()
    for group, members in rule.items():
        hit = [m for m in as_list(members) if m in same]
        if hit:
            return group, f"表H.0.3 注未列本城市，按同省「{hit[0]}」归到「{group}」适用范围", "B"
    return None


def cclc_group(param_db: dict, city_row: dict, name: str):
    """表H.0.3 注的适用城市 → (代表城市, 说明, 置信度)。"""
    rule = (((param_db.get("hourlyTables") or {}).get("solar_clc") or {})
            .get("适用城市规则") or {})
    for group, members in rule.items():
        if name == group or name in as_list(members):
            return group, f"表H.0.3 注已列入「{group}」适用范围", "A"
    got = same_province_group(rule, (city_row or {}).get("_prov_names") or {}, city_row)
    if got:
        return got
    zone = str((city_row or {}).get("thermal_zone") or "")
    for key, group in ZONE_TO_GROUP:
        if key in zone:
            return group, f"表H.0.3 注未列本城市，按热工分区「{zone}」归到 {group}", "C"
    return "上海", "表H.0.3 注未列本城市，默认归到上海", "C"


def hourly_tables(param_db: dict, city: str, city_row: dict | None = None,
                  mass: str = "轻质") -> dict:
    """按城市挑附录 H 的代表行（表H.0.2/0.3/0.4），并转成 8:00→次日7:00 时序。

    表不是「哪座城市都有行」：本地只转录了 长沙（H.0.2、H.0.4）与 上海·轻质（H.0.3）。
    所以这里必须把「实际用了哪一行」返回给调用方写进表里，不能假装查到了本城市行。
    """
    h = param_db.get("hourlyTables") or {}
    name = str(city or "").split("|")[-1]
    warn: list[str] = []

    group, why, _ = cclc_group(param_db, city_row or {}, name)
    twc_rows = h.get("window_heat_transfer_twc") or {}
    if isinstance(twc_rows.get(name), list):
        twc = table_to_8507(twc_rows[name]); src_twc = f"表H.0.2 {name} 行"
    elif isinstance(twc_rows.get(group), list):
        twc = table_to_8507(twc_rows[group])
        src_twc = f"表H.0.2 {group} 行（同组代表城市）"
        warn.append(f"表H.0.2 没有「{name}」行 → t_wlc 借同组代表城市「{group}」行")
    elif isinstance(twc_rows.get("长沙"), list):
        twc = table_to_8507(twc_rows["长沙"])
        src_twc = "表H.0.2 长沙 行（本城市未转录，借用代表城市）"
        warn.append(f"表H.0.2 没有「{name}」行 → t_wlc 用长沙行，正式交付前请查 PDF p259–260")
    else:
        print("[错误] 规范参数库缺 hourlyTables.window_heat_transfer_twc")
        sys.exit(2)

    solar = h.get("solar_clc") or {}
    tables = solar.get("tables") if isinstance(solar.get("tables"), dict) else solar
    row = tables.get(f"{group}_{mass}")
    used = f"{group}·{mass}"
    if not isinstance(row, dict):
        row = tables.get("上海_轻质")
        used = "上海·轻质"
        if group != "上海" or mass != "轻质":
            warn.append(f"表H.0.3 缺「{group}·{mass}」，退回 上海·轻质（请人工核对）")
    if not isinstance(row, dict):
        print("[错误] 规范参数库缺 hourlyTables.solar_clc.上海_轻质")
        sys.exit(2)
    cclc = {o: table_to_8507(row[o]) for o in ("E", "S", "W", "N") if isinstance(row.get(o), list)}
    src_cclc = f"{why}；取行 表H.0.3 {used}"

    dj_rows = h.get("djmax") or {}
    if isinstance(dj_rows.get(name), dict):
        dj, src_dj = dj_rows[name], f"表H.0.4 {name} 列"
    elif isinstance(dj_rows.get(group), dict):
        dj, src_dj = dj_rows[group], f"表H.0.4 {group} 列"
    elif isinstance(dj_rows.get("长沙"), dict):
        dj, src_dj = dj_rows["长沙"], "表H.0.4 长沙 列（本城市未转录）"
        warn.append(f"表H.0.4 没有「{name}」列 → D_jmax 用长沙列（PDF p264）")
    else:
        print("[错误] 规范参数库缺 hourlyTables.djmax")
        sys.exit(2)

    return {"twc": list(twc), "cclc": cclc, "djmax": dict(dj),
            "src": {"twc": src_twc, "cclc": src_cclc, "djmax": src_dj},
            "warn": warn, "group": group}


# ---------------------------------------------------------------- 计算

def compute_room(room: dict, cp: dict, ht: dict, param_db: dict, t_ground: float | None = None,
                 use_hours=None) -> dict:
    """算 24 列各分项冷负荷 + 冬季热负荷，返回 series 与汇总。"""
    area = float(room.get("area") or 0)
    if area <= 0:
        print(f"[错误] 房间 {room.get('code')} 缺 area")
        sys.exit(1)

    summer = room.get("summer") or {}
    tn = float(pick(summer, "tn", default=26))
    env = room.get("envelope") or {}
    series: dict[str, list[float]] = {}
    rows: dict[str, dict] = {}  # 每块要写回模板的输入

    def z(): return [0.0] * HOURS

    # 使用时段不是 8:00 起时，把房间给了的 8:00 起点逐时系数整体平移到实际起点
    # （X / C_LQ 是「从开机到计算时刻的持续时间」的函数，起点一变就必须跟着移）
    offset = 0
    if use_hours:
        first = next((h for h in ((8 + i) % HOURS for i in range(HOURS)) if h in use_hours), 8)
        offset = (first - 8) % HOURS

    def shift(arr):
        if not offset:
            return arr
        return [arr[(i - offset) % HOURS] for i in range(HOURS)]

    if offset:
        warn(f"使用时段从 {(8 + offset) % HOURS:02d}:00 开始（不是 8:00），"
             f"逐时系数已整体平移 {offset} h")

    # 2.1.1 外墙：CL = K·F·(t_wlq − tn)
    wall = env.get("wall") or []
    twlq = room.get("t_wlq")
    if isinstance(twlq, list) and len(twlq) >= HOURS:
        room["_twlq_from_json"] = True  # 房间 JSON 里给的逐时值按「8:00→次日7:00」理解，不再旋转
    wall_s = z()
    if wall and wall[0].get("F"):
        if not (isinstance(twlq, list) and len(twlq) >= HOURS):
            # 没有逐时表就退化为「日平均 + 日较差·β」近似（并在模板上写明来源）
            twp = float(cp.get("summer_daily_mean") or (tn + 6))
            dr = float(cp.get("summer_daily_range") or 8)
            beta = ((param_db.get("hourlyTables") or {}).get("outdoor_hourly_temp") or {}).get("beta_24") or [0.0] * 24
            # beta_24 是「时刻 1…24」时序，热惰性修正 +1 后同样要旋到 8:00→7:00
            twlq = table_to_8507([twp + b * dr + 1 for b in beta])
            room["_twlq_approx"] = True
        K = float(pick(wall[0], "K", default=0))
        F = float(pick(wall[0], "F", default=0))
        wall_s = [K * F * (twlq[i] - tn) for i in range(HOURS)]
        rows["wall"] = {"K": K, "F": F, "t": twlq, "tn": tn}
    series["外墙"] = wall_s

    # 2.1.2 屋面
    roof = env.get("roof") or []
    roof_s = z()
    twlm = room.get("t_wlm")
    if roof and roof[0].get("F"):
        if not (isinstance(twlm, list) and len(twlm) >= HOURS):
            twlm = list(twlq) if isinstance(twlq, list) else [tn + 6] * HOURS
            for i in range(HOURS):
                twlm[i] = twlm[i] + 2.0
            room["_twlm_approx"] = True
        K = float(pick(roof[0], "K", default=0))
        F = float(pick(roof[0], "F", default=0))
        roof_s = [K * F * (twlm[i] - tn) for i in range(HOURS)]
        rows["roof"] = {"K": K, "F": F, "t": twlm, "tn": tn}
    series["屋面"] = roof_s

    # 2.1.3 幕墙/外窗传热 + 2.1.4 日射
    curt = env.get("curtain") or []
    cs, solar_s = z(), z()
    if curt:
        c0 = curt[0]
        K = float(pick(c0, "K", default=0))
        F = float(pick(c0, "F", default=0))
        twc = [float(x) for x in ht["twc"]]
        cs = [K * F * (twc[i] - tn) for i in range(HOURS)]
        rows["curtain"] = {"K": K, "F": F, "t": twc, "tn": tn}
        orient = str(pick(c0, "orient", default="E")).upper()
        SC = float(pick(c0, "SC", default=0.4))
        Cw = float(pick(c0, "Cw", default=1.0))
        Cn = float(pick(c0, "Cn", default=1.0))
        Cz = Cw * Cn * (SC / 0.99)  # 标准玻璃 3 mm 的 SC=0.99（B 级换算，见 load-calc-envelope）
        cclc = ht["cclc"].get(orient) or ht["cclc"].get("E") or [0.0] * HOURS
        dj = float(ht["djmax"].get(orient) or ht["djmax"].get("E") or 0)
        solar_s = [cclc[i] * Cz * dj * F for i in range(HOURS)]
        rows["solar"] = {"Cclc": list(cclc), "Cz": Cz, "Djmax": dj, "F": F, "orient": orient, "SC": SC}
    series["幕墙"] = cs
    series["日射"] = solar_s

    # 2.2 稳态：内围护 / 内窗 / 内门 / 楼板 / 地面（温差 >3 ℃ 才计）
    def steady(item, default_nei=None) -> float:
        K = float(pick(item, "K", default=0))
        F = float(pick(item, "F", default=0))
        t_nei = float(pick(item, "t_neighbor", default=tn if default_nei is None else default_nei))
        return K * F * (t_nei - tn) if abs(t_nei - tn) > 3 else 0.0

    inner_items = []
    for k in ("inner_wall", "inner_window", "inner_door"):
        v = env.get(k) or []
        if isinstance(v, dict):
            v = [v]
        inner_items.extend(v)
    inner_vals = [steady(it) for it in inner_items]
    inner_total = sum(inner_vals)
    series["内围护"] = [inner_total] * HOURS

    slab_total = sum(steady(it) for it in (env.get("slab") or []))
    t_soil = float(t_ground if t_ground is not None else tn) or tn
    ground_total = 0.0
    for it in env.get("ground") or []:
        given = it.get("t_neighbor") if isinstance(it, dict) else None
        if given is not None and float(given) < 5.0:
            warn(f"地面 t_邻 给了 {float(given):g}℃（像冬季温度），夏季改按室外日平均 {t_soil:g}℃ 计；"
                 f"相邻空调房间的地面/楼板请写 slab")
            ground_total += steady({**it, "t_neighbor": t_soil})
        else:
            ground_total += steady(it, default_nei=t_soil)
    series["楼板"] = [slab_total] * HOURS
    series["地面"] = [ground_total] * HOURS

    # 3.1 人员
    p = room.get("people") or {}
    n = float(pick(p, "n", default=0))
    phi = float(pick(p, "phi", default=1.0))
    qs = float(pick(p, "qs", default=0))
    qq = float(pick(p, "qq", default=0))
    clq = shift(flat(pick(p, "clq", default="24h"), default=1.0))
    people_s = [n * phi * (qs * clq[i] + qq) for i in range(HOURS)]
    series["人体"] = people_s

    # 3.2 照明（三选一）
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = shift(flat(pick(lt, "X", default="24h"), default=1.0))
    if scheme == 2:
        n1 = float(pick(lt, "n1", default=1.0)); N = float(pick(lt, "N", default=0))
        light_s = [1.2 * n1 * N * X[i] for i in range(HOURS)]
    elif scheme == 3:
        n1 = float(pick(lt, "n1", default=1.0)); n0 = float(pick(lt, "n0", default=0.8)); N = float(pick(lt, "N", default=0))
        light_s = [n1 * n0 * N * X[i] for i in range(HOURS)]
    else:
        n1 = float(pick(lt, "n1", default=1.0)); N = float(pick(lt, "N", default=0))
        light_s = [n1 * N * X[i] for i in range(HOURS)]
    series["照明"] = light_s

    # 3.3 设备：q_f·F 或显式 N 的三种算法，再统一乘 X
    eq = room.get("equip") or {}
    q_f = pick(eq, "q_f")
    if q_f not in (None, 0):
        qs_equip = float(q_f) * area
    else:
        n1 = float(pick(eq, "n1", default=1)); n2 = float(pick(eq, "n2", default=1))
        n3 = float(pick(eq, "n3", default=1)); n4 = float(pick(eq, "n4", default=1))
        N = float(pick(eq, "N", default=0)); eta = float(pick(eq, "eta", default=0.9))
        qs_equip = n1 * n2 * n3 * n4 * N if N else 0.0
        if N and pick(eq, "kind") == "motor":
            qs_equip = n1 * n2 * n3 * N / max(eta, 1e-6)
    eX = shift(flat(pick(eq, "X", default="24h"), default=1.0))
    equip_s = [qs_equip * eX[i] for i in range(HOURS)]
    series["设备"] = equip_s

    # 3.4 食物
    fd = room.get("food") or {}
    fn = float(pick(fd, "n", default=0))
    fpp = float(pick(fd, "per_person", default=17.4))
    fX = shift(flat(pick(fd, "X", default="24h"), default=1.0))
    food_s = [fn * fpp * fX[i] for i in range(HOURS)]
    series["食物"] = food_s

    # 四、新风
    fr = room.get("fresh") or {}
    L = float(pick(fr, "L", default=0))
    hw = pick(fr, "h_w"); hn = pick(fr, "h_n")
    if hw is None or hn is None:
        print(f"[错误] 房间 {room.get('code')} 缺新风比焓 h_w/h_n（先用湿球式算好再喂进来）")
        sys.exit(1)
    g = L * 1.2
    fresh_q = g * (float(hw) - float(hn)) / 3.6
    series["新风"] = [fresh_q] * HOURS
    series["total"] = [sum(series[k][i] for k in series) for i in range(HOURS)]

    peak = max(series["total"])
    idx = peak / area if area else 0.0
    return {
        "series": series, "peak": peak, "index_w_m2": idx,
        "offset": offset,
        "g_fresh": L, "h_w": float(hw), "h_n": float(hn),
        "inner_const": inner_total,
        "winter": winter_calc(room, tn),
        "rows": rows,
        "meta": {
            "area": area, "tn_summer": tn,
            "city": room.get("city"),
            "approx_twlq": bool(room.get("_twlq_approx")),
            "approx_twlm": bool(room.get("_twlm_approx")),
            "offset_h": offset,
        },
    }



# ---------------------------------------------- 手册 5.1.1 用到的表（内置）
# 表 5.1-4 附加率：朝向修正 βh（手册给区间，这里取区间中值，可用 room 覆盖）
ORIENT_BETA_H = {
    "N": 0.05, "NE": 0.05, "NW": 0.05,
    "E": -0.05, "W": -0.05,
    "SE": -0.125, "SW": -0.125,
    "S": -0.225,
}
# 表 5.1-7 每米门窗缝隙的渗风量 L，m³/(m·h)，按冬季室外平均风速 1~6 m/s
GAP_L = {
    "single_steel": [0.6, 1.5, 2.6, 3.9, 5.2, 6.7],   # 单层钢窗
    "double_steel": [0.4, 1.1, 1.8, 2.7, 3.6, 4.7],   # 双层钢窗
    "sliding_al": [0.2, 0.5, 1.0, 1.6, 2.3, 2.9],     # 推拉铝窗
    "casement_al": [0.0, 0.1, 0.3, 0.4, 0.6, 0.8],    # 平开铝窗
}
GAP_TYPE_CN = {
    "单层钢窗": "single_steel", "双层钢窗": "double_steel",
    "推拉铝窗": "sliding_al", "平开铝窗": "casement_al",
}
# 表 5.1-8 缝隙渗风量的朝向修正系数 n
GAP_N = {
    "北京": [1.00, 0.50, 0.15, 0.10, 0.15, 0.15, 0.40, 1.00],
    "天津": [1.00, 0.40, 0.20, 0.10, 0.15, 0.20, 0.10, 1.00],
    "张家口": [1.00, 0.40, 0.10, 0.10, 0.10, 0.10, 0.35, 1.00],
    "太原": [0.90, 0.40, 0.15, 0.20, 0.30, 0.20, 0.70, 1.00],
    "呼和浩特": [0.70, 0.25, 0.10, 0.15, 0.20, 0.15, 0.70, 1.00],
    "沈阳": [1.00, 0.70, 0.30, 0.30, 0.40, 0.35, 0.30, 0.70],
    "长春": [0.35, 0.35, 0.15, 0.25, 0.70, 1.00, 0.90, 0.40],
    "哈尔滨": [0.30, 0.15, 0.20, 0.70, 1.00, 0.85, 0.70, 0.60],
    "济南": [0.45, 1.00, 1.00, 0.40, 0.55, 0.55, 0.25, 0.15],
    "郑州": [0.65, 1.00, 1.00, 0.40, 0.55, 0.55, 0.25, 0.15],
    "成都": [1.00, 1.00, 0.45, 0.10, 0.10, 0.10, 0.10, 0.40],
    "贵阳": [0.70, 1.00, 0.70, 0.15, 0.25, 0.15, 0.10, 0.25],
    "西安": [0.70, 1.00, 0.70, 0.25, 0.40, 0.50, 0.35, 0.25],
    "兰州": [1.00, 1.00, 1.00, 0.70, 0.50, 0.20, 0.15, 0.50],
    "西宁": [0.10, 0.10, 0.70, 1.00, 0.70, 0.10, 0.10, 0.10],
    "银川": [1.00, 1.00, 0.40, 0.30, 0.25, 0.20, 0.65, 0.95],
    "乌鲁木齐": [0.35, 0.35, 0.55, 0.75, 1.00, 0.70, 0.25, 0.35],
}
ORIENTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
# 表 5.1-13 居住建筑换气次数 K（次/h，取区间中值）
ACH_K = {"1": 0.46, "2": 0.75, "3": 1.25, "4": 2.0}


def _gap_l(gap_type: str, v0: float) -> float:
    """表 5.1-7：按风速 1~6 m/s 线性插值每米缝隙渗风量。"""
    key = GAP_TYPE_CN.get(str(gap_type or ""), "single_steel")
    arr = GAP_L[key]
    v = max(1.0, min(6.0, float(v0 or 2.7)))
    i = int(v)
    if i >= 6:
        return arr[-1]
    frac = v - i
    return arr[i - 1] + (arr[i] - arr[i - 1]) * frac


def _gap_n(city: str, orient: str) -> float:
    """表 5.1-8 朝向修正系数；城市不在表内时 N/NW 取 1.0、E/W 取 0.3、S 取 0.4。"""
    row = GAP_N.get(str(city or "").replace("市", ""))
    o = str(orient or "N").upper()
    if row is None:
        return {"N": 1.0, "NW": 1.0, "NE": 0.6, "E": 0.3, "W": 0.3, "SE": 0.2, "SW": 0.2, "S": 0.4}.get(o, 0.5)
    return row[ORIENTS.index(o)] if o in ORIENTS else 0.5


def _air_density(t: float) -> float:
    """冬季室外空气密度（手册例：ρ = 353/(273+t)）。"""
    return 353.0 / (273.0 + float(t))


def winter_calc(room: dict, tn_summer: float = None) -> dict:
    """冬季热负荷：严格按《实用供热空调设计手册》5.1.1（书内 303-314）。

    Q1 基本耗热量   Q_b = α·K·F·(t_n − t_w)                      式(5.1-1)
    Q1 附加耗热量   Q = Q_b·(1+βh+βf+βlang+βm)(1+βig)(1+βan)     式(5.1-3)
                    βh 朝向(表5.1-4) βf 风力(5~10%) βlang 两面外墙 5%
                    βm 窗墙比过大 10% βig 房高 2(H−4)%≤15% βan 间歇 −20%/−30%
    Q2 冷风渗透     缝隙法 V=Σ(l·L·n) 式(5.1-5)(5.1-11)；换气次数法 V=K·Vf 式(5.1-12)
                    Q2 = 0.278·V·ρ_w·c_p·(t_n − t_w)
    Q3 外门开启     Q3 = 0.278·V_d·ρ_w·c_p·(t_n − t_w)（V_d 由 room["winter_door"] 给）
    """
    w = room.get("winter") or {}
    tn = float(pick(w, "tn", default=20))
    twn = float(pick(w, "twn", default=-1.9))
    env = room.get("envelope") or {}
    height = float(pick(w, "height", default=0) or pick(room, "height", default=0) or 0)
    beta_f = float(pick(w, "beta_wind", default=0))
    beta_an = float(pick(w, "beta_intermittent", default=0))
    city = str(room.get("city") or "")

    items = []

    def add_item(it, part, orient, t_nei, alpha, is_window=False):
        items.append({
            "name": it.get("name") or f"{part} {len(items) + 1}", "part": part,
            "orient": orient, "K": float(pick(it, "K", default=0)),
            "F": float(pick(it, "F", default=0)), "tn": tn, "twn": float(t_nei),
            "alpha": float(alpha), "is_window": is_window,
        })

    for it in env.get("curtain") or []:
        add_item(it, "外窗 / 透光幕墙", it.get("orient", "E"), twn, 1.0, True)
    for it in env.get("wall") or []:
        add_item(it, "外墙", it.get("orient", "N"), twn, 1.0)
    for it in env.get("roof") or []:
        add_item(it, "屋面", it.get("orient", "N"), twn, 1.0)
    for it in env.get("inner_wall") or []:
        add_item(it, "内墙", "-", pick(it, "t_neighbor", default=tn), pick(it, "alpha", default=0.4))
    for it in env.get("inner_door") or []:
        add_item(it, "内门", "-", pick(it, "t_neighbor", default=12), pick(it, "alpha", default=0.4))
    for it in env.get("slab") or []:
        add_item(it, "楼板", "-", pick(it, "t_neighbor", default=tn), pick(it, "alpha", default=0.9))
    for it in env.get("ground") or []:
        add_item(it, "地面", "-", twn, pick(it, "alpha", default=1.0))

    # 表 5.1-4 第 4 条：两面外墙修正 5%（仅外墙、外门、窗）
    n_ext_walls = len(env.get("wall") or [])
    beta_lang = 0.05 if n_ext_walls >= 2 and bool(pick(w, "apply_two_walls", default=True)) else 0.0
    # 表 5.1-4 第 5 条：窗墙面积比 > 1 时 10%（仅外窗）
    wall_area = sum(float(pick(x, "F", default=0)) for x in (env.get("wall") or []))
    win_area = sum(float(pick(x, "F", default=0)) for x in (env.get("curtain") or []))
    wwr = (win_area / wall_area) if wall_area > 0 else 0.0
    beta_m = 0.10 if (wall_area > 0 and win_area > wall_area) else 0.0
    # 表 5.1-4 第 6 条：房高修正 2(H−4)%，上限 15%
    beta_ig = min(0.15, max(0.0, 2.0 * (height - 4.0) / 100.0)) if height > 4.0 else 0.0

    for it in items:
        dt = it["tn"] - it["twn"]
        it["dt"] = dt
        it["q_basic"] = it["alpha"] * it["K"] * it["F"] * dt
        bh = ORIENT_BETA_H.get(str(it["orient"]).upper(), 0.0) if it["part"] in ("外墙", "外窗 / 透光幕墙") else 0.0
        bl = beta_lang if it["part"] in ("外墙", "外窗 / 透光幕墙") else 0.0
        bm = beta_m if it["is_window"] else 0.0
        it["betas"] = {"βh": bh, "βf": beta_f if it["part"] in ("外墙", "外窗 / 透光幕墙") else 0.0,
                       "βlang": bl, "βm": bm, "βig": beta_ig, "βan": beta_an}
        it["corr"] = round(sum(v for k, v in it["betas"].items() if k in ("βh", "βf", "βlang", "βm")), 4)
        it["q_extra"] = it["q_basic"] * it["corr"]

    # 模板「二、围护结构基本耗热量」只有 6 行：超过时把内门并入内围护，并统一排序
    if len(items) > 6:
        merged = [i for i in items if i["part"] in ("内墙", "内门")]
        if len(merged) > 1:
            base = merged[0]
            for it in merged[1:]:
                base["F"] = float(base["F"]) + float(it["F"])
                base["q_basic"] = float(base["q_basic"]) + float(it["q_basic"])
            base["name"] = "内围护（内墙 + 内门）"
            base["part"] = "内墙"
            items = [i for i in items if i not in merged[1:]]
    order = {"外墙": 0, "外窗 / 透光幕墙": 1, "屋面": 2, "内墙": 3, "楼板": 4, "地面": 5}
    items.sort(key=lambda i: order.get(i["part"], 9))

    # GB50736 5.2.5 / 手册 5.1.1：与邻室温差 < 5℃ 且 < 外区基本耗热 10% 的内围护不单独计算
    ext_basic = sum(i["q_basic"] for i in items if i["part"] not in ("内墙", "内门", "楼板"))
    dropped = []
    kept = []
    for it in items:
        if it["part"] in ("内墙", "内门", "楼板"):
            if abs(it["dt"]) < 5.0 and abs(it["q_basic"]) < 0.10 * max(ext_basic, 1.0):
                dropped.append(it)
                continue
        kept.append(it)
    if dropped:
        print("  ! {} 冬季：{} 项内围护温差 <5℃ 且 <10% 外区耗热，按 5.2.5 不计".format(
            room.get("code", ""), len(dropped)))
    items = kept

    # 模板表二只有 6 行：按 |q_basic| 从大到小取前 6 项写表，其余仍计入合计
    table_items = sorted([i for i in items if abs(float(i["q_basic"])) >= 0.5],
                         key=lambda i: -abs(float(i["q_basic"])))[:6]
    table_items.sort(key=lambda i: order.get(i["part"], 9))
    table_ids = {id(i) for i in table_items}
    dropped_items = [i for i in items if id(i) not in table_ids and abs(float(i["q_basic"])) >= 0.5]

    basic = sum(i["q_basic"] for i in items)
    adds = []
    for key, label in (("βh", "朝向修正"), ("βf", "风力修正"), ("βlang", "两面外墙修正"),
                       ("βm", "窗墙面积比过大修正")):
        q = sum(i["q_basic"] * i["betas"][key] for i in items)
        if abs(q) > 0.5:
            adds.append({"item": label, "rate": sum(i["betas"][key] for i in items) / max(1, len(items)),
                         "base": basic, "q": q})
    q_after = basic + sum(a["q"] for a in adds)
    for key, label in (("βig", "房高修正"), ("βan", "间歇修正")):
        r = beta_ig if key == "βig" else beta_an
        if abs(r) > 1e-9:
            adds.append({"item": label, "rate": r, "base": q_after, "q": q_after * r})
    add_total = sum(a["q"] for a in adds)

    # ---------------- Q2 冷风渗透
    leaks = []
    rho = _air_density(twn)
    cp_air = 1.01
    leak_cfg = w.get("infil") or {}
    method = str(leak_cfg.get("method") or ("gap" if any(i["is_window"] for i in items) else "ach")).lower()
    v_infil = 0.0
    if method == "gap":
        v0 = float(pick(leak_cfg, "v0", default=pick(w, "v0", default=2.7)))
        for it in items:
            if not it["is_window"]:
                continue
            l = float(pick(it, "gap_length", default=0) or pick(it, "l", default=0))
            if l <= 0:
                continue
            L = _gap_l(pick(it, "window_type", default=leak_cfg.get("window_type", "单层钢窗")), v0)
            n = _gap_n(city, it["orient"])
            v_infil += l * L * n
    else:
        k_ach = float(pick(leak_cfg, "ach", default=0) or 0)
        if k_ach <= 0:
            faces = min(4, max(1, n_ext_walls))
            k_ach = ACH_K.get(str(faces), 0.46)
        volume = float(pick(w, "volume", default=0) or (float(pick(room, "area", default=0)) * (height or 3.3)))
        v_infil = k_ach * volume
    if v_infil <= 0 and method == "gap":
        faces = min(4, max(1, n_ext_walls))
        k_ach = ACH_K.get(str(faces), 0.46)
        volume = float(pick(w, "volume", default=0) or (float(pick(room, "area", default=0)) * (height or 3.3)))
        v_infil = k_ach * volume
        method = "ach"
        print("  ! {} 冬季：门窗未给缝隙长度 gap_length，冷风渗透改用换气次数法 K={}".format(
            room.get("code", ""), k_ach))
    if v_infil > 0:
        q2 = 0.278 * v_infil * rho * cp_air * (tn - twn)
        leaks.append({"item": f"冷风渗透（{'缝隙法' if method == 'gap' else '换气次数法'}）",
                      "L": round(v_infil, 1), "c": round(rho, 3), "q": q2})
    for lk in room.get("winter_leak") or []:      # 手工追加（向后兼容）
        Lk = float(pick(lk, "L", default=0))
        c = float(pick(lk, "c", default=1.0))
        leaks.append({"item": lk.get("item", "渗 1"), "L": Lk, "c": c,
                      "q": 0.278 * Lk * rho * cp_air * c * (tn - twn)})

    # ---------------- Q3 外门开启
    q3_total = 0.0
    for d in room.get("winter_door") or []:
        vd = float(pick(d, "L", default=0) or pick(d, "V", default=0))
        if vd <= 0:
            continue
        q3 = 0.278 * vd * rho * cp_air * (tn - twn)
        q3_total += q3
        leaks.append({"item": d.get("item", "外门开启"), "L": vd, "c": round(rho, 3), "q": q3})
    leak_total = sum(l["q"] for l in leaks)

    fixed = basic
    total = basic + add_total + leak_total
    return {
        "items": items, "table_items": table_items,
        "dropped_items": [i["name"] for i in dropped_items],
        "basic": basic, "fixed": fixed,
        "adds": adds, "add_total": add_total,
        "leaks": leaks, "leak_total": leak_total,
        "total": total, "tn": tn, "twn": twn,
        "method": "手册5.1.1",
        "detail": {
            "q1_basic": basic, "q1_add": add_total, "q1": basic + add_total,
            "q2": sum(l["q"] for l in leaks if l["item"].startswith("冷风渗透")),
            "q3": q3_total, "total": total,
            "betas": {"βf": beta_f, "βlang": beta_lang, "βm": beta_m, "βig": beta_ig, "βan": beta_an},
            "wwr": round(wwr, 3), "n_ext_walls": n_ext_walls,
            "infil_method": method, "infil_V": round(v_infil, 1),
            "inner_dropped": [i["name"] for i in dropped],
            "rho_w": round(rho, 4), "height": height,
        },
    }


# ---------------------------------------------------------------- 写模板

def gap(text: str) -> str:
    """中英混排的显示宽度（中文/全角算 2）。"""
    return sum(2 if ord(ch) > 0x2E80 else 1 for ch in str(text))


def pad(text, width: int) -> str:
    return str(text) + " " * max(0, width - gap(text))


def fill_cold(ws, room: dict, res: dict, cfg: dict) -> None:
    area = res["meta"]["area"]
    title = f"工程：{cfg['project']}　房间：{room.get('code', '')} {room.get('name', '')}　城市：{room.get('city', '')}　方法：GB50736 冷负荷系数法"
    ws[R["title"]].value = title[:120]
    ws[R["city"]].value = room.get("city", "")
    ws[R["tn_pair"]].value = f"{res['meta']['tn_summer']:g} / {room.get('winter', {}).get('tn', 20):g}"
    ws[R["rh_pair"]].value = f"{room.get('summer', {}).get('rh', 50):g} / {room.get('winter', {}).get('rh', 40):g}"
    ws["B8"].value = cfg["cp"].get("summer_dry_bulb")
    ws["B9"].value = cfg["cp"].get("summer_wet_bulb")
    ws["B10"].value = cfg["cp"].get("summer_daily_mean")

    rows = res["rows"]
    if "wall" in rows:
        r0, rK, rF, rT, rtn = R["wall"]
        write = rows["wall"]
        ws.cell(row=rK, column=2).value = write["K"]
        ws.cell(row=rF, column=2).value = write["F"]
        write_hourly(ws, rT, write["t"])
        ws.cell(row=rtn, column=2).value = write["tn"]
        ws.cell(row=r0, column=1).value = "外墙 1" + ("" if not res["meta"]["approx_twlq"] else "（t_wlq 为近似值）")
    if "roof" in rows:
        r0, rK, rF, rT, rtn = R["roof"]
        write = rows["roof"]
        ws.cell(row=rK, column=2).value = write["K"]
        ws.cell(row=rF, column=2).value = write["F"]
        write_hourly(ws, rT, write["t"])
        ws.cell(row=rtn, column=2).value = write["tn"]
    if "curtain" in rows:
        r0, rK, rF, rT, rtn = R["curtain"]
        write = rows["curtain"]
        ws.cell(row=r0, column=1).value = f"幕墙 1（{rows['solar']['orient'] if 'solar' in rows else ''}向）"
        ws.cell(row=rK, column=2).value = write["K"]
        ws.cell(row=rF, column=2).value = write["F"]
        write_hourly(ws, rT, write["t"])
        ws.cell(row=rtn, column=2).value = write["tn"]
        ws[R["K_curtain"]].value = write["K"]
    if "solar" in rows:
        r0, rC, rCz, rDj, rF = R["solar"]
        s = rows["solar"]
        ws.cell(row=r0, column=1).value = f"幕墙 1（{s['orient']} 向日射）"
        write_hourly(ws, rC, s["Cclc"])
        ws.cell(row=rCz, column=2).value = round(s["Cz"], 4)
        ws.cell(row=rDj, column=2).value = s["Djmax"]
        ws.cell(row=rF, column=2).value = s["F"]
        ws[R["SC"]].value = s["SC"]
        ws[R["Cz"]].value = round(s["Cz"], 4)
        src = cfg["ht"]["src"]
        ws[R["src_twlc"]].value = src["twc"]
        ws[R["src_cclc"]].value = f"{src['cclc']}　{s['orient']} 向"
        ws[R["src_djmax"]].value = f"{src['djmax']}　{s['orient']} 向"

    # 2.2 稳态：内墙 / 内窗 / 内门 / 楼板 / 地面（写 C 列 α、D 列 K、E 列 F、F 列 t邻、G 列 tn）
    env = room.get("envelope") or {}
    for row, item in zip(R["inner_wall_rows"], env.get("inner_wall") or []):
        ws.cell(row=row, column=3).value = float(pick(item, "alpha", default=0.4))
        ws.cell(row=row, column=4).value = float(pick(item, "K", default=0))
        ws.cell(row=row, column=5).value = float(pick(item, "F", default=0))
        ws.cell(row=row, column=6).value = float(pick(item, "t_neighbor", default=26))
        ws.cell(row=row, column=7).value = float(pick(item, "t_neighbor", default=26))
        ws.cell(row=row, column=7).value = float(room.get("summer", {}).get("tn", 26))
    for row, key in ((R["inner_window_row"], "inner_window"), (R["inner_door_row"], "inner_door")):
        items = env.get(key) or []
        if items:
            it = items[0]
            ws.cell(row=row, column=3).value = float(pick(it, "alpha", default=0.4))
            ws.cell(row=row, column=4).value = float(pick(it, "K", default=0))
            ws.cell(row=row, column=5).value = float(pick(it, "F", default=0))
            ws.cell(row=row, column=6).value = float(pick(it, "t_neighbor", default=26))
            ws.cell(row=row, column=7).value = float(room.get("summer", {}).get("tn", 26))
    for row, key in ((R["slab_rows"], "slab"), (R["ground_rows"], "ground")):
        for rr, it in zip(row, env.get(key) or []):
            ws.cell(row=rr, column=3).value = float(pick(it, "alpha", default=0.9))
            ws.cell(row=rr, column=4).value = float(pick(it, "K", default=0))
            ws.cell(row=rr, column=5).value = float(pick(it, "F", default=0))
            ws.cell(row=rr, column=6).value = float(pick(it, "t_neighbor", default=26))
            ws.cell(row=rr, column=7).value = float(room.get("summer", {}).get("tn", 26))
    ws[R["K_inner"]].value = float(pick((env.get("inner_wall") or [{}])[0], "K", default=0))

    # 3.1 人员
    p = room.get("people") or {}
    rn, rphi, rqs, rclq, rqq = R["people"]
    write_hourly(ws, rn, [float(pick(p, "n", default=0))] * HOURS)
    write_hourly(ws, rphi, [float(pick(p, "phi", default=1.0))] * HOURS)
    write_hourly(ws, rqs, [float(pick(p, "qs", default=0))] * HOURS)
    write_hourly(ws, rclq, shift_profile(flat(pick(p, "clq", default="24h"), default=1.0), res.get("offset") or 0))
    write_hourly(ws, rqq, [float(pick(p, "qq", default=0))] * HOURS)

    # 3.2 照明
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = shift_profile(flat(pick(lt, "X", default="24h"), default=1.0), res.get("offset") or 0)
    if scheme == 1:
        rn1, rN, rX = R["light"][1]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        ws.cell(row=rN, column=2).value = float(pick(lt, "N", default=0))
        write_hourly(ws, rX, X)
    elif scheme == 2:
        rn1, rN, rX = R["light"][2]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        write_hourly(ws, rN, [float(pick(lt, "N", default=0))] * HOURS)
        write_hourly(ws, rX, X)
    else:
        rn1, rn0, rN, rX = R["light"][3]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        write_hourly(ws, rn0, [float(pick(lt, "n0", default=0.8))] * HOURS)
        write_hourly(ws, rN, [float(pick(lt, "N", default=0))] * HOURS)
        write_hourly(ws, rX, X)

    # 3.3 设备
    eq = room.get("equip") or {}
    eX = shift_profile(flat(pick(eq, "X", default="24h"), default=1.0), res.get("offset") or 0)
    q_f = pick(eq, "q_f")
    if q_f not in (None, 0):
        ws.cell(row=129, column=2).value = area          # 3.3.3 F 空调区面积
        write_hourly(ws, 130, [float(q_f)] * HOURS)      # q_f 逐时
    else:
        rn1, rn2, rn3, rn4, rN = R["equip_qs"][1]
        for r, key in ((rn1, "n1"), (rn2, "n2"), (rn3, "n3"), (rn4, "n4")):
            write_hourly(ws, r, [float(pick(eq, key, default=1.0))] * HOURS)
        write_hourly(ws, rN, [float(pick(eq, "N", default=0))] * HOURS)
    write_hourly(ws, R["equip_X"], eX)

    # 3.4 食物
    fd = room.get("food") or {}
    rf_n, rf_pp, rf_x = R["food"]
    write_hourly(ws, rf_n, [float(pick(fd, "n", default=0))] * HOURS)
    write_hourly(ws, rf_pp, [float(pick(fd, "per_person", default=17.4))] * HOURS)
    write_hourly(ws, rf_x, shift_profile(flat(pick(fd, "X", default="24h"), default=1.0), res.get("offset") or 0))

    # 四、新风
    ws[R["fresh_L"]].value = res["g_fresh"]
    ws[R["fresh_hw"]].value = res["h_w"]
    ws[R["fresh_hn"]].value = res["h_n"]

    # 面积 / 内门
    ws[R["area"]].value = area
    ws["E66"].value = float(room.get("in_door_area") or 0)


def fill_heat(ws, room: dict, res: dict, cfg: dict) -> None:
    w = res["winter"]
    cp = cfg["cp"]
    ws[R["w_city"]].value = room.get("city", "")
    ws[R["w_twn"]].value = cp.get("winter_air_temp", w["twn"])
    ws[R["w_rh"]].value = cp.get("winter_rh")
    ws[R["w_p"]].value = cp.get("winter_pressure", 1013.25)
    ws[R["w_v0"]].value = cp.get("winter_wind_v0")
    ws[R["w_tn_pair"]].value = f"{w['tn']:g} / {room.get('summer', {}).get('tn', 26):g}"
    ws[R["w_rh_pair"]].value = f"{room.get('winter', {}).get('rh', 40):g} / {room.get('summer', {}).get('rh', 50):g}"
    ws[R["w_K_curtain"]].value = float(pick((room.get("envelope", {}).get("curtain") or [{}])[0], "K", default=0))
    ws[R["w_K_inner"]].value = float(pick((room.get("envelope", {}).get("inner_wall") or [{}])[0], "K", default=0))
    ws[R["w_heights"]].value = cfg.get("heights", "3.3 / 2.8")
    ws[R["w_run"]].value = cfg.get("run_mode", "24 h 连续")

    table_items = w.get("table_items") or w["items"]
    if w.get("dropped_items"):
        print(f"[提示] {room.get('code')} 冬季构件 {len(w['items'])} 项，模板表二只有 {len(R['w_rows'])} 行，"
              f"未写进表：{'、'.join(w['dropped_items'])}（合计仍按全部项算）")
    for row, it in zip(R["w_rows"], table_items):
        ws.cell(row=row, column=1).value = it["name"]
        ws.cell(row=row, column=2).value = it["part"]
        ws.cell(row=row, column=3).value = it["orient"]
        ws.cell(row=row, column=4).value = it["K"]
        ws.cell(row=row, column=5).value = it["F"]
        ws.cell(row=row, column=6).value = it["tn"]
        ws.cell(row=row, column=7).value = it["twn"]
        ws.cell(row=row, column=9).value = it["alpha"]
        ws.cell(row=row, column=11).value = it["corr"]

    for row, a in zip(R["w_add_rows"], w["adds"]):
        ws.cell(row=row, column=1).value = f"附加 {a['item']}"
        ws.cell(row=row, column=3).value = a["rate"]

    for row, lk in zip(R["w_leak_rows"], w["leaks"]):
        ws.cell(row=row, column=1).value = lk["item"]
        ws.cell(row=row, column=4).value = lk["L"]

    s = R["w_sum"]
    ws[s["basic"]].value = round(w["basic"], 1)
    ws[s["fixed"]].value = round(w["fixed"], 1)
    ws[s["add"]].value = round(w["add_total"], 1)
    ws[s["leak"]].value = round(w["leak_total"], 1)
    ws[s["total"]].value = f"={s['fixed']}+{s['add']}+{s['leak']}"
    ws[s["index"]].value = f"={s['total']}/{res['meta']['area']:.4f}"


# ---------------------------------------------------------------- 主流程

def fill_one(room: dict, cfg: dict) -> dict:
    res = compute_room(room, cfg["cp"], cfg["ht"], cfg["param_db"], cfg.get("t_ground"),
                       use_hours=cfg.get("use_hours"))
    tpl = Path(cfg["template"])
    out = Path(cfg["out"])
    out.mkdir(parents=True, exist_ok=True)
    name = f"房间负荷计算明细_{room.get('code', 'room')}.xlsx"
    dst = out / name
    shutil.copyfile(tpl, dst)
    wb = openpyxl.load_workbook(dst)
    fill_cold(wb[COLD], room, res, cfg)
    fill_heat(wb[HEAT], room, res, cfg)
    folded = fold_detail_hours(wb[COLD], cfg.get("use_hours"))
    wb.save(dst)

    series = res["series"]
    key_map = {
        "外墙": "wall", "屋面": "roof", "幕墙": "curtain", "日射": "solar",
        "内围护": "inner", "楼板": "slab", "地面": "ground",
        "人体": "people", "照明": "light", "设备": "equip", "食物": "food",
        "新风": "fresh", "total": "total",
    }
    series_en = {key_map.get(k, k): v for k, v in series.items()}
    payload = {
        "room": {"code": room.get("code"), "name": room.get("name"), "area": res["meta"]["area"],
                 "in_door": float(room.get("in_door_area") or 0)},
        "results": {
            "series": series_en,
            "peak": res["peak"], "index_w_m2": res["index_w_m2"],
            "g_fresh": res["g_fresh"], "h_w": res["h_w"], "h_n": res["h_n"],
            "inner_const": res["inner_const"],
            "cfg": {"city": room.get("city"), "tn_summer": res["meta"]["tn_summer"]},
        },
        "winter": res["winter"],
        "meta": {**res["meta"],
                 "use_hours": sorted(cfg["use_hours"]) if cfg.get("use_hours") else None,
                 "folded_hours": folded,
                 "peak_hour": peak_hour_label(series),
                 "hourly_sources": cfg["ht"]["src"]},
    }
    side = out / (Path(name).stem + ".verify.json")
    side.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"file": str(dst), "sidecar": str(side), "res": res, "room": room}


def main() -> int:
    ap = argparse.ArgumentParser(description="按 v5 模板填《房间负荷计算明细》")
    ap.add_argument("--room", help="单个房间 JSON")
    ap.add_argument("--rooms", help="多个房间 JSON（数组）")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--template", help="v5 模板路径（默认用技能自带 assets）")
    ap.add_argument("--city-db", help="城市气象库.json")
    ap.add_argument("--param-db", help="规范参数库.json")
    ap.add_argument("--project", default="（填工程名）", help="工程名，写进标题")
    ap.add_argument("--tn-summer", type=float, default=26.0, help="夏季室内温度，默认 26")
    ap.add_argument("--tn-winter", type=float, default=20.0, help="冬季室内温度，默认 20")
    ap.add_argument("--heights", default="3.3 / 2.8", help="层高 / 吊顶高")
    ap.add_argument("--run-mode", default="24 h 连续", help="运行方式")
    ap.add_argument("--use-hours",
                    help="使用时段，如 8-18 / 8:00-18:00 / 8:00-12:00,13:00-18:00；"
                         "给了就把非使用时段的逐时列折叠（隐藏）。房间 JSON 里的 use_hours 优先")
    ap.add_argument("--mass", default="轻质", choices=("轻质", "重质"),
                    help="表H.0.3 房间类型，默认轻质（有空调吊顶的客房可按重质）")
    ap.add_argument("--quiet", action="store_true", help="只打汇总表")
    args = ap.parse_args()

    skills = Path(__file__).resolve().parent.parent
    root = skills.parent.parent.parent.parent  # <pkg>/src/ntfhjs/skills/<skill>/tools → <pkg>
    tpl = Path(args.template) if args.template else skills / "assets" / "房间负荷计算明细_模板v5.xlsx"
    if not tpl.exists():
        print(f"[错误] 找不到 v5 模板：{tpl}")
        return 2

    data_candidates = [
        Path(args.city_db).parent if args.city_db else None,
        root / "ntfhjs" / "_data",
        Path.home() / ".dsh" / "ntfhjs" / "_data",
        Path(__file__).resolve().parents[5] / "_data",
    ]
    data_dir = next((p for p in data_candidates if p and (p / "城市气象库.json").exists()), None)
    if data_dir is None:
        print("[错误] 找不到 城市气象库.json（用 --city-db 指到 _data 目录）")
        return 2
    city_db = load_json(Path(args.city_db) if args.city_db else data_dir / "城市气象库.json", "城市气象库")
    prov_idx = province_index(city_db)
    param_db = load_json(Path(args.param_db) if args.param_db else data_dir / "规范参数库.json", "规范参数库")

    rooms = []
    if args.rooms:
        rooms = load_json(Path(args.rooms), "房间列表")
        if isinstance(rooms, dict):
            rooms = [rooms]
    elif args.room:
        rooms = [load_json(Path(args.room), "房间 JSON")]
    else:
        print("[错误] 至少给 --room 或 --rooms")
        return 1

    if not args.quiet:
        print(f"模板：{tpl}\n输出：{args.out}\n房间：{len(rooms)} 间")

    done = []
    said: set[str] = set()
    for room in rooms:
        if args.tn_summer:
            room.setdefault("summer", {})["tn"] = args.tn_summer
        if args.tn_winter:
            room.setdefault("winter", {})["tn"] = args.tn_winter
        cp = city_params(city_db, room.get("city") or "长沙")
        cp.setdefault("_prov_names", prov_idx)
        ht = hourly_tables(param_db, room.get("city") or "长沙", cp,
                           room.get("mass") or args.mass)
        for m in ht["warn"]:
            warn(m)
        uh = room.get("use_hours") or room.get("hours") or args.use_hours
        flat_cp = {
            "summer_dry_bulb": deep(cp, "summer.dry_bulb_C"),
            "summer_wet_bulb": deep(cp, "summer.wet_bulb_C"),
            "summer_daily_mean": deep(cp, "summer.daily_mean_C"),
            "summer_daily_range": deep(cp, "summer.daily_range_C"),
            "winter_air_temp": deep(cp, "winter.ac_temp_C"),
            "winter_rh": deep(cp, "winter.ac_rh_pct"),
            "winter_pressure": deep(cp, "winter.pressure_hPa"),
            "winter_wind_v0": deep(cp, "winter.max_wind_mps"),
        }
        cfg = {
            "cp": flat_cp, "ht": ht,
            "param_db": param_db, "template": tpl, "out": args.out,
            "project": args.project, "heights": args.heights, "run_mode": args.run_mode,
            "use_hours": parse_use_hours(uh) if uh else None,
            "t_ground": flat_cp["summer_daily_mean"],
        }
        r = fill_one(room, cfg)
        done.append(r)
        if not args.quiet:
            res = r["res"]
            fold = f"，非使用时段已折叠 {hours_text(cfg['use_hours'] and folded_hours(cfg['use_hours']) or [])}" if cfg["use_hours"] else ""
            print(f"  ✓ {r['room'].get('code')}：峰值 {res['peak']:.1f} W @ {peak_hour_label(res['series'])}，"
                  f"指标 {res['index_w_m2']:.1f} W/m²，冬季 {res['winter']['total']:.1f} W{fold}"
                  f" → {Path(r['file']).name}")

    print(f"\n{'编号':<8}{'面积':>9}{'峰值W':>11}{'W/m²':>9}{'峰值时刻':>9}{'冬季W':>10}{'W/m²':>8}")
    for r in done:
        res = r["res"]
        area = res["meta"]["area"]
        wr = res["winter"]["total"]
        print(f"{str(r['room'].get('code')):<8}{area:>9.2f}{res['peak']:>11.1f}"
              f"{res['index_w_m2']:>9.1f}{peak_hour_label(res['series']):>9}"
              f"{wr:>10.1f}{(wr / area if area else 0):>8.1f}")
    print(f"\n已输出 {len(done)} 个文件 → {args.out}（侧车 *.verify.json 供 verify_detail.py 复核）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
