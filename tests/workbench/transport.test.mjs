import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkbenchClient } from '../../dist/workbench/esm/client/transport.js'
import { WORKBENCH_API_METHODS, WORKBENCH_RPC_PATH } from '../../dist/workbench/esm/contracts/index.js'

const isWorkbenchError = (code) => (error) => error?.code === code && error?.name === 'WorkbenchError'
const jsonResponse = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

test('生产传输门面以同源 POST 调用固定 RPC 路径，方法、参数和请求选项一致', async () => {
  const calls = []
  const fetchImpl = async (input, init) => {
    calls.push({ input, init, body: JSON.parse(init.body) })
    return jsonResponse({ ok: true, value: 'sentinel' })
  }
  const api = createWorkbenchClient({ fetch: fetchImpl })
  assert.equal(api.mode, 'live')
  assert.equal('notice' in api, false)

  const argumentsByMethod = {
    listProjects: [],
    createProject: [{ name: 'P', directory: 'D:\\p' }],
    getProject: ['p-1'],
    getProgress: ['p-1'],
    getPrompt: ['p-1', 'room_selection'],
    reportStage: [{ projectId: 'p-1', stageId: 'project_prep', status: 'completed', source: 'user' }],
    getSummary: ['p-1'],
    getRoomSheetStates: ['p-1', ['r1', 'r2'], 'fp'],
    startRoomSheets: [{ projectId: 'p-1', roomIds: ['r1'], summaryFingerprint: 'fp' }],
    getRoomSheetJob: ['job-1'],
    exportRoomSheets: [{ jobId: 'job-1', destinationDirectory: 'D:\\out' }],
    getParameterForms: ['p-1'],
    getParameterForm: ['p-1', 'enclosure'],
    importParameterWorkbook: ['p-1', 'enclosure'],
    saveParameterDraft: ['p-1', 'enclosure', { revision: 1, changes: [] }],
    discardParameterDraft: ['p-1', 'enclosure'],
    publishParameterForm: ['p-1', 'enclosure', { revision: 1 }],
    openFile: [{ projectId: 'p-1', path: 'D:\\p\\out.xlsx' }],
  }
  assert.deepEqual(Object.keys(argumentsByMethod).sort(), [...WORKBENCH_API_METHODS].sort())
  for (const method of WORKBENCH_API_METHODS) {
    const result = await api[method](...argumentsByMethod[method])
    assert.equal(result, 'sentinel')
    const last = calls.at(-1)
    assert.equal(last.input, WORKBENCH_RPC_PATH)
    assert.equal(last.init.method, 'POST')
    assert.equal(last.init.credentials, 'same-origin')
    assert.equal(last.init.cache, 'no-store')
    assert.equal(last.init.headers['Content-Type'], 'application/json')
    assert.equal(last.init.headers.Accept, 'application/json')
    assert.equal(typeof last.init.signal.aborted, 'boolean')
    assert.equal(last.init.signal.aborted, false)
    assert.deepEqual(last.body, { method, params: argumentsByMethod[method] })
  }
  assert.equal(calls.length, WORKBENCH_API_METHODS.length)
})

test('业务错误信封还原为带 code/message/details 的 WorkbenchError', async () => {
  const fetchImpl = async () => jsonResponse({
    ok: false,
    error: { code: 'SUMMARY_CHANGED', message: '简略表已改，请刷新。', details: { expected: 'a', actual: 'b' } },
  }, 400)
  const api = createWorkbenchClient({ fetch: fetchImpl })
  await assert.rejects(api.getSummary('p-1'), (error) => {
    assert.equal(error.name, 'WorkbenchError')
    assert.equal(error.code, 'SUMMARY_CHANGED')
    assert.equal(error.message, '简略表已改，请刷新。')
    assert.deepEqual(error.details, { expected: 'a', actual: 'b' })
    return true
  })
})

test('网络错误、超时、非 JSON、畸形/未知错误信封一律抛 BACKEND_UNAVAILABLE，绝不回退 mock', async () => {
  let calls = 0
  const network = createWorkbenchClient({ fetch: async () => { calls += 1; throw new TypeError('fetch failed') } })
  await assert.rejects(network.listProjects(), (error) => {
    assert.equal(error.name, 'WorkbenchError')
    assert.equal(error.code, 'BACKEND_UNAVAILABLE')
    assert.match(error.message, /无法连接工作台后端/)
    return true
  })
  assert.equal(calls, 1)
  assert.equal(network.mode, 'live')

  const aborting = createWorkbenchClient({
    timeoutMs: 10,
    fetch: (_input, init) => { calls += 1; return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })) },
  })
  await assert.rejects(aborting.listProjects(), (error) => error.code === 'BACKEND_UNAVAILABLE' && /超时/.test(error.message))
  assert.equal(calls, 2)

  for (const response of [
    new Response('<html>login</html>', { status: 401 }),
    jsonResponse({ ok: true }),
    jsonResponse({ ok: false, error: { code: 'NOT_A_WORKBENCH_CODE', message: 'x' } }),
    jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: '' } }),
    jsonResponse({ ok: false }),
    jsonResponse(null),
    jsonResponse([]),
  ]) {
    const api = createWorkbenchClient({ fetch: async () => response })
    await assert.rejects(api.listProjects(), isWorkbenchError('BACKEND_UNAVAILABLE'))
  }
})

test('createWorkbenchClient 对注入的坏 fetch 和坏 rpcPath 仍保持失败显式', async () => {
  const api = createWorkbenchClient({ fetch: async () => jsonResponse({ ok: false, error: { code: 'BACKEND_UNAVAILABLE', message: '尚未接入' } }) })
  await assert.rejects(api.getProject('x'), (error) => error.code === 'BACKEND_UNAVAILABLE' && error.message === '尚未接入')
  const custom = []
  const withPath = createWorkbenchClient({ rpcPath: '/custom/rpc', fetch: async (input) => { custom.push(input); return jsonResponse({ ok: true, value: [] }) } })
  assert.deepEqual(await withPath.listProjects(), [])
  assert.deepEqual(custom, ['/custom/rpc'])
})
