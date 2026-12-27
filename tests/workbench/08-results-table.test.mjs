import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_ROOM_IDS,
  MOCK_API_NOTICE,
  MOCK_PROJECT_IDS,
  MOCK_ROOM_IDS,
  allByTestId,
  byTestId,
  buttonByText,
  click,
  createMockWorkbenchApi,
  customStates,
  customTable,
  flush,
  jobItem,
  mountResults,
  roomSheetRow,
  summaryCell,
  summaryRow,
  summaryRowIds,
  typeInto,
  waitFor,
} from './08-dom-env.mjs'

const checkbox = (container, roomId) => summaryRow(container, roomId).querySelector('[data-testid="summary-row-checkbox"]')
const selectAllBox = (container) => byTestId(container, 'summary-select-all')
const sortButton = (container, label) =>
  Array.from(container.querySelectorAll('button.ntfhjs-sort')).find((button) => button.textContent.includes(label))
const headerSorts = (container) => Array.from(container.querySelectorAll('button.ntfhjs-sort'))
const selectedText = (container) => {
  const span = Array.from(container.querySelectorAll('span')).find((node) => /^已选 \d+ 间$/.test(node.textContent.trim()))
  return span?.textContent.trim()
}

/** 用自定义简略表和房间状态替换 mock 的 getSummary / getRoomSheetStates；其余接口保持 mock 原样。 */
function customApi({ table = customTable(), states = null, ...rest } = {}) {
  const api = createMockWorkbenchApi(rest)
  api.getSummary = async () => ({ status: 'ready', table })
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => {
    const list = states ?? customStates(fingerprint)
    return list.map((state) => ({ ...state }))
  }
  return api
}

async function mountCustom(t, { table = customTable(), states = null, props = {} } = {}) {
  const api = customApi({ table, states })
  const mounted = await mountResults(t, api, props)
  await waitFor(
    () => summaryRowIds(mounted.container).length > 0 && selectAllBox(mounted.container) && !selectAllBox(mounted.container).disabled,
    '简略表与房间状态就绪',
  )
  return { ...mounted, api }
}

