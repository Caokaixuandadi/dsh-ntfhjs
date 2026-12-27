import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_ROOM_IDS,
  act,
  allByTestId,
  byTestId,
  buttonByText,
  click,
  createMockWorkbenchApi,
  customStates,
  customTable,
  deferred,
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

const { hall, meeting, office, lobby } = CUSTOM_ROOM_IDS

const checkbox = (container, roomId) => summaryRow(container, roomId).querySelector('[data-testid="summary-row-checkbox"]')
const selectAllBox = (container) => byTestId(container, 'summary-select-all')
const jobRegion = (container) => container.querySelector('[role="region"][aria-label="房间计算书生成任务"]')
const checkedCount = (container) =>
  container.querySelectorAll('[data-testid="summary-row-checkbox"]:checked').length
// 简略表筛选框也用 ntfhjs-input，必须限定在导出表单内，否则会误把筛选框当目录框。
const destInput = (container) => container.querySelector('form input.ntfhjs-input')

/** 用自定义简略表与四类房间状态驱动真实的 UI 产物；其余接口按用例逐个替换。 */
function makeApi({ table = customTable(), states = null } = {}) {
  const api = createMockWorkbenchApi()
  api.getSummary = async () => ({ status: 'ready', table })
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => (states ?? customStates(fingerprint)).map((state) => ({ ...state }))
  return api
}

async function mountReady(t, api, props = {}) {
  const mounted = await mountResults(t, api, props)
  const { container } = mounted
  await waitFor(
    () => summaryRowIds(container).length > 0 && selectAllBox(container) && !selectAllBox(container).disabled,
    '简略表与房间状态就绪',
  )
  return mounted
}

/** 构造一个合法的 SheetJob 响应（测试脚本用）。 */
function job(overrides = {}) {
  return {
    jobId: 'job-test-1',
    projectId: 'mock-project-ready',
    summaryFingerprint: 'custom-fp-v1',
    status: 'running',
    startedAt: '2026-12-27T02:00:00.000Z',
    items: [],
    ...overrides,
  }
}

const HALL_SHEET = 'D:\\测试工程\\交回\\门厅-计算书.xlsx'
const OFFICE_SHEET = 'D:\\测试工程\\交回\\办公室-计算书.xlsx'
const MEETING_SHEET = 'D:\\测试工程\\交回\\会议室-计算书.xlsx'

/** UI 测试用的 8 条口径警告：输入口径、生成器、旧记录未评估三种来源都有。 */
const UI_WARNINGS = [
  {
    code: 'input.use_hours.missing',
    source: 'input',
    message: '门厅未提供全年使用时段，按默认工作时段 8:00–18:00 估算；请确认实际使用时间。',
    evidence: 'rooms[0].useHours 缺省',
  },
  {
    code: 'input.cooling_setpoint.assumed',
    source: 'input',
    message: '夏季室内设计温度未单独给出，按 26 ℃ 取值；请确认是否与设计说明一致。',
  },
  {
    code: 'generator.fresh_enthalpy.recomputed',
    source: 'generator',
    message: '新风焓值由生成器按逐时参数重算，未采用简略表中的旧焓值。',
    evidence: 'fill: h_w 用 JSON 给的 89 重算为 90',
  },
  {
    code: 'input.light_power.assumed',
    source: 'input',
    message: '照明功率密度按 9 W/m² 估算，未读取照明平面图核对。',
  },
  {
    code: 'input.equipment_power.assumed',
    source: 'input',
    message: '设备散热量缺少清单，按 15 W/m² 估算；请确认设备实际功率。',
  },
  {
    code: 'generator.infiltration.assumed',
    source: 'generator',
    message: '外窗渗风按 0.5 次/h 估算，需结合气密性等级确认。',
  },
  {
    code: 'input.total_people.assumed',
    source: 'input',
    message: '大厅总人数按面积指标估算，请确认实际使用人数。',
  },
  {
    code: 'record.legacy_unassessed',
    source: 'record',
    message: '旧记录缺少完整的历史口径评估，已保留“未评估”提示；请重新生成并复核。',
    evidence: '旧记录没有 warnings 历史评估字段',
  },
]

/** 门厅=current+8 条警告，办公室=current 且明确无警告；其余两间保持原夹具。 */
function warnedStates() {
  return customStates().map((state) => {
    if (state.roomId === hall) return { ...state, state: 'current', filePath: HALL_SHEET, warnings: UI_WARNINGS, needsReview: true }
    if (state.roomId === office) {
      return {
        roomId: office,
        state: 'current',
        filePath: OFFICE_SHEET,
        warnings: [],
        needsReview: false,
        fingerprint: state.fingerprint,
      }
    }
    return state
  })
}

const toneBadge = (scope, tone) => scope.querySelector(`[data-tone="${tone}"]`)

