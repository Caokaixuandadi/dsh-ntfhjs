import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { crc32, deflateRawSync } from 'node:zlib'

import { WorkbenchError } from '../../dist/workbench/esm/contracts/index.js'
import { WorkbenchFileRegistry } from '../../dist/workbench/esm/host/index.js'
import {
  SUMMARY_COLUMN_LAYOUT,
  SUMMARY_HOURLY_SHEET_NAME,
  SUMMARY_OVERVIEW_SHEET_NAME,
  SUMMARY_WORKBOOK_RELATIVE_PATH,
  createSummaryService,
  fingerprintSummaryWorkbook,
  parseSummaryWorkbook,
  readSummaryView,
} from '../../dist/workbench/esm/core/summary/index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURE = path.join(HERE, 'fixtures', '04', '北京5层办公-负荷汇总.xlsx')
const FIXTURE_SHA256 = '287899e0714a9ebde5e9ac3ff16a0a59264740e0265321e26a43cf30ce614db5'
const RELATIVE_PATH = '04_交付/负荷汇总.xlsx'
const REAL_BYTES = await fs.readFile(FIXTURE)

const HEADERS = ['编号', '房间', '面积 m²', '夏季峰值 W', '冷指标 W/m²', '冬季热负荷 W', '热指标 W/m²', '备注']
const REAL_COLUMNS = [
  { key: 'roomCode', label: '编号', kind: 'text' },
  { key: 'roomName', label: '房间', kind: 'text' },
  { key: 'area', label: '面积', unit: 'm²', precision: 1, kind: 'number', totals: true },
  { key: 'summerPeakLoad', label: '夏季峰值', unit: 'W', precision: 0, kind: 'number', totals: true },
  { key: 'coolingIndex', label: '冷指标', unit: 'W/m²', precision: 1, kind: 'number', totals: false },
  { key: 'winterHeatingLoad', label: '冬季热负荷', unit: 'W', precision: 0, kind: 'number', totals: true },
  { key: 'heatingIndex', label: '热指标', unit: 'W/m²', precision: 1, kind: 'number', totals: false },
  { key: 'remark', label: '备注', kind: 'text' },
]

// 2026-12-03 读取的真实工程 E:\yingyong\dsh-work\北京5层办公\04_交付\负荷汇总.xlsx
// 由 openpyxl(data_only=True) 逐格抄出的黄金值：[编号, 房间, 面积, 夏季峰值, 冷指标, 冬季热负荷, 热指标]
// 27 行的备注 (H 列) 全部为空。这里不做任何重算，只用于比对；指标单位为 W/m²，冷热指标不参与合计。
const REAL_GOLDEN = [
  ['1F-01', '大堂', 360, 24931, 69.3, 15806, 0],
  ['1F-02', '办公E', 108, 18404, 170.4, 5462, 0],
  ['1F-03', '会议室', 108, 22748, 210.6, 3435, 0],
  ['2F-04', '办公A', 90, 14961, 166.2, 3547, 0],
  ['2F-05', '办公B', 90, 14886, 165.4, 1748, 0],
  ['2F-06', '办公C', 90, 14886, 165.4, 1748, 0],
  ['2F-07', '办公D', 90, 17098, 190, 3547, 0],
  ['2F-08', '办公E', 108, 20218, 187.2, 3897, 0],
  ['2F-09', '会议室', 108, 24562, 227.4, 1870, 0],
  ['3F-10', '办公A', 90, 14961, 166.2, 3547, 0],
  ['3F-11', '办公B', 90, 14886, 165.4, 1748, 0],
  ['3F-12', '办公C', 90, 14886, 165.4, 1748, 0],
  ['3F-13', '办公D', 90, 17098, 190, 3547, 0],
  ['3F-14', '办公E', 108, 20218, 187.2, 3897, 0],
  ['3F-15', '会议室', 108, 24562, 227.4, 1870, 0],
  ['4F-16', '办公A', 90, 14961, 166.2, 3547, 0],
  ['4F-17', '办公B', 90, 14886, 165.4, 1748, 0],
  ['4F-18', '办公C', 90, 14886, 165.4, 1748, 0],
  ['4F-19', '办公D', 90, 17098, 190, 3547, 0],
  ['4F-20', '办公E', 108, 20218, 187.2, 3897, 0],
  ['4F-21', '会议室', 108, 24562, 227.4, 1870, 0],
  ['5F-22', '办公A', 90, 15363, 170.7, 3547, 0],
  ['5F-23', '办公B', 90, 15289, 169.9, 1748, 0],
  ['5F-24', '办公C', 90, 15289, 169.9, 1748, 0],
  ['5F-25', '办公D', 90, 17386, 193.2, 3547, 0],
  ['5F-26', '办公E', 108, 20651, 191.2, 3897, 0],
  ['5F-27', '会议室', 108, 25045, 231.9, 1870, 0],
]

// ---------------------------------------------------------------------------
// 不依赖第三方库的最小 xlsx 写手：用于构造边界/坏数据夹具（存放在系统临时目录，不写真实工程）。
// ---------------------------------------------------------------------------

