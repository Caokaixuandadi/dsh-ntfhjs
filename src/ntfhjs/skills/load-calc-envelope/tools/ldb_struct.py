# -*- coding: utf-8 -*-
"""ldb_struct.py —— 天正 T20 暖通「负荷计算」.ldb 容器 **完整解析 + 重建** 模块。

相对 room_fields.py 的增量能力
==============================
room_fields.py 只会「等长原地补丁」（字符串放得进原槽位才允许改）。
本模块把 .ldb 当成一棵**可重新序列化**的树：
  * parse  —— 读完整个容器树（每个 blob 保留 header / 子结点清单 / 原始字节）；
  * serialize —— 自底向上重算 u16 hdrLen、u16 nchild、每个目录项的 u32 childLen、
    顶层每个记录的 u32 dataLen，最终重新拼出整个文件（XOR 0xBD 后写盘）；
  * 因此字符串可以变长，房间可以克隆 / 删除，文件各级长度字段全部同步。

格式（XOR 0xBD 之后；与 room_fields.py / REPORT.md 一致，本轮再次逐字节验证）
============================================================================
文件头::

    19 B  b"Tangent Havc Group\\0"
     4 B  magic（样本 68 FE BC BD；不同工程可能不同，原样保留）
     2 B  0
     2 B  nrec                    <- offset 0x19（25）
    nrec × 目录项: u8 nameLen + name(GBK/ASCII) + u32 dataLen
    nrec 个 blob 按目录顺序首尾相接

任意 blob（**容器与叶子同构**）::

    u16 hdrLen
    hdrLen 字节 header          <- 容器：结点名 + 指针残留；叶子：属性值 payload
    u16 nchild
    nchild × 目录项: u8 nameLen + name + u32 childLen
    nchild 个子 blob 按序拼接

叶子属性值 = ``u16 payloadSize + payload + u16 0``，恰好就是
``hdrLen=payloadSize、hdr=payload、nchild=0`` 的「零子结点容器」，
所以一套递归解析/序列化同时覆盖容器和叶子。payload 的类型：:

    double (8 B)   int32 (4 B)
    string        = GBK/ASCII 字符 + NUL + 2~6 B「指针残留」
                    （残留字节只是写盘进程堆内存的残留：同一文件里 Area/Name 的
                     残留字节完全相同，Room hdr 的又各不相同，与字符串内容无关；
                     读取端按 CString 读到 NUL 为止。本模块默认原样保留它们。）

字符串长度策略（set_string_field 的 mode）
==========================================
* ``mode="auto"``（默认）：新字符串 ``enc+NUL`` 放得进原 payload 就不改 payload 长度
  （超出部分从尾部残留里截掉；放不下就整串追加在残留前面并把 payload 加长）。
  这是最保守的写法：Area ``"128.5"``（6 B）在 10 B 的 Area 槽里**根本不需要加长**。
* ``mode="grow"``：无条件按 ``enc + NUL + 原残留`` 重建 payload（用于测试长度传播）。

长度传播规则（serialize 自动完成，不需要手工改）
================================================
改了某个叶子的 payload 大小后，受影响的是它**所有祖先**：
叶子自身（hdrLen=payloadSize）→ Parm（childLen + hdrLen 不变）→ Room（childLen、
hdrLen 不变）→ FloorN（childLen）→ Build1（childLen）→ Project（childLen + 顶层
dataLen）→ 文件头目录项 dataLen。文件总长 = 27 + Σ目录项 + ΣdataLen。子 blob 的
绝对偏移也会平移，所以任何缓存了绝对偏移的地方都要重新 parse。

克隆房间必须同步的计数（实测）
==============================
* ``Build1\\Floor1`` 目录项：nchild += 1，新增一项 ``u8 len + "RoomN" + u32 childLen``；
* ``Build1\\Floor1\\Parm\\ItemNum``：int32（payload 4 B）+1（本样本 3 → 4），
  这是楼层里的房间数，漏改会导致天正只认/只遍历前 N 间；
* 新房间 key 名 ``RoomN`` 要在同一楼层内唯一、不重名；
* 房间自身 **两处名字** 要一起改：Room blob header 里的 CString（``"1001\\0..."``）
  和 ``Parm\\Name`` 的字符串槽；
* 房间 ``Parm\\No`` 在本样本 3 间房里都是 -1（未从图纸取号），克隆房间保持 -1；
  ``SameCount``=1；``RoomID``=-1 —— 均不需要因为克隆而变化（没有实测依据的字段
  一律不动）。
* 顶层 ``nrec``（文件头 0x19）不变（仍是 Mark + Project 两条记录）。

用法
====
::

    import ldb_struct as ls

    ldb = ls.load(r"...\\新建工程5.ldb")
    ldb.set_string_field(0, "Area", "128.5")      # 房间 0 = Room1
    ldb.set_double_field(0, "ColdTemp", 26.0)
    ldb.clone_room(2)                             # 克隆 Room3 -> Room4
    ldb.save(r"...\\out.ldb", verify=True)

命令行::

    python ldb_struct.py dump  <file.ldb>
    python ldb_struct.py check <file.ldb>          # 结构自洽 + 往返字节一致
"""

