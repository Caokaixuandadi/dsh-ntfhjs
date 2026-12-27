// 08 结果与出书：同版本保留、换版清理、旧响应丢弃（竞态）。
// 只验证 ResultsPanel 对 WorkbenchApi 响应的处理；数据来自测试桩或 01 mock。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CUSTOM_ROOM_IDS,
  buttonByText,
  byTestId,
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
const DEST = 'D:\\交回'

function checkbox(container, roomId) {
  const row = summaryRow(container, roomId)
  return row ? row.querySelector('input[type="checkbox"]') : null
}

test('08 同版本手动刷新：保留筛选/排序/勾选，不重新读取房间状态', async (t) => {
  const api = createMockWorkbenchApi()
  let stateCalls = 0
  api.getSummary = async () => ({ status: 'ready', table: customTable() })
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => {
    stateCalls += 1
    return customStates(fingerprint)
  }
  const { container } = await mountResults(t, api)
  await waitFor(
    () => summaryRowIds(container).length === 4 && checkbox(container, hall) && !checkbox(container, hall).disabled,
    '初始简略表与房间状态就绪',
  )
  assert.equal(stateCalls, 1)

  // 勾选两间（门厅已有当前计算书、会议室待生成），再筛选+排序。
  await click(checkbox(container, hall), '勾选门厅')
  await click(checkbox(container, meeting), '勾选会议室')
  await typeInto(container.querySelector('input[type="search"]'), '一层')
  assert.deepEqual(summaryRowIds(container), [hall, meeting, lobby])
  await click(container.querySelector('button.ntfhjs-sort[aria-label^="按「面积（m²）」排序"]'), '按面积排序')
  assert.deepEqual(summaryRowIds(container), [meeting, hall, lobby])
  assert.match(byTestId(container, 'summary-status-line').textContent, /共 4 个房间 · 筛选后 3 个 · 已按「面积」升序/)
  assert.match(container.textContent, /已选 2 间/)
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)

  // 手动刷新：期间保留旧表与忙碌提示；返回的是同指纹、同来源、同修改时间的新对象。
  const gate = deferred()
  api.getSummary = () => gate.promise
  await click(buttonByText(container, '刷新简略表'), '刷新简略表')
  assert.equal(buttonByText(container, '正在刷新简略表…').disabled, true)
  assert.equal(container.querySelector('input[type="search"]').value, '一层', '刷新中不应丢失筛选输入')
  assert.deepEqual(summaryRowIds(container), [meeting, hall, lobby], '刷新中旧表仍然可见')

  gate.resolve({ status: 'ready', table: customTable() })
  await flush()
  await waitFor(() => buttonByText(container, '刷新简略表'), '刷新结束')

  assert.equal(stateCalls, 1, '同版本刷新不应重新读取房间状态')
  assert.equal(container.querySelector('input[type="search"]').value, '一层', '同版本刷新保留筛选')
  assert.deepEqual(summaryRowIds(container), [meeting, hall, lobby], '同版本刷新保留排序')
  assert.match(byTestId(container, 'summary-status-line').textContent, /共 4 个房间 · 筛选后 3 个 · 已按「面积」升序/)
  assert.match(container.textContent, /已选 2 间/, '同版本刷新保留已选')
  assert.equal(checkbox(container, hall).checked, true)
  assert.equal(checkbox(container, meeting).checked, true)
  assert.equal(buttonByText(container, '刷新简略表').disabled, false)
})