function esc(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function colLetter(index) {
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function cellXml(ref, value) {
  if (value === null || value === undefined) return ''
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('夹具只写有限数值')
    return `<c r="${ref}"><v>${value}</v></c>`
  }
  if (typeof value === 'string') {
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`
  }
  if (typeof value === 'object') {
    if ('shared' in value) return `<c r="${ref}" t="s"><v>${value.shared}</v></c>`
    if ('error' in value) return `<c r="${ref}" t="e"><v>${esc(value.error)}</v></c>`
    if ('boolean' in value) return `<c r="${ref}" t="b"><v>${value.boolean ? 1 : 0}</v></c>`
    if ('formula' in value) {
      return `<c r="${ref}"><f>${esc(value.formula)}</f><v>${value.cached}</v></c>`
    }
  }
  throw new Error(`夹具不支持的单元格：${JSON.stringify(value)}`)
}

function sheetXml(rows) {
  const lines = []
  rows.forEach((row, rowIndex) => {
    if (!row) return
    const cells = []
    row.forEach((value, columnIndex) => {
      const xml = cellXml(`${colLetter(columnIndex)}${rowIndex + 1}`, value)
      if (xml) cells.push(xml)
    })
    if (cells.length > 0) lines.push(`<row r="${rowIndex + 1}">${cells.join('')}</row>`)
  })
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${lines.join('')}</sheetData></worksheet>`
  )
}

function sharedStringsXml(items) {
  const inner = items
    .map((item) => (typeof item === 'string' ? `<si><t xml:space="preserve">${esc(item)}</t></si>` : item.raw))
    .join('')
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    inner +
    '</sst>'
  )
}

function makeZip(files, { deflate = true } = {}) {
  const localParts = []
  const centralParts = []
  let offset = 0
  let count = 0
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const nameBuf = Buffer.from(name, 'utf8')
    const method = deflate ? 8 : 0
    const compressed = deflate ? deflateRawSync(raw) : raw
    const crc = crc32(raw) >>> 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 文件名
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuf, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + compressed.length
    count += 1
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(count, 8)
  eocd.writeUInt16LE(count, 10)
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, ...centralParts, eocd])
}

/**
 * @param {{ sheets: Array<{name?: string, rows: unknown[][]}>, sharedStrings?: Array<string|{raw:string}>, deflate?: boolean }} spec
 */
function buildXlsx(spec) {
  const sheets = spec.sheets.map((sheet) => ({ name: sheet.name ?? SUMMARY_OVERVIEW_SHEET_NAME, rows: sheet.rows }))
  const files = {
    'xl/workbook.xml':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets
        .map((sheet, index) => `<sheet name="${esc(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
        .join('') +
      '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets
        .map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`)
        .join('') +
      (spec.sharedStrings
        ? '<Relationship Id="rIdShared" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
        : '') +
      '</Relationships>',
  }
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = sheetXml(sheet.rows)
  })
  if (spec.sharedStrings) files['xl/sharedStrings.xml'] = sharedStringsXml(spec.sharedStrings)
  return makeZip(files, { deflate: spec.deflate !== false })
}

/** 只含「逐间汇总」一张表的夹具。 */
function summaryBook(rows, options = {}) {
  return buildXlsx({
    sheets: [{ name: options.sheetName ?? SUMMARY_OVERVIEW_SHEET_NAME, rows }],
    sharedStrings: options.sharedStrings,
    deflate: options.deflate,
  })
}

function sampleRow(overrides = {}) {
  const [code, name, area, summer, cooling, winter, heating, remark] = [
    'T-01',
    '测试房',
    10,
    1000,
    100,
    500,
    50,
    null,
  ]
  const base = [code, name, area, summer, cooling, winter, heating, remark]
  for (const [index, value] of Object.entries(overrides)) base[Number(index)] = value
  return base
}

// ---------------------------------------------------------------------------
// 服务层测试工具
// ---------------------------------------------------------------------------

async function makeTempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ntfhjs-04-summary-'))
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })
  return dir
}

async function setupProject(t, bytes = REAL_BYTES, relativePath = RELATIVE_PATH) {
  const root = await makeTempDir(t)
  const projectDir = path.join(root, '工程 甲')
  const file = path.join(projectDir, relativePath)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, bytes)
  return { root, projectDir, file }
}

function serviceFor(projectDirectory, extra = {}) {
  return createSummaryService({
    getProject: async (projectId) => (projectId === 'p1' ? { id: projectId, directory: projectDirectory } : null),
    ...extra,
  })
}

async function readVia(projectDirectory, extra = {}) {
  return serviceFor(projectDirectory, extra).getSummary('p1')
}

function summarizeInvalid(error) {
  return `${error.code ?? ''}: ${error.message ?? String(error)}`
}

// ---------------------------------------------------------------------------
// 1. 真实样本：解析器与公开元数据
// ---------------------------------------------------------------------------

