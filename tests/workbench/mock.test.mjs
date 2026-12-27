import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createMockWorkbenchApi,
  MOCK_API_NOTICE,
  MOCK_JOB_IDS,
  MOCK_PROJECT_IDS,
  MOCK_ROOM_IDS,
  MOCK_SHEET_REVIEW_WARNINGS,
  MOCK_SUMMARY_FINGERPRINT,
} from '../../dist/workbench/esm/mock/index.js'
import { WORKBENCH_API_METHODS } from '../../dist/workbench/esm/contracts/index.js'

const isWorkbenchError = (code) => (error) => error?.code === code && error?.name === 'WorkbenchError'

test('模拟适配器显式标注 mode=notice，并实现完整 API 形状', () => {
  const api = createMockWorkbenchApi()
  assert.equal(api.mode, 'mock')
  assert.match(api.notice, /模拟/)
  assert.match(MOCK_API_NOTICE, /不会读取或写入本机文件/)
  for (const method of [...WORKBENCH_API_METHODS, 'mode']) assert.ok(method in api, `缺少 ${method}`)
  for (const method of WORKBENCH_API_METHODS) assert.equal(typeof api[method], 'function')
  assert.deepEqual(api.fixtureJobIds, MOCK_JOB_IDS)
})

test('模拟工程覆盖五种阶段状态、缺失/无效简略表，并且空值不等于 0', async () => {
  const api = createMockWorkbenchApi()
  const projects = await api.listProjects()
  assert.equal(projects.length, 3)
  assert.equal(projects.filter((item) => item.name.includes('模拟')).length, 3)
  const statuses = new Set()
  for (const project of projects) {
    const view = await api.getProgress(project.id)
    assert.equal(view.projectId, project.id)
    assert.equal(view.stages.length, 8)
    for (const stage of view.stages) statuses.add(stage.status)
  }
  assert.deepEqual([...statuses].sort(), ['blocked', 'completed', 'in_progress', 'not_started', 'waiting_user'])

  const ready = await api.getSummary(MOCK_PROJECT_IDS.ready)
  assert.equal(ready.status, 'ready')
  assert.equal(ready.table.fingerprint, MOCK_SUMMARY_FINGERPRINT)
  assert.equal(ready.table.rows.length, 4)
  const meeting = ready.table.rows.find((row) => row.roomId === MOCK_ROOM_IDS.meeting)
  assert.equal(meeting.values.heatingLoad, null)
  assert.notEqual(meeting.values.heatingLoad, 0)
  assert.equal(ready.table.totals.heatingLoad, null)
  assert.equal(ready.table.totals.area, 215.1)

  assert.equal((await api.getSummary(MOCK_PROJECT_IDS.missing)).status, 'missing')
  const invalid = await api.getSummary(MOCK_PROJECT_IDS.invalid)
  assert.equal(invalid.status, 'invalid')
  assert.match(invalid.reason, /房间名称/)
})

test('房间计算书状态按去重后的顺序返回，并校验指纹与房间', async () => {
  const api = createMockWorkbenchApi()
  const ids = [MOCK_ROOM_IDS.meeting, MOCK_ROOM_IDS.lobby, MOCK_ROOM_IDS.meeting, MOCK_ROOM_IDS.office, MOCK_ROOM_IDS.equipment]
  const states = await api.getRoomSheetStates(MOCK_PROJECT_IDS.ready, ids, MOCK_SUMMARY_FINGERPRINT)
  assert.deepEqual(states.map((item) => item.roomId), [...new Set(ids)])
  assert.deepEqual(states.map((item) => item.state), ['needs_generation', 'current', 'stale', 'unavailable'])
  await assert.rejects(api.getRoomSheetStates(MOCK_PROJECT_IDS.ready, [MOCK_ROOM_IDS.lobby], 'wrong-fp'), isWorkbenchError('SUMMARY_CHANGED'))
  await assert.rejects(api.getRoomSheetStates(MOCK_PROJECT_IDS.missing, [MOCK_ROOM_IDS.lobby], MOCK_SUMMARY_FINGERPRINT), isWorkbenchError('SUMMARY_MISSING'))
  await assert.rejects(api.getRoomSheetStates(MOCK_PROJECT_IDS.invalid, [MOCK_ROOM_IDS.lobby], MOCK_SUMMARY_FINGERPRINT), isWorkbenchError('SUMMARY_INVALID'))
  await assert.rejects(api.getRoomSheetStates(MOCK_PROJECT_IDS.ready, ['not-a-room'], MOCK_SUMMARY_FINGERPRINT), isWorkbenchError('INVALID_INPUT'))
})