import struct

try:
    import ldb_room_fields as rf
except ImportError:  # 开发目录里与 room_fields.py 同目录时
    import room_fields as rf

XOR_KEY = rf.XOR_KEY
MAGIC = rf.MAGIC
TOP_PREFIX_LEN = 25          # 19 magic + 4 magic + 2 zero


def _u16(b, off):
    return struct.unpack_from("<H", b, off)[0]


def _u32(b, off):
    return struct.unpack_from("<I", b, off)[0]


def _p16(v):
    return struct.pack("<H", v)


def _p32(v):
    return struct.pack("<I", v)


def _name_bytes(name):
    if isinstance(name, bytes):
        return name
    return name.encode("gbk")


# --------------------------------------------------------------------------
# 结点
# --------------------------------------------------------------------------
class Node:
    """一个 blob（容器或叶子）。

    属性
    ----
    name      str   目录项名字（GBK 解码，失败时 latin-1）
    name_b    bytes 目录项名字原始字节（序列化用，保证往返字节一致）
    hdr       bytes header：容器=结点名前缀+残留；叶子=属性 payload
    children  list[Node]  子结点（叶子为空）
    parent    Node|None
    off       int   本次 parse 时 blob 在（XOR 后）文件里的绝对偏移
    length    int   blob 字节数（= 2+len(hdr)+2+Σ(1+len(name)+4)+ΣchildLen）
    opaque_raw bytes|None  解析失败时保留的原始字节，序列化时原样写回
    """

    __slots__ = ("name", "name_b", "hdr", "children", "parent",
                 "off", "length", "opaque_raw")

    def __init__(self, name, hdr=b"", children=None, name_b=None,
                 off=0, length=0, opaque_raw=None):
        self.name = name
        self.name_b = name_b if name_b is not None else _name_bytes(name)
        self.hdr = hdr
        self.children = children if children is not None else []
        self.parent = None
        self.off = off
        self.length = length
        self.opaque_raw = opaque_raw
        for c in self.children:
            c.parent = self

    # -- 基本信息 ---------------------------------------------------------
    def __repr__(self):
        return "<Node %s off=0x%X len=%d nchild=%d%s>" % (
            self.name, self.off, self.length, len(self.children),
            " OPAQUE" if self.opaque_raw is not None else "")

    def walk(self):
        yield self
        for c in self.children:
            yield from c.walk()

    def path(self):
        parts, n = [], self
        while n is not None:
            parts.append(n.name)
            n = n.parent
        return "\\".join(reversed(parts))

    def child(self, name):
        for c in self.children:
            if c.name == name:
                return c
        return None

    def find(self, name):
        for n in self.walk():
            if n is self:
                continue
            if n.name == name:
                return n
        return None

    def dump(self, depth=0, show_hdr=True):
        pad = "  " * depth
        extra = ""
        if show_hdr and self.hdr:
            extra = " hdr=%r" % self.hdr[:48]
        print("%s[%s] off=0x%X len=%d nchild=%d%s" % (
            pad, self.name, self.off, self.length, len(self.children), extra))
        for c in self.children:
            c.dump(depth + 1, show_hdr)


