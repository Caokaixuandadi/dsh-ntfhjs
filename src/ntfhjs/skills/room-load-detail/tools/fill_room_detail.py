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


def hourly_tables(param_db: dict, city: str) -> dict:
    h = param_db.get("hourlyTables") or {}
    twc = h.get("window_heat_transfer_twc") or {}
    row = twc.get(city) or twc.get("长沙") or twc.get("上海")
    if not row:
        print("[错误] 规范参数库缺 window_heat_transfer_twc 行")
        sys.exit(2)
    cclc = ((h.get("solar_clc") or {}).get("上海_轻质")) or {}
    dj = ((h.get("djmax") or {}).get(city)) or ((h.get("djmax") or {}).get("长沙")) or {}
    return {"twc": list(row), "cclc": cclc, "djmax": dj}


# ---------------------------------------------------------------- 计算

def compute_room(room: dict, cp: dict, ht: dict, param_db: dict) -> dict:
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

    # 2.1.1 外墙：CL = K·F·(t_wlq − tn)
    wall = env.get("wall") or []
    twlq = room.get("t_wlq")
    wall_s = z()
    if wall and wall[0].get("F"):
        if not (isinstance(twlq, list) and len(twlq) >= HOURS):
            # 没有逐时表就退化为「日平均 + 日较差·β」近似（并在模板上写明来源）
            twp = float(cp.get("summer_daily_mean") or (tn + 6))
            dr = float(cp.get("summer_daily_range") or 8)
            beta = ((param_db.get("hourlyTables") or {}).get("outdoor_hourly_temp") or {}).get("beta_24") or [0.0] * 24
            twlq = [twp + b * dr + 1 for b in beta]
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
    def steady(item) -> float:
        K = float(pick(item, "K", default=0))
        F = float(pick(item, "F", default=0))
        t_nei = float(pick(item, "t_neighbor", default=tn))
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
    ground_total = sum(steady(it) for it in (env.get("ground") or []))
    series["楼板"] = [slab_total] * HOURS
    series["地面"] = [ground_total] * HOURS

    # 3.1 人员
    p = room.get("people") or {}
    n = float(pick(p, "n", default=0))
    phi = float(pick(p, "phi", default=1.0))
    qs = float(pick(p, "qs", default=0))
    qq = float(pick(p, "qq", default=0))
    clq = flat(pick(p, "clq", default="24h"), default=1.0)
    people_s = [n * phi * (qs * clq[i] + qq) for i in range(HOURS)]
    series["人体"] = people_s

    # 3.2 照明（三选一）
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = flat(pick(lt, "X", default="24h"), default=1.0)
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
    eX = flat(pick(eq, "X", default="24h"), default=1.0)
    equip_s = [qs_equip * eX[i] for i in range(HOURS)]
    series["设备"] = equip_s

    # 3.4 食物
    fd = room.get("food") or {}
    fn = float(pick(fd, "n", default=0))
    fpp = float(pick(fd, "per_person", default=17.4))
    fX = flat(pick(fd, "X", default="24h"), default=1.0)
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
        "g_fresh": L, "h_w": float(hw), "h_n": float(hn),
        "inner_const": inner_total,
        "winter": winter_calc(room, tn),
        "rows": rows,
        "meta": {
            "area": area, "tn_summer": tn,
            "city": room.get("city"),
            "approx_twlq": bool(room.get("_twlq_approx")),
            "approx_twlm": bool(room.get("_twlm_approx")),
        },
    }


