# -*- coding: utf-8 -*-
"""ldb_loads.py —— 往天正负荷计算 .ldb 的房间追加“负荷”（Well 子树）。

思路（v2.0 粗版）：
- 插件自带一份“全类型样本” .ldb（assets/tianzheng_load_sample.ldb），其中 1001
  房间带着 15 种负荷各一条（外墙/外窗/外门/内墙/天窗/内门/地面/楼板/屋面/新风/
  人体/照明/设备/食物/渗透）。
- 写文件时按 style 从样本里 deepcopy 对应 Well 结点，改名 WellN，按需 patch
  字段后挂到目标房间，并把房间 Parm 的 WellNum 同步为实际条数。
- 字段 patch 既支持 ParmN 原名，也支持少量语义别名（见 ALIAS）。

用法：
    python ldb_loads.py --in 工程.ldb --out 工程2.ldb \
        --room 1 --well '{"style":11,"set":{"人数":"3"}}'
"""
import argparse
import copy
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import ldb_struct as ls  # noqa: E402

SAMPLE = os.path.join(os.path.dirname(HERE), "assets",
                      "tianzheng_load_sample.ldb")

STYLE = {
    0: "外墙", 1: "屋面", 2: "地面", 3: "外窗", 4: "外门", 5: "内墙",
    6: "楼板", 7: "内窗", 8: "内门", 9: "新风", 10: "渗透", 11: "人体",
    12: "照明", 13: "设备", 14: "食物", 15: "化学反应",
}
# style10 渗透取自 2026-12-14 用天正界面新建的“渗透样本.ldb”（换气次数 0.7）。

# 语义别名 -> ParmN（粗版；标 * 的已用 GUI 核对过）
ALIAS = {
    0: {"面积*": "Parm3", "传热系数*": "Parm4", "长度": "Parm1",
        "高度": "Parm2", "朝向": "Parm6", "材料": "Parm7",
        "朝向修正": "Parm8", "颜色*": "Parm11", "类型*": "Parm12"},
    1: {"面积*": "Parm3", "传热系数*": "Parm4", "类型*": "Parm6",
        "颜色*": "Parm8", "材料": "Parm7"},
    2: {"面积*": "Parm3", "传热系数*": "Parm4", "构造": "Parm7",
        "热阻": "Parm21"},
    3: {"面积*": "Parm3", "传热系数*": "Parm4", "宽": "Parm1", "高": "Parm2",
        "朝向*": "Parm6", "遮挡系数设置": "Parm43", "门窗个数*": "Parm11",
        "遮挡系数*": "Parm12", "内遮阳系数*": "Parm13",
        "窗类型*": "Parm14", "最大阴影面积*": "Parm17"},
    4: {"面积*": "Parm3", "传热系数*": "Parm4", "宽": "Parm1", "高": "Parm2",
        "朝向*": "Parm6", "遮挡系数设置": "Parm43", "门窗个数*": "Parm11",
        "遮挡系数*": "Parm12", "内遮阳系数*": "Parm13",
        "门类型*": "Parm14", "最大阴影面积*": "Parm17"},
    5: {"面积*": "Parm3", "传热系数*": "Parm4", "朝向*": "Parm6",
        "材料": "Parm7", "是否计算冷负荷*": "Parm11", "邻室温升*": "Parm12"},
    6: {"面积*": "Parm3", "传热系数*": "Parm4", "朝向*": "Parm6",
        "材料": "Parm7", "是否计算冷负荷*": "Parm11", "邻室温升*": "Parm12"},
    7: {"面积*": "Parm3", "传热系数*": "Parm4", "宽": "Parm1", "高": "Parm2",
        "朝向*": "Parm6"},
    8: {"面积*": "Parm3", "传热系数*": "Parm4", "宽": "Parm1", "高": "Parm2",
        "朝向*": "Parm6", "门类型*": "Parm7"},
    9: {"总新风量*": "Parm3", "室内温度": "Parm5", "室内相对湿度": "Parm6",
        "处理状态点": "Parm4", "热回收": "Parm7", "模板": "Parm8",
        "新风输入方式": "Parm15", "热回收效率": "Parm14",
        "人均新风量": "Parm1", "人员密度新风量": "Parm2"},
    10: {"小时人流量": "Parm1", "门开启一次渗透量": "Parm2",
         "房间容积": "Parm3", "换气次数": "Parm4", "模板": "Parm8"},
    11: {"人数": "Parm1", "人员密度": "Parm1", "劳动状态*": "Parm2",
         "群集系数*": "Parm3", "负荷系数设置": "Parm4", "进入房间时刻": "Parm5",
         "进入后连续小时数": "Parm6", "模板*": "Parm8",
         "人员输入方式": "Parm10"},
    12: {"总功率": "Parm1", "功率密度": "Parm1", "灯具类型*": "Parm2",
         "灯罩通风系数": "Parm3", "同时使用系数": "Parm4", "开灯时刻": "Parm6",
         "连续使用小时数": "Parm7", "模板*": "Parm8",
         "功率输入方式": "Parm11"},
    13: {"总功率": "Parm2", "功率密度": "Parm2", "设备类型*": "Parm1",
         "模板*": "Parm8", "功率输入方式": "Parm17"},
    14: {"人数*": "Parm1", "群集系数*": "Parm2", "模板*": "Parm8"},
    15: {},  # 化学反应（字段未逐一核对）
}


