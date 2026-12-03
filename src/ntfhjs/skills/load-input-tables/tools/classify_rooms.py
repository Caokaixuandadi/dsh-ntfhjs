#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""按房间名判断功能、空调/非空调，并给出人员密度等建议值。

用法：
    python classify_rooms.py 房间名清单.txt
    python classify_rooms.py --name 第一培训室
    python classify_rooms.py --json rooms.json --out 功能建议.json

分类不是错误，正常跑完退出码为 0。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path
from typing import Any, Iterable


# ---------------------------------------------------------------------------
# 第一段：排除词。命中即非空调，必须先于功能规则执行。
# 「卫」不能单字进表，否则「保卫科」「卫星通信机房」会被错杀；
# 「机房」虽然泛化，但弱电机房另有更具体的「弱电」，结果同样是
# 非空调，不影响判定。
# ---------------------------------------------------------------------------
NON_AC_WORDS: tuple[str, ...] = (
    "电梯",
    "客梯",
    "货梯",
    "楼梯",
    "前室",
    "走道",
    "走廊",
    "女卫",
    "男卫",
    "卫生间",
    "洗手间",
    "公共卫生间",
    "女卫生间",
    "男卫生间",
    "茶水",
    "弱电",
    "机房",
    "强电",
    "配电",
    "库房",
    "储藏",
    "杂物",
    "档案",
    "竖井",
    "天井",
    "井道",
    "送风",
    "排烟",
    "烟井",
    "水池",
    "IT",
    "阳台",
    "车库",
    "消防",
    "控制室",
    # 项目内的商铺按非空调处理；若某间商铺要做空调，在录入表里人工改。
    "商铺",
)


# ---------------------------------------------------------------------------
# 第二段：功能规则，顺序固定（培训室 → … → 设备房）。
# ---------------------------------------------------------------------------
RULE_SPECS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "培训室",
        ("培训教室", "培训室", "培训", "教室", "实训室", "实训", "阶梯教室"),
    ),
    (
        "会议室",
        ("会议室", "会议厅", "会议", "研讨室", "研讨", "多功能厅", "报告厅", "会堂"),
    ),
    (
        "员工活动",
        ("员工活动", "活动室", "活动中心", "健身房", "健身", "康体", "职工之家", "阅览室", "休息室"),
    ),
    (
        "办公室",
        ("办公室", "办公", "设计室", "值班室", "管理室", "接待室", "资料室"),
    ),
    (
        "餐厅",
        ("餐厅", "餐饮", "食堂", "就餐", "包间", "厨房"),
    ),
    (
        "大堂",
        ("大堂", "门厅", "四季厅", "中庭", "前厅", "大厅"),
    ),
    (
        "商场超市",
        ("商场", "商店", "商铺", "营业厅", "营业", "超市", "卖场", "商业"),
    ),
    (
        "客房",
        ("客房", "旅馆", "酒店", "套房", "标准间", "客房层"),
    ),
    (
        "病房",
        ("病房", "病室", "住院"),
    ),
    (
        "手术室",
        ("手术室", "手术", "洁净手术"),
    ),
    (
        "游泳馆",
        ("游泳馆", "游泳池", "泳池", "游泳"),
    ),
    (
        "设备机房",
        ("设备机房", "设备房", "设备间", "配电室", "水泵房", "冷冻机房", "锅炉房", "空调机房", "风机房"),
    ),
)


# 功能 → 人员密度 / 劳动强度 / 照明 LPD / 设备 W/m²（文档默认值，照抄）
PARAMS: dict[str, tuple[float, str, int, int]] = {
    "培训室": (0.40, "极轻", 11, 5),
    "会议室": (0.40, "极轻", 11, 5),
    "员工活动": (0.20, "轻", 9, 5),
    "办公室": (0.25, "极轻", 11, 20),
    "客房": (0.067, "极轻", 15, 20),
    "餐厅": (0.40, "轻", 13, 5),
    "大堂": (0.20, "轻", 11, 5),
    "走道": (0.02, "轻", 5, 0),
    "商场超市": (0.33, "轻", 12, 13),
    "病房": (0.125, "极轻", 7, 15),
    "手术室": (0.167, "中等", 15, 25),
    "游泳馆": (0.50, "重", 10, 5),
    "设备机房": (0.05, "轻", 5, 10),
}

