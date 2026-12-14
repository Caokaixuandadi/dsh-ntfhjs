# -*- coding: utf-8 -*-
"""ldb_import.py —— 把房间参数直接写进天正 T20 暖通「负荷计算」.ldb 工程。

用法：
    python ldb_import.py --rooms rooms.json --out 新建工程.ldb
    python ldb_import.py --room "1001,12.5,24,55" --room "1002,33.3,26,45" --out out.ldb

rooms.json 每项：
    {"name": "1001", "area": 12.5, "cold_temp": 24, "cold_rh": 55,
     "heat_temp": 20, "heat_rel_wet": 50, "length": 5.0, "width": 4.0}

说明：
- 以插件自带模板 assets/tianzheng_load_template.ldb 为底，按房间数克隆/删除；
- 面积、长、宽按字符串写；设计温度/相对湿度按 double 写；
- 写盘前重算全部长度字段（ldb_struct），写盘后用同模块回读校验。
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import ldb_struct as ls  # noqa: E402

DEFAULT_TEMPLATE = os.path.join(
    os.path.dirname(HERE), "assets", "tianzheng_load_template.ldb")


def _fmt_area(v):
    return ("%.1f" % float(v)) if not isinstance(v, str) else v


def load_rooms(args):
    if args.rooms:
        with open(args.rooms, encoding="utf-8") as f:
            return json.load(f)
    rooms = []
    for spec in args.room:
        p = [x.strip() for x in spec.split(",")]
        if len(p) < 4:
            raise SystemExit("--room 需要至少 4 段：名称,面积,设计温度,相对湿度")
        rooms.append({
            "name": p[0], "area": p[1],
            "cold_temp": float(p[2]), "cold_rh": float(p[3]),
        })
    return rooms


def build(template, out, rooms, project_name=None):
    if not os.path.exists(template):
        raise SystemExit("模板不存在: %s" % template)
    ldb = ls.load(template)

    cur = len(ldb.find_rooms())
    while len(ldb.find_rooms()) < len(rooms):
        ldb.clone_room(len(ldb.find_rooms()) - 1)
    while len(ldb.find_rooms()) > len(rooms):
        ldb.del_room(len(ldb.find_rooms()) - 1)

    name = project_name or os.path.splitext(os.path.basename(out))[0]
    proj = ldb.find_path("Project")
    proj.hdr, _ = ls.Ldb._rewrite_cstring(proj.hdr, name, "auto")
    parm = proj.child("Parm")
    for key, val in (("Name", name), ("FileName", os.path.abspath(out))):
        leaf = parm.child(key)
        leaf.hdr, _ = ls.Ldb._rewrite_cstring(leaf.hdr, val, "auto")

    for i, r in enumerate(rooms):
        kwargs = {
            "name": str(r.get("name") or (1001 + i)),
            "area": _fmt_area(r["area"]),
            "cold_temp": float(r["cold_temp"]),
            "cold_rh": float(r["cold_rh"]),
        }
        for k in ("heat_temp", "heat_rel_wet"):
            if r.get(k) is not None:
                kwargs[k] = float(r[k])
        if r.get("height") is not None:
            kwargs["height"] = str(r["height"])
        for k in ("length", "width"):
            if r.get(k) is not None:
                kwargs[k] = ("%.2f" % float(r[k])).rstrip("0").rstrip(".")
        ldb.set_room_params(i, **kwargs)

    n = ldb.save(out, verify=True)

    chk = ls.load(out)
    print("模板 %d 间 -> 目标 %d 间，写入 %s (%d B)" % (cur, len(rooms), out, n))
    print("%-6s %-8s %-8s %-8s" % ("编号", "面积", "设计温度", "相对湿度"))
    ok = True
    for i, _ in enumerate(rooms):
        p = chk.get_room_props(chk.find_rooms()[i])
        print("%-6s %-8s %-8s %-8s" % (
            p["name"], p["props"]["Area"], p["cold_temp"], p["cold_rh"]))
        want = rooms[i]
        if (p["name"] != str(want.get("name") or (1001 + i))
                or abs(float(p["props"]["Area"]) - float(want["area"])) > 1e-6
                or abs(p["cold_temp"] - float(want["cold_temp"])) > 1e-6
                or abs(p["cold_rh"] - float(want["cold_rh"])) > 1e-6):
            ok = False
    if not ok:
        raise SystemExit("回读校验失败：写入值与期望不一致")
    return 0


def main():
    ap = argparse.ArgumentParser(description="写入天正负荷计算 .ldb")
    ap.add_argument("--rooms", help="rooms.json")
    ap.add_argument("--room", action="append", default=[],
                    help='单间："名称,面积,设计温度,相对湿度"（可重复）')
    ap.add_argument("--out", required=True)
    ap.add_argument("--template", default=DEFAULT_TEMPLATE)
    ap.add_argument("--project-name")
    a = ap.parse_args()
    if not a.rooms and not a.room:
        ap.error("需要 --rooms 或至少一个 --room")
    rooms = load_rooms(a)
    return build(a.template, a.out, rooms, a.project_name)


if __name__ == "__main__":
    sys.exit(main())