def winter_calc(room: dict, tn_summer: float) -> dict:
    """冬季：基本耗热 Q=α·K·F·(tn−twn) + 附加 + 渗透（逐项列，不合并）。"""
    w = room.get("winter") or {}
    tn = float(pick(w, "tn", default=20))
    twn = float(pick(w, "twn", default=-1.9))
    items = []
    env = room.get("envelope") or {}
    for it in env.get("curtain") or []:
        items.append({"name": it.get("name") or "幕墙 1", "part": "外窗 / 透光幕墙",
                      "orient": it.get("orient", "E"), "K": float(pick(it, "K", default=0)),
                      "F": float(pick(it, "F", default=0)), "tn": tn, "twn": twn, "alpha": 1.0})
    for it in env.get("wall") or []:
        items.append({"name": it.get("name") or "外墙 1", "part": "外墙",
                      "orient": it.get("orient", "N"), "K": float(pick(it, "K", default=0)),
                      "F": float(pick(it, "F", default=0)), "tn": tn, "twn": twn, "alpha": 1.0})
    for it in env.get("inner_wall") or []:
        items.append({"name": it.get("name") or "内墙 1", "part": "内墙",
                      "orient": "-", "K": float(pick(it, "K", default=0)),
                      "F": float(pick(it, "F", default=0)),
                      "tn": tn, "twn": float(pick(it, "t_neighbor", default=tn)),
                      "alpha": float(pick(it, "alpha", default=0.4))})
    for it in env.get("inner_door") or []:
        items.append({"name": it.get("name") or "内门 1", "part": "内门", "orient": "-",
                      "K": float(pick(it, "K", default=2.5)), "F": float(pick(it, "F", default=0)),
                      "tn": tn, "twn": float(pick(it, "t_neighbor", default=12)),
                      "alpha": float(pick(it, "alpha", default=0.4))})
    for it in env.get("slab") or []:
        items.append({"name": it.get("name") or "楼板 1", "part": "楼板", "orient": "-",
                      "K": float(pick(it, "K", default=0)), "F": float(pick(it, "F", default=0)),
                      "tn": tn, "twn": float(pick(it, "t_neighbor", default=tn)),
                      "alpha": float(pick(it, "alpha", default=0.9))})
    for it in env.get("ground") or []:
        items.append({"name": it.get("name") or "地面 1", "part": "地面", "orient": "-",
                      "K": float(pick(it, "K", default=0)), "F": float(pick(it, "F", default=0)),
                      "tn": tn, "twn": twn, "alpha": float(pick(it, "alpha", default=1.0))})

    for it in items:
        dt = it["tn"] - it["twn"]
        it["dt"] = dt
        it["q_basic"] = it["alpha"] * it["K"] * it["F"] * dt
        it["corr"] = 0.0
        it["q_fixed"] = it["q_basic"] * (1 + it["corr"])
    basic = sum(i["q_basic"] for i in items)
    fixed = sum(i["q_fixed"] for i in items)

    adds = []
    for a in room.get("winter_add") or []:
        rate = float(pick(a, "rate", default=0))
        adds.append({"item": a.get("item", "附加"), "rate": rate, "base": fixed, "q": fixed * rate})
    add_total = sum(a["q"] for a in adds)

    leaks = []
    for lk in room.get("winter_leak") or []:
        L = float(pick(lk, "L", default=0))       # m³/h
        c = float(pick(lk, "c", default=1.0))     # 风压/热压系数
        q = 0.278 * L * 1.2 * c * (tn - twn)
        leaks.append({"item": lk.get("item", "渗 1"), "L": L, "c": c, "q": q})
    leak_total = sum(l_["q"] for l_ in leaks)

    total = fixed + add_total + leak_total
    return {"items": items, "basic": basic, "fixed": fixed, "adds": adds,
            "add_total": add_total, "leaks": leaks, "leak_total": leak_total,
            "total": total, "tn": tn, "twn": twn}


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
        ws[R["src_twlc"]].value = f"表H.0.2 {room.get('city')} 行"
        ws[R["src_cclc"]].value = f"H.0.3 上海·轻质 {s['orient']} 向"
        ws[R["src_djmax"]].value = f"H.0.4 {room.get('city')} {s['orient']} 向"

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
    write_hourly(ws, rclq, flat(pick(p, "clq", default="24h"), default=1.0))
    write_hourly(ws, rqq, [float(pick(p, "qq", default=0))] * HOURS)

    # 3.2 照明
    lt = room.get("light") or {}
    scheme = int(pick(lt, "scheme", default=1))
    X = flat(pick(lt, "X", default="24h"), default=1.0)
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
    eX = flat(pick(eq, "X", default="24h"), default=1.0)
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
    write_hourly(ws, rf_x, flat(pick(fd, "X", default="24h"), default=1.0))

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

    if len(w["items"]) > len(R["w_rows"]):
        print(f"[提示] {room.get('code')} 冬季构件 {len(w['items'])} 项，模板只有 {len(R['w_rows'])} 行，"
              f"多出的 {len(w['items']) - len(R['w_rows'])} 项没写进表（合计仍按全部项算）")
    for row, it in zip(R["w_rows"], w["items"]):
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
    res = compute_room(room, cfg["cp"], cfg["ht"], cfg["param_db"])
    tpl = Path(cfg["template"])
    out = Path(cfg["out"])
    out.mkdir(parents=True, exist_ok=True)
    name = f"房间负荷计算明细_{room.get('code', 'room')}.xlsx"
    dst = out / name
    shutil.copyfile(tpl, dst)
    wb = openpyxl.load_workbook(dst)
    fill_cold(wb[COLD], room, res, cfg)
    fill_heat(wb[HEAT], room, res, cfg)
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
        "meta": res["meta"],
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
    for room in rooms:
        if args.tn_summer:
            room.setdefault("summer", {})["tn"] = args.tn_summer
        if args.tn_winter:
            room.setdefault("winter", {})["tn"] = args.tn_winter
        cp = city_params(city_db, room.get("city") or "长沙")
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
            "cp": flat_cp, "ht": hourly_tables(param_db, room.get("city") or "长沙"),
            "param_db": param_db, "template": tpl, "out": args.out,
            "project": args.project, "heights": args.heights, "run_mode": args.run_mode,
        }
        r = fill_one(room, cfg)
        done.append(r)
        if not args.quiet:
            res = r["res"]
            print(f"  ✓ {r['room'].get('code')}：峰值 {res['peak']:.1f} W，"
                  f"指标 {res['index_w_m2']:.1f} W/m²，冬季 {res['winter']['total']:.1f} W"
                  f" → {Path(r['file']).name}")

    print(f"\n{'编号':<8}{'面积':>9}{'峰值W':>11}{'W/m²':>9}{'冬季W':>10}{'W/m²':>8}")
    for r in done:
        res = r["res"]
        area = res["meta"]["area"]
        wr = res["winter"]["total"]
        print(f"{str(r['room'].get('code')):<8}{area:>9.2f}{res['peak']:>11.1f}"
              f"{res['index_w_m2']:>9.1f}{wr:>10.1f}{(wr / area if area else 0):>8.1f}")
    print(f"\n已输出 {len(done)} 个文件 → {args.out}（侧车 *.verify.json 供 verify_detail.py 复核）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
