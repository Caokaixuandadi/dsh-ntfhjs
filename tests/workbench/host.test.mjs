import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  WORKBENCH_RPC_BODY_LIMIT,
  createWorkbenchRpcHandler,
  getInstalledWorkbenchHost,
  installWorkbenchHost,
} from '../../dist/workbench/esm/host/index.js'
import { WorkbenchFileRegistry } from '../../dist/workbench/esm/host/index.js'
import { createMockWorkbenchApi } from '../../dist/workbench/esm/mock/index.js'
import { MOCK_PROJECT_IDS, MOCK_ROOM_IDS, MOCK_SUMMARY_FINGERPRINT } from '../../dist/workbench/esm/mock/index.js'
import { DEFAULT_ERROR_MESSAGES, WorkbenchError } from '../../dist/workbench/esm/contracts/index.js'
import { startRpcServer } from './helpers.mjs'

const isWorkbenchError = (code) => (error) => error?.code === code && error?.name === 'WorkbenchError'

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ntfhjs-workbench-01-'))
}

test('文件登记簿只允许真实存在的绝对文件，并按工程隔离登记', async () => {
  const dir = await tempDir()
  const file = path.join(dir, '交付.xlsx')
  const file2 = path.join(dir, '另一份.docx')
  await fs.writeFile(file, 'test-file')
  await fs.writeFile(file2, 'another-test-file')
  const registry = new WorkbenchFileRegistry()
  try {
    assert.throws(() => registry.register({ projectId: 'p1', path: 'relative\\x.xlsx' }), isWorkbenchError('INVALID_INPUT'))
    assert.throws(() => registry.register({ projectId: 'p1', path: path.join(dir, '不存在.xlsx') }), isWorkbenchError('INVALID_INPUT'))
    assert.throws(() => registry.register({ projectId: 'p1', path: dir }), isWorkbenchError('INVALID_INPUT'))
    assert.throws(() => registry.register({ projectId: '', path: file }), isWorkbenchError('INVALID_INPUT'))
    assert.throws(() => registry.register({ projectId: 'p1', path: file, label: 123 }), isWorkbenchError('INVALID_INPUT'))

    const undo = registry.register({ projectId: 'p1', path: file, label: '计算书' })
    registry.register({ projectId: 'p1', path: file, label: '更新后的标签' })
    assert.equal(registry.list('p1').length, 1)
    assert.equal(registry.list('p1')[0].label, '更新后的标签')
    undo()
    assert.equal(registry.list('p1').length, 1, '撤销旧登记不能移除后来的覆盖登记')
    registry.register({ projectId: 'p2', path: file })
    assert.equal(registry.list('p2').length, 1)

    const opened = []
    const fakeDesktopFiles = {
      canOpen: () => true,
      async open(request, signal) {
        opened.push({ request, aborted: signal.aborted })
        return { opened: true }
      },
    }
    const ok = await registry.openWith(fakeDesktopFiles, { projectId: 'p1', path: file })
    assert.equal(ok.opened, true)
    assert.equal(ok.path, path.resolve(file))
    assert.equal(opened.length, 1)
    assert.equal(opened[0].request.path, path.resolve(file))
    assert.equal(opened[0].aborted, false)

    await assert.rejects(registry.openWith(fakeDesktopFiles, { projectId: 'p3', path: file }), isWorkbenchError('FILE_NOT_REGISTERED'))
    await assert.rejects(registry.openWith(fakeDesktopFiles, { projectId: 'p1', path: file2 }), isWorkbenchError('FILE_NOT_REGISTERED'))
    await assert.rejects(registry.openWith(undefined, { projectId: 'p1', path: file }), isWorkbenchError('FILE_OPEN_UNAVAILABLE'))
    await assert.rejects(
      registry.openWith({ canOpen: () => false, async open() { opened.push('should-not-run'); return { opened: true } } }, { projectId: 'p1', path: file }),
      isWorkbenchError('FILE_OPEN_UNAVAILABLE'),
    )
    assert.equal(opened.length, 1)
    await assert.rejects(
      registry.openWith({ async open() { return { opened: false } } }, { projectId: 'p1', path: file }),
      isWorkbenchError('FILE_OPEN_UNAVAILABLE'),
    )
    await assert.rejects(
      registry.openWith({ async open() { throw new Error('no associated app') } }, { projectId: 'p1', path: file }),
      (error) => error.code === 'FILE_OPEN_UNAVAILABLE' && error.details?.reason === 'no associated app',
    )
    await fs.rm(file)
    await assert.rejects(registry.openWith(fakeDesktopFiles, { projectId: 'p1', path: file }), isWorkbenchError('FILE_NOT_REGISTERED'))
  } finally {
    registry.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

test('宿主在真实 HTTP 上完成装配：路由默认持久、openFile 只走登记簿、dispose 可撤销', async () => {
  const dir = await tempDir()
  const file = path.join(dir, '交回-计算书.xlsx')
  const unregistered = path.join(dir, '未登记.xlsx')
  await fs.writeFile(file, 'workbook')
  await fs.writeFile(unregistered, 'unregistered')
  const routes = []
  const warnings = []
  const opened = []
  let disposeListeners = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
    desktopFiles: {
      canOpen: () => true,
      async open(request, signal) {
        opened.push({ request, aborted: signal.aborted })
        return { opened: true }
      },
    },
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    on(event, listener) {
      if (event !== 'dispose') return undefined
      disposeListeners.push(listener)
      return () => { disposeListeners = disposeListeners.filter((item) => item !== listener) }
    },
  }
  const backend = createMockWorkbenchApi()
  const installation = installWorkbenchHost(ctx, { backend })
  assert.equal(getInstalledWorkbenchHost(ctx), installation)
  assert.equal(installWorkbenchHost(ctx), installation, '同一个 ctx 重复装配返回同一底座')
  assert.equal(installation.getBackend(), backend)
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/__ntfhjs/workbench/rpc')
  assert.equal(routes[0].kind, 'exact')
  assert.equal(routes[0].auth, undefined, '不能把 DSH 路由改成匿名访问')
  assert.equal(typeof routes[0].handler, 'function')

  const server = await startRpcServer(routes[0].handler)
  const rpcRaw = (payload) => server.rpc(payload).then(async (response) => ({ status: response.status, body: await response.json() }))
  const rpc = async (method, ...params) => rpcRaw({ method, params })
  try {
    const listed = await rpc('listProjects')
    assert.equal(listed.status, 200)
    assert.equal(listed.body.ok, true)
    assert.equal(listed.body.value.length, 3)
    assert.equal(listed.body.value.mode, undefined)

    const created = await rpc('createProject', { name: 'RPC 工程（模拟）', directory: 'D:\\rpc-created-模拟' })
    assert.equal(created.body.ok, true)
    assert.equal(created.body.value.name, 'RPC 工程（模拟）')
    const projectId = created.body.value.id
    assert.equal((await rpc('getProject', projectId)).body.value.name, 'RPC 工程（模拟）')
    assert.equal((await rpc('getProgress', projectId)).body.value.stages.length, 8)
    assert.equal((await rpc('getPrompt', MOCK_PROJECT_IDS.ready, 'project_prep')).body.value.stageId, 'project_prep')
    assert.equal((await rpc('getSummary', MOCK_PROJECT_IDS.ready)).body.value.status, 'ready')
    assert.equal((await rpc('getRoomSheetStates', MOCK_PROJECT_IDS.ready, [MOCK_ROOM_IDS.lobby], 'wrong')).body.error.code, 'SUMMARY_CHANGED')
    assert.equal((await rpc('getRoomSheetJob', backend.fixtureJobIds.allSuccess)).body.value.status, 'completed')

    const userReport = await rpc('reportStage', {
      projectId: MOCK_PROJECT_IDS.missing,
      stageId: 'envelope_params',
      status: 'completed',
      source: 'user',
      note: '界面手工确认',
      artifacts: [{ path: 'X:\\not-real.xlsx', verified: true }],
    })
    assert.equal(userReport.body.ok, true)
    assert.equal(userReport.body.value.stages[3].status, 'completed')
    assert.equal(userReport.body.value.stages[3].artifacts[0].verified, false)

    const before = (await rpc('getProgress', MOCK_PROJECT_IDS.missing)).body.value
    const agentReport = await rpc('reportStage', {
      projectId: MOCK_PROJECT_IDS.missing,
      stageId: 'envelope_compliance',
      status: 'completed',
      source: 'agent',
    })
    assert.equal(agentReport.status, 400)
    assert.equal(agentReport.body.ok, false)
    assert.equal(agentReport.body.error.code, 'INVALID_INPUT')
    assert.deepEqual((await rpc('getProgress', MOCK_PROJECT_IDS.missing)).body.value, before)

    assert.equal((await rpc('getProject')).status, 400)
    assert.equal((await rpc('getProject', 123)).body.error.code, 'INVALID_INPUT')
    assert.equal((await rpc('notAMethod')).body.error.code, 'INVALID_INPUT')
    assert.equal((await rpc('constructor')).body.error.code, 'INVALID_INPUT')

    installation.registerFile({ projectId: 'p-open', path: file, label: '计算书' })
    const openedResult = await rpc('openFile', { projectId: 'p-open', path: file })
    assert.equal(openedResult.status, 200)
    assert.deepEqual(openedResult.body.value, { opened: true, path: path.resolve(file) })
    assert.equal(opened.length, 1)
    assert.equal(opened[0].request.path, path.resolve(file))

    const rejected = await rpc('openFile', { projectId: 'p-open', path: unregistered })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.body.error.code, 'FILE_NOT_REGISTERED')
    assert.equal(opened.length, 1)
    assert.equal((await rpc('openFile', { projectId: 'another-project', path: file })).body.error.code, 'FILE_NOT_REGISTERED')
    assert.equal((await rpc('openFile', {})).body.error.code, 'INVALID_INPUT')

    const missingBody = await fetch(`${server.base}/__ntfhjs/workbench/rpc`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' })
    assert.equal(missingBody.status, 400)
    assert.equal((await missingBody.json()).error.code, 'INVALID_INPUT')
    const noBody = await fetch(`${server.base}/__ntfhjs/workbench/rpc`, { method: 'POST' })
    assert.equal(noBody.status, 400)

    const getResponse = await fetch(`${server.base}/__ntfhjs/workbench/rpc`, { method: 'GET' })
    assert.equal(getResponse.status, 405)
    assert.equal(getResponse.headers.get('allow'), 'POST')
    assert.equal((await getResponse.json()).error.code, 'INVALID_INPUT')

    const original = ctx.desktopFiles
    ctx.desktopFiles = undefined
    const noOpener = await rpc('openFile', { projectId: 'p-open', path: file })
    assert.equal(noOpener.body.error.code, 'FILE_OPEN_UNAVAILABLE')
    ctx.desktopFiles = original

    installation.setBackend(null)
    const noBackend = await rpc('listProjects')
    assert.equal(noBackend.status, 400)
    assert.equal(noBackend.body.error.code, 'BACKEND_UNAVAILABLE')
    assert.equal((await rpc('openFile', { projectId: 'p-open', path: file })).body.ok, true, 'openFile 只依赖登记簿和宿主桌面能力，不需要业务后端')
  } finally {
    await server.close()
    for (const listener of [...disposeListeners]) listener()
    // 宿主 dispose 事件应已撤销路由、登记簿与监听器；再调用一次 dispose 必须无副作用。
    installation.dispose()
  }
  assert.equal(routes.length, 0)
  assert.equal(getInstalledWorkbenchHost(ctx), null)
  assert.equal(installation.getBackend(), null)
  assert.equal(installation.registry.list().length, 0)
  await fs.rm(dir, { recursive: true, force: true })
})

test('未知异常只返回 INTERNAL_ERROR 并通知宿主日志；无后端时返回稳定错误码', async () => {
  const reported = []
  let backendError
  const registry = new WorkbenchFileRegistry()
  const handler = createWorkbenchRpcHandler({
    registry,
    getBackend: () => ({ listProjects: async () => { throw new Error('秘密路径 C:\\private\\x.json') } }),
    getDesktopFiles: () => undefined,
    onError: (error) => reported.push(error),
  })
  const server = await startRpcServer(handler)
  try {
    const response = await server.rpc({ method: 'listProjects', params: [] })
    assert.equal(response.status, 500)
    const payload = await response.json()
    assert.deepEqual(payload, { ok: false, error: { code: 'INTERNAL_ERROR', message: DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR } })
    assert.equal(JSON.stringify(payload).includes('秘密'), false)
    assert.equal(reported.length, 1)
    assert.match(reported[0].message, /秘密路径/)
  } finally {
    registry.dispose()
    await server.close()
  }

  const emptyRegistry = new WorkbenchFileRegistry()
  const noBackend = await startRpcServer(createWorkbenchRpcHandler({ registry: emptyRegistry, getBackend: () => null, getDesktopFiles: () => undefined, onError: (error) => { backendError = error } }))
  try {
    const response = await noBackend.rpc({ method: 'listProjects', params: [] })
    assert.equal(response.status, 400)
    const payload = await response.json()
    assert.equal(payload.error.code, 'BACKEND_UNAVAILABLE')
    assert.equal(backendError, undefined, '业务性 BACKEND_UNAVAILABLE 不应被当作未知内部异常')
  } finally {
    emptyRegistry.dispose()
    await noBackend.close()
  }
})

test('公共桥重建用户提交：浏览器伪造 verified:true，后端也只能收到 false', async () => {
  const registry = new WorkbenchFileRegistry()
  const received = []
  let calls = 0
  const handler = createWorkbenchRpcHandler({
    registry,
    getBackend: () => ({
      async reportStage(input) {
        calls += 1
        received.push(input)
        return { accepted: true }
      },
    }),
    getDesktopFiles: () => undefined,
  })
  const server = await startRpcServer(handler)
  try {
    const response = await server.rpc({
      method: 'reportStage',
      params: [{
        projectId: 'proj-bridge-probe',
        stageId: 'envelope_params',
        status: 'completed',
        note: '人工确认',
        source: 'user',
        verified: true,
        forgedTopLevel: 'drop-me',
        artifacts: [
          { path: 'C:\\forged\\声明已核实.xlsx', label: '伪造成果', verified: true, extra: 'drop-me' },
          { path: 'C:\\forged\\未核实.docx', verified: false },
        ],
      }],
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, value: { accepted: true } })
    assert.equal(calls, 1)
    assert.deepEqual(received[0], {
      projectId: 'proj-bridge-probe',
      stageId: 'envelope_params',
      status: 'completed',
      note: '人工确认',
      source: 'user',
      artifacts: [
        { path: 'C:\\forged\\声明已核实.xlsx', label: '伪造成果', verified: false },
        { path: 'C:\\forged\\未核实.docx', verified: false },
      ],
    })
    assert.equal(received[0].artifacts.every((artifact) => artifact.verified === false), true)
    assert.equal(Object.hasOwn(received[0], 'verified'), false, '顶层伪造的 verified 不能透传')
    assert.equal(Object.hasOwn(received[0], 'forgedTopLevel'), false, '契约外字段不能透传')
    assert.equal(Object.hasOwn(received[0].artifacts[0], 'extra'), false, '产物中的契约外字段不能透传')

    const noArtifacts = await server.rpc({
      method: 'reportStage',
      params: [{ projectId: 'proj-bridge-probe', stageId: 'envelope_params', status: 'completed', source: 'user' }],
    })
    assert.equal(noArtifacts.status, 200)
    assert.deepEqual(received[1], {
      projectId: 'proj-bridge-probe',
      stageId: 'envelope_params',
      status: 'completed',
      source: 'user',
    })

    const forgedShape = await server.rpc({
      method: 'reportStage',
      params: [{ projectId: 'proj-bridge-probe', stageId: 'envelope_params', status: 'completed', source: 'user', artifacts: 'not-an-array' }],
    })
    assert.equal(forgedShape.status, 400)
    assert.equal((await forgedShape.json()).error.code, 'INVALID_INPUT')
    const badItem = await server.rpc({
      method: 'reportStage',
      params: [{ projectId: 'proj-bridge-probe', stageId: 'envelope_params', status: 'completed', source: 'user', artifacts: [null] }],
    })
    assert.equal(badItem.status, 400)
    assert.equal((await badItem.json()).error.code, 'INVALID_INPUT')
    assert.equal(calls, 2, '畸形产物在公共桥即被拒绝，不应调用后端')
  } finally {
    registry.dispose()
    await server.close()
  }
})

test('RPC 错误状态冻结：已知业务错误为 400，响应体使用统一错误信封', async () => {
  const registry = new WorkbenchFileRegistry()
  const handler = createWorkbenchRpcHandler({
    registry,
    getBackend: () => ({
      async getProject() {
        throw new WorkbenchError('PROJECT_NOT_FOUND')
      },
    }),
    getDesktopFiles: () => undefined,
  })
  const server = await startRpcServer(handler)
  try {
    const response = await server.rpc({ method: 'getProject', params: ['missing-project'] })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
      ok: false,
      error: { code: 'PROJECT_NOT_FOUND', message: DEFAULT_ERROR_MESSAGES.PROJECT_NOT_FOUND },
    })
  } finally {
    registry.dispose()
    await server.close()
  }
})

