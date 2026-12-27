import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_ROOM_IDS,
  byTestId,
  buttonByText,
  click,
  createMockWorkbenchApi,
  customStates,
  customTable,
  deferred,
  flush,
  mountResults,
  roomSheetRow,
  summaryRow,
  summaryRowIds,
  typeInto,
  waitFor,
} from './08-dom-env.mjs'

const { hall, meeting, office, lobby } = CUSTOM_ROOM_IDS
const HALL_SHEET = 'D:\\测试工程\\交回\\门厅-计算书.xlsx'
const OFFICE_STALE_SHEET = 'D:\\测试工程\\交回\\办公室-旧版计算书.xlsx'

const checkbox = (container, roomId) => summaryRow(container, roomId).querySelector('[data-testid="summary-row-checkbox"]')
const selectAllBox = (container) => byTestId(container, 'summary-select-all')
const filterInput = (container) => container.querySelector('input[type="search"]')
const openButton = (container, roomId) => roomSheetRow(container, roomId).querySelector('button')

/** 可控的简略表/状态接口：getSummary 每次调用都返回一个等待手动 resolve 的 Promise。 */
function makeScriptedSummaryApi() {
  const api = createMockWorkbenchApi()
  const summaryCalls = []
  const pending = []
  api.getSummary = (projectId) => {
    summaryCalls.push(projectId)
    const gate = deferred()
    pending.push(gate)
    return gate.promise
  }
  const answer = async (value) => {
    const gate = pending.shift()
    assert.ok(gate, '没有等待中的 getSummary 调用')
    if (value instanceof Error) gate.reject(value)
    else gate.resolve(value)
    await flush()
  }
  return { api, summaryCalls, pending, answer }
}

