#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
ac_rooms.py —— 从 DWG/DXF 平面图框选空调房间：拆房间、算面积、回写 DXF/DWG

用途
    用「栅格封洞法」把平面图拆成一间间房：墙线栅格化 → 门窗块补洞 → 膨胀封缝
    → 连通域拆房 → 房间名文字归类 → 按墙中线算面积 → 矩形化 → 粗线回写。
    产出 ac_rooms.json、rooms_final.json、预览 PNG 和回写图（有 CAD 时含 DWG）。

用法
    python ac_rooms.py 图纸.dxf --out 输出目录
    python ac_rooms.py 图纸.dwg --out 输出目录 --exclude "茶水,卫,储藏" --rect-threshold 0.93
    python ac_rooms.py 图纸.dwg --out 输出目录 --override override.json

    图纸是 DWG 时，需要环境变量 NTFHJS_ACAD 指向 accoreconsole.exe：
        set NTFHJS_ACAD=<AutoCAD 安装目录>\accoreconsole.exe
    只给 DXF 时不需要 CAD，也只输出 DXF（不生成 DWG）。

产出（都在 --out 目录）
    ac_rooms.json        全部房间：编号/名称/面积/尺寸/矩形度/顶点 pts
    rooms_final.json     最终房间顶点（已含 --override 结果），下游脚本的标准输入
    ac_rooms_preview.png 白底灰墙 + 红框 + 编号，用来肉眼验收
    空调房间框.dxf       回写图（有 CAD 时另有 .dwg 2018/2013 双版本）

退出码
    0  正常
    1  输入有问题（文件不存在、DXF 读不了、WALL 层没有几何、JSON 坏了……）
    2  环境缺失（缺 ezdxf/shapely/cv2/numpy、DWG 输入但没有可用 CAD）
    3  结果校验不通过（没识别到房间、rooms_final.json 回读不合法）
"""
from __future__ import annotations

import argparse
import atexit
import io
import json
import math
import os
import re
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile

# 缺库属于「环境缺失」，直接退出码 2，不要甩 ImportError 栈
try:
    import numpy as np
    import cv2
    import ezdxf
    from ezdxf import bbox as ezb
    from ezdxf.enums import TextEntityAlignment
    from shapely.geometry import Polygon, box, MultiPolygon
    from shapely.ops import unary_union
except ImportError as _exc:                       # pragma: no cover
    sys.stderr.write(
        "环境缺失: 缺少依赖库（{}）\n"
        "需要 ezdxf / shapely / opencv-python-headless / numpy，"
        "用 pip install ezdxf shapely opencv-python-headless numpy 装。\n".format(_exc))
    raise SystemExit(2)

VERSION = "1.1.0"

# ────────────────────────── 参数默认值 ──────────────────────────
S          = 30.0     # 栅格 mm/px
R          = 20       # 兜底膨胀 px (=600mm)
HALF_WALL  = 125.0    # 墙半厚 mm
MIN_PX     = 800      # 最小连通域 px (~0.72 m2)
FILL       = 400      # 闭运算去小刺 mm
SHAVE      = 400      # 削墙垛 mm
RECT_TH    = 0.93     # 矩形化阈值
LINE_W     = 120.0    # 框线宽 mm
TXT_H      = 700      # 编号字高
DEFAULT_EXCLUDE = "茶水,卫,储藏,杂物,机房,走道,过道,走廊,扶梯,侯梯,前室,弱电,IT,井,电梯,楼梯,库,厕,浴"
WALL_LAYERS_DEFAULT = "WALL,CURTWALL,COLUMN,RAIL,STAIR,EVTR"
OPEN_LAYERS_DEFAULT = "WINDOW,DOOR,DOOR_FIRE,WDoor"
OPEN_BLOCK_KEYS = ("$WINLIB", "$DorLib", "$TDoor", "WIN", "DOOR")

# 房间名图层：ac_rooms.py 与 envelope_lines.py 共用这一份常量，别再各写各的。
# （旧版 ac_rooms 认 ROOM/TEXT_ROOM 不认 GR-text，envelope 反过来，同一张图两边结果不一致）
NAME_LAYERS_DEFAULT = "w文字,房间名,ROOM,TEXT_ROOM,PUB_TEXT,GR-text"

# AutoCAD 控制台只认环境变量，不写死开发机路径
ACAD_ENV = "NTFHJS_ACAD"


# ══════════════════════════ 统一错误 / 入口 ══════════════════════════
class ScriptError(Exception):
    """带退出码的脚本错误：消息是中文，直接给用户看。"""
    code = 1


class InputError(ScriptError):
    """输入有问题。"""
    code = 1


class EnvError(ScriptError):
    """环境缺失（缺库 / 缺 CAD / DWG 服务不可用）。"""
    code = 2


class ResultError(ScriptError):
    """结果校验不通过。"""
    code = 3


def init_stdio() -> None:
    """GBK 控制台下中文报错会因不可编码字符崩掉，errors="replace" 保证只丢字符不崩。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def run_main(fn) -> int:
    """统一入口：异常一律翻成「中文一行 + 退出码」，不把 Python 栈糊给用户。

    调试时设 NTFHJS_DEBUG=1 可以保留原始栈。
    """
    init_stdio()
    try:
        return int(fn() or 0)
    except ScriptError as exc:
        sys.stderr.write("错误: {}\n".format(exc))
        return exc.code
    except KeyboardInterrupt:
        sys.stderr.write("已中断\n")
        return 1
    except SystemExit:
        raise
    except Exception as exc:                      # noqa: BLE001 - 兜底，避免裸栈
        if os.environ.get("NTFHJS_DEBUG"):
            raise
        sys.stderr.write("未预期的错误: {}: {}\n".format(type(exc).__name__, exc))
        return 1


class _ArgParser(argparse.ArgumentParser):
    """argparse 默认参数错误退出码是 2，会和「环境缺失」撞车，这里统一改成 1。"""

    def error(self, message):
        self.print_usage(sys.stderr)
        sys.stderr.write("参数错误: {}（用 --help 看用法）\n".format(message))
        raise SystemExit(1)


def _split_csv(text: str) -> tuple:
    return tuple(x.strip() for x in (text or "").split(",") if x.strip())


_MTEXT_CODE = re.compile(r"\\[A-Za-z][^;\\]*;|\\.|[{}]")


