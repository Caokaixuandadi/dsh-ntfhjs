# -*- coding: utf-8 -*-
"""
room_fields.py —— 天正 T20 暖通「负荷计算」.ldb 容器解析 / 房间字段读写。

背景
====
.ldb 是私有二进制容器，整文件按字节 XOR 0xBD 混淆。XOR 后：

  文件头:  b"Tangent Havc Group\\0" (19B)
            + 4B magic (样本为 68 FE BC BD)
            + u16 0
            + u16 nrec
  nrec 个目录项: u8 nameLen + name + u32 dataLen
  随后 nrec 个 blob 按目录顺序拼接。

任意 node 的 blob（容器结点）:
  u16 hdrLen + hdrLen 字节 header(内含结点名/GBK 字符串/指针垃圾)
  + u16 nchild
  + nchild × 子目录项 (u8 nameLen + name + u32 childLen)
  + 子 blob 按序拼接

叶子属性值（Room 的 Parm 下）:
  u16 payloadSize + payloadSize 字节 payload + u16 0
  - double 属性: payloadSize=8, payload = IEEE754 little-endian double
  - int    属性: payloadSize=4, payload = int32 LE
  - 字符串 属性: payload = GBK 字节 + NUL + (原 CString 指针垃圾), 定长
  - 另有 payloadSize=2 的小整数/句柄属性

本模块提供：
  load(path)                        -> Ldb        （容器树；不修改文件）
  parse_room(payload: bytes)        -> dict       （Room blob 的字段；找不到为 None）
  patch_room(payload: bytes, **f)   -> bytes      （等长原地替换，长度不变）
  patch_file(src, dst, room=None, **f) -> dict    （读文件→改一个房间→重写）

命令行自检：
  python room_fields.py selftest    （用 text1.ldb 生成 sample_patched.ldb 并回读校验）
  python room_fields.py dump <file.ldb>
"""

import os
import struct

XOR_KEY = 0xBD
MAGIC = b"Tangent Havc Group\x00"


# --------------------------------------------------------------------------
# 基础编解码
# --------------------------------------------------------------------------
def xor_bytes(data):
    """整文件 XOR 0xBD（自反：编码解码同一操作）。"""
    return bytes(b ^ XOR_KEY for b in data)


def _decode_name(raw):
    for enc in ("gbk", "latin-1"):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return repr(raw)


def _decode_str(payload):
    """GBK 字符串：截到第一个 NUL。"""
    s = payload.split(b"\x00")[0]
    try:
        return s.decode("gbk")
    except Exception:
        return s.decode("latin-1", "replace")


# --------------------------------------------------------------------------
# 容器树
# --------------------------------------------------------------------------
class Node:
    """容器结点。off/len 是解码后文件内的绝对偏移（blob 起点=其 payload 起点）。"""

    __slots__ = ("name", "off", "length", "hdr", "children", "value_off", "value_len")

    def __init__(self, name, off, length, hdr=b"", children=None,
                 value_off=None, value_len=None):
        self.name = name
        self.off = off
        self.length = length
        self.hdr = hdr
        self.children = children if children is not None else []
        # 仅叶子属性用：payload 的绝对偏移（=hdr 后的 value 区）
        self.value_off = value_off if value_off is not None else off
        self.value_len = value_len if value_len is not None else length

    def __repr__(self):
        return "<Node %s off=0x%X len=%d children=%d>" % (
            self.name, self.off, self.length, len(self.children))

    def walk(self):
        yield self
        for c in self.children:
            yield from c.walk()

    def dump(self, depth=0, show_hdr=True):
        pad = "  " * depth
        print("%s[%s] off=0x%X len=%d nchild=%d%s" % (
            pad, self.name, self.off, self.length, len(self.children),
            (" hdr=%r" % self.hdr) if (show_hdr and self.hdr) else ""))
        for c in self.children:
            c.dump(depth + 1, show_hdr)