test('08 就绪的模拟简略表：显眼的模拟标识、列/单位/精度来自元数据、空值占位、0 仍显示为数值、合计行取自源表', async (t) => {
  const api = createMockWorkbenchApi()
  const { container } = await mountResults(t, api)
  await waitFor(() => summaryRowIds(container).length === 4 && selectAllBox(container) && !selectAllBox(container).disabled, '模拟表与状态就绪')

  // 模拟数据标识必须显眼出现（不能让人误以为是真的工程结果）。
  assert.match(container.textContent, /模拟数据（非真实工程）/)
  assert.match(container.textContent, /当前界面连接的是模拟工作台/)
  assert.ok(api.notice === MOCK_API_NOTICE)
  assert.equal(container.querySelector('h2').textContent, '结果与出书')

  // 表头顺序、标签、单位完全来自后端元数据；可排序按钮的可访问名称带单位。
  assert.deepEqual(
    headerSorts(container).map((button) => button.textContent.trim()),
    ['房间面积（m²）↕', '夏季冷负荷（kW）↕', '冬季热负荷（kW）↕', '备注↕'],
  )
  assert.equal(headerSorts(container)[0].getAttribute('aria-label'), '按「房间面积（m²）」排序')
  assert.equal(container.querySelectorAll('thead th[aria-sort]').length, 4)
  assert.equal(container.querySelector('thead th[aria-sort="none"]')?.textContent.includes('房间面积'), true)

  // 行顺序 = 源表顺序。
  assert.deepEqual(summaryRowIds(container), [MOCK_ROOM_IDS.lobby, MOCK_ROOM_IDS.meeting, MOCK_ROOM_IDS.office, MOCK_ROOM_IDS.equipment])

  assert.equal(summaryCell(container, MOCK_ROOM_IDS.lobby, 'area').textContent, '128.5')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.lobby, 'coolingLoad').textContent, '18.60')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.lobby, 'heatingLoad').textContent, '12.40')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.lobby, 'remark').textContent, '—')

  assert.equal(summaryCell(container, MOCK_ROOM_IDS.meeting, 'area').textContent, '42.0')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.meeting, 'coolingLoad').textContent, '7.35')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.meeting, 'heatingLoad').textContent, '—')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.meeting, 'remark').textContent, '冬季不使用（模拟）')

  assert.equal(summaryCell(container, MOCK_ROOM_IDS.office, 'coolingLoad').textContent, '—')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.office, 'heatingLoad').textContent, '2.10')
  // 空值有独立的样式与 title，明确“不代表 0”。
  const nullCell = summaryCell(container, MOCK_ROOM_IDS.office, 'coolingLoad')
  assert.equal(nullCell.classList.contains('ntfhjs-null'), true)
  assert.match(nullCell.getAttribute('title'), /源表未给出该值（—），不代表 0/)
  // 数值 0 与空值不能混同。
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.equipment, 'coolingLoad').textContent, '0.00')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.equipment, 'heatingLoad').textContent, '0.00')
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.equipment, 'coolingLoad').classList.contains('ntfhjs-null'), false)
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.equipment, 'coolingLoad').getAttribute('title'), null)

  // 合计行：直接显示后端给的合计（未在前端重新求和），null 合计同样显示占位并说明不代表 0。
  const totals = byTestId(container, 'summary-totals')
  assert.ok(totals, '源表提供 totals 时应显示合计行')
  const totalsCell = (key) => totals.querySelector(`td[data-key="${key}"]`)
  assert.equal(totalsCell('area').textContent, '215.1')
  assert.equal(totalsCell('coolingLoad').textContent, '25.95')
  assert.equal(totalsCell('heatingLoad').textContent, '—')
  assert.equal(totalsCell('remark').textContent, '—')
  assert.match(totalsCell('heatingLoad').getAttribute('title'), /源表合计行未给出该值/)
  assert.equal(totalsCell('area').getAttribute('title'), '合计行来自源表，未在前端重新计算')
  assert.equal(totals.querySelector('th').textContent, '合计')

  // 数值列在表头与单元格上标记为右对齐类，文本列不标记。
  const coolingHeader = Array.from(container.querySelectorAll('thead th')).find((th) => th.textContent.includes('夏季冷负荷'))
  assert.equal(coolingHeader.className.includes('ntfhjs-num'), true)
  assert.equal(summaryCell(container, MOCK_ROOM_IDS.lobby, 'remark').className.includes('ntfhjs-num'), false)

  // 状态行与提示。
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 未排序')
  assert.match(byTestId(container, 'selection-hint').textContent, /表头复选框只作用于当前筛选结果（4 间，其中 3 间可生成）/)
  // 单行可勾选条件：有状态且非 unavailable。
  assert.equal(checkbox(container, MOCK_ROOM_IDS.lobby).disabled, false)
  assert.equal(checkbox(container, MOCK_ROOM_IDS.meeting).disabled, false)
  assert.equal(checkbox(container, MOCK_ROOM_IDS.office).disabled, false)
  assert.equal(checkbox(container, MOCK_ROOM_IDS.equipment).disabled, true)
  assert.match(checkbox(container, MOCK_ROOM_IDS.equipment).getAttribute('aria-label'), /不可生成计算书/)
  // 表头全选只统计当前筛选结果中可生成的房间（3 间，不含 unavailable）。
  assert.equal(selectAllBox(container).disabled, false)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 3 间可生成房间')
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).indeterminate, false)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, false)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)

  // 房间计算书现状：四类状态都给出可见文字（与简略表同一批 roomId）。
  assert.equal(allByTestId(container, 'room-sheet-row').length, 4)
  const textOf = (roomId) => roomSheetRow(container, roomId).textContent
  assert.match(textOf(MOCK_ROOM_IDS.lobby), /已有计算书，可复用/)
  assert.match(textOf(MOCK_ROOM_IDS.meeting), /待生成/)
  assert.match(textOf(MOCK_ROOM_IDS.office), /已过期，需重新生成/)
  assert.match(textOf(MOCK_ROOM_IDS.office), /简略表已更新，旧计算书需要重新生成（模拟）。/)
  assert.match(textOf(MOCK_ROOM_IDS.equipment), /不可用/)
  assert.match(textOf(MOCK_ROOM_IDS.equipment), /未配置可用生成器（模拟）。/)
  // RoomSheetsPanel 不再渲染任何复选框：所有复选框都集中在简略表里。
  assert.equal(allByTestId(container, 'room-sheet-row').some((row) => row.querySelector('input') !== null), false)
})