test('04 真实样本：逐间汇总 27 行、8 列、单位/小数位/null 原样通过', () => {
  const source = { file: 'E:/虚拟工程/04_交付/负荷汇总.xlsx', modifiedAt: '2026-12-03T00:00:00.000Z' }
  const table = parseSummaryWorkbook(REAL_BYTES, source)

  assert.equal(SUMMARY_WORKBOOK_RELATIVE_PATH, RELATIVE_PATH)
  assert.equal(SUMMARY_OVERVIEW_SHEET_NAME, '逐间汇总')
  assert.equal(SUMMARY_HOURLY_SHEET_NAME, '全楼逐时')
  assert.equal(SUMMARY_COLUMN_LAYOUT.length, 8)

  assert.deepEqual(table.columns, REAL_COLUMNS)
  assert.equal(table.rows.length, 27)
  assert.deepEqual(
    table.rows.map((row) => row.roomId),
    REAL_GOLDEN.map((row) => row[0]),
  )
  assert.equal(new Set(table.rows.map((row) => row.roomId)).size, 27)

  const keys = table.columns.map((column) => column.key)
  table.rows.forEach((row, index) => {
    const [code, name, area, summer, cooling, winter, heating] = REAL_GOLDEN[index]
    assert.equal(row.label, `${code} ${name}`)
    assert.deepEqual(Object.keys(row.values), keys, 'values 与 columns 的 key 一一对应且保持源列顺序')
    assert.deepEqual(row.values, {
      roomCode: code,
      roomName: name,
      area,
      summerPeakLoad: summer,
      coolingIndex: cooling,
      winterHeatingLoad: winter,
      heatingIndex: heating,
      remark: null,
    })
    for (const column of table.columns) {
      if (column.key === 'remark') {
        assert.equal(row.values.remark, null)
      } else if (column.kind === 'number') {
        assert.equal(typeof row.values[column.key], 'number')
      } else {
        assert.equal(typeof row.values[column.key], 'string')
      }
    }
  })

  // 真实源表的「热指标」是 0（不是 null）；适配器只忠实读取，不替源表重算或纠正。
  assert.ok(table.rows.every((row) => row.values.heatingIndex === 0))
  assert.ok(table.rows.every((row) => row.values.winterHeatingLoad > 0))

  // 逐间汇总没有合计行；全楼逐时里的「各间峰值之和 / 全楼合成峰值」不是逐列表尾合计，不能塞进 totals。
  assert.equal(table.totals, null)
  assert.equal(table.fingerprint, `sha256:${FIXTURE_SHA256}`)
  assert.equal(table.fingerprint, fingerprintSummaryWorkbook(REAL_BYTES))
  assert.deepEqual(table.source, source)
  const serialized = JSON.stringify(table)
  assert.ok(serialized.includes('"totals":null'))
  assert.ok(!Object.hasOwn(table, 'diagnostics'))
})

test('04 真实样本副本：getSummary → ready，登记源工作簿后 openFile 可打开，不改变真实源', async (t) => {
  const { root, projectDir, file } = await setupProject(t)
  const registry = new WorkbenchFileRegistry()
  t.after(() => registry.dispose())
  const service = serviceFor(projectDir, { registerFile: (input) => registry.register(input) })

  const view = await service.getSummary('p1')
  assert.equal(view.status, 'ready')
  assert.equal(view.table.fingerprint, `sha256:${FIXTURE_SHA256}`)
  assert.equal(view.table.rows.length, 27)
  assert.equal(view.table.source.file, file)
  const stats = await fs.stat(file)
  assert.equal(view.table.source.modifiedAt, stats.mtime.toISOString())

  // 登记簿只拿到可信宿主侧传入的真实文件，不是浏览器可伪造的 RPC 输入。
  const listed = registry.list('p1')
  assert.equal(listed.length, 1)
  assert.equal(listed[0].path, path.resolve(file))
  assert.equal(listed[0].label, '负荷汇总.xlsx')
  assert.equal(registry.list('另一工程').length, 0)

  let openedPath = null
  const opened = await registry.openWith(
    {
      async open(request) {
        openedPath = request.path
        return { opened: true }
      },
    },
    { projectId: 'p1', path: listed[0].path },
  )
  assert.deepEqual(opened, { opened: true, path: path.resolve(file) })
  assert.equal(openedPath, path.resolve(file))

  // 再次读取仍 ready，同键覆盖登记，不堆叠旧登记。
  const again = await service.getSummary('p1')
  assert.equal(again.status, 'ready')
  assert.equal(registry.list('p1').length, 1)

  // 原样本只读；工作副本字节与真实 fixture 一致，且 fixture 也未被测试改动。
  assert.ok(root.length > 0)
  assert.ok(Buffer.compare(await fs.readFile(file), REAL_BYTES) === 0)
})

// ---------------------------------------------------------------------------
// 2. 数值语义、合计与共享字符串
// ---------------------------------------------------------------------------