test('静态任务覆盖全部成功、部分失败、失败、进行中四种状态', async () => {
  const api = createMockWorkbenchApi()
  const success = await api.getRoomSheetJob(MOCK_JOB_IDS.allSuccess)
  assert.equal(success.status, 'completed')
  assert.ok(success.items.length >= 2)
  assert.ok(success.items.every((item) => item.status === 'succeeded' && typeof item.filePath === 'string'))
  const partial = await api.getRoomSheetJob(MOCK_JOB_IDS.partialFailure)
  assert.equal(partial.status, 'completed_with_errors')
  assert.ok(partial.items.some((item) => item.status === 'failed' && item.message))
  assert.ok(partial.items.some((item) => item.status === 'succeeded'))
  const failed = await api.getRoomSheetJob(MOCK_JOB_IDS.failed)
  assert.equal(failed.status, 'failed')
  assert.ok(failed.items.every((item) => item.status === 'failed'))
  const running = await api.getRoomSheetJob(MOCK_JOB_IDS.running)
  assert.equal(running.status, 'running')
  assert.equal(running.finishedAt, undefined)
  await assert.rejects(api.getRoomSheetJob('missing-job'), isWorkbenchError('JOB_NOT_FOUND'))
})

test('模拟生成只改内存：成功、部分失败、失败、进行中四种结局', async () => {
  const all = createMockWorkbenchApi({ jobOutcome: 'all_success' })
  const rooms = [MOCK_ROOM_IDS.lobby, MOCK_ROOM_IDS.meeting, MOCK_ROOM_IDS.office]
  const started = await all.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: [MOCK_ROOM_IDS.lobby, MOCK_ROOM_IDS.meeting, MOCK_ROOM_IDS.lobby], summaryFingerprint: MOCK_SUMMARY_FINGERPRINT })
  const job = await all.getRoomSheetJob(started.jobId)
  assert.equal(job.status, 'completed')
  assert.deepEqual(job.items.map((item) => item.roomId), [MOCK_ROOM_IDS.lobby, MOCK_ROOM_IDS.meeting])
  assert.ok(job.items.every((item) => item.status === 'succeeded'))
  assert.ok(job.items.every((item) => item.filePath.startsWith('C:\\ntfhjs-workbench-MOCK\\')))
  const exported = await all.exportRoomSheets({ jobId: job.jobId, destinationDirectory: 'C:\\mock-export\\dest\\' })
  assert.equal(exported.jobId, job.jobId)
  assert.equal(exported.files.length, 2)
  assert.ok(exported.files.every((item) => item.filePath.startsWith('C:\\mock-export\\dest\\') && item.filePath.endsWith('.xlsx')))
  assert.match(exported.directory, /mock-export/)
  await assert.rejects(all.exportRoomSheets({ jobId: job.jobId, destinationDirectory: 'relative/path' }), isWorkbenchError('INVALID_INPUT'))
  await assert.rejects(all.exportRoomSheets({ jobId: 'missing', destinationDirectory: 'C:\\out' }), isWorkbenchError('JOB_NOT_FOUND'))
  await assert.rejects(all.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: [], summaryFingerprint: MOCK_SUMMARY_FINGERPRINT }), isWorkbenchError('INVALID_INPUT'))

  const partial = createMockWorkbenchApi({ jobOutcome: 'partial_failure' })
  const ref = await partial.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: rooms, summaryFingerprint: MOCK_SUMMARY_FINGERPRINT })
  const partialJob = await partial.getRoomSheetJob(ref.jobId)
  assert.equal(partialJob.status, 'completed_with_errors')
  assert.equal(partialJob.items[1].status, 'failed')
  assert.equal(partialJob.items.filter((item) => item.status === 'succeeded').length, 2)
  await assert.rejects(partial.exportRoomSheets({ jobId: ref.jobId, roomIds: [MOCK_ROOM_IDS.meeting], destinationDirectory: 'C:\\out' }), isWorkbenchError('SHEET_GENERATION_FAILED'))
  const onlyGood = await partial.exportRoomSheets({ jobId: ref.jobId, roomIds: [MOCK_ROOM_IDS.lobby], destinationDirectory: 'C:\\out' })
  assert.deepEqual(onlyGood.files.map((item) => item.roomId), [MOCK_ROOM_IDS.lobby])

  const failed = createMockWorkbenchApi({ jobOutcome: 'failed' })
  const failedRef = await failed.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: [MOCK_ROOM_IDS.lobby], summaryFingerprint: MOCK_SUMMARY_FINGERPRINT })
  assert.equal((await failed.getRoomSheetJob(failedRef.jobId)).status, 'failed')
  await assert.rejects(failed.exportRoomSheets({ jobId: failedRef.jobId, destinationDirectory: 'C:\\out' }), isWorkbenchError('SHEET_GENERATION_FAILED'))

  const running = createMockWorkbenchApi({ jobOutcome: 'running' })
  const runRef = await running.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: rooms, summaryFingerprint: MOCK_SUMMARY_FINGERPRINT })
  const runJob = await running.getRoomSheetJob(runRef.jobId)
  assert.equal(runJob.status, 'running')
  assert.deepEqual(runJob.items.map((item) => item.status), ['running', 'queued', 'queued'])
  await assert.rejects(running.exportRoomSheets({ jobId: runRef.jobId, destinationDirectory: 'C:\\out' }), isWorkbenchError('SHEET_GENERATION_FAILED'))
  await assert.rejects(all.startRoomSheets({ projectId: MOCK_PROJECT_IDS.ready, roomIds: [MOCK_ROOM_IDS.lobby], summaryFingerprint: 'wrong' }), isWorkbenchError('SUMMARY_CHANGED'))
})