# --------------------------------------------------------------------------
# 反序列化
# --------------------------------------------------------------------------
def _parse_blob(b, off, length, name, name_b):
    """解析一个 blob；结构不自洽时退化为 opaque（原样保留字节）。"""
    if length < 4:
        return Node(name, name_b=name_b, off=off, length=length,
                    opaque_raw=bytes(b[off:off + length]))
    hdr_len = _u16(b, off)
    p = off + 2
    if p + hdr_len + 2 > off + length:
        return Node(name, name_b=name_b, off=off, length=length,
                    opaque_raw=bytes(b[off:off + length]))
    hdr = bytes(b[p:p + hdr_len])
    p += hdr_len
    nchild = _u16(b, p)
    p += 2
    entries = []
    for _ in range(nchild):
        if p + 1 > off + length:
            return Node(name, name_b=name_b, off=off, length=length,
                        opaque_raw=bytes(b[off:off + length]))
        nl = b[p]
        p += 1
        if nl == 0 or p + nl + 4 > off + length:
            return Node(name, name_b=name_b, off=off, length=length,
                        opaque_raw=bytes(b[off:off + length]))
        nb = bytes(b[p:p + nl])
        p += nl
        sz = _u32(b, p)
        p += 4
        entries.append((rf._decode_name(nb), nb, sz))
    if p + sum(e[2] for e in entries) != off + length:
        return Node(name, name_b=name_b, off=off, length=length,
                    opaque_raw=bytes(b[off:off + length]))
    node = Node(name, hdr=hdr, name_b=name_b, off=off, length=length)
    q = p
    for nm, nb, sz in entries:
        node.children.append(_parse_blob(b, q, sz, nm, nb))
        q += sz
    node.children = node.children
    for c in node.children:
        c.parent = node
    return node


def parse_bytes(decoded):
    """从 XOR 之后的字节解析整个 .ldb。"""
    d = bytes(decoded)
    if len(d) < 27:
        raise ValueError("文件太短: %d" % len(d))
    if d[:19] != MAGIC:
        raise ValueError("不是 .ldb（XOR 0xBD 后头部不匹配）: %r" % d[:19])
    prefix = d[:TOP_PREFIX_LEN]
    nrec = _u16(d, 25)
    p = 27
    recs = []
    for _ in range(nrec):
        if p + 1 > len(d):
            raise ValueError("目录项越界")
        nl = d[p]
        p += 1
        if nl == 0 or p + nl + 4 > len(d):
            raise ValueError("目录项名字越界")
        nb = bytes(d[p:p + nl])
        p += nl
        sz = _u32(d, p)
        p += 4
        recs.append((rf._decode_name(nb), nb, sz))
    data_start = p
    if data_start + sum(r[2] for r in recs) != len(d):
        raise ValueError("顶层长度不自洽: dir=%d ΣdataLen=%d file=%d" % (
            data_start, sum(r[2] for r in recs), len(d)))
    nodes = []
    q = data_start
    for nm, nb, sz in recs:
        nodes.append(_parse_blob(d, q, sz, nm, nb))
        q += sz
    return Ldb(None, d, prefix, nodes, data_start)


def load(path):
    """读取 .ldb 文件（只读），返回 Ldb。"""
    raw = open(path, "rb").read()
    ldb = parse_bytes(rf.xor_bytes(raw))
    ldb.path = path
    ldb.raw = raw
    return ldb