def _plain_text(raw: str) -> str:
    """MTEXT 的格式码（\\P 换行、\\A1; 对齐、{...} 分组）不是房间名，必须去掉。

    旧版把 e.text 原样当房间名，结果「1F-01\\P办公」这类文字永远匹配不上排除词。
    """
    if not raw:
        return ""
    t = str(raw).replace("\\P", " ").replace("\\~", " ")
    t = _MTEXT_CODE.sub("", t).replace("%%d", "°").replace("%%c", "Ø")
    return re.sub(r"\s+", " ", t).strip()


# ══════════════════════════ CAD 调用（探测统一交给 cad_env） ══════════════════════════
_CAD_ENV = None


def _cad_env():
    """兄弟技能 read-cad-drawing/tools 里的探测层；找不到就退回「只认环境变量」。"""
    global _CAD_ENV
    if _CAD_ENV is not None:
        return _CAD_ENV or None
    try:                                          # 两个工具目录都在 sys.path 时（技能整体同步后）
        import cad_env as mod
        _CAD_ENV = mod
        return mod
    except ImportError:
        pass
    here = Path(__file__).resolve().parent
    for cand in (here.parent.parent / "read-cad-drawing" / "tools",
                 here.parent / "read-cad-drawing" / "tools"):
        if (cand / "cad_env.py").is_file():
            sys.path.insert(0, str(cand))
            try:
                import cad_env as mod
                _CAD_ENV = mod
                return mod
            except ImportError:
                break
    _CAD_ENV = False
    return None


def acad_exe(config=None):
    """accoreconsole.exe：配置 → NTFHJS_ACAD → 注册表 → 常见目录 → PATH。

    找不到返回 None；显式配了却不存在抛 EnvError（配错了要让人知道）。
    """
    mod = _cad_env()
    if mod is None:                               # 退化：老行为，只认环境变量
        raw = os.environ.get(ACAD_ENV, "").strip().strip('"')
        if not raw:
            return None
        if not os.path.isfile(raw):
            raise EnvError("环境变量 {} 指向的文件不存在：{}".format(ACAD_ENV, raw))
        return raw
    try:
        info = mod.find_acad(config=config, strict=True)
    except mod.EnvError as exc:
        raise EnvError(str(exc))
    return info.path if info.found else None


def _acad_or_none(config=None):
    """可选 CAD：没配就返回 None（只交 DXF），配错了打个警告继续。"""
    try:
        return acad_exe(config)
    except EnvError as exc:
        sys.stderr.write("警告: {}（跳过 DWG，只交 DXF）\n".format(exc))
        return None


def dwg_to_dxf(src: str, work: str, config=None, timeout: float = 600) -> str:
    """DWG → DXF（复制成 ASCII 名执行；中文路径 CAD 不认）。"""
    if src.lower().endswith(".dxf"):
        return src
    mod = _cad_env()
    acad = acad_exe(config)
    if not acad:
        if mod is not None:
            raise EnvError(mod.acad_help_text(mod.find_acad(config=config, strict=False)))
        raise EnvError(
            "输入是 DWG，但没有可用的 AutoCAD：请设置环境变量 NTFHJS_ACAD 指向 "
            "accoreconsole.exe，或先用 CAD 把图纸另存为 DXF 再跑。")
    dxf = Path(work) / "base.dxf"
    if mod is not None:
        rc, output = mod.run_accore(
            acad, src, work,
            ['_.DXFOUT', '"{}"'.format(dxf.as_posix()), '16'],
            timeout=timeout)
        if not dxf.is_file():
            raise EnvError("DWG 转 DXF 失败：" + mod.classify_acad_failure(output, rc))
        return str(dxf)
    # 退化路径（没有 cad_env 时的老实现）
    ascii_src = os.path.join(work, "src.dwg")
    shutil.copy2(src, ascii_src)
    scr = os.path.join(work, "dxfout.scr")
    io.open(scr, "w", encoding="ascii", errors="replace").write(
        _restore_scr('_.DXFOUT\n{}\n16'.format(dxf.as_posix())))
    proc = subprocess.run([acad, "/i", ascii_src, "/s", scr],
                          capture_output=True, text=True, errors="replace")
    if not dxf.is_file():
        raise EnvError("AutoCAD DXFOUT 失败（退出码 {}）：确认图纸能正常打开，"
                       "并核对 NTFHJS_ACAD。".format(proc.returncode))
    return str(dxf)


def _restore_scr(body: str) -> str:
    """把命令包进「存 FILEDIA/CMDDIA → 置 0 → 执行 → 还原 → quit」。

    accoreconsole 与桌面 AutoCAD 共用用户配置，改过的系统变量退出时会写回
    注册表；不还原的话用户下一次打开图纸就没有文件对话框。
    """
    return ('(setq __ntf_fd (getvar "FILEDIA"))\n(setq __ntf_cd (getvar "CMDDIA"))\n'
            '(setvar "FILEDIA" 0)\n(setvar "CMDDIA" 0)\n' + body +
            '\n(setvar "FILEDIA" __ntf_fd)\n(setvar "CMDDIA" __ntf_cd)\nquit\n')


PROXY_ENT_TYPES = ("ACAD_PROXY_ENTITY",)
PROXY_OBJ_TYPES = ("ACAD_PROXY_OBJECT", "ACAD_PROXY_ENTITY")