test('新工程校验绝对目录和冲突；空场景没有伪造工程', async () => {
  const api = createMockWorkbenchApi()
  const record = await api.createProject({ name: '  新工程（模拟）  ', directory: 'D:\\新建工程-模拟' })
  assert.match(record.id, /^mock-created/)
  assert.equal(record.name, '新工程（模拟）')
  assert.equal((await api.getProject(record.id)).directory, 'D:\\新建工程-模拟')
  assert.equal((await api.listProjects()).length, 4)
  const view = await api.getProgress(record.id)
  assert.ok(view.stages.every((stage) => stage.status === 'not_started'))
  assert.equal(view.currentStageId, 'project_prep')
  assert.equal((await api.getSummary(record.id)).status, 'missing')
  await assert.rejects(api.createProject({ name: '新工程（模拟）', directory: 'D:\\other' }), isWorkbenchError('PROJECT_NAME_CONFLICT'))
  await assert.rejects(api.createProject({ name: '另一个名称', directory: 'D:/新建工程-模拟/' }), isWorkbenchError('DIRECTORY_ALREADY_BOUND'))
  await assert.rejects(api.createProject({ name: '相对路径', directory: 'relative\\dir' }), isWorkbenchError('INVALID_INPUT'))
  await assert.rejects(api.createProject({ name: '', directory: 'D:\\x' }), isWorkbenchError('INVALID_INPUT'))
  const empty = createMockWorkbenchApi({ scenario: 'empty' })
  assert.deepEqual(await empty.listProjects(), [])
  await assert.rejects(api.getProject('nope'), isWorkbenchError('PROJECT_NOT_FOUND'))
})

