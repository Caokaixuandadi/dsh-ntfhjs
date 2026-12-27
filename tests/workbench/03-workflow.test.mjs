import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  WORKBENCH_STAGE_IDS,
  WORKBENCH_STAGE_STATUSES,
  WorkbenchError,
} from '../../dist/workbench/esm/contracts/index.js'
import {
  STAGE_STATUS_LABELS,
  WORKFLOW_PROMPT_TEMPLATE,
  WORKFLOW_STAGES,
  WORKBENCH_REPORT_TOOL_NAME,
  createFileWorkflowProgressStore,
  createMemoryWorkflowProgressStore,
  createProjectScopeWorkflowProgressStore,
  createWorkflowReportToolDefinition,
  createWorkflowService,
  getWorkflowStage,
  registerWorkflowReportTool,
  renderWorkflowPrompt,
} from '../../dist/workbench/esm/core/workflow/index.js'

const CREATED_AT = '2026-12-27T08:00:00.000Z'
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

function hasCode(code) {
  return (error) => error instanceof WorkbenchError && error.code === code
}

async function writeArtifact(directory, relativePath, text = '已完成的真实交付文件\n') {
  const target = path.join(directory, ...relativePath.split('/'))
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, text, 'utf8')
  return target
}

async function makeFixture(t, options = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ntfhjs-03-workflow-'))
  t.after(async () => {
    // 先拆测试可能创建的 junction，再删根，避免清理时穿过链接进入外部目录。
    const linked = path.join(root, '工程 一', 'linked-outside')
    await fs.rm(linked, { recursive: false, force: true }).catch(() => undefined)
    await fs.rm(root, { recursive: true, force: true })
  })
  const projectDirectory = path.join(root, '工程 一')
  await fs.mkdir(projectDirectory, { recursive: true })
  const project = {
    id: `project-${randomUUID()}`,
    name: '暖通测试工程 A',
    directory: projectDirectory,
    createdAt: CREATED_AT,
  }
  const projects = new Map([[project.id, project]])
  const storeDirectory = options.storeDirectory ?? path.join(root, '工作台数据 03')
  const store = options.store ?? createMemoryWorkflowProgressStore()
  let nowMilliseconds = Date.parse('2026-12-27T09:00:00.000Z')
  let nowCalls = 0
  const service = createWorkflowService({
    getProject(projectId) {
      return projects.get(projectId)
    },
    store,
    now() {
      nowCalls += 1
      return new Date(nowMilliseconds)
    },
  })
  return {
    root,
    projectDirectory,
    project,
    projects,
    store,
    storeDirectory,
    service,
    nowCalls: () => nowCalls,
    setNow(iso) {
      nowMilliseconds = Date.parse(iso)
    },
    makeService(serviceStore = store) {
      return createWorkflowService({
        getProject: (projectId) => projects.get(projectId),
        store: serviceStore,
        now: () => new Date(nowMilliseconds),
      })
    },
  }
}