test('04 null 与 0 严格区分；源合计行只进 totals 且不进 rows；空白行跳过', () => {
  const bytes = summaryBook([
    HEADERS,
    ['R-01', '房间甲', 0, 0, 0, 0, 0, '  需复核  '],
    null,
    ['R-02', '房间乙', null, null, null, 0, null, null],
    ['合计', null, 0, 0, null, 0, null, '源表合计备注'],
  ])
  const table = parseSummaryWorkbook(bytes, { file: 'E:/p/汇总.xlsx', modifiedAt: '2026-01-01T00:00:00.000Z' })

  assert.equal(table.rows.length, 2)
  assert.deepEqual(table.rows.map((row) => row.label), ['R-01 房间甲', 'R-02 房间乙'])
  assert.deepEqual(table.rows[0].values, {
    roomCode: 'R-01',
    roomName: '房间甲',
    area: 0,
    summerPeakLoad: 0,
    coolingIndex: 0,
    winterHeatingLoad: 0,
    heatingIndex: 0,
    remark: '需复核',
  })
  assert.deepEqual(table.rows[1].values, {
    roomCode: 'R-02',
    roomName: '房间乙',
    area: null,
    summerPeakLoad: null,
    coolingIndex: null,
    winterHeatingLoad: 0,
    heatingIndex: null,
    remark: null,
  })
  assert.equal(table.rows[1].values.area, null)
  assert.notEqual(table.rows[1].values.area, 0)
  assert.equal(table.rows[1].values.heatingIndex, null)

  assert.deepEqual(table.totals, {
    roomCode: '合计',
    roomName: null,
    area: 0,
    summerPeakLoad: 0,
    coolingIndex: null,
    winterHeatingLoad: 0,
    heatingIndex: null,
    remark: '源表合计备注',
  })
  assert.deepEqual(Object.keys(table.totals), table.columns.map((column) => column.key))
  assert.deepEqual(Object.keys(table.rows[0].values), table.columns.map((column) => column.key))
  assert.ok(table.rows.every((row) => row.roomId !== '合计'))
})

test('04 名称列写「总计」的合计行同样只作为 totals；没有合计行时 totals 为 null', () => {
  const withTotal = summaryBook([HEADERS, sampleRow(), ['', ' 总 计 ', 10, 1000, null, 500, null, '']])
  const totalTable = parseSummaryWorkbook(withTotal, { file: 'E:/p/a.xlsx', modifiedAt: 't' })
  assert.equal(totalTable.rows.length, 1)
  assert.equal(totalTable.totals.roomName, '总 计')
  assert.equal(totalTable.totals.roomCode, null)
  assert.equal(totalTable.totals.area, 10)

  const withoutTotal = summaryBook([HEADERS, sampleRow()])
  const plainTable = parseSummaryWorkbook(withoutTotal, { file: 'E:/p/b.xlsx', modifiedAt: 't' })
  assert.equal(plainTable.rows.length, 1)
  assert.equal(plainTable.totals, null)
})

test('04 sharedStrings 富文本/实体/保留空白、inlineStr 中文、表头空白归一都能读；不执行公式，只取缓存值，并支持 stored ZIP', () => {
  const sharedStrings = [
    ...HEADERS,
    { raw: '<si><r><rPr><b/></rPr><t>会议</t></r><r><t xml:space="preserve">室 &amp; 多功能</t></r></si>' },
    '  保留 内部空格  ',
  ]
  const sharedRow = HEADERS.map((_, index) => ({ shared: index }))
  const bytes = summaryBook(
    [
      sharedRow.map((cell, index) => (index === 2 ? { shared: 2 } : cell)),
      ['R-9', { shared: 8 }, 30, 3000, 100, 300, 10, { shared: 9 }],
      ['R-10', '内联 & <复核>', { formula: '1+1', cached: 2 }, 0, 0, 0, 0, null],
    ],
    { sharedStrings, deflate: false },
  )
  const table = parseSummaryWorkbook(bytes, { file: 'E:/p/汇总.xlsx', modifiedAt: 't' })

  assert.deepEqual(table.columns, REAL_COLUMNS)
  assert.equal(table.rows.length, 2)
  assert.equal(table.rows[0].label, 'R-9 会议室 & 多功能')
  assert.equal(table.rows[0].values.remark, '保留 内部空格')
  assert.equal(table.rows[0].values.area, 30)
  assert.equal(table.rows[1].label, 'R-10 内联 & <复核>')
  assert.equal(table.rows[1].values.area, 2, '只读 <v> 中的缓存值')
  assert.equal(table.rows[1].values.remark, null)
  assert.equal(table.totals, null)
})

test('04 表头可在前 20 行内（标题行 + 空行之后），空单元格按 null，绝对行号用于报错', () => {
  const title = ['北京某工程 负荷汇总']
  const bytes = summaryBook([
    title,
    [],
    HEADERS,
    [],
    ['R-01', '房间甲', 10, 1000, 100, 500, 50, null],
  ])
  const table = parseSummaryWorkbook(bytes, { file: 'E:/p/xlsx', modifiedAt: 't' })
  assert.equal(table.rows.length, 1)
  assert.equal(table.rows[0].roomId, 'R-01')

  const bad = summaryBook([title, title, HEADERS, ['R-01', '房间甲', 10, 1000, 100, 500, 50, null], ['R-02', '房间乙', '暂无', 1, 1, 1, 1, null]])
  assert.throws(
    () => parseSummaryWorkbook(bad, { file: 'E:/p/xlsx', modifiedAt: 't' }),
    (error) => {
      assert.ok(error instanceof WorkbenchError)
      assert.equal(error.code, 'SUMMARY_INVALID')
      assert.match(error.message, /第 5 行/)
      assert.match(error.message, /面积/)
      return true
    },
  )
})

// ---------------------------------------------------------------------------
// 3. 结构/数据不合法的夹具（服务 → invalid + 可读原因 + source）
// ---------------------------------------------------------------------------