# --------------------------------------------------------------------------
# Ldb（整文件）
# --------------------------------------------------------------------------
class Ldb:
    """一棵 .ldb 容器树 + 整文件序列化。"""

    def __init__(self, path, decoded, prefix, nodes, data_start=27):
        self.path = path
        self.raw = rf.xor_bytes(decoded) if decoded else b""
        self.decoded = bytes(decoded)
        self.prefix = bytes(prefix)          # 25 B 文件头
        self.nodes = nodes                   # 顶层记录（Mark / Project）
        self.data_start = data_start
        for n in self.nodes:
            n.parent = None

    # -- 遍历 -------------------------------------------------------------
    def walk(self):
        for n in self.nodes:
            yield from n.walk()

    def find_all(self, name):
        return [n for n in self.walk() if n.name == name]

    def find(self, name):
        for n in self.walk():
            if n.name == name:
                return n
        return None

    def find_path(self, path):
        """'Project/Build1/Floor1/Room1' 或 r'Build1\\Floor1\\Room1'（首个名字
        不是顶层记录时，会在整棵树里找第一个同名结点作为起点）。"""
        parts = path.replace("/", "\\").split("\\")
        cur = next((n for n in self.nodes if n.name == parts[0]), None)
        if cur is None:
            cur = self.find(parts[0])
        for part in parts[1:]:
            if cur is None:
                return None
            cur = cur.child(part)
        return cur

    def find_rooms(self):
        """所有 RoomN 结点，按**目录顺序**（= walk 顺序；未修改文件里等价于文件偏移）。"""
        return [n for n in self.walk()
                if n.name.startswith("Room") and n.name[4:].isdigit()]

    def room(self, index):
        rooms = self.find_rooms()
        return rooms[index]

    def room_payload(self, index):
        """返回 (Room 结点, Room 自身 blob 字节)；兼容 room_fields 用法。"""
        node = self.room(index)
        return node, self.serialize_blob(node)

    def room_names(self):
        return [rf.parse_room(self.room_payload(i)[1])["name"]
                for i in range(len(self.find_rooms()))]

    # -- 序列化 -----------------------------------------------------------
    @staticmethod
    def serialize_blob(node):
        if node.opaque_raw is not None:
            return node.opaque_raw
        entries = bytearray()
        blobs = bytearray()
        for c in node.children:
            cb = Ldb.serialize_blob(c)
            nb = c.name_b
            if len(nb) > 255:
                raise ValueError("目录项名字过长: %r" % nb)
            entries += bytes([len(nb)]) + nb + _p32(len(cb))
            blobs += cb
        return (_p16(len(node.hdr)) + node.hdr + _p16(len(node.children))
                + bytes(entries) + bytes(blobs))

    def serialize(self):
        """重算所有长度字段，返回（XOR 之后的）整文件字节。"""
        entries = bytearray()
        blobs = bytearray()
        for n in self.nodes:
            blob = self.serialize_blob(n)
            nb = n.name_b
            if len(nb) > 255:
                raise ValueError("顶层名字过长: %r" % nb)
            entries += bytes([len(nb)]) + nb + _p32(len(blob))
            blobs += blob
        return bytes(self.prefix) + _p16(len(self.nodes)) + bytes(entries) + bytes(blobs)

    def to_bytes(self):
        """XOR 0xBD 编码后的文件字节（可直接写盘）。"""
        return rf.xor_bytes(self.serialize())

    def save(self, path, verify=True):
        data = self.to_bytes()
        decoded = rf.xor_bytes(data)
        if verify:
            errs = check_invariants(decoded)
            if errs:
                raise AssertionError("写盘前结构自检失败:\n  " + "\n  ".join(errs))
        with open(path, "wb") as f:
            f.write(data)
        if verify:
            # 回读：文件能重新解析、树与内存一致
            chk = parse_bytes(decoded)
            diff = tree_diff(self, chk)
            if diff:
                raise AssertionError("回读树与内存树不一致:\n  " + "\n  ".join(diff))
        self.refresh_offsets()
        return len(data)

    # -- 偏移重算 ---------------------------------------------------------
    def refresh_offsets(self):
        """按当前序列化结果重算每个结点的 off/length（修改后调用）。"""
        dec = self.serialize()
        p = 27
        nrec = _u16(dec, 25)
        recs = []
        for _ in range(nrec):
            nl = dec[p]
            p += 1
            p += nl
            sz = _u32(dec, p)
            p += 4
            recs.append(sz)
        q = p
        for n, sz in zip(self.nodes, recs):
            _assign_offsets(dec, n, q)
            q += sz
        return self

    # -- 房间属性读写 -----------------------------------------------------
    @staticmethod
    def _parm(room):
        p = room.child("Parm")
        if p is None:
            raise KeyError("房间 %s 没有 Parm 子结点" % room.name)
        return p

    def _require_room(self, index):
        rooms = self.find_rooms()
        if not (-len(rooms) <= index < len(rooms)):
            raise IndexError("房间序号 %r 越界（共 %d 间）" % (index, len(rooms)))
        return rooms[index]

    @staticmethod
    def get_room_props(room):
        """解析房间属性（复用 room_fields.parse_room）。"""
        return rf.parse_room(Ldb.serialize_blob(room))

    @staticmethod
    def _leaf(room, prop):
        prop = rf.FIELD_MAP.get(prop, prop)
        parm = Ldb._parm(room)
        leaf = parm.child(prop)
        if leaf is None:
            raise KeyError("房间 %s 的 Parm 下没有属性 %s（可用: %s）" % (
                room.name, prop, [c.name for c in parm.children]))
        return leaf

    @staticmethod
    def _rewrite_cstring(old, text, mode="auto"):
        """在 payload/hdr 的 CString 槽里写入 text。

        返回 (new_bytes, info)。``old`` 形如 ``chars + NUL + 残留``。
        mode="auto"：能塞进原槽位就保持槽位长度（超出的残留从尾部截掉）；
                     塞不下则 payload 变长 = enc + NUL + 原残留。
        mode="grow"：payload = enc + NUL + 原残留（长度总是变）。
        """
        enc = text.encode("gbk") if isinstance(text, str) else bytes(text)
        if b"\x00" in enc:
            raise ValueError("字符串不能含 NUL: %r" % text)
        nul = old.find(b"\x00")
        if nul < 0:
            junk = b""
            min_size = len(enc) + 1
            new = enc + b"\x00" + junk
        else:
            junk = old[nul + 1:]
            min_size = len(enc) + 1
            if mode == "auto" and min_size <= len(old):
                new = enc + b"\x00" + old[min_size:]
            else:
                new = enc + b"\x00" + junk
        return new, {"old_size": len(old), "new_size": len(new),
                     "grew": len(new) > len(old)}

    def set_string_field(self, room_index, name, value, mode="auto"):
        """把第 room_index 间房（0 基）的字符串属性改成任意 GBK 长度。

        name 可用 FIELD_MAP 别名（"area"/"name"/"height"...）或属性名（"Area"...）。
        字符串变长时，serialize() 会自动同步 hdrLen / childLen / dataLen。
        name == "Name" 时同时改 Room blob header 里的名字副本（两处必须一致）。
        """
        room = self._require_room(room_index)
        prop = rf.FIELD_MAP.get(name, name)
        if prop not in rf.ROOM_STRING:
            raise TypeError("%s 不是字符串属性（double: %s；int: %s）" % (
                prop, sorted(rf.ROOM_DOUBLE), sorted(rf.ROOM_INT)))
        leaf = self._leaf(room, prop)
        old_hdr = leaf.hdr
        new_hdr, info = self._rewrite_cstring(old_hdr, value, mode)
        leaf.hdr = new_hdr
        info.update({"prop": prop, "room": room.name,
                     "old": rf._decode_str(old_hdr),
                     "new": value, "grew": info["grew"]})
        if prop == "Name":
            new_rh, rinfo = self._rewrite_cstring(room.hdr, value, mode)
            room.hdr = new_rh
            info["room_hdr_resized"] = rinfo["grew"]
        return info

    def set_double_field(self, room_index, name, value):
        """写 8 B double 属性（ColdTemp / RetWet / HeatTemp / HeatRelWet ...）。"""
        room = self._require_room(room_index)
        prop = rf.FIELD_MAP.get(name, name)
        if prop not in rf.ROOM_DOUBLE:
            raise TypeError("%s 不是 double 属性" % prop)
        leaf = self._leaf(room, prop)
        if len(leaf.hdr) != 8:
            raise ValueError("%s 的 payload 不是 8 B（实际 %d）" % (prop, len(leaf.hdr)))
        leaf.hdr = struct.pack("<d", float(value))
        return {"prop": prop, "room": room.name, "new": float(value)}

    def set_int_field(self, room_index, name, value):
        """写 4 B int32 属性（RoomType / SameCount / No ...）。"""
        room = self._require_room(room_index)
        prop = rf.FIELD_MAP.get(name, name)
        if prop not in rf.ROOM_INT:
            raise TypeError("%s 不是 int 属性" % prop)
        leaf = self._leaf(room, prop)
        if len(leaf.hdr) != 4:
            raise ValueError("%s 的 payload 不是 4 B（实际 %d）" % (prop, len(leaf.hdr)))
        leaf.hdr = struct.pack("<i", int(value))
        return {"prop": prop, "room": room.name, "new": int(value)}

    def set_room_params(self, room_index, **fields):
        """批量写房间参数：area=/name=/cold_temp=/cold_rh=/heat_temp=/
        heat_rel_wet=/length=/width=... （键名同 room_fields.FIELD_MAP）。"""
        out = []
        for k, v in fields.items():
            prop = rf.FIELD_MAP.get(k, k)
            if prop in rf.ROOM_DOUBLE:
                out.append(self.set_double_field(room_index, prop, v))
            elif prop in rf.ROOM_INT:
                out.append(self.set_int_field(room_index, prop, v))
            else:
                out.append(self.set_string_field(room_index, prop, v))
        return out

    # -- 克隆 / 删除房间 --------------------------------------------------
    @staticmethod
    def _clone_node(node, parent=None):
        c = Node(node.name, hdr=node.hdr,
                 children=[Ldb._clone_node(x) for x in node.children],
                 name_b=node.name_b, opaque_raw=node.opaque_raw)
        c.parent = parent
        return c

    def _floor_of(self, room):
        if room.parent is None:
            raise ValueError("房间 %s 没有父结点" % room.name)
        return room.parent

    def _set_key_name(self, node, new_name):
        node.name = new_name
        node.name_b = _name_bytes(new_name)

    @staticmethod
    def _bump_floor_item_num(floor, delta):
        """FloorN\\Parm\\ItemNum（int32，房间数）加减 delta。"""
        parm = floor.child("Parm")
        if parm is None:
            raise KeyError("楼层 %s 没有 Parm" % floor.name)
        leaf = parm.child("ItemNum")
        info = {"old": None, "new": None, "prop": "ItemNum", "floor": floor.name}
        if leaf is None or len(leaf.hdr) != 4:
            info["warning"] = "找不到 4 B 的 ItemNum，跳过计数同步"
            return info
        old = struct.unpack("<i", leaf.hdr)[0]
        new = old + delta
        leaf.hdr = struct.pack("<i", new)
        info.update({"old": old, "new": new})
        return info

    def clone_room(self, src_index=0, name=None, key=None, sync_item_num=True):
        """克隆第 src_index 间房，追加到同一楼层末尾。

        * 新 key 名默认 ``Room<max+1>``（同一楼层内唯一）；
        * 房间显示名（Parm\\Name + Room header 副本）默认 ``max(数字名)+1``，
          也可用 name= 显式指定；
        * 同时把 ``FloorN\\Parm\\ItemNum`` +1。
        返回新建的 Room 结点。
        """
        rooms = self.find_rooms()
        src = self._require_room(src_index)
        floor = self._floor_of(src)
        nums = [int(c.name[4:]) for c in floor.children
                if c.name.startswith("Room") and c.name[4:].isdigit()]
        new_key = key or ("Room%d" % (max(nums) + 1 if nums else 1))
        if floor.child(new_key) is not None:
            raise ValueError("楼层里已经有 key %s" % new_key)
        if name is None:
            disp = [int(v) for v in (rf.parse_room(self.serialize_blob(r))["name"]
                                     for r in rooms) if v and str(v).isdigit()]
            name = str(max(disp) + 1 if disp else 1001)
        clone = self._clone_node(src)
        self._set_key_name(clone, new_key)
        # 两处名字一起改（payload 与 Room header 的 CString）
        self._set_room_display_name(clone, str(name))
        # 插到楼层里最后一个 RoomN 之后
        last = max(i for i, c in enumerate(floor.children)
                   if c.name.startswith("Room") and c.name[4:].isdigit())
        floor.children.insert(last + 1, clone)
        clone.parent = floor
        info = {"key": new_key, "name": str(name), "source": src.name,
                "floor": floor.name,
                "item_num": self._bump_floor_item_num(floor, +1)
                if sync_item_num else None}
        return clone, info

    def _set_room_display_name(self, room, text):
        parm = self._parm(room)
        leaf = parm.child("Name")
        if leaf is None:
            raise KeyError("房间 %s 没有 Parm\\Name" % room.name)
        leaf.hdr, _ = self._rewrite_cstring(leaf.hdr, text, "auto")
        room.hdr, _ = self._rewrite_cstring(room.hdr, text, "auto")

    def del_room(self, index, renumber=True):
        """删除第 index 间房；同步 ItemNum -1；renumber 时把 key 重排为 Room1..N。

        注意：只重排 **目录 key 名**，不动房间显示名（Parm\\Name），
        以免改变用户看到的房间编号。返回被删房间的显示名。
        """
        rooms = self.find_rooms()
        room = self._require_room(index)
        floor = self._floor_of(room)
        disp = rf.parse_room(self.serialize_blob(room))["name"]
        floor.children.remove(room)
        room.parent = None
        info = {"deleted": disp, "key": room.name, "floor": floor.name,
                "item_num": self._bump_floor_item_num(floor, -1)}
        if renumber:
            live = [c for c in floor.children
                    if c.name.startswith("Room") and c.name[4:].isdigit()]
            for i, c in enumerate(live):
                self._set_key_name(c, "Room%d" % (i + 1))
        return info

    # -- 辅助 -------------------------------------------------------------
    def copy(self):
        ldb = Ldb(self.path, self.decoded, self.prefix,
                  [self._clone_node(n) for n in self.nodes])
        ldb.refresh_offsets()
        return ldb

    def dump(self, maxdepth=99, show_hdr=True):
        def d(n, depth):
            n.dump(depth, show_hdr)
            if depth < maxdepth:
                for c in n.children:
                    d(c, depth + 1)
        for n in self.nodes:
            d(n, 0)

    def __repr__(self):
        return "<Ldb %r nodes=%s rooms=%d>" % (
            self.path, [n.name for n in self.nodes], len(self.find_rooms()))


