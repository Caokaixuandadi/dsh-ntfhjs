#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fill_book.py —— 把《房间负荷计算明细》的侧车 JSON 灌进《工程计算书》模板 v3

用法：
    python fill_book.py --book 工程计算书_模板_v3.xlsx \
                        --rooms 03_负荷\\rooms.json \
                        --details 03_负荷\\明细 \\
                        --out 工程计算书_已填.xlsx

参数：
    --book      工程计算书模板（v3，含 5 个「X层负荷计算详尽表」+「负荷计算简略表」+「房间参数汇总表」）
    --rooms     房间配置 JSON（rooms.json，list 或 {"rooms": [...]}）
    --details   侧车 JSON 所在目录（*.verify.json），缺省时到 --rooms 同目录与 明细/ out/ 子目录找
    --out       输出文件（缺省：<book 名>_已填.xlsx；与 --book 相同则原地覆盖）
    --per-floor 每层房间块数（缺省 20，模板就是这个数）
    --dry-run   只报告将要写什么，不落盘

口径（与插件其余脚本一致）：
    围护结构 = wall + roof + curtain + solar + inner + slab + ground
    照明     = light
    人体     = 显热 + 潜热（两边都写，合计行 = 两者之和）
    食物     = 显热（n·q·X）+ 潜热（n·q_fl，q_fl = 散湿量g/h × 700 W/(kg/h) / 1000）
    设备     = 电热 / 电动 / 单位面积 三种做法可同时存在，三类逐时都写并相加
    新风     = fresh
    最大冷负荷 = max(围护+照明+人体+食物+设备)       ← 不含新风
    总冷负荷   = max(上述 + 新风 + 渗透)             ← 含新风
    总湿负荷   = 人体散湿 + 食物散湿 + 新风湿负荷   (kg/h)
    总热负荷   = winter.total          (W → kW)

模板约定（v3，2026-12 起）：
    每个房间块 20 行，body 第 5–14 行固定 10 个负荷源：围护结构 / 照明 /
    人体·显热 / 人体·潜热 / 设备·电热 / 设备·电动 / 设备·单位面积 /
    食物·显热 / 食物·潜热 / 新风；第 19 行「房间小计」标签、第 20 行写值。
    旧 v2 模板（B7:B9 合并「人体」、小计在 14/15 行）仍能识别并按旧版式写，
    但工程计算书请统一用 v3。