test('阶段目录严格遵循 01 的八阶段顺序，固定口径、技能映射与状态文案齐全', () => {
  assert.deepEqual(WORKFLOW_STAGES.map((stage) => stage.id), [...WORKBENCH_STAGE_IDS])
  assert.deepEqual(WORKFLOW_STAGES.map((stage) => stage.order), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(new Set(WORKFLOW_STAGES.map((stage) => stage.id)).size, 8)
  const availableSkills = new Set(['read-cad-drawing', 'extract-ac-rooms', 'load-input-tables', 'load-calc-envelope', 'load-std-library', 'room-load-detail', 'load-book-format'])
  for (const stage of WORKFLOW_STAGES) {
    assert.equal(stage.title.length > 0, true)
    assert.equal(stage.summary.length > 0, true)
    assert.equal(stage.completionCondition.length > 0, true)
    assert.equal(stage.stuckGuidance.length > 0, true)
    assert.equal(stage.selectionBasis.length > 0, true)
    assert.equal(stage.skillIds.every((id) => availableSkills.has(id)), true)
    assert.equal(stage.promptTemplate.trim().length > 0, true)
    assert.equal(stage.promptTemplate.includes('{{'), false)
    assert.equal(getWorkflowStage(stage.id), stage)
  }
  assert.deepEqual(WORKFLOW_STAGES[1].skillIds, ['read-cad-drawing'])
  assert.deepEqual(WORKFLOW_STAGES[2].skillIds, ['extract-ac-rooms'])
  assert.deepEqual(WORKFLOW_STAGES[4].skillIds, ['load-calc-envelope', 'load-std-library'])
  assert.deepEqual(WORKFLOW_STAGES[6].skillIds, ['room-load-detail'])
  assert.deepEqual(WORKFLOW_STAGES[7].skillIds, ['load-book-format'])
  assert.deepEqual(STAGE_STATUS_LABELS, {
    not_started: '未开始',
    in_progress: '进行中',
    waiting_user: '等待用户',
    completed: '已完成',
    blocked: '已阻塞',
  })
  assert.equal(WORKBENCH_REPORT_TOOL_NAME, 'ntfhjs_workbench_report_stage')
  assert.equal(WORKFLOW_PROMPT_TEMPLATE.includes('{{stageBody}}'), true)
  assert.equal(WORKFLOW_PROMPT_TEMPLATE.includes('{{upstreamArtifacts}}'), true)
  assert.equal(WORKFLOW_PROMPT_TEMPLATE.includes('{{pendingItems}}'), true)
})

test('固定提示词采用现行模板、工具与口径，不把旧版经验或虚假生成器交给阶段代理', () => {
  const promptOf = (stageId) => getWorkflowStage(stageId).promptTemplate
  const allPrompts = WORKFLOW_STAGES.map((stage) => stage.promptTemplate).join('\n')

  // 模板版本以当前安装技能和用户模板目录为准，阶段 1 就应核对现行版本。
  for (const currentTemplate of ['围护结构参数录入表 v7', '室内热源参数表 v18', '房间负荷计算明细模板 v7', '工程计算书模板 v3']) {
    assert.equal(promptOf('project_prep').includes(currentTemplate), true, currentTemplate)
  }

  const envelope = promptOf('envelope_params')
  const classifyAt = envelope.indexOf('tools/envelope_lines.py')
  const userLinesAt = envelope.indexOf('补画/确认门窗线')
  const prepareV7At = envelope.indexOf('准备现行围护结构参数录入表 v7')
  assert.equal(classifyAt >= 0 && classifyAt < userLinesAt && userLinesAt < prepareV7At, true)
  assert.equal(envelope.includes('在工作台保存草稿并点击发布'), true)
  assert.equal(envelope.includes('若文件已由工作台接管或已发布，不得重跑预填覆盖'), true)
  assert.equal(envelope.includes('不直接改固定交接工作簿'), true)
  assert.equal(envelope.includes('不用 v6 及更早旧档'), true)
  assert.equal(allPrompts.includes('围护结构参数录入表 v6 必须'), false)
  assert.equal(allPrompts.includes('室内热源参数表 v17 已由用户回填'), false)

  const compliance = promptOf('envelope_compliance')
  for (const fragment of ['--zone', '--class', '城市不传给该工具', '退出码']) {
    assert.equal(compliance.includes(fragment), true, fragment)
  }

  const gains = promptOf('internal_gains')
  for (const fragment of ['B 备注留给用户', 'A 列', '按表内下拉口径确认劳动强度（静坐、极轻、轻、中等、重）', '无规范明确值', '红字标注', '安装功率密度', '不能称为“规范表查得”']) {
    assert.equal(gains.includes(fragment), true, fragment)
  }
  assert.equal(gains.includes('用户在工作台发布后'), true)
  assert.equal(gains.includes('不直接修改已交接工作簿'), true)
  assert.equal(gains.includes('模板公式列不得手改'), true)
  assert.equal(gains.includes('使用现行 室内热源参数表 v18，不使用 v17 及更早旧档'), true)

  const details = promptOf('room_loads')
  for (const fragment of ['use_hours', '单一连续区间', 'GB 50736-2012 表 H.0.5-1～3', '首小时系数 0', '不是把固定曲线按时刻表整体平移', '非使用时段系数取 0 且列隐藏', '旧的 people.clq/light.X/equip.X 不参与计算']) {
    assert.equal(details.includes(fragment), true, fragment)
  }
  assert.equal(details.includes('列隐藏/平移'), false)

  const book = promptOf('summary_books')
  for (const fragment of ['模板 v3', '鸿业《负荷计算书》格式', 'tools/fill_book.py', '--book', '--details', '技能没有提供的生成器', '8 张表']) {
    assert.equal(book.includes(fragment), true, fragment)
  }
  const surveyUrl = 'https://wj.qq.com/s2/29113098/9pcb/'
  assert.equal(book.split(surveyUrl).length - 1, 1)
  assert.equal(book.includes('只在最后一步完成后发送这一次'), true)
  assert.equal(allPrompts.split(surveyUrl).length - 1, 1)
  assert.equal(allPrompts.includes('不提供固定格式一键生成脚本'), false)
  assert.equal(allPrompts.includes('对应鸿业固定格式，只能按'), false)
})

test('未开始工程返回八阶段空进度；每阶段固定提示词含真实项目、当前高亮和回报约束', async (t) => {
  const fixture = await makeFixture(t)
  const { service, project } = fixture
  const progress = await service.getProgress(project.id)
  assert.equal(progress.projectId, project.id)
  assert.equal(progress.updatedAt, CREATED_AT)
  assert.equal(progress.currentStageId, 'project_prep')
  assert.equal(progress.stages.length, 8)
  for (const [index, stage] of progress.stages.entries()) {
    assert.equal(stage.id, WORKBENCH_STAGE_IDS[index])
    assert.equal(stage.status, 'not_started')
    assert.equal(stage.note, '')
    assert.deepEqual(stage.artifacts, [])
    assert.equal(stage.source, null)
    assert.equal(stage.updatedAt, null)
  }
  // 返回的是视图副本，修改它不影响后续读取。
  progress.stages[0].status = 'completed'
  progress.stages[0].artifacts.push({ path: '假造.md', verified: true })
  assert.equal((await service.getProgress(project.id)).stages[0].status, 'not_started')

  for (const stage of WORKFLOW_STAGES) {
    const prompt = await service.getPrompt({ projectId: project.id, stageId: stage.id })
    assert.equal(prompt.stageId, stage.id)
    assert.equal(prompt.title, stage.title)
    assert.equal(prompt.isCurrent, stage.id === 'project_prep')
    assert.equal(typeof prompt.text, 'string')
    assert.equal(prompt.text.includes(project.name), true)
    assert.equal(prompt.text.includes(project.directory), true)
    assert.equal(prompt.text.includes(project.id), true)
    assert.equal(prompt.text.includes(stage.summary), true)
    assert.equal(prompt.text.includes(stage.completionCondition), true)
    assert.equal(prompt.text.includes(stage.stuckGuidance), true)
    assert.equal(prompt.text.includes(stage.promptTemplate.trim()), true)
    assert.equal(prompt.text.includes(WORKBENCH_REPORT_TOOL_NAME), true)
    assert.equal(prompt.text.includes('当前没有登记为等待用户或已阻塞的阶段。'), true)
    assert.equal(prompt.text.includes('只讨论理论'), true)
    assert.equal(prompt.text.includes('{{'), false)
    if (stage.order > 1) assert.equal(prompt.text.includes('此前阶段尚未登记真实产物'), true)
  }

  const artifact = await writeArtifact(fixture.projectDirectory, '工作台记录/01_开工核对.md')
  assert.equal(path.isAbsolute(artifact), true)
  await service.reportStage({
    projectId: project.id,
    stageId: 'project_prep',
    status: 'completed',
    note: '依赖与资料已核对，范围明确。',
    artifacts: [{ path: artifact, label: '开工核对记录' }],
    source: 'agent',
  })
  await service.reportStage({
    projectId: project.id,
    stageId: 'drawing_basics',
    status: 'waiting_user',
    note: '等待用户补齐 A 栋二层平面图。',
    source: 'agent',
  })
  const firstPrompt = await service.getPrompt({ projectId: project.id, stageId: 'project_prep' })
  assert.equal(firstPrompt.isCurrent, false)
  const secondPrompt = await service.getPrompt({ projectId: project.id, stageId: 'drawing_basics' })
  assert.equal(secondPrompt.isCurrent, true)
  assert.equal(secondPrompt.text.includes('第 2 步 · 图纸识读与基础条件'), true)
  assert.equal(secondPrompt.text.includes('工作台记录/01_开工核对.md'), true)
  assert.equal(secondPrompt.text.includes('开工核对记录'), true)
  assert.equal(secondPrompt.text.includes('已核验文件存在'), true)
  const thirdPrompt = await service.getPrompt({ projectId: project.id, stageId: 'room_selection' })
  assert.equal(thirdPrompt.isCurrent, false)
  assert.equal(thirdPrompt.text.includes('第 2 步 图纸识读与基础条件（等待用户）'), true)
  assert.equal(thirdPrompt.text.includes('等待用户补齐 A 栋二层平面图。'), true)
  // 阶段 2 没有产物，不应伪装为上游交付文件。
  assert.equal(thirdPrompt.text.includes('等待用户补齐 A 栋二层平面图。</'), false)
})

test('回报输入严格校验，失败不改状态；真实产物由宿主核验，用户确认永不升级为已核验', async (t) => {
  const fixture = await makeFixture(t)
  const { service, project, projectDirectory } = fixture
  const base = { projectId: project.id, stageId: 'project_prep', status: 'in_progress', source: 'agent' }

  for (const invalid of [null, undefined, 'project_prep', [], 5]) {
    await assert.rejects(service.reportStage(invalid), hasCode('INVALID_INPUT'))
  }
  for (const [patch, code] of [
    [{ projectId: '' }, 'INVALID_INPUT'],
    [{ projectId: 'missing-project' }, 'PROJECT_NOT_FOUND'],
    [{ stageId: 'not-a-stage' }, 'INVALID_INPUT'],
    [{ status: 'done' }, 'INVALID_INPUT'],
    [{ source: 'system' }, 'INVALID_INPUT'],
    [{ status: 'waiting_user', note: '   ' }, 'INVALID_INPUT'],
    [{ status: 'blocked' }, 'INVALID_INPUT'],
    [{ status: 'completed' }, 'INVALID_INPUT'],
    [{ status: 'in_progress', note: 42 }, 'INVALID_INPUT'],
    [{ status: 'in_progress', artifacts: 'a.md' }, 'INVALID_INPUT'],
    [{ status: 'in_progress', artifacts: [{}] }, 'INVALID_INPUT'],
    [{ status: 'in_progress', artifacts: [{ path: '   ' }] }, 'INVALID_INPUT'],
    [{ status: 'in_progress', artifacts: [{ path: 'a.md', label: 3 }] }, 'INVALID_INPUT'],
  ]) {
    await assert.rejects(service.reportStage({ ...base, ...patch }), hasCode(code))
  }
  for (const invalidInput of [null, undefined, '', '   ', 42]) {
    await assert.rejects(service.getProgress(invalidInput), hasCode('INVALID_INPUT'))
  }
  await assert.rejects(service.getProgress('missing-project'), hasCode('PROJECT_NOT_FOUND'))
  for (const stageId of ['', 'unknown', null, 8]) {
    await assert.rejects(service.getPrompt({ projectId: project.id, stageId }), hasCode('INVALID_INPUT'))
  }

  await fs.mkdir(path.join(projectDirectory, '报告', '只有目录'), { recursive: true })
  const outside = await writeArtifact(fixture.root, '外部/secret.md')
  for (const artifactPath of ['报告/不存在.md', '报告/只有目录', '../外部/secret.md', outside]) {
    await assert.rejects(
      service.reportStage({ ...base, status: 'completed', artifacts: [{ path: artifactPath }] }),
      hasCode('INVALID_INPUT'),
    )
  }
  const untouched = await service.getProgress(project.id)
  assert.equal(untouched.stages[0].status, 'not_started')
  assert.equal(untouched.stages[0].source, null)
  assert.equal(untouched.updatedAt, CREATED_AT)

  const inside = await writeArtifact(projectDirectory, '报告/围护结果.md')
  fixture.setNow('2026-12-27T09:10:00.000Z')
  const afterAgent = await service.reportStage({
    projectId: project.id,
    stageId: 'project_prep',
    status: 'completed',
    note: '  保留首尾空白与换行\n第二行  ',
    artifacts: [
      { path: inside, label: '  围护结果  ', verified: false, ignoredExtra: true },
      { path: '报告/围护结果.md' },
    ],
    source: 'agent',
  })
  assert.equal(afterAgent.stages[0].status, 'completed')
  assert.equal(afterAgent.stages[0].source, 'agent')
  assert.equal(afterAgent.stages[0].updatedAt, '2026-12-27T09:10:00.000Z')
  assert.equal(afterAgent.updatedAt, '2026-12-27T09:10:00.000Z')
  assert.equal(afterAgent.stages[0].note, '  保留首尾空白与换行\n第二行  ')
  assert.deepEqual(afterAgent.stages[0].artifacts, [
    { path: '报告/围护结果.md', label: '围护结果', verified: true },
    { path: '报告/围护结果.md', verified: true },
  ])
  assert.equal(afterAgent.currentStageId, 'drawing_basics')

  fixture.setNow('2026-12-27T09:20:00.000Z')
  const afterUser = await service.reportStage({
    projectId: project.id,
    stageId: 'drawing_basics',
    status: 'completed',
    note: '用户核对图纸版本后人工确认。',
    artifacts: [{ path: '报告/围护结果.md', verified: true }],
    source: 'user',
  })
  assert.equal(afterUser.stages[1].status, 'completed')
  assert.equal(afterUser.stages[1].source, 'user')
  assert.deepEqual(afterUser.stages[1].artifacts, [{ path: '报告/围护结果.md', verified: false }])
  assert.equal(afterUser.currentStageId, 'room_selection')

  fixture.setNow('2026-12-27T09:30:00.000Z')
  const userWithoutFile = await service.reportStage({
    projectId: project.id,
    stageId: 'room_selection',
    status: 'completed',
    note: '用户人工确认，没有机器可核验文件。',
    source: 'user',
  })
  assert.equal(userWithoutFile.stages[2].status, 'completed')
  assert.equal(userWithoutFile.stages[2].source, 'user')
  assert.deepEqual(userWithoutFile.stages[2].artifacts, [])
  assert.equal(userWithoutFile.stages[2].updatedAt, '2026-12-27T09:30:00.000Z')
  assert.equal(userWithoutFile.currentStageId, 'envelope_params')
  // 空产物的人工确认再次读取不能被误降级；它本来就不是宿主核验。
  assert.deepEqual(await service.getProgress(project.id), userWithoutFile)
})

test('删除/替换交付文件后读取会核验失效、只说明一次并降级无产物的代理完成；重新登记可恢复', async (t) => {
  const fixture = await makeFixture(t)
  const { service, project, projectDirectory } = fixture
  const firstFile = await writeArtifact(projectDirectory, '成果/围护.md')
  await writeArtifact(projectDirectory, '成果/合规.txt')
  fixture.setNow('2026-12-27T10:00:00.000Z')
  const initial = await service.reportStage({
    projectId: project.id,
    stageId: 'project_prep',
    status: 'completed',
    note: '两份交付文件已核对。',
    artifacts: [{ path: '成果/围护.md' }, { path: '成果/合规.txt' }],
    source: 'agent',
  })
  assert.equal(initial.stages[0].status, 'completed')
  assert.equal(initial.stages[0].artifacts.every((artifact) => artifact.verified), true)
  assert.equal(initial.currentStageId, 'drawing_basics')

  fixture.setNow('2026-12-27T10:10:00.000Z')
  await fs.rm(firstFile)
  const oneMissing = await service.getProgress(project.id)
  assert.equal(oneMissing.stages[0].status, 'completed')
  assert.equal(oneMissing.stages[0].source, 'agent')
  assert.deepEqual(oneMissing.stages[0].artifacts, [
    { path: '成果/围护.md', verified: false },
    { path: '成果/合规.txt', verified: true },
  ])
  assert.equal(oneMissing.stages[0].updatedAt, '2026-12-27T10:10:00.000Z')
  assert.equal(oneMissing.updatedAt, '2026-12-27T10:10:00.000Z')
  assert.equal(oneMissing.stages[0].note.includes('两份交付文件已核对。'), true)
  assert.equal(oneMissing.stages[0].note.includes('成果/围护.md'), true)
  assert.equal(oneMissing.currentStageId, 'drawing_basics')
  assert.deepEqual(await service.getProgress(project.id), oneMissing)
  assert.equal(oneMissing.stages[0].note.split('原已核验产物已失效').length - 1, 1)

  fixture.setNow('2026-12-27T10:20:00.000Z')
  // 把第二个文件替换成目录：存在但不再是普通文件，同样失效并触发降级。
  await fs.rm(path.join(projectDirectory, '成果', '合规.txt'))
  await fs.mkdir(path.join(projectDirectory, '成果', '合规.txt'))
  const noneVerified = await service.getProgress(project.id)
  assert.equal(noneVerified.stages[0].status, 'blocked')
  assert.equal(noneVerified.stages[0].source, 'agent')
  assert.deepEqual(noneVerified.stages[0].artifacts, [
    { path: '成果/围护.md', verified: false },
    { path: '成果/合规.txt', verified: false },
  ])
  assert.equal(noneVerified.stages[0].updatedAt, '2026-12-27T10:20:00.000Z')
  assert.equal(noneVerified.updatedAt, '2026-12-27T10:20:00.000Z')
  assert.equal(noneVerified.currentStageId, 'project_prep')
  assert.equal(noneVerified.stages[0].note.includes('原登记为已完成'), true)
  assert.equal(noneVerified.stages[0].note.includes('已阻塞'), true)
  assert.equal(noneVerified.stages[0].note.split('原已核验产物已失效').length - 1, 2)
  const stable = await service.getProgress(project.id)
  assert.deepEqual(stable, noneVerified)

  // 文件恢复后不会自动把“已失效”翻回“已核验”，必须重新如实登记。
  await fs.rm(path.join(projectDirectory, '成果', '合规.txt'), { recursive: true })
  await writeArtifact(projectDirectory, '成果/围护.md')
  await writeArtifact(projectDirectory, '成果/合规.txt')
  const stillBlocked = await service.getProgress(project.id)
  assert.deepEqual(stillBlocked, noneVerified)

  fixture.setNow('2026-12-27T10:30:00.000Z')
  const restored = await service.reportStage({
    projectId: project.id,
    stageId: 'project_prep',
    status: 'completed',
    note: '补齐两个文件后重新核验。',
    artifacts: [{ path: '成果/围护.md' }, { path: '成果/合规.txt' }],
    source: 'agent',
  })
  assert.equal(restored.stages[0].status, 'completed')
  assert.equal(restored.stages[0].artifacts.every((artifact) => artifact.verified), true)
  assert.equal(restored.stages[0].note, '补齐两个文件后重新核验。')
  assert.equal(restored.updatedAt, '2026-12-27T10:30:00.000Z')
  assert.equal(restored.currentStageId, 'drawing_basics')
})

test('工程内 junction 指向工程外时仍拒绝登记，不能绕过 realpath 核验', async (t) => {
  const fixture = await makeFixture(t)
  const outsideDirectory = path.join(fixture.root, '外部目录')
  await fs.mkdir(outsideDirectory, { recursive: true })
  await fs.writeFile(path.join(outsideDirectory, 'secret.md'), '不应被登记\n', 'utf8')
  try {
    await fs.symlink(outsideDirectory, path.join(fixture.projectDirectory, 'linked-outside'), 'junction')
  } catch (error) {
    if (['EPERM', 'EACCES', 'UNKNOWN', 'EINVAL'].includes(error?.code)) {
      t.skip(`当前主机不能建立 junction：${error.code}`)
      return
    }
    throw error
  }
  await assert.rejects(
    fixture.service.reportStage({
      projectId: fixture.project.id,
      stageId: 'project_prep',
      status: 'completed',
      artifacts: [{ path: 'linked-outside/secret.md' }],
      source: 'agent',
    }),
    (error) => error instanceof WorkbenchError && error.code === 'INVALID_INPUT' && error.details?.reason === 'outside-project',
  )
  assert.equal((await fixture.service.getProgress(fixture.project.id)).stages[0].status, 'not_started')
})

test('文件存储按工程隔离并跨实例读回；损坏 JSON 报 STORAGE_CORRUPT 且不覆盖原文件', async (t) => {
  const fixture = await makeFixture(t)
  const store = createFileWorkflowProgressStore({ directory: fixture.storeDirectory })
  const writer = fixture.makeService(store)
  await writeArtifact(fixture.projectDirectory, '工作台记录/已保存.md')
  fixture.setNow('2026-12-27T11:00:00.000Z')
  const saved = await writer.reportStage({
    projectId: fixture.project.id,
    stageId: 'project_prep',
    status: 'in_progress',
    note: '第一次写入',
    artifacts: [{ path: '工作台记录/已保存.md', label: '已保存' }],
    source: 'agent',
  })
  const files = await fs.readdir(fixture.storeDirectory)
  assert.equal(files.length, 1)
  assert.match(files[0], /^workflow-[0-9a-f]{64}\.json$/)
  assert.equal(files[0].includes(fixture.project.id), false)
  const filePath = path.join(fixture.storeDirectory, files[0])
  const raw = await fs.readFile(filePath, 'utf8')
  assert.equal(raw.includes(fixture.project.directory), false)
  const stored = JSON.parse(raw)
  assert.equal(stored.version, 1)
  assert.equal(stored.projectId, fixture.project.id)
  assert.equal(stored.stages[0].artifacts[0].path, '工作台记录/已保存.md')
  assert.equal(stored.stages[0].artifacts[0].verified, true)

  const reader = fixture.makeService(createFileWorkflowProgressStore({ directory: fixture.storeDirectory }))
  assert.deepEqual(await reader.getProgress(fixture.project.id), saved)
  fixture.setNow('2026-12-27T11:05:00.000Z')
  const overwritten = await writer.reportStage({
    projectId: fixture.project.id,
    stageId: 'drawing_basics',
    status: 'waiting_user',
    note: '等待用户补平面图。',
    source: 'agent',
  })
  assert.deepEqual(await reader.getProgress(fixture.project.id), overwritten)
  assert.equal((await fs.readdir(fixture.storeDirectory)).filter((name) => name.endsWith('.tmp')).length, 0)

  const corruptText = '{这不是有效 JSON'
  await fs.writeFile(filePath, corruptText, 'utf8')
  await assert.rejects(reader.getProgress(fixture.project.id), hasCode('STORAGE_CORRUPT'))
  assert.equal(await fs.readFile(filePath, 'utf8'), corruptText)
  await fs.writeFile(filePath, JSON.stringify({ version: 2, projectId: fixture.project.id }), 'utf8')
  await assert.rejects(reader.getProgress(fixture.project.id), hasCode('STORAGE_CORRUPT'))
  assert.throws(() => createFileWorkflowProgressStore({ directory: 'relative-state-dir' }), hasCode('INVALID_INPUT'))
})

test('同工程并发回报被串行化，慢存储也不会丢失更新或以旧覆盖新', async (t) => {
  const fixture = await makeFixture(t)
  const memory = createMemoryWorkflowProgressStore()
  let active = 0
  let maxActive = 0
  let saves = 0
  const slowStore = {
    async load(projectId) {
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        await sleep(2)
        return await memory.load(projectId)
      } finally {
        active -= 1
      }
    },
    async save(record) {
      active += 1
      maxActive = Math.max(maxActive, active)
      try {
        await sleep(2)
        saves += 1
        await memory.save(record)
      } finally {
        active -= 1
      }
    },
  }
  const service = fixture.makeService(slowStore)
  const calls = Array.from({ length: 12 }, (_, index) => service.reportStage({
    projectId: fixture.project.id,
    stageId: 'project_prep',
    status: 'in_progress',
    note: `并发回报 ${index}`,
    source: 'agent',
  }))
  const views = await Promise.all(calls)
  assert.equal(maxActive, 1)
  assert.equal(saves, 12)
  assert.equal(views.length, 12)
  const final = await service.getProgress(fixture.project.id)
  assert.equal(final.stages[0].note, '并发回报 11')
  assert.equal(final.stages[0].status, 'in_progress')
  assert.equal(final.stages[0].updatedAt, '2026-12-27T09:00:00.000Z')
  assert.equal((await memory.load(fixture.project.id)).stages[0].note, '并发回报 11')
})

