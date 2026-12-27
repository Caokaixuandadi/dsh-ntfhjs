import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WORKBENCH_API_METHODS,
  WORKBENCH_ERROR_CODES,
  WORKBENCH_RPC_PATH,
  WORKBENCH_STAGE_IDS,
  WORKBENCH_STAGE_STATUSES,
  WorkbenchError,
  DEFAULT_ERROR_MESSAGES,
  errorFromWire,
  isWorkbenchApiMethod,
  isWorkbenchError,
  toWireError,
} from '../../dist/workbench/esm/contracts/index.js'

test('01 契约固定了八个阶段、五种状态、三个关键枚举和 RPC 路径', () => {
  assert.deepEqual(WORKBENCH_STAGE_IDS, [
    'project_prep',
    'drawing_basics',
    'room_selection',
    'envelope_params',
    'envelope_compliance',
    'internal_gains',
    'room_loads',
    'summary_books',
  ])
  assert.deepEqual(WORKBENCH_STAGE_STATUSES, ['not_started', 'in_progress', 'waiting_user', 'completed', 'blocked'])
  assert.deepEqual([...WORKBENCH_STAGE_IDS], [...new Set(WORKBENCH_STAGE_IDS)])
  assert.equal(WORKBENCH_RPC_PATH, '/__ntfhjs/workbench/rpc')
  assert.equal(isWorkbenchApiMethod('listProjects'), true)
  assert.equal(isWorkbenchApiMethod('createProject'), true)
  assert.equal(isWorkbenchApiMethod('mode'), false)
  assert.equal(isWorkbenchApiMethod('openPath'), false)
  assert.equal(WORKBENCH_API_METHODS.length, new Set(WORKBENCH_API_METHODS).size)
})

test('错误码齐全、每个码都有中文默认说明，并且跨 bundle 可按形状识别', () => {
  for (const code of WORKBENCH_ERROR_CODES) {
    assert.equal(typeof DEFAULT_ERROR_MESSAGES[code], 'string')
    assert.ok(DEFAULT_ERROR_MESSAGES[code].length > 0)
    const error = new WorkbenchError(code)
    assert.equal(error.name, 'WorkbenchError')
    assert.equal(error.code, code)
    assert.ok(error instanceof Error)
    assert.equal(isWorkbenchError(error), true)
    assert.deepEqual(error.toWire(), { code, message: DEFAULT_ERROR_MESSAGES[code] })
    const restored = errorFromWire(toWireError(error))
    assert.equal(restored.code, code)
    assert.equal(restored.message, error.message)
  }
  assert.equal(new Set(WORKBENCH_ERROR_CODES).size, WORKBENCH_ERROR_CODES.length)
})

test('未知异常不会把堆栈和宿主内部信息带到浏览器', () => {
  const wire = toWireError(new Error('C:\\secret\\private.json 读取失败'))
  assert.deepEqual(wire, { code: 'INTERNAL_ERROR', message: DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR })
  assert.equal(JSON.stringify(wire).includes('secret'), false)
  assert.equal(toWireError('raw string').code, 'INTERNAL_ERROR')
})

test('结构化 details 可往返；无效 wire 被还原成 INTERNAL_ERROR', () => {
  const source = new WorkbenchError('SUMMARY_CHANGED', '简略表已改', { expected: 'fp-a', actual: 'fp-b' })
  const wire = toWireError(source)
  assert.deepEqual(wire.details, { expected: 'fp-a', actual: 'fp-b' })
  const restored = errorFromWire(wire)
  assert.deepEqual(restored.details, wire.details)
  assert.equal(restored.message, '简略表已改')
  assert.equal(errorFromWire({ code: 'NOT_A_CODE', message: 'x' }).code, 'INTERNAL_ERROR')
  assert.equal(errorFromWire({ code: 'INVALID_INPUT', message: '' }).code, 'INTERNAL_ERROR')
})

test('工作台错误可带 cause，且覆盖原始 message 时仍保留稳定 code', () => {
  const cause = new Error('底层失败')
  const error = new WorkbenchError('FILE_OPEN_UNAVAILABLE', '没有可用的打开器', { reason: 'unsupported' }, { cause })
  assert.equal(error.cause, cause)
  assert.equal(error.code, 'FILE_OPEN_UNAVAILABLE')
  assert.deepEqual(error.toWire(), { code: 'FILE_OPEN_UNAVAILABLE', message: '没有可用的打开器', details: { reason: 'unsupported' } })
})