def _well_style(well):
    p = well.child("Parm")
    if p is None:
        return None
    for f in p.children:
        if f.name == "WellStyle" and len(f.hdr) == 4:
            return struct.unpack("<i", f.hdr)[0]
    return None


def _patch(well, values):
    parm = well.child("Parm")
    by_name = {f.name: f for f in parm.children}
    for key, val in values.items():
        name = key
        if not key.startswith("Parm"):
            style = _well_style(well)
            table = {k.rstrip("*"): v for k, v in ALIAS.get(style, {}).items()}
            name = table.get(key.rstrip("*"), key)
        leaf = by_name.get(name)
        if leaf is None:
            raise SystemExit("样式 %s 没有字段 %s" % (_well_style(well), name))
        # 负载（Well）里的参数全部是 ASCII/GBK 文本，槽长固定；新值短则
        # 用 NUL 补齐，长则加长该字段（序列化按 hdr 实际长度重写）。
        text = str(val).encode("gbk")
        old = leaf.hdr
        leaf.hdr = text + b"\x00" * (len(old) - len(text)) if len(text) <= len(old) else text


def add_load(ldb, room_index, style, values=None):
    sample = ls.load(SAMPLE)
    src = None
    for w in sample.find_path("Project/Build1/Floor1").child("Room1").children:
        if w.name.startswith("Well") and _well_style(w) == style:
            src = w
            break
    if src is None:
        raise SystemExit("样本里没有 style=%s（%s）" % (style, STYLE.get(style)))
    room = ldb.find_rooms()[room_index]
    n = len([c for c in room.children if c.name.startswith("Well")])
    clone = copy.deepcopy(src)
    clone.name = "Well%d" % (n + 1)
    try:
        clone.name_b = clone.name.encode("ascii")
    except Exception:
        pass
    if values:
        _patch(clone, values)
    room.children.append(clone)
    p = room.child("Parm")
    wn = [f for f in p.children if f.name == "WellNum"]
    if wn:
        wn[0].hdr = struct.pack("<i", n + 1)
    return clone


def _rename_project(ldb, name, path):
    """把工程内部名/文件名改成输出文件名，避免天正按同名工程去重。"""
    proj = next((n for n in ldb.nodes if n.name == "Project"), None)
    if proj is None:
        return
    parm = proj.child("Parm")
    if parm is None:
        return
    for f in parm.children:
        if f.name == "Name":
            _set_text(f, name)
        elif f.name == "FileName":
            _set_text(f, path)


def _set_text(field, value):
    text = str(value).encode("gbk")
    old = field.hdr
    field.hdr = text + b"\x00" * (len(old) - len(text)) if len(text) <= len(old) else text


def main():
    ap = argparse.ArgumentParser(description="给 .ldb 房间追加负荷")
    ap.add_argument("--in", dest="src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--room", type=int, default=0, help="房间序号，从 0 开始")
    ap.add_argument("--well", action="append", default=[],
                    help='JSON：{"style":11,"set":{"人数":"3"}}')
    ap.add_argument("--wells-json", help="JSON 文件：[{style,set},...]")
    a = ap.parse_args()
    ldb = ls.load(a.src)
    specs = list(a.well)
    if a.wells_json:
        with open(a.wells_json, encoding="utf-8-sig") as fh:
            specs.extend(json.dumps(o, ensure_ascii=False) for o in json.load(fh))
    for spec in specs:
        obj = json.loads(spec)
        add_load(ldb, a.room, int(obj["style"]), obj.get("set"))
    stem = os.path.splitext(os.path.basename(a.out))[0]
    _rename_project(ldb, stem, os.path.abspath(a.out))
    n = ldb.save(a.out, verify=True)
    room = ldb.find_rooms()[a.room]
    print("写入 %s (%d B)，房间 %s 现有负荷 %d 条" % (
        a.out, n, room.name,
        len([c for c in room.children if c.name.startswith("Well")])))


if __name__ == "__main__":
    main()