test('08 简略表读取：loading→missing→ready→invalid→失败/畸形响应逐态可读、可重试，不把坏数据当表格', async (t) => {
  const { api, summaryCalls, pending, answer } = makeScriptedSummaryApi()
  const { container } = await mountResults(t, api)

  // 初次读取：加载中有提示，刷新按钮禁用，不提前渲染表格。
  assert.match(container.textContent, /正在读取简略表…/)
  assert.equal(buttonByText(container, '刷新简略表').disabled, true)
  assert.equal(container.querySelectorAll('[data-testid="summary-row"]').length, 0)
  assert.equal(pending.length, 1)

  // missing（无后端说明）：显示空态说明，不显示“后端说明：”。
  await answer({ status: 'missing' })
  await waitFor(() => container.textContent.includes('尚未找到该工程的简略表'), '显示简略表缺失空态')
  assert.equal(container.textContent.includes('后端说明：'), false)
  assert.match(container.textContent, /请先在「简略表」步骤完成并保存简略表，然后点击下方按钮重新检查。/)
  assert.ok(buttonByText(container, '重新检查简略表'))
  assert.equal(container.querySelectorAll('[data-testid="summary-row"]').length, 0)

  // 点击重新检查 → 再次加载 → missing（带原因）。
  await click(buttonByText(container, '重新检查简略表'), '重新检查简略表')
  assert.equal(pending.length, 1)
  assert.match(container.textContent, /正在读取简略表…/)
  await answer({ status: 'missing', reason: '尚未保存简略表（测试）。' })
  await waitFor(() => container.textContent.includes('后端说明：尚未保存简略表（测试）。'), '显示后端缺失原因')

  // 再检查一次 → ready：表格与汇总出现，接口只收到当前工程 ID；刷新按钮恢复可用。
  await click(buttonByText(container, '重新检查简略表'), '再次检查简略表')
  await answer({ status: 'ready', table: customTable() })
  await waitFor(() => summaryRowIds(container).length === 4, '简略表就绪')
  assert.match(container.textContent, /共 4 个房间 · 5 列 · 源表更新于 /)
  assert.equal(buttonByText(container, '刷新简略表').disabled, false)
  assert.equal(summaryCalls.length, 3)
  assert.deepEqual(summaryCalls, ['mock-project-ready', 'mock-project-ready', 'mock-project-ready'])

  // 手动刷新 → 进行中保留旧表（不清空、不展示 loading 卡），按钮变“正在刷新简略表…”并禁用。
  await click(buttonByText(container, '刷新简略表'), '刷新简略表')
  await waitFor(() => container.textContent.includes('正在刷新简略表…'), '刷新中提示')
  assert.equal(buttonByText(container, '正在刷新简略表…').disabled, true)
  assert.equal(summaryRowIds(container).length, 4)

  // 刷新返回 invalid（带源表信息）：不再显示旧表格，原因、源表、修正指引与重新检查入口都可见。
  await answer({
    status: 'invalid',
    reason: '表头缺失（测试）',
    source: { file: 'D:\\测试工程\\简略表.xlsx', modifiedAt: '2026-12-27T02:00:00.000Z' },
  })
  await waitFor(() => container.textContent.includes('简略表内容无法使用'), '显示 invalid 状态')
  assert.match(container.textContent, /简略表内容无法使用：表头缺失（测试）/)
  assert.match(container.textContent, /源表：D:\\测试工程\\简略表\.xlsx · 最后修改 /)
  assert.match(
    container.textContent,
    /请修正或重新生成简略表后再刷新；在此之前不会把无法识别的内容显示成表格，也不能据此出书。/,
  )
  assert.equal(summaryRowIds(container).length, 0)
  assert.equal(container.querySelectorAll('[data-testid="room-sheet-row"]').length, 0)
  assert.equal(byTestId(container, 'summary-select-all'), null)
  await waitFor(() => !buttonByText(container, '刷新简略表').disabled, '失败后刷新按钮恢复可用')

  // invalid 原因为空白 → 用兜底文案，且没有源表信息时不显示“源表：”行。
  await click(buttonByText(container, '重新检查简略表'), '重新检查（invalid 兜底）')
  await answer({ status: 'invalid', reason: '   ' })
  await waitFor(() => container.textContent.includes('简略表内容无法使用：源表内容无法识别。'), 'invalid 空白原因兜底')
  assert.equal(container.textContent.includes('源表：'), false)

  // ready 但表格结构畸形：转为失败态，不把畸形数据当表格。
  await click(buttonByText(container, '重新检查简略表'), '重新检查（畸形 ready）')
  await answer({ status: 'ready', table: { fingerprint: 'bad', columns: [], rows: null } })
  await waitFor(
    () => container.textContent.includes('读取简略表失败（UNEXPECTED_RESPONSE）：工作台返回的简略表数据格式不正确。'),
    '畸形 ready 被拒',
  )
  assert.equal(summaryRowIds(container).length, 0)
  assert.ok(buttonByText(container, '重试读取简略表'))

  // 接口失败：保留真实错误消息与错误码。
  await click(buttonByText(container, '重试读取简略表'), '重试（接口失败）')
  await answer(Object.assign(new Error('读取超时（测试）。'), { code: 'SUMMARY_TIMEOUT' }))
  await waitFor(
    () => container.textContent.includes('读取简略表失败（SUMMARY_TIMEOUT）：读取超时（测试）。'),
    '显示接口失败原因',
  )
  assert.equal(summaryRowIds(container).length, 0)

  // 无法识别的状态值：不当成 ready/missing，明确报“无法识别”。
  await click(buttonByText(container, '重试读取简略表'), '重试（未知状态）')
  await answer({ status: 'weird' })
  await waitFor(
    () => container.textContent.includes('读取简略表失败（UNEXPECTED_RESPONSE）：工作台返回了无法识别的简略表状态。'),
    '未知状态被拒',
  )
  assert.equal(summaryRowIds(container).length, 0)

  // 空响应 null 同样进入失败态。
  await click(buttonByText(container, '重试读取简略表'), '重试（空响应）')
  await answer(null)
  await waitFor(
    () => container.textContent.includes('读取简略表失败（UNEXPECTED_RESPONSE）：工作台返回了无法识别的简略表状态。'),
    '空响应被拒',
  )

  // 重试成功 → 表格恢复可用，按钮恢复可用。
  await click(buttonByText(container, '重试读取简略表'), '重试（成功）')
  await answer({ status: 'ready', table: customTable() })
  await waitFor(() => summaryRowIds(container).length === 4, '重试成功后恢复表格')
  assert.equal(container.textContent.includes('读取简略表失败'), false)
  assert.equal(buttonByText(container, '刷新简略表').disabled, false)
  assert.equal(pending.length, 0)
})