test('阶段进展只能以 user 来源手工确认，来源为 agent 时被拒绝', async () => {
  const api = createMockWorkbenchApi()
  const progress = await api.getProgress(MOCK_PROJECT_IDS.missing)
  const prompt = await api.getPrompt(MOCK_PROJECT_IDS.missing, 'room_selection')
  assert.equal(prompt.stageId, 'room_selection')
  assert.equal(typeof prompt.title, 'string')
  assert.equal(typeof prompt.text, 'string')
  await assert.rejects(api.getPrompt(MOCK_PROJECT_IDS.missing, 'not_a_stage'), isWorkbenchError('INVALID_INPUT'))
  const updated = await api.reportStage({
    projectId: MOCK_PROJECT_IDS.missing,
    stageId: 'envelope_params',
    status: 'completed',
    note: '用户核对完了（模拟）',
    source: 'user',
    artifacts: [{ path: 'X:\\verified-by-user.xlsx', label: '用户手工填写', verified: true }],
  })
  assert.equal(updated.stages[3].status, 'completed')
  assert.equal(updated.stages[3].source, 'user')
  assert.equal(updated.currentStageId, 'envelope_compliance')
  assert.equal(updated.stages[3].artifacts[0].verified, false)
  await assert.rejects(api.reportStage({ projectId: MOCK_PROJECT_IDS.missing, stageId: 'internal_gains', status: 'in_progress', source: 'agent' }), isWorkbenchError('INVALID_INPUT'))
  await assert.rejects(api.reportStage({ projectId: MOCK_PROJECT_IDS.missing, stageId: 'bad', status: 'completed', source: 'user' }), isWorkbenchError('INVALID_INPUT'))
  await assert.rejects(api.reportStage({ projectId: MOCK_PROJECT_IDS.missing, stageId: 'internal_gains', status: 'weird', source: 'user' }), isWorkbenchError('INVALID_INPUT'))
  await assert.rejects(api.openFile({ projectId: MOCK_PROJECT_IDS.ready, path: 'C:\\any.xlsx' }), isWorkbenchError('FILE_OPEN_UNAVAILABLE'))
})