def strip_proxy_entities(dxf_path: str) -> dict:
    """
    删掉 DXF 里的天正/鸿业代理对象。

    为什么必须清：ezdxf 写出的 DXF 会带着读进来时的代理对象，accoreconsole 的
    SAVEAS 一读到它们就从那一行中断（ErrorStatus=53），DWG 根本存不出来
    （佛山演练报告里的 P1 就是这个）。清完再存，AutoCAD 打开也不会再弹
    「图形包含代理对象」。
    """
    info = {"entities": 0, "objects": 0, "ok": True, "error": ""}
    try:
        import ezdxf
    except ImportError:
        info["ok"] = False
        info["error"] = "缺 ezdxf，无法清理代理对象"
        return info
    try:
        doc = ezdxf.readfile(dxf_path)
    except Exception as exc:  # noqa: BLE001 - ezdxf 的异常类型很杂
        info["ok"] = False
        info["error"] = "读 DXF 失败：{}".format(exc)
        return info

    def _kill(container) -> int:
        n = 0
        try:
            targets = [e for e in container if e.dxftype() in PROXY_ENT_TYPES]
        except Exception:  # noqa: BLE001
            return 0
        for ent in targets:
            try:
                container.delete_entity(ent)
                n += 1
            except Exception:  # noqa: BLE001
                continue
        return n

    info["entities"] += _kill(doc.modelspace())
    try:
        for blk in doc.blocks:
            nm = blk.name.lower()
            if nm.startswith("*model_space") or nm.startswith("*paper_space"):
                continue
            info["entities"] += _kill(blk)
    except Exception:  # noqa: BLE001
        pass

    objs = getattr(doc, "objects", None)
    if objs is not None:
        for obj in list(objs):
            try:
                if obj.dxftype() not in PROXY_OBJ_TYPES:
                    continue
                try:
                    objs.delete_entity(obj)
                except Exception:  # noqa: BLE001
                    objs.remove(obj)
                info["objects"] += 1
            except Exception:  # noqa: BLE001
                continue

    if info["entities"] or info["objects"]:
        try:
            doc.saveas(dxf_path)
        except Exception as exc:  # noqa: BLE001
            info["ok"] = False
            info["error"] = "清理后保存失败：{}".format(exc)
    return info


def box_only_dxf(path: str, keep, layer_box: str, layer_num: str,
                  style: str = "STANDARD", width: float = LINE_W) -> str:
    """
    只把「框线 + 编号」写成一张干净的小 DXF。

    用途：原图里若带天正/鸿业代理对象或其它外来数据，整图另存 DWG 常常失败
    （SAVEAS 出的文件 AutoCAD 打不开）。这时退一步交付只含结果的独立 DWG，
    用户把它叠在/参照进自己的图上一样能用。
    """
    import ezdxf
    d = ezdxf.new("R2013", setup=True)
    m = d.modelspace()
    d.layers.add(layer_box, color=1).dxf.lineweight = 60
    d.layers.add(layer_num, color=2).dxf.lineweight = 25
    # 原图的文字样式（常是天正/鸿业的 _TCH_DIM 之类）在新图里不存在，
    # 留着就是悬空引用 → AutoCAD 打开/另存会报 ErrorStatus=53
    if style not in d.styles:
        style = "Standard"
    for c in keep:
        pts = [tuple(p) for p in c["rect"].exterior.coords]
        pl = m.add_lwpolyline(pts, close=True, dxfattribs={"layer": layer_box, "color": 1})
        pl.dxf.const_width = width
        p0 = c["rect"].representative_point()
        m.add_text(c["id"], height=TXT_H,
                   dxfattribs={"layer": layer_num, "color": 2, "style": style}
                   ).set_placement((p0.x, p0.y), align=TextEntityAlignment.MIDDLE_CENTER)
    d.saveas(path)
    return path


def dxf_to_dwg(dxf: str, work: str, ver: str = "2018", acad: str | None = None,
               config=None, timeout: float = 600, strip_proxy: bool = True,
               expected_entities: int | None = None):
    """DXF → DWG。**失败一律抛 EnvError**，不再静默返回 None。

    交付要求：框选图 / 围护图必须给用户 .dwg，所以这里要做三步复验：
    清代理对象 → SAVEAS → 读文件头 + 让 AutoCAD 重新打开数实体。
    """
    if acad is None:
        try:
            acad = acad_exe(config)
        except EnvError as exc:
            raise EnvError(
                "{}\n框选图/围护图必须交付 DWG：请先装 AutoCAD，或手工把 DXF 另存为 DWG。\n"
                "自查：python tools\\dwg_dump.py --diagnose".format(exc))

    if strip_proxy:
        info = strip_proxy_entities(dxf)
        if info["ok"] and (info["entities"] or info["objects"]):
            print("清理天正/鸿业代理对象：实体 {} 个、对象 {} 个".format(
                info["entities"], info["objects"]))
        elif not info["ok"]:
            sys.stderr.write("警告: 代理对象清理失败（{}），继续尝试另存\n".format(info["error"]))

    mod = _cad_env()
    base = Path(work) / "out_{}".format(ver)
    path = base.with_suffix(".dwg")
    if path.exists():
        try:
            path.unlink()
        except OSError:
            pass

    rc = None
    output = ""
    if mod is not None:
        # PROXYGRAPHICS=0：别把代理对象的图形缓存再带进 DWG（会撑大体积、还可能打不开）
        rc, output = mod.run_accore(acad, dxf, work,
                                    ['(setvar "PROXYGRAPHICS" 0)',
                                     '_.SAVEAS', ver, '"{}"'.format(base.as_posix())],
                                    timeout=timeout)
    else:
        ascii_dxf = os.path.join(work, "src_{}.dxf".format(ver))
        shutil.copy2(dxf, ascii_dxf)
        scr = os.path.join(work, "saveas_{}.scr".format(ver))
        io.open(scr, "w", encoding="ascii", errors="replace").write(
            _restore_scr('_.SAVEAS\n{}\n{}'.format(ver, base.as_posix())))
        proc = subprocess.run([acad, "/i", ascii_dxf, "/s", scr], capture_output=True)
        rc = proc.returncode
        output = (proc.stdout or b"").decode("gbk", "replace")

    if not path.is_file() or path.stat().st_size == 0:
        why = ""
        if mod is not None:
            why = mod.classify_acad_failure(output, rc)
        raise EnvError(
            "DWG 生成失败（{} 版）：{}\n"
            "常见原因：图里残留天正/鸿业代理对象、图纸版本过新、缺字体。".format(
                ver, why or "SAVEAS 没有产出文件"))

    if mod is not None:
        header = mod.dwg_header(path)
        if not header.startswith("AC10"):
            raise EnvError("产出的不是有效 DWG（文件头 {!r}）：{}".format(header, path))
        n = mod.count_entities(acad, path, work, timeout=max(180.0, timeout))
        if n is None:                      # 大图第一次可能超时，放宽一倍再试一次
            n = mod.count_entities(acad, path, work, timeout=max(360.0, timeout * 2))
        if n is None:
            raise EnvError("DWG 已写出但 AutoCAD 打不开，文件不可交付：{}".format(path))
        if n <= 0:
            raise EnvError("DWG 能打开但图里没有实体，文件不可交付：{}".format(path))
        if expected_entities and n < expected_entities * 0.8:
            raise EnvError("DWG 只有 {} 个实体，少于应有的 {}，文件不可交付（多半被代理对象带崩）"
                           .format(n, expected_entities))
        print("DWG 复验通过：{}（{}，实体 {} 个）".format(path.name, header, n))
    return str(path)