test('08 房间状态：加载→四类状态与原因→打开（成功/失败码）→刷新后不可用房间被移出已选→失败/畸形可重试→缺项显示状态未返回', async (t) => {
  const api = createMockWorkbenchApi()
  api.getSummary = async () => ({ status: 'ready', table: customTable() })
  const stateCalls = []
  const stateQueue = []
  api.getRoomSheetStates = (projectId, roomIds, fingerprint) => {
    stateCalls.push({ projectId, roomIds: [...roomIds], fingerprint })
    const next = stateQueue.shift()
    if (next instanceof Error) return Promise.reject(next)
    if (next && typeof next.promise === 'object') return next.promise
    if (next !== undefined) return Promise.resolve(next)
    return Promise.resolve(customStates(fingerprint))
  }

  const gate1 = deferred()
  stateQueue.push(gate1)
  const { container } = await mountResults(t, api)

  // 简略表先就绪，状态还在读取：表格可见但所有勾选禁用，不渲染可生成按钮。
  await waitFor(() => summaryRowIds(container).length === 4, '简略表先就绪')
  assert.match(container.textContent, /正在读取各房间的计算书现状…/)
  assert.equal(stateCalls.length, 1)
  assert.equal(stateCalls[0].projectId, 'mock-project-ready')
  assert.equal(stateCalls[0].fingerprint, 'custom-fp-v1')
  assert.deepEqual(stateCalls[0].roomIds, [hall, meeting, office, lobby])
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(selectAllBox(container).disabled, true)
  assert.equal(buttonByText(container, '生成所选房间计算书'), undefined, '状态未就绪时不渲染生成按钮')
  assert.equal(buttonByText(container, '全选全部可用房间（0 间）').disabled, true)
  assert.equal(buttonByText(container, '读取中…').disabled, true, '状态读取中刷新按钮显示“读取中…”并禁用')

  // 状态就绪：四类标签、原因、存储路径与打开入口按 roomId 对齐（响应数组顺序与表行不同）。
  gate1.resolve(customStates('custom-fp-v1'))
  await flush()
  await waitFor(() => roomSheetRow(container, hall) && roomSheetRow(container, lobby), '房间状态就绪')
  assert.match(roomSheetRow(container, hall).textContent, /已有计算书，可复用/)
  assert.match(roomSheetRow(container, hall).textContent, new RegExp(HALL_SHEET.replace(/\\/g, '\\\\')))
  assert.match(roomSheetRow(container, meeting).textContent, /待生成/)
  assert.match(roomSheetRow(container, office).textContent, /已过期，需重新生成/)
  assert.match(roomSheetRow(container, office).textContent, /简略表已更新，需要重新生成（测试）/)
  assert.match(roomSheetRow(container, lobby).textContent, /不可用/)
  assert.match(roomSheetRow(container, lobby).textContent, /数据缺失，无法出书（测试）/)

  // 打开入口：只有带 filePath 的 current / stale 才有按钮；文案区分当前与已过期。
  assert.equal(openButton(container, hall).textContent, '打开当前计算书')
  assert.equal(openButton(container, hall).getAttribute('aria-label'), '打开「门厅」的当前计算书')
  assert.equal(openButton(container, office).textContent, '打开现有计算书（已过期）')
  assert.equal(openButton(container, office).getAttribute('aria-label'), '打开「办公室」的现有（已过期）计算书')
  assert.equal(openButton(container, meeting), null, '待生成房间没有打开按钮')
  assert.equal(openButton(container, lobby), null, '不可用房间没有打开按钮')

  // 可选性：unavailable 不能勾选；其余三项可勾选；表头按“当前筛选结果中可生成”的数量计算。
  assert.equal(checkbox(container, hall).disabled, false)
  assert.equal(checkbox(container, meeting).disabled, false)
  assert.equal(checkbox(container, office).disabled, false)
  assert.equal(checkbox(container, lobby).disabled, true)
  assert.match(checkbox(container, lobby).getAttribute('aria-label'), /（该房间当前不可生成计算书）$/)
  assert.equal(selectAllBox(container).ariaLabel, '全选当前筛选结果中的 3 间可生成房间')
  assert.equal(selectAllBox(container).disabled, false)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, false)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)
  assert.equal(buttonByText(container, '刷新状态').disabled, false)

  // 打开“当前计算书”：忙碌时所有打开按钮禁用并显示“打开中…”，成功后给出回执。
  const openCalls = []
  const openGate = deferred()
  api.openFile = (input) => {
    openCalls.push(input)
    return openGate.promise
  }
  await click(openButton(container, hall), '打开当前计算书')
  assert.deepEqual(openCalls[0], { projectId: 'mock-project-ready', path: HALL_SHEET })
  assert.equal(openButton(container, hall).textContent, '打开中…')
  assert.equal(openButton(container, hall).disabled, true)
  assert.equal(openButton(container, office).disabled, true)
  openGate.resolve(undefined)
  await flush()
  await waitFor(() => container.textContent.includes(`已打开「门厅」的计算书：${HALL_SHEET}`), '打开当前计算书回执')
  assert.equal(openButton(container, hall).textContent, '打开当前计算书')
  assert.equal(openButton(container, hall).disabled, false)
  assert.equal(openButton(container, office).disabled, false)

  // 打开“已过期计算书”失败：保留错误码与真实消息，按钮恢复可重试。
  api.openFile = async (input) => {
    openCalls.push(input)
    throw Object.assign(new Error('文件未登记（测试）。'), { code: 'FILE_NOT_REGISTERED' })
  }
  await click(openButton(container, office), '打开已过期计算书')
  await waitFor(
    () => container.textContent.includes('无法打开「办公室」的计算书：文件未登记（测试）。（FILE_NOT_REGISTERED）'),
    '打开失败提示',
  )
  assert.deepEqual(openCalls[1], { projectId: 'mock-project-ready', path: OFFICE_STALE_SHEET })
  assert.equal(openButton(container, office).disabled, false)
  assert.equal(container.textContent.includes('已打开「门厅」的计算书'), false, '新的打开操作清掉旧回执')

  // 勾选门厅后手动刷新状态：读取中显示忙碌、旧列表暂时收起。
  await click(checkbox(container, hall))
  assert.equal(checkbox(container, hall).checked, true)
  assert.match(container.textContent, /已选 1 间/)
  assert.equal(buttonByText(container, '生成所选房间计算书（1 间）').disabled, false)

  const gate2 = deferred()
  stateQueue.push(gate2)
  await click(buttonByText(container, '刷新状态'), '刷新状态')
  assert.equal(stateCalls.length, 2)
  assert.equal(stateCalls[1].fingerprint, 'custom-fp-v1')
  assert.equal(buttonByText(container, '读取中…').disabled, true)
  assert.match(container.textContent, /正在读取各房间的计算书现状…/)
  assert.equal(roomSheetRow(container, hall), null, '状态读取中不保留旧状态行')

  // 刷新后门厅变为 unavailable：已选集合被收窄（0 间），门厅不可再勾选。
  gate2.resolve(
    customStates('custom-fp-v1').map((state) =>
      state.roomId === hall ? { roomId: hall, state: 'unavailable', reason: '改为不可用（测试）' } : state,
    ),
  )
  await flush()
  await waitFor(() => roomSheetRow(container, hall), '刷新后的状态行')
  assert.match(roomSheetRow(container, hall).textContent, /改为不可用（测试）/)
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(checkbox(container, hall).checked, false)
  assert.match(container.textContent, /已选 0 间/)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)
  assert.equal(buttonByText(container, '全选全部可用房间（2 间）').disabled, false)

  // 状态读取失败（含错误码）：显示原因与重试入口，旧状态行与生成按钮收起；表格仍只读可见。
  api.getRoomSheetStates = async () => {
    throw Object.assign(new Error('状态读取超时（测试）。'), { code: 'STATE_TIMEOUT' })
  }
  await click(buttonByText(container, '刷新状态'), '刷新状态（失败）')
  await waitFor(
    () => container.textContent.includes('读取房间计算书状态失败（STATE_TIMEOUT）：状态读取超时（测试）。'),
    '状态读取失败提示',
  )
  assert.equal(roomSheetRow(container, hall), null)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）'), undefined)
  assert.equal(summaryRowIds(container).length, 4, '状态失败不影响只读简略表')
  assert.ok(buttonByText(container, '重试读取状态'))

  // 重试收到非数组：按畸形响应处理（UNEXPECTED_RESPONSE），不崩溃也不显示旧状态。
  api.getRoomSheetStates = async () => ({ not: 'an array' })
  await click(buttonByText(container, '重试读取状态'), '重试读取状态（畸形）')
  await waitFor(
    () => container.textContent.includes('读取房间计算书状态失败（UNEXPECTED_RESPONSE）：工作台返回的房间计算书状态格式不正确。'),
    '状态畸形响应提示',
  )
  assert.equal(roomSheetRow(container, hall), null)

  // 重试得到缺少会议室条目的正常数组：其余房间可用，会议室显示“状态未返回”且不可勾选。
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) =>
    customStates(fingerprint).filter((state) => state.roomId !== meeting)
  await click(buttonByText(container, '重试读取状态'), '重试读取状态（缺项）')
  await waitFor(() => roomSheetRow(container, hall) && roomSheetRow(container, meeting), '缺项状态恢复列表')
  assert.match(roomSheetRow(container, meeting).textContent, /状态未返回/)
  assert.equal(checkbox(container, meeting).disabled, true)
  assert.equal(checkbox(container, hall).disabled, false, '门厅恢复为可用的 current')
  assert.equal(container.textContent.includes('读取房间计算书状态失败'), false)

  // 再刷新一次得到完整状态：会议室恢复可勾选。
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => customStates(fingerprint)
  await click(buttonByText(container, '刷新状态'), '刷新状态（恢复完整）')
  await waitFor(() => !checkbox(container, meeting).disabled, '会议室恢复可勾选')
  assert.equal(roomSheetRow(container, meeting).textContent.includes('状态未返回'), false)
})

