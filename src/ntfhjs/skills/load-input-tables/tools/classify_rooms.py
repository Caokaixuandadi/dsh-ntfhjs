#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按房间名称给「室内热源参数表_v18」的 C/D 列提供候选建议（仅建议，不写死用户参数）。

现行模板证据：v18 首表「参数录入」C6:C50 的三种建筑类型、D6:D50 的
INDIRECT("功能_"&$C6) 下拉，以及工作簿内「功能清单」「推荐参数取值」两页。
本脚本不再输出 v17 时代的旧功能名（例如员工活动、培训室、设备机房等）。

用法：
    python classify_rooms.py --rooms rooms_final.json --out 建议.json
    python classify_rooms.py --rooms rooms_final.json --overrides 人工修订.json

输出只是候选：高置信关键词也仍需用户确认；低置信/兜底以及人工修订一律带
needs_confirmation=true。脚本不会修改任何工作簿，也不会丢弃未命中关键词的房间。
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Iterable

TEMPLATE_NAME = "室内热源参数表_v18.xlsx"

# 与 v18「功能清单」及 C 列数据验证逐字一致的合法组合。
FUNCTIONS_BY_BUILDING: dict[str, tuple[str, ...]] = {
    "公共建筑": ("办公室", "客房", "大堂（四季厅）", "其他（公共）"),
    "居民医疗": ("病房", "手术室", "医院办公室", "其他（医疗）"),
    "高密度人群建筑": (
        "会议室", "多功能厅", "餐厅", "商场、超市", "教室", "图书馆",
        "体育馆", "健身房", "展览厅", "交通等候室", "其他（高密）",
    ),
}
FUNCTION_TO_BUILDING = {
    function: building
    for building, functions in FUNCTIONS_BY_BUILDING.items()
    for function in functions
}

# v18「推荐参数取值」的摘录（只用于报告参考，不写入 G/H/I/J/K… 任何用户格）。
# density 单位 人/m²；labor 为表内建议且只作参考；lpd/equipment 单位 W/m²。
RECOMMENDATIONS: dict[str, dict[str, Any]] = {
    "办公室": {"density": 0.25, "labor": "极轻", "lpd": 11, "equipment": 15},
    "客房": {"density": 0.067, "labor": "极轻", "lpd": 15, "equipment": 20},
    "大堂（四季厅）": {"density": 0.2, "labor": "轻", "lpd": 15, "equipment": 5},
    "其他（公共）": {"density": 0.1, "labor": "轻", "lpd": 9, "equipment": 5},
    "病房": {"density": 0.0, "labor": "极轻", "lpd": 7, "equipment": 15},
    "手术室": {"density": 0.0, "labor": "中等", "lpd": 15, "equipment": 25},
    "医院办公室": {"density": 0.25, "labor": "极轻", "lpd": 11, "equipment": 15},
    "其他（医疗）": {"density": 0.1, "labor": "轻", "lpd": 9, "equipment": 5},
    "会议室": {"density": 0.4, "labor": "极轻", "lpd": 11, "equipment": 5},
    "多功能厅": {"density": 0.2, "labor": "轻", "lpd": 9, "equipment": 5},
    "餐厅": {"density": 0.4, "labor": "轻", "lpd": 13, "equipment": 5},
    "商场、超市": {"density": 0.33, "labor": "轻", "lpd": 12, "equipment": 10},
    "教室": {"density": 0.4, "labor": "极轻", "lpd": 11, "equipment": 5},
    "图书馆": {"density": 0.2, "labor": "极轻", "lpd": 11, "equipment": 5},
    "体育馆": {"density": 0.5, "labor": "轻", "lpd": 10, "equipment": 5},
    "健身房": {"density": 0.5, "labor": "重", "lpd": 10, "equipment": 5},
    "展览厅": {"density": 0.33, "labor": "轻", "lpd": 12, "equipment": 5},
    "交通等候室": {"density": 0.5, "labor": "轻", "lpd": 9, "equipment": 5},
    "其他（高密）": {"density": 0.5, "labor": "轻", "lpd": 9, "equipment": 5},
}
# 客房按床位数、病房按床位数直接给 G；其余房间不替用户决定人数口径。
DIRECT_HEADCOUNT: dict[str, str] = {"客房": "床位数", "病房": "床位数"}