function assertReportToolShape(definition) {
  assert.equal(definition.name, WORKBENCH_REPORT_TOOL_NAME)
  assert.equal(typeof definition.description, 'string')
  assert.equal(definition.parameters.type, 'object')
  assert.deepEqual(definition.parameters.required, ['projectId', 'stageId', 'status'])
  assert.deepEqual(definition.parameters.properties.stageId.enum, [...WORKBENCH_STAGE_IDS])
  assert.deepEqual(definition.parameters.properties.status.enum, [...WORKBENCH_STAGE_STATUSES])
  assert.equal(definition.parameters.additionalProperties, false)
  assert.equal('source' in definition.parameters.properties, false)
  assert.equal('verified' in definition.parameters.properties.artifacts.items.properties, false)
  assert.equal(definition.output.schema.type, 'object')
  assert.deepEqual(definition.output.schema.required, ['ok', 'text', 'projectId', 'stageId', 'status', 'source', 'note', 'artifacts', 'updatedAt', 'currentStageId', 'allCompleted'])
  assert.deepEqual(definition.output.schema.properties.artifacts.items.properties.verified, { type: 'boolean', const: true })
  assert.equal(typeof definition.execute, 'function')
  assert.equal(typeof definition.output.render, 'function')
}

test('宿主工具强制 source=agent、忽略伪造的 verified，返回可读结果与 lossless 状态字段', async (t) => {
  const fixture = await makeFixture(t)
  const { service, project } = fixture
  await writeArtifact(fixture.projectDirectory, '工作台记录/核对结果.md')
  const definition = createWorkflowReportToolDefinition(service)
  assertReportToolShape(definition)
  const result = await definition.execute({
    projectId: project.id,
    stageId: 'project_prep',
    status: 'completed',
    note: '产物已保存并核对。',
    artifacts: [{ path: '工作台记录/核对结果.md', label: '核对结果', verified: false }],
    source: 'user',
  })
  assert.equal(result.ok, true)
  assert.equal(result.source, 'agent')
  assert.equal(result.status, 'completed')
  assert.equal(result.stageId, 'project_prep')
  assert.equal(result.currentStageId, 'drawing_basics')
  assert.equal(result.allCompleted, false)
  assert.equal(result.note, '产物已保存并核对。')
  assert.deepEqual(result.artifacts, [{ path: '工作台记录/核对结果.md', label: '核对结果', verified: true }])
  assert.equal(result.text.includes('已由 Agent 登记'), true)
  assert.equal(result.text.includes('宿主已核验存在于工程目录内的产物'), true)
  assert.equal(result.text.includes('不代替对公式、数值与内容正确性的复核'), true)
  assert.deepEqual(definition.output.render({}, result), [{ type: 'text', text: result.text }])
  assert.deepEqual(definition.output.render({}, { text: '  ' }), [{ type: 'text', text: '已登记阶段进度。' }])
  const view = await service.getProgress(project.id)
  assert.equal(view.stages[0].source, 'agent')
  assert.equal(view.stages[0].artifacts[0].verified, true)

  await assert.rejects(definition.execute({
    projectId: project.id,
    stageId: 'drawing_basics',
    status: 'completed',
    artifacts: [{ path: '不存在.md' }],
  }), hasCode('INVALID_INPUT'))
  await assert.rejects(definition.execute({
    projectId: project.id,
    stageId: 'drawing_basics',
    status: 'blocked',
  }), hasCode('INVALID_INPUT'))
  assert.deepEqual(await service.getProgress(project.id), view)

  let last
  for (const stageId of WORKBENCH_STAGE_IDS.slice(1)) {
    last = await definition.execute({
      projectId: project.id,
      stageId,
      status: 'completed',
      note: '已完成本阶段并保存真实核对记录。',
      artifacts: [{ path: '工作台记录/核对结果.md' }],
    })
    assert.equal(last.source, 'agent')
    assert.equal(last.status, 'completed')
  }
  assert.equal(last.allCompleted, true)
  assert.equal(last.currentStageId, '')
  assert.equal(last.text.includes('全部八个阶段已完成'), true)
  const allDone = await service.getProgress(project.id)
  assert.equal(allDone.currentStageId, null)
  assert.equal(allDone.stages.every((stage) => stage.status === 'completed' && stage.source === 'agent'), true)
  const prompt = await service.getPrompt({ projectId: project.id, stageId: 'summary_books' })
  assert.equal(prompt.isCurrent, false)
  assert.equal(prompt.text.includes('全部八个阶段已完成，当前没有待推进阶段。'), true)
})

