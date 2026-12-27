import type { SummaryTable as SummaryTableData } from '../../contracts/index.js';
import { type SummarySort } from './format.js';
/**
 * 简略表里的勾选能力由上层注入（本组件不认识任务，也不直接改选择状态）：
 * - 表头复选框只作用于“当前筛选结果”（跨分页）中 canSelect 为真的房间；
 * - 筛选之外已选的房间不受影响；
 * - 任务启动/运行期间 disabled 为真，所有复选框锁定。
 */
export interface SummarySelectionControl {
    selectedIds: ReadonlySet<string>;
    canSelect: (roomId: string) => boolean;
    disabled?: boolean;
    onToggle: (roomId: string) => void;
    onSetSelected: (roomIds: string[], selected: boolean) => void;
}
export interface SummaryTableProps {
    table: SummaryTableData;
    /** 每页最多显示多少行（默认 50）。仅影响显示，不改变后端数据。 */
    pageSize?: number;
    /** 受控筛选文本；不传则由本组件自管（独立使用时）。 */
    query?: string;
    onQueryChange?: (query: string) => void;
    /** 受控排序；不传则由本组件自管。传 null 表示不排序。 */
    sort?: SummarySort | null;
    onSortChange?: (sort: SummarySort | null) => void;
    /** 传入后在首列渲染真正的复选框（表头全选当前筛选结果 + 逐行选择）。 */
    selection?: SummarySelectionControl;
}
/**
 * 08 简略表：只读展示 SummaryView.ready 的 table。
 * - 列顺序、label、unit、precision 全部来自后端元数据；
 * - 数值按 precision 格式化显示，绝不修改后端数值、不重新求和；
 * - totals 为 null 时绝不显示合计行，也不自行求和；
 * - 支持点击表头排序（数值列按数值、文本列按中文排序，空值始终在最后），
 *   以及按可见文本筛选；排序/筛选只影响界面显示。
 */
export declare function SummaryTable({ table, pageSize, query: controlledQuery, onQueryChange, sort: controlledSort, onSortChange, selection, }: SummaryTableProps): import("react").JSX.Element;
export default SummaryTable;