test('08 出书全流程：勾选→提交（启动中锁定）→轮询运行中→完成→静默刷新状态→导出→打开导出文件', async (t) => {
  const api = makeApi()
  const calls = { start: [], states: [], job: [], export: [], open: [] }

  const baseGetStates = api.getRoomSheetStates
  api.getRoomSheetStates = async (projectId, roomIds, fingerprint) => {
    calls.states.push({ projectId, roomIds: [...roomIds], fingerprint })
    return baseGetStates(projectId, roomIds, fingerprint)
  }

  const startGate = deferred()
  api.startRoomSheets = async (input) => {
    calls.start.push(input)
    return startGate.promise
  }

  const secondPollGate = deferred()
  const runningJob = job({
    items: [
      { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
      { roomId: office, roomLabel: '办公室', status: 'running' },
    ],
  })
  const completedJob = job({
    status: 'completed',
    finishedAt: '2026-12-27T02:00:06.000Z',
    items: [
      { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
      { roomId: office, roomLabel: '办公室', status: 'succeeded', filePath: OFFICE_SHEET },
    ],
  })
  api.getRoomSheetJob = async (jobId) => {
    calls.job.push(jobId)
    if (calls.job.length === 1) return runningJob
    if (calls.job.length === 2) return secondPollGate.promise
    throw new Error('任务结束后不应继续轮询')
  }

  const exportGate = deferred()
  api.exportRoomSheets = async (input) => {
    calls.export.push(input)
    return exportGate.promise
  }
  let openGate = deferred()
  api.openFile = async (input) => {
    calls.open.push(input)
    return openGate.promise
  }

  const { container } = await mountReady(t, api)

  // 初始：状态按源表行序去重后一次性读取；四类房间的标记与可打开入口正确。
  assert.equal(calls.states.length, 1)
  assert.deepEqual(calls.states[0].roomIds, [hall, meeting, office, lobby])
  assert.equal(calls.states[0].fingerprint, 'custom-fp-v1')
  assert.match(container.textContent, /已选 0 间/)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, false)

  const lobbyRow = container.querySelector(`[data-testid="room-sheet-row"][data-room-id="${lobby}"]`)
  assert.match(lobbyRow.textContent, /不可用/)
  assert.match(lobbyRow.textContent, /数据缺失，无法出书（测试）/)
  const officeRow = container.querySelector(`[data-testid="room-sheet-row"][data-room-id="${office}"]`)
  assert.match(officeRow.textContent, /已过期，需重新生成/)
  assert.match(officeRow.textContent, /办公室-旧版计算书\.xlsx/)
  assert.ok(officeRow.querySelector('button[aria-label="打开「办公室」的现有（已过期）计算书"]'))

  // 逐行勾选：门厅（已有可复用）与办公室（已过期）。
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, office), '办公室复选框')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, office).checked, true)
  assert.match(container.textContent, /已选 2 间/)

  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')

  // —— 启动中：请求已发出，任务卡片显示等待任务编号，所有勾选/生成入口锁定 ——
  assert.equal(calls.start.length, 1)
  assert.deepEqual(calls.start[0], {
    projectId: 'mock-project-ready',
    roomIds: [hall, office],
    summaryFingerprint: 'custom-fp-v1',
  })
  await waitFor(() => jobRegion(container)?.textContent.includes('正在启动生成任务'), '任务卡片显示启动中')
  assert.match(jobRegion(container).textContent, /正在提交生成请求，等待宿主返回任务编号…勾选已暂时锁定。/)
  assert.match(jobRegion(container).textContent, /任务 （等待分配）/)
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(selectAllBox(container).disabled, true)
  assert.equal(buttonByText(container, '正在生成所选房间的计算书…').disabled, true)
  assert.equal(buttonByText(container, '清空已选').disabled, true)
  assert.equal(buttonByText(container, '全选全部可用房间（3 间）').disabled, true)
  assert.equal(buttonByText(container, '刷新状态').disabled, true)
  assert.deepEqual(calls.job, [])

  // —— 启动成功：拿到任务编号后开始轮询（第一次返回运行中）——
  await act(async () => {
    startGate.resolve({ jobId: 'job-test-1' })
  })
  await waitFor(() => calls.job.length === 1 && jobRegion(container)?.textContent.includes('正在生成…'), '进入运行中状态')
  assert.deepEqual(calls.job, ['job-test-1'])
  const runningText = jobRegion(container).textContent
  assert.match(runningText, /任务 job-test-1/)
  assert.match(runningText, /开始于 /)
  assert.match(runningText, /成功 1 · 生成中 1 · 等待 0 · 失败 0/)

  const hallItem = jobItem(container, hall)
  const officeItem = jobItem(container, office)
  assert.equal(hallItem.getAttribute('data-status'), 'succeeded')
  assert.match(hallItem.textContent, /门厅/)
  assert.match(hallItem.textContent, /成功/)
  assert.ok(hallItem.textContent.includes(HALL_SHEET))
  assert.ok(hallItem.querySelector('button[aria-label="打开「门厅」新生成的计算书"]'))
  assert.equal(officeItem.getAttribute('data-status'), 'running')
  assert.match(officeItem.textContent, /生成中…/)
  assert.equal(officeItem.querySelector('button'), null, '生成中的房间没有打开入口')
  // 运行中不出现导出区；勾选仍然锁定。
  assert.equal(container.querySelectorAll('form').length, 0)
  assert.equal(checkbox(container, hall).disabled, true)

  // —— 第二次轮询由测试闸门控制：先确认运行中，再放行完成响应 ——
  await waitFor(() => calls.job.length === 2, '第二次轮询已发出')
  await act(async () => {
    secondPollGate.resolve(completedJob)
  })
  await waitFor(
    () => jobRegion(container)?.textContent.includes('全部成功') && buttonByText(container, '导出 2 间成功计算书'),
    '任务完成并出现导出区',
  )
  await waitFor(() => calls.states.length === 2, '任务结束后静默刷新房间状态')

  const doneText = jobRegion(container).textContent
  assert.match(doneText, /生成任务已完成：全部 2 间房间的计算书已成功生成。/)
  assert.match(doneText, /结束于 /)
  assert.match(doneText, /成功 2 · 生成中 0 · 等待 0 · 失败 0/)
  assert.equal(jobItem(container, hall).getAttribute('data-status'), 'succeeded')
  assert.equal(jobItem(container, office).getAttribute('data-status'), 'succeeded')
  assert.ok(jobItem(container, office).querySelector('button[aria-label="打开「办公室」新生成的计算书"]'))
  assert.match(container.textContent, /任务已结束，可在下方「导出房间计算书」把本次成功生成的计算书导出到您指定的目录。/)
  // 任务结束后勾选保留、重新可操作。
  await waitFor(() => !checkbox(container, hall).disabled && !checkbox(container, office).disabled, '完成后勾选解锁')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, office).checked, true)
  assert.equal(calls.job.length, 2, '终态后应停止轮询')
  await flush(160)
  assert.equal(calls.job.length, 2, '终态后不得继续轮询')

  // —— 导出区：目录未填时按钮禁用；相对路径给出错误提示并保持禁用；绝对路径（trim 后）可提交 ——
  assert.match(container.textContent, /本次成功 2 间可导出/)
  assert.equal(calls.states[1].fingerprint, 'custom-fp-v1')
  const input = destInput(container)
  const exportButton = () => buttonByText(container, '导出 2 间成功计算书')
  assert.equal(exportButton().disabled, true)
  assert.match(container.textContent, /请填写绝对路径的目录，例如 D:\\交回（或网络共享 \\\\服务器\\共享）。/)

  await typeInto(input, 'relative\\dir')
  assert.equal(exportButton().disabled, true)
  assert.equal(input.getAttribute('aria-invalid'), 'true')
  assert.match(container.textContent, /导出目录必须是绝对路径，例如 D:\\交回（或 \\\\服务器\\共享）。/)
  assert.equal(calls.export.length, 0)

  await typeInto(input, '  D:\\交回  ')
  assert.equal(exportButton().disabled, false)
  assert.equal(input.getAttribute('aria-invalid'), 'false')
  assert.match(container.textContent, /已填写绝对路径。导出只写入这个目录，不会覆盖已有同名文件。/)

  await click(exportButton(), '导出按钮')
  await waitFor(() => calls.export.length === 1, '导出调用已发出')
  // 省略 roomIds：由后端按该任务的“成功项”决定导出清单；目录按 trim 后的值提交。
  assert.deepEqual(calls.export[0], { jobId: 'job-test-1', destinationDirectory: 'D:\\交回' })
  assert.equal('roomIds' in calls.export[0], false)
  assert.ok(buttonByText(container, '正在导出…'))
  assert.equal(buttonByText(container, '正在导出…').disabled, true)
  assert.equal(destInput(container).disabled, true)
  assert.equal(byTestId(container, 'export-result'), null)

  const exportedFiles = [
    { roomId: hall, roomLabel: '门厅', filePath: 'D:\\交回\\门厅-计算书.xlsx' },
    { roomId: office, roomLabel: '办公室', filePath: 'D:\\交回\\办公室-计算书.xlsx' },
  ]
  await act(async () => {
    exportGate.resolve({ jobId: 'job-test-1', directory: 'D:\\交回', files: exportedFiles })
  })
  await waitFor(() => byTestId(container, 'export-result'), '显示导出结果')
  const exportResult = byTestId(container, 'export-result')
  assert.match(exportResult.textContent, /导出完成：本次实际写出 2 个文件。/)
  assert.match(exportResult.textContent, /导出目录：D:\\交回/)
  const fileRows = allByTestId(container, 'export-file')
  assert.deepEqual(fileRows.map((row) => row.getAttribute('data-room-id')), [hall, office])
  assert.ok(fileRows[0].textContent.includes(exportedFiles[0].filePath))
  assert.ok(fileRows[1].textContent.includes(exportedFiles[1].filePath))
  assert.equal(destInput(container).disabled, false)
  assert.ok(buttonByText(container, '导出 2 间成功计算书'))

  // —— 打开导出的文件：打开中禁用其它打开按钮，成功后显示回执 ——
  const exportedOpenButtons = () => allByTestId(container, 'export-file').map((row) => row.querySelector('button'))
  assert.equal(exportedOpenButtons().length, 2)
  assert.equal(exportedOpenButtons()[0].getAttribute('aria-label'), '打开导出的「门厅」计算书')
  await click(exportedOpenButtons()[0], '打开导出的门厅计算书')
  await waitFor(() => calls.open.length === 1, '调用 openFile')
  assert.deepEqual(calls.open[0], { projectId: 'mock-project-ready', path: exportedFiles[0].filePath })
  assert.equal(exportedOpenButtons()[0].textContent.trim(), '打开中…')
  assert.equal(exportedOpenButtons()[0].disabled, true)
  assert.equal(exportedOpenButtons()[1].disabled, true)
  await act(async () => {
    openGate.resolve({ opened: true, path: exportedFiles[0].filePath })
  })
  await waitFor(
    () => exportResult.textContent.includes('已打开「门厅」的计算书：D:\\交回\\门厅-计算书.xlsx'),
    '显示打开成功回执',
  )
  assert.equal(exportedOpenButtons()[0].textContent.trim(), '打开')

  // 打开失败：保留错误码与原因，并且不锁定后续打开。
  api.openFile = async (input) => {
    calls.open.push(input)
    throw Object.assign(new Error('文件不存在（测试）。'), { code: 'FILE_NOT_FOUND' })
  }
  await click(exportedOpenButtons()[1], '打开导出的办公室计算书')
  await waitFor(
    () => exportResult.textContent.includes('无法打开「办公室」的计算书：文件不存在（测试）。（FILE_NOT_FOUND）'),
    '显示打开失败回执',
  )
  assert.equal(calls.open.length, 2)
  assert.deepEqual(calls.open[1], { projectId: 'mock-project-ready', path: exportedFiles[1].filePath })
  assert.equal(exportedOpenButtons()[0].disabled, false)
  assert.equal(exportedOpenButtons()[1].disabled, false)
})

