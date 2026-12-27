#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""fill_room_detail.py —— 按 v7 模板填《房间负荷计算明细》（冷负荷 + 热负荷两张表）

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
  "people": {"n": 34, "phi": 0.93, "qs": 61, "qq": 73},
  "light":  {"scheme": 1, "n1": 1.0, "n0": 0.35, "N": 1100},
  "equip":  {"q_f": 13, "n1": 1, "n2": 1, "n3": 1, "n4": 1, "N": 0, "eta": 0.9},
  "food":   {"n": 0, "per_person": 17.4},
  "fresh":  {"L": 1020, "h_w": 88.21, "h_n": 53.17},
  "winter_add": [{"item": "朝向修正 北", "rate": 0.05}]
}

设计口径：
- 夏季按 GB50736 7.2.4 冷负荷系数法（外墙/屋面/外窗三式 + 日射 + 内围护稳态 + 室内热源）；
- 冬季按式(5.2.4) Q=α·K·F·(tn−twn) 基本耗热 + 附加 + 渗透，四段分开写；
- 逐时系数（t_wc / C_clc / D_jmax）全部从规范参数库读，不写死；
- 室内热源逐时冷负荷系数一律按 GB50736-2012 表 H.0.5-1（人体 C_LQ）、
  H.0.5-2（照明 X）、H.0.5-3（设备 X），由每日工作小时数选行；
  旧 JSON 的 people.clq / light.X / equip.X 不再参与计算；
- 只写黄底输入格，公式行一律不动；写完同步输出 *.verify.json 侧车给 verify_detail.py 复核。