class Ldb:
    """一个 .ldb 文件：raw（原始字节）、decoded（XOR 后字节）、nodes（顶层结点）。"""

    def __init__(self, path, raw, decoded, nodes):
        self.path = path
        self.raw = raw
        self.decoded = decoded
        self.nodes = nodes

    def walk(self):
        for n in self.nodes:
            yield from n.walk()

    def find_all(self, name):
        return [n for n in self.walk() if n.name == name]

    def find_rooms(self):
        """所有 RoomN 结点（按文件顺序）。"""
        out = []
        for n in self.walk():
            if len(n.name) > 4 and n.name.startswith("Room") and n.name[4:].isdigit():
                out.append(n)
        out.sort(key=lambda n: n.off)
        return out

    def room_payload(self, room):
        """room: RoomN Node 或 1-based 序号或名字("1001"/"Room1")。返回 (Node, bytes)。"""
        rooms = self.find_rooms()
        node = None
        if isinstance(room, Node):
            node = room
        elif isinstance(room, int):
            node = rooms[room]
        elif isinstance(room, str):
            for r in rooms:
                if r.name == room:
                    node = r
                    break
            if node is None:
                for r in rooms:
                    try:
                        if parse_room(self.decoded[r.off:r.off + r.length]).get("name") == room:
                            node = r
                            break
                    except Exception:
                        continue
        if node is None:
            raise KeyError("room not found: %r (available: %s)" % (
                room, [r.name for r in rooms]))
        return node, self.decoded[node.off:node.off + node.length]


# --------------------------------------------------------------------------
# 解析
# --------------------------------------------------------------------------
def _parse_container(b, off, length, name="?"):
    """解析一个 blob（容器结点）。

    返回 (Node, dir_end, value_blobs) 或 None。
    value_blobs: [(name, off, len), ...] 按文件顺序。
    """
    if length < 4:
        return None
    end = off + length
    hdr_len = struct.unpack_from("<H", b, off)[0]
    if 2 + hdr_len + 2 > length:
        return None
    hdr = b[off + 2:off + 2 + hdr_len]
    p = off + 2 + hdr_len
    nchild = struct.unpack_from("<H", b, p)[0]
    p += 2
    entries = []
    for _ in range(nchild):
        if p + 1 > end:
            return None
        nl = b[p]
        p += 1
        if nl == 0 or p + nl + 4 > end:
            return None
        nm = _decode_name(b[p:p + nl])
        p += nl
        sz = struct.unpack_from("<I", b, p)[0]
        p += 4
        entries.append((nm, sz))
    data_start = p
    if data_start + sum(sz for _, sz in entries) != end:
        return None
    node = Node(name, off, length, hdr)
    q = data_start
    for nm, sz in entries:
        child = _parse_container(b, q, sz, nm)
        if child is not None:
            sub = child[0]
            node.children.append(sub)
        else:
            node.children.append(Node(nm, q, sz))  # 叶子（属性值）
        q += sz
    return node, data_start, entries


def load(path):
    """读取并解析 .ldb，返回 Ldb（容器树）。只读，不修改文件。"""
    raw = open(path, "rb").read()
    b = xor_bytes(raw)
    if b[:19] != MAGIC:
        raise ValueError("不是 .ldb（XOR 0xBD 后头部不匹配）: %r" % b[:19])
    nrec = struct.unpack_from("<H", b, 25)[0]
    p = 27
    recs = []
    for _ in range(nrec):
        nl = b[p]
        p += 1
        nm = _decode_name(b[p:p + nl])
        p += nl
        sz = struct.unpack_from("<I", b, p)[0]
        p += 4
        recs.append((nm, sz))
    q = p
    nodes = []
    for nm, sz in recs:
        parsed = _parse_container(b, q, sz, nm)
        nodes.append(parsed[0] if parsed else Node(nm, q, sz))
        q += sz
    if q != len(b):
        raise ValueError("容器长度不自洽: dir+blobs=%d file=%d" % (q, len(b)))
    return Ldb(path, raw, b, nodes)


# ---- Room 属性表 ----------------------------------------------------------
# Room 的 Parm 下 37 个属性；类型按样本实测确定。
ROOM_DOUBLE = {
    "ColdAmend", "ColdTemp", "HeatRelWet", "HeatTemp", "HeighAmend", "NewAirNum",
    "OtherColdLoad", "OtherHeatLoad", "RetWet", "TransHeat", "WinLoadPercent",
    "dHeatAmend",
}
ROOM_INT = {
    "DwgNo", "HighHandle", "IsCarpet", "IsLWeight", "LowHandle", "No", "RoomID",
    "RoomType", "RoomType2", "SameCount", "TemplateFlag", "WellNum",
    "bExtract", "bWallAmend",
}
ROOM_STRING = {
    "Area", "DwgNoString", "Height", "Length", "Name", "RoomApply", "RoomHeating",
    "SysPart", "Template", "Version", "Width",
}