test('08 部分失败的任务：打印成功/失败原因，只把成功间数交给导出，空清单与导出失败都有明确提示', async (t) => {
  const api = makeApi()
  api.startRoomSheets = async () => ({ jobId: 'job-partial' })
  api.getRoomSheetJob = async () =>
    job({
      jobId: 'job-partial',
      status: 'completed_with_errors',
      finishedAt: '2026-12-27T02:01:00.000Z',
      items: [
        { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
        { roomId: meeting, roomLabel: '会议室', status: 'failed', message: '生成器崩溃（测试）。' },
        { roomId: office, roomLabel: '办公室', status: 'succeeded', filePath: OFFICE_SHEET },
      ],
    })

  const exportCalls = []
  const exportResults = []
  api.exportRoomSheets = async (input) => {
    exportCalls.push(input)
    const next = exportResults.shift()
    if (next instanceof Error) throw next
    return next
  }

  const { container } = await mountReady(t, api)
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, meeting), '会议室复选框')
  await click(checkbox(container, office), '办公室复选框')
  await click(buttonByText(container, '生成所选房间计算书（3 间）'), '生成按钮')
  await waitFor(() => jobRegion(container)?.textContent.includes('部分失败'), '进入部分失败状态')

  const regionText = () => jobRegion(container).textContent
  assert.match(regionText(), /任务已结束，但有 1 间房间失败（成功 2 间）。失败原因见下方明细；可重新生成失败房间，或仅导出成功的房间。/)
  assert.match(regionText(), /成功 2 · 生成中 0 · 等待 0 · 失败 1/)
  assert.match(regionText(), /任务部分失败|部分失败/)
  assert.match(regionText(), /任务 job-partial/)

  const hallItem = jobItem(container, hall)
  const meetingItem = jobItem(container, meeting)
  const officeItem = jobItem(container, office)
  assert.equal(hallItem.getAttribute('data-status'), 'succeeded')
  assert.equal(meetingItem.getAttribute('data-status'), 'failed')
  assert.equal(officeItem.getAttribute('data-status'), 'succeeded')
  assert.equal(meetingItem.textContent.includes('失败原因：生成器崩溃（测试）。'), true)
  assert.equal(meetingItem.querySelector('button'), null, '失败房间没有打开入口')
  assert.ok(meetingItem.querySelector('span')?.textContent.includes('会议室'))
  assert.ok(hallItem.querySelector('button[aria-label="打开「门厅」新生成的计算书"]'))
  assert.ok(officeItem.querySelector('button[aria-label="打开「办公室」新生成的计算书"]'))

  // 只把成功项计入导出。
  await waitFor(() => buttonByText(container, '导出 2 间成功计算书') && !destInput(container).disabled, '出现导出区')
  assert.match(container.textContent, /本次成功 2 间可导出/)
  assert.equal(container.querySelectorAll('form').length, 1)

  const input = destInput(container)
  await typeInto(input, 'D:\\交回')
  exportResults.push({
    jobId: 'job-partial',
    directory: 'D:\\交回',
    files: [
      { roomId: hall, roomLabel: '门厅', filePath: 'D:\\交回\\门厅-计算书.xlsx' },
      { roomId: office, roomLabel: '办公室', filePath: 'D:\\交回\\办公室-计算书.xlsx' },
    ],
  })
  await click(buttonByText(container, '导出 2 间成功计算书'), '导出按钮')
  await waitFor(() => byTestId(container, 'export-result'), '显示导出成功')
  assert.equal(exportCalls.length, 1)
  assert.deepEqual(exportCalls[0], { jobId: 'job-partial', destinationDirectory: 'D:\\交回' })
  assert.equal('roomIds' in exportCalls[0], false)
  assert.deepEqual(
    allByTestId(container, 'export-file').map((row) => row.getAttribute('data-room-id')),
    [hall, office],
  )
  assert.equal(byTestId(container, 'export-result').textContent.includes('导出完成：本次实际写出 2 个文件。'), true)

  // 导出失败：保留后端原因与错误码，给出目录提示；可再次提交。
  exportResults.push(Object.assign(new Error('目标目录不可写（测试）。'), { code: 'EXPORT_WRITE_FAILED' }))
  await click(buttonByText(container, '导出 2 间成功计算书'), '再次导出')
  await waitFor(() => container.textContent.includes('导出失败（EXPORT_WRITE_FAILED）：目标目录不可写（测试）。'), '显示导出失败')
  // 这次目录本身是合法的绝对路径，失败来自后端；目录已填写的提示保持，失败原因原样展示。
  assert.match(container.textContent, /已填写绝对路径。导出只写入这个目录，不会覆盖已有同名文件。/)
  assert.equal(buttonByText(container, '导出 2 间成功计算书').disabled, false)
  assert.equal(byTestId(container, 'export-result'), null)
  assert.equal(exportCalls.length, 2)

  // 修改已填写的目录会清除上一次的失败提示；空文件清单给出 warning 而不是“成功写出 0 个文件”。
  await typeInto(destInput(container), 'D:\\交回2')
  assert.equal(container.textContent.includes('导出失败（EXPORT_WRITE_FAILED）'), false)
  exportResults.push({ jobId: 'job-partial', directory: 'D:\\交回2', files: [] })
  await click(buttonByText(container, '导出 2 间成功计算书'), '第三次导出')
  await waitFor(() => byTestId(container, 'export-result'), '显示空清单导出结果')
  const emptyResult = byTestId(container, 'export-result')
  assert.match(emptyResult.textContent, /导出请求已完成，但本次没有写出任何文件（文件清单为空）。/)
  assert.match(emptyResult.textContent, /导出目录：D:\\交回2/)
  assert.equal(allByTestId(container, 'export-file').length, 0)
  assert.equal(exportCalls.length, 3)
  assert.deepEqual(exportCalls[2], { jobId: 'job-partial', destinationDirectory: 'D:\\交回2' })
})

test('08 生成失败（全部失败）：原因兜底、不可导出、解锁后可重新生成并导出成功', async (t) => {
  const api = makeApi()
  let attempts = 0
  api.startRoomSheets = async () => {
    attempts += 1
    return { jobId: attempts === 1 ? 'job-fail-1' : 'job-fail-2' }
  }
  api.getRoomSheetJob = async (jobId) => {
    if (jobId === 'job-fail-1') {
      return job({
        jobId,
        status: 'failed',
        finishedAt: '2026-12-27T02:02:00.000Z',
        items: [
          { roomId: hall, roomLabel: '门厅', status: 'failed', message: '缺少数据（测试）。' },
          { roomId: meeting, roomLabel: '会议室', status: 'failed' },
        ],
      })
    }
    return job({
      jobId,
      status: 'completed',
      finishedAt: '2026-12-27T02:03:00.000Z',
      items: [
        { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
        { roomId: meeting, roomLabel: '会议室', status: 'succeeded', filePath: MEETING_SHEET },
      ],
    })
  }

  const { container } = await mountReady(t, api)
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, meeting), '会议室复选框')
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')
  await waitFor(() => jobRegion(container)?.textContent.includes('生成任务失败：'), '显示全部失败')

  const regionText = () => jobRegion(container).textContent
  assert.match(regionText(), /生成失败/)
  assert.match(regionText(), /生成任务失败：2 间房间均未成功。失败原因见下方明细，请处理后重试。/)
  assert.match(regionText(), /成功 0 · 生成中 0 · 等待 0 · 失败 2/)
  assert.match(jobItem(container, hall).textContent, /失败原因：缺少数据（测试）。/)
  assert.match(jobItem(container, meeting).textContent, /失败原因：后端未提供原因。/)
  assert.equal(jobItem(container, hall).querySelector('button'), null)
  assert.equal(jobItem(container, meeting).querySelector('button'), null)
  // 没有成功项：不出现导出区。
  assert.equal(container.querySelectorAll('form').length, 0)
  assert.equal(buttonByText(container, '导出'), undefined)

  // 终态后房间状态静默刷新，全部重新可选且勾选保留。
  await waitFor(() => !checkbox(container, hall).disabled && !checkbox(container, meeting).disabled, '失败后勾选解锁')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)
  assert.equal(buttonByText(container, '生成所选房间计算书（2 间）').disabled, false)

  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '重新生成')
  await waitFor(() => jobRegion(container)?.textContent.includes('全部成功'), '重新生成成功')
  assert.equal(attempts, 2)
  await waitFor(() => buttonByText(container, '导出 2 间成功计算书'), '成功后出现导出区')
  assert.match(jobRegion(container).textContent, /成功 2 · 生成中 0 · 等待 0 · 失败 0/)
})