# 先匹配更具体的关键词；每条规则是 (关键词, 建筑类型, 房间功能, 置信度, 说明)。
# 房间名可能带“1F-”“（空调）”等前后缀，关键词用包含匹配。
_RULES: tuple[tuple[tuple[str, ...], str, str, str, str], ...] = (
    (("手术室", "手术间", "洁净手术", "手术区"), "居民医疗", "手术室", "high", "明确手术用房"),
    (("病房", "留观室", "留观区", "重症监护", "icu", "ccu", "住院部", "住院"), "居民医疗", "病房", "high", "明确病房/住院用房"),
    (("医院办公室", "医生办公室", "医生办", "医生值班室", "护士站", "护士办", "医院办公"), "居民医疗", "医院办公室", "high", "医疗办公/值班用房"),
    (("门诊", "急诊", "药房", "取药", "挂号", "收费处", "检验科", "化验室", "b超", "彩超", "心电图", "放射科", "dr室", "ct室", "核磁", "mri", "治疗室", "处置室", "注射室", "输液室", "换药室", "产房", "牙科", "口腔科", "理疗室"), "居民医疗", "其他（医疗）", "medium", "医疗辅助用房，按推荐表中的医疗兜底项归类"),
    (("会议室", "会议厅", "会议中心", "洽谈室", "洽谈区"), "高密度人群建筑", "会议室", "high", "明确会议用途"),
    (("报告厅", "学术报告厅", "研讨室", "讨论室", "音乐厅", "影剧院", "剧场", "大会厅"), "高密度人群建筑", "会议室", "low", "按会议/观演用途近似归类，请核对实际使用人数与功能"),
    (("多功能厅", "多功能厅堂", "多功能会议厅"), "高密度人群建筑", "多功能厅", "high", "明确多功能厅用途"),
    (("餐厅", "食堂", "餐馆", "咖啡厅", "咖啡馆", "酒吧", "茶室", "包间", "宴会厅", "婚礼堂"), "高密度人群建筑", "餐厅", "high", "餐饮用途"),
    (("商场", "超市", "商店", "商铺", "购物中心", "便利店", "卖场", "专卖店"), "高密度人群建筑", "商场、超市", "high", "商业零售用途"),
    (("图书馆", "书库", "资料室", "阅览室", "自习室", "藏书室"), "高密度人群建筑", "图书馆", "high", "图书/阅览用途"),
    (("教室", "普通教室", "阶梯教室", "多媒体教室", "微机室", "电脑室", "语音室"), "高密度人群建筑", "教室", "high", "明确教学用房"),
    (("实验室", "培训室", "培训教室", "培训中心", "实训室"), "高密度人群建筑", "教室", "medium", "按教学/培训用途近似归类为教室，请核对"),
    (("体育馆", "篮球馆", "羽毛球馆", "排球馆", "网球馆", "乒乓球馆", "体育场"), "高密度人群建筑", "体育馆", "high", "体育场馆用途"),
    (("游泳馆", "游泳池", "游泳"), "高密度人群建筑", "体育馆", "medium", "按体育馆候选归类，请核对游泳馆的实际使用与新风口径"),
    (("健身房", "健身中心", "体操房", "舞蹈房", "瑜伽室", "舞蹈室", "活动室", "员工活动"), "高密度人群建筑", "健身房", "medium", "按健身/活动用途近似归类，请核对"),
    (("展览厅", "展厅", "展览馆", "展览室", "陈列室", "博物馆", "美术馆", "规划馆", "科技馆"), "高密度人群建筑", "展览厅", "high", "展览用途"),
    (("交通等候室", "等候室", "候车室", "候车厅", "候机厅", "候船厅", "候车", "候机", "候船"), "高密度人群建筑", "交通等候室", "high", "交通/公共等候用途"),
    (("等候区", "候诊区", "候诊室", "候诊厅"), "高密度人群建筑", "交通等候室", "medium", "按公共等候用途近似归类，请核对"),
    (("客房", "旅馆客房", "宾馆客房", "标准间", "双人间", "单人间", "大床房", "套房", "行政房", "总统套房"), "公共建筑", "客房", "high", "旅馆客房用途；G 列按床位数直接填写"),
    (("大堂", "四季厅", "门厅", "大堂吧", "接待大厅", "中庭", "前厅", "总服务台"), "公共建筑", "大堂（四季厅）", "high", "门厅/大堂用途"),
    (("办公室", "办公区", "工作室", "经理室", "行政办公室", "财务室", "档案室", "值班室", "物业办公室", "办公"), "公共建筑", "办公室", "high", "明确办公用途"),
    (("设备机房", "机房", "配电间", "配电室", "配电房", "水泵房", "空调机房", "电梯机房", "弱电间", "强电间", "排烟机房", "正压机房", "发电机房", "制冷机房", "锅炉房", "换热站", "水箱间", "消防泵房", "新风机房"), "公共建筑", "", "high", "疑似设备/机房，通常不作为空调房间；本行不删除、不建议室内热源功能，请用户确认是否属于空调范围"),
    (("卫生间", "厕所", "洗手间", "楼梯间", "楼梯", "电梯厅", "电梯前室", "合用前室", "走廊", "走道", "连廊", "管井", "强弱电井", "车库", "地下车库"), "公共建筑", "", "high", "疑似非空调辅助空间；本行不删除，请用户确认是否纳入计算"),
)