# 对 UI 有用字段 -> 属性名
FIELD_MAP = {
    "name": "Name",              # 房间名称/编号(UI 显示 1001)
    "area": "Area",              # 面积 m2（字符串）
    "height": "Height",          # 层高：字符串，常见值 "取楼层高度"
    "cold_temp": "ColdTemp",     # 夏季(冷负荷)设计温度 ℃
    "cold_rh": "RetWet",         # 夏季(冷负荷)相对湿度 %  ← 见 REPORT 证据
    "heat_temp": "HeatTemp",     # 冬季(热负荷)设计温度 ℃
    "heat_rel_wet": "HeatRelWet",# 冬季(热负荷)相对湿度 %
    "length": "Length",
    "width": "Width",
    "room_heating": "RoomHeating",
    "room_apply": "RoomApply",   # 房间用途（样本值“无”）
    "same_count": "SameCount",
    "room_type": "RoomType",
}


def _decode_room_value(name, payload):
    """按 Room Parm 属性名解码一个 payload（去掉 u16 size 后的字节）。"""
    if name in ROOM_DOUBLE:
        d = payload[:8]
        if len(d) == 8:
            return struct.unpack("<d", d)[0]
        return None
    if name in ROOM_INT:
        d = payload[:4]
        if len(d) == 4:
            return struct.unpack("<i", d)[0]
        return None
    if name in ROOM_STRING:
        return _decode_str(payload)
    return payload.hex()


def parse_room(payload):
    """解析 Room blob（899B 或同结构任意长度，如 901B 的变长宽度样本）。

    返回 dict:
      no/name/area/height/cold_temp/cold_rh  —— 任务要求字段（找不到给 None）
      height_mode   —— "floor"（取楼层高度）或 "manual"
      其余: heat_temp/heat_rel_wet/length/width/room_heating/same_count/room_type/
            room_id/dwg_no/template_flag/version/well_num/raw
      offsets       —— 各属性值在 payload 内的相对偏移（字节）
    payload 必须是 Room 结点自身的 blob（以它的 u16 hdrLen 开头）。
    """
    p = 0
    n = len(payload)
    if n < 6:
        raise ValueError("payload too short")
    hdr_len = struct.unpack_from("<H", payload, p)[0]
    p += 2
    hdr = payload[p:p + hdr_len]
    p += hdr_len
    nchild = struct.unpack_from("<H", payload, p)[0]
    p += 2
    entries = []
    for _ in range(nchild):
        nl = payload[p]
        p += 1
        nm = _decode_name(payload[p:p + nl])
        p += nl
        sz = struct.unpack_from("<I", payload, p)[0]
        p += 4
        entries.append((nm, sz))
    data_start = p
    if data_start + sum(sz for _, sz in entries) != n:
        raise ValueError("Room blob 长度不自洽")
    hdr_name = _decode_str(hdr)

    props = {}      # name -> decoded
    raw = {}        # name -> {"off": int, "size": int, "payload": bytes}
    parm_entries = []
    q = data_start
    for nm, sz in entries:
        blob = payload[q:q + sz]
        if nm == "Parm":
            ip = 0
            phdr = struct.unpack_from("<H", blob, ip)[0]
            ip += 2 + phdr
            pn = struct.unpack_from("<H", blob, ip)[0]
            ip += 2
            pent = []
            for _ in range(pn):
                nl = blob[ip]
                ip += 1
                pnm = _decode_name(blob[ip:ip + nl])
                ip += nl
                psz = struct.unpack_from("<I", blob, ip)[0]
                ip += 4
                pent.append((pnm, psz))
            vstart = ip
            if vstart + sum(x for _, x in pent) != sz:
                raise ValueError("Parm blob 长度不自洽")
            vq = vstart
            for pnm, psz in pent:
                vblob = blob[vq:vq + psz]
                if len(vblob) < 2:
                    raise ValueError("属性值太短: %s" % pnm)
                vsize = struct.unpack_from("<H", vblob, 0)[0]
                vpay = vblob[2:2 + vsize]
                parm_entries.append((pnm, vq + 2, vsize))
                vals = payload[q + vq + 2: q + vq + 2 + vsize]
                raw[pnm] = {"off": q + vq, "size": vsize, "payload": vblob}
                props[pnm] = _decode_room_value(pnm, vals)
                vq += psz
        q += sz

    def g(k):
        v = props.get(FIELD_MAP.get(k, k))
        return v

    # 名称：Parm\Name 和 Room hdr 都存了房间名；优先 Parm\Name
    name = props.get("Name") or hdr_name
    # no：房间名数字形式（UI 显示 1001/1002/1003）
    no = None
    if name:
        try:
            no = int(name)
        except (TypeError, ValueError):
            no = None
    # 面积：字符串 -> float
    area = None
    av = props.get("Area")
    if isinstance(av, str):
        try:
            area = float(av)
        except ValueError:
            area = None
    # 层高：字符串（"取楼层高度"）或数字字符串
    height = None
    height_mode = None
    hv = props.get("Height")
    if isinstance(hv, str):
        if hv == "取楼层高度":
            height_mode = "floor"
        else:
            height_mode = "manual"
            try:
                height = float(hv)
            except ValueError:
                height = None

    return {
        "no": no,
        "name": name,
        "area": area,
        "height": height,
        "height_mode": height_mode,
        "cold_temp": g("cold_temp"),
        "cold_rh": g("cold_rh"),
        "heat_temp": g("heat_temp"),
        "heat_rel_wet": g("heat_rel_wet"),
        "length": g("length"),
        "width": g("width"),
        "room_heating": g("room_heating"),
        "room_apply": g("room_apply"),
        "same_count": g("same_count"),
        "room_type": g("room_type"),
        "room_id": props.get("RoomID"),
        "dwg_no": props.get("DwgNo"),
        "template_flag": props.get("TemplateFlag"),
        "version": props.get("Version"),
        "well_num": props.get("WellNum"),
        "parm_offset": data_start,
        "offsets": {k: v["off"] for k, v in raw.items()},
        "props": props,
        "hdr_name": hdr_name,
        "children": [nm for nm, _ in entries],
    }