test('08 生成启动失败与无效任务编号：显示原因、保留勾选、不发起轮询；可再次生成', async (t) => {
  const api = makeApi()
  let startMode = 'reject'
  let pollCalls = 0
  let startCalls = 0
  api.startRoomSheets = async () => {
    startCalls += 1
    if (startMode === 'reject') {
      throw Object.assign(new Error('已有生成任务正在运行（测试）。'), { code: 'GENERATION_BUSY' })
    }
    if (startMode === 'blank') return { jobId: '   ' }
    return { jobId: 'job-after-fail' }
  }
  api.getRoomSheetJob = async (jobId) => {
    pollCalls += 1
    return job({
      jobId,
      status: 'completed',
      finishedAt: '2026-12-27T02:04:00.000Z',
      items: [
        { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
        { roomId: meeting, roomLabel: '会议室', status: 'succeeded', filePath: MEETING_SHEET },
      ],
    })
  }

  const { container } = await mountReady(t, api)
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, meeting), '会议室复选框')
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')

  await waitFor(() => jobRegion(container)?.textContent.includes('无法启动生成任务'), '显示启动失败')
  let regionText = () => jobRegion(container).textContent
  assert.match(regionText(), /生成任务启动失败/)
  assert.match(regionText(), /无法启动生成任务（GENERATION_BUSY）：已有生成任务正在运行（测试）。/)
  assert.match(regionText(), /本次没有创建可查询的生成任务。请根据上面的原因处理后，再点击「生成所选房间计算书」重试；当前勾选保持不变。/)
  assert.equal(startCalls, 1)
  assert.equal(pollCalls, 0)
  await flush(140)
  assert.equal(pollCalls, 0, '启动失败不得轮询任务状态')
  // 勾选保留、控件解锁（只剩不可用的大堂有禁用复选框）。
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)
  assert.equal(checkbox(container, hall).disabled, false)
  assert.equal(checkbox(container, meeting).disabled, false)
  assert.equal(container.querySelectorAll('[data-testid="summary-row-checkbox"]:disabled').length, 1)
  assert.equal(buttonByText(container, '生成所选房间计算书（2 间）').disabled, false)
  assert.equal(container.querySelectorAll('form').length, 0)

  // 返回空白任务编号：同样视为启动失败，不进入轮询。
  startMode = 'blank'
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '重试生成')
  await waitFor(
    () => jobRegion(container)?.textContent.includes('工作台没有返回有效的任务编号，无法查询生成结果。'),
    '显示空任务编号提示',
  )
  regionText = () => jobRegion(container).textContent
  assert.match(regionText(), /无法启动生成任务（UNEXPECTED_RESPONSE）：工作台没有返回有效的任务编号，无法查询生成结果。/)
  assert.match(regionText(), /任务 （等待分配）/)
  assert.equal(startCalls, 2)
  assert.equal(pollCalls, 0)
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)
  await flush(140)
  assert.equal(pollCalls, 0)

  // 再次生成成功：勾选仍为原来的两间，按原顺序提交。
  startMode = 'ok'
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '再次生成')
  await waitFor(() => jobRegion(container)?.textContent.includes('全部成功'), '重试后生成成功')
  assert.equal(startCalls, 3)
  assert.equal(pollCalls, 1)
  assert.match(regionText(), /任务 job-after-fail/)
  assert.match(regionText(), /生成任务已完成：全部 2 间房间的计算书已成功生成。/)
})

test('08 轮询查询失败：保留上次状态与勾选锁定，可重试；畸形/错配的任务响应不当作结果', async (t) => {
  const api = makeApi()
  api.startRoomSheets = async () => ({ jobId: 'job-poll' })
  const runningJob = job({
    jobId: 'job-poll',
    items: [
      { roomId: hall, roomLabel: '门厅', status: 'running' },
      { roomId: meeting, roomLabel: '会议室', status: 'queued' },
    ],
  })
  const completedJob = job({
    jobId: 'job-poll',
    status: 'completed',
    finishedAt: '2026-12-27T02:05:00.000Z',
    items: [
      { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET },
      { roomId: meeting, roomLabel: '会议室', status: 'succeeded', filePath: MEETING_SHEET },
    ],
  })
  const script = []
  const jobCalls = []
  api.getRoomSheetJob = async (jobId) => {
    jobCalls.push(jobId)
    const outcome = script.shift()
    if (outcome === undefined) throw new Error('测试脚本已用尽')
    if (outcome instanceof Error) throw outcome
    return outcome
  }

  const { container } = await mountReady(t, api)
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, meeting), '会议室复选框')

  // 第 1 次：运行中；第 2 次：查询抛错 → poll_error。
  script.push(runningJob, Object.assign(new Error('查询超时（测试）。'), { code: 'STATE_QUERY_TIMEOUT' }))
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')
  await waitFor(() => jobRegion(container)?.textContent.includes('任务状态查询失败'), '进入任务状态查询失败')

  const regionText = () => jobRegion(container).textContent
  assert.match(regionText(), /任务状态查询失败/)
  assert.match(
    regionText(),
    /查询任务状态失败：（STATE_QUERY_TIMEOUT）查询超时（测试）。/,
  )
  assert.match(regionText(), /已保留当前显示的上一次任务状态；任务可能仍在后台运行，结果尚未确认。请重试查询。/)
  // 上次的任务详情仍然保留可见。
  assert.match(regionText(), /任务 job-poll/)
  assert.match(regionText(), /成功 0 · 生成中 1 · 等待 1 · 失败 0/)
  assert.equal(jobItem(container, hall).getAttribute('data-status'), 'running')
  assert.equal(jobItem(container, meeting).getAttribute('data-status'), 'queued')
  // 轮询失败期间仍然锁定勾选与生成，防止重复提交。
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(selectAllBox(container).disabled, true)
  assert.equal(buttonByText(container, '正在生成所选房间的计算书…').disabled, true)
  assert.equal(buttonByText(container, '刷新状态').disabled, true)
  assert.equal(container.querySelectorAll('form').length, 0)

  // 不再自动轮询，必须由用户点击“重试查询任务状态”。
  assert.equal(jobCalls.length, 2)
  await flush(180)
  assert.equal(jobCalls.length, 2, 'poll_error 后不应自动继续轮询')
  const retryButton = () => buttonByText(container, '重试查询任务状态')
  assert.ok(retryButton())

  // 畸形响应：未知状态、任务编号不一致、简略表版本不一致、缺少 items，都不得被当成成功结果。
  script.push({ ...runningJob, status: 'exploding' })
  await click(retryButton(), '重试查询任务状态')
  await waitFor(() => regionText().includes('查询任务状态失败：任务状态响应格式不正确。'), '未知任务状态被拒绝')
  assert.equal(jobCalls.length, 3)
  assert.equal(jobCalls[2], 'job-poll')
  assert.equal(checkbox(container, hall).disabled, true)

  script.push({ ...runningJob, jobId: 'job-other' })
  await click(retryButton(), '重试查询任务状态')
  await waitFor(
    () => regionText().includes('任务状态响应中的任务编号（job-other）与正在查询的任务（job-poll）不一致。'),
    '任务编号不一致被拒绝',
  )
  assert.equal(jobCalls.length, 4)
  assert.equal(container.querySelectorAll('form').length, 0)

  script.push({ ...runningJob, summaryFingerprint: 'other-fp' })
  await click(retryButton(), '重试查询任务状态')
  await waitFor(
    () => regionText().includes('任务对应的简略表版本与当前简略表不一致，无法确认该任务的结果适用于当前简略表。'),
    '简略表版本不一致被拒绝',
  )
  assert.equal(jobCalls.length, 5)
  assert.equal(container.querySelectorAll('form').length, 0)

  script.push({ ...runningJob, items: undefined })
  await click(retryButton(), '重试查询任务状态')
  await waitFor(() => {
    const text = regionText()
    return text.includes('查询任务状态失败：任务状态响应格式不正确。') && text.includes('任务 job-poll')
  }, '缺少 items 的响应被拒绝')
  assert.equal(jobCalls.length, 6)
  assert.equal(buttonByText(container, '正在生成所选房间的计算书…').disabled, true)

  // 最后放行合法完成响应：成功收尾、刷新状态、出现导出区。
  script.push(completedJob)
  await click(retryButton(), '重试查询任务状态')
  await waitFor(() => regionText().includes('全部成功'), '重试后任务完成')
  assert.equal(jobCalls.length, 7)
  assert.match(regionText(), /生成任务已完成：全部 2 间房间的计算书已成功生成。/)
  await waitFor(() => buttonByText(container, '导出 2 间成功计算书'), '完成后出现导出区')
  await waitFor(() => !checkbox(container, hall).disabled, '完成后勾选解锁')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)
})