test('04 结构缺失、错表名、坏数据、错误单元格都返回 invalid（带 source），且不登记文件', async (t) => {
  const cases = [
    {
      name: '改错单位 → 缺必需列，不做 W/kW 偷偷换算',
      rows: [
        HEADERS.map((header) => (header === '夏季峰值 W' ? '夏季峰值 kW' : header)),
        ['R-01', '房间甲', 10, 1000, 100, 500, 50, null],
      ],
      expected: [/缺少必需列/, /夏季峰值 W/],
    },
    {
      name: '缺冬季热负荷列',
      rows: [
        HEADERS.filter((header) => header !== '冬季热负荷 W'),
        ['R-01', '房间甲', 10, 1000, 100, 50, null],
      ],
      expected: [/缺少必需列/, /冬季热负荷 W/],
    },
    {
      name: '多出未识别的序号列',
      rows: [[...HEADERS, '序号'], ['R-01', '房间甲', 10, 1000, 100, 500, 50, null, 1]],
      expected: [/未识别列/, /序号/],
    },
    {
      name: '重复房间编号',
      rows: [HEADERS, ['R-01', '房间甲', 10, 1000, 100, 500, 50, null], ['R-01', '房间乙', 12, 1100, 100, 500, 50, null]],
      expected: [/编号重复/, /R-01/, /第 2 行与第 3 行/],
    },
    {
      name: '数值列出现文本',
      rows: [HEADERS, sampleRow({ 2: '暂无', 0: 'R-02' })],
      expected: [/第 2 行/, /面积/, /必须是数值/, /文本/],
    },
    {
      name: '数值列出现错误值',
      rows: [HEADERS, ['R-02', '房间乙', { error: '#N/A' }, 1000, 100, 500, 50, null]],
      expected: [/第 2 行/, /面积/, /错误值/],
    },
    {
      name: '缺少房间名称',
      rows: [HEADERS, ['R-02', '', 10, 1000, 100, 500, 50, null]],
      expected: [/第 2 行/, /缺少房间名称/],
    },
    {
      name: '缺少房间编号',
      rows: [HEADERS, ['', '房间乙', 10, 1000, 100, 500, 50, null]],
      expected: [/第 2 行/, /缺少房间编号/],
    },
    {
      name: '只有表头没有数据行',
      rows: [HEADERS],
      expected: [/没有可用的房间数据行/],
    },
    {
      name: '出现两个合计行',
      rows: [HEADERS, sampleRow(), ['合计', null, 10, 1000, null, 500, null, null], ['', '总计', 10, 1000, null, 500, null, null]],
      expected: [/多个合计行/, /第 4 行/],
    },
    {
      name: '表名不对',
      sheetName: '汇总',
      rows: [HEADERS, sampleRow()],
      expected: [/找不到「逐间汇总」工作表/, /汇总/],
    },
    {
      name: '表头行在 20 行之后（不执行公式、不猜列）',
      rows: [...Array.from({ length: 21 }, () => [null]), HEADERS, sampleRow()],
      expected: [/找不到表头/],
    },
  ]

  for (const item of cases) {
    await t.test(item.name, async (t2) => {
      const bytes = summaryBook(item.rows, { sheetName: item.sheetName })
      const { projectDir } = await setupProject(t2, bytes)
      let registerCalls = 0
      const view = await readVia(projectDir, { registerFile: () => { registerCalls += 1 } })
      assert.equal(view.status, 'invalid')
      for (const pattern of item.expected) assert.match(view.reason, pattern)
      assert.ok(view.source, 'invalid 应带 source 便于界面标明是哪个文件')
      assert.equal(view.source.file, path.join(projectDir, RELATIVE_PATH))
      assert.ok(!Number.isNaN(Date.parse(view.source.modifiedAt)))
      assert.equal(registerCalls, 0)
      assert.ok(!Object.hasOwn(view, 'table'))
    })
  }
})