# --------------------------------------------------------------------------
# 修改
# --------------------------------------------------------------------------
def _find_room_value(payload, prop_name):
    """在 Room payload 里找 Parm 下的 prop_name 值，返回 (value_off, size)。"""
    p = 0
    n = len(payload)
    hdr_len = struct.unpack_from("<H", payload, p)[0]
    p += 2 + hdr_len
    nchild = struct.unpack_from("<H", payload, p)[0]
    p += 2
    entries = []
    for _ in range(nchild):
        nl = payload[p]
        p += 1
        nm = _decode_name(payload[p:p + nl])
        p += nl
        sz = struct.unpack_from("<I", payload, p)[0]
        p += 4
        entries.append((nm, sz))
    q = p
    for nm, sz in entries:
        if nm != "Parm":
            q += sz
            continue
        blob = payload[q:q + sz]
        ip = 0
        phdr = struct.unpack_from("<H", blob, ip)[0]
        ip += 2 + phdr
        pn = struct.unpack_from("<H", blob, ip)[0]
        ip += 2
        pent = []
        for _ in range(pn):
            nl = blob[ip]
            ip += 1
            pnm = _decode_name(blob[ip:ip + nl])
            ip += nl
            psz = struct.unpack_from("<I", blob, ip)[0]
            ip += 4
            pent.append((pnm, psz))
        vq = ip
        for pnm, psz in pent:
            if pnm == prop_name:
                vblob = blob[vq:vq + psz]
                vsize = struct.unpack_from("<H", vblob, 0)[0]
                return q + vq + 2, vsize
            vq += psz
        raise KeyError("Parm 中不存在属性: %s" % prop_name)
    raise KeyError("Room 中不存在 Parm 子结点")


def _encode_room_value(prop_name, new_value, cur_payload):
    """把新值编码成与 cur_payload(当前 payload 字节, 长度=vsize) 等长的字节。"""
    vsize = len(cur_payload)
    if prop_name in ROOM_DOUBLE:
        if vsize != 8:
            raise ValueError("%s 不是 8 字节 double (size=%d)" % (prop_name, vsize))
        return struct.pack("<d", float(new_value))
    if prop_name in ROOM_INT:
        if vsize != 4:
            raise ValueError("%s 不是 4 字节 int (size=%d)" % (prop_name, vsize))
        return struct.pack("<i", int(new_value))
    # 字符串：写入 GBK 字节 + NUL，其余字节保持原样（保留原 CString 指针垃圾）
    s = new_value if isinstance(new_value, str) else str(new_value)
    enc = s.encode("gbk", "replace")
    if len(enc) >= vsize:
        raise ValueError("字符串 %r 编码后 %d 字节，超出属性槽位 %d 字节；"
                         "等长修改不允许改大小（需要重建容器长度字段）" % (s, len(enc), vsize))
    out = bytearray(cur_payload)
    out[:len(enc)] = enc
    out[len(enc)] = 0
    return bytes(out)


