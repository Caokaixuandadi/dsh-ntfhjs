/**
 * 06 项目库纯函数测试：进度汇总只信后端契约、错误映射、表单校验、时间与 mock 提示。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

const esm = '../../dist/workbench/esm'
const model = await import(`${esm}/ui/project-library/model.js`)
const { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } = await import(`${esm}/contracts/types.js`)
const { WorkbenchError } = await import(`${esm}/contracts/errors.js`)

const UPDATED = '2026-12-26T09:45:00.000Z'

function progressView(statuses, currentStageId, projectId = 'p1') {
  return {
    projectId,
    stages: WORKBENCH_STAGE_IDS.map((id, index) => ({
      id,
      status: statuses[index] ?? 'not_started',
      note: '',
      artifacts: [],
      source: null,
      updatedAt: null,
    })),
    currentStageId,
    updatedAt: UPDATED,
  }
}

test('阶段中文名覆盖契约里全部 8 个阶段，且顺序与契约一致', () => {
  assert.deepEqual(Object.keys(model.STAGE_LABELS), [...WORKBENCH_STAGE_IDS])
  assert.equal(model.STAGE_LABELS.room_selection, '房间框选')
  assert.equal(model.STAGE_LABELS.summary_books, '简略表与计算书')
  for (const status of WORKBENCH_STAGE_STATUSES) {
    assert.equal(typeof model.STAGE_STATUS_LABELS[status], 'string')
    assert.ok(model.STAGE_STATUS_LABELS[status].length > 0)
  }
  assert.equal(model.stageLabel('not_a_stage'), 'not_a_stage')
})

test('summarizeProgress：只数 completed，不按序号猜进度；当前阶段取自 currentStageId', () => {
  const statuses = ['completed', 'completed', 'completed', 'in_progress', 'blocked', 'waiting_user', 'not_started', 'not_started']
  const summary = model.summarizeProgress(progressView(statuses, 'envelope_params'))
  assert.equal(summary.completed, 3)
  assert.equal(summary.total, 8)
  assert.equal(summary.percent, 38)
  assert.equal(summary.currentStageId, 'envelope_params')
  assert.equal(summary.currentStageLabel, '围护参数')
  assert.equal(summary.currentStatus, 'in_progress')
  assert.equal(summary.allCompleted, false)
})

test('summarizeProgress：等待用户/受阻阶段不算完成', () => {
  const summary = model.summarizeProgress(
    progressView(['completed', 'waiting_user', 'blocked', 'in_progress', 'in_progress', 'in_progress', 'in_progress', 'in_progress'], 'drawing_basics'),
  )
  assert.equal(summary.completed, 1)
  assert.equal(summary.percent, 13)
  assert.equal(summary.currentStatus, 'waiting_user')
  assert.equal(summary.currentStageLabel, '图纸基础')
})

test('summarizeProgress：currentStageId 为 null 即全部完成，进度 100%', () => {
  const summary = model.summarizeProgress(progressView(Array(8).fill('completed'), null))
  assert.equal(summary.completed, 8)
  assert.equal(summary.percent, 100)
  assert.equal(summary.allCompleted, true)
  assert.equal(summary.currentStageId, null)
  assert.equal(summary.currentStageLabel, null)
  assert.equal(summary.currentStatus, null)
})

test('summarizeProgress：空阶段列表也不崩，不把缺失阶段当完成', () => {
  const summary = model.summarizeProgress({ projectId: 'p1', stages: [], currentStageId: 'project_prep', updatedAt: UPDATED })
  assert.equal(summary.completed, 0)
  assert.equal(summary.total, 8)
  assert.equal(summary.percent, 0)
  assert.equal(summary.currentStageLabel, '工程准备')
  assert.equal(summary.currentStatus, null)
})

test('describeError：保留 WorkbenchError 的 message 与 code，普通异常只取 message，空值用兜底', () => {
  const known = new WorkbenchError('DIRECTORY_ALREADY_BOUND', '该目录已绑定到另一个工程，不能重复绑定。')
  assert.deepEqual(model.describeError(known, '兜底'), {
    message: '该目录已绑定到另一个工程，不能重复绑定。',
    code: 'DIRECTORY_ALREADY_BOUND',
  })
  assert.deepEqual(model.describeError(new Error('网络断了'), '兜底'), { message: '网络断了', code: null })
  assert.deepEqual(model.describeError('纯字符串错误', '兜底'), { message: '纯字符串错误', code: null })
  assert.deepEqual(model.describeError(undefined, '兜底'), { message: '兜底', code: null })
  assert.deepEqual(model.describeError(new Error('   '), '兜底'), { message: '兜底', code: null })
})

test('mapCreateError：目录已绑定/重名各自归到对应字段，并保留后端原文', () => {
  const bound = new WorkbenchError('DIRECTORY_ALREADY_BOUND', '该目录已绑定到工程「滨江酒店空调改造」。')
  assert.deepEqual(model.mapCreateError(bound), { directory: '该目录已绑定到工程「滨江酒店空调改造」。' })
  const conflict = new WorkbenchError('PROJECT_NAME_CONFLICT', '已存在同名工程「星河办公楼空调工程」。')
  assert.deepEqual(model.mapCreateError(conflict), { name: '已存在同名工程「星河办公楼空调工程」。' })
})

test('mapCreateError：INVALID_INPUT 按原文关键词归位，其它错误进表单级并带错误码', () => {
  assert.deepEqual(model.mapCreateError(new WorkbenchError('INVALID_INPUT', '项目名称过长。')), { name: '项目名称过长。' })
  assert.deepEqual(model.mapCreateError(new WorkbenchError('INVALID_INPUT', '目录包含非法字符。')), { directory: '目录包含非法字符。' })
  assert.deepEqual(model.mapCreateError(new WorkbenchError('INVALID_INPUT', '某一项不合法。')), { form: '某一项不合法。', code: 'INVALID_INPUT' })
  const internal = new WorkbenchError('INTERNAL_ERROR', '工作台服务内部错误。')
  assert.deepEqual(model.mapCreateError(internal), { form: '工作台服务内部错误。', code: 'INTERNAL_ERROR' })
  assert.deepEqual(model.mapCreateError(new Error('磁盘满了')), { form: '磁盘满了', code: undefined })
})

test('validateNewProjectForm：名称/目录非空，目录必须是绝对路径形式，通过时 trim', () => {
  assert.deepEqual(model.validateNewProjectForm({ name: '  ', directory: 'D:\\工程\\项目' }), {
    ok: false,
    errors: { name: '请输入项目名称。' },
  })
  assert.deepEqual(model.validateNewProjectForm({ name: '星河', directory: '   ' }), {
    ok: false,
    errors: { directory: '请输入项目目录。' },
  })
  for (const directory of ['工程资料\\星河', './project', '../project', 'D:', 'C:relative', '\\\\', '\\server\\share']) {
    const result = model.validateNewProjectForm({ name: '星河', directory })
    assert.equal(result.ok, false, `应判为非法目录: ${directory}`)
    assert.match(result.errors.directory, /绝对路径/)
  }
  for (const directory of ['D:\\工程资料\\星河', 'D:/工程资料/星河', '\\\\server\\share\\project', '/home/user/project']) {
    assert.equal(model.isAbsoluteDirectory(directory), true, `应判为绝对路径: ${directory}`)
  }
  assert.deepEqual(model.validateNewProjectForm({ name: '  星河办公楼  ', directory: '  D:\\工程资料\\星河  ' }), {
    ok: true,
    value: { name: '星河办公楼', directory: 'D:\\工程资料\\星河' },
  })
})

test('formatDateTime：ISO 时间转本地年月日时分，无效值原样返回，空值为破折号', () => {
  assert.equal(model.formatDateTime(null), '—')
  assert.equal(model.formatDateTime(''), '—')
  assert.equal(model.formatDateTime('not-a-date'), 'not-a-date')
  const formatted = model.formatDateTime('2026-12-26T09:45:00.000Z')
  assert.match(formatted, /^2026\/12\/2[67] \d{2}:\d{2}$/)
})

test('mockNoticeDetail：非 mock 永远为空；mock 展示 notice 细节或说明性缺省，不重复前缀', () => {
  assert.equal(model.MOCK_BADGE_TEXT, '模拟数据（非真实工程）')
  assert.equal(model.mockNoticeDetail({ mode: 'live', notice: '不应出现' }), '')
  assert.equal(model.mockNoticeDetail({ mode: 'mock' }), '以下内容仅用于界面联调，不会读取或写入本机文件。')
  assert.equal(model.mockNoticeDetail({ mode: 'mock', notice: '模拟数据（非真实工程）：用于演示' }), '用于演示')
  assert.equal(model.mockNoticeDetail({ mode: 'mock', notice: '模拟数据（非真实工程）' }), '以下内容仅用于界面联调，不会读取或写入本机文件。')
})