test('08 生成被 SUMMARY_CHANGED 拒绝：显示并保留说明，重读新表与新状态，清空旧勾选/筛选/任务；下一次生成才清除说明', async (t) => {
  const tableV1 = customTable()
  const tableV2 = customTable({
    fingerprint: 'custom-fp-v2',
    rows: customTable().rows.map((row) =>
      row.roomId === hall ? { ...row, label: '门厅（新版）', values: { ...row.values, area: 121.5 } } : row,
    ),
    source: { file: 'D:\\测试工程\\简略表.xlsx', modifiedAt: '2026-12-27T03:00:00.000Z' },
  })
  const api = makeApi({ table: tableV1 })
  let currentSummary = { status: 'ready', table: tableV1 }
  api.getSummary = async () => currentSummary
  const stateCalls = []
  const baseStates = api.getRoomSheetStates
  api.getRoomSheetStates = async (projectId, roomIds, fingerprint) => {
    stateCalls.push(fingerprint)
    return baseStates(projectId, roomIds, fingerprint)
  }
  const startCalls = []
  let jobPolls = 0
  api.startRoomSheets = async (input) => {
    startCalls.push(input)
    if (startCalls.length === 1) {
      throw Object.assign(new Error('简略表已更新，请刷新后重试（测试）。'), { code: 'SUMMARY_CHANGED' })
    }
    return { jobId: 'job-v2-1' }
  }
  api.getRoomSheetJob = async (jobId) => {
    jobPolls += 1
    return job({
      jobId,
      summaryFingerprint: 'custom-fp-v2',
      status: 'completed',
      finishedAt: '2026-12-27T02:06:00.000Z',
      items: [{ roomId: hall, roomLabel: '门厅（新版）', status: 'succeeded', filePath: HALL_SHEET }],
    })
  }

  const { container } = await mountReady(t, api)
  // 用户先设置了筛选、排序并勾选两间房。
  await typeInto(container.querySelector('input[aria-label="筛选简略表房间"]'), '一层')
  await click(container.querySelector('button.ntfhjs-sort[aria-label^="按「面积（m²）」排序"]'), '按面积排序')
  await typeInto(container.querySelector('input[aria-label="筛选简略表房间"]'), '')
  await click(checkbox(container, hall), '门厅复选框')
  await click(checkbox(container, meeting), '会议室复选框')
  assert.match(container.textContent, /已选 2 间/)
  assert.equal(byTestId(container, 'summary-status-line').textContent.includes('已按「面积」'), true)

  // 后端已保存新版本源表；本地仍停留在旧版本，此时点击生成 → 后端以 SUMMARY_CHANGED 拒绝。
  currentSummary = { status: 'ready', table: tableV2 }
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')
  await waitFor(() => byTestId(container, 'summary-changed-notice'), '显示 SUMMARY_CHANGED 说明')

  const notice = byTestId(container, 'summary-changed-notice')
  assert.match(notice.textContent, /简略表内容已发生变化（SUMMARY_CHANGED），本次生成请求已被拒绝。/)
  assert.match(notice.textContent, /已重新读取简略表并刷新各房间的计算书状态；请按最新简略表重新选择房间后再生成/)
  assert.match(notice.textContent, /旧的已选与任务结果不会沿用到新版本/)
  assert.equal(startCalls.length, 1)
  assert.equal(startCalls[0].summaryFingerprint, 'custom-fp-v1')
  assert.deepEqual(startCalls[0].roomIds, [hall, meeting])

  // 重读后界面已切换到 v2（新标签、新数值、新源表时间），并用 v2 指纹重新读取状态。
  await waitFor(
    () => container.textContent.includes('门厅（新版）') && selectAllBox(container) && !selectAllBox(container).disabled,
    '界面切换到新版本并加载新版本状态',
  )
  assert.equal(summaryCell(container, hall, 'area').textContent, '121.50')
  assert.equal(stateCalls[stateCalls.length - 1], 'custom-fp-v2')
  assert.ok(stateCalls.includes('custom-fp-v2'))

  // 旧勾选、排序、筛选、任务卡片全部清空（旧任务结果不沿用到新版本）。
  assert.match(container.textContent, /已选 0 间/)
  assert.equal(checkedCount(container), 0)
  assert.equal(checkbox(container, hall).checked, false)
  assert.equal(buttonByText(container, '生成所选房间计算书（0 间）').disabled, true)
  assert.equal(jobRegion(container), null)
  assert.equal(byTestId(container, 'summary-status-line').textContent, '共 4 个房间 · 未排序')
  assert.equal(container.querySelector('input[aria-label="筛选简略表房间"]').value, '')
  assert.equal(container.querySelectorAll('button.ntfhjs-sort[data-active="true"]').length, 0)
  assert.equal(buttonByText(container, '清除筛选与排序'), undefined)
  assert.equal(jobPolls, 0, '被拒绝的生成不应进入轮询')

  // 同一版本再刷新一次：说明仍然保留（不能被普通刷新静默清掉）。
  await click(buttonByText(container, '刷新简略表'), '刷新简略表')
  await waitFor(() => buttonByText(container, '刷新简略表') && !buttonByText(container, '刷新简略表').disabled, '刷新完成')
  assert.ok(byTestId(container, 'summary-changed-notice'), '同一版本刷新后 SUMMARY_CHANGED 说明仍在')
  assert.equal(byTestId(container, 'summary-changed-notice').textContent, notice.textContent)

  // 按新版本重新选择并生成：发新指纹，说明在下一次生成开始时清除，任务按 v2 正常完成。
  await waitFor(() => !checkbox(container, hall).disabled, '新版本房间可选')
  assert.equal(checkbox(container, lobby).disabled, true)
  await click(checkbox(container, hall), '勾选新版本门厅')
  await click(buttonByText(container, '生成所选房间计算书（1 间）'), '重新生成')
  await waitFor(() => startCalls.length === 2, '第二次生成已发起')
  assert.deepEqual(startCalls[1], {
    projectId: 'mock-project-ready',
    roomIds: [hall],
    summaryFingerprint: 'custom-fp-v2',
  })
  await waitFor(() => jobPolls >= 1 && jobRegion(container)?.textContent.includes('全部成功'), '新版本任务完成')
  assert.equal(byTestId(container, 'summary-changed-notice'), null, '下一次生成开始后说明才清除')
  assert.match(jobRegion(container).textContent, /任务 job-v2-1/)
  assert.match(jobRegion(container).textContent, /生成任务已完成：全部 1 间房间的计算书已成功生成。/)
})

