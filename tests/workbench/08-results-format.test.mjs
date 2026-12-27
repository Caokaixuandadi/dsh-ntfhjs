import test from 'node:test'
import assert from 'node:assert/strict'
import {
  NULL_PLACEHOLDER,
  columnAccessibleName,
  compareSummaryValues,
  describeJobItemStatus,
  describeJobStatus,
  describeSheetReview,
  describeSheetState,
  describeWarningSource,
  errorMessageOf,
  filterSummaryRows,
  formatSummaryCell,
  formatTimestamp,
  isAbsoluteDirectoryPath,
  isNumericColumn,
  isTerminalJobStatus,
  pendingReviewItemCount,
  resultsCss,
  SHEET_REVIEW_CAUTION,
  sheetReviewOf,
  sortSummaryRows,
} from '../../dist/workbench/esm/ui/results/index.js'

/** 与 mock 简略表结构一致的列元数据（含单位、精度、整数列与无单位文本列）。 */
const columns = [
  { key: 'area', label: '房间面积', unit: 'm²', precision: 1, kind: 'number', totals: true },
  { key: 'coolingLoad', label: '夏季冷负荷', unit: 'kW', precision: 2, kind: 'number', totals: true },
  { key: 'heatingLoad', label: '冬季热负荷', unit: 'kW', precision: 2, kind: 'number' },
  { key: 'count', label: '设备数量', unit: '台', precision: 0, kind: 'integer', totals: true },
  { key: 'remark', label: '备注', kind: 'text' },
]

const byKey = Object.fromEntries(columns.map((column) => [column.key, column]))

const rows = [
  { roomId: 'r1', label: '大厅', values: { area: 128.5, coolingLoad: 18.6, heatingLoad: 12.4, count: 2, remark: null } },
  { roomId: 'r2', label: '会议室', values: { area: 42, coolingLoad: 7.35, heatingLoad: null, count: 0, remark: 'b' } },
  { roomId: 'r3', label: '办公室', values: { area: 28.6, coolingLoad: null, heatingLoad: 2.1, count: 5, remark: 'A' } },
  { roomId: 'r4', label: '设备间', values: { area: 16, coolingLoad: 0, heatingLoad: 0, count: null, remark: 'c' } },
]

const ids = (list) => list.map((row) => row.roomId)

test('08 简略表格式化：null/缺失显示占位，0 仍按精度显示为数字，单位与千分位来自列元数据', () => {
  assert.equal(NULL_PLACEHOLDER, '—')
  const cooling = byKey.coolingLoad
  assert.equal(formatSummaryCell(null, cooling), '—')
  assert.equal(formatSummaryCell(undefined, cooling), '—')
  assert.equal(formatSummaryCell(0, cooling), '0.00')
  assert.equal(formatSummaryCell(-0, cooling), '0.00')
  assert.equal(formatSummaryCell(7.35, cooling), '7.35')
  assert.equal(formatSummaryCell(18.6, cooling), '18.60')
  assert.equal(formatSummaryCell(12345.6, cooling), '12,345.60')
  assert.equal(formatSummaryCell(0, byKey.count), '0')
  assert.equal(formatSummaryCell(1234, byKey.count), '1,234')
  // 没有 precision 的数值列原样显示；文本列里的数字保持字符串/不被加小数位。
  assert.equal(formatSummaryCell(128.5, byKey.area), '128.5')
  assert.equal(formatSummaryCell(42, { ...byKey.area, precision: undefined }), '42')
  assert.equal(formatSummaryCell(42, byKey.remark), '42')
  // 字符串原样保留（包括看起来像数字的字符串、空白与全角字符）；不能把字符串 0 当作 null。
  assert.equal(formatSummaryCell('0', cooling), '0')
  assert.equal(formatSummaryCell('  7.35 ', cooling), '  7.35 ')
  assert.equal(formatSummaryCell('未给出', cooling), '未给出')
  // 非有限数值不会被格式化成 NaN/Infinity 之外的假值。
  assert.equal(formatSummaryCell(Number.POSITIVE_INFINITY, cooling), 'Infinity')
  // 精度按 0–20 截断；非法的负精度退回原样显示。
  assert.equal(formatSummaryCell(1.23456, { kind: 'number', precision: 3.9 }), '1.235')
  assert.equal(formatSummaryCell(1.23456, { kind: 'number', precision: -1 }), '1.23456')
  assert.equal(formatSummaryCell(5, { kind: 'number', precision: 25 }), '5.00000000000000000000')

  assert.equal(isNumericColumn(byKey.area), true)
  assert.equal(isNumericColumn(byKey.count), true)
  assert.equal(isNumericColumn(byKey.remark), false)
  assert.equal(columnAccessibleName(byKey.area), '房间面积（m²）')
  assert.equal(columnAccessibleName(byKey.remark), '备注')
})