test('08 空简略表：不请求房间状态、不渲染勾选行，两处空态说明与禁用的生成按钮可见', async (t) => {
  const api = createMockWorkbenchApi()
  let stateCalls = 0
  api.getSummary = async () => ({ status: 'ready', table: customTable({ rows: [], totals: undefined }) })
  api.getRoomSheetStates = async () => {
    stateCalls += 1
    return []
  }
  const { container } = await mountResults(t, api)
  await waitFor(() => container.textContent.includes('简略表已就绪，但源表中没有任何房间行。'), '简略表空态')
  assert.match(container.textContent, /当前简略表没有任何房间，暂无可出书的房间。/)
  assert.equal(stateCalls, 0, '空表没有 roomId，不应调用状态接口')
  assert.equal(container.querySelectorAll('[data-testid="summary-row"]').length, 0)
  assert.equal(container.querySelectorAll('[data-testid="room-sheet-row"]').length, 0)
  assert.match(container.textContent, /共 0 个房间 · 5 列 · 源表更新于 /)
  assert.equal(buttonByText(container, '全选全部可用房间（0 间）').disabled, true)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)
  assert.equal(buttonByText(container, '清空已选').disabled, true)
  assert.equal(buttonByText(container, '刷新状态').disabled, false)
  assert.equal(container.querySelectorAll('form').length, 0)
})