test('工具按 Cordis inject/effect 作用域注册并可清理；缺少 tools 只告警不使宿主崩溃', async (t) => {
  const fixture = await makeFixture(t)
  const definition = createWorkflowReportToolDefinition(fixture.service)
  let registered
  let disposed = false
  let registeredScope
  const scope = {
    tools: {
      register(value) {
        registered = value
        return () => { disposed = true }
      },
    },
    effect(callback) {
      registeredScope = callback()
      return () => registeredScope?.()
    },
  }
  let deps
  const ctx = {
    inject(names, callback) {
      deps = names
      callback(scope)
    },
  }
  registerWorkflowReportTool(ctx, fixture.service)
  assert.deepEqual(deps, ['tools'])
  assertReportToolShape(registered)
  assert.equal(typeof registeredScope, 'function')
  registeredScope()
  assert.equal(disposed, true)

  const errors = []
  const warnings = []
  registerWorkflowReportTool({
    inject(_names, callback) { callback({}) },
  }, fixture.service, {
    onError: (error) => errors.push(error),
    logger: { warn: (message) => warnings.push(message) },
  })
  assert.equal(errors.length, 1)
  assert.equal(errors[0].message.includes('tools'), true)
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].includes('阶段回报工具未注册'), true)

  // 无 inject 时回退到 ctx.get('tools')，也支持依赖容器只用 get 暴露服务。
  let fallbackRegistration
  registerWorkflowReportTool({
    get(name) {
      if (name !== 'tools') return undefined
      return { register(value) { fallbackRegistration = value; return () => undefined } }
    },
  }, fixture.service)
  assertReportToolShape(fallbackRegistration)
})