# --------------------------------------------------------------------------
# 偏移 / 结构校验
# --------------------------------------------------------------------------
def _assign_offsets(dec, node, off):
    node.off = off
    node.length = 2 + len(node.hdr) + 2 + sum(
        1 + len(c.name_b) + 4 + 0 for c in node.children) + sum(
        len(Ldb.serialize_blob(c)) for c in node.children)
    p = off + 2 + len(node.hdr) + 2
    data_start = p + sum(1 + len(c.name_b) + 4 for c in node.children)
    q = data_start
    for c in node.children:
        sz = len(Ldb.serialize_blob(c))
        _assign_offsets(dec, c, q)
        q += sz


def check_invariants(decoded):
    """检查一份（XOR 后）字节的结构自洽性，返回错误列表（空 = OK）。"""
    errs = []
    d = decoded
    try:
        if len(d) < 27:
            return ["文件长度 %d < 27" % len(d)]
        if d[:19] != MAGIC:
            return ["头部 magic 不匹配: %r" % d[:19]]
        nrec = _u16(d, 25)
        p = 27
        recs = []
        for _ in range(nrec):
            nl = d[p]
            p += 1
            if nl == 0:
                errs.append("顶层目录项名字长度为 0")
                return errs
            p += nl
            sz = _u32(d, p)
            p += 4
            recs.append(sz)
        if p + sum(recs) != len(d):
            errs.append("顶层: 目录尾 %d + ΣdataLen %d != 文件长 %d" % (
                p, sum(recs), len(d)))
        q = p
        for i, sz in enumerate(recs):
            errs += _check_blob(d, q, sz, "top[%d]" % i)
            q += sz
    except Exception as e:                     # noqa: BLE001
        errs.append("解析异常: %s: %s" % (type(e).__name__, e))
    return errs