test('08 口径警告如实显示：current、成功任务项、整任务汇总与导出文件逐条展示警告且不再纯绿全部成功', async (t) => {
  const api = makeApi({ states: warnedStates() })
  const startCalls = []
  api.startRoomSheets = async (input) => {
    startCalls.push(input)
    return { jobId: 'job-warn' }
  }
  const warnedJob = job({
    jobId: 'job-warn',
    status: 'completed',
    finishedAt: '2026-12-27T02:06:00.000Z',
    items: [
      { roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET, warnings: UI_WARNINGS, needsReview: true },
      { roomId: office, roomLabel: '办公室', status: 'succeeded', filePath: OFFICE_SHEET, warnings: [], needsReview: false },
    ],
  })
  api.getRoomSheetJob = async () => warnedJob
  api.exportRoomSheets = async (input) => ({
    ...input,
    directory: input.destinationDirectory,
    files: [
      {
        roomId: hall,
        roomLabel: '门厅',
        filePath: 'D:\\交回\\门厅-计算书.xlsx',
        warnings: UI_WARNINGS,
        needsReview: true,
      },
      {
        roomId: office,
        roomLabel: '办公室',
        filePath: 'D:\\交回\\办公室-计算书.xlsx',
        warnings: [],
        needsReview: false,
      },
    ],
  })

  const { container } = await mountReady(t, api)
  const hallRow = () => roomSheetRow(container, hall)
  const officeRow = () => roomSheetRow(container, office)

  // —— 房间状态：门厅是黄色待核对（8 项），办公室才是绿色可复用 ——
  const hallStateBadge = toneBadge(hallRow(), 'warning')
  assert.ok(hallStateBadge, '门厅状态徽标应为 warning 级别')
  assert.equal(hallStateBadge.textContent.trim(), '已生成，待核对（8 项）')
  assert.equal(toneBadge(hallRow(), 'success'), null, '带警告的 current 不得再显示绿色徽标')
  assert.equal(hallRow().getAttribute('data-needs-review'), 'true')
  assert.equal(hallRow().textContent.includes('已有计算书，可复用'), false)
  assert.ok(hallRow().textContent.includes('确认前不要直接使用'))
  assert.ok(hallStateBadge.getAttribute('title').includes('确认前不要直接使用'))
  assert.ok(hallRow().querySelector('button[aria-label="打开「门厅」的当前计算书"]'), '待核对文件仍可打开')
  assert.equal(allByTestId(hallRow(), 'sheet-review-notice').length, 1)
  assert.equal(allByTestId(hallRow(), 'sheet-review-notice')[0].getAttribute('data-warning-count'), '8')
  const hallWarnings = allByTestId(hallRow(), 'sheet-review-warning')
  assert.equal(hallWarnings.length, 8)
  assert.deepEqual(
    hallWarnings.map((item) => item.querySelectorAll('span')[1].textContent),
    UI_WARNINGS.map((warning) => warning.message),
    '每条警告的 message 都要直接展示在房间状态旁',
  )
  assert.deepEqual(
    [...new Set(hallWarnings.map((item) => item.getAttribute('data-warning-source')))].sort(),
    ['generator', 'input', 'record'],
  )
  assert.ok(hallRow().textContent.includes('输入口径'))
  assert.ok(hallRow().textContent.includes('生成器'))
  assert.ok(hallRow().textContent.includes('旧记录未评估'))
  const firstDetails = hallRow().querySelector('details')
  assert.ok(firstDetails, 'evidence / 技术 code 可展开查看')
  assert.ok(firstDetails.textContent.includes('input.use_hours.missing'))
  assert.ok(firstDetails.textContent.includes('rooms[0].useHours 缺省'))

  // 无警告的 current 继续绿色可复用，且没有警告明细。
  assert.equal(toneBadge(officeRow(), 'success')?.textContent.trim(), '已有计算书，可复用')
  assert.equal(toneBadge(officeRow(), 'warning'), null)
  assert.equal(allByTestId(officeRow(), 'sheet-review-notice').length, 0)

  // 重新生成入口清晰可见：单间按钮 + 勾选待核对房间后的批量按钮。
  assert.ok(
    hallRow().querySelector('button[aria-label="重新生成并复核「门厅」的计算书"]'),
    '待核对房间旁必须有重新生成并复核入口',
  )
  const batchButton = () => buttonByText(container, '重新生成并复核所选待核对房间')
  assert.equal(batchButton().disabled, true)
  assert.ok(batchButton().textContent.includes('（0 间）'))
  await click(checkbox(container, hall), '勾选待核对的门厅')
  assert.equal(batchButton().disabled, false)
  assert.ok(batchButton().textContent.includes('（1 间）'))
  await click(checkbox(container, office), '勾选无警告的办公室')
  assert.ok(batchButton().textContent.includes('（1 间）'), '批量按钮只统计已勾选的待核对房间')

  // 普通生成照旧不传 regenerate；任务项/汇总/导出必须如实显示待核对。
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成按钮')
  assert.equal(startCalls.length, 1)
  assert.deepEqual(startCalls[0], {
    projectId: 'mock-project-ready',
    roomIds: [hall, office],
    summaryFingerprint: 'custom-fp-v1',
  })
  await waitFor(() => jobRegion(container)?.textContent.includes('生成完成，1 间待核对'), '任务汇总显示待核对')
  const region = jobRegion(container)
  assert.equal(region.textContent.includes('全部成功'), false, '含待核对项的 completed 任务不得显示全部成功')
  const jobSummaryBadge = toneBadge(region, 'warning')
  assert.ok(jobSummaryBadge, '任务汇总徽标应为 warning 级别')
  assert.equal(jobSummaryBadge.textContent.trim(), '生成完成，1 间待核对')
  assert.ok(region.textContent.includes('其中 1 间待核对'))
  assert.ok(region.textContent.includes('确认前不要直接使用'))
  assert.ok(region.textContent.includes('成功 1 · 生成中 0 · 等待 0 · 失败 0 · 待核对 1'))

  const hallItem = jobItem(container, hall)
  const officeItem = jobItem(container, office)
  assert.equal(hallItem.getAttribute('data-status'), 'succeeded')
  assert.equal(hallItem.getAttribute('data-needs-review'), 'true')
  assert.equal(toneBadge(hallItem, 'success'), null, '成功任务项有警告时不得只显示绿色成功')
  assert.equal(toneBadge(hallItem, 'warning')?.textContent.trim(), '待核对（8 项）')
  assert.equal(allByTestId(hallItem, 'sheet-review-warning').length, 8)
  assert.ok(hallItem.textContent.includes(UI_WARNINGS[7].message))
  const hallItemWarnings = allByTestId(hallItem, 'sheet-review-warning')
  assert.equal(hallItemWarnings.length, 8)
  for (const [index, warning] of UI_WARNINGS.entries()) {
    assert.ok(hallItemWarnings[index].textContent.includes(warning.message), `第 ${index + 1} 条警告应逐条展示 message`)
    assert.ok(hallItemWarnings[index].querySelector('details').textContent.includes(warning.code), '每条警告可展开查看技术 code')
  }
  assert.ok(hallItemWarnings[7].querySelector('details').textContent.includes('record.legacy_unassessed'))
  assert.ok(hallItem.querySelector('button[aria-label="打开「门厅」新生成的计算书"]'), '待核对的新计算书仍可打开')

  assert.equal(officeItem.getAttribute('data-needs-review'), 'false')
  assert.equal(toneBadge(officeItem, 'success')?.textContent.trim(), '成功')
  assert.equal(allByTestId(officeItem, 'sheet-review-warning').length, 0)

  // —— 导出区：先提示含待核对文件，导出后逐文件展示 warnings/needsReview ——
  await waitFor(() => destInput(container) && !destInput(container).disabled, '出现导出表单')
  assert.ok(container.textContent.includes('本次成功 2 间可导出（其中 1 间待核对）'))
  assert.ok(container.textContent.includes('本次任务有 1 间计算书待核对'))
  const exportButton = () => buttonByText(container, '导出 2 间计算书（含 1 间待核对）')
  assert.ok(exportButton(), '含待核对文件的导出按钮不得写成“导出成功计算书”')
  await typeInto(destInput(container), 'D:\\交回')
  await click(exportButton(), '导出按钮')
  await waitFor(() => byTestId(container, 'export-result'), '显示导出结果')

  const exportResult = byTestId(container, 'export-result')
  assert.ok(exportResult.textContent.includes('导出完成：本次实际写出 2 个文件，其中 1 个文件待核对（共 8 项警告）。'))
  assert.ok(exportResult.textContent.includes('确认前不要直接使用'))
  assert.ok(exportResult.textContent.includes('导出不会清除这些警告'))
  const exportFileRows = allByTestId(container, 'export-file')
  assert.deepEqual(exportFileRows.map((row) => row.getAttribute('data-room-id')), [hall, office])
  const exportedHall = exportFileRows[0]
  assert.equal(exportedHall.getAttribute('data-needs-review'), 'true')
  assert.equal(toneBadge(exportedHall, 'warning')?.textContent.trim(), '待核对（8 项）')
  assert.equal(allByTestId(exportedHall, 'sheet-review-warning').length, 8)
  assert.deepEqual(
    allByTestId(exportedHall, 'sheet-review-warning').map((item) => item.querySelectorAll('span')[1].textContent),
    UI_WARNINGS.map((warning) => warning.message),
  )
  assert.ok(exportedHall.textContent.includes('旧记录未评估'))
  assert.ok(exportedHall.textContent.includes('record.legacy_unassessed'))
  assert.equal(toneBadge(exportFileRows[1], 'success')?.textContent.trim(), '无待核对警告')
  assert.equal(exportFileRows[1].getAttribute('data-needs-review'), 'false')
  assert.equal(allByTestId(exportFileRows[1], 'sheet-review-warning').length, 0)
})