test('08 简略表排序：数值列按数值比较、空值升序/降序都在最后、同值保持原顺序且不改原数组', () => {
  const asc = ids(sortSummaryRows(rows, columns, { key: 'heatingLoad', direction: 'asc' }))
  assert.deepEqual(asc, ['r4', 'r3', 'r1', 'r2'])
  const desc = ids(sortSummaryRows(rows, columns, { key: 'heatingLoad', direction: 'desc' }))
  assert.deepEqual(desc, ['r1', 'r3', 'r4', 'r2'])

  // null 与 0 是两回事：0 参与数值比较，null 始终最后。
  assert.deepEqual(ids(sortSummaryRows(rows, columns, { key: 'coolingLoad', direction: 'asc' })), ['r4', 'r2', 'r1', 'r3'])
  assert.deepEqual(ids(sortSummaryRows(rows, columns, { key: 'coolingLoad', direction: 'desc' })), ['r1', 'r2', 'r4', 'r3'])

  // 稳定排序：等值行保持输入顺序。
  const tied = [
    { roomId: 'a', label: '甲', values: { area: 5, remark: null } },
    { roomId: 'b', label: '乙', values: { area: 3, remark: 'x' } },
    { roomId: 'c', label: '丙', values: { area: 5, remark: 'y' } },
    { roomId: 'd', label: '丁', values: { area: 5, remark: null } },
  ]
  const tiedColumns = [{ key: 'area', label: '面积', precision: 1, kind: 'number' }, { key: 'remark', label: '备注', kind: 'text' }]
  assert.deepEqual(ids(sortSummaryRows(tied, tiedColumns, { key: 'area', direction: 'asc' })), ['b', 'a', 'c', 'd'])
  assert.deepEqual(ids(sortSummaryRows(tied, tiedColumns, { key: 'area', direction: 'desc' })), ['a', 'c', 'd', 'b'])

  // 文本列按中文 Collator 排序；空值在最后。
  assert.deepEqual(ids(sortSummaryRows(rows, columns, { key: 'remark', direction: 'asc' })), ['r3', 'r2', 'r4', 'r1'])
  assert.deepEqual(ids(sortSummaryRows(rows, columns, { key: 'remark', direction: 'desc' })), ['r4', 'r2', 'r3', 'r1'])

  // 原数组始终不变；不排序或未知列返回副本。
  assert.deepEqual(ids(rows), ['r1', 'r2', 'r3', 'r4'])
  const copy = sortSummaryRows(rows, columns, null)
  assert.deepEqual(ids(copy), ids(rows))
  assert.notEqual(copy, rows)
  const unknown = sortSummaryRows(rows, columns, { key: 'not-exist', direction: 'asc' })
  assert.deepEqual(ids(unknown), ids(rows))
  assert.notEqual(unknown, rows)

  // 比较函数本身不把 null 当 0：null 与 0 的文本比较结果不相等。
  assert.notEqual(compareSummaryValues(null, 0, byKey.coolingLoad), 0)
})

