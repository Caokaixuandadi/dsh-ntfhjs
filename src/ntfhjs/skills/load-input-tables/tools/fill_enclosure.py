#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为「围护结构参数录入表_v7.xlsx」生成工作台初始交接文件（只写可算的几何字段）。

现行 v7 模板证据：首表「围护参数」，第 4 行表头，数据行 5–44，32 列 A–AF。
- A 房间名称（编号）、B 楼层、C 房间面积、D 净高可取自 rooms_final.json（B/D 有才写）。
- L 幕墙 SHGC 只有在输入明确给出 shgc 时才直接写该值；绝不把 v6 的 SC 换算或 ×0.87。
- 其余 K 值、室内温湿度、朝向/风力/高度/间歇附加、外门类型和尺寸等全部由用户在工作台填。
- E 体积、AF 外门附加率是模板公式，保持不动；全部样式/数据验证/非首表原样保留。
- 只读模板、只创建还不存在的固定交接文件；已存在时拒绝覆盖，之后只经工作台保存/发布。

统一在当前技能 tools 目录运行：
    python fill_enclosure.py --template <围护结构参数录入表_v7.xlsx> --rooms <rooms_final.json> \
        --out <项目目录>/工作台记录/输入/围护结构参数录入表_v7.xlsx
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

FIRST_SHEET = "围护参数"
FIRST_ROW = 5
LAST_ROW = 44
LAST_COL = 32
HEADER_ROW = 4
READONLY_COLS = (5, 32)  # E 体积、AF 外门附加率，仅模板公式
EXPECTED_HEADERS = {
    1: "房间名称",
    3: "房间面积",
    4: "净高",
    5: "体积",
    12: "幕墙SHGC",
    19: "换气次数K",
    27: "外门类型",
    32: "外门附加率",
}


class PrefillError(RuntimeError):
    pass


