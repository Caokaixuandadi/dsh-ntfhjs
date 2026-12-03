#!/usr/bin/env python3
"""city_params.py — 按城市取 GB50736 室外计算参数与附录 H 逐时计算温度。

为什么要有这个脚本
------------------
本地 `_data/城市气象库.json` 已经内置 458 个城市的夏季/冬季设计参数（来源：鸿业
暖通空调负荷计算软件 10 自带气象库，锚 GB50736-2012 附录 A 表 A.0.1-1）；但附录 H
的**逐时**表只转录了少数行（表H.0.2 只有长沙、表H.0.3 只有上海·轻质、表H.0.4 只有
长沙）。于是经常出现两种浪费：要么大模型去翻 PDF 附录 A 逐页找城市（几十分钟），
要么干脆拿长沙的参数糊到一个武汉的工程上（错）。

本脚本把两件事接上：
  1. 设计参数 → 直接查本地城市库（458 城，A 级，含页码出处）；
  2. 逐时温度 → 按 4.1.11 公式 tsh = twp + β·Δtr 算；附录 H 有本城市行就用行，
     没有就标 B/C 级并写明「用了哪个代表城市、要不要再查 PDF」。

用法
----
    python city_params.py 北京
    python city_params.py "湖南省|长沙" --json
    python city_params.py 武汉 --data-dir "C:\\Users\\me\\.dsh\\ntfhjs\\_data"

注意时序：附录 H 的表头是「时刻 1…24」，本脚本默认输出「8:00 → 次日 7:00」的 24 行，
和《房间负荷计算明细》的 B…Y 列一一对应；需要原始 1…24 时序时加 --order 1-24。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

HOURS = 24

# 附录 H 的表头是「时刻 1…24」，而明细/计算书的逐时列是「8:00 → 次日 7:00」。
# 取行时必须右旋 7 位：明细第 i 列（0 基）对应表里的第 (i+7) 个值。
TABLE_ROTATE = 7

# 表H.0.3 注没列到的城市，按热工分区归到代表城市（C 级，必须写进报告）
ZONE_TO_GROUP = (
    ("严寒", "北京"),
    ("寒冷", "北京"),
    ("夏热冬暖", "广州"),
    ("夏热冬冷", "上海"),
    ("温和", "上海"),
)


# ------------------------------------------------------------------ 小工具

def to_day8(seq):
    """把「时刻 1…24」序列转成「8:00→次日7:00」序列。"""
    vals = [float(x) for x in seq]
    if len(vals) != HOURS:
        return vals
    return [vals[(i + TABLE_ROTATE) % HOURS] for i in range(HOURS)]


def hour_labels(start: int = 8):
    return [f"{(start + i) % 24:02d}:00" for i in range(HOURS)]


def load_json(p: Path, what: str) -> dict:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except FileNotFoundError:
        raise SystemExit(f"[错误] 找不到{what}：{p}")
    except json.JSONDecodeError as e:
        raise SystemExit(f"[错误] {what} 不是合法 JSON：{p}（{e}）")


def default_data_dir() -> Path:
    for env in ("NTFHJS_DATA", "NTFHJS_DATA_DIR"):
        v = os.environ.get(env)
        if v and Path(v).expanduser().is_dir():
            return Path(v).expanduser()
    home = os.environ.get("DSH_HOME") or os.environ.get("DEEPSEEK_HOME")
    base = Path(home).expanduser() if home else Path.home() / ".dsh"
    cand = [base / "ntfhjs" / "_data", base / "ntfhjs"]
    for c in cand:
        if (c / "城市气象库.json").exists():
            return c
    return cand[0]


def find_city(city_db: dict, query: str):
    """返回 (key, city_dict)；同名多省时报错并列候选，不许瞎猜。"""
    cities = city_db.get("cities") or {}
    q = (query or "").strip()
    if not q:
        raise SystemExit("[错误] 没给城市名")
    if q in cities:
        return q, cities[q]
    hits = [(k, v) for k, v in cities.items() if k.split("|")[-1] == q]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        lines = "\n".join(f"    {k}" for k, _ in hits)
        raise SystemExit(f"[错误] 「{q}」在库里有多座城市，请写成「省|市」：\n{lines}")
    hits = [(k, v) for k, v in cities.items() if q in k]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        lines = "\n".join(f"    {k}" for k, _ in hits[:12])
        raise SystemExit(f"[错误] 「{q}」匹配到多座城市，请写全：\n{lines}")
    by_name = city_db.get("by_name") or {}
    if q in by_name:
        return q, by_name[q]
    sample = "、".join(k.split("|")[-1] for k in list(cities)[:10])
    raise SystemExit(f"[错误] 城市气象库里没有「{q}」。可用的例如：{sample}…（共 {len(cities)} 座）")


def beta24(param_db: dict):
    ht = param_db.get("hourlyTables") or {}
    b = (ht.get("outdoor_hourly_temp") or {}).get("beta_24") or []
    if len(b) != HOURS:
        raise SystemExit("[错误] 规范参数库缺 hourlyTables.outdoor_hourly_temp.beta_24")
    return [float(x) for x in b]


def t_sh_series(twp: float, dtr: float, beta):
    """4.1.11：室外空气逐时计算温度 tsh = twp + β·Δtr（1:00…24:00）。"""
    return [twp + b * dtr for b in beta]


def fit_line(xs, ys):
    """最小二乘 y = a + b·x（纯标准库，24 个点用不着 numpy）。"""
    n = len(xs)
    sx = sum(xs)
    sy = sum(ys)
    sxx = sum(x * x for x in xs)
    sxy = sum(x * y for x, y in zip(xs, ys))
    den = n * sxx - sx * sx
    if abs(den) < 1e-9:
        return 0.0, 1.0
    b = (n * sxy - sx * sy) / den
    a = (sy - b * sx) / n
    return a, b


# ------------------------------------------------------------------ 查附录 H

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
            return group, f"表H.0.3 注未列本城市，按热工分区「{zone}」归到 {group}（请人工核对）", "C"
    return "上海", "表H.0.3 注未列本城市，默认归到上海（请人工核对）", "C"


def hourly_block(param_db: dict, key: str, city_row: dict, mass: str = "轻质"):
    """返回 (twc, cclc{orient:[24]}, djmax{E,S,W,N}, src{...}, warn[...])，**附录H 原时序 1…24**。

    想直接写进明细就先过 to_day8()；这里不旋转，免得调用方重复转（转过两次等于错 7 小时）。
    """
    ht = param_db.get("hourlyTables") or {}
    name = key.split("|")[-1]
    warn = []
    group, why, conf_cclc = cclc_group(param_db, city_row, name)

    # 表H.0.2 t_wlc
    twc_rows = ht.get("window_heat_transfer_twc") or {}
    if isinstance(twc_rows.get(name), list):
        twc, src_twc, conf_twc = [float(x) for x in twc_rows[name]], f"表H.0.2 {name} 行", "A"
    elif isinstance(twc_rows.get(group), list):
        twc, src_twc, conf_twc = [float(x) for x in twc_rows[group]], f"表H.0.2 {group} 行（同组代表城市）", "B"
        warn.append(f"表H.0.2 没有「{name}」行，t_wlc 借同组代表城市「{group}」行")
    elif isinstance(twc_rows.get("长沙"), list):
        twc = [float(x) for x in twc_rows["长沙"]]
        src_twc, conf_twc = "表H.0.2 长沙 行（本城市未转录，借用邻近代表）", "B"
        warn.append(f"表H.0.2 没有「{name}」行，t_wlc 先借长沙行，随后按 t_sh 重新标定；"
                    f"要拿到本城市行请查 PDF p259–260")
    else:
        raise SystemExit("[错误] 规范参数库缺 window_heat_transfer_twc")

    # 表H.0.3 C_clc
    solar = ht.get("solar_clc") or {}
    tables = solar.get("tables") if isinstance(solar.get("tables"), dict) else solar
    used_key = f"{group}_{mass}"
    row = tables.get(used_key)
    if not isinstance(row, dict):
        row = tables.get("上海_轻质")
        used_key = "上海_轻质"
        if isinstance(row, dict):
            warn.append(f"表H.0.3 缺「{group}·{mass}」，退回 上海·轻质（请人工核对）")
            conf_cclc = "C"
    if not isinstance(row, dict):
        raise SystemExit("[错误] 规范参数库缺 solar_clc.tables.上海_轻质")
    cclc = {o: [float(x) for x in row[o]] for o in ("E", "S", "W", "N") if isinstance(row.get(o), list)}

    # 表H.0.4 D_jmax
    dj_rows = ht.get("djmax") or {}
    if isinstance(dj_rows.get(name), dict):
        dj, src_dj, conf_dj = dj_rows[name], f"表H.0.4 {name} 列", "A"
    elif isinstance(dj_rows.get(group), dict):
        dj, src_dj, conf_dj = dj_rows[group], f"表H.0.4 {group} 列", "B"
    elif isinstance(dj_rows.get("长沙"), dict):
        dj, src_dj, conf_dj = dj_rows["长沙"], "表H.0.4 长沙 列（本城市未转录）", "B"
        warn.append(f"表H.0.4 没有「{name}」列，D_jmax 借的是长沙列（PDF p264）")
    else:
        raise SystemExit("[错误] 规范参数库缺 djmax")

    src = {"twc": src_twc, "cclc": f"{why}；取行 {used_key}", "djmax": src_dj,
           "conf": {"twc": conf_twc, "cclc": conf_cclc, "djmax": conf_dj}}
    return twc, cclc, dj, src, warn


def twc_from_tsh(param_db: dict, city_db: dict, ts):
    """本城市没有表H.0.2 行时：用长沙那行标定 t_wlc ≈ a + b·t_sh，再套到本城市的 t_sh。

    返回 (t_wlc 序列[1…24], 说明文字或 None)。
    """
    twc_rows = ((param_db.get("hourlyTables") or {}).get("window_heat_transfer_twc") or {})
    ref = twc_rows.get("长沙")
    if not isinstance(ref, list):
        return [t + 1.0 for t in ts], None
    try:
        _, crow = find_city(city_db, "长沙")
    except SystemExit:
        return [t + 1.0 for t in ts], None
    s = crow.get("summer") or {}
    ref_ts = t_sh_series(float(s.get("daily_mean_C")), float(s.get("daily_range_C") or 8.0),
                         beta24(param_db))
    a, b = fit_line(ref_ts, [float(x) for x in ref])
    return ([a + b * t for t in ts],
            f"t_wlc 由 4.1.11 的 t_sh 换算：t_wlc ≈ {a:.2f} + {b:.3f}·t_sh"
            f"（系数用长沙的 t_sh 与表H.0.2 长沙行最小二乘标定）；B 级近似，计算书须注明")


# ------------------------------------------------------------------ 主流程

def build(city_db: dict, param_db: dict, query: str, mass: str = "轻质", order: str = "8-7"):
    key, crow = find_city(city_db, query)
    name = key.split("|")[-1]
    summer = crow.get("summer") or {}
    winter = crow.get("winter") or {}
    ground = crow.get("ground") or {}

    twp = float(summer.get("daily_mean_C") if summer.get("daily_mean_C") is not None else -999)
    dtr = float(summer.get("daily_range_C") or 8.0)
    ts = t_sh_series(twp, dtr, beta24(param_db))          # 时刻 1…24

    warn = []
    crow = dict(crow or {})
    crow.setdefault("_prov_names", province_index(city_db))
    twc, cclc, dj, src, w2 = hourly_block(param_db, key, crow, mass)   # 也是时刻 1…24
    warn.extend(w2)
    if src["conf"]["twc"] != "A":
        twc, note = twc_from_tsh(param_db, city_db, ts)
        if note:
            warn.append(note)
        src["twc"] = "4.1.11 t_sh（按表H.0.2 长沙行标定换算成 t_wlc）"
        src["conf"]["twc"] = "B"

    if order == "1-24":
        labels = [f"{i + 1:02d}:00" for i in range(HOURS)]
        inv = lambda s: [float(x) for x in s]  # noqa: E731
    else:
        labels = hour_labels(8)
        inv = to_day8

    return {
        "city": name, "key": key,
        "province": crow.get("province"), "thermal_zone": crow.get("thermal_zone"),
        "elevation_m": crow.get("elevation_m"), "lat": crow.get("lat"), "lon": crow.get("lon"),
        "summer": {
            "dry_bulb_C": summer.get("dry_bulb_C"), "wet_bulb_C": summer.get("wet_bulb_C"),
            "daily_mean_C": summer.get("daily_mean_C"), "daily_range_C": summer.get("daily_range_C"),
            "vent_temp_C": summer.get("vent_temp_C"), "vent_rh_pct": summer.get("vent_rh_pct"),
            "pressure_hPa": summer.get("pressure_hPa"), "wind_mps": summer.get("wind_mps"),
            "transparency": summer.get("transparency"),
        },
        "winter": {
            "ac_temp_C": winter.get("ac_temp_C"), "heating_temp_C": winter.get("heating_temp_C"),
            "vent_temp_C": winter.get("vent_temp_C"), "ac_rh_pct": winter.get("ac_rh_pct"),
            "pressure_hPa": winter.get("pressure_hPa"), "wind_mps": winter.get("wind_mps"),
            "max_wind_mps": winter.get("max_wind_mps"),
        },
        "ground": ground, "infiltration_wind_dir_correction": crow.get("infiltration_wind_dir_correction"),
        "hourly": {
            "order": order,
            "labels": labels,
            "t_sh": inv(ts),
            "t_wlc": inv(twc),
            "c_clc": {o: inv(v) for o, v in cclc.items()},
            "d_jmax": dj,
        },
        "source": {
            "design": f"城市气象库.json（鸿业 10 气象库，锚 GB50736 附录A 表A.0.1-1）；source_table={crow.get('source_table')}",
            "hourly_temp": "GB50736 4.1.11 tsh = twp + β·Δtr（A 级公式）",
            **src,
        },
        "warnings": warn,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="查城市室外计算参数与附录 H 逐时温度")
    ap.add_argument("city", help="城市名；重名时写「省|市」")
    ap.add_argument("--data-dir", help="_data 目录（默认 $DSH_HOME/ntfhjs/_data）")
    ap.add_argument("--mass", default="轻质", choices=("轻质", "重质"), help="表H.0.3 房间类型，默认轻质")
    ap.add_argument("--order", default="8-7", choices=("8-7", "1-24"),
                    help="逐时输出时序：8-7=明细用（默认），1-24=附录H 原时序")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    args = ap.parse_args()

    d = Path(args.data_dir).expanduser() if args.data_dir else default_data_dir()
    city_db = load_json(d / "城市气象库.json", "城市气象库")
    param_db = load_json(d / "规范参数库.json", "规范参数库")
    info = build(city_db, param_db, args.city, args.mass, args.order)

    if args.json:
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0

    s, w = info["summer"], info["winter"]
    print(f"城市：{info['city']}（{info['key']}）　热工分区：{info['thermal_zone']}　"
          f"海拔 {info['elevation_m']} m　纬度 {info['lat']}")
    print(f"夏季：干球 {s['dry_bulb_C']} ℃ / 湿球 {s['wet_bulb_C']} ℃ / 日平均 {s['daily_mean_C']} ℃ / "
          f"日较差 {s['daily_range_C']} K / 通风 {s['vent_temp_C']} ℃ / 大气压 {s['pressure_hPa']} hPa")
    print(f"冬季：空调 {w['ac_temp_C']} ℃ / 供暖 {w['heating_temp_C']} ℃ / 通风 {w['vent_temp_C']} ℃ / "
          f"相对湿度 {w['ac_rh_pct']} % / 最大风速 {w['max_wind_mps']} m/s")
    g = info["ground"]
    if g:
        print(f"地面：年平均 {g.get('year_avg_C')} ℃　热月 {g.get('hot_month_avg_C')} ℃　冷月 {g.get('cold_month_avg_C')} ℃")
    print("\n逐时（" + ("8:00→次日7:00，同明细 B…Y 列" if info["hourly"]["order"] == "8-7" else "时刻 1…24，附录H 原时序") + "）")
    h = info["hourly"]
    dj = h["d_jmax"]
    print("  " + "时刻".ljust(7) + "t_sh".rjust(8) + "t_wlc".rjust(9)
          + "".join(f"C_clc{o}".rjust(10) for o in ("E", "S", "W", "N")))
    for i, lab in enumerate(h["labels"]):
        cells = "".join(f"{h['c_clc'][o][i]:>10.2f}" for o in ("E", "S", "W", "N") if o in h["c_clc"])
        print(f"  {lab:<7}{h['t_sh'][i]:>8.2f}{h['t_wlc'][i]:>9.2f}{cells}")
    if dj:
        print("D_jmax（W/m²）：" + "，".join(f"{o} {dj[o]}" for o in ("E", "S", "W", "N") if o in dj))
    print("\n来源：")
    for k, v in info["source"].items():
        if k != "conf":
            print(f"  {k}: {v}")
    print("  置信度：" + "，".join(f"{k}={v}" for k, v in info["source"]["conf"].items()))
    for m in info["warnings"]:
        print(f"  ! {m}")
    print("\n提醒：逐时列写进《房间负荷计算明细》时不要整体平移；t_sh/t_wlc/C_clc 已按 8:00→7:00 排好。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