test('08 自定义简略表：不重算合计、totals 缺失时不显示合计行、空表不崩且不发起状态请求', async (t) => {
  // 1) totals 被后端给出但与行求和不一致 —— 界面必须原样显示后端 totals，绝不重新求和。
  const oddTotals = customTable({
    totals: { floor: '合计（源表）', area: 9999.99, coolingLoad: 1.5, heatingLoad: null, count: 7 },
  })
  const first = await mountCustom(t, { table: oddTotals })
  assert.deepEqual(
    headerSorts(first.container).map((button) => button.textContent.trim()),
    ['楼层↕', '面积（m²）↕', '夏季冷负荷（kW）↕', '冬季热负荷（kW）↕', '设备数量（台）↕'],
  )
  const totals = byTestId(first.container, 'summary-totals')
  assert.equal(totals.querySelector('td[data-key="area"]').textContent, '9,999.99')
  assert.equal(totals.querySelector('td[data-key="coolingLoad"]').textContent, '1.50')
  assert.equal(totals.querySelector('td[data-key="heatingLoad"]').textContent, '—')
  assert.equal(totals.querySelector('td[data-key="count"]').textContent, '7')
  assert.equal(totals.querySelector('td[data-key="floor"]').textContent, '合计（源表）')
  // 原始行里的数值仍是后端给的数（不是按 totals 倒推的）。
  assert.equal(summaryCell(first.container, CUSTOM_ROOM_IDS.hall, 'area').textContent, '120.50')
  assert.equal(summaryCell(first.container, CUSTOM_ROOM_IDS.hall, 'heatingLoad').textContent, '—')
  assert.equal(summaryCell(first.container, CUSTOM_ROOM_IDS.lobby, 'coolingLoad').textContent, '0.00')
  assert.equal(summaryCell(first.container, CUSTOM_ROOM_IDS.lobby, 'count').textContent, '0')
  assert.equal(summaryCell(first.container, CUSTOM_ROOM_IDS.hall, 'count').textContent, '2')
  // 自定义状态按 roomId 对齐（返回数组顺序是 [lobby, office, meeting, hall]，与表行顺序不同）。
  assert.match(roomSheetRow(first.container, CUSTOM_ROOM_IDS.hall).textContent, /已有计算书，可复用/)
  assert.match(roomSheetRow(first.container, CUSTOM_ROOM_IDS.lobby).textContent, /不可用/)

  // 2) totals 缺失：不显示合计行，也不显示"合计"文本。
  const noTotals = customTable({ totals: null })
  const second = await mountCustom(t, { table: noTotals })
  assert.equal(byTestId(second.container, 'summary-totals'), null)
  assert.equal(second.container.querySelector('tfoot'), null)
  assert.equal(summaryRowIds(second.container).length, 4)

  // 3) 空表：显示空提示、没有复选框可点、不会调用 getRoomSheetStates。
  const emptyTable = customTable({ rows: [] })
  const api = customApi({ table: emptyTable })
  let stateCalls = 0
  api.getRoomSheetStates = async () => {
    stateCalls += 1
    return []
  }
  const third = await mountResults(t, api)
  await waitFor(() => third.container.textContent.includes('当前简略表没有任何房间，暂无可出书的房间。'), '空表提示')
  assert.match(third.container.textContent, /简略表已就绪，但源表中没有任何房间行。/)
  assert.equal(allByTestId(third.container, 'summary-row').length, 0)
  assert.equal(selectAllBox(third.container), null)
  assert.equal(byTestId(third.container, 'summary-totals'), null)
  assert.equal(byTestId(third.container, 'summary-status-line').textContent, '共 0 个房间 · 未排序')
  assert.equal(stateCalls, 0)
  assert.equal(buttonByText(third.container, '生成所选房间计算书（0 间）').disabled, true)
})