test('08 简略表筛选：按房间名称/标识及“格式化后的可见文本”做大小写不敏感子串匹配', () => {
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '15.20')), [])
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '18.60')), ['r1'])
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '7.35')), ['r2'])
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '0.00')), ['r4'])
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '会议室')), ['r2'])
  // 房间标识不区分大小写。
  assert.deepEqual(ids(filterSummaryRows(rows, columns, 'R3')), ['r3'])
  // 单元格文本大小写不敏感：remark 'A'。
  assert.deepEqual(ids(filterSummaryRows(rows, columns, 'a')), ['r3'])
  // 空白或无匹配。
  assert.deepEqual(ids(filterSummaryRows(rows, columns, '   ')), ['r1', 'r2', 'r3', 'r4'])
  assert.deepEqual(ids(filterSummaryRows(rows, columns, ' 不存在 ')), [])
  // 过滤不能改变原数组或行顺序；空查询返回副本。
  const all = filterSummaryRows(rows, columns, '')
  assert.deepEqual(ids(all), ['r1', 'r2', 'r3', 'r4'])
  assert.notEqual(all, rows)
  assert.deepEqual(ids(rows), ['r1', 'r2', 'r3', 'r4'])
  // 过滤后再排序：先筛后排的常见组合（只匹配 0.00 的设备间）。
  assert.deepEqual(ids(sortSummaryRows(filterSummaryRows(rows, columns, '0.00'), columns, { key: 'area', direction: 'desc' })), ['r4'])
})

test('08 导出目录校验只接受绝对路径（盘符/UNC/POSIX 根）', () => {
  for (const good of ['D:\\交回', 'D:/交回', '  D:\\交回  ', '\\\\server\\share', '//server/share', '/tmp/export']) {
    assert.equal(isAbsoluteDirectoryPath(good), true, `应接受 ${JSON.stringify(good)}`)
  }
  for (const bad of ['', '   ', '交回', 'relative/path', '.\\out', 'C:', 'C:relative', 'file:///D:/x']) {
    assert.equal(isAbsoluteDirectoryPath(bad), false, `应拒绝 ${JSON.stringify(bad)}`)
  }
})

test('08 房间状态/任务状态说明：四类房间状态与四类任务条目状态都有可见文字', () => {
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'current' }), { label: '已有计算书，可复用', tone: 'success', detail: undefined })
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'needs_generation' }), { label: '待生成', tone: 'info', detail: undefined })
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'stale', reason: '旧版' }), { label: '已过期，需重新生成', tone: 'warning', detail: '旧版' })
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'unavailable', reason: '缺少生成器' }), { label: '不可用', tone: 'danger', detail: '缺少生成器' })
  // 状态未返回或未知状态不能被当作可用。
  assert.equal(describeSheetState(undefined).label, '状态未返回')
  assert.equal(describeSheetState({ roomId: 'r', state: 'unavailable' }).tone, 'danger')
  assert.equal(describeSheetState({ roomId: 'r', state: 'weird' }).label, '状态未知')

  assert.equal(describeJobItemStatus('queued').label, '等待中')
  assert.equal(describeJobItemStatus('running').label, '生成中…')
  assert.equal(describeJobItemStatus('succeeded').label, '成功')
  assert.equal(describeJobItemStatus('failed').label, '失败')
  assert.equal(describeJobItemStatus('succeeded').tone, 'success')
  assert.equal(describeJobItemStatus('failed').tone, 'danger')

  assert.equal(describeJobStatus('running').label, '正在生成…')
  assert.equal(describeJobStatus('completed').label, '全部成功')
  assert.equal(describeJobStatus('completed_with_errors').label, '部分失败')
  assert.equal(describeJobStatus('failed').label, '生成失败')
  assert.equal(isTerminalJobStatus('completed'), true)
  assert.equal(isTerminalJobStatus('completed_with_errors'), true)
  assert.equal(isTerminalJobStatus('failed'), true)
  assert.equal(isTerminalJobStatus('running'), false)
  assert.equal(isTerminalJobStatus(null), false)
  assert.equal(isTerminalJobStatus('weird'), false)
})