test('08 简略表换版：清空筛选/排序/勾选/任务/导出回执，重读新版本状态，并保留导出目录', async (t) => {
  const api = createMockWorkbenchApi()
  const stateCalls = []
  const startCalls = []
  const pollCalls = []
  const exportCalls = []
  const jobById = new Map()
  let jobSeq = 0
  let current = customTable()

  api.getSummary = async () => ({ status: 'ready', table: current })
  api.getRoomSheetStates = async (_projectId, roomIds, fingerprint) => {
    stateCalls.push({ fingerprint, roomIds: [...roomIds] })
    return customStates(fingerprint)
  }
  api.startRoomSheets = async (input) => {
    startCalls.push(input)
    const jobId = `race-job-${++jobSeq}`
    jobById.set(jobId, {
      jobId,
      projectId: input.projectId,
      summaryFingerprint: input.summaryFingerprint,
      status: 'completed',
      items: input.roomIds.map((roomId) => ({
        roomId,
        roomLabel: roomId === hall ? '门厅' : '会议室',
        status: 'succeeded',
        filePath: `D:\\测试工程\\交回\\${roomId}.xlsx`,
      })),
      startedAt: '2026-12-27T02:00:00.000Z',
      finishedAt: '2026-12-27T02:01:00.000Z',
    })
    return { jobId }
  }
  api.getRoomSheetJob = async (jobId) => {
    pollCalls.push(jobId)
    return jobById.get(jobId)
  }
  api.exportRoomSheets = async (input) => {
    exportCalls.push(input)
    const items = jobById.get(input.jobId).items.filter((item) => item.status === 'succeeded')
    return {
      jobId: input.jobId,
      directory: input.destinationDirectory,
      files: items.map((item) => ({
        roomId: item.roomId,
        roomLabel: item.roomLabel,
        filePath: `${input.destinationDirectory}\\${item.roomLabel}-计算书.xlsx`,
      })),
    }
  }
  api.openFile = async (input) => ({ opened: true, path: input.path })

  const { container } = await mountResults(t, api)
  await waitFor(
    () => summaryRowIds(container).length === 4 && checkbox(container, hall) && !checkbox(container, hall).disabled,
    '初始简略表与房间状态就绪',
  )
  assert.equal(stateCalls.length, 1)

  // 勾选两间，再加筛选+排序：这些都属于“当前简略表上的派生状态”。
  await click(checkbox(container, hall), '勾选门厅')
  await click(checkbox(container, meeting), '勾选会议室')
  assert.match(container.textContent, /已选 2 间/)
  await typeInto(container.querySelector('input[type="search"]'), '一层')
  await click(container.querySelector('button.ntfhjs-sort[aria-label^="按「面积（m²）」排序"]'), '按面积排序')
  assert.deepEqual(summaryRowIds(container), [meeting, hall, lobby])
  assert.match(byTestId(container, 'summary-status-line').textContent, /共 4 个房间 · 筛选后 3 个 · 已按「面积」升序/)

  // 生成一个已完成的任务，使任务卡片与导出表单都出现在页面上。
  await click(buttonByText(container, '生成所选房间计算书（2 间）'), '生成所选房间')
  await waitFor(
    () => container.textContent.includes('生成任务已完成：全部 2 间房间的计算书已成功生成。'),
    '任务完成',
  )
  await waitFor(() => buttonByText(container, '导出 2 间成功计算书'), '导出表单出现')
  await waitFor(
    () => checkbox(container, hall) && !checkbox(container, hall).disabled,
    '任务结束后的状态刷新完成',
  )
  assert.equal(pollCalls.length, 1)

  // 填导出目录并导出 → 再打开其中一个导出文件（产生打开回执）。
  await typeInto(container.querySelector('form input'), DEST)
  assert.equal(buttonByText(container, '导出 2 间成功计算书').disabled, false)
  await click(buttonByText(container, '导出 2 间成功计算书'), '导出')
  await waitFor(() => byTestId(container, 'export-result'), '导出结果显示')
  assert.equal(exportCalls.length, 1)
  assert.equal(exportCalls[0].destinationDirectory, DEST)
  await waitFor(() => byTestId(container, 'export-file'), '导出文件清单')
  await click(byTestId(container, 'export-file').querySelector('button'), '打开导出文件')
  await waitFor(
    () => container.textContent.includes(`已打开「门厅」的计算书：${DEST}\\门厅-计算书.xlsx`),
    '打开导出文件回执',
  )

  const beforeStateCalls = stateCalls.length
  assert.equal(beforeStateCalls, 2, '初次读取 + 任务结束后的静默刷新各一次')

  // 换版（新指纹）：清理所有派生状态，重新读取 v2 的房间状态。
  current = customTable({ fingerprint: 'custom-fp-v2' })
  await click(buttonByText(container, '刷新简略表'), '刷新简略表（v2）')
  await waitFor(
    () => stateCalls.length === beforeStateCalls + 1 && stateCalls.at(-1).fingerprint === 'custom-fp-v2',
    'v2 状态请求',
  )
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, 'v2 状态就绪')

  assert.equal(container.querySelector('input[type="search"]').value, '', '换版后筛选被清空')
  const status = byTestId(container, 'summary-status-line').textContent
  assert.match(status, /共 4 个房间/)
  assert.equal(status.includes('筛选后'), false, '换版后不再显示旧筛选反馈')
  assert.equal(status.includes('已按「面积」'), false, '换版后不再显示旧排序反馈')
  assert.match(status, /未排序/)
  assert.deepEqual(summaryRowIds(container), [hall, meeting, office, lobby], '换版后按源表行序显示')
  assert.equal(checkbox(container, hall).checked, false, '换版后旧勾选被清空')
  assert.equal(checkbox(container, meeting).checked, false)
  assert.match(container.textContent, /已选 0 间/)
  assert.equal(container.querySelector('[aria-label="房间计算书生成任务"]'), null, '换版后旧任务卡片消失')
  assert.equal(byTestId(container, 'export-result'), null, '换版后旧导出结果消失')
  assert.equal(container.querySelector('form'), null, '没有可导出任务时不显示导出表单')
  assert.equal(container.textContent.includes('已打开「门厅」的计算书'), false, '换版后打开回执被清空')
  assert.equal(container.textContent.includes('生成任务已完成'), false)
  assert.equal(byTestId(container, 'summary-changed-notice'), null, '普通换版刷新不应出现 SUMMARY_CHANGED 说明')
  // 旧任务已停止轮询：稍等片刻不应再产生 getRoomSheetJob 请求。
  await flush(120)
  assert.equal(pollCalls.length, 1)

  // 新版本上重新生成：导出目录仍保留（不因换版被清空），无需再次填写。
  await click(checkbox(container, hall), 'v2 勾选门厅')
  await click(buttonByText(container, '生成所选房间计算书（1 间）'), 'v2 生成')
  await waitFor(
    () => container.textContent.includes('生成任务已完成：全部 1 间房间的计算书已成功生成。'),
    'v2 任务完成',
  )
  await waitFor(() => buttonByText(container, '导出 1 间成功计算书'), 'v2 导出表单出现')
  assert.equal(container.querySelector('form input').value, DEST, '换版后导出目录仍保留')
  assert.equal(buttonByText(container, '导出 1 间成功计算书').disabled, false, '保留的目录仍是有效的绝对路径')
  assert.equal(startCalls.at(-1).summaryFingerprint, 'custom-fp-v2')
  assert.deepEqual(startCalls.at(-1).roomIds, [hall])
  assert.equal(exportCalls.length, 1, '换版清掉导出结果不等于自动再次导出')
})