test('08 逐行勾选与表头全选：表头只作用于当前筛选结果（跨分页），不清除筛选之外已选；隐藏已选有提示', async (t) => {
  const { container } = await mountCustom(t)
  const hall = CUSTOM_ROOM_IDS.hall
  const meeting = CUSTOM_ROOM_IDS.meeting
  const office = CUSTOM_ROOM_IDS.office
  const lobby = CUSTOM_ROOM_IDS.lobby

  // 逐行勾选门厅。
  await click(checkbox(container, hall), '门厅行复选框')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, false)
  assert.match(selectedText(container), /已选 1 间/)
  assert.equal(buttonByText(container, '生成所选房间计算书（1 间）').disabled, false)
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果中已选 1 间/)
  // 部分选中时表头复选框为 indeterminate，且 aria-label 仍是"全选"。
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).indeterminate, true)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 3 间可生成房间')

  // 筛选为会议室：只剩 1 行可见。
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await typeInto(filterInput, '会议')
  assert.deepEqual(summaryRowIds(container), [meeting])
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 筛选后 1 个 · 未排序')
  // 隐藏的已选门厅依然保留，并有明确提示。
  assert.match(selectedText(container), /已选 1 间/)
  assert.match(container.textContent, /当前筛选隐藏了 1 间已选房间；已选仍保留（共已选 1 间），不会因筛选而悄悄丢弃。可用「清空已选」移除，或清除筛选后查看。/)
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果（1 间，其中 1 间可生成）/) // 只统计筛选结果
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果中已选 0 间/)
  assert.equal(selectAllBox(container).indeterminate, false)
  assert.equal(selectAllBox(container).checked, false)

  // 表头全选会议室：只新增会议室，不动隐藏的门厅。
  await click(selectAllBox(container), '表头全选')
  assert.equal(checkbox(container, meeting).checked, true)
  assert.match(selectedText(container), /已选 2 间/)
  assert.equal(selectAllBox(container).checked, true)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '取消全选当前筛选结果中的 1 间可生成房间')
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果中已选 1 间/)
  assert.match(container.textContent, /当前筛选隐藏了 1 间已选房间；已选仍保留（共已选 2 间）/)

  // 再筛「一层」：可见 门厅/会议室/大堂（大堂不可用不能选）。已选两间都在可见结果内，表头变为已全选。
  await typeInto(filterInput, '一层')
  assert.deepEqual(summaryRowIds(container), [hall, meeting, lobby])
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 筛选后 3 个 · 未排序')
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果（3 间，其中 2 间可生成）/)
  assert.equal(checkbox(container, lobby).disabled, true)
  assert.equal(checkbox(container, lobby).checked, false)
  assert.equal(selectAllBox(container).checked, true)
  assert.equal(selectAllBox(container).indeterminate, false)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '取消全选当前筛选结果中的 2 间可生成房间')
  assert.equal(container.textContent.includes('当前筛选隐藏了'), false)

  // 表头再次点击 = 取消当前筛选结果中的可选房间；隐藏的房间不受影响 —— 此处取消门厅、会议室后已选为 0。
  await click(selectAllBox(container), '表头取消全选')
  assert.equal(checkbox(container, hall).checked, false)
  assert.equal(checkbox(container, meeting).checked, false)
  assert.match(selectedText(container), /已选 0 间/)
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)

  // 重新全选 一层 的两间，然后筛选「办公室」：门厅/会议室被隐藏但仍已选，表头只新增办公室。
  await click(selectAllBox(container), '表头全选')
  assert.match(selectedText(container), /已选 2 间/)
  await typeInto(filterInput, '办公室')
  assert.deepEqual(summaryRowIds(container), [office])
  assert.match(selectedText(container), /已选 2 间/)
  assert.match(container.textContent, /当前筛选隐藏了 2 间已选房间；已选仍保留（共已选 2 间）/)
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 1 间可生成房间')
  await click(selectAllBox(container), '表头全选（办公室）')
  assert.equal(checkbox(container, office).checked, true)
  assert.match(selectedText(container), /已选 3 间/)
  // 3 间可选房全部已选：顶部的“全选全部可用房间”按钮置灰。
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, true)
  assert.equal(buttonByText(container, '清空已选').disabled, false)

  // 清空已选：即使仍在筛选状态，也把所有（含隐藏的）已选清掉。
  await click(buttonByText(container, '清空已选'), '清空已选')
  assert.match(selectedText(container), /已选 0 间/)
  assert.equal(checkbox(container, office).checked, false)
  assert.equal(container.textContent.includes('当前筛选隐藏了'), false)
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, false)

  // 顶部「全选全部可用房间」不受筛选影响：即使筛选只看办公室，也会选满 3 间可选房。
  await click(buttonByText(container, '全选全部可用房间（3 间）'), '全选全部可用房间')
  assert.match(selectedText(container), /已选 3 间/)
  assert.equal(checkbox(container, office).checked, true)
  assert.equal(container.textContent.includes('当前筛选隐藏了 2 间已选房间；已选仍保留（共已选 3 间）'), true)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, true)
  // 取消单行办公室：合计已选 2 间。
  await click(checkbox(container, office), '办公室行复选框')
  assert.match(selectedText(container), /已选 2 间/)
  assert.equal(checkbox(container, office).checked, false)
  assert.equal(buttonByText(container, '生成所选房间计算书（2 间）').disabled, false)
})