def _short(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _norm_formula(value: Any) -> str:
    text = re.sub(r"\s+", "", _short(value))
    return text[1:] if text.startswith("=") else text


def _norm_header(value: Any) -> str:
    return re.sub(r"\s+", "", _short(value))


def _expected_volume_formula(row: int) -> str:
    return f'IF(OR($C{row}="",$D{row}=""),"",$C{row}*$D{row})'


def _expected_door_formula(row: int) -> str:
    return (
        f'IF($AA{row}="无外门","",IF($AA{row}="一道门",65*$AB{row},'
        f'IF($AA{row}="两道门（有门斗）",80*$AB{row},'
        f'IF($AA{row}="三道门（两个门斗）",60*$AB{row},500))))'
    )


def _check_template(wb: Any) -> None:
    if wb.sheetnames[0] != FIRST_SHEET:
        raise PrefillError(f"模板第一张表必须是「{FIRST_SHEET}」，实际是「{wb.sheetnames[0]}」；这不是现行 v7 模板")
    ws = wb[FIRST_SHEET]
    if ws.max_row < LAST_ROW or ws.max_column < LAST_COL:
        raise PrefillError(f"模板「{FIRST_SHEET}」应至少有 {LAST_ROW} 行、{LAST_COL} 列")
    for col, fragment in EXPECTED_HEADERS.items():
        actual = _norm_header(ws.cell(HEADER_ROW, col).value)
        if fragment not in actual:
            raise PrefillError(
                f"模板表头不符：{ws.cell(HEADER_ROW, col).coordinate} 应含「{fragment}」的 v7 表头，实际为「{actual}」；拒绝用旧版/错位模板预填"
            )
    for row in range(FIRST_ROW, LAST_ROW + 1):
        if _norm_formula(ws.cell(row, 5).value) != _expected_volume_formula(row):
            raise PrefillError(f"模板 E{row} 体积公式不符合现行 v7，拒绝改写或猜测")
        if _norm_formula(ws.cell(row, 32).value) != _expected_door_formula(row):
            raise PrefillError(f"模板 AF{row} 外门附加率公式不符合现行 v7，拒绝改写或猜测")


def _style_signature(cell: Any) -> tuple[Any, ...]:
    fill = cell.fill
    try:
        fg = str(fill.fgColor)
    except Exception:  # pragma: no cover - 仅用于保存后的保守核对
        fg = repr(fill.fgColor)
    return (
        cell.number_format, cell.font.name, cell.font.sz, cell.font.b, cell.font.i,
        fill.patternType, fg, cell.alignment.horizontal, cell.alignment.vertical,
        cell.alignment.wrap_text, cell.protection.locked, cell.protection.hidden,
    )


def _check_validations(before: Any, after: Any) -> None:
    expected = before[FIRST_SHEET].data_validations.dataValidation
    actual = after[FIRST_SHEET].data_validations.dataValidation
    if len(actual) < len(expected) or len(actual) == 0:
        raise PrefillError("保存后模板的数据验证丢失或减少，已中止且不输出交接文件")
    for dv in expected:
        found = any(
            str(dv.sqref) == str(item.sqref)
            and dv.type == item.type
            and str(dv.formula1) == str(item.formula1)
            for item in actual
        )
        if not found:
            raise PrefillError(f"保存后模板的数据验证 {dv.sqref} 未原样保留，已中止且不输出交接文件")


def _number(value: Any, label: str, where: str, *, positive: bool = False) -> float:
    if isinstance(value, bool) or value is None or (isinstance(value, str) and not value.strip()):
        raise PrefillError(f"{where} 的 {label} 缺失；不能把空值当 0 预填")
    try:
        number = float(value)
    except (TypeError, ValueError) as error:
        raise PrefillError(f"{where} 的 {label} 不是数值：{value!r}") from error
    if not (number == number and number not in (float("inf"), float("-inf"))):
        raise PrefillError(f"{where} 的 {label} 不是有限数值：{value!r}")
    if positive and number <= 0:
        raise PrefillError(f"{where} 的 {label} 必须大于 0：{value!r}")
    return number


def _extract_value(room: dict[str, Any], keys: tuple[str, ...]) -> Any:
    for key in keys:
        if key in room and room[key] not in (None, ""):
            return room[key]
    for nested_key in ("envelope", "envelope_params", "params"):
        nested = room.get(nested_key)
        if isinstance(nested, dict):
            for key in keys:
                if key in nested and nested[key] not in (None, ""):
                    return nested[key]
    return None


def _room_records(data: Any) -> list[dict[str, Any]]:
    if isinstance(data, list):
        rooms = data
    elif isinstance(data, dict):
        rooms = None
        for key in ("rooms", "rooms_final", "房间", "房间清单"):
            if isinstance(data.get(key), list):
                rooms = data[key]
                break
        if rooms is None and isinstance(data.get("room"), dict):
            rooms = [data["room"]]
        if rooms is None:
            raise ValueError("rooms JSON 需要是房间数组，或含 rooms/rooms_final/房间 数组的对象")
    else:
        raise ValueError("rooms JSON 需要是数组或对象")
    result: list[dict[str, Any]] = []
    for index, room in enumerate(rooms, start=1):
        if not isinstance(room, dict):
            raise ValueError(f"第 {index} 个房间不是对象")
        name = room.get("name", room.get("房间名称", room.get("label")))
        name = str(name).strip() if name is not None else ""
        if not name:
            raise ValueError(f"第 {index} 个房间缺少 name/房间名称，不能丢弃该行")
        item = dict(room)
        item["name"] = name
        item.setdefault("id", room.get("room_id", room.get("编号", f"row-{index}")))
        result.append(item)
    return result


def load_rooms(path: str | Path) -> list[dict[str, Any]]:
    with open(path, "r", encoding="utf-8-sig") as stream:
        return _room_records(json.load(stream))


def _index_ac(path: str | Path | None) -> dict[str, dict[str, Any]]:
    """可选的房间面积/净高补充来源（仅当 rooms_final 缺该字段时按 id/name 查用）。"""
    if not path:
        return {}
    with open(path, "r", encoding="utf-8-sig") as stream:
        data = json.load(stream)
    if isinstance(data, dict):
        for key in ("rooms", "ac_rooms", "房间"):
            if isinstance(data.get(key), list):
                data = data[key]
                break
    if not isinstance(data, list):
        return {}
    index: dict[str, dict[str, Any]] = {}
    for room in data:
        if isinstance(room, dict):
            for key in (room.get("id"), room.get("name")):
                if key not in (None, ""):
                    index[str(key)] = room
    return index


def _floor_value(value: Any) -> Any:
    if isinstance(value, bool) or value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, (int, float)):
        return int(value) if float(value).is_integer() else value
    text = str(value).strip()
    try:
        number = float(text)
        return int(number) if number.is_integer() else number
    except ValueError:
        return text