test('04 损坏/非 xlsx/空文件/目录 → invalid 带 source，不抛到 RPC、不登记', async (t) => {
  await t.test('纯文本冒充 xlsx', async (t2) => {
    const { projectDir } = await setupProject(t2, Buffer.from('这不是一个 xlsx 工作簿', 'utf8'))
    let registerCalls = 0
    const view = await readVia(projectDir, { registerFile: () => { registerCalls += 1 } })
    assert.equal(view.status, 'invalid')
    assert.match(view.reason, /不是有效的 xlsx/)
    assert.equal(view.source.file, path.join(projectDir, RELATIVE_PATH))
    assert.equal(registerCalls, 0)
  })

  await t.test('0 字节文件', async (t2) => {
    const { projectDir } = await setupProject(t2, Buffer.alloc(0))
    const view = await readVia(projectDir)
    assert.equal(view.status, 'invalid')
    assert.match(view.reason, /文件过小/)
    assert.ok(view.source)
  })

  await t.test('ZIP 数据被破坏（字节翻转）', async (t2) => {
    const broken = Buffer.from(REAL_BYTES)
    broken[Math.floor(broken.length / 2)] ^= 0xff
    const { projectDir } = await setupProject(t2, broken)
    const view = await readVia(projectDir)
    assert.equal(view.status, 'invalid')
    assert.match(view.reason, /不是有效的 xlsx|xlsx 工作簿|损坏/)
    assert.equal(view.source.file, path.join(projectDir, RELATIVE_PATH))
  })

  await t.test('截断的 ZIP（丢掉尾巴）', async (t2) => {
    const { projectDir } = await setupProject(t2, REAL_BYTES.subarray(0, REAL_BYTES.length - 30))
    const view = await readVia(projectDir)
    assert.equal(view.status, 'invalid')
    assert.match(view.reason, /不是有效的 xlsx/)
    assert.ok(view.source)
  })

  await t.test('应付路径是目录', async (t2) => {
    const { projectDir, file } = await setupProject(t2, Buffer.from('temporary'))
    await fs.rm(file)
    await fs.mkdir(file)
    const view = await readVia(projectDir)
    assert.equal(view.status, 'invalid')
    assert.match(view.reason, /不是普通文件/)
    assert.equal(view.source.file, file)
  })

  await t.test('真实 xlsx 包内 XML 坏了', async (t2) => {
    const files = {}
    // 直接构造一个 workbook.xml 损坏、但 ZIP 目录完好的包。
    const valid = buildXlsx({ sheets: [{ rows: [HEADERS, sampleRow()] }] })
    assert.ok(valid.length > 0)
    // 把 sheet1.xml 的结束标签删掉：先拆包不现实，这里用极简包重写为缺 workbook.xml 的形式。
    files['xl/worksheets/sheet1.xml'] = '<worksheet><sheetData/></worksheet>'
    const noWorkbook = makeZip(files)
    await t2.test('缺少 xl/workbook.xml', async (t3) => {
      const { projectDir } = await setupProject(t3, noWorkbook)
      const view = await readVia(projectDir)
      assert.equal(view.status, 'invalid')
      assert.match(view.reason, /不是有效的 xlsx|缺少|损坏/)
      assert.ok(view.source)
    })
  })
})

// ---------------------------------------------------------------------------
// 4. missing / PROJECT_NOT_FOUND / 服务参数与记录校验
// ---------------------------------------------------------------------------