# 没有关键词时只给兜底候选，必须请用户确认；不会替用户设定建筑类型。
_FALLBACKS = {
    "公共建筑": ("其他（公共）", "低置信兜底：未命中明确关键词，仅给公共建筑“其他（公共）”候选"),
    "居民医疗": ("其他（医疗）", "低置信兜底：未命中明确关键词，仅给居民医疗“其他（医疗）”候选"),
    "高密度人群建筑": ("其他（高密）", "低置信兜底：未命中明确关键词，仅给高密度人群建筑“其他（高密）”候选"),
}


def _normalise_name(name: str) -> str:
    text = re.sub(r"[\s\u3000·・,，。;；:：()（）\[\]【】<>《》\-—_/\\]+", "", name).lower()
    return text


def _room_records(data: Any) -> list[dict[str, Any]]:
    """兼容 rooms_final.json 的常见外形；房间条目原样保留，不做筛选。"""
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


def _normalise_overrides(raw: Any) -> dict[str, dict[str, Any]]:
    """人工修订可按 id 或房间名索引：{名字: {building_type?, function?}}。"""
    if raw is None:
        return {}
    if isinstance(raw, list):
        entries: Iterable[tuple[Any, Any]] = (
            (item.get("id", item.get("name")), item) for item in raw if isinstance(item, dict)
        )
    elif isinstance(raw, dict):
        entries = raw.items()
    else:
        raise ValueError("overrides 需要是对象或数组")
    result: dict[str, dict[str, Any]] = {}
    for key, value in entries:
        if not isinstance(value, dict):
            raise ValueError(f"overrides[{key}] 需要是对象")
        if not key:
            raise ValueError("overrides 条目缺少房间 id/名称")
        result[str(key)] = dict(value)
    return result


def _recommendation(function: str) -> dict[str, Any]:
    if function not in RECOMMENDATIONS:
        return {}
    rec = dict(RECOMMENDATIONS[function])
    rec["people_basis"] = DIRECT_HEADCOUNT.get(function, "按人员密度建议值 × 面积，须用户确认")
    rec["note"] = "仅为 v18「推荐参数取值」摘录，不是规范强制值，也未写入工作簿"
    return rec