def _check_blob(d, off, length, path):
    """递归校验一个 blob：hdrLen/nchild/childLen 与 blob 长度必须严格自洽。"""
    errs = []
    if length < 4:
        return ["%s: blob 长度 %d < 4" % (path, length)]
    hdr_len = _u16(d, off)
    p = off + 2 + hdr_len
    if p + 2 > off + length:
        return ["%s: hdrLen %d 超出 blob 长度 %d" % (path, hdr_len, length)]
    nchild = _u16(d, p)
    p += 2
    entries = []
    for k in range(nchild):
        if p + 1 > off + length:
            return errs + ["%s: 第 %d 个目录项越界" % (path, k)]
        nl = d[p]
        p += 1
        if nl == 0 or p + nl + 4 > off + length:
            return errs + ["%s: 第 %d 个目录项名字越界(len=%d)" % (path, k, nl)]
        p += nl
        sz = _u32(d, p)
        p += 4
        entries.append(sz)
    if p + sum(entries) != off + length:
        return errs + ["%s: 目录尾 %d + ΣchildLen %d != blob 尾 %d" % (
            path, p, sum(entries), off + length)]
    q = p
    for k, sz in enumerate(entries):
        errs += _check_blob(d, q, sz, "%s/child[%d]" % (path, k))
        q += sz
    return errs