def build_prefill(
    template_path: str | Path,
    rooms_path: str | Path,
    out_path: str | Path,
    *,
    ac_path: str | Path | None = None,
) -> dict[str, Any]:
    template = Path(template_path).expanduser().resolve()
    out = Path(out_path).expanduser().resolve()
    if not template.is_file():
        raise PrefillError(f"找不到现行 v7 模板：{template}")
    if out.exists():
        raise PrefillError(
            f"目标已存在，拒绝覆盖（工作台/用户已接管的文件只能经工作台保存与发布）：{out}"
        )
    if out == template:
        raise PrefillError("输出路径不能是模板本身")

    rooms = load_rooms(rooms_path)
    if not rooms:
        raise PrefillError("rooms 为空；至少需要 1 个已确认房间")
    if len(rooms) > LAST_ROW - FIRST_ROW + 1:
        raise PrefillError(
            f"房间数 {len(rooms)} 超过 v7 模板数据行 {LAST_ROW - FIRST_ROW + 1}；不截断、不悄悄丢房间，请用户确认拆分或扩展模板"
        )
    names = [str(room["name"]).strip() for room in rooms]
    duplicates = sorted({name for name in names if names.count(name) > 1})
    if duplicates:
        raise PrefillError(f"房间名称重复：{duplicates}；A 列名称必须唯一才能与围护表/工作台对应")
    ac_index = _index_ac(ac_path)

    wb = load_workbook(template, data_only=False)
    _check_template(wb)
    ws = wb[FIRST_SHEET]
    original_formulas = {
        (row, col): ws.cell(row, col).value
        for row in range(FIRST_ROW, LAST_ROW + 1)
        for col in READONLY_COLS
    }
    original_styles = {
        (row, col): _style_signature(ws.cell(row, col))
        for row in range(FIRST_ROW, LAST_ROW + 1)
        for col in range(1, LAST_COL + 1)
    }

    # v7 模板第 5 行是示例房 1F-01；必须用模板空白数据行的默认值把 5–44 全部还原，
    # 否则会产生假房间/残留示例参数。只改可编辑值，不碰样式与公式。
    prototype_row = None
    for row in range(FIRST_ROW, LAST_ROW + 1):
        if ws.cell(row, 1).value in (None, "") and ws.cell(row, 3).value in (None, ""):
            prototype_row = row
            break
    if prototype_row is None:
        raise PrefillError("模板中找不到空白数据行作为默认值样板，拒绝把示例房/旧数据带入工程")
    prototype = {col: ws.cell(prototype_row, col).value for col in range(1, LAST_COL + 1)}
    for row in range(FIRST_ROW, LAST_ROW + 1):
        for col in range(1, LAST_COL + 1):
            if col not in READONLY_COLS:
                ws.cell(row, col).value = prototype[col]

    written_rooms: list[dict[str, Any]] = []
    for index, room in enumerate(rooms):
        row = FIRST_ROW + index
        name = str(room["name"]).strip()
        fallback = ac_index.get(str(room.get("id")), ac_index.get(name, {}))
        area_value = _extract_value(room, ("area", "area_m2", "areaM2", "房间面积"))
        if area_value is None:
            area_value = _extract_value(fallback, ("area", "area_m2", "areaM2", "房间面积"))
        area = _number(area_value, "房间面积 area", f"房间「{name}」", positive=True)
        height_value = _extract_value(room, ("height", "clear_height", "net_height", "room_height", "净高"))
        if height_value is None:
            height_value = _extract_value(fallback, ("height", "clear_height", "net_height", "room_height", "净高"))
        height = None
        if height_value is not None:
            height = _number(height_value, "净高 height", f"房间「{name}」", positive=True)
        floor = _floor_value(_extract_value(room, ("floor", "storey", "level", "楼层")))
        shgc_value = _extract_value(room, ("shgc", "SHGC", "curtain_wall_shgc", "幕墙SHGC"))
        shgc = None
        if shgc_value is not None:
            shgc = _number(shgc_value, "幕墙 SHGC", f"房间「{name}」")
            if not 0 <= shgc <= 1:
                raise PrefillError(f"房间「{name}」的幕墙 SHGC={shgc} 超出 0–1；不做 ×0.87 等猜测换算")

        ws.cell(row, 1).value = name
        if floor is not None:
            ws.cell(row, 2).value = floor
        ws.cell(row, 3).value = area
        if height is not None:
            ws.cell(row, 4).value = height
        if shgc is not None:
            ws.cell(row, 12).value = shgc
        written_rooms.append({
            "row": row, "name": name, "floor": floor, "area": area, "height": height,
            "shgc": shgc,
        })

    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(str(out), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        os.close(fd)
    except FileExistsError as error:
        raise PrefillError(f"目标在写入前被创建，拒绝覆盖：{out}") from error
    tmp = out.with_name(f".{out.name}.{os.getpid()}.tmp.xlsx")
    try:
        wb.save(tmp)
        check = load_workbook(tmp, data_only=False)
        if check.sheetnames != wb.sheetnames:
            raise PrefillError("保存后工作表清单变化，已中止且不输出交接文件")
        check_ws = check[FIRST_SHEET]
        for (row, col), expected in original_formulas.items():
            if check_ws.cell(row, col).value != expected:
                raise PrefillError(f"保存后 {ws.cell(row, col).coordinate} 的公式被改变，已中止")
        for (row, col), expected in original_styles.items():
            if _style_signature(check_ws.cell(row, col)) != expected:
                raise PrefillError(f"保存后 {ws.cell(row, col).coordinate} 的样式变化，已中止")
        for item in written_rooms:
            at = item["row"]
            if check_ws.cell(at, 1).value != item["name"] or float(check_ws.cell(at, 3).value) != item["area"]:
                raise PrefillError(f"保存后第 {at} 行预填值不符，已中止")
        _check_validations(wb, check)
        os.replace(tmp, out)
    except Exception:
        try:
            out.unlink()
        except OSError:
            pass
        try:
            tmp.unlink()
        except OSError:
            pass
        raise

    missing_height = [item["name"] for item in written_rooms if item["height"] is None]
    return {
        "template": "围护结构参数录入表_v7.xlsx",
        "sheet": FIRST_SHEET,
        "out": str(out),
        "rooms": written_rooms,
        "missing_height": missing_height,
        "not_written": [
            "F–K/M–R 的 K 值、室内温湿度等热工参数（用户）",
            "L 幕墙 SHGC 仅在输入明确给出 shgc 时直写；不由 SC 换算，不乘 0.87",
            "S 换气次数、T–X 朝向/风力附加及 Y/Z 高度/间歇附加（模板默认值留待用户核对）",
            "AA–AE 外门类型/层数/尺寸/K（用户；AB 保留模板默认 1，用户核对）",
            "E/AF 公式（模板原有，保持不动）",
        ],
    }


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="创建围护结构参数录入表 v7 的工作台初始交接文件：仅按实际 v7 列位预填图纸可算项"
    )
    parser.add_argument("--template", required=True, help="现行 围护结构参数录入表_v7.xlsx 的只读模板路径")
    parser.add_argument("--rooms", required=True, help="rooms_final.json（或含 rooms 数组的 JSON）")
    parser.add_argument("--out", required=True,
                        help="工作台固定交接路径 <项目目录>/工作台记录/输入/围护结构参数录入表_v7.xlsx；必须尚不存在")
    parser.add_argument("--ac", "--env", dest="ac", help="可选：仅在 rooms_final 缺面积/净高时按 id/name 补充查询的房间 JSON")
    args = parser.parse_args(argv)
    try:
        report = build_prefill(args.template, args.rooms, args.out, ac_path=args.ac)
    except (PrefillError, OSError, ValueError, json.JSONDecodeError) as error:
        print(f"错误：{error}", file=sys.stderr)
        return 2
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    print(f"已创建 v7 初始交接文件：{report['out']}")
    print(f"已按 v7 列位预填 {len(report['rooms'])} 行：A 房名、C 面积；有值才写 B 楼层、D 净高、L 明确给出的 SHGC。")
    print("未写入：K 值/幕墙 SHGC 的 SC 换算(SHGC 未明确给出则留空)/温湿度/换气/朝向风力高度间歇附加/外门参数；E、AF 公式原样保留。")
    print("上述模板默认值与空白项须由用户在工作台核对填写；该文件未经工作台发布前只是程序预填的初始文件。")
    if report["missing_height"]:
        print("缺净高需用户补填：" + "、".join(report["missing_height"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