def patch_room(payload, **fields):
    """等长修改 Room blob 的字段，返回新的 payload（长度与结构完全不变）。

    支持的字段名：见 FIELD_MAP（area/name/height/cold_temp/cold_rh/heat_temp/
    heat_rel_wet/length/width/room_heating/same_count/room_type）。也接受
    直接属性名（如 ColdTemp=、RetWet=、Area=）。

    字符串（Area/Name/Height/Length/Width/...）必须编码后放得进原槽位，
    否则抛 ValueError（要变长就得同时改容器各级长度字段，不在本函数范围）
    """
    out = bytes(payload)
    for key, val in fields.items():
        prop = FIELD_MAP.get(key, key)
        off, vsize = _find_room_value(out, prop)
        cur = out[off:off + vsize]
        new = _encode_room_value(prop, val, cur)
        if len(new) != vsize:
            raise AssertionError("内部错误: 等长保证失败")
        out = out[:off] + new + out[off + vsize:]
    return out


def patch_file(src, dst, room=0, verify=True, **fields):
    """打开 src，修改第 room 个（默认 0 = Room1）房间的字段，写到 dst。

    room 可为 int 序号(0-based) 或 "Room1" 或房间名("1001")。
    因为所有替换都等长，容器各级 u32 长度字段与所有偏移都不变。
    返回 {"room": 房间结点名, "offsets": 相对偏移, "before": parse_room(旧), "after": parse_room(新)}。
    """
    ldb = load(src)
    node, payload = ldb.room_payload(room)
    before = parse_room(payload)
    new_payload = patch_room(payload, **fields)
    if len(new_payload) != len(payload):
        raise AssertionError("patch 后长度变化")
    dec = bytearray(ldb.decoded)
    dec[node.off:node.off + len(new_payload)] = new_payload
    enc = xor_bytes(bytes(dec))
    if verify:
        # 重新解析一遍，确保容器结构自洽、文件大小不变、目标值已生效
        tmp = Ldb.__new__(Ldb)
        parsed = _parse_container(bytes(dec), node.off, node.length, node.name)
        if parsed is None:
            raise ValueError("patch 后容器解析失败")
        if len(bytes(dec)) != len(ldb.decoded):
            raise AssertionError("解码长度变化")
        ldb2 = load_from_bytes(src, enc)
        node2, payload2 = ldb2.room_payload(room)
        after = parse_room(payload2)
        for k, v in fields.items():
            got = after.get(k)
            if isinstance(v, (int, float)) and got is not None:
                if abs(float(got) - float(v)) > 1e-9:
                    raise AssertionError("校验失败: %s = %r，期望 %r" % (k, got, v))
            elif isinstance(v, str) and got != v:
                raise AssertionError("校验失败: %s = %r，期望 %r" % (k, got, v))
    else:
        after = parse_room(new_payload)
        ldb2 = None
    open(dst, "wb").write(enc)
    return {"room": node.name, "before": before, "after": after}


def load_from_bytes(path_label, raw):
    """从字节（已 XOR 后的编码态）解析，供 patch_file 自检用。"""
    b = xor_bytes(raw)
    if b[:19] != MAGIC:
        raise ValueError("bad magic")
    nrec = struct.unpack_from("<H", b, 25)[0]
    p = 27
    recs = []
    for _ in range(nrec):
        nl = b[p]
        p += 1
        nm = _decode_name(b[p:p + nl])
        p += nl
        sz = struct.unpack_from("<I", b, p)[0]
        p += 4
        recs.append((nm, sz))
    q = p
    nodes = []
    for nm, sz in recs:
        parsed = _parse_container(b, q, sz, nm)
        nodes.append(parsed[0] if parsed else Node(nm, q, sz))
        q += sz
    if q != len(b):
        raise ValueError("容器长度不自洽")
    return Ldb(path_label, raw, b, nodes)