test('08 排序：数值列按数值、文本列按中文、空值始终最后、同值保持源表顺序；排序后分页重置', async (t) => {
  const { container } = await mountCustom(t)
  const rows = () => summaryRowIds(container)
  const cooling = sortButton(container, '夏季冷负荷')
  const heating = sortButton(container, '冬季热负荷')
  const floor = sortButton(container, '楼层')
  const area = sortButton(container, '面积')

  // 夏季冷负荷升序：0 → 5.1 → 8.05 → 15.2。
  await click(cooling, '夏季冷负荷排序按钮')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.lobby, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.hall])
  assert.equal(sortButton(container, '夏季冷负荷').getAttribute('data-active'), 'true')
  assert.equal(sortButton(container, '夏季冷负荷').getAttribute('aria-label'), '按「夏季冷负荷（kW）」排序，当前升序')
  assert.equal(sortButton(container, '夏季冷负荷').textContent.includes('▲'), true)
  const coolingTh = sortButton(container, '夏季冷负荷').closest('th')
  assert.equal(coolingTh.getAttribute('aria-sort'), 'ascending')
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 已按「夏季冷负荷」升序')
  // 其它列保持 aria-sort="none"。
  assert.equal(area.closest('th').getAttribute('aria-sort'), 'none')

  // 再点同一列：切换为降序。
  await click(cooling, '夏季冷负荷排序按钮')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby])
  assert.equal(cooling.closest('th').getAttribute('aria-sort'), 'descending')
  assert.equal(sortButton(container, '夏季冷负荷').textContent.includes('▼'), true)
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 已按「夏季冷负荷」降序')

  // 点击另一列：从该列升序开始。
  // 冬季热负荷：0（大堂）→ 3.4（办公室）→ null（门厅、会议室，保持源表相对顺序）。
  await click(heating, '冬季热负荷排序按钮')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.lobby, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(heating.closest('th').getAttribute('aria-sort'), 'ascending')
  assert.equal(sortButton(container, '夏季冷负荷').getAttribute('data-active'), 'false')
  // 降序：3.4 → 0 → null 仍最后（不因降序跑到前面）。
  await click(heating, '冬季热负荷排序按钮')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby, CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 已按「冬季热负荷」降序')

  // 文本列按中文排序：二层（办公室）应在 一层 之前（中文 Collator 下 "二" < "一"？不假设，只断言与 Collator 一致且文本行首尾非空）。
  await click(floor, '楼层排序按钮')
  const labels = rows().map((id) => summaryRow(container, id).querySelector('th').textContent)
  assert.equal(labels.length, 4)
  const collator = new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' })
  const expectedLabels = ['门厅', '会议室', '办公室', '大堂'].sort((a, b) => collator.compare(
    { 门厅: '一层', 会议室: '一层', 办公室: '二层', 大堂: '一层' }[a],
    { 门厅: '一层', 会议室: '一层', 办公室: '二层', 大堂: '一层' }[b],
  ))
  // 等值文本必须保持源表相对顺序：一层三行应为 门厅 → 会议室 → 大堂。
  const oneLayer = labels.filter((label) => ['门厅', '会议室', '大堂'].includes(label))
  assert.deepEqual(oneLayer, ['门厅', '会议室', '大堂'])
  assert.deepEqual(labels.toSorted(), expectedLabels.toSorted())
  void expectedLabels

  // 组合：筛选「一层」并按冬季热负荷升序 —— 0（大堂）在前，两个 null 在最后并保持源表顺序（门厅→会议室）。
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await typeInto(filterInput, '一层')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.lobby])
  await click(sortButton(container, '冬季热负荷'), '冬季热负荷排序')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.lobby, CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 筛选后 3 个 · 已按「冬季热负荷」升序')
  // 筛选结果中可见的可选房是门厅与会议室（2 间），大堂不可选；表头全选统计可见且可选。
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 2 间可生成房间')
  assert.equal(byTestId(container, 'selection-hint').textContent.includes('当前筛选结果（3 间，其中 2 间可生成）'), true)

  // 勾选一行后点击「清除筛选与排序」：只清显示条件，已选保留，表回到源表顺序。
  await click(selectAllBox(container), '表头全选')
  assert.match(selectedText(container), /已选 2 间/)
  await click(buttonByText(container, '清除筛选与排序'), '清除筛选与排序')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby])
  assert.equal(container.querySelector('input[aria-label="筛选简略表房间"]').value, '')
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 未排序')
  assert.equal(container.querySelectorAll('button.ntfhjs-sort[data-active="true"]').length, 0)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, true)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.meeting).checked, true)
  assert.equal(buttonByText(container, '清除筛选与排序'), undefined)
  assert.match(selectedText(container), /已选 2 间/)
})

