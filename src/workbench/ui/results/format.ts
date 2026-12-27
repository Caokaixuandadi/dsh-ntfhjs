import type {
  RoomSheetState,
  RoomSheetStateValue,
  SheetJobItemStatus,
  SheetJobStatus,
  SummaryCell,
  SummaryColumn,
  SummaryRow,
} from '../../contracts/index.js'
import type { BadgeDisplay, Tone } from './types.js'

/** 源表空值（null / 未提供键）的统一占位；绝不显示成 0。 */
export const NULL_PLACEHOLDER = '—'

export type SortDirection = 'asc' | 'desc'

export interface SummarySort {
  key: string
  direction: SortDirection
}

const textCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const formatterCache = new Map<number, Intl.NumberFormat>()

/** 小数位按元数据使用 0–20 的非负整数；不合法或未给出时返回 null（原样显示数值）。 */
function normalizedPrecision(precision: number | undefined): number | null {
  if (typeof precision !== 'number' || !Number.isFinite(precision) || precision < 0) return null
  return Math.min(20, Math.trunc(precision))
}

function numberFormatter(precision: number): Intl.NumberFormat {
  let formatter = formatterCache.get(precision)
  if (!formatter) {
    // 固定 en-US 数字格式（小数点与千分位稳定），不受浏览器语言环境影响。
    formatter = new Intl.NumberFormat('en-US', {
      useGrouping: true,
      minimumFractionDigits: precision,
      maximumFractionDigits: precision,
    })
    formatterCache.set(precision, formatter)
  }
  return formatter
}

export function isNumericColumn(column: Pick<SummaryColumn, 'kind'>): boolean {
  return column.kind === 'number' || column.kind === 'integer'
}

/**
 * 按列元数据格式化单个单元格：
 * - null / undefined → “—”（与数值 0 明确区分）；
 * - 字符串原样显示；
 * - 数值按 precision 固定小数位（固定 en-US，加千分位），不参与任何重算。
 */
export function formatSummaryCell(
  value: SummaryCell | undefined,
  column: Pick<SummaryColumn, 'kind' | 'precision'>,
): string {
  if (value === null || value === undefined) return NULL_PLACEHOLDER
  if (typeof value === 'string') return value
  if (typeof value === 'number') {
    if (!column.kind || column.kind === 'text') return String(value)
    if (!Number.isFinite(value)) return String(value)
    const precision = normalizedPrecision(column.precision)
    if (precision === null) return String(value === 0 ? 0 : value)
    return numberFormatter(precision).format(value === 0 ? 0 : value)
  }
  return String(value)
}

/** 表头的可读名称（含单位）。 */
export function columnAccessibleName(column: Pick<SummaryColumn, 'label' | 'unit'>): string {
  return column.unit ? `${column.label}（${column.unit}）` : column.label
}

/** 比较两个非空单元格（空值在 sortSummaryRows 中始终排在最后，无论升序降序）。 */
export function compareSummaryValues(
  left: SummaryCell | undefined,
  right: SummaryCell | undefined,
  column: Pick<SummaryColumn, 'kind'>,
): number {
  const leftValue = left === undefined ? null : left
  const rightValue = right === undefined ? null : right
  if (column.kind !== 'text' && typeof leftValue === 'number' && typeof rightValue === 'number') {
    if (Number.isNaN(leftValue) || Number.isNaN(rightValue)) {
      return textCollator.compare(String(leftValue), String(rightValue))
    }
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0
  }
  const leftText = leftValue === null ? '' : String(leftValue)
  const rightText = rightValue === null ? '' : String(rightValue)
  const compared = textCollator.compare(leftText, rightText)
  if (compared !== 0) return compared
  return leftText < rightText ? -1 : leftText > rightText ? 1 : 0
}

function isBlankCell(value: SummaryCell | undefined): boolean {
  return value === null || value === undefined
}

/**
 * 规范排序：按列类型（数值列按数值、文本列按中文 Collator）比较；
 * 空值始终排在最后（升序/降序都是），同值保持原始行顺序（稳定）。
 */