test('08 错误信息与时间显示：保留后端原文、错误码与无法识别的兜底', () => {
  assert.deepEqual(errorMessageOf({ code: 'FILE_NOT_REGISTERED', message: '该文件未在工作台登记，不能从界面打开。' }), {
    message: '该文件未在工作台登记，不能从界面打开。',
    code: 'FILE_NOT_REGISTERED',
  })
  // 只有错误码时仍给出可读文字与错误码。
  assert.deepEqual(errorMessageOf({ code: 'EXPORT_CONFLICT' }), { message: '操作失败（EXPORT_CONFLICT）', code: 'EXPORT_CONFLICT' })
  assert.deepEqual(errorMessageOf({ code: 'X', message: '   ' }), { message: '操作失败（X）', code: 'X' })
  assert.deepEqual(errorMessageOf(new Error('磁盘忙')), { message: '磁盘忙' })
  assert.deepEqual(errorMessageOf('字符串错误'), { message: '字符串错误' })
  assert.deepEqual(errorMessageOf(null), { message: '操作失败：未返回可读原因。' })
  assert.deepEqual(errorMessageOf({}), { message: '操作失败：未返回可读原因。' })
  assert.deepEqual(errorMessageOf(''), { message: '操作失败：未返回可读原因。' })

  const local = new Date(2026, 0, 15, 9, 4, 5)
  assert.equal(formatTimestamp(local.toISOString()), '2026-01-15 09:04:05')
  assert.equal(formatTimestamp('不是日期'), '不是日期')
})

test('08 样式包含固定表头、右对齐数值与复选框焦点样式（浅/深色由语义变量驱动）', () => {
  assert.match(resultsCss, /\.ntfhjs-table thead th\s*\{[^}]*position:\s*sticky/s)
  assert.match(resultsCss, /\.ntfhjs-table thead th\s*\{[^}]*top:\s*0/s)
  assert.match(resultsCss, /:is\(button, input\):focus-visible\s*\{[^}]*outline:/s)
  assert.match(resultsCss, /\.ntfhjs-table th\.ntfhjs-num, \.ntfhjs-table td\.ntfhjs-num\s*\{[^}]*text-align:\s*right/s)
  assert.match(resultsCss, /overflow:\s*auto/)
})