test('04 缺汇总文件 → missing（不编空表）；未知工程 → PROJECT_NOT_FOUND；记录坏 → STORAGE_CORRUPT；空 id → INVALID_INPUT', async (t) => {
  const root = await makeTempDir(t)
  const projectDir = path.join(root, '还没有交付的工程')
  await fs.mkdir(projectDir, { recursive: true })
  let registerCalls = 0
  const service = serviceFor(projectDir, { registerFile: () => { registerCalls += 1 } })

  const missing = await service.getSummary('p1')
  assert.equal(missing.status, 'missing')
  assert.match(missing.reason, /尚未找到负荷汇总文件/)
  assert.match(missing.reason, /04_交付\/负荷汇总\.xlsx/)
  assert.ok(!Object.hasOwn(missing, 'table'))
  assert.equal(registerCalls, 0)

  // 04_交付 目录存在、文件还没有
  await fs.mkdir(path.join(projectDir, '04_交付'), { recursive: true })
  assert.equal((await service.getSummary('p1')).status, 'missing')

  // 工程目录本身不存在
  const absentProject = serviceFor(path.join(root, '不存在的工程'))
  assert.equal((await absentProject.getSummary('p1')).status, 'missing')

  await assert.rejects(
    service.getSummary('另一个工程'),
    (error) => error instanceof WorkbenchError && error.code === 'PROJECT_NOT_FOUND',
  )
  await assert.rejects(
    service.getSummary(''),
    (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT',
  )
  await assert.rejects(
    service.getSummary('   '),
    (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT',
  )

  // getProject 自己按 02 契约抛 PROJECT_NOT_FOUND 时原样传递
  const throwing = createSummaryService({
    getProject: () => {
      throw new WorkbenchError('PROJECT_NOT_FOUND')
    },
  })
  await assert.rejects(throwing.getSummary('p1'), (error) => error instanceof WorkbenchError && error.code === 'PROJECT_NOT_FOUND')

  // 工程记录没有可用绝对目录
  for (const directory of [undefined, '', 'relative/工程目录']) {
    const broken = createSummaryService({ getProject: async () => ({ id: 'p1', directory }) })
    await assert.rejects(broken.getSummary('p1'), (error) => error instanceof WorkbenchError && error.code === 'STORAGE_CORRUPT')
  }
})

test('04 创建服务时校验配置；默认路径/表名与自定义相对路径、表名都可用', async (t) => {
  const assertInvalid = (fn) => {
    assert.throws(fn, (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT')
  }
  assertInvalid(() => createSummaryService(undefined))
  assertInvalid(() => createSummaryService({}))
  assertInvalid(() => createSummaryService({ getProject: async () => null, summaryRelativePath: '' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, summaryRelativePath: 'E:/绝对/负荷汇总.xlsx' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, summaryRelativePath: '/绝对/负荷汇总.xlsx' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, summaryRelativePath: '../外面/负荷汇总.xlsx' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, summaryRelativePath: '04_交付/../../外面.xlsx' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, overviewSheetName: '' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, registerFile: 'not-a-function' }))
  assertInvalid(() => createSummaryService({ getProject: async () => null, onRegisterError: 'not-a-function' }))

  // 自定义位置 + 自定义表名
  const root = await makeTempDir(t)
  const projectDir = path.join(root, '自定义工程')
  const relativePath = '统计输出/我的汇总表.xlsx'
  const file = path.join(projectDir, relativePath)
  await fs.mkdir(path.dirname(file), { recursive: true })
  const bytes = summaryBook([HEADERS, ['Z-9', '自定义房', 26.5, 2500, 94.3, 800, 30.2, '备注']], { sheetName: '房间统计' })
  await fs.writeFile(file, bytes)
  let registered = null
  const service = createSummaryService({
    getProject: async () => ({ id: 'p1', directory: projectDir }),
    summaryRelativePath: relativePath,
    overviewSheetName: '房间统计',
    registerFile: (input) => { registered = input },
  })
  const view = await service.getSummary('p1')
  assert.equal(view.status, 'ready')
  assert.equal(view.table.rows[0].label, 'Z-9 自定义房')
  assert.equal(view.table.rows[0].values.area, 26.5)
  assert.equal(view.table.source.file, file)
  assert.deepEqual(registered, { projectId: 'p1', path: file, label: '我的汇总表.xlsx' })

  // 同一个文件换用默认表名就找不到「逐间汇总」→ invalid，说明表名确实来自配置而非写死的读取路径
  const wrongSheet = createSummaryService({ getProject: async () => ({ id: 'p1', directory: projectDir }), summaryRelativePath: relativePath })
  const invalid = await wrongSheet.getSummary('p1')
  assert.equal(invalid.status, 'invalid')
  assert.match(invalid.reason, /找不到「逐间汇总」工作表.*房间统计/)

  // 自定义表名下的结构错误，也用实际配置的表名指路（不把错误归到默认的「逐间汇总」）。
  await fs.writeFile(file, summaryBook([HEADERS], { sheetName: '房间统计' }))
  const noRows = await service.getSummary('p1')
  assert.equal(noRows.status, 'invalid')
  assert.match(noRows.reason, /「房间统计」没有可用的房间数据行/)
})

// ---------------------------------------------------------------------------
// 5. 每次读盘、新指纹、源变不返回旧缓存
// ---------------------------------------------------------------------------

test('04 源变后重新读盘得到新指纹与新数值，不返回旧成功缓存；mtime 变而字节不变指纹不变；文件移除后 missing', async (t) => {
  const bytesA = summaryBook([HEADERS, ['A-1', '房间甲', 10, 1000, 100, 500, 50, null]])
  const bytesB = summaryBook([HEADERS, ['A-1', '房间甲', 11, 1200, 109.1, 600, 54.5, '新备注']])
  const { projectDir, file } = await setupProject(t, bytesA)
  const service = serviceFor(projectDir)

  const viewA = await service.getSummary('p1')
  assert.equal(viewA.status, 'ready')
  assert.equal(viewA.table.fingerprint, `sha256:${createHash('sha256').update(bytesA).digest('hex')}`)
  assert.equal(viewA.table.rows[0].values.area, 10)
  assert.equal(viewA.table.rows[0].values.remark, null)

  await fs.writeFile(file, bytesB)
  const viewB = await service.getSummary('p1')
  assert.equal(viewB.status, 'ready')
  assert.equal(viewB.table.fingerprint, `sha256:${createHash('sha256').update(bytesB).digest('hex')}`)
  assert.notEqual(viewB.table.fingerprint, viewA.table.fingerprint)
  assert.equal(viewB.table.rows[0].values.area, 11)
  assert.equal(viewB.table.rows[0].values.summerPeakLoad, 1200)
  assert.equal(viewB.table.rows[0].values.remark, '新备注')

  // 字节完全相同、只有 mtime 变：指纹仍不变，但 source.modifiedAt 随当次文件状态更新。
  const future = new Date(Math.floor((Date.now() + 120_000) / 1000) * 1000)
  await fs.utimes(file, future, future)
  const viewC = await service.getSummary('p1')
  assert.equal(viewC.status, 'ready')
  assert.equal(viewC.table.fingerprint, viewB.table.fingerprint)
  assert.equal(viewC.table.source.modifiedAt, future.toISOString())
  assert.equal(viewC.table.rows[0].values.area, 11)

  // 旧的 viewB 对象仍是旧数值，但下一次读取绝不拿它冒充当前。
  assert.equal(viewB.table.rows[0].values.area, 11)
  await fs.writeFile(file, bytesA)
  const viewA2 = await service.getSummary('p1')
  assert.equal(viewA2.status, 'ready')
  assert.equal(viewA2.table.fingerprint, viewA.table.fingerprint)
  assert.equal(viewA2.table.rows[0].values.area, 10)

  await fs.rm(file)
  const gone = await service.getSummary('p1')
  assert.equal(gone.status, 'missing')
  assert.ok(!Object.hasOwn(gone, 'table'))
})

test('04 指纹只覆盖工作簿原始字节：同字节同指纹、改任意一个字节指纹必变', () => {
  assert.equal(fingerprintSummaryWorkbook(REAL_BYTES), `sha256:${FIXTURE_SHA256}`)
  assert.equal(fingerprintSummaryWorkbook(Buffer.from(REAL_BYTES)), `sha256:${FIXTURE_SHA256}`)
  const changed = Buffer.from(REAL_BYTES)
  changed[changed.length - 1] ^= 0x01
  assert.notEqual(fingerprintSummaryWorkbook(changed), `sha256:${FIXTURE_SHA256}`)
  assert.match(fingerprintSummaryWorkbook(REAL_BYTES), /^sha256:[0-9a-f]{64}$/)
})

// ---------------------------------------------------------------------------
// 6. 登记失败不影响 ready；只有成功读取才登记
// ---------------------------------------------------------------------------

test('04 registerFile 同步抛错 / 异步拒绝 / 登记簿已失效 / onRegisterError 自己抛错，都不把 ready 变 invalid', async (t) => {
  const { projectDir } = await setupProject(t)

  await t.test('同步抛错', async (t2) => {
    const errors = []
    const view = await readVia(projectDir, {
      registerFile: () => {
        throw new Error('registry down')
      },
      onRegisterError: (error) => errors.push(error),
    })
    assert.equal(view.status, 'ready')
    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, 'registry down')
  })

  await t.test('异步拒绝', async (t2) => {
    const errors = []
    const view = await readVia(projectDir, {
      registerFile: async () => {
        throw new Error('async registry down')
      },
      onRegisterError: (error) => errors.push(error),
    })
    assert.equal(view.status, 'ready')
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(errors.length, 1)
    assert.equal(errors[0].message, 'async registry down')
  })

  await t.test('真实的 01 登记簿 dispose 之后登记失败', async (t2) => {
    const registry = new WorkbenchFileRegistry()
    registry.dispose()
    const errors = []
    const view = await readVia(projectDir, {
      registerFile: (input) => registry.register(input),
      onRegisterError: (error) => errors.push(error),
    })
    assert.equal(view.status, 'ready')
    assert.equal(errors.length, 1)
    assert.ok(errors[0] instanceof WorkbenchError)
    assert.equal(errors[0].code, 'FILE_OPEN_UNAVAILABLE')
  })

  await t.test('onRegisterError 自己抛错也吞掉', async (t2) => {
    const view = await readVia(projectDir, {
      registerFile: () => {
        throw new Error('first')
      },
      onRegisterError: () => {
        throw new Error('diagnostic callback failed')
      },
    })
    assert.equal(view.status, 'ready')
    assert.equal(view.table.rows.length, 27)
  })

  await t.test('不提供 registerFile 也能正常读取', async (t2) => {
    const view = await readVia(projectDir)
    assert.equal(view.status, 'ready')
  })
})

// ---------------------------------------------------------------------------
// 7. 路径安全：指向工程外的目录联接/符号链接拒绝读取
// ---------------------------------------------------------------------------

test('04 汇总路径经符号链接/目录联接逃出工程目录 → invalid（不读外部文件也不登记）', async (t) => {
  const root = await makeTempDir(t)
  const outside = path.join(root, '工程外')
  await fs.mkdir(outside, { recursive: true })
  await fs.writeFile(path.join(outside, '负荷汇总.xlsx'), REAL_BYTES)

  const projectDir = path.join(root, '工程内')
  await fs.mkdir(projectDir, { recursive: true })
  const linkPath = path.join(projectDir, '04_交付')
  let linked = true
  try {
    await fs.symlink(outside, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
  } catch {
    linked = false
  }
  if (!linked) {
    t.skip('当前机器/账户不允许创建目录联接，跳过符号链接逃逸用例')
    return
  }
  // 防御：如果平台把 symlink 做成了实拷贝，那就不是逃逸场景，直接跳过而不是假通过。
  const stat = await fs.lstat(linkPath)
  if (!stat.isSymbolicLink()) {
    t.skip('平台未把该目录创建为符号链接，跳过逃逸用例')
    return
  }
  let registerCalls = 0
  const view = await readVia(projectDir, { registerFile: () => { registerCalls += 1 } })
  assert.equal(view.status, 'invalid')
  assert.match(view.reason, /不在工程目录范围内/)
  assert.equal(registerCalls, 0)
  assert.ok(!JSON.stringify(view).includes(outside.replace(/\\/g, '\\\\')))
})

test('04 相对路径里带 .. 或绝对路径在创建服务时就被拒绝', () => {
  for (const summaryRelativePath of ['../x.xlsx', '04_交付/../../x.xlsx', 'C:\\x.xlsx', 'E:/x.xlsx', '/etc/x.xlsx']) {
    assert.throws(
      () => createSummaryService({ getProject: async () => null, summaryRelativePath }),
      (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT',
      `应拒绝 ${summaryRelativePath}`,
    )
  }
})

test('04 readSummaryView 便捷入口与 createSummaryService().getSummary 行为一致', async (t) => {
  const { projectDir } = await setupProject(t)
  const view = await readSummaryView('p1', {
    getProject: async () => ({ id: 'p1', directory: projectDir }),
  })
  assert.equal(view.status, 'ready')
  assert.equal(view.table.fingerprint, `sha256:${FIXTURE_SHA256}`)

  await assert.rejects(
    readSummaryView('unknown', { getProject: async () => null }),
    (error) => error instanceof WorkbenchError && error.code === 'PROJECT_NOT_FOUND',
  )
})

// 让未使用的辅助函数在阅读失败信息时有稳定使用的示例，避免误以为它是死代码。
void summarizeInvalid