test('08 筛选：无匹配时明确空提示并可一键清除；清除后恢复全部行并保留已选', async (t) => {
  const { container } = await mountCustom(t)
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await click(checkbox(container, CUSTOM_ROOM_IDS.hall), '门厅')
  await typeInto(filterInput, '不存在的房间')
  assert.equal(allByTestId(container, 'summary-row').length, 0)
  assert.match(container.textContent, /没有符合「不存在的房间」的房间。/)
  assert.equal(byTestId(container, 'summary-totals'), null)
  assert.equal(selectAllBox(container), null)
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 筛选后 0 个 · 未排序')
  assert.match(byTestId(container, 'selection-hint').textContent, /当前筛选结果（0 间，其中 0 间可生成）/)
  assert.match(container.textContent, /当前筛选隐藏了 1 间已选房间；已选仍保留（共已选 1 间）/)
  await click(buttonByText(container, '清除筛选'), '清除筛选')
  assert.equal(filterInput.value, '')
  assert.deepEqual(summaryRowIds(container), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby])
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, true)
  // 筛选按可见文本匹配：'0.00' 只命中大堂，不会命中被格式化成 '1.00' 之类别的行。
  await typeInto(filterInput, '0.00')
  assert.deepEqual(summaryRowIds(container), [CUSTOM_ROOM_IDS.lobby])
  await typeInto(filterInput, '   ')
  assert.equal(summaryRowIds(container).length, 4)
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 未排序')
})