export function sortSummaryRows(
  rows: readonly SummaryRow[],
  columns: readonly SummaryColumn[],
  sort: SummarySort | null,
): SummaryRow[] {
  const copy = rows.slice()
  if (!sort) return copy
  const column = columns.find((candidate) => candidate.key === sort.key)
  if (!column) return copy
  const direction = sort.direction === 'desc' ? -1 : 1
  return copy
    .map((row, index) => ({ row, index }))
    .sort((left, right) => {
      const leftCell = left.row.values[column.key]
      const rightCell = right.row.values[column.key]
      const leftBlank = isBlankCell(leftCell)
      const rightBlank = isBlankCell(rightCell)
      if (leftBlank && rightBlank) return left.index - right.index
      if (leftBlank) return 1
      if (rightBlank) return -1
      const compared = compareSummaryValues(leftCell, rightCell, column)
      if (compared !== 0) return compared * direction
      return left.index - right.index
    })
    .map((entry) => entry.row)
}

/**
 * 可见文本筛选：对房间显示名、房间标识以及每个单元格的可见文本（按元数据格式化后）
 * 做大小写不敏感的子串匹配。空白查询返回全部行。筛选不改变任何选择状态。
 */
export function filterSummaryRows(
  rows: readonly SummaryRow[],
  columns: readonly SummaryColumn[],
  query: string,
): SummaryRow[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return rows.slice()
  return rows.filter((row) => {
    if (row.label.toLowerCase().includes(needle)) return true
    if (row.roomId.toLowerCase().includes(needle)) return true
    return columns.some((column) =>
      formatSummaryCell(row.values[column.key], column).toLowerCase().includes(needle),
    )
  })
}

/**
 * 导出目录校验：与 05 契约保持一致，必须是绝对路径
 * （Windows 盘符路径、UNC 路径或以 / 开头的 POSIX 路径）。返回去除首尾空白后的路径。
 */
export function isAbsoluteDirectoryPath(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) return true
  if (trimmed.startsWith('\\\\')) return true
  if (trimmed.startsWith('//')) return true
  if (trimmed.startsWith('/')) return true
  return false
}

export function describeSheetState(state: RoomSheetState | undefined): BadgeDisplay {
  if (!state) return { label: '状态未返回', tone: 'neutral' }
  const detail = state.reason && state.reason.trim() ? state.reason : undefined
  const toneByState: Record<RoomSheetStateValue, Tone> = {
    current: 'success',
    needs_generation: 'info',
    stale: 'warning',
    unavailable: 'danger',
  }
  switch (state.state) {
    case 'current':
      return { label: '已有计算书，可复用', tone: 'success', detail }
    case 'needs_generation':
      return { label: '待生成', tone: 'info', detail }
    case 'stale':
      return { label: '已过期，需重新生成', tone: 'warning', detail }
    case 'unavailable':
      return { label: '不可用', tone: 'danger', detail }
    default:
      return {
        label: '状态未知',
        tone: toneByState[state.state as RoomSheetStateValue] ?? 'neutral',
        detail: detail ?? `未识别的状态：${String((state as { state?: unknown }).state)}`,
      }
  }
}

export function describeJobItemStatus(status: SheetJobItemStatus): BadgeDisplay {
  switch (status) {
    case 'queued':
      return { label: '等待中', tone: 'neutral' }
    case 'running':
      return { label: '生成中…', tone: 'info' }
    case 'succeeded':
      return { label: '成功', tone: 'success' }
    case 'failed':
      return { label: '失败', tone: 'danger' }
    default:
      return { label: '状态未知', tone: 'neutral' }
  }
}

export function describeJobStatus(status: SheetJobStatus): BadgeDisplay & { tone: Tone } {
  switch (status) {
    case 'running':
      return { label: '正在生成…', tone: 'info' }
    case 'completed':
      return { label: '全部成功', tone: 'success' }
    case 'completed_with_errors':
      return { label: '部分失败', tone: 'warning' }
    case 'failed':
      return { label: '生成失败', tone: 'danger' }
    default:
      return { label: '状态未知', tone: 'neutral' }
  }
}

export function isTerminalJobStatus(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'completed_with_errors' || status === 'failed'
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function errorMessageOf(error: unknown): { message: string; code?: string } {
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown }
    const message =
      typeof candidate.message === 'string' && candidate.message.trim()
        ? candidate.message
        : typeof candidate.code === 'string' && candidate.code
          ? `操作失败（${candidate.code}）`
          : '操作失败：未返回可读原因。'
    return typeof candidate.code === 'string' && candidate.code ? { message, code: candidate.code } : { message }
  }
  if (typeof error === 'string' && error) return { message: error }
  return { message: '操作失败：未返回可读原因。' }
}