# ══════════════════════════ 房间 JSON 读写 ══════════════════════════
_META_KEYS = {"version", "kind", "generator", "source", "schema",
              "plan", "patched", "total_area", "rooms"}


def _parse_points(raw, key: str) -> list:
    """校验并规整顶点数组，任何毛病都翻成中文 InputError。"""
    if not isinstance(raw, (list, tuple)):
        raise InputError("房间 {} 的顶点不是数组（拿到 {}）".format(key, type(raw).__name__))
    pts = []
    for i, p in enumerate(raw):
        if not isinstance(p, (list, tuple)) or len(p) < 2:
            raise InputError("房间 {} 的第 {} 个顶点不是 [x, y]：{!r}".format(key, i + 1, p))
        x, y = p[0], p[1]
        if isinstance(x, bool) or isinstance(y, bool) \
                or not isinstance(x, (int, float)) or not isinstance(y, (int, float)):
            raise InputError("房间 {} 的第 {} 个顶点坐标不是数字：{!r}".format(key, i + 1, p))
        if not (math.isfinite(x) and math.isfinite(y)) or abs(x) > 1e9 or abs(y) > 1e9:
            raise InputError("房间 {} 的第 {} 个顶点坐标超出合理范围：{!r}".format(key, i + 1, p))
        pts.append((float(x), float(y)))
    if len(pts) < 3:
        raise InputError("房间 {} 只有 {} 个顶点，至少 3 个".format(key, len(pts)))
    return pts


def _check_polygon(pts, key: str) -> None:
    """顶点必须能围出一块真面积（自交的先 buffer(0) 修）。"""
    P = Polygon(pts)
    if not P.is_valid:
        P = P.buffer(0)
    if P.is_empty or P.area <= 0:
        raise InputError("房间 {} 的顶点围不出有效多边形（面积 {:.3f}）".format(key, P.area))


def load_rooms(path: str) -> dict:
    """读取房间顶点，兼容两种结构，返回 {编号: [(x, y), ...]}（按编号排序）。

    结构 A（ac_rooms.json / rooms_final.json）：
        {"rooms": [{"id": "AC-01", "pts": [[x, y], ...]}, ...]}
        也容忍顶点字段叫 vertices / polygon / exterior。
    结构 B（人工编辑的简表，--override 也是它）：
        {"AC-01": [[x, y], ...], ...}

    文件不存在、JSON 语法坏、结构不认识、顶点不够/不是数字、围不出面积，
    全部抛 InputError（中文原因 + 退出码 1），绝不把 KeyError/TypeError 抛给用户。
    """
    p = os.path.abspath(path)
    if not os.path.isfile(p):
        raise InputError("找不到房间 JSON：{}".format(p))
    try:
        with io.open(p, encoding="utf-8-sig") as f:
            raw = json.load(f)
    except json.JSONDecodeError as exc:
        raise InputError("房间 JSON 解析失败：{}（第 {} 行第 {} 列：{}）".format(
            p, exc.lineno, exc.colno, exc.msg))
    except OSError as exc:
        raise InputError("读不了房间 JSON：{}（{}）".format(p, exc))

    if not isinstance(raw, dict):
        raise InputError("房间 JSON 顶层必须是对象 {{}}，拿到的是 {}".format(
            type(raw).__name__))

    rooms = {}
    if isinstance(raw.get("rooms"), list):                 # 结构 A
        for i, item in enumerate(raw["rooms"]):
            if not isinstance(item, dict):
                raise InputError("rooms[{}] 必须是对象，拿到的是 {}".format(
                    i, type(item).__name__))
            key = item.get("id") or item.get("name") or "AC-{:02d}".format(i + 1)
            key = str(key)
            pts_raw = None
            for field in ("pts", "vertices", "polygon", "exterior"):
                if field in item:
                    pts_raw = item[field]
                    break
            if pts_raw is None:
                raise InputError("rooms[{}]（{}）没有顶点字段 pts；"
                                 "旧版 ac_rooms.json 不含顶点，请用 1.1.0 重跑 ac_rooms.py".format(i, key))
            pts = _parse_points(pts_raw, key)
            _check_polygon(pts, key)
            rooms[key] = pts
        if not rooms:
            raise InputError("房间 JSON 的 rooms 是空数组，没有可画的房间：{}".format(p))
    else:                                                  # 结构 B
        for key, value in raw.items():
            if key in _META_KEYS:
                continue
            pts = _parse_points(value, key)
            _check_polygon(pts, key)
            rooms[str(key)] = pts
        if not rooms:
            raise InputError("房间 JSON 里没有任何房间（空对象）：{}".format(p))

    return {k: rooms[k] for k in sorted(rooms)}


def _poly_pts(Q: Polygon) -> list:
    """Polygon → 顶点数组（去掉闭合重复点，毫米留一位小数）。"""
    return [[round(float(x), 1), round(float(y), 1)] for x, y in list(Q.exterior.coords)[:-1]]


# ══════════════════════════ 平面范围 ══════════════════════════
def _dominant_x(xs, gap: float = 5000.0, keep_frac: float = 0.10):
    """按 x 方向大间隙聚类，保留点数 ≥ keep_frac 的若干段并返回包络 [lo, hi]。

    施工图模型空间常同时摆着平面图、防火分区示意图、总说明表，
    不能直接拿全图 bbox 当平面范围。
    旧版只留「点数最多的一段」：6 m 以下的小开间单独成段时点数很少，
    会被整段丢掉（实测会议室A 整间消失）。现在只要某段点数 ≥ 总数的 10%
    就参与包络——既切得掉旁挂的表格，又不会把真平面里的小开间切出去。
    """
    v = np.sort(np.asarray(xs, float))
    if v.size == 0:
        return None
    if v.size < 2:
        return float(v[0]), float(v[0])
    idx = np.where(np.diff(v) > gap)[0]
    segs = np.split(v, idx + 1)
    need = max(1, int(math.ceil(v.size * keep_frac)))
    kept = [s for s in segs if len(s) >= need] or [max(segs, key=len)]
    return float(kept[0][0]), float(kept[-1][-1])