def classify_room(
    room: dict[str, Any],
    *,
    overrides: dict[str, dict[str, Any]] | None = None,
    forced_building_type: str | None = None,
) -> dict[str, Any]:
    """返回一间房的纯数据建议；不会改 room 或写文件。"""
    name = str(room.get("name", "")).strip()
    if not name:
        raise ValueError("房间缺少名称")
    if forced_building_type is not None and forced_building_type not in FUNCTIONS_BY_BUILDING:
        raise ValueError(f"未知建筑类型：{forced_building_type}")
    room_id = room.get("id")
    override = None
    if overrides:
        for key in (str(room_id) if room_id is not None else None, name):
            if key is not None and key in overrides:
                override = overrides[key]
                break
    result: dict[str, Any] = {
        "id": room_id,
        "name": name,
        "building_type": None,
        "function": None,
        "confidence": "low",
        "needs_confirmation": True,
        "changed": False,
        "matched_keyword": None,
        "reason": "",
        "recommendation": None,
    }
    if override is not None:
        building = override.get("building_type", override.get("buildingType"))
        function = override.get("function")
        if building is None and function is None:
            raise ValueError(f"overrides[{name}] 至少给出 building_type 或 function")
        if function in (None, ""):
            # 不指定功能的显式修订：不写 D，保留待确认。
            building = building or None
            if building is not None and building not in FUNCTIONS_BY_BUILDING:
                raise ValueError(f"overrides[{name}] 的 building_type 非法：{building}")
            result.update(
                building_type=building, function=None, confidence="user_override",
                needs_confirmation=True, changed=True, matched_keyword=None,
                reason="人工修订为不指定功能，请用户确认并在工作台选择",
            )
            return result
        if building is None:
            building = FUNCTION_TO_BUILDING.get(str(function))
        if building not in FUNCTIONS_BY_BUILDING or str(function) not in FUNCTIONS_BY_BUILDING[building]:
            raise ValueError(f"overrides[{name}] 的功能 {function!r} 不属于 v18 建筑类型 {building!r}")
        result.update(
            building_type=building, function=str(function), confidence="user_override",
            needs_confirmation=True, changed=True, matched_keyword=None,
            reason="人工修订/变更，必须由用户确认",
        )
        result["recommendation"] = _recommendation(str(function))
        return result

    normalised = _normalise_name(name)
    for keywords, building, function, confidence, reason in _RULES:
        for keyword in keywords:
            probe = _normalise_name(keyword)
            if probe and probe in normalised:
                result.update(
                    building_type=building, function=function or None,
                    confidence=confidence, needs_confirmation=(confidence != "high") or not function,
                    matched_keyword=keyword, reason=reason,
                )
                result["recommendation"] = _recommendation(function) if function else None
                return result
    if forced_building_type is not None:
        function, reason = _FALLBACKS[forced_building_type]
        result.update(
            building_type=forced_building_type, function=function, confidence="low",
            needs_confirmation=True, matched_keyword=None, reason=reason,
        )
        result["recommendation"] = _recommendation(function)
        return result
    result.update(
        building_type=None, function=None, confidence="low", needs_confirmation=True,
        matched_keyword=None,
        reason="未命中关键词；未猜建筑类型和房间功能，请用户选择 C/D 列",
    )
    return result


def classify_rooms(
    rooms: Iterable[dict[str, Any]],
    *,
    overrides: dict[str, dict[str, Any]] | None = None,
    forced_building_type: str | None = None,
) -> list[dict[str, Any]]:
    return [
        classify_room(room, overrides=overrides, forced_building_type=forced_building_type)
        for room in rooms
    ]


def _main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="为室内热源参数表 v18 的 C/D 列给出候选建议（不改工作簿，不替用户确认）"
    )
    parser.add_argument("--rooms", required=True, help="rooms_final.json 或含 rooms 数组的 JSON")
    parser.add_argument("--out", help="建议 JSON 输出路径（可选）")
    parser.add_argument("--overrides", help="人工修订 JSON（按 id/房间名），修订项一律 needs_confirmation=true")
    parser.add_argument("--building-type", choices=list(FUNCTIONS_BY_BUILDING),
                        help="只对未命中关键词的房间指定兜底建筑类型（仍为低置信、需用户确认）")
    args = parser.parse_args(argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except (AttributeError, ValueError):
        pass
    try:
        rooms = load_rooms(args.rooms)
        overrides = None
        if args.overrides:
            with open(args.overrides, "r", encoding="utf-8-sig") as stream:
                overrides = _normalise_overrides(json.load(stream))
        suggestions = classify_rooms(rooms, overrides=overrides, forced_building_type=args.building_type)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f"错误：{error}", file=sys.stderr)
        return 2
    summary = {
        "total": len(suggestions),
        "with_function": sum(1 for item in suggestions if item["function"]),
        "needs_confirmation": sum(1 for item in suggestions if item["needs_confirmation"]),
    }
    payload = {
        "template": TEMPLATE_NAME,
        "mode": "advisory_only",
        "user_confirmation_required": True,
        "summary": summary,
        "rooms": suggestions,
    }
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        try:
            out = Path(args.out)
            out.parent.mkdir(parents=True, exist_ok=True)
            # 建议文件不是工作簿；仍不覆盖已有文件，避免抹掉人工修订记录。
            with open(out, "x", encoding="utf-8") as stream:
                stream.write(text + "\n")
        except FileExistsError:
            print(f"错误：建议文件已存在，不覆盖：{args.out}", file=sys.stderr)
            return 2
        except OSError as error:
            print(f"错误：无法写建议文件：{error}", file=sys.stderr)
            return 2
        print(f"已写建议（待用户确认）：{out}（{summary['total']} 间，{summary['needs_confirmation']} 间待确认）")
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