test('未提供 webServer 时装配抛出可诊断错误，请求体上限为 256 KiB', async () => {
  assert.equal(WORKBENCH_RPC_BODY_LIMIT, 256 * 1024)
  assert.throws(() => installWorkbenchHost({}), /没有 webServer/)
  assert.throws(() => installWorkbenchHost(null), TypeError)
  const registry = new WorkbenchFileRegistry()
  const server = await startRpcServer(createWorkbenchRpcHandler({ registry, getBackend: () => null, getDesktopFiles: () => undefined }))
  try {
    const response = await fetch(`${server.base}/__ntfhjs/workbench/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'listProjects', params: [], padding: 'x'.repeat(WORKBENCH_RPC_BODY_LIMIT + 100) }),
    })
    assert.equal(response.status, 400)
    const payload = await response.json()
    assert.equal(payload.error.code, 'INVALID_INPUT')
    assert.match(payload.error.message, /过大/)
  } finally {
    registry.dispose()
    await server.close()
  }
})

test('插件入口通过注入作用域传入 webServer：根 Context 不可直读服务时仍能挂载并打开已登记文件', async () => {
  const dir = await tempDir()
  const file = path.join(dir, '注入验证.xlsx')
  await fs.writeFile(file, 'injected-test')
  const routes = []
  const warnings = []
  const opened = []
  let disposeListeners = []
  // 模拟 DSH 的 Cordis 插件 Context：未声明注入的服务直接读取会抛错。
  const ctx = {
    get webServer() { throw new Error('cannot get property "webServer" without inject') },
    get desktopFiles() { throw new Error('cannot get property "desktopFiles" without inject') },
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    on(event, listener) {
      if (event !== 'dispose') return undefined
      disposeListeners.push(listener)
      return () => { disposeListeners = disposeListeners.filter((item) => item !== listener) }
    },
  }
  const injectedDesktopFiles = {
    canOpen: () => true,
    async open(request, signal) {
      opened.push({ request, aborted: signal.aborted })
      return { opened: true }
    },
  }
  const installation = installWorkbenchHost(ctx, {
    webServer: {
      register(route) {
        routes.push(route)
        return () => { const index = routes.indexOf(route); if (index >= 0) routes.splice(index, 1) }
      },
    },
    getDesktopFiles: () => injectedDesktopFiles,
    backend: { listProjects: async () => [] },
  })
  const server = await startRpcServer(routes[0].handler)
  try {
    const listed = await server.rpc({ method: 'listProjects', params: [] })
    assert.equal(listed.status, 200)
    assert.equal((await listed.json()).ok, true)
    installation.registerFile({ projectId: 'p-injected', path: file })
    const openedResult = await server.rpc({ method: 'openFile', params: [{ projectId: 'p-injected', path: file }] })
    assert.equal(openedResult.status, 200)
    assert.equal(opened.length, 1)
    assert.equal(opened[0].request.path, path.resolve(file))
    assert.equal(warnings.length, 0)
  } finally {
    await server.close()
    for (const listener of [...disposeListeners]) listener()
  }
  assert.equal(routes.length, 0)
  await fs.rm(dir, { recursive: true, force: true })
})

test('宿主 RPC 透传 regenerate 与口径字段：真实 HTTP 保留 8 条警告，非布尔值返回 INVALID_INPUT', async () => {
  const registry = new WorkbenchFileRegistry()
  const api = createMockWorkbenchApi({ sheetReview: 'warn_then_clean', jobOutcome: 'all_success' })
  const handler = createWorkbenchRpcHandler({ registry, getBackend: () => api, getDesktopFiles: () => undefined })
  const server = await startRpcServer(handler)
  const rpc = async (method, ...params) => {
    const response = await server.rpc({ method, params })
    return { status: response.status, body: await response.json() }
  }
  try {
    const states = await rpc('getRoomSheetStates', MOCK_PROJECT_IDS.ready, [MOCK_ROOM_IDS.lobby], MOCK_SUMMARY_FINGERPRINT)
    assert.equal(states.status, 200)
    assert.equal(states.body.value[0].state, 'current')
    assert.equal(states.body.value[0].needsReview, true)
    assert.equal(states.body.value[0].warnings.length, 8)

    const invalid = await rpc('startRoomSheets', {
      projectId: MOCK_PROJECT_IDS.ready,
      roomIds: [MOCK_ROOM_IDS.lobby],
      summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
      regenerate: 'yes',
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.body.error.code, 'INVALID_INPUT')

    // 不强制重生成：任务项与导出文件经 HTTP JSON 往返仍保留警告与待核对。
    const reused = await rpc('startRoomSheets', {
      projectId: MOCK_PROJECT_IDS.ready,
      roomIds: [MOCK_ROOM_IDS.lobby],
      summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
    })
    assert.equal(reused.status, 200)
    const reusedJob = await rpc('getRoomSheetJob', reused.body.value.jobId)
    assert.equal(reusedJob.body.value.items[0].status, 'succeeded')
    assert.equal(reusedJob.body.value.items[0].needsReview, true)
    assert.equal(reusedJob.body.value.items[0].warnings.length, 8)
    const reusedExport = await rpc('exportRoomSheets', {
      jobId: reused.body.value.jobId,
      destinationDirectory: 'C:\\rpc-export\\reused',
    })
    assert.equal(reusedExport.status, 200)
    assert.equal(reusedExport.body.value.files[0].needsReview, true)
    assert.equal(reusedExport.body.value.files[0].warnings.length, 8)

    // 强制重生成（布尔值经 HTTP 透传）：修复后新结果无警告才清掉。
    const fixed = await rpc('startRoomSheets', {
      projectId: MOCK_PROJECT_IDS.ready,
      roomIds: [MOCK_ROOM_IDS.lobby],
      summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
      regenerate: true,
    })
    assert.equal(fixed.status, 200)
    const fixedJob = await rpc('getRoomSheetJob', fixed.body.value.jobId)
    assert.equal(fixedJob.body.value.status, 'completed')
    assert.equal(fixedJob.body.value.items[0].needsReview, false)
    assert.deepEqual(fixedJob.body.value.items[0].warnings, [])
    const fixedState = await rpc('getRoomSheetStates', MOCK_PROJECT_IDS.ready, [MOCK_ROOM_IDS.lobby], MOCK_SUMMARY_FINGERPRINT)
    assert.equal(fixedState.body.value[0].needsReview, false)
    assert.deepEqual(fixedState.body.value[0].warnings, [])
    const fixedExport = await rpc('exportRoomSheets', {
      jobId: fixed.body.value.jobId,
      destinationDirectory: 'C:\\rpc-export\\fixed',
    })
    assert.equal(fixedExport.status, 200)
    assert.equal(fixedExport.body.value.files[0].needsReview, false)
    assert.deepEqual(fixedExport.body.value.files[0].warnings, [])
  } finally {
    registry.dispose()
    await server.close()
  }
})