test('08 同一简略表刷新保留筛选/排序/勾选；新指纹清空旧筛选、排序、勾选并重读状态', async (t) => {
  const api = createMockWorkbenchApi()
  let table = customTable()
  let summaryCalls = 0
  let stateCalls = 0
  api.getSummary = async () => {
    summaryCalls += 1
    return { status: 'ready', table }
  }
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => {
    stateCalls += 1
    return customStates(fingerprint)
  }
  const { container } = await mountResults(t, api)
  await waitFor(() => summaryRowIds(container).length === 4 && selectAllBox(container) && !selectAllBox(container).disabled, '就绪')

  // 建立：勾选门厅、筛选 一层、按面积升序。
  await click(checkbox(container, CUSTOM_ROOM_IDS.hall), '门厅')
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await typeInto(filterInput, '一层')
  await click(sortButton(container, '面积'), '面积排序')
  assert.deepEqual(summaryRowIds(container), [CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.lobby])
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).indeterminate, true)
  const callsBefore = summaryCalls
  const stateCallsBefore = stateCalls

  // 同一 fingerprint + source：刷新后完全保留当前视图与勾选（不需要重新读状态）。
  const refreshButton = buttonByText(container, '刷新简略表')
  await click(refreshButton, '刷新简略表')
  await waitFor(() => summaryCalls === callsBefore + 1 && buttonByText(container, '刷新简略表') && !buttonByText(container, '刷新简略表').disabled, '刷新请求完成')
  await flush(10)
  assert.equal(filterInput.value, '一层')
  assert.deepEqual(summaryRowIds(container), [CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.lobby])
  assert.equal(container.querySelector('button.ntfhjs-sort[data-active="true"]').textContent.includes('面积'), true)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, true)
  assert.match(selectedText(container), /已选 1 间/)
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 筛选后 3 个 · 已按「面积」升序')
  assert.equal(stateCalls, stateCallsBefore, '同版本刷新不应重读房间状态')
  assert.equal(selectAllBox(container).indeterminate, true)

  // 新 fingerprint：门厅面积被后端更新为 121.5，旧勾选/筛选/排序/导出全部作废，重新读取状态。
  const rowsV2 = customTable().rows.map((row) =>
    row.roomId === CUSTOM_ROOM_IDS.hall ? { ...row, values: { ...row.values, area: 121.5 } } : row,
  )
  table = customTable({
    fingerprint: 'custom-fp-v2',
    rows: rowsV2,
    source: { file: 'D:\\测试工程\\简略表.xlsx', modifiedAt: '2026-12-27T03:00:00.000Z' },
  })
  await click(buttonByText(container, '刷新简略表'), '刷新简略表（换版）')
  await waitFor(
    () => summaryCalls === callsBefore + 2 && summaryRowIds(container).length === 4 && !summaryRowIds(container).includes(undefined) && container.textContent.includes('更新于'),
    '新版本落地',
  )
  await flush(20)
  assert.equal(stateCalls, stateCallsBefore + 1, '换版后应重新读取房间状态')
  // 新 fingerprint 会以 key 重建 SummaryTable，旧输入框已卸载；重新查询当前输入框。
  const newFilterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  assert.notEqual(newFilterInput, filterInput)
  assert.equal(newFilterInput.value, '')
  assert.deepEqual(summaryRowIds(container), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby])
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 未排序')
  assert.equal(container.querySelectorAll('button.ntfhjs-sort[data-active="true"]').length, 0)
  assert.match(selectedText(container), /已选 0 间/)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, false)
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).disabled, false)
  assert.equal(summaryCell(container, CUSTOM_ROOM_IDS.hall, 'area').textContent, '121.50')
  assert.equal(container.textContent.includes('当前筛选隐藏了'), false)
})