HEADERS: tuple[str, ...] = (
    "房间名",
    "判定",
    "功能",
    "人员密度",
    "劳动强度",
    "LPD",
    "设备",
    "conf",
    "备注",
)


def _safe_console() -> None:
    """终端是 GBK 时，遇到 ² / ± / 生僻字只替换，不让脚本崩。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def _eprint(*args: Any, **kwargs: Any) -> None:
    print(*args, file=sys.stderr, **kwargs)


def _display_width(text: str) -> int:
    """按显示宽度算：中文/全角算 2，组合字符算 0，其余算 1。"""
    width = 0
    for char in str(text):
        if unicodedata.combining(char):
            continue
        if unicodedata.east_asian_width(char) in {"W", "F"}:
            width += 2
        elif unicodedata.category(char).startswith("C"):
            continue
        else:
            width += 1
    return width


def _pad(text: str, width: int, align: str = "left") -> str:
    text = str(text)
    gap = max(0, width - _display_width(text))
    if align == "right":
        return " " * gap + text
    return text + " " * gap


def _render_table(rows: list[dict[str, Any]]) -> str:
    body: list[list[str]] = []
    for room in rows:
        if room["judgment"] == "非空调":
            function = "—"
            density = "—"
            labor = "—"
            lpd = "—"
            equipment = "—"
            conf = "—"
        else:
            function = str(room["function"])
            density = f"{room['density']:g}"
            labor = str(room["labor"])
            lpd = str(room["lpd"])
            equipment = str(room["equipment"])
            conf = f"{room['conf']:.2f}"
        body.append(
            [
                str(room["name"]),
                str(room["judgment"]),
                function,
                density,
                labor,
                lpd,
                equipment,
                conf,
                str(room["note"]),
            ]
        )

    all_rows = [list(HEADERS)] + body
    widths = [max(_display_width(row[i]) for row in all_rows) for i in range(len(HEADERS))]

    separator = "+" + "+".join("-" * (width + 2) for width in widths) + "+"

    def make_line(cells: list[str]) -> str:
        rendered: list[str] = []
        for index, cell in enumerate(cells):
            align = "right" if HEADERS[index] in {"人员密度", "LPD", "设备", "conf"} else "left"
            rendered.append(_pad(cell, widths[index], align))
        return "| " + " | ".join(rendered) + " |"

    lines = [separator, make_line(list(HEADERS)), separator]
    lines.extend(make_line(cells) for cells in body)
    lines.append(separator)
    return "\n".join(lines)


def _contains_keyword(name: str, word: str) -> bool:
    """中文按子串；纯 ASCII 词按整词，避免 hits/suite 里的 it 误伤。"""
    if word.isascii() and word.isalnum():
        pattern = rf"(?<![A-Za-z0-9]){re.escape(word)}(?![A-Za-z0-9])"
        return re.search(pattern, name, flags=re.IGNORECASE) is not None
    return word.casefold() in name.casefold()


def _first_non_ac_word(name: str) -> str | None:
    """第一段：排除词第一顺位，命中即返回（保留原词用于备注）。"""
    for word in NON_AC_WORDS:
        if _contains_keyword(name, word):
            return word
    return None


def _match_function(name: str) -> tuple[str, str, int] | None:
    """第二、三段：收集所有功能命中词，取最长；同长按规则先后。"""
    matches: list[tuple[int, int, str, str]] = []
    for rule_index, (function, words) in enumerate(RULE_SPECS):
        for word in words:
            if _contains_keyword(name, word):
                matches.append((len(word), -rule_index, function, word))
    if not matches:
        return None
    # 长度优先；同长时 -rule_index 越大代表规则越靠前
    length, _neg_rule, function, word = max(matches, key=lambda item: (item[0], item[1]))
    return function, word, length


def _base_record(name: str) -> dict[str, Any]:
    return {
        "name": name,
        "judgment": "空调",
        "function": "",
        "density": None,
        "labor": "",
        "lpd": None,
        "equipment": None,
        "conf": None,
        "need_check": False,
        "note": "",
        "exclude_word": None,
        "matched_word": "",
    }


def classify(name: str) -> dict[str, Any]:
    """四段结构：排除词 → 功能规则 → 长词优先 → 兜底与置信度。"""
    name = name.strip().lstrip("\ufeff")
    record = _base_record(name)

    # 1) 排除词第一顺位
    excluded = _first_non_ac_word(name)
    if excluded:
        record.update(
            judgment="非空调",
            function="",
            conf=None,
            need_check=False,
            note=f"排除词：{excluded}",
            exclude_word=excluded,
            matched_word=excluded,
        )
        return record

    # 2) 功能规则按顺序匹配；3) 长词优先在 _match_function 内完成
    matched = _match_function(name)
    if matched is None:
        # 4) 兜底 + 置信度：未识别按办公室，conf=0，必须让用户确认
        density, labor, lpd, equipment = PARAMS["办公室"]
        record.update(
            judgment="空调",
            function="办公室",
            density=density,
            labor=labor,
            lpd=lpd,
            equipment=equipment,
            conf=0.0,
            need_check=True,
            note="← 待确认（未识别，按办公室兜底）",
        )
        return record

    function, word, length = matched
    density, labor, lpd, equipment = PARAMS[function]
    conf = min(1.0, length / max(1, len(name)))

    if conf >= 0.5:
        need_check = False
        note = ""
    elif conf >= 0.25:
        need_check = False
        note = "← 建议看一眼"
    else:
        need_check = True
        note = "← 待确认"

    record.update(
        judgment="空调",
        function=function,
        density=density,
        labor=labor,
        lpd=lpd,
        equipment=equipment,
        conf=conf,
        need_check=need_check,
        note=note,
        matched_word=word,
    )
    return record


def _decode_text(raw: bytes) -> str:
    for encoding in ("utf-8-sig", "gb18030", "utf-8"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _read_text_file(path: Path) -> list[str]:
    raw = path.read_bytes()
    text = _decode_text(raw)
    names: list[str] = []
    for line in text.splitlines():
        name = line.strip().lstrip("\ufeff")
        if name:
            names.append(name)
    return names


def _coerce_name(item: Any) -> str | None:
    if isinstance(item, str):
        name = item.strip()
        return name or None
    if isinstance(item, dict):
        for key in ("name", "房间名", "room", "room_name", "房间"):
            value = item.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None


def _load_rooms_json(path: Path) -> list[str]:
    data = json.loads(_decode_text(path.read_bytes()))
    items: Any = data
    if isinstance(data, dict):
        if isinstance(data.get("name"), str):
            items = [data]
        else:
            for key in ("rooms", "房间", "房间名清单", "data", "items"):
                if isinstance(data.get(key), list):
                    items = data[key]
                    break
            else:
                # 也接受 { "第一培训室": {...}, "XK-01": {...} } 这种以房名为键的对象
                items = list(data.keys())
    if not isinstance(items, list):
        raise ValueError("JSON 顶层应是数组，或含 rooms 数组的对象")

    names: list[str] = []
    for item in items:
        name = _coerce_name(item)
        if name:
            names.append(name)
    return names


def _write_json(path: Path, rows: list[dict[str, Any]], names: list[str]) -> None:
    pending = [room["name"] for room in rows if room["need_check"]]
    non_ac = sum(1 for room in rows if room["judgment"] == "非空调")
    ac = sum(
        1 for room in rows if room["judgment"] == "空调" and not room["need_check"]
    )
    payload = {
        "count": len(rows),
        "ac_count": ac,
        "non_ac_count": non_ac,
        "pending_count": len(pending),
        "pending": pending,
        "rooms": [
            {
                "name": room["name"],
                "judgment": room["judgment"],
                "function": room["function"] or None,
                "density": room["density"],
                "labor": room["labor"] or None,
                "lpd": room["lpd"],
                "equipment": room["equipment"],
                "conf": room["conf"],
                "need_check": room["need_check"],
                "note": room["note"],
                "exclude_word": room["exclude_word"],
            }
            for room in rows
        ],
    }
    path = path.expanduser()
    if not path.is_absolute():
        path = Path.cwd() / path
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    _eprint(f"[输出] 功能建议已写入：{path}")
    _eprint(f"[核对] 输入 {len(names)} 行，输出 {len(rows)} 间。")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="classify_rooms.py",
        description=(
            "按房间名判断功能（培训室/会议室/办公室/餐厅…）、"
            "空调或非空调，并给出人员密度、劳动强度、LPD、设备建议值。"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "示例：\n"
            "  python classify_rooms.py 房间名清单.txt\n"
            "  python classify_rooms.py --name 第一培训室\n"
            "  python classify_rooms.py --json rooms.json --out 功能建议.json\n"
            "\n"
            "四段规则：排除词第一顺位 → 功能规则按顺序 → 长词优先 → 兜底并标待确认。\n"
            "退出码：正常分类恒为 0。"
        ),
    )
    parser.add_argument(
        "rooms_file",
        nargs="?",
        metavar="房间名清单",
        help="文本文件，每行一个房间名（也可用 --name 或 --json）",
    )
    parser.add_argument(
        "--name",
        action="append",
        default=[],
        metavar="房间名",
        help="直接判断一个房间名，可重复给多个",
    )
    parser.add_argument(
        "--json",
        dest="json_in",
        metavar="输入JSON",
        help="从 JSON 读房间名（数组，或含 rooms 数组的对象）",
    )
    parser.add_argument(
        "--out",
        metavar="输出JSON",
        help="把判定与建议值写成 JSON 文件",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    _safe_console()
    parser = build_parser()
    args = parser.parse_args(argv)

    names: list[str] = []
    sources = 0

    if args.rooms_file:
        sources += 1
        path = Path(args.rooms_file).expanduser()
        if not path.is_absolute():
            path = Path.cwd() / path
        if not path.is_file():
            _eprint(f"[错误] 房间名清单不存在：{path}")
            return 0
        try:
            names.extend(_read_text_file(path))
        except OSError as exc:
            _eprint(f"[错误] 房间名清单读不了：{path}（{exc}）")
            return 0

    if args.json_in:
        sources += 1
        path = Path(args.json_in).expanduser()
        if not path.is_absolute():
            path = Path.cwd() / path
        if not path.is_file():
            _eprint(f"[错误] 输入 JSON 不存在：{path}")
            return 0
        try:
            names.extend(_load_rooms_json(path))
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            _eprint(f"[错误] 输入 JSON 读不了或格式不对：{path}（{exc}）")
            return 0

    names.extend(name.strip() for name in args.name if name and name.strip())

    if sources == 0 and not args.name:
        # 没给输入不算分类失败；打帮助并正常退出。
        parser.print_help()
        return 0

    # 保持输入顺序，重复房名也照实保留，避免悄悄改用户清单。
    rows = [classify(name) for name in names if name.strip()]

    print(_render_table(rows))

    non_ac = sum(1 for room in rows if room["judgment"] == "非空调")
    pending = [room["name"] for room in rows if room["need_check"]]
    confirmed_ac = sum(
        1 for room in rows if room["judgment"] == "空调" and not room["need_check"]
    )
    print()
    print(
        f"共 {len(rows)} 间：非空调 {non_ac} 间、待确认 {len(pending)} 间"
        f"（已确认空调 {confirmed_ac} 间）。"
    )
    if pending:
        print(f"待确认 {len(pending)} 间：{'、'.join(pending)}")

    if args.out:
        try:
            _write_json(Path(args.out), rows, names)
        except OSError as exc:
            _eprint(f"[错误] 输出 JSON 写不进去：{exc}")
            return 0

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