test('02 项目作用域适配器固定写 workflow.json，经 service 往返并原样上抛损坏/工程不存在错误', async (t) => {
  const fixture = await makeFixture(t)
  const { project, service } = fixture
  const projectFiles = new Map([[project.id, new Map()]])
  const reads = []
  const writes = []
  const scopes = {
    async projectScope(projectId) {
      const files = projectFiles.get(projectId)
      if (!files) throw new WorkbenchError('PROJECT_NOT_FOUND', '02 项目库：工程不存在。')
      return {
        projectId,
        async readJson(name) {
          reads.push([projectId, name])
          return files.has(name) ? structuredClone(files.get(name)) : undefined
        },
        async writeJson(name, value) {
          writes.push([projectId, name])
          // 真实 02 会做 JSON 序列化与原子写；替身同样隔离调用方对象，便于验证没有隐式共享。
          files.set(name, JSON.parse(JSON.stringify(value)))
        },
      }
    },
  }
  const durable = createProjectScopeWorkflowProgressStore({ scopes })
  const deps = {
    getProject: (projectId) => fixture.projects.get(projectId),
    now: () => new Date(CREATED_AT),
  }
  const first = createWorkflowService({ ...deps, store: durable })
  assert.equal((await first.getProgress(project.id)).currentStageId, 'project_prep')
  await writeArtifact(project.directory, '工作台记录/适配器检查.md')
  await first.reportStage({
    projectId: project.id,
    stageId: 'drawing_basics',
    status: 'completed',
    source: 'agent',
    artifacts: [{ path: '工作台记录/适配器检查.md' }],
  })
  assert.deepEqual(writes, [[project.id, 'workflow.json']])
  assert.equal(reads.every(([, name]) => name === 'workflow.json'), true)
  assert.equal(projectFiles.get(project.id).has('workflow.json'), true)

  // 新 service + 新适配器只从 02 作用域读取，证明进度不由 service 内存续航。
  const reopened = createWorkflowService({
    ...deps,
    store: createProjectScopeWorkflowProgressStore({ scopes }),
  })
  assert.equal((await reopened.getProgress(project.id)).stages.find((stage) => stage.id === 'drawing_basics').status, 'completed')
  await assert.rejects(createProjectScopeWorkflowProgressStore({ scopes }).load('missing-project'), hasCode('PROJECT_NOT_FOUND'))

  // 作用域中的坏结构必须显式报损坏且不可被 save 覆盖成空进度。
  projectFiles.get(project.id).set('workflow.json', { version: 1, projectId: project.id, stages: [], updatedAt: 'bad' })
  await assert.rejects(reopened.getProgress(project.id), hasCode('STORAGE_CORRUPT'))
  assert.deepEqual(projectFiles.get(project.id).get('workflow.json').stages, [])

  // 若项目库接线时返回别的作用域，立即失败，绝不把工程 A 的进度写到工程 B。
  await assert.rejects(createProjectScopeWorkflowProgressStore({
    scopes: { projectScope: async () => ({ projectId: 'other-project', readJson: async () => undefined, writeJson: async () => undefined }) },
  }).load(project.id), hasCode('INTERNAL_ERROR'))
})
