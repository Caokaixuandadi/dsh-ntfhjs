import type { RoomSheetReviewFields, RoomSheetState, RoomSheetWarning, SheetJobItem, SheetJobItemStatus, SheetJobStatus, SummaryCell, SummaryColumn, SummaryRow } from '../../contracts/index.js';
import type { BadgeDisplay, Tone } from './types.js';
/** 源表空值（null / 未提供键）的统一占位；绝不显示成 0。 */
export declare const NULL_PLACEHOLDER = "\u2014";
export type SortDirection = 'asc' | 'desc';
export interface SummarySort {
    key: string;
    direction: SortDirection;
}
export declare function isNumericColumn(column: Pick<SummaryColumn, 'kind'>): boolean;
/**
 * 按列元数据格式化单个单元格：
 * - null / undefined → “—”（与数值 0 明确区分）；
 * - 字符串原样显示；
 * - 数值按 precision 固定小数位（固定 en-US，加千分位），不参与任何重算。
 */
export declare function formatSummaryCell(value: SummaryCell | undefined, column: Pick<SummaryColumn, 'kind' | 'precision'>): string;
/** 表头的可读名称（含单位）。 */
export declare function columnAccessibleName(column: Pick<SummaryColumn, 'label' | 'unit'>): string;
/** 比较两个非空单元格（空值在 sortSummaryRows 中始终排在最后，无论升序降序）。 */
export declare function compareSummaryValues(left: SummaryCell | undefined, right: SummaryCell | undefined, column: Pick<SummaryColumn, 'kind'>): number;
/**
 * 规范排序：按列类型（数值列按数值、文本列按中文 Collator）比较；
 * 空值始终排在最后（升序/降序都是），同值保持原始行顺序（稳定）。
 */
export declare function sortSummaryRows(rows: readonly SummaryRow[], columns: readonly SummaryColumn[], sort: SummarySort | null): SummaryRow[];
/**
 * 可见文本筛选：对房间显示名、房间标识以及每个单元格的可见文本（按元数据格式化后）
 * 做大小写不敏感的子串匹配。空白查询返回全部行。筛选不改变任何选择状态。
 */
export declare function filterSummaryRows(rows: readonly SummaryRow[], columns: readonly SummaryColumn[], query: string): SummaryRow[];
/**
 * 导出目录校验：与 05 契约保持一致，必须是绝对路径
 * （Windows 盘符路径、UNC 路径或以 / 开头的 POSIX 路径）。返回去除首尾空白后的路径。
 */
export declare function isAbsoluteDirectoryPath(value: string): boolean;
/** 待核对时的统一提示：这是输入假设需要确认，不是公式或任务失败。 */
export declare const SHEET_REVIEW_CAUTION = "\u8F93\u5165\u5047\u8BBE\u4ECD\u9700\u8BBE\u8BA1\u4EBA\u786E\u8BA4\uFF0C\u786E\u8BA4\u524D\u4E0D\u8981\u76F4\u63A5\u4F7F\u7528\u3002";
/** 解析后的口径评估摘要。只要存在警告或 needsReview===true 就视为“待核对”。 */
export interface SheetReviewSummary {
    warnings: RoomSheetWarning[];
    needsReview: boolean;
    warningCount: number;
}
/**
 * 从 current 状态 / 任务项 / 导出文件（或记录）读取口径评估。
 * 只有既没有警告、needsReview 也不为 true 时才算无保留通过；不提供“忽略警告”入口。
 */
export declare function sheetReviewOf(review: RoomSheetReviewFields | null | undefined): SheetReviewSummary;
/** 成功产出的任务项中仍待核对的数量（按房间项计数，不按警告条数计）。 */
export declare function pendingReviewItemCount(items: readonly SheetJobItem[] | null | undefined): number;
/** 警告来源的中文含义；与 05 `RoomSheetWarning['source']` 一一对应。 */
export declare function describeWarningSource(source: RoomSheetWarning['source'] | string): string;
/**
 * 用于导出文件等“单个产物”的口径徽标。
 * 只有后端明确给出 needsReview=false 或 warnings 数组（空）时才显示绿；两字段都缺失时如实标为未返回。
 */
export declare function describeSheetReview(review: RoomSheetReviewFields | null | undefined): BadgeDisplay;
export declare function describeSheetState(state: RoomSheetState | undefined): BadgeDisplay;
export declare function describeJobItemStatus(status: SheetJobItemStatus, review?: RoomSheetReviewFields | null): BadgeDisplay;
export declare function describeJobStatus(status: SheetJobStatus, items?: readonly SheetJobItem[] | null): BadgeDisplay & {
    tone: Tone;
};
export declare function isTerminalJobStatus(status: string | null | undefined): boolean;
export declare function formatTimestamp(iso: string): string;
export declare function errorMessageOf(error: unknown): {
    message: string;
    code?: string;
};
