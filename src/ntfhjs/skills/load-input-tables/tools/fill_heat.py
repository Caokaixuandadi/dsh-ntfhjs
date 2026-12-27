#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""为「室内热源参数表_v18.xlsx」生成工作台初始交接文件（仅 A/D 两列预填）。

现行模板：首表「参数录入」，第 5 行表头，数据行 6–50，共 34 列 A–AH。
- 可写：A 列房间名称由 rooms_final.json 预填；D 列房间功能按关键词给建议（C 列建筑类型由用户选）。
- 不写：B 备注、C 建筑类型、E 使用时段、F 非默认时段备注、G 人数/密度、H 劳动强度、
  I/J/K/L/M 公式以及 N 列之后全部用户输入。G..M 的公式一字节都不改。
- 只读模板、只创建不存在的交接文件；目标已存在（工作台已接管/用户已修改）时拒绝覆盖。

统一在当前技能 tools 目录运行：
    python fill_heat.py --template <室内热源参数表_v18.xlsx> --rooms <rooms_final.json> \
        --out <项目目录>/工作台记录/输入/室内热源参数表_v18.xlsx
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

from classify_rooms import (
    FUNCTIONS_BY_BUILDING,
    TEMPLATE_NAME,
    _normalise_overrides,
    classify_rooms,
    load_rooms,
)

FIRST_SHEET = "参数录入"
FIRST_ROW = 6
LAST_ROW = 50
LAST_COL = 34
HEADER_ROW = 5
EXPECTED_HEADERS = {
    1: "房间名称",
    2: "备注",
    3: "建筑类型",
    4: "房间功能",
    7: "人员密度",
    9: "显热",
    10: "潜热",
    11: "散湿",
    12: "群集系数",
    13: "最小新风量",
}
FORMULA_COLS = (7, 9, 10, 11, 12, 13)  # G I J K L M


class PrefillError(RuntimeError):
    pass


def _short(value: Any) -> str:
    return "" if value is None else str(value).strip()


def _check_template(wb: Any) -> None:
    if wb.sheetnames[0] != FIRST_SHEET:
        raise PrefillError(f"模板第一张表必须是「{FIRST_SHEET}」，实际是「{wb.sheetnames[0]}」；这不是现行 v18 模板")
    ws = wb[FIRST_SHEET]
    if ws.max_row < LAST_ROW or ws.max_column < LAST_COL:
        raise PrefillError(f"模板「{FIRST_SHEET}」应至少有 {LAST_ROW} 行、{LAST_COL} 列")
    for col, fragment in EXPECTED_HEADERS.items():
        actual = _short(ws.cell(HEADER_ROW, col).value).replace("\n", "")
        if fragment not in actual:
            raise PrefillError(
                f"模板表头不符：{ws.cell(HEADER_ROW, col).coordinate} 应为含「{fragment}」的 v18 表头，实际为「{actual}」"
            )
    # v18 的空白行在 G..M 都已有公式；不能把公式当用户数据覆盖，也不能接受手工去掉公式的旧档。
    for row in range(FIRST_ROW, LAST_ROW + 1):
        for col in FORMULA_COLS:
            value = ws.cell(row, col).value
            if not (isinstance(value, str) and value.startswith("=")):
                raise PrefillError(
                    f"模板 {ws.cell(row, col).coordinate} 缺少公式；这不是完好的 v18 模板，拒绝用它预填"
                )
    # 数据验证在保存后校验（见 _check_validations），这里不依赖 openpyxl 对 dataValidation 的解析细节。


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


