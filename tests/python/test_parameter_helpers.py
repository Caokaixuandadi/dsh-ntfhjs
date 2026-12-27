"""现行模板上的参数录入预填回归测试（只读已安装模板，只写临时目录）。

运行：
  <python> -m unittest discover -s tests/python -p "test_parameter_helpers.py" -v

需要 ntfhjs 已在 DSH_HOME（默认 ~/.dsh）下装好真实模板；模板缺失时整组跳过。
测试不会改已安装模板、真实工程或工作台交接路径。
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ROOT / "src" / "ntfhjs" / "skills" / "load-input-tables" / "tools"
if str(TOOLS) not in sys.path:
    sys.path.insert(0, str(TOOLS))

import classify_rooms  # noqa: E402
import fill_enclosure  # noqa: E402
import fill_heat  # noqa: E402

DSH_HOME = Path(os.environ.get("DSH_HOME") or (Path.home() / ".dsh"))
TEMPLATES = DSH_HOME / "ntfhjs" / "模板"
V7 = TEMPLATES / "围护结构参数录入表_v7.xlsx"
V18 = TEMPLATES / "室内热源参数表_v18.xlsx"
TEMPLATES_AVAILABLE = V7.is_file() and V18.is_file()
SKIP_REASON = f"未找到已安装的现行 v7/v18 模板：{TEMPLATES}"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path: Path, value: object) -> Path:
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    return path


@unittest.skipUnless(TEMPLATES_AVAILABLE, SKIP_REASON)
class EnclosureV7PrefillTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.rooms = write_json(
            self.dir / "rooms_final.json",
            {"rooms": [
                {"id": "AC-01", "name": "办公室101", "area": 36.5, "height": 3.3, "floor": 1, "shgc": 0.3828},
                {"id": "AC-02", "name": "会议室201", "area": 48, "floor": 2, "sc": 0.5},
                {"id": "AC-03", "name": "客房301", "area": 28.5, "net_height": 2.8, "shgc": 0.45},
            ]},
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_prefills_true_v7_columns_and_preserves_template(self) -> None:
        out = self.dir / "工作台记录" / "输入" / "围护结构参数录入表_v7.xlsx"
        before = sha(V7)
        report = fill_enclosure.build_prefill(V7, self.rooms, out)
        self.assertEqual(sha(V7), before, "只读模板不得被修改")

        original = load_workbook(V7, data_only=False)
        result = load_workbook(out, data_only=False)
        self.assertEqual(result.sheetnames, original.sheetnames)
        self.assertEqual(result.sheetnames[0], "围护参数")
        ws, source = result.worksheets[0], original.worksheets[0]
        self.assertEqual(ws.max_row, 44)
        self.assertEqual(ws.max_column, 32)

        # 示例房必须被清掉；A/C 是真实 v7 列位（不是 v6 的偏移列）。
        self.assertEqual([ws.cell(row, 1).value for row in range(5, 45)][:4], ["办公室101", "会议室201", "客房301", None])
        self.assertEqual([ws.cell(row, 3).value for row in range(5, 9)], [36.5, 48, 28.5, None])
        self.assertNotIn("1F-01", [ws.cell(row, 1).value for row in range(5, 45)])

        # 有明确值时按列写；缺少的文件/图纸事实不得变成猜测值。
        self.assertEqual([ws.cell(5, c).value for c in range(1, 5)], ["办公室101", 1, 36.5, 3.3])
        self.assertEqual(ws.cell(5, 12).value, 0.3828)
        self.assertEqual(ws.cell(6, 2).value, 2)
        self.assertIsNone(ws.cell(6, 4).value)
        self.assertIsNone(ws.cell(6, 12).value, "只有 sc 时不能拿 SC×0.87 写 SHGC")
        self.assertEqual(ws.cell(7, 4).value, 2.8)
        self.assertEqual(ws.cell(7, 12).value, 0.45)
        self.assertEqual(fill_enclosure.LAST_COL, 32)

        # 其他用户/程序列保持模板默认（未把面积等错写到 G、S 或 AA）。
        for col in (6, 7, 8, 9, 10, 11, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 27, 28, 29, 30):
            self.assertEqual(ws.cell(6, col).value, source.cell(6, col).value, f"第 {col} 列不应被预填器写入")
        self.assertEqual(ws.cell(5, 7).value, source.cell(6, 7).value)
        self.assertEqual(ws.cell(5, 19).value, source.cell(6, 19).value, "S 换气次数保留模板默认，不用图纸猜填")
        self.assertEqual(ws.cell(5, 28).value, 1)

        # E 体积、AF 外门附加率仍是模板公式；只读样式/校验/其他表保留。
        for row in range(5, 45):
            self.assertEqual(ws.cell(row, 5).value, source.cell(row, 5).value, f"E{row} 公式")
            self.assertEqual(ws.cell(row, 32).value, source.cell(row, 32).value, f"AF{row} 公式")
            for col in range(1, 33):
                self.assertEqual(
                    fill_enclosure._style_signature(ws.cell(row, col)),
                    fill_enclosure._style_signature(source.cell(row, col)),
                    f"样式 {ws.cell(row, col).coordinate}",
                )
        self.assertEqual(
            len(ws.data_validations.dataValidation),
            len(source.data_validations.dataValidation),
        )
        self.assertEqual(
            ws.data_validations.dataValidation[0].formula1,
            source.data_validations.dataValidation[0].formula1,
        )
        for name in original.sheetnames[1:]:
            self.assertEqual(
                [[c.value for c in row] for row in result[name].iter_rows()],
                [[c.value for c in row] for row in original[name].iter_rows()],
                f"只读参考表 {name} 不得被改写",
            )
        self.assertEqual(report["missing_height"], ["会议室201"])

    def test_refuses_to_overwrite_existing_handoff_or_template(self) -> None:
        out = self.dir / "围护结构参数录入表_v7.xlsx"
        fill_enclosure.build_prefill(V7, self.rooms, out)
        original_bytes = out.read_bytes()
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, self.rooms, out)
        self.assertEqual(out.read_bytes(), original_bytes, "已有工作台交接文件必须原样保留")
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, self.rooms, V7)
        self.assertTrue(V7.is_file())

    def test_rejects_missing_area_duplicate_names_and_too_many_rooms(self) -> None:
        bad_area = write_json(self.dir / "bad_area.json", [{"name": "A", "height": 3.3}])
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, bad_area, self.dir / "missing.xlsx")
        self.assertFalse((self.dir / "missing.xlsx").exists())

        duplicate = write_json(self.dir / "duplicate.json", [{"name": "A", "area": 10}, {"name": "A", "area": 20}])
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, duplicate, self.dir / "duplicate.xlsx")
        self.assertFalse((self.dir / "duplicate.xlsx").exists())

        many = write_json(self.dir / "many.json", [{"name": f"R{i}", "area": 10} for i in range(41)])
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, many, self.dir / "many.xlsx")
        self.assertFalse((self.dir / "many.xlsx").exists())

    def test_shgc_must_be_explicit_and_in_range(self) -> None:
        invalid = write_json(self.dir / "bad_shgc.json", [{"name": "A", "area": 10, "shgc": 1.2}])
        with self.assertRaises(fill_enclosure.PrefillError):
            fill_enclosure.build_prefill(V7, invalid, self.dir / "bad_shgc.xlsx")
        self.assertFalse((self.dir / "bad_shgc.xlsx").exists())


@unittest.skipUnless(TEMPLATES_AVAILABLE, SKIP_REASON)
class HeatV18PrefillAndClassifierTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.rooms = write_json(
            self.dir / "rooms_final.json",
            [
                {"id": "AC-01", "name": "办公室101", "area": 36.5},
                {"id": "AC-02", "name": "会议室201", "area": 48},
                {"id": "AC-03", "name": "客房301", "area": 28.5},
                {"id": "AC-04", "name": "设备机房", "area": 18},
                {"id": "AC-05", "name": "培训室", "area": 25},
                {"id": "AC-06", "name": "未命名用途空间", "area": 40},
            ],
        )

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_v18_template_options_and_reference_lists_stay_current(self) -> None:
        wb = load_workbook(V18, data_only=False)
        ws = wb.worksheets[0]
        self.assertEqual(ws.title, "参数录入")
        self.assertEqual(ws.max_row, 50)
        self.assertEqual(ws.max_column, 34)
        validations = {str(dv.sqref): dv.formula1 for dv in ws.data_validations.dataValidation}
        self.assertEqual(validations["C6:C50"], '"公共建筑,居民医疗,高密度人群建筑"')
        self.assertEqual(validations["H6:H50"], '"静坐,极轻,轻,中等,重"')
        self.assertIn("24 小时连续", validations["E6:E50"])

        options = wb["功能清单"]
        for column, (building, functions) in enumerate(classify_rooms.FUNCTIONS_BY_BUILDING.items()):
            sheet_functions = tuple(
                options.cell(row, column + 1).value
                for row in range(2, 2 + len(functions))
            )
            self.assertEqual(sheet_functions, functions, f"{building} 功能清单")

        reference = wb["推荐参数取值"]
        for row in range(4, 23):
            function = reference.cell(row, 1).value
            recommendation = classify_rooms.RECOMMENDATIONS[function]
            self.assertEqual(recommendation["density"], reference.cell(row, 2).value, function)
            self.assertEqual(recommendation["labor"], reference.cell(row, 3).value, function)
            self.assertEqual(recommendation["lpd"], reference.cell(row, 9).value, function)
            self.assertEqual(recommendation["equipment"], reference.cell(row, 11).value, function)

    def test_classifier_only_suggests_legal_current_functions_and_flags_uncertainty(self) -> None:
        rooms = classify_rooms.load_rooms(self.rooms)
        result = {r["name"]: r for r in classify_rooms.classify_rooms(rooms)}

        for item in result.values():
            if item["function"]:
                self.assertIn(item["building_type"], classify_rooms.FUNCTIONS_BY_BUILDING)
                self.assertIn(item["function"], classify_rooms.FUNCTIONS_BY_BUILDING[item["building_type"]])
                self.assertIn(item["recommendation"]["labor"], ("静坐", "极轻", "轻", "中等", "重"))
            if item["confidence"] != "high":
                self.assertTrue(item["needs_confirmation"], item["name"])

        self.assertEqual((result["办公室101"]["building_type"], result["办公室101"]["function"]), ("公共建筑", "办公室"))
        self.assertEqual((result["会议室201"]["building_type"], result["会议室201"]["function"]), ("高密度人群建筑", "会议室"))
        self.assertEqual((result["客房301"]["building_type"], result["客房301"]["function"]), ("公共建筑", "客房"))
        self.assertTrue(result["培训室"]["needs_confirmation"], "培训→教室是近似候选")
        self.assertEqual(result["培训室"]["function"], "教室")
        # 非空调候选不猜功能、不删行，但要用户确认。
        self.assertIsNone(result["设备机房"]["function"])
        self.assertTrue(result["设备机房"]["needs_confirmation"])
        self.assertIsNone(result["未命名用途空间"]["function"])
        self.assertIn("未命名用途空间", result)

        default_unknown = classify_rooms.classify_room({"name": "普通房间"})
        self.assertIsNone(default_unknown["function"])
        self.assertIsNone(default_unknown["building_type"])
        forced = classify_rooms.classify_room({"name": "普通房间"}, forced_building_type="公共建筑")
        self.assertEqual(forced["function"], "其他（公共）")
        self.assertEqual(forced["confidence"], "low")
        self.assertTrue(forced["needs_confirmation"])

        override = classify_rooms.classify_room(rooms[2], overrides={"AC-03": {"function": "病房"}})
        self.assertEqual((override["building_type"], override["function"]), ("居民医疗", "病房"))
        self.assertTrue(override["changed"])
        self.assertTrue(override["needs_confirmation"])
        self.assertEqual(override["confidence"], "user_override")
        with self.assertRaises(ValueError):
            classify_rooms.classify_room(rooms[0], overrides={"AC-01": {"function": "极重"}})

        # 客房/病房口径是直接人数，不套密度×面积。
        self.assertEqual(classify_rooms.DIRECT_HEADCOUNT, {"客房": "床位数", "病房": "床位数"})

    def test_prefills_only_A_and_D_and_preserves_formulas_users_styles(self) -> None:
        out = self.dir / "工作台记录" / "输入" / "室内热源参数表_v18.xlsx"
        before = sha(V18)
        report = fill_heat.build_prefill(V18, self.rooms, out)
        self.assertEqual(sha(V18), before, "只读模板不得被修改")

        original = load_workbook(V18, data_only=False)
        result = load_workbook(out, data_only=False)
        self.assertEqual(result.sheetnames, original.sheetnames)
        ws, source = result.worksheets[0], original.worksheets[0]
        self.assertEqual(ws.max_row, 50)
        self.assertEqual(ws.max_column, 34)
        expected_names = ["办公室101", "会议室201", "客房301", "设备机房", "培训室", "未命名用途空间"]
        self.assertEqual([ws.cell(row, 1).value for row in range(6, 51)][:6], expected_names)
        self.assertEqual([ws.cell(row, 4).value for row in range(6, 51)][:6], ["办公室", "会议室", "客房", None, "教室", None])
        self.assertIsNone(ws.cell(9, 4).value, "设备机房不预填 D")
        self.assertIsNone(ws.cell(11, 4).value, "未命中关键词不预填 D")

        # 用户列 B/C/E/F/G/H 全程不写；G..M 公式原样保留（含普通功能 G 与客房 G 的差别）。
        for row in range(6, 51):
            for col in (2, 3, 5, 6, 8):
                self.assertIsNone(ws.cell(row, col).value, f"{ws.cell(row, col).coordinate} 不能由预填器写入")
            for col in fill_heat.FORMULA_COLS:
                self.assertEqual(ws.cell(row, col).value, source.cell(row, col).value, f"{ws.cell(row, col).coordinate} 公式")
            for col in range(14, 35):
                self.assertEqual(ws.cell(row, col).value, source.cell(row, col).value, f"{ws.cell(row, col).coordinate} 用户默认值")
        self.assertIn('IF(OR($D6="客房",$D6="病房"),"",VLOOKUP', ws.cell(6, 7).value)
        self.assertEqual(ws.cell(6, 33).value, 17.4)
        self.assertEqual(ws.cell(6, 34).value, 12)

        # 样式、数据验证、定义名称、其他参考表均仍在。
        for row in range(6, 51):
            for col in range(1, 35):
                self.assertEqual(
                    fill_heat._style_signature(ws.cell(row, col)),
                    fill_heat._style_signature(source.cell(row, col)),
                    f"样式 {ws.cell(row, col).coordinate}",
                )
        self.assertEqual(len(ws.data_validations.dataValidation), len(source.data_validations.dataValidation))
        for key in ("功能_公共建筑", "功能_居民医疗", "功能_高密度人群建筑"):
            self.assertIn(key, result.defined_names)
        self.assertEqual(
            [[c.value for c in row] for row in result["劳动强度"].iter_rows()],
            [[c.value for c in row] for row in original["劳动强度"].iter_rows()],
        )
        self.assertTrue(any(not x["needs_confirmation"] for x in report["prefilled_functions"]))
        self.assertTrue(any(x["needs_confirmation"] for x in report["prefilled_functions"]))

    def test_overrides_are_marked_changed_and_existing_output_is_not_overwritten(self) -> None:
        out = self.dir / "heat.xlsx"
        rooms = write_json(self.dir / "one.json", [{"id": "AC-03", "name": "客房301", "area": 28.5}])
        report = fill_heat.build_prefill(V18, rooms, out, overrides={"AC-03": {"function": "病房"}})
        item = report["prefilled_functions"][0]
        self.assertEqual((item["building_type_suggestion"], item["function"]), ("居民医疗", "病房"))
        self.assertTrue(item["changed"])
        self.assertTrue(item["needs_confirmation"])
        original_bytes = out.read_bytes()
        self.assertEqual(load_workbook(out, data_only=False).worksheets[0]["D6"].value, "病房")
        with self.assertRaises(fill_heat.PrefillError):
            fill_heat.build_prefill(V18, rooms, out)
        self.assertEqual(out.read_bytes(), original_bytes, "已有工作台交接文件必须原样保留")

    def test_rejects_too_many_rooms_and_duplicates(self) -> None:
        many = write_json(self.dir / "many18.json", [{"name": f"R{i}", "area": 10} for i in range(46)])
        with self.assertRaises(fill_heat.PrefillError):
            fill_heat.build_prefill(V18, many, self.dir / "many18.xlsx")
        self.assertFalse((self.dir / "many18.xlsx").exists())

        duplicate = write_json(self.dir / "dup18.json", [{"name": "A", "area": 10}, {"name": "A", "area": 20}])
        with self.assertRaises(fill_heat.PrefillError):
            fill_heat.build_prefill(V18, duplicate, self.dir / "dup18.xlsx")
        self.assertFalse((self.dir / "dup18.xlsx").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
