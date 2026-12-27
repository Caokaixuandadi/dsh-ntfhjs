import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo, useState } from 'react';
import { NULL_PLACEHOLDER, columnAccessibleName, filterSummaryRows, formatSummaryCell, formatTimestamp, isNumericColumn, sortSummaryRows, } from './format.js';
import { EmptyHint, mutedText } from './shared.js';
const DEFAULT_PAGE_SIZE = 50;
function cellText(value, column) {
    return formatSummaryCell(value, column);
}
/**
 * 08 简略表：只读展示 SummaryView.ready 的 table。
 * - 列顺序、label、unit、precision 全部来自后端元数据；
 * - 数值按 precision 格式化显示，绝不修改后端数值、不重新求和；
 * - totals 为 null 时绝不显示合计行，也不自行求和；
 * - 支持点击表头排序（数值列按数值、文本列按中文排序，空值始终在最后），
 *   以及按可见文本筛选；排序/筛选只影响界面显示。
 */
export function SummaryTable({ table, pageSize = DEFAULT_PAGE_SIZE, query: controlledQuery, onQueryChange, sort: controlledSort, onSortChange, selection, }) {
    const [internalSort, setInternalSort] = useState(null);
    const [internalQuery, setInternalQuery] = useState('');
    const [page, setPage] = useState(0);
    const sort = controlledSort !== undefined ? controlledSort : internalSort;
    const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
    const columns = table.columns;
    const safePageSize = Math.max(1, Math.floor(pageSize) || DEFAULT_PAGE_SIZE);
    const visibleRows = useMemo(() => sortSummaryRows(filterSummaryRows(table.rows, columns, query), columns, sort), [table.rows, columns, sort, query]);
    const pageCount = Math.max(1, Math.ceil(visibleRows.length / safePageSize));
    const currentPage = Math.min(page, pageCount - 1);
    const start = currentPage * safePageSize;
    const pageRows = visibleRows.slice(start, start + safePageSize);
    const applyQuery = (next) => {
        if (controlledQuery === undefined)
            setInternalQuery(next);
        onQueryChange?.(next);
        setPage(0);
    };
    const applySort = (next) => {
        if (controlledSort === undefined)
            setInternalSort(next);
        onSortChange?.(next);
        setPage(0);
    };
    const toggleSort = (key) => {
        const next = sort && sort.key === key
            ? { key, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
            : { key, direction: 'asc' };
        applySort(next);
    };
    const hasFilter = query.trim().length > 0;
    // ---- 选择（可选）：表头复选框只作用于当前筛选结果中可选的房间（跨分页） ----
    const selectableVisibleIds = useMemo(() => (selection ? visibleRows.filter((row) => selection.canSelect(row.roomId)).map((row) => row.roomId) : []), [selection, visibleRows]);
    const selectedVisibleCount = useMemo(() => (selection ? selectableVisibleIds.filter((id) => selection.selectedIds.has(id)).length : 0), [selectableVisibleIds, selection]);
    const headerChecked = selectableVisibleIds.length > 0 && selectedVisibleCount === selectableVisibleIds.length;
    const headerIndeterminate = selectedVisibleCount > 0 && !headerChecked;
    const selectionDisabled = selection ? Boolean(selection.disabled) : true;
    const headerDisabled = selectionDisabled || !selection || selectableVisibleIds.length === 0;
    const headerLabel = !selection
        ? ''
        : selectableVisibleIds.length === 0
            ? '当前筛选结果中没有可生成计算书的房间'
            : headerChecked
                ? `取消全选当前筛选结果中的 ${selectableVisibleIds.length} 间可生成房间`
                : `全选当前筛选结果中的 ${selectableVisibleIds.length} 间可生成房间`;
    const columnCount = columns.length + (selection ? 1 : 0);
    return (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }, children: [_jsxs("div", { style: {
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 10,
                    fontSize: 13,
                }, children: [_jsxs("label", { style: { display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 260px', minWidth: 0 }, children: [_jsx("span", { style: { color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))', whiteSpace: 'nowrap' }, children: "\u7B5B\u9009" }), _jsx("input", { className: "ntfhjs-input", type: "search", value: query, onChange: (event) => applyQuery(event.target.value), placeholder: "\u6309\u623F\u95F4\u540D\u79F0\u3001\u7F16\u53F7\u6216\u4EFB\u4E00\u5217\u5185\u5BB9\u7B5B\u9009", "aria-label": "\u7B5B\u9009\u7B80\u7565\u8868\u623F\u95F4", style: { flex: 1, minWidth: 120 } })] }), _jsxs("span", { "aria-live": "polite", "data-testid": "summary-status-line", style: { color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))', whiteSpace: 'nowrap' }, children: ["\u5171 ", table.rows.length, " \u4E2A\u623F\u95F4", hasFilter ? ` · 筛选后 ${visibleRows.length} 个` : '', sort ? ` · 已按「${columns.find((c) => c.key === sort.key)?.label ?? sort.key}」${sort.direction === 'asc' ? '升序' : '降序'}` : ' · 未排序'] }), hasFilter || sort ? (_jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => {
                            applyQuery('');
                            applySort(null);
                        }, children: "\u6E05\u9664\u7B5B\u9009\u4E0E\u6392\u5E8F" })) : null] }), selection ? (_jsxs("p", { style: mutedText({ margin: 0, fontSize: 12 }), "data-testid": "selection-hint", children: ["\u8868\u5934\u590D\u9009\u6846\u53EA\u4F5C\u7528\u4E8E\u5F53\u524D\u7B5B\u9009\u7ED3\u679C\uFF08", visibleRows.length, " \u95F4\uFF0C\u5176\u4E2D ", selectableVisibleIds.length, " \u95F4\u53EF\u751F\u6210\uFF09\uFF0C\u4E0D\u4F1A\u53D6\u6D88\u7B5B\u9009\u4E4B\u5916\u5DF2\u9009\u7684\u623F\u95F4\uFF1B\u5355\u884C\u590D\u9009\u6846\u53EA\u5207\u6362\u8BE5\u623F\u95F4\u3002\u5F53\u524D\u7B5B\u9009\u7ED3\u679C\u4E2D\u5DF2\u9009 ", selectedVisibleCount, " \u95F4\u3002"] })) : null, table.rows.length === 0 ? (_jsx(EmptyHint, { children: "\u7B80\u7565\u8868\u5DF2\u5C31\u7EEA\uFF0C\u4F46\u6E90\u8868\u4E2D\u6CA1\u6709\u4EFB\u4F55\u623F\u95F4\u884C\u3002" })) : visibleRows.length === 0 ? (_jsxs(EmptyHint, { children: ["\u6CA1\u6709\u7B26\u5408\u300C", query.trim(), "\u300D\u7684\u623F\u95F4\u3002", _jsx("button", { type: "button", className: "ntfhjs-link", onClick: () => applyQuery(''), style: { marginLeft: 8 }, children: "\u6E05\u9664\u7B5B\u9009" })] })) : (_jsx("div", { className: "ntfhjs-table-wrap", tabIndex: 0, role: "region", "aria-label": "\u7B80\u7565\u8868\uFF08\u53EF\u6EDA\u52A8\uFF09", children: _jsxs("table", { className: "ntfhjs-table", children: [_jsxs("caption", { style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }, children: ["\u7A7A\u8C03\u8D1F\u8377\u8BA1\u7B97\u7B80\u7565\u8868\uFF1A", table.rows.length, " \u4E2A\u623F\u95F4\uFF0C", columns.length, " \u4E2A\u6570\u636E\u5217", table.totals ? '，含源表提供的合计行' : '，源表未提供合计行'] }), _jsx("thead", { children: _jsxs("tr", { children: [selection ? (_jsx("th", { scope: "col", className: "ntfhjs-check-cell", children: _jsx("input", { type: "checkbox", "data-testid": "summary-select-all", checked: headerChecked, disabled: headerDisabled, "aria-label": headerLabel, title: `${headerLabel}。只作用于当前筛选结果，不影响筛选之外已选的房间。`, ref: (element) => {
                                                if (element)
                                                    element.indeterminate = headerIndeterminate;
                                            }, onChange: () => {
                                                if (selectionDisabled || !selection)
                                                    return;
                                                selection.onSetSelected(selectableVisibleIds, !headerChecked);
                                            } }) })) : null, _jsx("th", { scope: "col", children: "\u623F\u95F4" }), columns.map((column) => {
                                        const active = sort?.key === column.key;
                                        const ariaSort = active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : 'none';
                                        return (_jsx("th", { scope: "col", className: isNumericColumn(column) ? 'ntfhjs-num' : undefined, "aria-sort": ariaSort, children: _jsxs("button", { type: "button", className: "ntfhjs-sort", onClick: () => toggleSort(column.key), "data-active": active, title: `按「${column.label}」排序`, "aria-label": `按「${columnAccessibleName(column)}」排序${active ? `，当前${sort?.direction === 'asc' ? '升序' : '降序'}` : ''}`, children: [_jsxs("span", { children: [column.label, column.unit ? (_jsxs("span", { style: { fontWeight: 400, opacity: 0.85 }, children: ["\uFF08", column.unit, "\uFF09"] })) : null] }), _jsx("span", { className: "ntfhjs-sort-icon", "aria-hidden": "true", children: active ? (sort?.direction === 'asc' ? '▲' : '▼') : '↕' })] }) }, column.key));
                                    })] }) }), _jsx("tbody", { children: pageRows.map((row, index) => {
                                const rowSelectable = selection ? selection.canSelect(row.roomId) : false;
                                const rowChecked = Boolean(selection && selection.selectedIds.has(row.roomId) && rowSelectable);
                                return (_jsxs("tr", { "data-testid": "summary-row", "data-room-id": row.roomId, children: [selection ? (_jsx("td", { className: "ntfhjs-check-cell", children: _jsx("input", { type: "checkbox", "data-testid": "summary-row-checkbox", checked: rowChecked, disabled: selectionDisabled || !rowSelectable, "aria-label": `选择房间：${row.label}${rowSelectable ? '' : '（该房间当前不可生成计算书）'}`, onChange: () => selection.onToggle(row.roomId) }) })) : null, _jsx("th", { scope: "row", style: { fontWeight: 500, color: 'var(--dsw-alias-label-primary, CanvasText)' }, children: row.label }), columns.map((column) => {
                                            const value = row.values[column.key];
                                            const text = cellText(value, column);
                                            const isNull = value === null || value === undefined;
                                            return (_jsx("td", { className: `${isNumericColumn(column) ? 'ntfhjs-num' : ''}${isNull ? ' ntfhjs-null' : ''}`.trim() || undefined, title: isNull ? `源表未给出该值（${NULL_PLACEHOLDER}），不代表 0` : undefined, "data-key": column.key, "data-row-index": start + index, children: text }, column.key));
                                        })] }, row.roomId));
                            }) }), table.totals ? (_jsx("tfoot", { children: _jsxs("tr", { "data-testid": "summary-totals", children: [selection ? _jsx("td", { className: "ntfhjs-check-cell", "aria-hidden": "true" }) : null, _jsx("th", { scope: "row", children: "\u5408\u8BA1" }), columns.map((column) => {
                                        const value = table.totals ? table.totals[column.key] : undefined;
                                        const isNull = value === null || value === undefined;
                                        return (_jsx("td", { className: `${isNumericColumn(column) ? 'ntfhjs-num' : ''}${isNull ? ' ntfhjs-null' : ''}`.trim() || undefined, title: isNull ? '源表合计行未给出该值（—），不代表 0' : '合计行来自源表，未在前端重新计算', "data-key": column.key, children: formatSummaryCell(value, column) }, column.key));
                                    })] }) })) : null] }) })), visibleRows.length > safePageSize ? (_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }, children: [_jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => setPage(Math.max(0, currentPage - 1)), disabled: currentPage <= 0, children: "\u4E0A\u4E00\u9875" }), _jsxs("span", { style: { color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))' }, children: ["\u7B2C ", currentPage + 1, " / ", pageCount, " \u9875 \u00B7 \u663E\u793A\u7B2C ", start + 1, "\u2013", Math.min(start + safePageSize, visibleRows.length), " \u884C\uFF0C\u5171 ", visibleRows.length, " \u884C"] }), _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => setPage(Math.min(pageCount - 1, currentPage + 1)), disabled: currentPage >= pageCount - 1, children: "\u4E0B\u4E00\u9875" })] })) : null, _jsxs("p", { style: mutedText({ overflowWrap: 'anywhere' }), children: ["\u7B80\u7565\u8868\u6765\u6E90\uFF1A", table.source.file, " \u00B7 \u66F4\u65B0\u4E8E ", formatTimestamp(table.source.modifiedAt), "\u3002\u6392\u5E8F\u3001\u7B5B\u9009\u4E0E\u5206\u9875\u53EA\u5F71\u54CD\u663E\u793A\uFF0C\u4E0D\u4FEE\u6539\u6E90\u8868\u4E2D\u4EFB\u4F55\u6570\u503C\u3002"] })] }));
}
export default SummaryTable;