def build_prefill(
    template_path: str | Path,
    rooms_path: str | Path,
    out_path: str | Path,
    *,
    overrides: dict[str, dict[str, Any]] | None = None,
    building_type: str | None = None,
) -> dict[str, Any]:
    template = Path(template_path).expanduser().resolve()
    out = Path(out_path).expanduser().resolve()
    if not template.is_file():
        raise PrefillError(f"找不到现行 v18 模板：{template}")
    if out.exists():
        raise PrefillError(
            f"目标已存在，拒绝覆盖（工作台/用户已接管的文件只能经工作台保存与发布）：{out}"
        )
    if out == template:
        raise PrefillError("输出路径不能是模板本身")

    wb = load_workbook(template, data_only=False)
    _check_template(wb)
    ws = wb[FIRST_SHEET]
    rooms = load_rooms(rooms_path)
    if not rooms:
        raise PrefillError("rooms 为空；至少需要 1 个已确认房间")
    if len(rooms) > LAST_ROW - FIRST_ROW + 1:
        raise PrefillError(
            f"房间数 {len(rooms)} 超过 v18 模板数据行 {LAST_ROW - FIRST_ROW + 1}；不截断、不悄悄丢房间，请用户确认拆分或扩展模板"
        )
    names = [str(room["name"]).strip() for room in rooms]
    if any(not name for name in names):
        raise PrefillError("存在空房间名称，不能把该行并入其他房间")
    duplicates = sorted({name for name in names if names.count(name) > 1})
    if duplicates:
        raise PrefillError(f"房间名称重复：{duplicates}；A 列名称必须唯一才能与围护表/工作台对应")

    suggestions = classify_rooms(
        rooms, overrides=overrides, forced_building_type=building_type
    )

    # 只清 A 列（名称）和 D 列（功能建议），其余模板内容（含全部公式、默认值、隐藏页）原样保留。
    for row in range(FIRST_ROW, LAST_ROW + 1):
        ws.cell(row, 1).value = None
        ws.cell(row, 4).value = None

    prefilled_functions: list[dict[str, Any]] = []
    for index, suggestion in enumerate(suggestions):
        row = FIRST_ROW + index
        ws.cell(row, 1).value = suggestion["name"]
        function = suggestion["function"]
        if function:
            if function not in FUNCTIONS_BY_BUILDING.get(suggestion["building_type"] or "", ()):
                raise PrefillError(
                    f"内部不一致：{suggestion['name']} 的功能 {function!r} 不属于建筑类型 {suggestion['building_type']!r}"
                )
            ws.cell(row, 4).value = function
        prefilled_functions.append({
            "row": row,
            "name": suggestion["name"],
            "building_type_suggestion": suggestion["building_type"],
            "function": function,
            "confidence": suggestion["confidence"],
            "needs_confirmation": suggestion["needs_confirmation"],
            "changed": suggestion["changed"],
            "reason": suggestion["reason"],
            "matched_keyword": suggestion["matched_keyword"],
            "recommendation": suggestion["recommendation"],
        })

    # 写前记录只读公式，写后逐格核对，防止脚本误伤。
    original_formulas = {
        (row, col): ws.cell(row, col).value
        for row in range(FIRST_ROW, LAST_ROW + 1)
        for col in FORMULA_COLS
    }
    original_styles = {
        (row, col): _style_signature(ws.cell(row, col))
        for row in range(FIRST_ROW, LAST_ROW + 1)
        for col in range(1, LAST_COL + 1)
    }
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
                raise PrefillError(f"保存后 {ws.cell(row, col).coordinate} 的样式被改变，已中止")
        for index, suggestion in enumerate(suggestions):
            at = FIRST_ROW + index
            if check_ws.cell(at, 1).value != suggestion["name"] or check_ws.cell(at, 4).value != suggestion["function"]:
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

    return {
        "template": TEMPLATE_NAME,
        "sheet": FIRST_SHEET,
        "out": str(out),
        "total": len(suggestions),
        "prefilled_functions": prefilled_functions,
        "not_written": [
            "B 备注（用户）", "C 建筑类型（用户）", "E 使用时段（用户）", "F 非默认时段备注（用户）",
            "G 人员密度/人数（用户；客房/病房直接填人数）", "H 劳动强度（用户）",
            "I/J/K/L/M 公式（模板原有，保持不动）", "N 列及以后用户输入（保持模板原值）",
        ],
    }


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="创建室内热源参数表 v18 的工作台初始交接文件：只预填 A 房间名与 D 功能建议"
    )
    parser.add_argument("--template", required=True, help="现行 室内热源参数表_v18.xlsx 的只读模板路径")
    parser.add_argument("--rooms", required=True, help="rooms_final.json（或含 rooms 数组的 JSON）")
    parser.add_argument("--out", required=True,
                        help="工作台固定交接路径 <项目目录>/工作台记录/输入/室内热源参数表_v18.xlsx；必须尚不存在")
    parser.add_argument("--overrides", help="可选人工修订 JSON（按 id/房间名），修订项标记 changed=true、needs_confirmation=true")
    parser.add_argument("--building-type", choices=list(FUNCTIONS_BY_BUILDING),
                        help="可选：只给未命中关键词的房间指定兜底建筑类型（低置信，仍需用户确认）")
    args = parser.parse_args(argv)
    try:
        overrides = None
        if args.overrides:
            with open(args.overrides, "r", encoding="utf-8-sig") as stream:
                overrides = _normalise_overrides(json.load(stream))
        report = build_prefill(
            args.template, args.rooms, args.out,
            overrides=overrides, building_type=args.building_type,
        )
    except (PrefillError, OSError, ValueError, json.JSONDecodeError) as error:
        print(f"错误：{error}", file=sys.stderr)
        return 2
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    review = [item for item in report["prefilled_functions"] if item["needs_confirmation"] or item["changed"]]
    print(f"已创建 v18 初始交接文件：{report['out']}")
    print(f"已预填 A 列房间名称 {report['total']} 行；D 列功能建议 {sum(1 for x in report['prefilled_functions'] if x['function'])} 行（均为建议，须用户确认）")
    print("未写入：B/C/E/F/G/H 及 N 之后全部用户数据；G..M 公式保持模板原样。")
    for item in report["prefilled_functions"]:
        flags = "需确认" if item["needs_confirmation"] else "高置信候选"
        if item["changed"]:
            flags += "、已人工修订"
        print(f"  第{item['row']}行 {item['name']} → {item['function'] or '（不预填 D，需用户确认）'} [{flags}]")
        if item["needs_confirmation"] or item["changed"]:
            print(f"    理由：{item['reason']}")
    print(f"共 {len(review)} 行需用户确认；该文件未经工作台发布前只是程序预填的初始文件。")
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
