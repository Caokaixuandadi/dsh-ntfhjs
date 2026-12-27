import { createHash } from 'node:crypto'
import {
  WorkbenchError,
  type SummaryCell,
  type SummaryColumn,
  type SummaryColumnKind,
  type SummaryRow,
  type SummarySource,
  type SummaryTable,
} from '../../contracts/index.js'
import { XlsxWorkbook, columnIndexToLetters, type XlsxCell, type XlsxSheet } from './workbook.js'

/**
 * 简略表「逐间汇总」的锁定布局。来源：真实工程「北京5层办公」的
 * 04_交付/build_summary.py 写出的 04_交付/负荷汇总.xlsx（表头在第 2 行，第 1 行是标题）。
 * 路径、工作表名和列口径集中在这里；没有写死任何工程绝对路径。
 */
export const SUMMARY_WORKBOOK_RELATIVE_PATH = '04_交付/负荷汇总.xlsx'
export const SUMMARY_OVERVIEW_SHEET_NAME = '逐间汇总'
/** 同工作簿的另一张表（全楼逐时）。这里只登记名称，不改写也不并入逐间汇总。 */
export const SUMMARY_HOURLY_SHEET_NAME = '全楼逐时'

export interface SummaryColumnSpec {
  /** 源表表头（空白归一后精确匹配，单位必须写在表头里，避免 W/kW 混读）。 */
  header: string
  /** 输出到 SummaryColumn.key；不随显示文案改变。 */
  key: string
  /** 给界面显示的列名，不含单位。 */
  label: string
  unit?: string
  precision?: number
  kind: SummaryColumnKind
  /**
   * true = 可相加的数值列（面积、逐间峰值、冬季热负荷）。
   * 冷/热指标是强度量，不标合计；文本列也不标。
   * 注意：本标志不表示源表已经给出合计，是否有合计只看 SummaryTable.totals。
   */
  totals?: boolean
  /** 缺列即 invalid 的必需列。备注列在真实样本里存在，但允许其它汇总脚本省略。 */
  required: boolean
}

export const SUMMARY_COLUMN_LAYOUT: readonly SummaryColumnSpec[] = Object.freeze([
  Object.freeze({ header: '编号', key: 'roomCode', label: '编号', kind: 'text' as const, required: true }),
  Object.freeze({ header: '房间', key: 'roomName', label: '房间', kind: 'text' as const, required: true }),
  Object.freeze({
    header: '面积 m²',
    key: 'area',
    label: '面积',
    unit: 'm²',
    precision: 1,
    kind: 'number' as const,
    totals: true,
    required: true,
  }),
  Object.freeze({
    header: '夏季峰值 W',
    key: 'summerPeakLoad',
    label: '夏季峰值',
    unit: 'W',
    precision: 0,
    kind: 'number' as const,
    totals: true,
    required: true,
  }),
  Object.freeze({
    header: '冷指标 W/m²',
    key: 'coolingIndex',
    label: '冷指标',
    unit: 'W/m²',
    precision: 1,
    kind: 'number' as const,
    totals: false,
    required: true,
  }),
  Object.freeze({
    header: '冬季热负荷 W',
    key: 'winterHeatingLoad',
    label: '冬季热负荷',
    unit: 'W',
    precision: 0,
    kind: 'number' as const,
    totals: true,
    required: true,
  }),
  Object.freeze({
    header: '热指标 W/m²',
    key: 'heatingIndex',
    label: '热指标',
    unit: 'W/m²',
    precision: 1,
    kind: 'number' as const,
    totals: false,
    required: true,
  }),
  Object.freeze({ header: '备注', key: 'remark', label: '备注', kind: 'text' as const, required: false }),
])

const HEADER_SEARCH_ROW_LIMIT = 20
const TOTAL_LABELS = new Set(['合计', '总计'])

export interface ParseSummaryOptions {
  /** 可替换的「逐间汇总」工作表名；默认 SUMMARY_OVERVIEW_SHEET_NAME。 */
  overviewSheetName?: string
  /** 可替换的列布局；默认 SUMMARY_COLUMN_LAYOUT。 */
  columns?: readonly SummaryColumnSpec[]
}

/** 对整个 xlsx 原始字节做 SHA-256；不依赖 mtime，字节不变指纹就稳定。 */
export function fingerprintSummaryWorkbook(bytes: Uint8Array): string {
  const hash = createHash('sha256').update(bytes).digest('hex')
  return `sha256:${hash}`
}

function formatError(message: string): never {
  throw new WorkbenchError('SUMMARY_INVALID', message)
}