test('08 同指纹的源表元数据变化（modifiedAt 或 file）也按换版清理派生状态并重读状态', async (t) => {
  const api = createMockWorkbenchApi()
  let current = customTable()
  const stateCalls = []
  api.getSummary = async () => ({ status: 'ready', table: current })
  api.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => {
    stateCalls.push(fingerprint)
    return customStates(fingerprint)
  }
  const { container } = await mountResults(t, api)
  await waitFor(
    () => stateCalls.length === 1 && checkbox(container, hall) && !checkbox(container, hall).disabled,
    '初始就绪',
  )
  await click(checkbox(container, hall), '勾选门厅')
  await typeInto(container.querySelector('input[type="search"]'), '二层')
  assert.deepEqual(summaryRowIds(container), [office])

  // 只有 modifiedAt 变了：旧对象里的筛选/勾选必须清掉，状态也要重新读。
  current = customTable({
    source: { file: 'D:\\测试工程\\简略表.xlsx', modifiedAt: '2026-12-27T03:30:00.000Z' },
  })
  await click(buttonByText(container, '刷新简略表'), '刷新（modifiedAt 变化）')
  await waitFor(
    () => stateCalls.length === 2 && stateCalls[1] === 'custom-fp-v1',
    'modifiedAt 变化后重读状态',
  )
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, '状态重新就绪')
  assert.equal(container.querySelector('input[type="search"]').value, '', 'modifiedAt 变化后筛选被清空')
  assert.deepEqual(summaryRowIds(container), [hall, meeting, office, lobby])
  assert.equal(checkbox(container, hall).checked, false, 'modifiedAt 变化后旧勾选被清空')
  assert.match(container.textContent, /已选 0 间/)

  // 再勾选并筛选，然后只改 source.file（指纹、modifiedAt 都不变）→ 同样按换版处理。
  await click(checkbox(container, hall), '再次勾选门厅')
  await typeInto(container.querySelector('input[type="search"]'), '一层')
  assert.deepEqual(summaryRowIds(container), [hall, meeting, lobby])
  current = customTable({
    source: { file: 'D:\\测试工程\\简略表-副本.xlsx', modifiedAt: '2026-12-27T03:30:00.000Z' },
  })
  await click(buttonByText(container, '刷新简略表'), '刷新（source.file 变化）')
  await waitFor(() => stateCalls.length === 3, 'source.file 变化后重读状态')
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, '状态再次就绪')
  assert.equal(container.querySelector('input[type="search"]').value, '', 'source.file 变化后筛选被清空')
  assert.deepEqual(summaryRowIds(container), [hall, meeting, office, lobby])
  assert.equal(checkbox(container, hall).checked, false, 'source.file 变化后旧勾选被清空')
})

