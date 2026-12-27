import { useMemo, useState } from 'react'
import type { SummaryCell, SummaryColumn, SummaryTable as SummaryTableData } from '../../contracts/index.js'
import {
  NULL_PLACEHOLDER,
  columnAccessibleName,
  filterSummaryRows,
  formatSummaryCell,
  formatTimestamp,
  isNumericColumn,
  sortSummaryRows,
  type SummarySort,
} from './format.js'
import { EmptyHint, mutedText } from './shared.js'

/**
 * 简略表里的勾选能力由上层注入（本组件不认识任务，也不直接改选择状态）：
 * - 表头复选框只作用于“当前筛选结果”（跨分页）中 canSelect 为真的房间；
 * - 筛选之外已选的房间不受影响；
 * - 任务启动/运行期间 disabled 为真，所有复选框锁定。
 */
export interface SummarySelectionControl {
  selectedIds: ReadonlySet<string>
  canSelect: (roomId: string) => boolean
  disabled?: boolean
  onToggle: (roomId: string) => void
  onSetSelected: (roomIds: string[], selected: boolean) => void
}

export interface SummaryTableProps {
  table: SummaryTableData
  /** 每页最多显示多少行（默认 50）。仅影响显示，不改变后端数据。 */
  pageSize?: number
  /** 受控筛选文本；不传则由本组件自管（独立使用时）。 */
  query?: string
  onQueryChange?: (query: string) => void
  /** 受控排序；不传则由本组件自管。传 null 表示不排序。 */
  sort?: SummarySort | null
  onSortChange?: (sort: SummarySort | null) => void
  /** 传入后在首列渲染真正的复选框（表头全选当前筛选结果 + 逐行选择）。 */
  selection?: SummarySelectionControl
}

const DEFAULT_PAGE_SIZE = 50

function cellText(value: SummaryCell | undefined, column: SummaryColumn): string {
  return formatSummaryCell(value, column)
}

/**
 * 08 简略表：只读展示 SummaryView.ready 的 table。
 * - 列顺序、label、unit、precision 全部来自后端元数据；
 * - 数值按 precision 格式化显示，绝不修改后端数值、不重新求和；
 * - totals 为 null 时绝不显示合计行，也不自行求和；
 * - 支持点击表头排序（数值列按数值、文本列按中文排序，空值始终在最后），
 *   以及按可见文本筛选；排序/筛选只影响界面显示。
 */