test('08 口径警告徽标：current 无警告仍绿色可复用，有待核对项则逐级显示黄色与数量', () => {
  const warnings = Array.from({ length: 8 }, (_, index) => ({
    code: `input.assumption.${index + 1}`,
    source: index === 7 ? 'record' : 'input',
    message: `第 ${index + 1} 条待确认的输入假设`,
  }))

  // 兼容旧语义：没有口径字段、或明确无警告，仍是绿色可复用。
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'current' }), {
    label: '已有计算书，可复用',
    tone: 'success',
    detail: undefined,
  })
  assert.deepEqual(
    describeSheetState({ roomId: 'r', state: 'current', warnings: [], needsReview: false }),
    { label: '已有计算书，可复用', tone: 'success', detail: undefined },
  )

  // current + 8 条警告：黄色待核对，数量与“确认前不要直接使用”都要出现，不能被绿色复用掩盖。
  const stateBadge = describeSheetState({ roomId: 'r', state: 'current', warnings, needsReview: true })
  assert.equal(stateBadge.tone, 'warning')
  assert.equal(stateBadge.label, '已生成，待核对（8 项）')
  assert.equal(stateBadge.detail, SHEET_REVIEW_CAUTION)
  assert.match(stateBadge.detail, /确认前不要直接使用/)
  assert.equal(stateBadge.label.includes('可复用'), false)
  // 只带 warnings、遗漏 needsReview 的旧后端仍按待核对处理（warnings 非空本身即待核对）。
  assert.deepEqual(describeSheetState({ roomId: 'r', state: 'current', warnings }), stateBadge)
  // 只有 needsReview=true 也不能退回绿色；没有逐条 warning 时数量为 0，仍需核对。
  const flagOnly = describeSheetState({ roomId: 'r', state: 'current', needsReview: true })
  assert.equal(flagOnly.tone, 'warning')
  assert.match(flagOnly.label, /待核对/)
  // 非 current 状态不受口径字段影响，原有语气与文案不变。
  assert.equal(describeSheetState({ roomId: 'r', state: 'stale', warnings }).tone, 'warning')
  assert.equal(describeSheetState({ roomId: 'r', state: 'stale', warnings }).label, '已过期，需重新生成')
  assert.equal(describeSheetState({ roomId: 'r', state: 'needs_generation', warnings }).label, '待生成')

  // 成功任务项：有警告必须是黄色待核对，不能只显示绿色“成功”。
  const itemBadge = describeJobItemStatus('succeeded', { warnings, needsReview: true })
  assert.equal(itemBadge.tone, 'warning')
  assert.equal(itemBadge.label, '待核对（8 项）')
  assert.equal(itemBadge.detail, SHEET_REVIEW_CAUTION)
  assert.deepEqual(describeJobItemStatus('succeeded', { warnings: [], needsReview: false }), {
    label: '成功',
    tone: 'success',
  })
  assert.deepEqual(describeJobItemStatus('succeeded'), { label: '成功', tone: 'success' })
  assert.deepEqual(describeJobItemStatus('failed', { warnings, needsReview: true }), { label: '失败', tone: 'danger' })

  const pendingItem = { roomId: 'r1', roomLabel: '大堂', status: 'succeeded', filePath: 'D:\\a.xlsx', warnings, needsReview: true }
  const cleanItem = { roomId: 'r2', roomLabel: '办公', status: 'succeeded', filePath: 'D:\\b.xlsx', warnings: [], needsReview: false }
  const runningItem = { roomId: 'r3', roomLabel: '会议', status: 'running' }
  const failedItem = { roomId: 'r4', roomLabel: '设备', status: 'failed', message: 'x' }
  assert.equal(pendingReviewItemCount([pendingItem, cleanItem, runningItem, failedItem]), 1)
  assert.equal(pendingReviewItemCount(null), 0)
  assert.equal(pendingReviewItemCount(undefined), 0)

  // 整个任务 completed 但含待核对项：不得显示“全部成功”。
  const jobBadge = describeJobStatus('completed', [pendingItem, cleanItem])
  assert.equal(jobBadge.tone, 'warning')
  assert.equal(jobBadge.label, '生成完成，1 间待核对')
  assert.equal(jobBadge.detail, SHEET_REVIEW_CAUTION)
  assert.equal(jobBadge.label.includes('全部成功'), false)
  assert.deepEqual(describeJobStatus('completed', [cleanItem]), { label: '全部成功', tone: 'success' })
  assert.deepEqual(describeJobStatus('completed'), { label: '全部成功', tone: 'success' })
  // 部分失败/失败保持原有语气和文案，不被待核对改写。
  assert.deepEqual(describeJobStatus('completed_with_errors', [pendingItem, failedItem]), {
    label: '部分失败',
    tone: 'warning',
  })
  assert.deepEqual(describeJobStatus('failed', [failedItem]), { label: '生成失败', tone: 'danger' })

  // 导出文件逐个看口径：有警告的文件不得是绿色“无保留通过”。
  const fileBadge = describeSheetReview({ roomId: 'r1', roomLabel: '大堂', filePath: 'D:\\a.xlsx', warnings, needsReview: true })
  assert.equal(fileBadge.tone, 'warning')
  assert.equal(fileBadge.label, '待核对（8 项）')
  assert.equal(fileBadge.detail, SHEET_REVIEW_CAUTION)
  assert.deepEqual(describeSheetReview({ warnings: [], needsReview: false }), { label: '无待核对警告', tone: 'success' })
  const unreported = describeSheetReview({ roomId: 'r2', roomLabel: '办公', filePath: 'D:\\b.xlsx' })
  assert.equal(unreported.tone, 'neutral')
  assert.equal(unreported.label, '未返回口径评估')

  // 解析摘要：warnings 非空或 needsReview=true 都待核对；仅显式无警告的两字段齐全才算无保留。
  assert.equal(sheetReviewOf({ warnings }).needsReview, true)
  assert.equal(sheetReviewOf({ needsReview: true }).needsReview, true)
  assert.equal(sheetReviewOf({ warnings: [], needsReview: false }).needsReview, false)
  assert.equal(sheetReviewOf(undefined).needsReview, false)
  assert.equal(sheetReviewOf({ warnings }).warningCount, 8)
  // 返回副本，调用方修改不反写状态对象。
  const source = { warnings, needsReview: true }
  const parsed = sheetReviewOf(source)
  parsed.warnings[0].message = '被调用方改写'
  assert.equal(source.warnings[0].message, '第 1 条待确认的输入假设')

  // 来源中文含义保留：输入口径、生成器、旧记录未评估。
  assert.equal(describeWarningSource('input'), '输入口径')
  assert.equal(describeWarningSource('generator'), '生成器')
  assert.equal(describeWarningSource('record'), '旧记录未评估')
  assert.match(describeWarningSource('something-else'), /来源未知/)
})