def plan_bbox(msp, wall_layers, pad: float = 1500):
    """WALL 层几何的包围盒（先按 x 大间隙切掉旁挂图纸，再外扩 pad）。"""
    xs, ys = [], []
    for e in msp:
        if e.dxf.layer not in wall_layers:
            continue
        t = e.dxftype()
        try:
            if t == "LINE":
                xs += [e.dxf.start[0], e.dxf.end[0]]
                ys += [e.dxf.start[1], e.dxf.end[1]]
            elif t == "LWPOLYLINE":
                for p in e.get_points("xy"):
                    xs.append(p[0]); ys.append(p[1])
            # INSERT 不参与定范围：块定义基点常把 bbox 带到很远的地方
        except Exception:
            pass
    if not xs:
        raise InputError("WALL 层没有任何几何（--wall-layers={}），"
                         "检查图层名或图纸是否为空".format(",".join(wall_layers)))
    # 先在 x 方向切掉旁挂的示意图/表格，再用剩下的点求 y 范围
    dom = _dominant_x(xs)
    if dom:
        lo, hi = dom
        keep = [(x, y) for x, y in zip(xs, ys) if lo - 100 <= x <= hi + 100]
        if len(keep) > 0.5 * len(xs):
            xs = [q[0] for q in keep]
            ys = [q[1] for q in keep]
    return (min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad)