export function SummaryTable({
  table,
  pageSize = DEFAULT_PAGE_SIZE,
  query: controlledQuery,
  onQueryChange,
  sort: controlledSort,
  onSortChange,
  selection,
}: SummaryTableProps) {
  const [internalSort, setInternalSort] = useState<SummarySort | null>(null)
  const [internalQuery, setInternalQuery] = useState('')
  const [page, setPage] = useState(0)

  const sort = controlledSort !== undefined ? controlledSort : internalSort
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery

  const columns = table.columns
  const safePageSize = Math.max(1, Math.floor(pageSize) || DEFAULT_PAGE_SIZE)

  const visibleRows = useMemo(
    () => sortSummaryRows(filterSummaryRows(table.rows, columns, query), columns, sort),
    [table.rows, columns, sort, query],
  )

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / safePageSize))
  const currentPage = Math.min(page, pageCount - 1)
  const start = currentPage * safePageSize
  const pageRows = visibleRows.slice(start, start + safePageSize)

  const applyQuery = (next: string) => {
    if (controlledQuery === undefined) setInternalQuery(next)
    onQueryChange?.(next)
    setPage(0)
  }

  const applySort = (next: SummarySort | null) => {
    if (controlledSort === undefined) setInternalSort(next)
    onSortChange?.(next)
    setPage(0)
  }

  const toggleSort = (key: string) => {
    const next: SummarySort =
      sort && sort.key === key
        ? { key, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' }
    applySort(next)
  }

  const hasFilter = query.trim().length > 0

  // ---- 选择（可选）：表头复选框只作用于当前筛选结果中可选的房间（跨分页） ----
  const selectableVisibleIds = useMemo(
    () => (selection ? visibleRows.filter((row) => selection.canSelect(row.roomId)).map((row) => row.roomId) : []),
    [selection, visibleRows],
  )
  const selectedVisibleCount = useMemo(
    () => (selection ? selectableVisibleIds.filter((id) => selection.selectedIds.has(id)).length : 0),
    [selectableVisibleIds, selection],
  )
  const headerChecked = selectableVisibleIds.length > 0 && selectedVisibleCount === selectableVisibleIds.length
  const headerIndeterminate = selectedVisibleCount > 0 && !headerChecked
  const selectionDisabled = selection ? Boolean(selection.disabled) : true
  const headerDisabled = selectionDisabled || !selection || selectableVisibleIds.length === 0
  const headerLabel = !selection
    ? ''
    : selectableVisibleIds.length === 0
      ? '当前筛选结果中没有可生成计算书的房间'
      : headerChecked
        ? `取消全选当前筛选结果中的 ${selectableVisibleIds.length} 间可生成房间`
        : `全选当前筛选结果中的 ${selectableVisibleIds.length} 间可生成房间`
  const columnCount = columns.length + (selection ? 1 : 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
          fontSize: 13,
        }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '1 1 260px', minWidth: 0 }}>
          <span style={{ color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))', whiteSpace: 'nowrap' }}>
            筛选
          </span>
          <input
            className="ntfhjs-input"
            type="search"
            value={query}
            onChange={(event) => applyQuery(event.target.value)}
            placeholder="按房间名称、编号或任一列内容筛选"
            aria-label="筛选简略表房间"
            style={{ flex: 1, minWidth: 120 }}
          />
        </label>
        <span
          aria-live="polite"
          data-testid="summary-status-line"
          style={{ color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))', whiteSpace: 'nowrap' }}
        >
          共 {table.rows.length} 个房间
          {hasFilter ? ` · 筛选后 ${visibleRows.length} 个` : ''}
          {sort ? ` · 已按「${columns.find((c) => c.key === sort.key)?.label ?? sort.key}」${sort.direction === 'asc' ? '升序' : '降序'}` : ' · 未排序'}
        </span>
        {hasFilter || sort ? (
          <button
            type="button"
            className="ntfhjs-btn"
            onClick={() => {
              applyQuery('')
              applySort(null)
            }}
          >
            清除筛选与排序
          </button>
        ) : null}
      </div>

      {selection ? (
        <p style={mutedText({ margin: 0, fontSize: 12 })} data-testid="selection-hint">
          表头复选框只作用于当前筛选结果（{visibleRows.length} 间，其中 {selectableVisibleIds.length} 间可生成），不会取消筛选之外已选的房间；单行复选框只切换该房间。当前筛选结果中已选 {selectedVisibleCount} 间。
        </p>
      ) : null}

      {table.rows.length === 0 ? (
        <EmptyHint>简略表已就绪，但源表中没有任何房间行。</EmptyHint>
      ) : visibleRows.length === 0 ? (
        <EmptyHint>
          没有符合「{query.trim()}」的房间。
          <button
            type="button"
            className="ntfhjs-link"
            onClick={() => applyQuery('')}
            style={{ marginLeft: 8 }}
          >
            清除筛选
          </button>
        </EmptyHint>
      ) : (
        <div className="ntfhjs-table-wrap" tabIndex={0} role="region" aria-label="简略表（可滚动）">
          <table className="ntfhjs-table">
            <caption style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>
              空调负荷计算简略表：{table.rows.length} 个房间，{columns.length} 个数据列
              {table.totals ? '，含源表提供的合计行' : '，源表未提供合计行'}
            </caption>
            <thead>
              <tr>
                {selection ? (
                  <th scope="col" className="ntfhjs-check-cell">
                    <input
                      type="checkbox"
                      data-testid="summary-select-all"
                      checked={headerChecked}
                      disabled={headerDisabled}
                      aria-label={headerLabel}
                      title={`${headerLabel}。只作用于当前筛选结果，不影响筛选之外已选的房间。`}
                      ref={(element) => {
                        if (element) element.indeterminate = headerIndeterminate
                      }}
                      onChange={() => {
                        if (selectionDisabled || !selection) return
                        selection.onSetSelected(selectableVisibleIds, !headerChecked)
                      }}
                    />
                  </th>
                ) : null}
                <th scope="col">房间</th>
                {columns.map((column) => {
                  const active = sort?.key === column.key
                  const ariaSort = active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : 'none'
                  return (
                    <th key={column.key} scope="col" className={isNumericColumn(column) ? 'ntfhjs-num' : undefined} aria-sort={ariaSort}>
                      <button
                        type="button"
                        className="ntfhjs-sort"
                        onClick={() => toggleSort(column.key)}
                        data-active={active}
                        title={`按「${column.label}」排序`}
                        aria-label={`按「${columnAccessibleName(column)}」排序${active ? `，当前${sort?.direction === 'asc' ? '升序' : '降序'}` : ''}`}
                      >
                        <span>
                          {column.label}
                          {column.unit ? (
                            <span style={{ fontWeight: 400, opacity: 0.85 }}>（{column.unit}）</span>
                          ) : null}
                        </span>
                        <span className="ntfhjs-sort-icon" aria-hidden="true">
                          {active ? (sort?.direction === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, index) => {
                const rowSelectable = selection ? selection.canSelect(row.roomId) : false
                const rowChecked = Boolean(selection && selection.selectedIds.has(row.roomId) && rowSelectable)
                return (
                  <tr key={row.roomId} data-testid="summary-row" data-room-id={row.roomId}>
                    {selection ? (
                      <td className="ntfhjs-check-cell">
                        <input
                          type="checkbox"
                          data-testid="summary-row-checkbox"
                          checked={rowChecked}
                          disabled={selectionDisabled || !rowSelectable}
                          aria-label={`选择房间：${row.label}${rowSelectable ? '' : '（该房间当前不可生成计算书）'}`}
                          onChange={() => selection.onToggle(row.roomId)}
                        />
                      </td>
                    ) : null}
                    <th scope="row" style={{ fontWeight: 500, color: 'var(--dsw-alias-label-primary, CanvasText)' }}>
                      {row.label}
                    </th>
                    {columns.map((column) => {
                      const value = row.values[column.key]
                      const text = cellText(value, column)
                      const isNull = value === null || value === undefined
                      return (
                        <td
                          key={column.key}
                          className={`${isNumericColumn(column) ? 'ntfhjs-num' : ''}${isNull ? ' ntfhjs-null' : ''}`.trim() || undefined}
                          title={isNull ? `源表未给出该值（${NULL_PLACEHOLDER}），不代表 0` : undefined}
                          data-key={column.key}
                          data-row-index={start + index}
                        >
                          {text}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
            {table.totals ? (
              <tfoot>
                <tr data-testid="summary-totals">
                  {selection ? <td className="ntfhjs-check-cell" aria-hidden="true" /> : null}
                  <th scope="row">合计</th>
                  {columns.map((column) => {
                    const value = table.totals ? table.totals[column.key] : undefined
                    const isNull = value === null || value === undefined
                    return (
                      <td
                        key={column.key}
                        className={`${isNumericColumn(column) ? 'ntfhjs-num' : ''}${isNull ? ' ntfhjs-null' : ''}`.trim() || undefined}
                        title={isNull ? '源表合计行未给出该值（—），不代表 0' : '合计行来自源表，未在前端重新计算'}
                        data-key={column.key}
                      >
                        {formatSummaryCell(value, column)}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}

      {visibleRows.length > safePageSize ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }}>
          <button
            type="button"
            className="ntfhjs-btn"
            onClick={() => setPage(Math.max(0, currentPage - 1))}
            disabled={currentPage <= 0}
          >
            上一页
          </button>
          <span style={{ color: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))' }}>
            第 {currentPage + 1} / {pageCount} 页 · 显示第 {start + 1}–{Math.min(start + safePageSize, visibleRows.length)} 行，共 {visibleRows.length} 行
          </span>
          <button
            type="button"
            className="ntfhjs-btn"
            onClick={() => setPage(Math.min(pageCount - 1, currentPage + 1))}
            disabled={currentPage >= pageCount - 1}
          >
            下一页
          </button>
        </div>
      ) : null}

      <p style={mutedText({ overflowWrap: 'anywhere' })}>
        简略表来源：{table.source.file} · 更新于 {formatTimestamp(table.source.modifiedAt)}。排序、筛选与分页只影响显示，不修改源表中任何数值。
      </p>
    </div>
  )
}

export default SummaryTable