test('08 重新生成并复核：单间与批量按钮传 regenerate:true，新结果仍警告保持黄色，仅无警告返回后转绿', async (t) => {
  const api = makeApi()
  let currentStates = warnedStates()
  let stateCalls = 0
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => {
    stateCalls += 1
    return currentStates.map((state) => ({ ...state, fingerprint }))
  }
  const startCalls = []
  api.startRoomSheets = async (input) => {
    startCalls.push(input)
    if (!input.regenerate) return { jobId: 'job-plain' }
    return { jobId: startCalls.length === 1 ? 'job-regen-warn' : 'job-regen-clean' }
  }
  const CLEAN_SHEET = 'D:\\测试工程\\交回\\门厅-复核后计算书.xlsx'
  let cleanApplied = false
  api.getRoomSheetJob = async (jobId) => {
    if (jobId === 'job-regen-warn') {
      return job({
        jobId,
        status: 'completed',
        finishedAt: '2026-12-27T02:07:00.000Z',
        items: [
          {
            roomId: hall,
            roomLabel: '门厅',
            status: 'succeeded',
            filePath: HALL_SHEET,
            warnings: UI_WARNINGS,
            needsReview: true,
          },
        ],
      })
    }
    if (jobId === 'job-regen-clean') {
      if (!cleanApplied) {
        cleanApplied = true
        currentStates = currentStates.map((state) =>
          state.roomId === hall
            ? {
                roomId: hall,
                state: 'current',
                filePath: CLEAN_SHEET,
                warnings: [],
                needsReview: false,
                fingerprint: state.fingerprint,
              }
            : state,
        )
      }
      return job({
        jobId,
        status: 'completed',
        finishedAt: '2026-12-27T02:08:00.000Z',
        items: [
          {
            roomId: hall,
            roomLabel: '门厅',
            status: 'succeeded',
            filePath: CLEAN_SHEET,
            warnings: [],
            needsReview: false,
          },
        ],
      })
    }
    throw new Error(`未预期的任务编号：${jobId}`)
  }

  const { container } = await mountReady(t, api)
  assert.equal(stateCalls, 1)
  const hallRow = () => roomSheetRow(container, hall)
  assert.equal(toneBadge(hallRow(), 'warning')?.textContent.trim(), '已生成，待核对（8 项）')

  // —— 单间：点击待核对房间旁的「重新生成并复核」→ API 必须收到 regenerate:true ——
  const singleButton = () => hallRow().querySelector('button[aria-label="重新生成并复核「门厅」的计算书"]')
  assert.ok(singleButton(), '待核对房间旁应有单间重新生成按钮')
  await click(singleButton(), '单间重新生成并复核')
  await waitFor(() => startCalls.length === 1, '单间重新生成请求已发出')
  assert.deepEqual(startCalls[0], {
    projectId: 'mock-project-ready',
    roomIds: [hall],
    summaryFingerprint: 'custom-fp-v1',
    regenerate: true,
  })
  assert.equal(Object.prototype.hasOwnProperty.call(startCalls[0], 'regenerate'), true)

  // 新结果仍含 8 条警告：轮询刷新后必须继续保持黄色待核对，不能因“点了重新生成”而转绿。
  await waitFor(
    () =>
      stateCalls === 2 &&
      jobRegion(container)?.textContent.includes('生成完成，1 间待核对') &&
      !checkbox(container, hall).disabled,
    '强制重生成仍警告的终态与状态刷新',
  )
  const warnedRegion = jobRegion(container).textContent
  assert.equal(warnedRegion.includes('全部成功'), false)
  assert.equal(warnedRegion.includes('生成任务已完成：全部 1 间房间的计算书已成功生成。'), false)
  assert.ok(warnedRegion.includes('其中 1 间待核对'))
  assert.ok(warnedRegion.includes('重新生成并复核'))
  assert.equal(toneBadge(jobItem(container, hall), 'warning')?.textContent.trim(), '待核对（8 项）')
  assert.equal(allByTestId(jobItem(container, hall), 'sheet-review-warning').length, 8)
  assert.equal(toneBadge(hallRow(), 'warning')?.textContent.trim(), '已生成，待核对（8 项）')
  assert.equal(toneBadge(hallRow(), 'success'), null)
  assert.equal(allByTestId(hallRow(), 'sheet-review-warning').length, 8)
  assert.ok(hallRow().textContent.includes('确认前不要直接使用'))
  assert.ok(hallRow().querySelector('button[aria-label="重新生成并复核「门厅」的计算书"]'), '仍可继续重新生成并复核')
  assert.ok(buttonByText(container, '导出 1 间计算书（含 1 间待核对）'), '仍警告时导出按钮继续提示待核对')

  // —— 批量：勾选待核对门厅 → 批量按钮同样传 regenerate:true；本次新结果无警告才转绿 ——
  await click(checkbox(container, hall), '勾选待核对的门厅')
  const batchButton = buttonByText(container, '重新生成并复核所选待核对房间（1 间）')
  assert.equal(batchButton.disabled, false)
  await click(batchButton, '批量重新生成并复核')
  await waitFor(() => startCalls.length === 2, '批量重新生成请求已发出')
  assert.deepEqual(startCalls[1], {
    projectId: 'mock-project-ready',
    roomIds: [hall],
    summaryFingerprint: 'custom-fp-v1',
    regenerate: true,
  })
  await waitFor(
    () =>
      stateCalls === 3 &&
      jobRegion(container)?.textContent.includes('全部成功') &&
      !checkbox(container, hall).disabled,
    '新结果无警告后的绿色终态与状态刷新',
  )

  const cleanRegion = jobRegion(container).textContent
  assert.ok(cleanRegion.includes('生成任务已完成：全部 1 间房间的计算书已成功生成。'))
  assert.ok(cleanRegion.includes('成功 1 · 生成中 0 · 等待 0 · 失败 0'))
  assert.equal(cleanRegion.includes('待核对'), false)
  assert.equal(toneBadge(jobRegion(container), 'success')?.textContent.trim(), '全部成功')
  assert.equal(toneBadge(jobItem(container, hall), 'success')?.textContent.trim(), '成功')
  assert.equal(allByTestId(jobItem(container, hall), 'sheet-review-warning').length, 0)
  assert.equal(toneBadge(hallRow(), 'success')?.textContent.trim(), '已有计算书，可复用')
  assert.equal(toneBadge(hallRow(), 'warning'), null)
  assert.equal(hallRow().getAttribute('data-needs-review'), 'false')
  assert.equal(allByTestId(hallRow(), 'sheet-review-notice').length, 0)
  assert.equal(allByTestId(hallRow(), 'sheet-review-warning').length, 0)
  assert.ok(hallRow().textContent.includes(CLEAN_SHEET), '刷新后展示新记录的文件路径')
  assert.equal(hallRow().querySelector('button[aria-label="重新生成并复核「门厅」的计算书"]'), null, '转绿后不再显示待核对重生成按钮')
  assert.ok(buttonByText(container, '导出 1 间成功计算书'), '无警告后才恢复“成功计算书”导出文案')
  assert.ok(container.textContent.includes('本次成功 1 间可导出'))
  assert.equal(container.textContent.includes('本次成功 1 间可导出（其中 1 间待核对）'), false)
})

