import { type SummaryColumnKind, type SummarySource, type SummaryTable } from '../../contracts/index.js';
/**
 * 简略表「逐间汇总」的锁定布局。来源：真实工程「北京5层办公」的
 * 04_交付/build_summary.py 写出的 04_交付/负荷汇总.xlsx（表头在第 2 行，第 1 行是标题）。
 * 路径、工作表名和列口径集中在这里；没有写死任何工程绝对路径。
 */
export declare const SUMMARY_WORKBOOK_RELATIVE_PATH = "04_\u4EA4\u4ED8/\u8D1F\u8377\u6C47\u603B.xlsx";
export declare const SUMMARY_OVERVIEW_SHEET_NAME = "\u9010\u95F4\u6C47\u603B";
/** 同工作簿的另一张表（全楼逐时）。这里只登记名称，不改写也不并入逐间汇总。 */
export declare const SUMMARY_HOURLY_SHEET_NAME = "\u5168\u697C\u9010\u65F6";
export interface SummaryColumnSpec {
    /** 源表表头（空白归一后精确匹配，单位必须写在表头里，避免 W/kW 混读）。 */
    header: string;
    /** 输出到 SummaryColumn.key；不随显示文案改变。 */
    key: string;
    /** 给界面显示的列名，不含单位。 */
    label: string;
    unit?: string;
    precision?: number;
    kind: SummaryColumnKind;
    /**
     * true = 可相加的数值列（面积、逐间峰值、冬季热负荷）。
     * 冷/热指标是强度量，不标合计；文本列也不标。
     * 注意：本标志不表示源表已经给出合计，是否有合计只看 SummaryTable.totals。
     */
    totals?: boolean;
    /** 缺列即 invalid 的必需列。备注列在真实样本里存在，但允许其它汇总脚本省略。 */
    required: boolean;
}
export declare const SUMMARY_COLUMN_LAYOUT: readonly SummaryColumnSpec[];
export interface ParseSummaryOptions {
    /** 可替换的「逐间汇总」工作表名；默认 SUMMARY_OVERVIEW_SHEET_NAME。 */
    overviewSheetName?: string;
    /** 可替换的列布局；默认 SUMMARY_COLUMN_LAYOUT。 */
    columns?: readonly SummaryColumnSpec[];
}
/** 对整个 xlsx 原始字节做 SHA-256；不依赖 mtime，字节不变指纹就稳定。 */
export declare function fingerprintSummaryWorkbook(bytes: Uint8Array): string;
/**
 * 把「逐间汇总」解析为契约 SummaryTable。任何结构/数据问题抛
 * WorkbenchError('SUMMARY_INVALID')；调用方（服务）把它转成 invalid 视图。
 *
 * 口径：
 * - 第 1 张选定工作表内，前 20 行里找同时含“编号”“房间”的表头行；列按表头文字精确匹配。
 * - 数据行按源表顺序返回；编号是 roomId；显示 label = “编号 房间名”。
 * - 空单元格 → null，数字 0 原样保留为 0。
 * - “合计/总计”行只写入 totals，不进入 rows；源表没有合计行时 totals 严格为 null。
 */
export declare function parseSummaryWorkbook(input: Uint8Array, source: SummarySource, options?: ParseSummaryOptions): SummaryTable;