function normalizeHeader(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function isBlank(cell: XlsxCell | undefined): boolean {
  if (!cell || cell.value === null) return true
  return typeof cell.value === 'string' && cell.value.trim() === ''
}

function cellText(cell: XlsxCell | undefined): string {
  if (!cell || cell.value === null) return ''
  if (typeof cell.value === 'string') return cell.value
  return String(cell.value)
}

function textCellValue(cell: XlsxCell): string {
  return typeof cell.value === 'string' ? cell.value.trim() : String(cell.value).trim()
}

function publicColumn(spec: SummaryColumnSpec): SummaryColumn {
  const column: SummaryColumn = { key: spec.key, label: spec.label, kind: spec.kind }
  if (spec.unit !== undefined) column.unit = spec.unit
  if (spec.precision !== undefined) column.precision = spec.precision
  if (spec.totals !== undefined) column.totals = spec.totals
  return column
}

interface MappedColumn {
  columnIndex: number
  spec: SummaryColumnSpec
}

interface ParsedRowResult {
  code: string
  name: string
  values: Record<string, SummaryCell>
}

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
export function parseSummaryWorkbook(
  input: Uint8Array,
  source: SummarySource,
  options: ParseSummaryOptions = {},
): SummaryTable {
  if (!(input instanceof Uint8Array)) {
    throw new WorkbenchError('INVALID_INPUT', '解析简略表需要工作簿字节。')
  }
  if (!source || typeof source.file !== 'string' || !source.file || typeof source.modifiedAt !== 'string') {
    throw new WorkbenchError('INVALID_INPUT', '解析简略表需要源文件路径和修改时间。')
  }
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const sheetName = options.overviewSheetName ?? SUMMARY_OVERVIEW_SHEET_NAME
  const layout = options.columns ?? SUMMARY_COLUMN_LAYOUT

  const workbook = XlsxWorkbook.open(bytes)
  const sheet = workbook.readSheet(sheetName)
  if (!sheet) {
    formatError(`工作簿中找不到「${sheetName}」工作表（现有：${workbook.sheetNames().join('、') || '无'}）。`)
  }
  return parseOverviewSheet(
    sheet as XlsxSheet,
    layout,
    {
      file: source.file,
      modifiedAt: source.modifiedAt,
      fingerprint: fingerprintSummaryWorkbook(bytes),
    },
    sheetName,
  )
}

interface ParsedHeader {
  headerRowIndex: number
  mapped: MappedColumn[]
}

function findHeader(sheet: XlsxSheet, layout: readonly SummaryColumnSpec[], sheetName: string): ParsedHeader {
  const rows = [...sheet.keys()].sort((a, b) => a - b)
  let best: { rowIndex: number; matched: MappedColumn[] } | undefined
  let bestScore = -1
  for (const rowIndex of rows) {
    if (rowIndex >= HEADER_SEARCH_ROW_LIMIT) break
    const row = sheet.get(rowIndex)
    if (!row) continue
    const matched: MappedColumn[] = []
    const usedSpecs = new Set<string>()
    for (const columnIndex of [...row.keys()].sort((a, b) => a - b)) {
      const cell = row.get(columnIndex)
      if (isBlank(cell)) continue
      const text = normalizeHeader(cellText(cell))
      const spec = layout.find((item) => normalizeHeader(item.header) === text)
      if (!spec) continue
      if (usedSpecs.has(spec.key)) {
        formatError(`「${sheetName}」表头第 ${rowIndex + 1} 行重复出现列「${spec.header}」。`)
      }
      usedSpecs.add(spec.key)
      matched.push({ columnIndex, spec })
    }
    const headers = new Set(matched.map((item) => item.spec.key))
    if (!headers.has('roomCode') || !headers.has('roomName')) continue
    // 取匹配最多的一行作为表头；通常就是第一行同时含“编号”“房间”的行。
    if (matched.length > bestScore) {
      best = { rowIndex, matched }
      bestScore = matched.length
    }
  }
  if (!best) {
    formatError(`「${sheetName}」前 ${HEADER_SEARCH_ROW_LIMIT} 行内找不到表头（需同时包含「编号」「房间」列）。`)
  }

  const chosen = best as { rowIndex: number; matched: MappedColumn[] }
  const mapped = chosen.matched.sort((a, b) => a.columnIndex - b.columnIndex)
  const present = new Set(mapped.map((item) => item.spec.key))
  const missing = layout.filter((spec) => spec.required && !present.has(spec.key))
  if (missing.length > 0) {
    formatError(`「${sheetName}」表头缺少必需列：${missing.map((spec) => `「${spec.header}」`).join('、')}。`)
  }

  const headerRow = sheet.get(chosen.rowIndex) as Map<number, XlsxCell>
  const knownColumns = new Set(mapped.map((item) => item.columnIndex))
  const unknown: string[] = []
  for (const columnIndex of [...headerRow.keys()].sort((a, b) => a - b)) {
    if (knownColumns.has(columnIndex)) continue
    const cell = headerRow.get(columnIndex)
    if (isBlank(cell)) continue
    unknown.push(`${columnIndexToLetters(columnIndex)} 列「${normalizeHeader(cellText(cell))}」`)
  }
  if (unknown.length > 0) {
    formatError(`「${sheetName}」表头存在未识别列：${unknown.join('、')}。请确认单位与列名是否变更。`)
  }
  return { headerRowIndex: chosen.rowIndex, mapped }
}

function parseOverviewSheet(
  sheet: XlsxSheet,
  layout: readonly SummaryColumnSpec[],
  meta: { file: string; modifiedAt: string; fingerprint: string },
  sheetName: string,
): SummaryTable {
  const { headerRowIndex, mapped } = findHeader(sheet, layout, sheetName)
  const columns = mapped.map((item) => publicColumn(item.spec))
  const codeColumn = mapped.find((item) => item.spec.key === 'roomCode') as MappedColumn
  const nameColumn = mapped.find((item) => item.spec.key === 'roomName') as MappedColumn

  const rows: SummaryRow[] = []
  const seenCodes = new Map<string, number>()
  let totals: Record<string, SummaryCell> | null = null

  const dataRowIndexes = [...sheet.keys()].filter((index) => index > headerRowIndex).sort((a, b) => a - b)
  for (const rowIndex of dataRowIndexes) {
    const row = sheet.get(rowIndex)
    if (!row) continue
    const rowNumber = rowIndex + 1

    // 表头没覆盖的列如果出现数据，说明模板已经变了，不能悄悄丢弃。
    for (const [columnIndex, cell] of row) {
      if (mapped.some((item) => item.columnIndex === columnIndex)) continue
      if (isBlank(cell)) continue
      formatError(`「${sheetName}」第 ${rowNumber} 行在未识别列 ${columnIndexToLetters(columnIndex)} 存在数据。`)
    }

    let allBlank = true
    for (const item of mapped) {
      if (!isBlank(row.get(item.columnIndex))) {
        allBlank = false
        break
      }
    }
    if (allBlank) continue

    const codeCell = row.get(codeColumn.columnIndex)
    const nameCell = row.get(nameColumn.columnIndex)
    const compactCode = normalizeHeader(cellText(codeCell)).replace(/\s+/g, '')
    const compactName = normalizeHeader(cellText(nameCell)).replace(/\s+/g, '')

    if (TOTAL_LABELS.has(compactCode) || TOTAL_LABELS.has(compactName)) {
      if (totals !== null) formatError(`「${sheetName}」出现多个合计行（第 ${rowNumber} 行重复）。`)
      const record: Record<string, SummaryCell> = {}
      for (const item of mapped) {
        const cell = row.get(item.columnIndex)
        record[item.spec.key] = parseCellForSpec(item.spec, cell, rowNumber)
      }
      totals = record
      continue
    }

    if (isBlank(codeCell)) formatError(`「${sheetName}」第 ${rowNumber} 行缺少房间编号。`)
    const codeParsed = parseTextColumn(codeCell as XlsxCell, '编号', rowNumber, true)
    if (codeParsed === null || codeParsed === '') formatError(`「${sheetName}」第 ${rowNumber} 行缺少房间编号。`)
    const code = codeParsed

    const name = parseTextColumn(nameCell as XlsxCell, '房间', rowNumber, true)
    if (name === null || name === '') formatError(`「${sheetName}」第 ${rowNumber} 行缺少房间名称。`)

    const previousRow = seenCodes.get(code)
    if (previousRow !== undefined) {
      formatError(`「${sheetName}」房间编号重复：${code}（第 ${previousRow} 行与第 ${rowNumber} 行）。`)
    }
    seenCodes.set(code, rowNumber)

    const values: Record<string, SummaryCell> = {}
    for (const item of mapped) {
      values[item.spec.key] = parseCellForSpec(item.spec, row.get(item.columnIndex), rowNumber)
    }
    if (values.roomCode !== code || values.roomName !== name) {
      // parseCellForSpec 对文本列和这里的规范化应完全一致；不一致说明布局被外部误改。
      throw new WorkbenchError('INTERNAL_ERROR', '简略表解析列定义不一致。')
    }
    rows.push({ roomId: code, label: `${code} ${name}`, values })
  }

  if (rows.length === 0) formatError(`「${sheetName}」没有可用的房间数据行。`)

  return {
    columns,
    rows,
    totals,
    fingerprint: meta.fingerprint,
    source: { file: meta.file, modifiedAt: meta.modifiedAt },
  }
}

function parseTextColumn(cell: XlsxCell, label: string, rowNumber: number, forIdentity: boolean): string | null {
  if (isBlank(cell)) return null
  if (cell.value === null) return null
  if (cell.type === 'number') {
    return forIdentity ? String(cell.value) : textCellValue(cell)
  }
  if (cell.type === 'boolean' || cell.type === 'error') {
    formatError(`「逐间汇总」第 ${rowNumber} 行「${label}」不是可显示的文本。`)
  }
  return typeof cell.value === 'string' ? cell.value.trim() : String(cell.value).trim()
}

function parseCellForSpec(spec: SummaryColumnSpec, cell: XlsxCell | undefined, rowNumber: number): SummaryCell {
  if (isBlank(cell)) return null
  const actual = cell as XlsxCell
  if (spec.kind === 'text') {
    return parseTextColumn(actual, spec.label, rowNumber, spec.key === 'roomCode')
  }
  if (actual.type !== 'number' || typeof actual.value !== 'number' || !Number.isFinite(actual.value)) {
    const kind = actual.type === 'error' ? `错误值 ${actual.value}` : '文本'
    formatError(`「逐间汇总」第 ${rowNumber} 行「${spec.label}」必须是数值或空白，实际为${kind}。`)
  }
  return actual.value
}