退出码：0 成功 / 1 输入有问题（房间数据缺项）/ 2 环境问题（模板、数据缺失）/ 3 复核不过
"""
from __future__ import annotations

import argparse
import json
import math
import re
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

# ---- v7 模板固定行号（改模板必须先改这里） ----------------------------------
COLD = "冷负荷计算"
HEAT = "热负荷计算"

R = {
    "title": "A3",
    "city": "B7", "twb": "B8", "twb_2": "B9", "tdp": "B10",
    "tn_pair": "B11", "K_curtain": "B12", "SC": "B13", "Cz": "B14",
    "K_inner": "B15", "src_twlc": "B16", "src_cclc": "B17", "src_djmax": "B18",
    "rh_pair": "B19",
    # v7：外墙 4 组（东24/南30/西36/北42，每组 +5 是 CL 行）
    "wall": (24, 25, 26, 27, 28),
    "wall_groups": {"东": 24, "南": 30, "西": 36, "北": 42},
    # v7：屋面 51-56
    "roof": (51, 52, 53, 54, 55),
    # v7：幕墙 4 组（东60/南66/西72/北78）
    "curtain": (60, 61, 62, 63, 64),
    "curtain_groups": {"东": 60, "南": 66, "西": 72, "北": 78},
    # v7：日射 4 组（东87/南93/西99/北105）
    "solar": (87, 88, 89, 90, 91),
    "solar_groups": {"东": 87, "南": 93, "西": 99, "北": 105},
    # v7：内墙 115-117 / 内窗 119 / 内门 120 / 楼板 123-124 / 地面 128-129
    "inner_wall_rows": [115, 116, 117],
    "inner_window_row": 119,
    "inner_door_row": 120,
    "slab_rows": [123, 124],
    "ground_rows": [128, 129],
    # v6/v7：人员 142-146 + 散湿 149；照明三选一 / 设备 / 食物 201-206
    "people": (142, 143, 144, 145, 146),
    "people_m": 149,        # 3.1 人体散湿 D_s（kg/h，n·φ·q_q·3600/2450/1000≈q_q·1.469/1000）
    "light": {1: (153, 154, 155), 2: (159, 160, 161), 3: (165, 166, 167, 168)},
    "equip_qs": {1: (174, 175, 176, 177, 178), 2: (182, 183, 184, 185, 186), 3: (190,)},
    "equip_area_qf": (190, 191),
    "equip_total": 195, "equip_X": 196,
    "food": (201, 202, 203),   # n / 显热 q_s / 潜热 q_q
    "food_x": 204,             # 食物冷负荷系数 X
    "food_m": 210,             # 3.5 湿负荷汇总里的食物散湿 D_f（kg/h）
    "wet": {"people": 209, "food": 210, "fresh": 211, "total": 212},
    # v7：四、新风 221(L)/222(G)/223(h_w)/224(h_n)/225(Δh)/226(全热)
    #              228(t_w)/229(t_n)/230(Δt)/231(显热)/232(潜热)
    #              233(d_w)/234(d_n)/235(Δd)/236(湿负荷)
    "fresh_L": "F221", "fresh_hw": "F223", "fresh_hn": "F224",
    "fresh": {"L": 221, "G": 222, "hw": 223, "hn": 224, "dh": 225, "Q": 226,
              "tw": 228, "tn": 229, "dt": 230, "qx": 231, "ql": 232,
              "dw": 233, "dn": 234, "dd": 235, "W": 236},
    # v7：2.3 渗透 132(n2)/133(V)/134(G2)/135(G1)/136(G)/137(Q)
    "infil": {"n2": 132, "V": 133, "G2": 134, "G1": 135, "G": 136, "Q": 137},
    "area": "M256", "peak": "B256", "index": "J256",
    # v7：五、汇总 合计在 253 行，新风湿/总湿在 254/255 行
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


def resolve_light_n(lt: dict, area: float) -> float:
    """照明灯具安装功率 N(W)：优先取 N；v18 热源表按功率密度(W/m²)填时按面积折算。"""
    N_in = pick(lt, "N")
    if N_in in (None, "", 0):
        dens = pick(lt, "power_density", "density", "LPD", "lpd", "q_f")
        if dens not in (None, ""):
            N_in = float(dens) * float(area or 0)
    return float(N_in or 0)


def flat(v, n: int = HOURS, default=0.0):
    """把 "24h" / 标量 / 24 数组统一成 24 个数的列表。"""
    if isinstance(v, (int, float)):
        return [float(v)] * n
    if isinstance(v, (list, tuple)):
        out = [float(x) for x in v[:n]]
        out += [out[-1] if out else default] * (n - len(out))
        return out
    return [float(default)] * n


_H05_PATH = Path(__file__).with_name("h05_coeff_tables.json")
_H05_DATA = None


def h05_curve(kind: str, use_hours=None):
    """GB50736-2012 附录H 表H.0.5-1/-2/-3 的逐时冷负荷系数（24 列，8:00→次日7:00）。

    原表行=每日工作小时数 1…24，列=1…24 为“从开始工作时刻算起到计算时刻的持续时间”。
    明细在开始工作整点的持续时间为 0（系数 0，与项目 A101 的 H.0.5 明细一致），
    之后按使用窗口的顺序依次取原表列 1、2、…、n-1；非使用时段为 0。
    未给使用时段（或 24 h）按原表第 24 行取，各列均为 1.00。
    """
    global _H05_DATA
    if _H05_DATA is None:
        _H05_DATA = json.loads(_H05_PATH.read_text(encoding="utf-8"))
    rows = _H05_DATA["tables"][kind]["rows"]
    if isinstance(use_hours, str):
        use_hours = parse_use_hours(use_hours)
    if not use_hours:
        return [1.0] * HOURS
    # 按明细的 8:00→次日 7:00 顺序排使用小时（支持跨夜班）
    order = [(8 + i) % HOURS for i in range(HOURS)]
    use_set = {int(h) for h in use_hours}
    used = [h for h in order if h in use_set]
    n = len(used)
    if not 1 <= n <= HOURS:
        raise ValueError("表H.0.5 工作小时数必须在 1…24 内")
    pos = [order.index(h) for h in used]
    if pos != list(range(pos[0], pos[0] + n)):
        raise ValueError(
            "GB 50736-2012 表H.0.5-1/-2/-3 只给出每日一段连续工作时段（从开始工作时刻到计算时刻的持续时间）"
            "的系数；use_hours 不是单个连续区间（如 8:00-12:00,13:00-18:00）时不能直接按总小时数取行。"
            "请按单一连续使用时段计算，或把分段工况另行处理。"
        )
    if n >= HOURS:
        return [1.0] * HOURS
    row = rows[n - 1]
    out = [0.0] * HOURS
    for k, h in enumerate(used):
        if k == 0:
            continue  # 开始工作时刻的持续时间为 0，系数记 0
        out[(h - 8) % HOURS] = row[k - 1]
    return out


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
    """从城市气象库取夏/冬室外参数；找不到就报错（不许猜）。

    容错「拉萨市」「北京|北京」「北京市|北京」；by_name 存的是 key 列表，原实现直接
    当 city dict 用，只有走到该分支就会 AttributeError。
    """
    cities = city_db.get("cities") or {}
    q = str(city or "").strip()
    if not q:
        print("[错误] 房间没给 city")
        sys.exit(1)
    if q in cities:
        return cities[q]

    def np_(s):
        s = re.sub(r"\s+", "", str(s or ""))
        for suf in ("维吾尔自治区", "壮族自治区", "回族自治区", "特别行政区", "自治区", "省", "市"):
            if s.endswith(suf) and len(s) > len(suf):
                return s[: -len(suf)]
        return s

    def nc_(s):
        s = re.sub(r"\s+", "", str(s or ""))
        for suf in ("自治县", "自治州", "地区", "市", "县", "区", "盟", "旗"):
            if s.endswith(suf) and len(s) > len(suf) + 1:
                return s[: -len(suf)]
        return s

    hits = []
    if "|" in q:
        p, c = q.split("|", 1)
        c = CITY_ALIASES.get(nc_(c), nc_(c))
        hits = [v for k, v in cities.items()
                if np_(k.split("|")[0]) == np_(p) and nc_(k.split("|")[-1]) == c]
    if not hits:
        want = CITY_ALIASES.get(nc_(q.split("|")[-1]), nc_(q.split("|")[-1]))
        hits = [v for k, v in cities.items() if nc_(k.split("|")[-1]) == want]
    if not hits:
        hits = [v for k, v in cities.items() if nc_(q.split("|")[-1]) in nc_(k)]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        names = "、".join(str(h.get("province") or "") + "|" + str(h.get("name") or "") for h in hits[:12])
        print(f"[错误] 「{q}」在库里有多座城市，请在房间 city 写成「省|市」：{names}")
        sys.exit(1)
    near = [k.split("|")[-1] for k in list(cities)[:8]]
    print(f"[错误] 城市气象库里没有「{q}」。示例：{', '.join(near)}")
    sys.exit(1)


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

# 城市库的 thermal_zone 是 1–11 数字码；不转名的话上面 ZONE_TO_GROUP 永远不命中
THERMAL_ZONE_NAMES = {
    "1": "严寒A", "2": "严寒B", "3": "严寒C", "4": "寒冷A", "5": "寒冷B",
    "6": "夏热冬冷A", "7": "夏热冬冷B", "8": "夏热冬暖A", "9": "夏热冬暖B",
    "10": "温和A", "11": "温和B",
}

# 规范用现名、库用旧名：只补一一对应的
CITY_ALIASES = {"亳州": "亳县"}


def zone_name(code) -> str:
    code = str(code or "").strip()
    return THERMAL_ZONE_NAMES.get(code, code or "未知")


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
    zone = zone_name((city_row or {}).get("thermal_zone"))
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


# ---------------- v6 新增：逐朝向 / 湿空气 / 换气次数 ----------------
CARDINALS = ["东", "南", "西", "北"]
ORIENT_ALIAS = {
    "E": "东", "S": "南", "W": "西", "N": "北",
    "东": "东", "南": "南", "西": "西", "北": "北",
    "SE": "东南", "SW": "西南", "NE": "东北", "NW": "西北",
    "东南": "东南", "西南": "西南", "东北": "东北", "西北": "西北",
}


def orient_of(item, idx=0, default="东"):
    """取朝向；没写就按 东/南/西/北 顺序轮（保证多面墙不会挤到一组）。"""
    raw = str(pick(item, "orient", default="") or "").strip().upper()
    if not raw:
        return CARDINALS[idx % 4]
    return ORIENT_ALIAS.get(raw, default)


def ps_kpa(t_c):
    """饱和水蒸气分压力 kPa（Magnus 式）。"""
    t = float(t_c)
    return 0.6108 * math.exp(17.27 * t / (t + 237.3))


H_LETTER = {"东": "E", "南": "S", "西": "W", "北": "N",
            "东南": "SE", "西南": "SW", "东北": "NE", "西北": "NW"}


def ht_key(o):
    """中文朝向 → 附录H 表里的字母键。"""
    return H_LETTER.get(o, "E")


def d_from_rh(t_c, rh, p_kpa):
    """由干球 + 相对湿度算含湿量 g/kg。"""
    ps = ps_kpa(t_c)
    pv = max(0.0, min(0.99, float(rh) / 100.0)) * ps
    return 621.98 * pv / max(1e-6, (float(p_kpa) - pv))



def _twl_cache() -> dict:
    """读 `_data/缓存/twl.json`（twl_lookup.py 写的 A 级逐时温度），失败返回空。"""
    try:
        import os
        from pathlib import Path
        base = None
        for env in ("NTFHJS_DATA", "NTFHJS_DATA_DIR"):
            v = os.environ.get(env)
            if v:
                base = Path(v)
                break
        if base is None:
            home = os.environ.get("DSH_HOME") or os.environ.get("DEEPSEEK_HOME") or str(Path.home() / ".dsh")
            base = Path(home) / "ntfhjs" / "_data"
        f = base / "缓存" / "twl.json"
        if not f.is_file():
            return {}
        return json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _twl_from_cache(cache: dict, city: str, kind: str, code, orient: str):
    """从缓存里取 24 值（1:00–24:00）；取不到返回 None。"""
    if not cache or code in (None, "") or not city:
        return None
    try:
        code_i = int(code)
    except (TypeError, ValueError):
        return None
    key = "%s|%s|%d|%s" % (city, kind, code_i, orient if kind == "wall" else "")
    hit = cache.get(key)
    if not hit:
        return None
    vals = hit.get("values") or []
    return vals if len(vals) == HOURS else None


def enthalpy(t_c: float, d_gkg: float) -> float:
    """湿空气比焓 kJ/kg(干空气)：h = 1.006·t + d·(2501 + 1.86·t)/1000。"""
    return 1.006 * float(t_c) + float(d_gkg) * (2501.0 + 1.86 * float(t_c)) / 1000.0


def d_from_wb(t_db, t_wb, p_kpa):
    """由干球 + 湿球算含湿量 g/kg 干空气（ASHRAE 湿球式，p 以 kPa 计）。

    旧式漏了干空气显热项 −1.006·(t_db − t_wb)，北京 33.5/26.4 ℃ 会算成 21.8 g/kg
    （应约 19.1），新风湿负荷偏大 ~30%。与 fill_book 的 d_from_wb 口径对齐。
    """
    if t_wb is None:
        return None
    t_db = float(t_db); t_wb = float(t_wb)
    ws = d_from_rh(t_wb, 100.0, p_kpa) / 1000.0          # 湿球温度下的饱和含湿量 kg/kg
    w = ((2501.0 - 2.326 * t_wb) * ws - 1.006 * (t_db - t_wb)) / \
        (2501.0 + 1.86 * t_db - 4.186 * t_wb)
    return max(w, 0.0) * 1000.0


def ach_by_volume(vol_m3):
    """手册 表20.10-2 换气次数（按房间容积，一或两面外露）。"""
    v = float(vol_m3 or 0)
    if v <= 0:
        return 0.0
    for limit, n in ((500, 0.70), (1000, 0.60), (1500, 0.55), (2000, 0.50),
                     (2500, 0.42), (3000, 0.40)):
        if v <= limit:
            return n
    return 0.35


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

    # 使用时段不是 8:00 起时仍按窗口起点确定使用的表列（h05_curve 直接在小时轴上对齐）；
    # offset 只写入侧车，供计算书核对使用时段口径。
    offset = 0
    if use_hours:
        first = next((h for h in ((8 + i) % HOURS for i in range(HOURS)) if h in use_hours), 8)
        offset = (first - 8) % HOURS

    if use_hours:
        warn(f"室内热源系数按 GB50736-2012 表H.0.5-1~3：工作小时数 {len(use_hours)} h，"
             f"起点 {(8 + offset) % HOURS:02d}:00（首小时 C_LQ/X=0，其后依次取原表列1…{len(use_hours)-1:g}）")

    # ---- 2.1.1 外墙（逐面算，按朝向分组）；t_wlq 由表H.0.1-1/4.1.11 给 ----
    wall = env.get("wall") or []
    twlq = room.get("t_wlq")
    explicit_twlq = isinstance(twlq, list) and len(twlq) >= HOURS
    if explicit_twlq:
        room["_twlq_from_json"] = True      # 房间 JSON 里给的逐时值按「8:00→次日7:00」理解
    if not explicit_twlq:
        twp = float(cp.get("summer_daily_mean") or (tn + 6))
        dr = float(cp.get("summer_daily_range") or 8)
        beta = ((param_db.get("hourlyTables") or {}).get("outdoor_hourly_temp") or {}).get("beta_24") or [0.0] * 24
        _cache = _twl_cache()
        _wall_code = next((it.get("code") or it.get("twl_code") for it in wall
                           if (it.get("code") or it.get("twl_code"))), None)
        _wall_orr = next((str(pick(it, "orient", default="") or "").strip() for it in wall
                          if str(pick(it, "orient", default="") or "").strip()), None)
        _city_raw = cp.get("city") or room.get("city") or cp.get("name") or ""
        _city_key = str(_city_raw).split("|")[-1].strip()
        _hit = _twl_from_cache(_cache, _city_key, "wall", _wall_code, _wall_orr or "E")
        if _hit is not None:
            twlq = table_to_8507(_hit)
            room["_twlq_source"] = "表H.0.1 缓存（%s 编号%s %s向）" % (_city_key, _wall_code, _wall_orr or "E")
            warn(room["_twlq_source"] + "：用 twl_lookup 缓存里的 A 级逐时温度")
        else:
            twlq = table_to_8507([twp + b * dr + 1 for b in beta])
            room["_twlq_approx"] = True
            if _wall_code:
                warn("外墙写了构造编号 %s，但缓存里没有该城市的 t_wlq；仍用 4.1.11 近似（B 级）。"
                     "要 A 级请跑 twl_lookup.py --city %s --kind wall --code %s --orient %s"
                     % (_wall_code, _city_key, _wall_code, _wall_orr or "E"))

    def group_by_orient(items, prefix):
        """同朝向的多面墙/多扇窗合并到一组：F 相加，K 按面积加权。"""
        g = {}
        for i, it in enumerate(items):
            F = float(pick(it, "F", default=0) or 0)
            if F <= 0:
                continue
            o = orient_of(it, i)
            slot = g.setdefault(o, {"orient": o, "K": 0.0, "F": 0.0, "count": 0, "items": []})
            K = float(pick(it, "K", default=0) or 0)
            slot["K"] = (slot["K"] * slot["F"] + K * F) / (slot["F"] + F)
            slot["F"] += F
            slot["count"] += 1
            slot["items"].append(it)
        for o, slot in g.items():
            if slot["count"] > 1:
                warn(f"{prefix} {o} 向有 {slot['count']} 个构件，已合并成一组（K 按面积加权）；"
                     f"要逐扇列出请复制模板里的构件块")
        return g

    # 墙没写朝向时，按「窗在哪面墙，墙就在哪个朝向」分配：
    # 有窗的朝向按窗面积占比重分墙面积；没有窗的墙面积均摊到各朝向
    def split_wall_by_windows(wall_items_, curt_items_):
        tot_f = sum(float(pick(it, "F", default=0) or 0) for it in wall_items_)
        if tot_f <= 0:
            return []
        w_area = {}
        for c0 in curt_items_:
            if float(pick(c0, "F", default=0) or 0) > 0:
                o = orient_of(c0, 0)
                w_area[o] = w_area.get(o, 0.0) + float(pick(c0, "F", default=0) or 0)
        if not w_area:
            return []
        tot_w = sum(w_area.values())
        out = []
        for o, f_win in w_area.items():
            K = float(pick(wall_items_[0], "K", default=0) or 0)
            out.append({"orient": o, "K": K, "F": tot_f * f_win / tot_w, "count": 1})
        return out

    wall_has_orr = any(str(pick(it, "orient", default="") or "").strip() for it in wall)
    wall_g = group_by_orient(wall, "外墙") if wall_has_orr else {}
    if wall and not wall_g:
        auto = split_wall_by_windows(wall, room.get("envelope", {}).get("curtain") or [])
        if auto:
            wall_g = {w["orient"]: w for w in auto}
            warn("外墙没有写朝向，已按「窗在哪面墙、墙就是那个朝向」分配外墙面积："
                 + "、".join(f"{w['orient']} {w['F']:.1f} m²" for w in auto)
                 + "（要精确请给 wall 每项加 orient）")
        else:
            wall_g = group_by_orient(wall, "外墙")
    wall_items = []
    for o, slot in wall_g.items():
        s = [slot["K"] * slot["F"] * (twlq[h] - tn) for h in range(HOURS)]
        wall_items.append({"orient": o, "K": slot["K"], "F": slot["F"],
                           "t": list(twlq), "tn": tn, "series": s})
    series["外墙"] = [sum(w["series"][h] for w in wall_items) for h in range(HOURS)] or [0.0] * HOURS
    rows["wall_items"] = wall_items

    # ---- 2.1.2 屋面 ----
    roof = env.get("roof") or []
    roof_s = z()
    twlm = room.get("t_wlm")
    roof_item = None
    if roof:
        r0 = roof[0]
        K = float(pick(r0, "K", default=0)); F = float(pick(r0, "F", default=0))
        if not (isinstance(twlm, list) and len(twlm) >= HOURS):
            twlm = [twlq[h] + 2.0 for h in range(HOURS)]
            room["_twlm_approx"] = True
        if F:
            roof_s = [K * F * (twlm[h] - tn) for h in range(HOURS)]
            roof_item = {"K": K, "F": F, "t": list(twlm), "tn": tn}
    series["屋面"] = roof_s
    rows["roof"] = roof_item

    # ---- 2.1.3 幕墙/外窗（逐扇算，按朝向分组）+ 2.1.4 日射（同朝向配对）----
    curt = env.get("curtain") or []
    twc = [float(x) for x in ht["twc"]]
    curt_g = {}
    solar_g = {}
    for i, c0 in enumerate(curt):
        F = float(pick(c0, "F", default=0) or 0)
        if F <= 0:
            continue
        K = float(pick(c0, "K", default=0) or 0)
        o = orient_of(c0, i)
        slot = curt_g.setdefault(o, {"orient": o, "K": 0.0, "F": 0.0, "count": 0})
        slot["K"] = (slot["K"] * slot["F"] + K * F) / (slot["F"] + F)
        slot["F"] += F
        slot["count"] += 1
        # 新模板（围护 v7）给 SHGC；GB50736 的 SC 用 SC = SHGC/0.87 换算
        _shgc = pick(c0, "SHGC")
        if _shgc not in (None, ""):
            SC = float(_shgc) / 0.87
        else:
            SC = float(pick(c0, "SC", default=0.4))
        Cw = float(pick(c0, "Cw", default=1.0))
        Cn = float(pick(c0, "Cn", default=1.0))
        Cz = Cw * Cn * (SC / 0.99)
        cclc = ht["cclc"].get(ht_key(o)) or ht["cclc"].get("E") or [0.0] * HOURS
        dj = float(ht["djmax"].get(ht_key(o)) or ht["djmax"].get("E") or 0)
        ss = solar_g.setdefault(o, {"orient": o, "Cclc": list(cclc), "Cz": Cz, "Djmax": dj,
                                    "F": 0.0, "SC": SC, "SHGC": SC * 0.87,
                                    "series": [0.0] * HOURS, "count": 0})
        ss["F"] += F
        ss["count"] += 1
        ss["series"] = [ss["series"][h] + cclc[h] * Cz * dj * F for h in range(HOURS)]
    curt_items, solar_items = [], []
    for o, slot in curt_g.items():
        s = [slot["K"] * slot["F"] * (twc[h] - tn) for h in range(HOURS)]
        curt_items.append({"orient": o, "K": slot["K"], "F": slot["F"], "t": list(twc),
                           "tn": tn, "series": s})
    for o, slot in solar_g.items():
        solar_items.append(slot)
    series["幕墙"] = [sum(c["series"][h] for c in curt_items) for h in range(HOURS)] or [0.0] * HOURS
    series["日射"] = [sum(s["series"][h] for s in solar_items) for h in range(HOURS)] or [0.0] * HOURS
    rows["curtain_items"] = curt_items
    rows["solar_items"] = solar_items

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
    # 地面：GB50736 7.2.6-1 —— 舒适性空调可不计；工艺性空调有外墙时算距外墙 2 m 带
    ac_type = str(room.get("ac_type") or room.get("acType") or "comfort").lower()
    is_process = ac_type.startswith("process") or ac_type in ("工艺", "工艺性")
    t_soil = float(t_ground if t_ground is not None else tn) or tn
    ground_total = 0.0
    ground_note = ""
    g_items = env.get("ground") or []
    g_band_f = float(pick(g_items[0], "F", default=0) or 0) if g_items else 0.0
    g_t_nei = tn
    if g_items:
        if is_process:
            perim = float(pick(env, "perimeter", default=0) or 0)
            if perim > 0:
                g_band_f = perim * 2.0
            K = float(pick(g_items[0], "K", default=0) or 0)
            ground_total = K * g_band_f * max(0.0, t_soil - tn)
            g_t_nei = t_soil
            ground_note = f"工艺性空调，按距外墙 2 m 带（{g_band_f:.1f} m²）"
        else:
            ground_note = "舒适性空调，按 7.2.6-1 不计地面传热"
    series["楼板"] = [slab_total] * HOURS
    series["地面"] = [ground_total] * HOURS
    # 这里必须显式带 process/t_nei：fill_cold 靠它区分「工艺性」与「舒适性不计」，
    # 之前缺 process 键让 .get("process") 恒为假，工艺性地面被当舒适性清零。
    rows["ground"] = {"F": g_band_f,
                      "K": float(pick(g_items[0], "K", default=0) or 0) if g_items else 0.0,
                      "t_nei": g_t_nei, "process": bool(is_process and g_items),
                      "note": ground_note}

    # 3.1 人员
    p = room.get("people") or {}
    n = float(pick(p, "n", default=0))
    phi = float(pick(p, "phi", default=1.0))
    qs = float(pick(p, "qs", default=0))
    qq = float(pick(p, "qq", default=0))
    coeffs = {
        "source": "GB50736-2012 附录H 表H.0.5-1/-2/-3",
        "working_hours": len(use_hours) if use_hours else 24,
        "people_clq": h05_curve("people_clq", use_hours),
        "light_x": h05_curve("light_x", use_hours),
        "equip_x": h05_curve("equip_x", use_hours),
    }
    clq = coeffs["people_clq"]
    people_s = [n * phi * (qs * clq[i] + qq) for i in range(HOURS)]
    series["人体"] = people_s

    # 3.2 照明（三选一）
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = coeffs["light_x"]
    N = resolve_light_n(lt, area)
    if scheme == 2:
        n1 = float(pick(lt, "n1", default=1.0))
        light_s = [1.2 * n1 * N * X[i] for i in range(HOURS)]
    elif scheme == 3:
        # 暗装荧光灯灯罩效率修正系数 n0：手册 20.6 取 0.35（旧默认 0.8 会让照明偏大 2.3 倍）
        n1 = float(pick(lt, "n1", default=1.0)); n0 = float(pick(lt, "n0", default=0.35))
        light_s = [n1 * n0 * N * X[i] for i in range(HOURS)]
    else:
        n1 = float(pick(lt, "n1", default=1.0))
        light_s = [n1 * N * X[i] for i in range(HOURS)]
    series["照明"] = light_s

    # 3.3 设备：《手册》20.9 的三种做法可以同时存在（电热/电动按 N，办公及电器按 q_f·F），
    #     不能再写成三选一；三类都要算，合计才完整。
    eq = room.get("equip") or {}
    q_f = pick(eq, "q_f", "power_density", "density")
    q_f_val = float(q_f) if q_f not in (None, "") else 0.0
    N = float(pick(eq, "N", default=0) or 0)
    kind = str(pick(eq, "kind", default="") or "").lower()
    en1 = float(pick(eq, "n1", default=1)); en2 = float(pick(eq, "n2", default=1))
    en3 = float(pick(eq, "n3", default=1)); en4 = float(pick(eq, "n4", default=1))
    eta = max(float(pick(eq, "eta", default=0.9) or 0.9), 1e-6)
    equip_electric = en1 * en2 * en3 * en4 * N if kind != "motor" else 0.0
    equip_motor = en1 * en2 * en3 * N / eta if kind == "motor" else 0.0
    equip_area = q_f_val * area
    qs_equip = equip_electric + equip_motor + equip_area
    if N and q_f_val:
        warn(f"{room.get('code', '')} 设备同时有 N 与 q_f：按「电动/电热 + 单位面积」叠加，"
             f"合计 {qs_equip:.0f} W")
    eX = coeffs["equip_x"]
    equip_s = [qs_equip * eX[i] for i in range(HOURS)]
    series["设备"] = equip_s

    # 3.4 食物：显热 q_s 与潜热 q_q 分开算，散湿量 D = n·g/1000（kg/h）
    #     q_s 默认 9 W/人（20.11），q_q 默认 8.4 W/人（12 g/(h·人) × 700 W/(kg/h)）；
    #     输入只给「单位散热量」per_person 时，q_s = per_person − q_q
    fd = room.get("food") or {}
    fn = float(pick(fd, "n", default=0))
    fpp = pick(fd, "per_person", default=17.4)
    fqq = pick(fd, "q_q", "latent", "qq_per_person")
    fqq = float(fqq) if fqq not in (None, "") else 8.4
    fqs = pick(fd, "q_s", "sensible", "qs_per_person")
    if fqs in (None, ""):
        fqs = max(float(fpp or 0) - fqq, 0.0) if fpp not in (None, "") else 9.0
    fqs = float(fqs)
    fpg = pick(fd, "per_person_m", "mq_per_person", "g_per_person", "moisture_per_person")
    if fn > 0 and fpg in (None, ""):
        warn(f"{room.get('code', '')} 食物只有散热量没有散湿量，按手册 20.12.3 取 12 g/(h·人)"
             "（室内热源表请在「单位散湿量」列填）")
    fpm = float(fpg if fpg not in (None, "") else 12.0)
    # 食物 X 不属于 GB 50736 表 H.0.5；沿用旧 JSON 的 24 数组（index0=8:00），按窗口起点平移。
    fX = shift_profile(flat(pick(fd, "X", default="24h"), default=1.0), offset)
    food_s = [fn * fqs * fX[i] + fn * fqq * fX[i] for i in range(HOURS)]
    m_food = fn * fpm / 1000.0
    series["食物"] = food_s

    # ---- 四、新风：全热 / 显热 / 潜热 / 湿负荷 ----
    fr = room.get("fresh") or {}
    L = float(pick(fr, "L", default=0))
    t_w = float(cp.get("summer_dry_bulb") or (tn + 4))
    p_kpa = float(cp.get("summer_pressure") or 1004.0) / 10.0
    wet = cp.get("summer_wet_bulb")
    d_w = None
    if wet not in (None, ""):
        try:
            d_w = d_from_wb(t_w, float(wet), p_kpa)
        except Exception:
            d_w = None
    if d_w is None:
        d_w = d_from_rh(t_w, 55.0, p_kpa)
    _rh_raw = room.get("summer", {}).get("rh")
    if _rh_raw in (None, ""):
        warn("房间没给夏季室内相对湿度（summer.rh），暂按 50% 估算——它直接决定新风湿负荷与潜热冷负荷，请在围护参数表 H 列补上")
        rh_indoor, rh_assumed = 50.0, True
    else:
        rh_indoor, rh_assumed = float(_rh_raw), False
    d_n = d_from_rh(tn, rh_indoor, p_kpa)
    # 比焓一律按温度+含湿量现场算，不再直接吃 JSON 里的 h_w/h_n（那里是手填的死数，改湿度它不会跟着变）
    hw = enthalpy(t_w, d_w)
    hn = enthalpy(tn, d_n)
    _hw_json, _hn_json = pick(fr, "h_w"), pick(fr, "h_n")
    for _tag, _json, _calc in (("h_w", _hw_json, hw), ("h_n", _hn_json, hn)):
        if _json not in (None, ""):
            try:
                if abs(float(_json) - _calc) > 2.0:
                    warn("%s 用 JSON 给的 %.1f kJ/kg 与按「%.1f℃、含湿量 %.2f g/kg」重算的 %.1f 差 %.1f，已按温度+湿度重算（湿度变了它会跟着变）"
                         % (_tag, float(_json), t_w if _tag == "h_w" else tn,
                            d_w if _tag == "h_w" else d_n, _calc, abs(float(_json) - _calc)))
            except (TypeError, ValueError):
                pass
    g = L * 1.2
    fresh_q = g * (hw - hn) / 3.6
    qx = 1.2 * L * 1.01 * (t_w - tn) / 3.6
    ql = fresh_q - qx
    w_fresh = 1.2 * L * (d_w - d_n) / 1000.0
    series["新风"] = [fresh_q] * HOURS

    # ---- 2.3 渗透：默认不计（手册 20.10：仅新风无法维持正压时估算）----
    infil = room.get("summer_infil") or room.get("infiltration") or None
    i_n2 = 0.0; i_vol = 0.0; i_g = 0.0; i_q = 0.0
    if infil:
        i_vol = float(pick(infil, "volume", default=room.get("volume", 0)) or 0)
        if i_vol <= 0 and room.get("area"):
            i_vol = float(room["area"]) * float(pick(infil, "height", default=room.get("height", 3.3)))
        ach = pick(infil, "ach", default=None)
        i_n2 = float(ach) if ach not in (None, "") else ach_by_volume(i_vol)
        if int(pick(infil, "exposed_faces", default=1)) >= 3:
            i_n2 *= 1.15
        g2 = i_n2 * i_vol * 1.2
        g1 = float(pick(infil, "g1", default=0) or 0)
        i_g = g2 + g1
        i_q = 0.28 * i_g * (t_w - tn)
        warn(f"按 summer_infil 计入夏季渗透：n2={i_n2:.2f} 次/h、V={i_vol:.1f} m³、"
             f"G={i_g:.1f} kg/h、Q={i_q:.0f} W（依据手册 20.10）")
    series["渗透"] = [i_q] * HOURS
    series["total"] = [sum(series[k][i] for k in series) for i in range(HOURS)]

    # ---- 湿负荷（kg/h）：人体 + 食物 + 新风，与计算书小计表口径一致 ----
    moisture = {
        # q_q 为潜热(W/人)；按 Δh≈2450 kJ/kg 换算：kg/h = q_q·3600/2450/1000 ≈ q_q·1.469/1000
        # （与 fill_book 的 w_person=qq·1.469 g/(h·人) 及项目最终计算书一致）
        "people_kg_h": round(n * phi * qq * 3600.0 / 2450.0 / 1000.0, 4),
        "food_kg_h": round(m_food, 4),
        "fresh_kg_h": round(float(w_fresh), 4),
        "food_per_person_m": fpm,
    }
    moisture["total_kg_h"] = round(
        moisture["people_kg_h"] + moisture["food_kg_h"] + moisture["fresh_kg_h"], 4)

    peak = max(series["total"])
    idx = peak / area if area else 0.0
    return {
        "series": series, "peak": peak, "index_w_m2": idx,
        "coeffs": coeffs,
        "offset": offset,
        "g_fresh": L, "h_w": float(hw), "h_n": float(hn),
        "detail": {
            "fresh": {"L": L, "t_w": t_w, "t_n": tn, "rh": rh_indoor, "rh_assumed": rh_assumed,
                      "d_w": d_w, "d_n": d_n,
                      "q_total": fresh_q, "q_sens": qx, "q_lat": ql, "w": w_fresh},
            "infil": {"n2": i_n2, "V": i_vol, "G": i_g, "Q": i_q,
                      "method": "ach" if infil else "off"},
            "ground": rows.get("ground") or {},
            "walls": rows.get("wall_items") or [],
            "curtains": rows.get("curtain_items") or [],
            "solars": rows.get("solar_items") or [],
            "moisture": moisture,
        },
        "inner_const": inner_total,
        "winter": winter_calc(room, tn, use_hours=use_hours),
        "rows": rows,
        "meta": {
            "area": area, "tn_summer": tn,
            "city": room.get("city"),
            "approx_twlq": bool(room.get("_twlq_approx")),
            "approx_twlm": bool(room.get("_twlm_approx")),
            "offset_h": offset,
            "interior_coeff_source": coeffs["source"],
            "interior_coeff_working_hours": coeffs["working_hours"],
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


def winter_calc(room: dict, tn_summer: float = None, use_hours=None) -> dict:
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
    if height <= 0:
        warn(f"{room.get('code', '')} 未给净高（room.height / winter.height）："
             f"冬季房高附加按 0 计、换气体积按 面积×3.3 估算，请在侧车补净高")
    beta_f = float(pick(w, "beta_wind", default=0))
    # 表 5.1-4 第 7 条：间歇附加。手册原文是「仅白天使用 −20%、不经常使用 −30%」；
    # 本插件口径（用户 2026-12-07 定）：连续使用 ≤ 8 h/天 才算间歇，计 −20%；
    # 连续 8 h 以上（含 8~18 点这种一个班）不计。要覆盖就写 winter.beta_intermittent。
    _an_cfg = pick(w, "beta_intermittent", default=None)
    daily_h = len(use_hours) if use_hours else None
    if _an_cfg is not None:
        beta_an = float(_an_cfg)
        _an_reason = "winter.beta_intermittent 指定"
    elif daily_h is not None and daily_h <= 8:
        beta_an = -0.20
        _an_reason = "每天使用 {} h ≤ 8 h，按表 5.1-4 第 7 条间歇附加 −20%".format(daily_h)
    else:
        beta_an = 0.0
        _an_reason = ("每天使用 {} h，按连续使用不计间歇附加".format(daily_h) if daily_h
                      else "未给使用时段，按连续使用不计间歇附加")
    if beta_an:
        print("  ! {} 冬季：{}".format(room.get("code", ""), _an_reason))
    city = str(room.get("city") or "")

    items = []

    def add_item(it, part, orient, t_nei, alpha, is_window=False):
        items.append({
            "name": it.get("name") or f"{part} {len(items) + 1}", "part": part,
            "orient": orient, "K": float(pick(it, "K", default=0)),
            "F": float(pick(it, "F", default=0)), "tn": tn, "twn": float(t_nei),
            "alpha": float(alpha), "is_window": is_window,
            # 缝隙法要用的两项（换气次数法用不到）
            "gap_length": float(pick(it, "gap_length", default=pick(it, "l", default=0)) or 0),
            "window_type": it.get("window_type") or "",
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
    # 按「不同朝向」计，而不是按墙段数：同一朝向拆两段不算两面外墙（否则多算 5%，
    # 渗透 K 也会从 0.46 误取 0.75）。
    n_ext_walls = len({str(it.get("orient") or "N").upper() for it in (env.get("wall") or [])})
    beta_lang = 0.05 if n_ext_walls >= 2 and bool(pick(w, "apply_two_walls", default=True)) else 0.0
    # 表 5.1-4 第 5 条：窗墙面积比 > 1 时 10%（仅外窗）
    wall_area = sum(float(pick(x, "F", default=0)) for x in (env.get("wall") or []))
    win_area = sum(float(pick(x, "F", default=0)) for x in (env.get("curtain") or []))
    wwr = (win_area / wall_area) if wall_area > 0 else 0.0
    beta_m = 0.10 if (wall_area > 0 and win_area > wall_area) else 0.0
    # 表 5.1-4 第 6 条：房高修正 2(H−4)%，上限 15%
    beta_ig = min(0.15, max(0.0, 2.0 * (height - 4.0) / 100.0)) if height > 4.0 else 0.0

    # 模板「五、冬季附加耗热量」里用户填的 8 个朝向修正率（单位 %）优先；
    # 没填的朝向退回表 5.1-4 的区间中值。
    _beta_cfg = w.get("beta") or {}

    def _beta_h(orient):
        key = str(orient).upper()
        if _beta_cfg:
            raw = None
            for k in (key, key.lower(), str(orient)):
                if k in _beta_cfg:
                    raw = _beta_cfg[k]
                    break
            if raw is not None:
                v = float(raw)
                return v / 100.0 if abs(v) > 1.0 else v       # 5 → 0.05；0.05 原样
        return ORIENT_BETA_H.get(key, 0.0)

    for it in items:
        dt = it["tn"] - it["twn"]
        it["dt"] = dt
        it["q_basic"] = it["alpha"] * it["K"] * it["F"] * dt
        bh = _beta_h(it["orient"]) if it["part"] in ("外墙", "外窗 / 透光幕墙") else 0.0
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
    # 5.2.6-1 朝向修正单独拎出来：计算书 C57「围护结构耗热量（含朝向修正）」= 基本 + βh，
    # C58「附加耗热量」只放风力/两面外墙/窗墙比/房高/间歇/外门，两类不能混。
    beta_h_total = sum(i["q_basic"] * i["betas"]["βh"] for i in items)
    adds = []
    for key, label in (("βf", "风力修正"), ("βlang", "两面外墙修正"),
                       ("βm", "窗墙面积比过大修正")):
        q = sum(i["q_basic"] * i["betas"][key] for i in items)
        if abs(q) > 0.5:
            adds.append({"item": label, "rate": sum(i["betas"][key] for i in items) / max(1, len(items)),
                         "base": basic, "q": q})
    q_after = basic + beta_h_total + sum(a["q"] for a in adds)
    for key, label in (("βig", "房高修正"), ("βan", "间歇修正")):
        r = beta_ig if key == "βig" else beta_an
        if abs(r) > 1e-9:
            adds.append({"item": label, "rate": r, "base": q_after, "q": q_after * r})
    add_total = sum(a["q"] for a in adds)

    # winter_add：手工追加的附加（例如「朝向修正 北 5%」），新口径里仍然生效，
    # 按给出顺序叠在 β 系列之后（每一步都以上一步的合计为基数）。0 值的跳过。
    for a in room.get("winter_add") or []:
        rate = float(pick(a, "rate", default=0))
        if abs(rate) < 1e-9:
            continue
        base_now = basic + beta_h_total + add_total
        adds.append({"item": a.get("item", "附加"), "rate": rate,
                     "base": base_now, "q": base_now * rate})
        add_total += base_now * rate

    # ---------------- Q2 冷风渗透
    leaks = []
    rho = _air_density(twn)
    cp_air = 1.01
    leak_cfg = w.get("infil") or {}
    # 用户 2026-12-07 定：默认换气次数法（表 5.1-13 按外露面数取 K）；
    # 要用缝隙法就显式写 winter.infil.method = "gap"。
    method = str(leak_cfg.get("method") or "ach").lower()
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

    # ---------------- Q3 外门开启（GB50736 5.2.6-3）
    # 模板「七、外门开启」：门型（下拉）+ 楼层数 n + 单扇门面积 F_d + K；
    # 附加率 = 65%n（一道门）/80%n（两道门，有门斗）/60%n（三道门）/500%（公建主要出入口）。
    # 也可以直接在 winter.beta_door 给附加率（单位 %），优先级最高。
    q3_total = 0.0
    _door_cfg = w.get("door") or {}
    if _door_cfg:
        dtype = str(pick(_door_cfg, "type", default="一道门")).strip()
        n_fl = float(pick(_door_cfg, "n_floors", default=1) or 1)
        f_d = float(pick(_door_cfg, "F", default=0) or 0)
        k_d = float(pick(_door_cfg, "K", default=pick(_door_cfg, "k", default=2.5)) or 2.5)
        a_d = float(pick(_door_cfg, "alpha", default=1.0))
        beta_door_cfg = pick(w, "beta_door", default=None)
        if beta_door_cfg is not None:
            rate = float(beta_door_cfg) / 100.0
            label = "外门开启（附加率 {:.0f}%）".format(float(beta_door_cfg))
        elif dtype in ("无外门", "none", ""):
            rate, label = 0.0, "外门开启（无外门）"
        elif "主要出入口" in dtype:
            rate, label = 5.0, "外门开启（公建主要出入口 500%）"
        elif "三道门" in dtype or "两门斗" in dtype:
            rate, label = 0.60 * n_fl, "外门开启（三道门 60%×n）"
        elif "两道门" in dtype or "门斗" in dtype:
            rate, label = 0.80 * n_fl, "外门开启（两道门 80%×n）"
        else:
            rate, label = 0.65 * n_fl, "外门开启（一道门 65%×n）"
        if rate > 0 and f_d > 0:
            _door_basic = a_d * k_d * f_d * (tn - twn)
            q3 = rate * _door_basic
            q3_total += q3
            # 外门开启属 5.2.6-3 的附加耗热量（计算书 C58），不能混进 C59 冷风渗透。
            adds.append({"item": label.split("（")[0], "rate": rate,
                         "base": _door_basic, "q": q3})
            add_total += q3
            print("  ! {} 冬季：外门开启 {}，附加率 {:.1f}% × K{:.2f}·F{:.2f} → {:.0f} W".format(
                room.get("code", ""), dtype, rate * 100, k_d, f_d, q3))
    for d in room.get("winter_door") or []:
        vd = float(pick(d, "L", default=0) or pick(d, "V", default=0))
        if vd <= 0:
            continue
        q3 = 0.278 * vd * rho * cp_air * (tn - twn)
        q3_total += q3
        leaks.append({"item": d.get("item", "外门开启"), "L": vd, "c": round(rho, 3), "q": q3})
    leak_total = sum(l["q"] for l in leaks)

    fixed = basic + beta_h_total
    total = fixed + add_total + leak_total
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
            "betas": {"βf": beta_f, "βlang": beta_lang, "βm": beta_m,
                       "βig": beta_ig, "βan": beta_an},
            "beta_an_reason": _an_reason, "daily_use_hours": daily_h,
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
    src_info = cfg["ht"]["src"]
    approx_tag = "" if not res["meta"].get("approx_twlq") else "（t_wlq/t_wlm 为 4.1.11 近似）"

    def blank_block(r0, n):
        for r in range(r0, r0 + n):
            for c in range(1, 26):
                ws.cell(row=r, column=c).value = None

    # ---- 2.1.1 外墙：每个朝向一组（东/南/西/北），同朝向多面墙已在计算时合并 ----
    wall_raw = (room.get("envelope") or {}).get("wall") or []
    n_wall_groups = len(rows.get("wall_items") or [])
    for o in CARDINALS:
        base = R["wall_groups"][o]
        blank_block(base, 5)
        item = next((w for w in (rows.get("wall_items") or []) if w["orient"] == o), None)
        if item is None:
            ws.cell(row=base, column=1).value = f"外墙-{o}（本房间无）"
            continue
        label = f"外墙-{o}{approx_tag}"
        if n_wall_groups <= 1:
            label = f"外墙（未分朝向，合计）{approx_tag}"
        ws.cell(row=base, column=1).value = label
        ws.cell(row=base + 1, column=2).value = round(item["K"], 4)
        ws.cell(row=base + 2, column=2).value = round(item["F"], 2)
        write_hourly(ws, base + 3, item["t"])
        ws.cell(row=base + 4, column=2).value = item["tn"]

    # ---- 2.1.2 屋面 ----
    base = R["roof"][0]
    blank_block(base, 5)
    rf = rows.get("roof")
    if rf is None:
        ws.cell(row=base, column=1).value = "屋面（本房间无）"
    else:
        ws.cell(row=base, column=1).value = f"屋面{approx_tag}"
        ws.cell(row=base + 1, column=2).value = round(rf["K"], 4)
        ws.cell(row=base + 2, column=2).value = round(rf["F"], 2)
        write_hourly(ws, base + 3, rf["t"])
        ws.cell(row=base + 4, column=2).value = rf["tn"]

    # ---- 2.1.3 幕墙 / 2.1.4 日射：同朝向配对 ----
    curt_first = None
    solar_first = None
    for o in CARDINALS:
        b1 = R["curtain_groups"][o]
        blank_block(b1, 5)
        ci = next((c for c in (rows.get("curtain_items") or []) if c["orient"] == o), None)
        if ci is None:
            ws.cell(row=b1, column=1).value = f"幕墙-{o}（本房间无）"
        else:
            ws.cell(row=b1, column=1).value = f"幕墙-{o}"
            ws.cell(row=b1 + 1, column=2).value = round(ci["K"], 4)
            ws.cell(row=b1 + 2, column=2).value = round(ci["F"], 2)
            write_hourly(ws, b1 + 3, ci["t"])
            ws.cell(row=b1 + 4, column=2).value = ci["tn"]
            curt_first = curt_first or ci

        b2 = R["solar_groups"][o]
        blank_block(b2, 5)
        si = next((s for s in (rows.get("solar_items") or []) if s["orient"] == o), None)
        if si is None:
            ws.cell(row=b2, column=1).value = f"日射-{o}（本房间无）"
            continue
        ws.cell(row=b2, column=1).value = f"日射-{o}"
        write_hourly(ws, b2 + 1, si["Cclc"])
        ws.cell(row=b2 + 2, column=2).value = round(si["Cz"], 4)
        ws.cell(row=b2 + 3, column=2).value = si["Djmax"]
        ws.cell(row=b2 + 4, column=2).value = round(si["F"], 2)
        solar_first = solar_first or si

    # 计算条件里的幕墙/日射参数：取第一扇有数据的
    if curt_first:
        ws[R["K_curtain"]].value = round(curt_first["K"], 4)
    if solar_first:
        # 模板 B13 标签是 SHGC（v7）；内部 Cz 仍按 GB50736 的 SC/0.99 算
        ws[R["SC"]].value = round(solar_first.get("SHGC", solar_first["SC"] * 0.87), 4)
        ws[R["Cz"]].value = round(solar_first["Cz"], 4)
    ws[R["src_twlc"]].value = src_info["twc"]
    ws[R["src_cclc"]].value = src_info["cclc"]
    ws[R["src_djmax"]].value = src_info["djmax"]
    if not (rows.get("curtain_items") or []):
        ws[R["src_twlc"]].value = f"{src_info['twc']}（本房间无外窗）"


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
    tn_s = float(room.get("summer", {}).get("tn", 26))
    g_row = rows.get("ground") or {}
    for row, key in ((R["slab_rows"], "slab"), (R["ground_rows"], "ground")):
        g_items = env.get(key) or []
        if key == "ground":
            g_items = g_items[:1]      # 模板地面两行（128/129），第一行写实际地面
        for rr, it in zip(row, g_items):
            ws.cell(row=rr, column=3).value = float(pick(it, "alpha", default=0.9))
            ws.cell(row=rr, column=4).value = float(pick(it, "K", default=0))
            if key == "ground" and g_row.get("process"):
                # 工艺性空调：按 7.2.6-1 距外墙 2 m 带，F 用带面积、t邻用室外地面温度，
                # 与侧车 compute_room 的 ground_total 同一口径（否则 Excel 合计对不上）。
                ws.cell(row=rr, column=5).value = round(float(g_row.get("F") or 0), 2)
                ws.cell(row=rr, column=6).value = float(g_row.get("t_nei", tn_s))
                ws.cell(row=rr, column=2).value = "距外墙 2 m 带（7.2.6-1）"
            else:
                ws.cell(row=rr, column=5).value = float(pick(it, "F", default=0))
                t_nei = float(pick(it, "t_neighbor", default=26))
                if key == "ground":
                    # 舒适性空调：7.2.6-1 不计地面传热，t邻取室内温度使 CL=0
                    t_nei = tn_s
                    ws.cell(row=rr, column=2).value = "不参与计算（7.2.6-1）"
                ws.cell(row=rr, column=6).value = t_nei
            ws.cell(row=rr, column=7).value = tn_s
    ws[R["K_inner"]].value = float(pick((env.get("inner_wall") or [{}])[0], "K", default=0))

    # 3.1 人员
    p = room.get("people") or {}
    rn, rphi, rqs, rclq, rqq = R["people"]
    write_hourly(ws, rn, [float(pick(p, "n", default=0))] * HOURS)
    write_hourly(ws, rphi, [float(pick(p, "phi", default=1.0))] * HOURS)
    write_hourly(ws, rqs, [float(pick(p, "qs", default=0))] * HOURS)
    _co = res.get("coeffs") or {}
    write_hourly(ws, rclq, _co["people_clq"])
    write_hourly(ws, rqq, [float(pick(p, "qq", default=0))] * HOURS)

    # 3.2 照明
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = _co["light_x"]
    light_N = resolve_light_n(lt, area)
    if scheme == 1:
        rn1, rN, rX = R["light"][1]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        # 模板 N 行（154）B..Y 是示例公式 =$M$247*6，必须 24 列都覆盖成实际 N，
        # 否则参数表显示「面积×6 W」、明细照明与计算书口径也不一致。
        write_hourly(ws, rN, [light_N] * HOURS)
        write_hourly(ws, rX, X)
    elif scheme == 2:
        rn1, rN, rX = R["light"][2]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        write_hourly(ws, rN, [light_N] * HOURS)
        write_hourly(ws, rX, X)
    else:
        rn1, rn0, rN, rX = R["light"][3]
        write_hourly(ws, rn1, [float(pick(lt, "n1", default=1.0))] * HOURS)
        write_hourly(ws, rn0, [float(pick(lt, "n0", default=0.35))] * HOURS)
        write_hourly(ws, rN, [light_N] * HOURS)
        write_hourly(ws, rX, X)

    # 3.3 设备：三种做法可以同时存在，三类行都要写；
    #     电热/电动按 N，办公及电器按 q_f·F，模板 195 行把 179+187+192 相加。
    eq = room.get("equip") or {}
    eX = _co["equip_x"]
    q_f = pick(eq, "q_f", "power_density", "density")
    q_f_val = float(q_f) if q_f not in (None, "") else 0.0
    kind = str(pick(eq, "kind") or "").lower()
    N_el = float(pick(eq, "N", default=0) or 0)

    # 3.3.1 电热（电机房 N 写 0，避免重复计）
    rn1, rn2, rn3, rn4, rN = R["equip_qs"][1]
    for r, key in ((rn1, "n1"), (rn2, "n2"), (rn3, "n3"), (rn4, "n4")):
        write_hourly(ws, r, [float(pick(eq, key, default=1.0))] * HOURS)
    write_hourly(ws, rN, [N_el if kind != "motor" else 0.0] * HOURS)

    # 3.3.2 电动工艺设备：q_s = n1·n2·n3·N/η
    rn1, rn2, rn3, rN, r_eta = R["equip_qs"][2]
    eta = max(float(pick(eq, "eta", default=0.9) or 0.9), 1e-6)
    for r, key in ((rn1, "n1"), (rn2, "n2"), (rn3, "n3")):
        write_hourly(ws, r, [float(pick(eq, key, default=1.0))] * HOURS)
    write_hourly(ws, rN, [N_el if kind == "motor" else 0.0] * HOURS)
    write_hourly(ws, r_eta, [eta] * HOURS)

    # 3.3.3 办公及电器：q_f·F（模板 190 行面积、191 行 q_f）
    r_af, r_qf = R["equip_area_qf"]
    ws.cell(row=r_af, column=2).value = area
    write_hourly(ws, r_qf, [q_f_val] * HOURS)
    write_hourly(ws, R["equip_X"], eX)
    if kind == "motor" and N_el:
        warn(f"{room.get('code', '')} 设备按电动工艺设备 20.9-2 计：N={N_el:g} W、η={eta:g}"
             f" → q_s≈{N_el / eta:.0f} W（另叠加单位面积设备 q_f={q_f_val:g} W/m²）")
    if N_el and q_f_val:
        warn(f"{room.get('code', '')} 设备同时有 N 与 q_f，按叠加算法写三类行")

    # 3.4 食物（v7：显热 q_s / 潜热 q_q 分开，冷负荷系数 X 默认 1）
    fd = room.get("food") or {}
    rf_n, rf_qs, rf_qq = R["food"]
    fn = float(pick(fd, "n", default=0))
    fpp = pick(fd, "per_person", default=17.4)
    fqq = pick(fd, "q_q", "latent", "qq_per_person")
    fqq = float(fqq) if fqq not in (None, "") else 8.4
    fqs = pick(fd, "q_s", "sensible", "qs_per_person")
    fqs = float(fqs) if fqs not in (None, "") else (
        max(float(fpp or 0) - fqq, 0.0) if fpp not in (None, "") else 9.0)
    write_hourly(ws, rf_n, [fn] * HOURS)
    write_hourly(ws, rf_qs, [round(fqs, 1)] * HOURS)
    write_hourly(ws, rf_qq, [round(fqq, 1)] * HOURS)
    write_hourly(ws, R["food_x"], shift_profile(flat(pick(fd, "X", default="24h"), default=1.0), res.get("offset") or 0))
    # 食物散湿 D = n·g/1000（kg/h），写在 3.5 湿负荷汇总，不进冷负荷合计
    rfm = R["food_m"]
    d_food = float((((res.get("detail") or {}).get("moisture") or {}).get("food_kg_h")) or 0.0)
    for i in range(HOURS):
        c = ws.cell(row=rfm, column=3 + i)
        c.value = round(d_food, 3)
        c.number_format = "0.00"

    # ---- 四、新风：L / h_w / h_n / t_w / t_n / d_w / d_n（其余单元格是模板公式）----
    det = res.get("detail") or {}
    fr_d = det.get("fresh") or {}
    ws.cell(row=R["fresh"]["L"], column=6).value = res["g_fresh"]
    ws.cell(row=R["fresh"]["hw"], column=6).value = round(res["h_w"], 4)
    ws.cell(row=R["fresh"]["hn"], column=6).value = round(res["h_n"], 4)
    if fr_d:
        ws.cell(row=R["fresh"]["tw"], column=6).value = round(fr_d["t_w"], 2)
        ws.cell(row=R["fresh"]["tn"], column=6).value = round(fr_d["t_n"], 2)
        if fr_d.get("d_w") is not None:
            ws.cell(row=R["fresh"]["dw"], column=6).value = round(fr_d["d_w"], 3)
        ws.cell(row=R["fresh"]["dn"], column=6).value = round(fr_d["d_n"], 3)

    # ---- 2.3 渗透（默认不计；有 summer_infil 才写）----
    inf = det.get("infil") or {}
    if inf.get("method") == "ach":
        ws.cell(row=R["infil"]["n2"], column=6).value = round(inf["n2"], 3)
        ws.cell(row=R["infil"]["V"], column=6).value = round(inf["V"], 1)
        ws.cell(row=R["infil"]["G1"], column=6).value = round(inf.get("g1") or 0.0, 2)

    # ---- 面积 / 内门面积（v6：内门在第 120 行）----
    ws[R["area"]].value = area
    ws.cell(row=R["inner_door_row"], column=5).value = float(room.get("in_door_area") or 0)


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

    # 附加表：行 30–33 的 A 列编号与 F 列依据保持模板不动，B 列写实际项名，
    # 只填 C 附加率 / D 基数 / E 附加量；超过 4 项只警告，C58 合计仍是全部项。
    adds = w["adds"]
    for row, a in zip(R["w_add_rows"], adds):
        ws.cell(row=row, column=2).value = a["item"]
        ws.cell(row=row, column=3).value = round(float(a.get("rate") or 0), 4)
        ws.cell(row=row, column=4).value = round(float(a.get("base") or 0), 1)
        ws.cell(row=row, column=5).value = round(float(a["q"]), 1)
    if len(adds) > len(R["w_add_rows"]):
        print(f"  ! {room.get('code')} 附加项 {len(adds)} 项超过模板 4 行，"
              f"未逐项列出：{'、'.join(a['item'] for a in adds[len(R['w_add_rows']):])}"
              f"（已全部计入 C58 附加耗热量）")

    # 37–52 行是冷风渗透参数表（l1/a1/b/ΔCf…），逐项渗透结果不能写 A 列，
    # 否则会把参数名覆盖掉；渗透结果统一走 C59 与 C56–C61 汇总。
    # 汇总 Q（第 52 行 C=Q / D=取值）可以填多窗合并后的合计，参数行留空并注明。
    if w.get("leaks"):
        total_leak = sum(float(l["q"]) for l in w["leaks"])
        if str(ws.cell(row=52, column=3).value or "").strip() == "Q":
            ws.cell(row=52, column=4).value = round(total_leak, 1)
        print(f"  ! {room.get('code')} 冷风渗透 {len(w['leaks'])} 项合计 {total_leak:.0f} W → 参数表 D52(Q) 与 C59；"
              f"l1/a1/b/ΔCf 等逐项参数留空（多窗合并时无法对应单组参数）")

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
        "新风": "fresh", "渗透": "infil", "total": "total",
    }
    series_en = {key_map.get(k, k): v for k, v in series.items()}
    payload = {
        "room": {"code": room.get("code"), "name": room.get("name"), "area": res["meta"]["area"],
                 "in_door": float(room.get("in_door_area") or 0)},
        "results": {
            "series": series_en,
            "interior_coefficients": res["coeffs"],
            "peak": res["peak"], "index_w_m2": res["index_w_m2"],
            "g_fresh": res["g_fresh"], "h_w": res["h_w"], "h_n": res["h_n"],
            "inner_const": res["inner_const"],
            "detail": res.get("detail"),
            "moisture": (res.get("detail") or {}).get("moisture"),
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
    ap = argparse.ArgumentParser(description="按 v7 模板填《房间负荷计算明细》")
    ap.add_argument("--room", help="单个房间 JSON")
    ap.add_argument("--rooms", help="多个房间 JSON（数组）")
    ap.add_argument("--out", required=True, help="输出目录")
    ap.add_argument("--template", help="v7 模板路径（默认用技能自带 assets/房间负荷计算明细_模板v7.xlsx）")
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
    tpl = Path(args.template) if args.template else skills / "assets" / "房间负荷计算明细_模板v7.xlsx"
    if not tpl.exists():
        print(f"[错误] 找不到 v7 模板：{tpl}")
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
        _cname = str(cp.get("name") or room.get("city") or "")
        room["city"] = _cname          # 表里/缓存键统一用气象库规范名（拉萨市→拉萨）
        _miss = [str(x) for x in (cp.get("missing") or []) if str(x).strip()]
        if _miss:
            warn(f"{_cname} 城市库缺测：{'、'.join(_miss)}（缺的格使用前必须补，或在计算书里标红）")
        if str(cp.get("province") or "") == "台湾省" or _cname in ("香港", "澳门"):
            warn(f"{_cname} 不在 GB50736 附录A 台站表里（港澳台未收录），参数取自鸿业气象库；"
                 f"依据栏不能写「附录A 表A.0.1-1」")
        if deep(cp, "summer.daily_range_C") is None:
            warn(f"{_cname} 夏季计算日较差 Δtr 缺测：外墙/屋面 t_wlq 近似按 8 K 算（C 级），须查气象资料补")
        cp.setdefault("_prov_names", prov_idx)
        # 用库里规范名查附录H：否则「拉萨市」查不到「拉萨」行，H.0.2 会误借别城
        ht = hourly_tables(param_db, _cname or "长沙", cp,
                           room.get("mass") or args.mass)
        for m in ht["warn"]:
            warn(m)
        uh = room.get("use_hours") or room.get("hours") or args.use_hours
        flat_cp = {
            "summer_dry_bulb": deep(cp, "summer.dry_bulb_C"),
            "summer_wet_bulb": deep(cp, "summer.wet_bulb_C"),
            "summer_daily_mean": deep(cp, "summer.daily_mean_C"),
            "summer_daily_range": deep(cp, "summer.daily_range_C"),
            # 湿负荷/潜热要用大气压力算含湿量；之前 flat 里没带，一直回落 1004 hPa。
            "summer_pressure": deep(cp, "summer.pressure_hPa"),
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