# ══════════════════════════ 命令行 ══════════════════════════
def build_parser() -> argparse.ArgumentParser:
    ap = _ArgParser(
        prog="ac_rooms.py",
        description="从 DWG/DXF 平面图框选空调房间：栅格封洞拆房 → 文字命名 → "
                    "按墙中线算面积 → 矩形化 → 粗线回写 DXF/DWG。",
        epilog="退出码：0 正常 / 1 输入有问题 / 2 环境缺失 / 3 结果校验不通过。\n"
               "DWG 输入需要环境变量 NTFHJS_ACAD 指向 accoreconsole.exe；DXF 输入不需要。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("dwg", help="图纸文件（.dwg 或 .dxf）")
    ap.add_argument("--out", default=".", help="输出目录，默认当前目录（不存在自动建）")
    ap.add_argument("--wall-layers", default=WALL_LAYERS_DEFAULT,
                    help="墙/柱图层，逗号分隔（默认 %(default)s）")
    ap.add_argument("--open-layers", default=OPEN_LAYERS_DEFAULT,
                    help="门窗图层，逗号分隔（默认 %(default)s）")
    ap.add_argument("--name-layers", default=NAME_LAYERS_DEFAULT,
                    help="房间名文字所在图层，逗号分隔（默认 %(default)s）")
    ap.add_argument("--exclude", default=DEFAULT_EXCLUDE,
                    help="非空调关键字，逗号分隔（默认 %(default)s）")
    ap.add_argument("--pending-min-area", type=float, default=2.0,
                    help="无房间名、面积 ≥ 此值（m²）的连通域进「待确认」清单，不静默丢弃（默认 %(default)s）")
    ap.add_argument("--rect-threshold", type=float, default=RECT_TH,
                    help="矩形化阈值，fill_ratio ≥ 此值直接换成外接矩形（默认 %(default)s）")
    ap.add_argument("--line-width", type=float, default=LINE_W,
                    help="框线宽 mm（默认 %(default)s）")
    ap.add_argument("--layer-box", default="空调房间框", help="框线图层名（默认 %(default)s）")
    ap.add_argument("--layer-num", default="空调房间编号",
                    help="编号图层名（默认 %(default)s）")
    ap.add_argument("--override", default=None,
                    help='人工纠偏 JSON，形如 {"AC-02": [[x,y],[x,y],...]}，按编号覆盖顶点')
    ap.add_argument("--allow-dxf", action="store_true",
                    help="没有 AutoCAD 时只交 DXF（默认不允许：框选图必须交 .dwg）")
    ap.add_argument("--unit-scale", type=float, default=None,
                    help="1 个图形单位等于多少 mm（米制图纸给 1000；缺省自动判断）")
    ap.add_argument("--keep-proxy", action="store_true",
                    help="回写前不清天正/鸿业代理对象（默认清，清了才存得出 DWG）")
    return ap


def main() -> int:
    init_stdio()
    args = build_parser().parse_args()

    src = os.path.abspath(args.dwg)
    if not os.path.isfile(src):
        raise InputError("找不到图纸：{}".format(src))

    out = os.path.abspath(args.out)
    try:
        os.makedirs(out, exist_ok=True)
    except OSError as exc:
        raise InputError("建不了输出目录 {}：{}".format(out, exc))

    wall_layers = _split_csv(args.wall_layers)
    open_layers = _split_csv(args.open_layers)
    name_layers = _split_csv(args.name_layers)
    excl = _split_csv(args.exclude)
    if not wall_layers:
        raise InputError("--wall-layers 不能为空")
    if not name_layers:
        raise InputError("--name-layers 不能为空")

    work = tempfile.mkdtemp(prefix="acrooms_")   # ASCII 临时目录，避免中文路径进 scr
    atexit.register(shutil.rmtree, work, True)   # 退出即清，别在 %TEMP% 里攒 acrooms_* 垃圾

    # 1. DXF
    dxf = dwg_to_dxf(src, work)
    try:
        doc = ezdxf.readfile(dxf)
    except (IOError, OSError) as exc:
        raise InputError("DXF 读不了：{}（{}）".format(dxf, exc))
    except Exception as exc:                     # ezdxf.DXFStructureError 等
        raise InputError("DXF 结构不对：{}（{}）".format(dxf, exc))
    msp = doc.modelspace()
    print("DXF:", dxf)

    # 2. 平面范围
    XMIN, YMIN, XMAX, YMAX = plan_bbox(msp, wall_layers)
    span = max(XMAX - XMIN, YMAX - YMIN)
    # 单位：S 是「mm/px」写死的（30 mm/px 栅格）。图纸若按米画（DWG 单位=m），
    # 直接除以 S 会得到个位数像素 → 误报「没有可用墙线」。这里统一折算成 mm。
    if args.unit_scale is None:
        unit_scale = 1000.0 if 0 < span < 2000 else 1.0
        if unit_scale != 1.0:
            print("图形跨度 {:.3g} 个图形单位，疑似米制图纸，按 1 单位 = 1000 mm 栅格化"
                  "（不对请用 --unit-scale 指定）".format(span))
    else:
        unit_scale = float(args.unit_scale)
    if unit_scale <= 0:
        raise InputError("--unit-scale 必须大于 0")
    SU = S / unit_scale                       # 每个像素占多少图形单位
    W = int(round((XMAX - XMIN) / SU)); H = int(round((YMAX - YMIN) / SU))
    if W < 10 or H < 10:
        raise InputError(
            "平面范围只有 {}x{} px，图纸里可能没有可用墙线（图层 {}）".format(W, H, ",".join(wall_layers)))
    print("平面范围: ({:.0f},{:.0f}) - ({:.0f},{:.0f})  栅格 {}x{}".format(
        XMIN, YMIN, XMAX, YMAX, W, H))
    tp = lambda x, y: (int(round((x - XMIN) / SU)), int(round((YMAX - y) / SU)))
    world = lambda px, py: (XMIN + px * SU, YMAX - py * SU)
    world_mm = lambda px, py: (round((XMIN + px * SU) * unit_scale),
                               round((YMAX - py * SU) * unit_scale))

    # 3. 栅格化墙 + 柱填实
    mask = np.zeros((H, W), np.uint8)
    for e in msp:
        lay = e.dxf.layer
        if lay not in wall_layers:
            continue
        t = e.dxftype()
        try:
            if t == "LINE":
                cv2.line(mask, tp(e.dxf.start[0], e.dxf.start[1]),
                         tp(e.dxf.end[0], e.dxf.end[1]), 255, 2)
            elif t == "LWPOLYLINE":
                pts = [tp(p[0], p[1]) for p in e.get_points("xy")]
                for i in range(len(pts) - 1):
                    cv2.line(mask, pts[i], pts[i + 1], 255, 2)
                if e.closed and len(pts) > 2:
                    cv2.line(mask, pts[-1], pts[0], 255, 2)
            elif t == "CIRCLE":
                cv2.circle(mask, tp(e.dxf.center[0], e.dxf.center[1]),
                           max(int(e.dxf.radius / SU), 1), 255, 2)
            elif t == "INSERT" and lay == "COLUMN":
                bb = ezb.extents([e], fast=True)
                cv2.rectangle(mask, tp(bb.extmin.x, bb.extmax.y),
                              tp(bb.extmax.x, bb.extmin.y), 255, -1)
        except Exception:
            pass

    # 4. 门窗块精确补线
    patched = 0
    for e in msp:
        if e.dxftype() != "INSERT":
            continue
        nm = (e.dxf.name or "").upper()
        if not (e.dxf.layer in open_layers or any(k.upper() in nm for k in OPEN_BLOCK_KEYS)):
            continue
        p = e.dxf.insert
        if not (XMIN <= p[0] <= XMAX and YMIN <= p[1] <= YMAX):
            continue
        try:
            bb = ezb.extents([e], fast=True)
        except Exception:
            continue
        w, h = bb.size.x, bb.size.y
        if max(w, h) < 300:
            continue
        a, b = tp(bb.extmin.x, bb.extmax.y), tp(bb.extmax.x, bb.extmin.y)
        if w >= h:
            y = (a[1] + b[1]) // 2
            cv2.line(mask, (a[0], y), (b[0], y), 255, 10)
        else:
            x = (a[0] + b[0]) // 2
            cv2.line(mask, (x, a[1]), (x, b[1]), 255, 10)
        patched += 1

    # 5. 膨胀 + 连通域
    sealed = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_RECT, (R * 2 + 1, R * 2 + 1)))
    free = (sealed == 0).astype(np.uint8)
    nlab, labels, stats, _ = cv2.connectedComponentsWithStats(free, connectivity=4)

    names = []
    for e in msp:
        if e.dxftype() not in ("TEXT", "MTEXT") or e.dxf.layer not in name_layers:
            continue
        p = e.dxf.insert
        if not (XMIN <= p[0] <= XMAX and YMIN <= p[1] <= YMAX):
            continue
        raw = e.dxf.text if e.dxftype() == "TEXT" else e.text
        t = _plain_text(raw)
        if not t:
            continue
        # 文字包围盒：靠「插入点命中」会把跨墙/贴边的房间名丢给隔壁，改按盒重叠面积判
        try:
            bb = ezb.extents([e], fast=True)
            ta = tp(bb.extmin.x, bb.extmax.y)
            tb = tp(bb.extmax.x, bb.extmin.y)
        except Exception:
            ta = tb = tp(p[0], p[1])
        names.append((t, float(p[0]), float(p[1]), ta, tb))

    cells = []
    discarded = []
    for i in range(1, nlab):
        x, y, w, h, area = stats[i]
        if area < MIN_PX:
            # 丢掉的连通域也要报出来：低于阈值的可能是真房间（小卫生间），
            # 旧版一声不响丢掉，用户只能看到「少了一间」却不知道丢在哪。
            discarded.append(dict(area_px=int(area), bbox=[
                world_mm(x, y + h)[0], world_mm(x, y + h)[1],
                world_mm(x + w, y)[0], world_mm(x + w, y)[1]]))
            continue
        m = (labels[y:y + h, x:x + w] == i).astype(np.uint8)
        cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        polys, a_px, p_px = [], 0.0, 0.0
        for c in cnts:
            if cv2.contourArea(c) < 200:
                continue
            a_px += float(cv2.contourArea(c)) * S * S
            p_px += float(cv2.arcLength(c, True)) * S
            c2 = cv2.approxPolyDP(c, 2.0, True).reshape(-1, 2)
            pts = [world(px + x, py + y) for px, py in c2]
            if len(pts) >= 3:
                P = Polygon(pts)
                if P.is_valid and P.area > 0:
                    polys.append(P)
        if not polys:
            continue
        net = unary_union(polys)
        # 面积：像素面积 + 周长×膨胀量（不要用 shapely buffer 回补，角部会算大）
        c = dict(lab=int(i),
                 area_net=round((a_px + p_px * (R * S)) / 1e6, 2),
                 area_mid=round((a_px + p_px * (R * S) + p_px * HALF_WALL) / 1e6, 2),
                 bbox=[world_mm(x, y + h)[0], world_mm(x, y + h)[1],
                       world_mm(x + w, y)[0], world_mm(x + w, y)[1]],
                 net_geom=net)
        cells.append(c)

    bylab = {c["lab"]: c for c in cells}

    def _pick_label(px, py, ta, tb):
        """文字盒子与哪些房间像素重叠最多就归谁；盒子退化时退回插入点。"""
        x0, x1 = min(ta[0], tb[0]), max(ta[0], tb[0]) + 1
        y0, y1 = min(ta[1], tb[1]), max(ta[1], tb[1]) + 1
        x0, y0 = max(x0, 0), max(y0, 0)
        x1, y1 = min(x1, W), min(y1, H)
        best, best_n = 0, 0
        if x1 > x0 and y1 > y0:
            sub = labels[y0:y1, x0:x1]
            for lab in np.unique(sub):
                lab = int(lab)
                if lab and lab in bylab:
                    n = int((sub == lab).sum())
                    if n > best_n:
                        best, best_n = lab, n
        if best:
            return best
        if 0 <= px < W and 0 <= py < H:
            return int(labels[py, px])
        return 0

    for t, X, Y, ta, tb in names:
        px, py = tp(X, Y)
        lab = _pick_label(px, py, ta, tb)
        c = bylab.get(lab)
        if c is not None:
            c.setdefault("texts", []).append(t)

    # 6. 分类 + 矩形化
    keep, pending = [], []
    for c in cells:
        c["name"] = "".join(c.get("texts", [])[:1])
        # 单字屏蔽词只按前缀匹配（「卫」→卫生间，但别把「保卫科」也杀掉）
        if c["name"] and any(
                (k in c["name"]) if len(k) >= 2 else c["name"].startswith(k)
                for k in excl):
            continue                      # 非空调
        if not c["name"]:
            # 无名 ≠ 一定是井道/外部：面积够大的放进「待确认」，交给人判断
            if c["area_net"] >= args.pending_min_area:
                pending.append(dict(id="P-{:02d}".format(len(pending) + 1),
                                    area=c["area_net"], bbox=c["bbox"],
                                    texts=c.get("texts", [])))
            continue
        Q = c["net_geom"]
        # 从「膨胀后的轮廓」回补到墙中线：每边 + (R*SU + HALF_WALL 折成图形单位)
        Q = Q.buffer(R * SU + HALF_WALL / unit_scale, join_style=2)
        for _ in range(2):
            Q = Q.buffer(FILL).buffer(-FILL)
        Q = Q.simplify(150)
        if isinstance(Q, MultiPolygon):
            Q = max(Q.geoms, key=lambda g: g.area)
        if not isinstance(Q, Polygon) or Q.is_empty:
            continue
        Q = Q.buffer(-SHAVE, join_style=2).buffer(SHAVE, join_style=2)
        if isinstance(Q, MultiPolygon):
            Q = max(Q.geoms, key=lambda g: g.area)
        if Q.is_empty:
            continue
        b = Q.bounds
        fr = Q.area / max((b[2] - b[0]) * (b[3] - b[1]), 1)
        if fr >= args.rect_threshold:
            Q = box(b[0], b[1], b[2], b[3])
            fr = 1.0
        c["rect"] = Q
        c["area"] = round(Q.area / 1e6, 2)
        c["wh"] = (b[2] - b[0], b[3] - b[1])
        c["fill_ratio"] = round(fr, 3)
        keep.append(c)

    keep.sort(key=lambda c: (c["bbox"][1], c["bbox"][0]))
    for i, c in enumerate(keep, 1):
        c["id"] = "AC-{:02d}".format(i)

    if not keep:
        raise ResultError("没识别到任何空调房间：确认房间名文字所在图层在 "
                          "--name-layers（{}）里，且墙线闭合".format(",".join(name_layers)))

    # 人工纠偏：按编号用给定顶点覆盖（把 L 形/异形房间拉成规则多边形）
    if args.override:
        ov = load_rooms(args.override)
        known = {c["id"] for c in keep}
        for key in ov:
            if key not in known:
                sys.stderr.write("警告: --override 里的 {} 没有对应房间，已忽略\n".format(key))
        for c in keep:
            if c["id"] in ov:
                P = Polygon(ov[c["id"]])
                if not P.is_valid:
                    P = P.buffer(0)
                c["rect"] = P
                b = P.bounds
                c["wh"] = (b[2] - b[0], b[3] - b[1])
                c["area"] = round(P.area / 1e6, 2)
                c["fill_ratio"] = round(P.area / max((b[2] - b[0]) * (b[3] - b[1]), 1), 3)
                c["overridden"] = True

    # 7. 回写 DXF（只画线）
    if args.layer_box not in doc.layers:
        doc.layers.add(args.layer_box, color=1).dxf.lineweight = 60
    if args.layer_num not in doc.layers:
        doc.layers.add(args.layer_num, color=2).dxf.lineweight = 25
    style = next((e.dxf.style for e in msp
                  if e.dxftype() in ("TEXT", "MTEXT") and e.dxf.layer in name_layers), "STANDARD")
    for c in keep:
        pts = [tuple(p) for p in c["rect"].exterior.coords]
        pl = msp.add_lwpolyline(pts, close=True,
                                dxfattribs={"layer": args.layer_box, "color": 1})
        pl.dxf.const_width = args.line_width
        p0 = c["rect"].representative_point()
        msp.add_text(c["id"], height=TXT_H,
                     dxfattribs={"layer": args.layer_num, "color": 2, "style": style}
                     ).set_placement((p0.x, p0.y), align=TextEntityAlignment.MIDDLE_CENTER)

    dxf_out = os.path.join(out, "空调房间框.dxf")
    doc.saveas(dxf_out)

    # ── 回写 DWG：这是交付物本身，必须产出 ─────────────────────────
    # 每个房间 = 1 条框线 + 1 个编号文字，用它当复验基准
    expected = max(1, len(keep) * 2)
    acad = None
    try:
        acad = acad_exe()
    except EnvError as exc:
        if not args.allow_dxf:
            raise EnvError(
                "{}\n框选图必须交付 .dwg（客户要拿去做围护辨认、出图）。\n"
                "确实只想先看 DXF，可加 --allow-dxf，但不建议交付给用户。".format(exc))
        sys.stderr.write("警告: {}（--allow-dxf：只交 DXF）\n".format(exc))

    dwgs = []
    standalone = False
    if acad:
        dxf_for_dwg = dxf_out
        try:
            p = dxf_to_dwg(dxf_for_dwg, work, "2018", acad=acad,
                           strip_proxy=not args.keep_proxy,
                           expected_entities=expected)
        except EnvError as exc:
            # 原图带外来数据（代理对象/代理图形）时整图另存常失败 → 只交框线本身
            sys.stderr.write("提示: 整图另存 DWG 失败（{}）\n"
                             "      改成只含框线+编号的独立 DWG（可叠在原图上用）\n"
                             .format(str(exc).splitlines()[0]))
            dxf_for_dwg = box_only_dxf(os.path.join(out, "空调房间框_独立.dxf"), keep,
                                       args.layer_box, args.layer_num, style, args.line_width)
            standalone = True
            p = dxf_to_dwg(dxf_for_dwg, work, "2018", acad=acad, strip_proxy=False,
                           expected_entities=expected)
        shutil.copy2(p, os.path.join(out, "空调房间框.dwg"))
        dwgs.append("空调房间框.dwg")
        try:
            p13 = dxf_to_dwg(dxf_for_dwg, work, "2013", acad=acad,
                             strip_proxy=False, expected_entities=expected)
            shutil.copy2(p13, os.path.join(out, "空调房间框_2013.dwg"))
            dwgs.append("空调房间框_2013.dwg")
        except EnvError as exc:
            sys.stderr.write("提示: 2013 版没生成（{}），2018 版可正常交付\n".format(exc))
        if standalone:
            print("交付说明: 空调房间框.dwg 只含框线与编号（原图数据带崩了整图另存），"
                  "把它参照/叠进原图即可")
    elif not args.allow_dxf:
        raise EnvError("没有产出 DWG，交付不完整")

    # 8. 预览 PNG
    img = np.full((H, W, 3), 255, np.uint8)
    img[sealed > 0] = (200, 200, 200)
    for c in keep:
        pts = np.array([[tp(p[0], p[1]) for p in c["rect"].exterior.coords]], np.int32)
        cv2.polylines(img, pts, True, (0, 0, 220), 4)
        cx, cy = c["rect"].centroid.x, c["rect"].centroid.y
        px, py = tp(cx, cy)
        cv2.putText(img, c["id"], (px - 30, py), cv2.FONT_HERSHEY_SIMPLEX, 0.7,
                    (0, 110, 0), 2, cv2.LINE_AA)
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise ResultError("预览 PNG 编码失败")
    with io.open(os.path.join(out, "ac_rooms_preview.png"), "wb") as f:
        f.write(buf.tobytes())

    # 9. 清单
    rows = []
    for c in keep:
        pts = _poly_pts(c["rect"])
        rows.append(dict(id=c["id"], code=c["id"], name=c["name"], area=c["area"],
                         w=round(c["wh"][0] / 1000, 2), h=round(c["wh"][1] / 1000, 2),
                         fill_ratio=c["fill_ratio"], verts=len(pts),
                         overridden=bool(c.get("overridden")),
                         bbox=c["bbox"], pts=pts))
    total_area = round(sum(r["area"] for r in rows), 2)
    plan = dict(xmin=round(XMIN, 1), ymin=round(YMIN, 1),
                xmax=round(XMAX, 1), ymax=round(YMAX, 1))

    ac_json = os.path.join(out, "ac_rooms.json")
    with io.open(ac_json, "w", encoding="utf-8") as f:
        json.dump(dict(version=VERSION, plan=plan, patched=patched,
                       rooms=rows, total_area=total_area,
                       pending=pending, discarded=discarded),
                  f, ensure_ascii=False, indent=1)

    # rooms_final.json：下游 envelope_lines / draw_boxes 的标准输入（含 --override 结果）
    final_json = os.path.join(out, "rooms_final.json")
    final = dict(version=VERSION, kind="rooms_final", generator="ac_rooms.py",
                 plan=plan, patched=patched, total_area=total_area,
                 rooms=[{k: r[k] for k in ("id", "code", "name", "area", "w", "h",
                                           "fill_ratio", "overridden", "pts")}
                        for r in rows])
    with io.open(final_json, "w", encoding="utf-8") as f:
        json.dump(final, f, ensure_ascii=False, indent=1)

    # 自检：回读 rooms_final.json，结构/编号对不上就退出码 3
    checked = load_rooms(final_json)
    if sorted(checked) != sorted(r["id"] for r in rows):
        raise ResultError("rooms_final.json 回读校验失败：房间编号与内存结果不一致")
    if any(r["area"] <= 0 for r in rows):
        raise ResultError("rooms_final.json 里存在面积 ≤ 0 的房间")

    print("补洞门窗块: {}   房间: {}   合计 {:.2f} m2".format(patched, len(rows), total_area))
    if discarded:
        print("丢弃连通域（面积 < {} px ≈ {:.2f} m2）: {} 个".format(
            MIN_PX, MIN_PX * S * S / 1e6, len(discarded)))
        for d in discarded[:10]:
            print("  - {} px  bbox={}".format(d["area_px"], d["bbox"]))
        if len(discarded) > 10:
            print("  …… 共 {} 个，全部在 ac_rooms.json 的 discarded 里".format(len(discarded)))
    if pending:
        print("待确认（有面积但没房间名，未框选）: {} 个".format(len(pending)))
        for p in pending[:10]:
            print("  - {} {:.2f} m2  bbox={}  {}".format(
                p["id"], p["area"], p["bbox"], "、".join(p["texts"])))
        if len(pending) > 10:
            print("  …… 共 {} 个，全部在 ac_rooms.json 的 pending 里".format(len(pending)))
    print("\n{:5s} {:14s} {:>8s} {:>14s} {:>6s} 顶点".format("id", "房间", "面积m2", "尺寸m", "矩形度"))
    for r in rows:
        print("{:5s} {:14s} {:8.2f} {:6.2f}x{:<6.2f} {:6.3f} {}".format(
            r["id"], r["name"], r["area"], r["w"], r["h"], r["fill_ratio"], r["verts"]))
    print("\n房间清单:     ", ac_json)
    print("最终顶点:     ", final_json)
    print("回写图:       ", dxf_out, ("+ " + "、".join(dwgs)) if dwgs else "(无 DWG)")
    print("预览图:       ", os.path.join(out, "ac_rooms_preview.png"))
    print("输出目录:", out)
    return 0


if __name__ == "__main__":
    sys.exit(run_main(main))