test('08 导出目录选择：选择文件夹回填并真实提交所选路径；选择中锁定，取消保留，失败可读且能改手填', async (t) => {
  const api = makeApi()
  const startCalls = []
  const exportCalls = []
  api.startRoomSheets = async (input) => {
    startCalls.push(input)
    return { jobId: 'job-pick' }
  }
  api.getRoomSheetJob = async (jobId) =>
    job({
      jobId,
      status: 'completed',
      finishedAt: '2026-12-27T02:12:00.000Z',
      items: [{ roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: HALL_SHEET }],
    })
  api.exportRoomSheets = async (input) => {
    exportCalls.push(input)
    return {
      jobId: input.jobId,
      directory: input.destinationDirectory,
      files: [
        {
          roomId: hall,
          roomLabel: '门厅',
          filePath: `${input.destinationDirectory}\\门厅-计算书.xlsx`,
          warnings: [],
          needsReview: false,
        },
      ],
    }
  }

  const pickGate = deferred()
  let pickCalls = 0
  const pickDirectory = async () => {
    pickCalls += 1
    if (pickCalls === 1) return pickGate.promise
    if (pickCalls === 2) return null
    if (pickCalls === 3) throw new Error('目录选择窗口不可用')
    throw new Error(`未预期的选择器调用：${pickCalls}`)
  }

  const { container } = await mountReady(t, api, { pickDirectory })
  const exportButton = () => buttonByText(container, '导出 1 间成功计算书')

  // 先走现有生成链路拿到一个可导出任务，导出表单才会出现。
  await click(checkbox(container, hall), '勾选门厅')
  await click(buttonByText(container, '生成所选房间计算书（1 间）'), '生成门厅计算书')
  await waitFor(() => startCalls.length === 1, '生成请求已发出')
  await waitFor(
    () => jobRegion(container)?.textContent.includes('全部成功') && !checkbox(container, hall).disabled,
    '生成完成并刷新状态',
  )
  await waitFor(() => exportButton() && byTestId(container, 'export-directory-pick'), '导出表单与选择按钮出现')
  assert.equal(byTestId(container, 'export-directory-pick').textContent, '选择文件夹…')

  // 手改目录仍然可用，并先写入一个旧目录，确认取消选择不会覆盖它。
  await typeInto(destInput(container), 'D:\\交回')
  assert.equal(exportButton().disabled, false)

  await click(byTestId(container, 'export-directory-pick'), '选择导出目录')
  await waitFor(() => pickCalls === 1, '选择器被调用')
  assert.equal(byTestId(container, 'export-directory-pick').textContent, '正在选择…')
  assert.equal(byTestId(container, 'export-directory-pick').disabled, true)
  assert.equal(destInput(container).disabled, true)
  assert.equal(exportButton().disabled, true)
  assert.equal(destInput(container).value, 'D:\\交回', '选择中的输入保持可见但锁定')

  await act(async () => {
    pickGate.resolve('  E:\\选择的新目录\\交回  ')
  })
  await waitFor(() => destInput(container).value === 'E:\\选择的新目录\\交回', '选择结果回填目录输入框')
  await waitFor(() => byTestId(container, 'export-directory-pick').disabled === false, '选择结束后解锁')
  assert.equal(byTestId(container, 'export-directory-pick').textContent, '选择文件夹…')
  assert.equal(destInput(container).disabled, false)
  assert.equal(exportButton().disabled, false)
  assert.equal(exportCalls.length, 0, '选择目录只回填，不自动触发导出')

  // 导出仍由用户点按钮发起，API 必须收到选择器填入的目录。
  await click(exportButton(), '导出到选择的目录')
  await waitFor(() => exportCalls.length === 1, '导出请求已发出')
  assert.deepEqual(exportCalls[0], { jobId: 'job-pick', destinationDirectory: 'E:\\选择的新目录\\交回' })
  await waitFor(() => byTestId(container, 'export-result'), '导出结果显示')
  assert.ok(byTestId(container, 'export-result').textContent.includes('E:\\选择的新目录\\交回'))

  // 取消选择（null）：保留当前目录与上次导出结果，不发起导出。
  await click(byTestId(container, 'export-directory-pick'), '再次选择导出目录')
  await waitFor(() => pickCalls === 2, '第二次调用选择器')
  await waitFor(() => byTestId(container, 'export-directory-pick').disabled === false, '取消后恢复可用')
  assert.equal(destInput(container).value, 'E:\\选择的新目录\\交回')
  assert.ok(byTestId(container, 'export-result'))
  assert.equal(exportCalls.length, 1)
  assert.equal(byTestId(container, 'export-directory-pick-error'), null)

  // 选择器抛错：可读 alert、输入值保留、上次导出结果不丢、仍可直接重试导出。
  await click(byTestId(container, 'export-directory-pick'), '第三次选择导出目录')
  await waitFor(() => pickCalls === 3, '第三次调用选择器')
  await waitFor(() => byTestId(container, 'export-directory-pick-error'), '显示选择器失败原因')
  const pickError = byTestId(container, 'export-directory-pick-error')
  assert.equal(pickError.getAttribute('role'), 'alert')
  assert.match(pickError.textContent, /无法打开文件夹选择窗口/)
  assert.match(pickError.textContent, /目录选择窗口不可用/)
  assert.match(pickError.textContent, /仍可直接填写绝对路径后导出/)
  assert.ok(pickError.id.length > 0)
  assert.ok((destInput(container).getAttribute('aria-describedby') ?? '').split(' ').includes(pickError.id))
  assert.equal(destInput(container).value, 'E:\\选择的新目录\\交回')
  assert.equal(destInput(container).disabled, false)
  assert.ok(byTestId(container, 'export-result'))
  assert.equal(exportCalls.length, 1)
  assert.equal(exportButton().disabled, false)

  // 手填修改目录：清掉选择器错误、作废旧导出结果；再次导出使用手填路径。
  await typeInto(destInput(container), 'E:\\手改目录\\交回')
  assert.equal(destInput(container).value, 'E:\\手改目录\\交回')
  assert.equal(byTestId(container, 'export-directory-pick-error'), null)
  assert.equal(byTestId(container, 'export-result'), null)
  assert.equal(destInput(container).getAttribute('aria-invalid'), 'false')
  await click(exportButton(), '按手填目录导出')
  await waitFor(() => exportCalls.length === 2, '第二次导出请求已发出')
  assert.deepEqual(exportCalls[1], { jobId: 'job-pick', destinationDirectory: 'E:\\手改目录\\交回' })
  await waitFor(() => byTestId(container, 'export-result'), '手填目录的导出结果显示')
  assert.ok(byTestId(container, 'export-result').textContent.includes('E:\\手改目录\\交回'))
})