test('08 切换工程：旧工程的简略表刷新、在途任务与迟到响应都不会污染新工程', async (t) => {
  const api = createMockWorkbenchApi()
  const summaryGates = []
  const stateGates = []
  const jobGates = []
  api.getSummary = (projectId) => {
    const gate = deferred()
    summaryGates.push({ projectId, gate })
    return gate.promise
  }
  api.getRoomSheetStates = (projectId, roomIds, fingerprint) => {
    const gate = deferred()
    stateGates.push({ projectId, roomIds: [...roomIds], fingerprint, gate })
    return gate.promise
  }
  api.getRoomSheetJob = (jobId) => {
    const gate = deferred()
    jobGates.push({ jobId, gate })
    return gate.promise
  }
  const startInputs = []
  api.startRoomSheets = async (input) => {
    startInputs.push(input)
    return { jobId: 'project-a-job' }
  }

  const { container, rerender } = await mountResults(t, api)
  assert.equal(summaryGates.length, 1)
  assert.equal(summaryGates[0].projectId, 'mock-project-ready')
  summaryGates[0].gate.resolve({ status: 'ready', table: customTable() })
  await flush()
  await waitFor(() => stateGates.length === 1, 'A 状态请求')
  assert.equal(stateGates[0].projectId, 'mock-project-ready')
  stateGates[0].gate.resolve(customStates('custom-fp-v1'))
  await flush()
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, 'A 就绪')

  // A 的手动刷新在途，同时已勾选并生成（任务轮询在途）。
  await click(buttonByText(container, '刷新简略表'), 'A 手动刷新')
  assert.equal(summaryGates.length, 2)
  await click(checkbox(container, hall), '勾选 A 门厅')
  await click(buttonByText(container, '生成所选房间计算书（1 间）'), 'A 生成')
  await waitFor(() => jobGates.length === 1, 'A 轮询请求已发出')
  assert.equal(startInputs.length, 1)
  assert.match(container.textContent, /任务 project-a-job/)

  // 切换到 B：旧工程的状态立即清空，并只向 B 发新的简略表请求。
  await rerender({ projectId: 'project-b' })
  assert.equal(summaryGates.length, 3)
  assert.equal(summaryGates[2].projectId, 'project-b')
  assert.match(container.textContent, /正在读取简略表…/)
  assert.equal(summaryRowIds(container).length, 0)
  assert.equal(container.textContent.includes('project-a-job'), false)
  assert.equal(container.querySelector('[aria-label="房间计算书生成任务"]'), null)

  // 旧工程迟到的刷新结果、旧任务轮询结果都不得落到新工程界面。
  summaryGates[1].gate.resolve({ status: 'ready', table: customTable() })
  jobGates[0].gate.resolve({
    jobId: 'project-a-job',
    projectId: 'mock-project-ready',
    summaryFingerprint: 'custom-fp-v1',
    status: 'completed',
    items: [{ roomId: hall, roomLabel: '门厅', status: 'succeeded', filePath: 'D:\\测试工程\\交回\\门厅-计算书.xlsx' }],
    startedAt: '2026-12-27T02:00:00.000Z',
  })
  await flush()
  assert.match(container.textContent, /正在读取简略表…/, '旧工程迟到响应后 B 仍应保持读取中')
  assert.equal(summaryRowIds(container).length, 0)
  assert.equal(stateGates.length, 1, '旧工程的迟到简略表不应触发新状态请求')
  assert.equal(container.querySelector('[aria-label="房间计算书生成任务"]'), null)

  // B 的简略表返回 → 只为 B 读取房间状态 → 展示 B。
  summaryGates[2].gate.resolve({ status: 'ready', table: customTable({ fingerprint: 'project-b-fp' }) })
  await flush()
  await waitFor(() => stateGates.length === 2, 'B 状态请求')
  assert.equal(stateGates[1].projectId, 'project-b')
  assert.equal(stateGates[1].fingerprint, 'project-b-fp')
  stateGates[1].gate.resolve(customStates('project-b-fp'))
  await flush()
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, 'B 就绪')
  assert.equal(summaryRowIds(container).length, 4)
  assert.match(container.textContent, /已选 0 间/)
  // 旧 A 任务的定时轮询已经停止：稍后不应再有新的 getRoomSheetJob 请求。
  await flush(150)
  assert.equal(jobGates.length, 1)
})