def tree_diff(a, b):
    """两棵树（Ldb 或 Node）的结构差异列表；空 = 完全一致。"""
    errs = []

    def cmp(x, y, path):
        if x.name != y.name:
            errs.append("%s: 名字 %r != %r" % (path, x.name, y.name))
        if x.hdr != y.hdr:
            errs.append("%s: hdr 不同 (%d vs %d B)" % (path, len(x.hdr), len(y.hdr)))
        if (x.opaque_raw is None) != (y.opaque_raw is None):
            errs.append("%s: opaque 标记不同" % path)
        if len(x.children) != len(y.children):
            errs.append("%s: 子结点数 %d != %d" % (
                path, len(x.children), len(y.children)))
            return
        for i, (cx, cy) in enumerate(zip(x.children, y.children)):
            cmp(cx, cy, "%s/%s" % (path, cx.name))

    xs = a.nodes if isinstance(a, Ldb) else [a]
    ys = b.nodes if isinstance(b, Ldb) else [b]
    if len(xs) != len(ys):
        errs.append("顶层结点数 %d != %d" % (len(xs), len(ys)))
    else:
        for x, y in zip(xs, ys):
            cmp(x, y, x.name)
    return errs


def assert_valid(path_or_ldb, label=""):
    """断言一个 .ldb（路径或 Ldb）结构完全自洽且往返字节一致。"""
    ldb = load(path_or_ldb) if isinstance(path_or_ldb, str) else path_or_ldb
    dec = ldb.serialize()
    errs = check_invariants(dec)
    if errs:
        raise AssertionError("%s 结构不自洽:\n  %s" % (label, "\n  ".join(errs[:20])))
    return ldb


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------
def _main(argv):
    import sys
    if len(argv) < 3:
        print(__doc__)
        return 1
    cmd, path = argv[1], argv[2]
    ldb = load(path)
    if cmd == "dump":
        print("file=%s decoded=%d rooms=%d" % (path, len(ldb.decoded),
                                               len(ldb.find_rooms())))
        ldb.dump()
        return 0
    if cmd == "check":
        errs = check_invariants(ldb.serialize())
        rt = "字节往返一致" if ldb.serialize() == ldb.decoded else "字节往返不一致!"
        print("check %s: %s, %s" % (path, rt, "PASS" if not errs else "FAIL"))
        for e in errs[:50]:
            print("  -", e)
        return 0 if not errs else 2
    print("unknown command %r" % cmd)
    return 1


if __name__ == "__main__":
    import sys
    sys.exit(_main(sys.argv))