test('模拟口径夹具：已有带警告记录、强制重生成仍警告、修复后无警告三种情况', async () => {
  const base = {
    projectId: MOCK_PROJECT_IDS.ready,
    roomIds: [MOCK_ROOM_IDS.lobby],
    summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
  }
  assert.equal(MOCK_SHEET_REVIEW_WARNINGS.length, 8)
  assert.equal(new Set(MOCK_SHEET_REVIEW_WARNINGS.map((warning) => warning.code)).size, 8)
  assert.equal(MOCK_SHEET_REVIEW_WARNINGS.every((warning) => warning.message && warning.code && warning.source), true)
  assert.ok(MOCK_SHEET_REVIEW_WARNINGS.some((warning) => warning.source === 'record'))

  // 默认 clean 场景保持旧夹具形状：current 没有 warnings/needsReview。
  const cleanApi = createMockWorkbenchApi()
  const [cleanState] = await cleanApi.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint)
  assert.equal(cleanState.state, 'current')
  assert.equal('warnings' in cleanState, false)
  assert.equal('needsReview' in cleanState, false)

  // 情况 1+2：已有带 8 条警告的记录；强制重生成仍输出警告，状态/任务/导出都保持待核对。
  const persistent = createMockWorkbenchApi({ sheetReview: 'warn_persists', jobOutcome: 'all_success' })
  assert.equal(persistent.sheetReview, 'warn_persists')
  const [warnedState] = await persistent.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint)
  assert.equal(warnedState.state, 'current')
  assert.equal(warnedState.needsReview, true)
  assert.deepEqual(warnedState.warnings, MOCK_SHEET_REVIEW_WARNINGS)
  // 不传 regenerate：仍待核对（旧记录没有变干净）。
  const plainRef = await persistent.startRoomSheets(base)
  const plainJob = await persistent.getRoomSheetJob(plainRef.jobId)
  assert.equal(plainJob.status, 'completed')
  assert.equal(plainJob.items[0].status, 'succeeded')
  assert.equal(plainJob.items[0].needsReview, true)
  assert.deepEqual(plainJob.items[0].warnings, MOCK_SHEET_REVIEW_WARNINGS)
  // regenerate=true：仍警告。
  const forcedRef = await persistent.startRoomSheets({ ...base, regenerate: true })
  const forcedJob = await persistent.getRoomSheetJob(forcedRef.jobId)
  assert.equal(forcedJob.status, 'completed')
  assert.equal(forcedJob.items[0].status, 'succeeded')
  assert.equal(forcedJob.items[0].needsReview, true)
  assert.equal(forcedJob.items[0].warnings.length, 8)
  assert.equal((await persistent.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint))[0].needsReview, true)
  const persistentExport = await persistent.exportRoomSheets({ jobId: forcedRef.jobId, destinationDirectory: 'C:\\mock-export\\persist' })
  assert.equal(persistentExport.files[0].needsReview, true)
  assert.equal(persistentExport.files[0].warnings.length, 8)
  await assert.rejects(
    persistent.startRoomSheets({ ...base, regenerate: 'yes' }),
    isWorkbenchError('INVALID_INPUT'),
  )

  // 情况 3：修复后无警告——只有 regenerate=true 且成功产出新结果才清除警告。
  const fixable = createMockWorkbenchApi({ sheetReview: 'warn_then_clean', jobOutcome: 'all_success' })
  const [beforeFix] = await fixable.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint)
  assert.equal(beforeFix.needsReview, true)
  assert.equal(beforeFix.warnings.length, 8)
  const reusedRef = await fixable.startRoomSheets(base)
  const reusedJob = await fixable.getRoomSheetJob(reusedRef.jobId)
  assert.equal(reusedJob.items[0].needsReview, true, '不强制重生成不能靠复用旧记录清除警告')
  assert.equal(reusedJob.items[0].warnings.length, 8)
  assert.equal((await fixable.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint))[0].needsReview, true)

  const fixedRef = await fixable.startRoomSheets({ ...base, regenerate: true })
  const fixedJob = await fixable.getRoomSheetJob(fixedRef.jobId)
  assert.equal(fixedJob.status, 'completed')
  assert.equal(fixedJob.items[0].status, 'succeeded')
  assert.equal(fixedJob.items[0].needsReview, false)
  assert.deepEqual(fixedJob.items[0].warnings, [])
  const [afterFix] = await fixable.getRoomSheetStates(base.projectId, [MOCK_ROOM_IDS.lobby], base.summaryFingerprint)
  assert.equal(afterFix.state, 'current')
  assert.equal(afterFix.needsReview, false)
  assert.deepEqual(afterFix.warnings, [])
  const fixedExport = await fixable.exportRoomSheets({ jobId: fixedRef.jobId, destinationDirectory: 'C:\\mock-export\\fixed' })
  assert.equal(fixedExport.files[0].needsReview, false)
  assert.deepEqual(fixedExport.files[0].warnings, [])
  // 修复后的普通任务保持干净；再次强制重生成也不会重新制造警告。
  const afterRef = await fixable.startRoomSheets(base)
  assert.equal((await fixable.getRoomSheetJob(afterRef.jobId)).items[0].needsReview, false)
  const againRef = await fixable.startRoomSheets({ ...base, regenerate: true })
  assert.equal((await fixable.getRoomSheetJob(againRef.jobId)).items[0].needsReview, false)
})