test('08 切换接口实例（api 引用变化）：旧实例的迟到简略表响应不覆盖新实例', async (t) => {
  const gates1 = []
  const gates2 = []
  const api1 = createMockWorkbenchApi()
  const api2 = createMockWorkbenchApi()
  api1.getSummary = () => {
    const gate = deferred()
    gates1.push(gate)
    return gate.promise
  }
  api2.getSummary = () => {
    const gate = deferred()
    gates2.push(gate)
    return gate.promise
  }
  api2.getRoomSheetStates = async (_projectId, _roomIds, fingerprint) => customStates(fingerprint)

  const { container, rerender } = await mountResults(t, api1)
  assert.equal(gates1.length, 1)
  await rerender({ api: api2 })
  assert.equal(gates2.length, 1)
  assert.match(container.textContent, /正在读取简略表…/)

  gates1[0].resolve({ status: 'ready', table: customTable() })
  await flush()
  assert.equal(summaryRowIds(container).length, 0, '旧 api 实例的迟到响应必须被丢弃')
  assert.match(container.textContent, /正在读取简略表…/)

  gates2[0].resolve({ status: 'ready', table: customTable({ fingerprint: 'api-two-fp' }) })
  await flush()
  await waitFor(() => summaryRowIds(container).length === 4, '新实例简略表就绪')
  await waitFor(() => checkbox(container, hall) && !checkbox(container, hall).disabled, '新实例房间状态就绪')
  assert.equal(container.textContent.includes('读取简略表失败'), false)
})