# --------------------------------------------------------------------------
# 自检 / CLI
# --------------------------------------------------------------------------
def _hexdump(data, base=0, width=16):
    lines = []
    for i in range(0, len(data), width):
        chunk = data[i:i + width]
        hexpart = " ".join("%02X" % c for c in chunk)
        txt = "".join(chr(c) if 32 <= c < 127 else "." for c in chunk)
        lines.append("0x%04X  %-47s  |%s|" % (base + i, hexpart, txt))
    return lines


def selftest(src=r"E:\yingyong\dsh-work\tztext\text1.ldb",
             dst=r"E:\yingyong\dsh-work\.tmp\ldb_tools\sample_patched.ldb"):
    ldb = load(src)
    print("=" * 92)
    print("load(%s)" % src)
    print("  raw=%d bytes, decoded=%d bytes, top nodes: %s" %
          (len(ldb.raw), len(ldb.decoded), [(n.name, n.length) for n in ldb.nodes]))
    rooms = ldb.find_rooms()
    print("  rooms: %s" % [(r.name, r.off, r.length) for r in rooms])
    for r in rooms:
        d = parse_room(ldb.decoded[r.off:r.off + r.length])
        print("  %-5s  Name=%-5s Area=%-5s H=%-8s %-6s ColdTemp=%s ColdRH=%s HeatTemp=%s HeatRH=%s" % (
            r.name, d["name"], d["area"], d["height"], d["height_mode"],
            d["cold_temp"], d["cold_rh"], d["heat_temp"], d["heat_rel_wet"]))

    print("=" * 92)
    print("patch_file: Room1  area=33.3, cold_temp=26, cold_rh=55")
    res = patch_file(src, dst, room=0, area=33.3, cold_temp=26, cold_rh=55)
    print("  ->", dst)
    print("  before:", {k: res["before"][k] for k in
                        ("name", "area", "cold_temp", "cold_rh", "heat_temp", "heat_rel_wet")})
    print("  after :", {k: res["after"][k] for k in
                        ("name", "area", "cold_temp", "cold_rh", "heat_temp", "heat_rel_wet")})

    # 字节差异只应出现在 Room1 的 Area/ColdTemp/RetWet 值区内
    raw_a = ldb.raw
    raw_b = open(dst, "rb").read()
    diffs = [i for i in range(len(raw_a)) if raw_a[i] != raw_b[i]]
    print("  file size %d -> %d; changed bytes=%d" % (len(raw_a), len(raw_b), len(diffs)))
    r = rooms[0]
    area_off = r.off + res["after"]["offsets"]["Area"]
    print("  Room1 blob 0x%X..0x%X; diff range 0x%X..0x%X" % (
        r.off, r.off + r.length, min(diffs), max(diffs)))
    print("  parse_room(新) =>", {k: res["after"][k] for k in
                                   ("no", "name", "area", "height", "height_mode",
                                    "cold_temp", "cold_rh")})

    # hexdump 证据
    print("-" * 92)
    for r in rooms:
        pay = ldb.decoded[r.off:r.off + r.length]
        d = parse_room(pay)
        o = d["offsets"]
        print("Room blob @0x%X len=%d (属性相对偏移): Area=+0x%X ColdTemp=+0x%X "
              "HeatRelWet=+0x%X HeatTemp=+0x%X RetWet=+0x%X Height=+0x%X Name=+0x%X" % (
                  r.off, len(pay), o["Area"], o["ColdTemp"], o["HeatRelWet"],
                  o["HeatTemp"], o["RetWet"], o["Height"], o["Name"]))
        for key in ("Area", "ColdTemp", "RetWet"):
            vo = o[key]
            vblob = pay[vo:vo + 2 + 30]
            print("   %-8s @+0x%03X  %s" % (key, vo, " ".join("%02X" % c for c in vblob[:18])))
    return res


def _print_tree(ldb, maxdepth=99):
    for n in ldb.nodes:
        n.dump(0)


if __name__ == "__main__":
    import sys
    if len(sys.argv) >= 2 and sys.argv[1] == "selftest":
        selftest()
    elif len(sys.argv) >= 3 and sys.argv[1] == "dump":
        ldb = load(sys.argv[2])
        _print_tree(ldb)
    else:
        selftest()
