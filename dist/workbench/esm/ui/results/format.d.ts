import type { RoomSheetState, SheetJobItemStatus, SheetJobStatus, SummaryCell, SummaryColumn, SummaryRow } from '../../contracts/index.js';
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
export declare function describeSheetState(state: RoomSheetState | undefined): BadgeDisplay;
export declare function describeJobItemStatus(status: SheetJobItemStatus): BadgeDisplay;
export declare function describeJobStatus(status: SheetJobStatus): BadgeDisplay & {
    tone: Tone;
};
export declare function isTerminalJobStatus(status: string | null | undefined): boolean;
export declare function formatTimestamp(iso: string): string;
export declare function errorMessageOf(error: unknown): {
    message: string;
    code?: string;
};