test('08 房间状态竞态：旧版本、旧请求的迟到响应不覆盖新状态', async (t) => {
  const api = createMockWorkbenchApi()
  const stateGates = []
  const current = { value: customTable() }
  api.getSummary = async () => ({ status: 'ready', table: current.value })
  api.getRoomSheetStates = (_projectId, roomIds, fingerprint) => {
    const gate = deferred()
    stateGates.push({ fingerprint, roomIds: [...roomIds], gate })
    return gate.promise
  }
  const { container } = await mountResults(t, api)
  await waitFor(() => stateGates.length === 1, '初次状态请求')
  assert.equal(stateGates[0].fingerprint, 'custom-fp-v1')
  assert.match(container.textContent, /正在读取各房间的计算书现状…/)
  // 简略表已就绪：表头/单行复选框出现在“可访问语义”所在的位置，但状态未回来前不可勾选。
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(roomSheetRow(container, hall), null)

  // 等待中刷新简略表（新版本）：v1 状态请求仍在途也要立即失效，并为 v2 重新读取。
  current.value = customTable({ fingerprint: 'custom-fp-v2' })
  await click(buttonByText(container, '刷新简略表'), '刷新简略表到 v2')
  await waitFor(() => stateGates.length === 2, 'v2 状态请求')
  assert.equal(stateGates[1].fingerprint, 'custom-fp-v2')
  // 旧 v1 状态先回：必须忽略，界面仍是读取中。
  stateGates[0].gate.resolve(customStates('custom-fp-v1'))
  await flush()
  assert.equal(roomSheetRow(container, hall), null, '旧请求的迟到响应不能填上新状态')
  assert.match(container.textContent, /正在读取各房间的计算书现状…/)

  // v2 状态回：门厅在新版下不可用，不能勾选；其余照常。
  const v2States = customStates('custom-fp-v2').map((state) =>
    state.roomId === hall ? { roomId: hall, state: 'unavailable', reason: '新版下门厅不可用（测试）' } : state,
  )
  stateGates[1].gate.resolve(v2States)
  await flush()
  await waitFor(() => roomSheetRow(container, hall), 'v2 状态落地')
  assert.match(roomSheetRow(container, hall).textContent, /不可用/)
  assert.match(roomSheetRow(container, hall).textContent, /新版下门厅不可用（测试）/)
  assert.equal(checkbox(container, hall).disabled, true)
  assert.equal(checkbox(container, meeting).disabled, false)
  assert.equal(container.textContent.includes('读取房间计算书状态失败'), false)

  // 再考一次：手动刷新状态在途时换版到 v3，旧 v2 刷新迟到也不能落到 v3。
  await click(buttonByText(container, '刷新状态'), '刷新状态（v2 在途）')
  await waitFor(() => stateGates.length === 3, 'v2 状态请求在途')
  assert.equal(stateGates[2].fingerprint, 'custom-fp-v2')
  current.value = customTable({ fingerprint: 'custom-fp-v3' })
  await click(buttonByText(container, '刷新简略表'), '刷新简略表到 v3')
  await waitFor(() => stateGates.length === 4, 'v3 状态请求')
  assert.equal(stateGates[3].fingerprint, 'custom-fp-v3')
  // 旧版本 v2 状态先回：忽略（界面仍在等 v3 的状态）。
  stateGates[2].gate.resolve(customStates('custom-fp-v2'))
  await flush()
  assert.equal(roomSheetRow(container, hall), null, '旧版本状态响应不能落到新版本上')
  assert.match(container.textContent, /正在读取各房间的计算书现状…/)
  // v3 状态回：状态落地，门厅恢复可用（当前版本）。
  stateGates[3].gate.resolve(customStates('custom-fp-v3'))
  await flush()
  await waitFor(() => roomSheetRow(container, hall), 'v3 状态落地')
  assert.match(roomSheetRow(container, hall).textContent, /已有计算书，可复用/)
  assert.equal(checkbox(container, hall).disabled, false)
  assert.equal(checkbox(container, meeting).disabled, false)
  assert.equal(container.textContent.includes('读取房间计算书状态失败'), false)
})