依赖：openpyxl
"""
from __future__ import annotations

import argparse
import copy
import glob
import json
import math
import os
import re
import sys
from copy import copy as _copy_style
from typing import Dict, List, Optional

try:
    import openpyxl
    from openpyxl.styles import Color, Font
    from openpyxl.utils import get_column_letter
except ImportError:  # pragma: no cover
    sys.exit("需要 openpyxl：pip install openpyxl")

# 交付件里不能再出现模板的「灰色示例字」：写值的同时把字体刷回黑体、取消斜体
INK = Color(rgb='FF000000')


def ink(cell):
    """把模板示例的灰/斜体刷成正常黑体（保留字号与加粗）。"""
    f = cell.font
    size = getattr(f, 'sz', None) or 9
    cell.font = Font(name=f.name, size=size, bold=f.bold, italic=False, color=INK)
    return cell


def _loose(text) -> str:
    """去掉空白、括号、下划线、斜杠等一切标点，只留中英文与数字。"""
    return re.sub(r'[^0-9A-Za-z\u4e00-\u9fff]', '', text or '')


_LOOSE_INDEX = None


def label_lookup(text):
    """
    按模板里的标签文字找值键。三级匹配：
      ① 原样（去空白）
      ② 宽松（忽略括号/下划线/斜杠）
      ③ 宽松后缀（模板写「外表面放热系数 α_w (W/m²·K)」，键只写「α_w」）
    """
    global _LOOSE_INDEX
    key = norm_label(text)
    if not key:
        return None
    if key in LABEL_KEYS:
        return LABEL_KEYS[key]
    if _LOOSE_INDEX is None:
        _LOOSE_INDEX = [(_loose(norm_label(k)), v) for k, v in LABEL_KEYS.items()]
    lk = _loose(key)
    for kk, val in _LOOSE_INDEX:
        if kk and (lk == kk or lk.endswith(kk)):
            return val
    for kk, val in _LOOSE_INDEX:
        if kk and lk and kk.endswith(lk):
            return val
    return None


def setv(cell, value):
    """写值 + 刷黑（合并单元格只读，跳过）。"""
    if isinstance(cell, openpyxl.cell.cell.MergedCell):
        return cell
    cell.value = value
    return ink(cell)

HOURS = 24
BLOCK_ROWS = 20           # 模板每个房间块占 20 行（1 标题 / 2 表头 / 3 空 / 4 时刻 / 5–14 十个负荷源 / 15–18 空 / 19 小计标签 / 20 小计值）
FLOOR_SHEETS = {
    1: '一层负荷计算详尽表', 2: '二层负荷计算详尽表', 3: '三层负荷计算详尽表',
    4: '四层负荷计算详尽表', 5: '五层负荷计算详尽表',
}
FLOOR_CN = {1: '一层', 2: '二层', 3: '三层', 4: '四层', 5: '五层'}
BRIEF_SHEET = '负荷计算简略表'
SUMMARY_SHEET = '房间参数汇总表'

# v3 逐时表：body 第 5–14 行（base+4 … base+13）固定 10 个负荷源，B 列标签就是键
V3_SOURCES = [
    '围护结构', '照明', '人体·显热', '人体·潜热', '设备·电热',
    '设备·电动', '设备·单位面积', '食物·显热', '食物·潜热', '新风',
]

# v2（旧模板）逐时表：B 列标签 → sidecar series 组合（保留兼容，工程计算书统一用 v3）
SOURCES = [
    ('围护结构', ['wall', 'roof', 'curtain', 'solar', 'inner', 'slab', 'ground']),
    ('照明', ['light']),
    ('人体', ['people']),
    ('食物', ['food']),
    ('设备', ['equip']),
    ('新风', ['fresh']),
]

# 参数表标签（去掉括号里的单位与空白后）→ 取值键
LABEL_KEYS = {
    '房间编号': 'code',
    '房间名称': 'name',
    '所在楼层': 'floor_cn',
    '房间面积': 'area',
    '房间净高': 'height',
    '房间体积': 'volume',
    '夏季室内温度': 'tn_summer',
    '冬季室内温度': 'tn_winter',
    '夏季相对湿度': 'rh_summer',
    '冬季相对湿度': 'rh_winter',
    '建筑类型': 'building_type',
    '房间功能': 'function',
    '房间使用时段': 'use_hours',
    '使用时段备注': 'use_note',
    '人员密度': 'people_density',
    '人数': 'people_n',
    '劳动强度': 'labor',
    '人体显热': 'qs',
    '人体潜热': 'qq',
    '人体散湿': 'w_per_person',
    '群集系数': 'phi',
    '最小新风量': 'fresh_per_person',
    '换气次数': 'ach',
    '照明型式': 'light_type',
    '灯具安装功率': 'light_N',
    '照明功率密度': 'lpd',
    '照明系数n1': 'light_n1',
    '照明系数n0': 'light_n0',
    '照明冷负荷系数X': 'light_X',
    '设备型式': 'equip_type',
    '设备安装功率': 'equip_N',
    'qf': 'q_f',
    'q_f': 'q_f',
    '外墙东': 'wall_E', '外墙南': 'wall_S', '外墙西': 'wall_W', '外墙北': 'wall_N',
    '外墙小计': 'wall_total',
    '外窗东': 'win_E', '外窗南': 'win_S', '外窗西': 'win_W', '外窗北': 'win_N',
    '外窗小计': 'win_total',
    '天窗': 'sky_area', '屋面': 'roof_area', '内墙邻空调': 'inner_wall_area',
    '楼板邻空调': 'slab_area', '地面': 'ground_area', '内窗内门': 'inner_open_area',
    '外墙K': 'K_wall', '外窗K': 'K_win', '屋面K': 'K_roof', '天窗K': 'K_sky',
    '内墙K': 'K_inner_wall', '楼板K': 'K_slab',
    '窗墙比东': 'wwr_E', '窗墙比南': 'wwr_S', '窗墙比西': 'wwr_W', '窗墙比北': 'wwr_N',
    '玻璃太阳得热系数SHGC': 'SHGC',
    '玻璃遮阳系数SC': 'SC', '玻璃修正系数Cs': 'C_s',
    '外遮阳修正Cw': 'C_w', '内遮阳修正Cn': 'C_n', '综合修正系数Cz': 'C_z',
    '外表面放热系数αw': 'alpha_w',
    '外表面放热系数α_w': 'alpha_w',
}

LIGHT_TYPES = {1: '白炽灯（镇流器室外）', 2: '明装荧光灯', 3: '暗装荧光灯'}
LABOR_TYPES = {1: '静坐', 2: '极轻', 3: '轻', 4: '中等', 5: '重'}


# ---------------------------------------------------------------- 工具
def norm_label(text) -> str:
    """把标签压成可比较的键：去换行、空格、括号与单位。"""
    if text is None:
        return ''
    s = str(text)
    s = re.sub(r'[\r\n\t ]+', '', s)
    s = re.split(r'[（(]', s)[0]          # 单位里常有嵌套括号，统一在第一个左括号处截断
    return s.strip()


# ---------------------------------------------------------------- 湿空气（新风湿负荷）
def p_ws_kpa(t_c: float) -> float:
    """饱和水蒸气分压（kPa），ASHRAE 式，t 为 ℃。"""
    t = t_c + 273.15
    return math.exp(-5.8002206e3 / t + 1.3914993 - 4.8640239e-2 * t
                    + 4.1764768e-5 * t ** 2 - 1.4452093e-8 * t ** 3
                    + 6.5459673 * math.log(t)) / 1000.0


def d_from_rh(t_c: float, rh_pct: float, p_kpa: float = 101.325) -> float:
    """由干球温度与相对湿度求含湿量 d（g/kg 干空气）。"""
    pv = max(rh_pct, 0.0) / 100.0 * p_ws_kpa(t_c)
    pv = min(pv, p_kpa - 0.1)
    return 0.622 * pv / (p_kpa - pv) * 1000.0


def d_from_wb(t_db: float, t_wb: float, p_kpa: float) -> float:
    """由干/湿球温度求含湿量 d（g/kg 干空气），P 为 kPa。"""
    pv = p_ws_kpa(t_wb) - 0.000662 * p_kpa * (t_db - t_wb)
    pv = max(min(pv, p_kpa - 0.1), 0.0)
    return 0.622 * pv / (p_kpa - pv) * 1000.0


CITY_DB: Optional[dict] = None      # 由 --data-dir 载入「城市气象库.json」，用于算新风湿负荷


def default_data_dir() -> Optional[str]:
    for env in ('NTFHJS_DATA', 'NTFHJS_DATA_DIR'):
        p = os.environ.get(env)
        if p and os.path.isdir(p):
            return p
    home = os.environ.get('DSH_HOME') or os.environ.get('DEEPSEEK_HOME') \
        or os.path.join(os.path.expanduser('~'), '.dsh')
    p = os.path.join(home, 'ntfhjs', '_data')
    return p if os.path.isdir(p) else None


def load_city_db(data_dir: Optional[str]) -> Optional[dict]:
    if not data_dir:
        return None
    p = os.path.join(data_dir, '城市气象库.json')
    if not os.path.isfile(p):
        return None
    with open(p, encoding='utf-8') as f:
        return json.load(f)


def city_summer(city: str) -> Optional[dict]:
    """按城市名取夏季室外参数（干球/湿球/大气压）。"""
    if not CITY_DB or not city:
        return None
    cities = CITY_DB.get('cities') or {}
    q = str(city).strip()
    row = cities.get(q)
    if row is None:
        by = CITY_DB.get('by_name') or {}
        hit = by.get(q)
        if isinstance(hit, list) and hit:
            row = cities.get(hit[0])          # by_name 是「城市名 → [省|市, …]」
        elif isinstance(hit, dict):
            row = hit
    if row is None:
        for k, v in cities.items():
            if str(k).split('|')[-1] == q:
                row = v
                break
    if not isinstance(row, dict):
        return None
    s = row.get('summer') or {}
    if s.get('dry_bulb_C') is None:
        return None
    p_kpa = (s.get('pressure_hPa') or 1013.25) / 10.0
    return {'t_db': float(s['dry_bulb_C']), 't_wb': float(s.get('wet_bulb_C') or s['dry_bulb_C']),
            'p_kpa': p_kpa, 'daily_mean': s.get('daily_mean_C')}


def as_list(v) -> list:
    if v is None:
        return []
    if isinstance(v, list):
        return v
    return [v]


def pick(d: Optional[dict], *keys, default=None):
    d = d or {}
    for k in keys:
        if k in d and d[k] is not None:
            return d[k]
    return default


def hourly_sum(series: Dict[str, list], names: List[str]) -> List[float]:
    out = [0.0] * HOURS
    for n in names:
        vals = series.get(n) or []
        for i in range(min(HOURS, len(vals))):
            out[i] += float(vals[i])
    return out


def _has24(series: Dict[str, list], name: str) -> bool:
    v = (series or {}).get(name)
    return isinstance(v, (list, tuple)) and len(v) >= HOURS


def parse_hours(text) -> Optional[List[int]]:
    """'8:00-18:00, 13:00-14:00' / '8-18' → 小时集合（末端不含）。"""
    if not text:
        return None
    if isinstance(text, list):
        try:
            return sorted({int(h) % 24 for h in text})
        except Exception:
            return None
    hours: List[int] = set()
    for part in re.split(r'[,，;；、]', str(text)):
        part = part.strip()
        m = re.match(r'^(\d{1,2})(?::\d{2})?\s*[-~—]\s*(\d{1,2})(?::\d{2})?$', part)
        if not m:
            continue
        a, b = int(m.group(1)), int(m.group(2))
        if a == b:
            continue
        span = (b - a) % 24 or 24
        for k in range(span):
            hours.add((a + k) % 24)
    return sorted(hours) if hours else None


def hours_text(hours: Optional[List[int]]) -> str:
    if not hours:
        return ''
    hs = sorted(set(hours))
    days = [(8 + i) % 24 for i in range(24)]
    ordered = [h for h in days if h in hs]
    if len(ordered) == 24:
        return '24 小时连续'
    # 连续段
    segs: List[List[int]] = []
    for h in ordered:
        if segs and (h - 1) % 24 == segs[-1][-1]:
            segs[-1].append(h)
        else:
            segs.append([h])
    if len(segs) > 1:
        first, last = segs[0][0], segs[-1][-1]
        if (first - 1) % 24 == last and len(segs) == 2:
            segs = [segs[-1] + segs[0]]
    parts = []
    for seg in segs:
        a, b = seg[0], seg[-1]
        parts.append('%02d:00—%02d:00' % (a, (b + 1) % 24))
    n = len(ordered)
    return '%d 小时（%s）' % (n, '、'.join(parts))


def find_sheet(wb, name: str):
    if name in wb.sheetnames:
        return wb[name]
    pat = re.compile('^' + re.escape(name.replace('详尽表', '')) + r'.*详尽表$')
    for n in wb.sheetnames:
        if pat.match(n):
            return wb[n]
    return None


# ---------------------------------------------------------------- 时刻/楼层/系数口径
_CN_NUM = {'一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8,
           '九': 9, '十': 10, '十一': 11, '十二': 12, '负一': -1, '地下一': -1,
           '地下二': -2, '地下三': -3}


def hour_of_cell(value):
    """模板「时刻」单元格 → 0–23；解析不出返回 None。"""
    if value is None:
        return None
    if hasattr(value, 'hour'):          # datetime.time / datetime.datetime
        return int(value.hour)
    if isinstance(value, (int, float)):
        v = int(value)
        return v % 24 if 0 <= v <= 47 else None
    s = str(value).strip()
    m = re.match(r'^(\d{1,2})\s*[:：]', s)
    if m:
        return int(m.group(1)) % 24
    m = re.match(r'^(\d{1,2})\s*(?:时|点)', s)
    if m:
        return int(m.group(1)) % 24
    return None


def hour_columns(ws, header_row: int, first_col: int = 3, count: int = HOURS):
    """
    读模板第 header_row 行的时刻表头，返回 {小时: 列号}。
    模板是 0:00…23:00 从 C 列起排；明细数据是 8:00 起的序列，
    必须靠这张表把「第 i 个数」落到正确的小时列上，不能假设从 C 列开始。
    """
    mapping = {}
    for i in range(count):
        col = first_col + i
        h = hour_of_cell(ws.cell(row=header_row, column=col).value)
        if h is not None:
            mapping.setdefault(h, col)
    if len(mapping) < count:            # 表头读不全（合并/占位）时退回 0:00 起
        mapping = {h: first_col + h for h in range(count)}
    return mapping


def scalar24(value, idx: Optional[int] = None, default: float = 1.0) -> float:
    """把「24h」字符串 / 标量 / 24 元素数组统一成标量；数组按 idx 取值。"""
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        s = value.strip()
        if s.endswith('h') or s.endswith('H'):
            return default            # 「24h」= 全天恒定，系数取 1
        try:
            return float(s)
        except ValueError:
            return default
    if isinstance(value, (list, tuple)) and value:
        i = 0 if idx is None else int(idx) % len(value)
        try:
            return float(value[i])
        except (TypeError, ValueError):
            return default
    return default


def floor_of(room: dict) -> int:
    """
    房间楼层：① 显式字段 floor/floor_no/storey/level/楼层
              ② 编号前缀 3F-01 / 3层-01 / 三层-01 / F3-01
              ③ 识别不出返回 0（由调用方提示，不再默默塞进一层）
    """
    for key in ('floor', 'floor_no', 'floorNo', 'storey', 'story', 'level', '楼层'):
        v = room.get(key)
        if v is None or v == '':
            continue
        if isinstance(v, (int, float)):
            return int(v)
        s = str(v).strip()
        m = re.match(r'^(-?\d+)', s)
        if m:
            return int(m.group(1))
        if s in _CN_NUM:
            return _CN_NUM[s]
        m = re.match(r'^([一二三四五六七八九十]+)\s*[层楼Ff]', s)
        if m and m.group(1) in _CN_NUM:
            return _CN_NUM[m.group(1)]
    code = str(room.get('code') or '')
    m = re.match(r'^\s*(\d+)\s*[Ff层楼]', code) or re.match(r'^\s*[Ff](\d+)\b', code)
    if m:
        return int(m.group(1))
    m = re.match(r'^\s*([一二三四五六七八九十]+)\s*[层楼]', code)
    if m and m.group(1) in _CN_NUM:
        return _CN_NUM[m.group(1)]
    m = re.match(r'^\s*[Bb](\d+)\s*[-_]?', code)
    if m:                                  # 地下层不在这本计算书里
        return -int(m.group(1))
    return 0


# ---------------------------------------------------------------- 读数
def load_rooms(path: str) -> List[dict]:
    data = json.load(open(path, encoding='utf-8'))
    if isinstance(data, dict):
        for k in ('rooms', 'items', 'data'):
            if isinstance(data.get(k), list):
                return data[k]
        return list(data.values())
    return list(data)


def load_details(rooms_path: str, details_dir: Optional[str]) -> Dict[str, dict]:
    cands: List[str] = []
    if details_dir:
        cands.append(os.path.join(details_dir, '*.json'))
        cands.append(os.path.join(details_dir, '*.verify.json'))
    base = os.path.dirname(os.path.abspath(rooms_path))
    for sub in ('明细', 'out', 'detail', 'details', ''):
        cands.append(os.path.join(base, sub, '*.verify.json'))
    files: List[str] = []
    for pat in cands:
        files.extend(glob.glob(pat))
    out: Dict[str, dict] = {}
    for f in files:
        try:
            d = json.load(open(f, encoding='utf-8'))
        except Exception:
            continue
        if not isinstance(d, dict):
            # 目录里混进 rooms.json（数组）等无关 JSON 时跳过，不要整本崩掉
            continue
        code = pick(d.get('room') or {}, 'code') or ''
        if not code:
            m = re.search(r'(?:明细_)?([A-Za-z0-9]+-\d+)', os.path.basename(f))
            code = m.group(1) if m else os.path.basename(f)
        out[str(code)] = d
    return out


# ---------------------------------------------------------------- 派生量
def build_values(room: dict, side: dict, floor_no: int) -> dict:
    """把房间配置 + 侧车算成一整套要写的值（键见 LABEL_KEYS）。"""
    meta = side.get('meta') or {}
    results = side.get('results') or {}
    series = results.get('series') or {}
    winter = side.get('winter') or {}

    env = room.get('envelope') or {}
    people = room.get('people') or {}
    light = room.get('light') or {}
    equip = room.get('equip') or {}
    fresh = room.get('fresh') or {}
    food = room.get('food') or {}

    area = float(pick(room, 'area', default=pick(meta, 'area', default=0.0)) or 0.0)
    try:
        h_val = float(pick(room, 'height', '净高', default=pick(room, 'h')))
    except (TypeError, ValueError):
        h_val = 0.0
    h_missing = h_val <= 0
    height = h_val if not h_missing else 3.3
    n = float(pick(people, 'n', default=0) or 0)
    phi = float(pick(people, 'phi', default=1.0) or 1.0)
    qs = float(pick(people, 'qs', default=0) or 0)
    qq = float(pick(people, 'qq', default=0) or 0)

    # 围护结构面积（按朝向拆，没写 orient 的只进小计）
    def split_areas(items) -> Dict[str, float]:
        res = {'E': 0.0, 'S': 0.0, 'W': 0.0, 'N': 0.0, 'total': 0.0}
        for it in as_list(items):
            if not isinstance(it, dict):
                continue
            f = float(pick(it, 'F', 'area', default=0) or 0)
            res['total'] += f
            o = str(pick(it, 'orient', 'orientation', default='') or '').upper()
            if o in ('E', 'S', 'W', 'N'):
                res[o] += f
        return res

    wall = split_areas(env.get('wall'))
    roof = split_areas(env.get('roof'))
    curtain = split_areas(env.get('curtain'))
    inner_wall = split_areas(env.get('inner_wall'))
    slab = split_areas(env.get('slab'))
    ground = split_areas(env.get('ground'))
    inner_open = split_areas(env.get('inner_window'))
    tmp = split_areas(env.get('inner_door'))
    inner_open['total'] += tmp['total']

    def first_k(items) -> float:
        for it in as_list(items):
            if isinstance(it, dict) and pick(it, 'K') is not None:
                return float(pick(it, 'K'))
        return 0.0

    sc = 0.0
    for it in as_list(env.get('curtain')):
        if not isinstance(it, dict):
            continue
        # 新模板（围护 v7）给 SHGC；GB50736 的 C_s 公式仍用 SC，
        # 按 GB55015 的约定换算 SC = SHGC / 0.87。
        shgc = pick(it, 'SHGC')
        if shgc is not None:
            sc = float(shgc) / 0.87
            break
        if pick(it, 'SC') is not None:
            sc = float(pick(it, 'SC'))
            break
    c_s = sc / 0.99 if sc else 0.0
    c_w = float(pick(room, 'C_w', default=1.0) or 1.0)
    c_n = float(pick(room, 'C_n', default=1.0) or 1.0)

    scheme = int(pick(light, 'scheme', default=1) or 1)
    light_n = float(pick(light, 'N', default=0) or 0)
    if not light_n:
        # v18 热源表按功率密度（W/m²）填：N(W) = 密度 × 面积
        dens = pick(light, 'power_density', 'density', 'LPD', 'lpd', 'q_f')
        if dens not in (None, '') and area:
            light_n = float(dens) * area
    lpd = light_n / area if area else 0.0

    use_hours = parse_hours(pick(room, 'use_hours', 'hours')) or parse_hours(meta.get('use_hours'))
    food_n = float(pick(food, 'n', default=0) or 0)

    # 湿负荷（kg/h）：人体散湿 w = qq·3600/2450 ≈ qq·1.469 g/(h·人)（Δh≈2450 kJ/kg），
    # 食物散湿 g/(h·人) 取 room.food.per_person_m（室内热源表「单位散湿量」列），
    # 缺省按手册 20.12.3 Dτ = 0.012·nτ → 12 g/(h·人)
    w_person = qq * 1.469
    m_people = n * phi * w_person / 1000.0
    food_g = pick(food, 'per_person_m', 'mq_per_person', 'g_per_person', 'moisture_per_person')
    if food_g in (None, '') and food_n > 0:
        # rooms.json 没写散湿量时，先看明细侧车有没有记（新版 fill_room_detail 会写）
        food_g = (results.get('moisture') or {}).get('food_per_person_m')
    if food_n > 0 and food_g in (None, ''):
        print(f"  ! {pick(room, 'code', default='')} 食物有散热量没有散湿量，"
              "按 12 g/(h·人) 计（室内热源表请填「单位散湿量」）")
    m_food = food_n * float(food_g if food_g not in (None, '') else 12.0) / 1000.0

    w_total = float(pick(winter, 'total', default=0) or 0)

    # 设备三种做法（《手册》20.9）可以同时存在：单位面积 q_f·F + 电动 N/η + 电热 N·n1·n2·n3·n4。
    # 计算书 body 里三行都保留，三类都算；模板合计行自动相加，不能只取一种。
    q_f_e = float(pick(equip, 'q_f', 'power_density', 'density', default=0) or 0)
    e_N = float(pick(equip, 'N', default=0) or 0)
    e_n1 = float(pick(equip, 'n1', default=1.0) or 1.0)
    e_n2 = float(pick(equip, 'n2', default=1.0) or 1.0)
    e_n3 = float(pick(equip, 'n3', default=1.0) or 1.0)
    e_n4 = float(pick(equip, 'n4', default=1.0) or 1.0)
    e_eta = max(float(pick(equip, 'eta', default=0.9) or 0.9), 1e-6)
    e_is_motor = str(pick(equip, 'kind', default='')) == 'motor'
    eq_electric_w = (e_n1 * e_n2 * e_n3 * e_n4 * e_N) if (e_N and not e_is_motor) else 0.0
    eq_motor_w = (e_n1 * e_n2 * e_n3 * e_N / e_eta) if (e_N and e_is_motor) else 0.0
    eq_area_w = q_f_e * area
    _eq_parts = []
    if eq_electric_w:
        _eq_parts.append('电热设备')
    if eq_motor_w:
        _eq_parts.append('电动设备')
    if q_f_e:
        _eq_parts.append('单位面积功率')
    equip_type_cn = '+'.join(_eq_parts) or '电热设备'

    # 没写使用时段时：若房间的冷负荷系数全是 24h（全天恒定），就注明「按 24 h 系数」
    _all24 = all(str(pick(d, k, default='24h')).strip() == '24h'
                 for d, k in ((people, 'clq'), (light, 'X'), (equip, 'X'), (food, 'X')))

    vals = {
        'code': str(pick(room, 'code', default='')),
        'name': str(pick(room, 'name', default='')),
        'floor_cn': FLOOR_CN.get(floor_no, ''),
        'area': round(area, 2),
        'height': round(height, 2),
        'volume': round(area * height, 1),
        'tn_summer': float(pick(room.get('summer') or {}, 'tn', default=26.0) or 26.0),
        'tn_winter': float(pick(room.get('winter') or {}, 'tn', default=20.0) or 20.0),
        'rh_summer': float(pick(room.get('summer') or {}, 'rh', default=50.0) or 50.0),
        'rh_winter': float(pick(room.get('winter') or {}, 'rh', default=40.0) or 40.0),
        'building_type': str(pick(room, 'building_type', default='公共建筑') or '公共建筑'),
        'function': str(pick(room, 'function', 'name', default='')),
        'use_hours': hours_text(use_hours) or ('未标注（按 24 h 系数）' if _all24 else ''),
        'use_note': str(pick(room, 'use_note', default='') or ''),
        'people_density': round(n / area, 3) if area else 0.0,
        'people_n': n,
        'labor': str(pick(room, 'labor', default=LABOR_TYPES.get(int(pick(people, 'labor', default=2) or 2), '极轻'))),
        'qs': qs,
        'qq': qq,
        'w_per_person': round(w_person, 1),
        'phi': phi,
        'fresh_per_person': round(float(pick(fresh, 'L', default=0) or 0) / n, 1) if n else 0.0,
        'ach': float(pick(fresh, 'ach', 'n_ach', default=0) or 0),
        'light_type': LIGHT_TYPES.get(scheme, ''),
        'light_N': light_n,
        'lpd': round(lpd, 2),
        'light_n1': float(pick(light, 'n1', default=1.0) or 1.0),
        'light_n0': float(pick(light, 'n0', default=0.35) or 0.35),
        'light_X': round(scalar24(pick(light, 'X', default=None), idx=0, default=1.0), 3),
        'equip_type': equip_type_cn,
        'equip_N': float(pick(equip, 'N', default=0) or 0),
        'q_f': float(pick(equip, 'q_f', default=0) or 0),
        'wall_E': round(wall['E'], 2), 'wall_S': round(wall['S'], 2),
        'wall_W': round(wall['W'], 2), 'wall_N': round(wall['N'], 2),
        'wall_total': round(wall['total'], 2),
        'win_E': round(curtain['E'], 2), 'win_S': round(curtain['S'], 2),
        'win_W': round(curtain['W'], 2), 'win_N': round(curtain['N'], 2),
        'win_total': round(curtain['total'], 2),
        'sky_area': 0.0,
        'roof_area': round(roof['total'], 2),
        'inner_wall_area': round(inner_wall['total'], 2),
        'slab_area': round(slab['total'], 2),
        'ground_area': round(ground['total'], 2),
        'inner_open_area': round(inner_open['total'], 2),
        'K_wall': first_k(env.get('wall')),
        'K_win': first_k(env.get('curtain')),
        'K_roof': first_k(env.get('roof')),
        'K_sky': 0.0,
        'K_inner_wall': first_k(env.get('inner_wall')),
        'K_slab': first_k(env.get('slab')),
        'wwr_E': round(curtain['E'] / wall['E'], 3) if wall['E'] else 0.0,
        'wwr_S': round(curtain['S'] / wall['S'], 3) if wall['S'] else 0.0,
        'wwr_W': round(curtain['W'] / wall['W'], 3) if wall['W'] else 0.0,
        'wwr_N': round(curtain['N'] / wall['N'], 3) if wall['N'] else 0.0,
        'SC': sc,
        'SHGC': round(sc * 0.87, 4),
        'C_s': round(c_s, 3),
        'C_w': c_w,
        'C_n': c_n,
        'C_z': round(c_w * c_n * c_s, 3),
        'alpha_w': 19.0,
    }

    # 逐时序列
    series_out = {
        '围护结构': hourly_sum(series, ['wall', 'roof', 'curtain', 'solar', 'inner', 'slab', 'ground']),
        '照明': hourly_sum(series, ['light']),
        '人体': hourly_sum(series, ['people']),
        '食物': hourly_sum(series, ['food']),
        '设备': hourly_sum(series, ['equip']),
        '新风': hourly_sum(series, ['fresh']),
    }
    # 人体显热/潜热：新侧车有 personS/personL 就直接用；旧侧车按「潜热=n·φ·qq 恒定」反推
    if _has24(series, 'personS') and _has24(series, 'personL'):
        series_out['人体显热'] = [float(x) for x in series['personS'][:HOURS]]
        series_out['人体潜热'] = [float(x) for x in series['personL'][:HOURS]]
        if not any(series_out['人体']):     # 侧车只有显/潜、没给总负荷
            series_out['人体'] = [series_out['人体显热'][i] + series_out['人体潜热'][i] for i in range(HOURS)]
    else:
        lat = n * phi * qq
        series_out['人体潜热'] = [lat] * HOURS
        series_out['人体显热'] = [max(series_out['人体'][i] - lat, 0.0) for i in range(HOURS)]
    # v3 模板 B 列标签带间隔号（人体·显热），同一组数据两个键都留着
    series_out['人体·显热'] = series_out['人体显热']
    series_out['人体·潜热'] = series_out['人体潜热']

    # 食物：显热 = n·q·X（q 缺省 17.4 W/人，手册 20.11），潜热 = n·q_fl（恒定），
    # 潜热 = 散湿量 × 700 W/(kg/h)（g 缺省 12 g/(h·人)，手册 20.12.3）
    fpp_ = float(pick(food, 'per_person', default=17.4) or 17.4)
    fpg_ = float(food_g if food_g not in (None, '') else 12.0)
    fqq_ = pick(food, 'q_q', 'latent', 'qq_per_person')
    fqq_ = float(fqq_) if fqq_ not in (None, '') else 8.4
    fqs_ = pick(food, 'q_s', 'sensible', 'qs_per_person')
    fqs_ = float(fqs_) if fqs_ not in (None, '') else max(fpp_ - fqq_, 0.0)
    # 散湿量 g/(h·人) → 潜热 W/人：1 kg/h 潜热≈700 W（Δh≈2450 kJ/kg）
    lat_food = food_n * (fpg_ * 700.0 / 1000.0)
    sh_food = max(food_n * (fpp_ - lat_food / max(food_n, 1e-9)), 0.0) if food_n else 0.0
    # 显热/潜热按配置比例拆侧车逐时值，保证两者之和与明细逐时一致
    food_share_lat = (fqq_ / (fqs_ + fqq_)) if (fqs_ + fqq_) > 0 else 0.0
    fx = [scalar24(pick(food, 'X', default=None), idx=i, default=1.0) for i in range(HOURS)]
    if any(series_out['食物']):
        series_out['食物·潜热'] = [max(series_out['食物'][i], 0.0) * food_share_lat for i in range(HOURS)]
        series_out['食物·显热'] = [max(series_out['食物'][i], 0.0) - series_out['食物·潜热'][i]
                                    for i in range(HOURS)]
    else:
        series_out['食物·潜热'] = [lat_food * fx[i] for i in range(HOURS)]
        series_out['食物·显热'] = [sh_food * fx[i] for i in range(HOURS)]
    series_out['食物显热'] = series_out['食物·显热']
    series_out['食物潜热'] = series_out['食物·潜热']
    if food_n and not any(series_out['食物']):
        series_out['食物'] = [series_out['食物显热'][i] + series_out['食物潜热'][i] for i in range(HOURS)]

    # 设备三种做法可同时存在：三类逐时都写，合计为三者之和
    ex = [scalar24(pick(equip, 'X', default=None), idx=i, default=1.0) for i in range(HOURS)]
    series_out['设备·电热'] = [eq_electric_w * ex[i] for i in range(HOURS)]
    series_out['设备·电动'] = [eq_motor_w * ex[i] for i in range(HOURS)]
    series_out['设备·单位面积'] = [eq_area_w * ex[i] for i in range(HOURS)]
    kind_eq_keys = ('设备·电热', '设备·电动', '设备·单位面积')
    series_out['设备'] = [sum(series_out[k][i] for k in kind_eq_keys) for i in range(HOURS)]
    if any(series_out['设备']) and any(series.get('equip') or []):
        side = [float(x) for x in series['equip'][:HOURS]]
        if any(abs(series_out['设备'][i] - side[i]) > 2.0 for i in range(HOURS)):
            print(f"  ! {pick(room, 'code', default='')} 计算书设备逐时与明细侧车不一致，"
                  "请用新版 fill_room_detail 重算明细（设备需按三类叠加）")

    infil = series.get('infil')
    infil_arr = [float(infil[i]) if i < len(infil) else 0.0 for i in range(HOURS)] if infil else [0.0] * HOURS
    # 用写入计算书的各分项重新合成，保证模板 10 行相加 = 总负荷（侧车只用于核对）
    total = [series_out['围护结构'][i] + series_out['照明'][i] + series_out['人体'][i]
             + series_out['食物'][i] + series_out['设备'][i] + series_out['新风'][i] + infil_arr[i]
             for i in range(HOURS)]
    indoor = [series_out['围护结构'][i] + series_out['照明'][i] + series_out['人体'][i]
              + series_out['食物'][i] + series_out['设备'][i] for i in range(HOURS)]

    warns = []
    if any(abs(v) > 0.5 for v in infil_arr):
        warns.append('明细含夏季渗透（模板无独立行），已计入总负荷与新风湿之外的总冷负荷')
    side_total = [float(x) for x in (results.get('series') or {}).get('total', [])[:HOURS]]
    if len(side_total) == HOURS and any(abs(side_total[i] - total[i]) > 2.0 for i in range(HOURS)):
        warns.append('按分项重算的总负荷与明细侧车 total 不一致，请用新版 fill_room_detail 重算明细')
    env_hourly = series_out['围护结构']
    if any(v < -1.0 for v in env_hourly):
        warns.append('围护结构逐时出现负值（地面/邻室温差口径），请用 v1.3 及以上 fill_room_detail 重算明细')
    if wall['E'] == 0 and wall['S'] == 0 and wall['W'] == 0 and wall['N'] == 0 and wall['total'] > 0:
        warns.append('外墙只给了总面积、没有按朝向拆，窗墙比按 0 写（要窗墙比就给 wall 加 orient）')
    if not any(series_out['照明']) and float(pick(light, 'N', default=0) or 0) > 0:
        warns.append('侧车照明系列全 0，但配置里灯具功率不为 0，请检查明细是否漏算照明')
    if not any(series_out['设备']) and (float(pick(equip, 'q_f', default=0) or 0) > 0 or float(pick(equip, 'N', default=0) or 0) > 0):
        warns.append('侧车设备系列全 0，但配置里有设备功率，请检查明细是否漏算设备')
    if h_missing:
        warns.append('房间没给净高 height（或给了 0），体积按 3.3 m 估算，C_volume 会偏小')
    if area <= 0:
        warns.append('房间面积是 0：冷指标、窗墙比、人员密度都会按 0 输出')

    peak_total = max(total)
    peak_indoor = max(indoor) if any(indoor) else 0.0
    peak_fresh = max(series_out['新风']) if any(series_out['新风']) else 0.0
    peak_idx = total.index(peak_total)
    peak_hour = '%02d:00' % ((8 + peak_idx) % 24)

    # 冷负荷系数口径：非使用时段照算（不置 0），但 X / C_LQ 必须按真实使用时段的
    # 起点与时长取行。这里把口径写进「使用时段备注」，并在与侧车不一致时告警。
    days_order = [(8 + i) % 24 for i in range(HOURS)]
    first_hour = next((h for h in days_order if h in use_hours), None) if use_hours else None
    offset = (first_hour - 8) % 24 if first_hour is not None else 0
    notes: List[str] = []
    if vals.get('use_note'):
        notes.append(str(vals['use_note']))
    if use_hours:
        notes.append('冷负荷系数按 %s 窗口取行' % hours_text(use_hours))
        if offset:
            notes.append('起点 %02d:00，逐时系数整体平移 %d h' % (first_hour, offset))
    x_peak = round(scalar24(pick(light, 'X', default=None), idx=peak_idx, default=1.0), 3)
    if isinstance(pick(light, 'X', default=None), (list, tuple)):
        notes.append('照明 X 按峰值 %s 取 %.2f' % (peak_hour, x_peak))
    if isinstance(pick(equip, 'X', default=None), (list, tuple)):
        notes.append('设备 X 按峰值 %s 取 %.2f'
                     % (peak_hour, round(scalar24(pick(equip, 'X', default=None), idx=peak_idx, default=1.0), 2)))
    vals['use_note'] = '；'.join([n for n in notes if n])
    vals['light_X'] = x_peak

    meta_offset = meta.get('offset_h')
    if use_hours and meta_offset is not None and int(meta_offset) != offset:
        warns.append('侧车的逐时系数按起点平移 %d h 算，与参数表使用时段（起点 %02d:00）不一致，'
                     '请用新版 fill_room_detail 重算明细' % (int(meta_offset), first_hour))
    side_use = parse_hours(meta.get('use_hours'))
    if side_use and use_hours and side_use != use_hours:
        warns.append('侧车使用时段（%s）与 rooms.json（%s）不一致，逐时值可能不是按该时段算的'
                     % (hours_text(side_use), hours_text(use_hours)))

    # 新风湿负荷 = 1.2·L·(d_w − d_n)/1000 (kg/h)
    #   d_w：城市气象库的夏季干/湿球 → 含湿量；d_n：室内设计温度/相对湿度的含湿量
    #   明细侧车里有 results.moisture（新版 fill_room_detail 才有），且新风量对得上时
    #   直接用侧车的值，保证「明细 F229」与「计算书新风湿负荷列」逐间一致
    fresh_L = float(pick(fresh, 'L', default=0) or 0)
    fresh_moist = 0.0
    moist_note = ''
    city = str(pick(room, 'city', default='') or meta.get('city') or '')
    cs = city_summer(city)
    side_m = results.get('moisture') or {}
    side_fresh = side_m.get('fresh_kg_h')
    side_L = results.get('g_fresh')
    if (fresh_L and side_fresh not in (None, '')
            and side_L not in (None, '') and abs(float(side_L) - fresh_L) <= 1e-6):
        fresh_moist = float(side_fresh)
        moist_note = '按明细侧车新风湿负荷 %.2f kg/h（d_w 口径与明细一致）' % fresh_moist
    elif cs and fresh_L:
        d_w = d_from_wb(cs['t_db'], cs['t_wb'], cs['p_kpa'])
        d_n = d_from_rh(float(pick(room.get('summer') or {}, 'tn', default=26.0) or 26.0),
                        float(pick(room.get('summer') or {}, 'rh', default=50.0) or 50.0),
                        cs['p_kpa'])
        fresh_moist = 1.2 * fresh_L * max(d_w - d_n, 0.0) / 1000.0
        moist_note = ('%s 室外 %.1f/%.1f ℃ → d_w=%.1f g/kg、d_n=%.1f g/kg'
                      % (city, cs['t_db'], cs['t_wb'], d_w, d_n))
    # 总湿负荷 = 人体 + 食物 + 新风（与冷负荷「含新风」口径一致；小计表里新风湿单独一列）
    moist_total = m_people + m_food + fresh_moist

    subtotal = {
        'peak_hour': peak_hour,
        'peak_kw': peak_indoor / 1000.0,
        'total_kw': peak_total / 1000.0,
        'total_index': peak_total / area if area else 0.0,
        'fresh_kw': peak_fresh / 1000.0,
        'fresh_index': peak_fresh / area if area else 0.0,
        'moist_kg_h': moist_total,
        'moist_index': moist_total * 1000.0 / area if area else 0.0,
        'fresh_moist_kg_h': fresh_moist,
        'fresh_moist_index': fresh_moist * 1000.0 / area if area else 0.0,
        'fresh_L': fresh_L,
        'moist_note': moist_note,
        'heat_kw': w_total / 1000.0,
        'heat_index': w_total / area if area else 0.0,
    }
    return {'vals': vals, 'series': series_out, 'subtotal': subtotal,
            'peak_total': peak_total, 'warnings': warns}


# ---------------------------------------------------------------- 写入
# 第 14 行「房间小计」的标签列（每项占 C..Y 的两列）：
# 模板把标签做成 2 行 × 2 列合并（C14:D15），值必须写在第 15 行。
SUBTOTAL_COLS = (3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25)
SUBTOTAL_FMT = {
    3: 'General', 5: '#,##0.0', 7: '#,##0.0', 9: '#,##0.0',
    11: '#,##0.0', 13: '#,##0.0', 15: '#,##0.0', 17: '#,##0.0',
    19: '#,##0.0', 21: '#,##0', 23: '#,##0.0', 25: '#,##0.0',
}


def _style_of(cell):
    """复制样式（openpyxl 的 _style 必须 copy 后再赋给别的格子）。"""
    return _copy_style(cell._style)


def split_subtotal_labels(ws, base: int) -> int:
    """把第 14 行 12 个「2 行 × 2 列」小计合并拆成「14 行标签 + 15 行值」。

    返回拆开的合并个数（v2 模板每块 12 个；已拆过的块返回 0，幂等）。
    """
    lab = base + 13
    done = 0
    for c0 in SUBTOTAL_COLS:
        hit = None
        for rng in list(ws.merged_cells.ranges):
            if (rng.min_row == lab and rng.max_row == lab + 1
                    and rng.min_col == c0 and rng.max_col == c0 + 1):
                hit = rng
                break
        if hit is None:
            continue
        style = _style_of(ws.cell(row=lab, column=c0))
        ws.unmerge_cells(str(hit))
        for r in (lab, lab + 1):
            for c in range(c0, c0 + 2):
                ws.cell(row=r, column=c)._style = _copy_style(style)
        ws.merge_cells(start_row=lab, start_column=c0, end_row=lab, end_column=c0 + 1)
        ws.merge_cells(start_row=lab + 1, start_column=c0, end_row=lab + 1, end_column=c0 + 1)
        done += 1
    return done


def split_human_rows(ws, base: int) -> bool:
    """模板 B7:B9 是合并的「人体」；拆成 人体 / 显热 / 潜热 三行。返回是否做过。"""
    r0 = base + 6
    for rng in list(ws.merged_cells.ranges):
        if rng.min_row == r0 and rng.max_row == r0 + 2 and rng.min_col == 2 and rng.max_col == 2:
            style = _style_of(ws.cell(row=r0, column=2))
            ws.unmerge_cells(str(rng))
            for r in range(r0, r0 + 3):
                ws.cell(row=r, column=2)._style = _copy_style(style)
            return True
    return False


def _write_hourly(ws, row: int, hcol: dict, arr) -> None:
    for i in range(HOURS):
        col = hcol.get((8 + i) % 24)
        if col is None:
            continue
        cell = setv(ws.cell(row=row, column=col), int(round(float(arr[i]))))
        cell.number_format = '#,##0'


def _first_blank_row(ws, first: int, last: int) -> Optional[int]:
    for r in range(first, last):
        if not ws.cell(row=r, column=2).value:
            return r
    return None


def _block_layout(ws, base: int) -> str:
    """识别块版式：v3 的 body 第 7 行（base+6）是「人体·显热」；v2 是合并的「人体」。"""
    lab = norm_label(ws.cell(row=base + 6, column=2).value)
    return 'v3' if lab == '人体·显热' else 'v2'


def write_block(ws, base: int, room_no: str, data: dict) -> List[str]:
    warns: List[str] = []
    vals, series, sub = data['vals'], data['series'], data['subtotal']
    # 块内第 4 行是时刻表头（0:00…23:00），series 是 8:00 起的 24 个值 →
    # 逐个按「小时」映射到列，不能写死从 C 列开始（否则整表错 8 小时）
    hcol = hour_columns(ws, base + 3)
    layout = _block_layout(ws, base)

    if layout == 'v3':
        # 房间号（A 列，块第 5 行 = base+4；A5:A14 纵向合并）
        setv(ws.cell(row=base + 4, column=1), room_no)
        # 10 个负荷源逐行写（模板 B 列标签已固定，不再拆合并/找空行）
        for i, name in enumerate(V3_SOURCES):
            arr = series.get(name) or [0.0] * HOURS
            _write_hourly(ws, base + 4 + i, hcol, arr)
        # 小计：第 19 行标签、第 20 行值
        rs = base + 19
    else:
        # ---- 旧 v2 模板：拆合并、写 14/15 行 ----
        human_split = split_human_rows(ws, base)
        split_subtotal_labels(ws, base)
        if human_split:
            setv(ws.cell(row=base + 6, column=2), '人体')
            setv(ws.cell(row=base + 7, column=2), '显热')
            setv(ws.cell(row=base + 8, column=2), '潜热')
        setv(ws.cell(row=base + 4, column=1), room_no)
        food_done = False
        for r in range(base + 4, base + 13):
            label = norm_label(ws.cell(row=r, column=2).value)
            for name, _names in SOURCES:
                if label != name:
                    continue
                arr = series.get(name) or [0.0] * HOURS
                if name == '食物':
                    if not any(arr):
                        break
                    food_done = True
                _write_hourly(ws, r, hcol, arr)
                break
        if human_split:
            _write_hourly(ws, base + 7, hcol, series.get('人体显热') or [0.0] * HOURS)
            _write_hourly(ws, base + 8, hcol, series.get('人体潜热') or [0.0] * HOURS)
        if not food_done and any(series.get('食物') or []):
            fr = _first_blank_row(ws, base + 9, base + 13)
            if fr is not None:
                setv(ws.cell(row=fr, column=2), '食物')
                _write_hourly(ws, fr, hcol, series['食物'])
        rs = base + 14

    # 房间小计（v3 写第 20 行；v2 写第 15 行）
    cells = {
        3: sub['peak_hour'], 5: round(sub['peak_kw'], 1), 7: round(sub['total_kw'], 1),
        9: round(sub['total_index'], 1), 11: round(sub['fresh_kw'], 1), 13: round(sub['fresh_index'], 1),
        15: round(sub['moist_kg_h'], 1), 17: round(sub['moist_index'], 1),
        19: round(sub['fresh_moist_kg_h'], 1), 21: sub['fresh_L'],
        23: round(sub['heat_kw'], 1), 25: round(sub['heat_index'], 1),
    }
    lost: List[str] = []
    for col, v in cells.items():
        cell = setv(ws.cell(row=rs, column=col), v)
        if isinstance(cell, openpyxl.cell.cell.MergedCell):
            lost.append(get_column_letter(col))
            continue
        cell.number_format = SUBTOTAL_FMT[col]
    if lost:
        warns.append('小计区合并没拆开（模板版式不对？），%s 列的值没写进去' % '、'.join(lost))

    # 参数表：先把模板示例值整片清掉并刷黑（交付件不许留灰色示例数字），再写真有数据的格子
    for r in range(base + 4, base + 20):
        for lc in (27, 31, 35, 39):
            setv(ws.cell(row=r, column=lc + 2), None)

    for r in range(base + 4, base + 20):
        for lc in (27, 31, 35, 39):
            key = label_lookup(ws.cell(row=r, column=lc).value)
            if not key or key not in vals:
                continue
            v = vals[key]
            if isinstance(v, float):
                v = round(v, 3)
            setv(ws.cell(row=r, column=lc + 2), v)
        # 体积/面积这类需要联动的：已在上面的 vals 里
    return warns


def write_brief(ws, row: int, floor_no: int, data: dict):
    v, sub = data['vals'], data['subtotal']
    rowv = [
        FLOOR_CN.get(floor_no, ''), v['code'], v['name'], v['area'],
        sub['peak_hour'], round(sub['peak_kw'], 1), round(sub['total_kw'], 1), round(sub['total_index'], 1),
        round(sub['fresh_kw'], 1), round(sub['fresh_index'], 1),
        round(sub['moist_kg_h'], 1), round(sub['moist_index'], 1),
        round(sub['fresh_moist_kg_h'], 1), sub['fresh_L'],
        round(sub['heat_kw'], 1), round(sub['heat_index'], 1),
    ]
    FMTS = {4: '#,##0.00', 5: 'General', 14: '#,##0'}
    for i, val in enumerate(rowv, start=1):
        cell = ws.cell(row=row, column=i)
        if isinstance(cell, openpyxl.cell.cell.MergedCell):
            continue   # 楼层列整层合并，只有首行可写
        setv(cell, val)
        if i in FMTS:
            cell.number_format = FMTS[i]
        elif isinstance(val, (int, float)) and i >= 6:
            cell.number_format = '#,##0.0'


SUMMARY_COLS = [
    '序号', '楼层', '房间编号', '房间名称', '房间面积', '外墙东', '外墙南', '外墙西', '外墙北', '外墙小计',
    '外窗东', '外窗南', '外窗西', '外窗北', '外窗小计', '屋面', '天窗', '内墙', '楼板', '地面', '内窗内门',
    '建筑类型', '房间功能', '使用时段', '人员密度', '人数', '劳动强度',
    '显热', '潜热', '散湿', '群集系数', '最小新风量', '照明型式', '灯具功率', '照明功率密度',
    '设备型式', '设备功率', '设备单位面积功率',
]
# 与 LABEL_KEYS 的键一一对应
SUMMARY_KEYS = [
    'idx', 'floor_cn', 'code', 'name', 'area', 'wall_E', 'wall_S', 'wall_W', 'wall_N', 'wall_total',
    'win_E', 'win_S', 'win_W', 'win_N', 'win_total', 'roof_area', 'sky_area', 'inner_wall_area',
    'slab_area', 'ground_area', 'inner_open_area', 'building_type', 'function',
    'use_hours', 'people_density', 'people_n', 'labor', 'qs', 'qq', 'w_per_person', 'phi',
    'fresh_per_person', 'light_type', 'light_N', 'lpd', 'equip_type', 'equip_N', 'q_f',
]


def write_summary(ws, row: int, idx: int, data: dict):
    v = dict(data['vals'])
    v['idx'] = idx
    for i, key in enumerate(SUMMARY_KEYS, start=1):
        setv(ws.cell(row=row, column=i), v.get(key))


# ---------------------------------------------------------------- 主流程
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='把房间明细侧车数据灌进工程计算书模板 v3')
    ap.add_argument('--book', required=True)
    ap.add_argument('--rooms', required=True)
    ap.add_argument('--details', default=None)
    ap.add_argument('--out', default=None)
    ap.add_argument('--per-floor', type=int, default=20)
    ap.add_argument('--data-dir', default=None,
                    help='插件 _data 目录（内有「城市气象库.json」，用于算新风湿负荷）；缺省自动找 %%USERPROFILE%%\\.dsh\\ntfhjs\\_data')
    ap.add_argument('--dry-run', action='store_true')
    a = ap.parse_args(argv)

    global CITY_DB
    data_dir = a.data_dir or default_data_dir()
    CITY_DB = load_city_db(data_dir)
    if CITY_DB:
        print('城市气象库：%s（%d 城）' % (os.path.join(data_dir, '城市气象库.json'),
                                          len((CITY_DB.get('cities') or {}))))
    else:
        print('  ! 没找到城市气象库（--data-dir），新风湿负荷会留 0')

    rooms = load_rooms(a.rooms)
    details = load_details(a.rooms, a.details)
    print('房间 %d 个，找到侧车 %d 个' % (len(rooms), len(details)))

    wb = openpyxl.load_workbook(a.book)
    brief = wb[BRIEF_SHEET] if BRIEF_SHEET in wb.sheetnames else None
    summary = wb[SUMMARY_SHEET] if SUMMARY_SHEET in wb.sheetnames else None
    if brief is None:
        print('  ! 没有「%s」' % BRIEF_SHEET)

    # 逐时列（C..Z）默认只有 5.5 字符宽，负值/千分位会印成 ######，写数前先撑到 7.2
    if not a.dry_run:
        for name in FLOOR_SHEETS.values():
            ws = find_sheet(wb, name)
            if ws is None:
                continue
            for col in range(3, 3 + HOURS):
                letter = openpyxl.utils.get_column_letter(col)
                dim = ws.column_dimensions.get(letter)
                cur = (dim.width if dim is not None and dim.width else 0) or 0
                if cur < 7.2:
                    ws.column_dimensions[letter].width = 7.2

    # 按层分组；楼层必须在 1–5，超模板块数直接拒绝——
    # 以前认不出楼层/地下层的房间会被悄悄塞进一层，上层房间被静默丢弃（缺陷 #3/#4）
    if a.per_floor > BLOCK_ROWS:
        print('  ✗ --per-floor %d 超过模板每层 %d 块，模板放不下' % (a.per_floor, BLOCK_ROWS))
        return 2
    by_floor: Dict[int, List[dict]] = {}
    skipped: List[str] = []
    bad_floor: List[tuple] = []
    for room in rooms:
        code = str(pick(room, 'code', default=''))
        if code not in details:
            skipped.append(code)
            continue
        floor_no = floor_of(room)
        if floor_no not in FLOOR_SHEETS:
            bad_floor.append((code, floor_no))
            continue
        by_floor.setdefault(floor_no, []).append(room)
    if bad_floor:
        print('  ✗ %d 间的楼层不在 1–5，这本计算书（v3 五层）没有位置：' % len(bad_floor))
        for code, f in bad_floor[:10]:
            print('      %s（floor=%s）' % (code, f if f else '识别不出'))
        if len(bad_floor) > 10:
            print('      …')
        print('    给房间补 "floor": 1–5（或把编号写成 3F-01）；B1 这类地下层不在本计算书范围')
        return 2
    overs = [(f, len(by_floor.get(f, []))) for f in sorted(FLOOR_SHEETS)
             if len(by_floor.get(f, [])) > a.per_floor]
    if overs:
        print('  ✗ 房间数超过模板每层 %d 块，拒绝写出残缺计算书：' % a.per_floor)
        for f, n in overs:
            print('      第 %d 层 %d 间（多 %d）' % (f, n, n - a.per_floor))
        print('    按楼栋/分区拆成两本计算书再灌，或换支持扩块的模板；不要用 --per-floor 压过去')
        return 2

    total_written = 0
    warns_all: List[str] = []
    for floor_no in sorted(FLOOR_SHEETS):
        sheet_name = FLOOR_SHEETS[floor_no]
        ws = find_sheet(wb, sheet_name)
        if ws is None:
            if by_floor.get(floor_no):
                print('  ✗ 模板缺「%s」，但第 %d 层有 %d 间要写进去'
                      % (sheet_name, floor_no, len(by_floor[floor_no])))
                return 2
            print('  ! 模板缺「%s」，第 %d 层无房间，跳过' % (sheet_name, floor_no))
            continue
        rs = sorted(by_floor.get(floor_no, []), key=lambda r: str(pick(r, 'code', default='')))
        for idx, room in enumerate(rs):
            code = str(pick(room, 'code'))
            side = details[code]
            data = build_values(room, side, floor_no)
            base = 1 + BLOCK_ROWS * idx
            warns_all.extend(data.get('warnings') or [])
            if not a.dry_run:
                warns_all.extend(write_block(ws, base, code, data))
                if brief is not None:
                    write_brief(brief, 4 + (floor_no - 1) * 21 + idx, floor_no, data)
                if summary is not None:
                    write_summary(summary, 3 + total_written, total_written + 1, data)
            total_written += 1
        # 本层没用到的块/行：把模板自带的房间号与示例灰值清掉，免得和真房间撞号
        if not a.dry_run:
            for idx in range(len(rs), a.per_floor):
                base = 1 + BLOCK_ROWS * idx
                v3 = _block_layout(ws, base) == 'v3'
                setv(ws.cell(row=base + 4, column=1), None)
                # 逐时区、小计区、参数表区全部清空并刷黑（模板示例是灰斜体，留着就是交付事故）
                for r in range(base + 4, base + (14 if v3 else 13)):
                    for c in range(3, 3 + HOURS):
                        setv(ws.cell(row=r, column=c), None)
                for c in SUBTOTAL_COLS:      # v3 值在第 20 行、v2 在第 15 行；标签行不动
                    setv(ws.cell(row=base + (19 if v3 else 14), column=c), None)
                for r in range(base + 4, base + 20):
                    for lc in (27, 31, 35, 39):
                        setv(ws.cell(row=r, column=lc + 2), None)
                if brief is not None:
                    row = 4 + (floor_no - 1) * 21 + idx
                    for c in range(2, 17):
                        cell = brief.cell(row=row, column=c)
                        if not isinstance(cell, openpyxl.cell.cell.MergedCell):
                            setv(cell, None)

        print('  第 %d 层：写入 %d 间 → %s' % (floor_no, len(rs), ws.title))

    if skipped:
        print('  ! %d 间没有侧车 JSON，未写：%s' % (len(skipped), '、'.join(skipped[:8]) + ('…' if len(skipped) > 8 else '')))

    # 汇总表模板自带示例行（序号 1..42），写入房间数之后的整行要清掉，
    # 否则交付件末尾会挂着只有序号的空行
    if not a.dry_run and summary is not None:
        for r in range(3 + total_written, summary.max_row + 1):
            for c in range(1, len(SUMMARY_KEYS) + 1):
                setv(summary.cell(row=r, column=c), None)

    if a.dry_run:
        print('dry-run：共 %d 间可写' % total_written)
        return 0

    out = a.out or os.path.splitext(a.book)[0] + '_已填.xlsx'
    wb.save(out)
    print('已保存：%s（写入 %d 间）' % (out, total_written))
    for w in dict.fromkeys(warns_all):
        print('  ! %s' % w)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