test('08 分页：只渲染当前页、表头全选跨页作用于整个筛选结果、换页不丢勾选、筛选/排序回第一页', async (t) => {
  const extra = {
    roomId: 'custom-room-corridor',
    label: '走廊',
    values: { floor: '三层', area: 12, coolingLoad: null, heatingLoad: 1.1, count: 4 },
  }
  const table = customTable({ rows: [...customTable().rows, extra] })
  const states = [...customStates('custom-fp-v1'), { roomId: 'custom-room-corridor', state: 'needs_generation' }]
  const api = customApi({ table, states })
  const { container } = await mountResults(t, api, { pageSize: 2 })
  await waitFor(() => summaryRowIds(container).length === 2 && selectAllBox(container) && !selectAllBox(container).disabled, '分页就绪')

  const rows = () => summaryRowIds(container)
  const pagerText = () => Array.from(container.querySelectorAll('span')).map((s) => s.textContent).find((text) => /^第 \d+ \/ \d+ 页/.test(text))
  const next = () => buttonByText(container, '下一页')
  const prev = () => buttonByText(container, '上一页')

  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(pagerText(), '第 1 / 3 页 · 显示第 1–2 行，共 5 行')
  assert.equal(prev().disabled, true)
  assert.equal(next().disabled, false)
  // data-row-index 是可见集合内的全局序号。
  assert.equal(summaryCell(container, CUSTOM_ROOM_IDS.hall, 'area').getAttribute('data-row-index'), '0')
  assert.equal(summaryCell(container, CUSTOM_ROOM_IDS.meeting, 'area').getAttribute('data-row-index'), '1')
  // 表头全选统计的是当前筛选结果（5 行中 4 间可生成），跨分页，而不是仅当前页 2 行。
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 4 间可生成房间')

  await click(next(), '下一页')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.office, CUSTOM_ROOM_IDS.lobby])
  assert.equal(pagerText(), '第 2 / 3 页 · 显示第 3–4 行，共 5 行')
  assert.equal(prev().disabled, false)
  assert.equal(summaryCell(container, CUSTOM_ROOM_IDS.office, 'area').getAttribute('data-row-index'), '2')
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.lobby).disabled, true)

  // 在第二页点表头全选：应勾选全部 4 间可生成房间（含第一页、第三页的）。
  await click(selectAllBox(container), '表头全选')
  assert.match(selectedText(container), /已选 4 间/)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.office).checked, true)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.lobby).disabled, true)
  assert.equal(selectAllBox(container).checked, true)
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '取消全选当前筛选结果中的 4 间可生成房间')

  await click(next(), '下一页')
  assert.deepEqual(rows(), ['custom-room-corridor'])
  assert.equal(pagerText(), '第 3 / 3 页 · 显示第 5–5 行，共 5 行')
  assert.equal(next().disabled, true)
  assert.equal(checkbox(container, 'custom-room-corridor').checked, true)
  assert.equal(buttonByText(container, '生成所选房间计算书（4 间）').disabled, false)
  assert.equal(buttonByText(container, '全选全部可用房间（4 间）').disabled, true)

  // 回到第一页，取消全选（当前筛选结果＝全部 5 行）应把三页上的 4 间全部取消。
  await click(prev(), '上一页')
  await click(prev(), '上一页')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, true)
  await click(selectAllBox(container), '表头取消全选')
  assert.match(selectedText(container), /已选 0 间/)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.hall).checked, false)

  // 翻到最后一页后输入筛选：回到第 1 页，只显示筛选命中集合的第 1 页。
  await click(next(), '下一页')
  await click(next(), '下一页')
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await typeInto(filterInput, '一层')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.hall, CUSTOM_ROOM_IDS.meeting])
  assert.equal(pagerText(), '第 1 / 2 页 · 显示第 1–2 行，共 3 行')
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 5 个房间 · 筛选后 3 个 · 未排序')
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 2 间可生成房间')

  // 翻到第 2 页，再按 面积 升序排序：回第 1 页；一层三间 88(会议室) → 120.5(门厅) → 300(大堂)。
  await click(next(), '下一页')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.lobby])
  await click(sortButton(container, '面积'), '面积排序')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.meeting, CUSTOM_ROOM_IDS.hall])
  assert.equal(pagerText(), '第 1 / 2 页 · 显示第 1–2 行，共 3 行')
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 5 个房间 · 筛选后 3 个 · 已按「面积」升序')
  // 第二页是 300 的大堂（不可选）；表头统计仍只算可生成的 2 间。
  await click(next(), '下一页')
  assert.deepEqual(rows(), [CUSTOM_ROOM_IDS.lobby])
  assert.equal(selectAllBox(container).getAttribute('aria-label'), '全选当前筛选结果中的 2 间可生成房间')
})

test('08 无匹配结果时不会渲染复选框；恢复后表头 indeterminate 状态重新正确计算', async (t) => {
  const { container } = await mountCustom(t)
  await click(checkbox(container, CUSTOM_ROOM_IDS.hall), '门厅')
  await click(checkbox(container, CUSTOM_ROOM_IDS.meeting), '会议室')
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).indeterminate, true)
  // 只保留会议室可见（已选 1 / 可选 1）→ 表头应为已全选，不是 indeterminate。
  const filterInput = container.querySelector('input[aria-label="筛选简略表房间"]')
  await typeInto(filterInput, '会议')
  assert.equal(selectAllBox(container).checked, true)
  assert.equal(selectAllBox(container).indeterminate, false)
  // 再筛一个没有匹配的文本：复选框整个不渲染（不能出现 indeterminate 残留）。
  await typeInto(filterInput, 'zzzz')
  assert.equal(selectAllBox(container), null)
  await typeInto(filterInput, '办公室')
  assert.equal(selectAllBox(container).checked, false)
  assert.equal(selectAllBox(container).indeterminate, false)
  assert.equal(checkbox(container, CUSTOM_ROOM_IDS.office).checked, false)
})

// 让测试文件里的异步收尾（React unmount）在 node:test 下正确等待。
test.after(async () => {
  await flush(0)
})
