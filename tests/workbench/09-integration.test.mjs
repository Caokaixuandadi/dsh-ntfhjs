import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ensureIntegratedWorkbench,
  getIntegratedWorkbench,
  getInstalledWorkbenchHost,
  installWorkbenchHost,
  registerWorkbenchReportTool,
} from '../../dist/workbench/esm/host/index.js'
import { WORKBENCH_REPORT_TOOL_NAME } from '../../dist/workbench/esm/core/workflow/index.js'
import { startRpcServer } from './helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SUMMARY_FIXTURE = path.join(HERE, 'fixtures', '04', '北京5层办公-负荷汇总.xlsx')
const ROOMS_FIXTURE = path.join(HERE, 'fixtures', '05', 'rooms-real.json')
const SUMMARY_RELATIVE = ['04_交付', '负荷汇总.xlsx']

async function makeTemp(t, prefix) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}

function routesContext(overrides = {}) {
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
    logger: { warn: (...args) => warnings.push(args.map(String).join(' ')) },
    on(event, listener) {
      if (event !== 'dispose') return undefined
      disposeListeners.push(listener)
      return () => { disposeListeners = disposeListeners.filter((item) => item !== listener) }
    },
    ...overrides,
  }
  return {
    ctx,
    routes,
    warnings,
    opened,
    dispose() {
      const listeners = disposeListeners
      disposeListeners = []
      for (const listener of listeners) listener()
    },
  }
}

test('09 真实装配：宿主 HTTP 上打通项目库、流程、简略表、文件登记与持久化', async (t) => {
  const temp = await makeTemp(t, 'ntfhjs-workbench-09-http-')
  const pluginDataDir = path.join(temp, 'plugin-data')
  const projectDirectory = path.join(temp, '工程 一')
  const host = routesContext()
  const integration = {
    pluginDataDir,
    skillsDirectory: path.join(temp, 'skills'),
    logger: host.ctx.logger,
  }
  const installation = installWorkbenchHost(host.ctx, { integration })
  assert.equal(host.routes.length, 1)
  assert.equal(host.routes[0].path, '/__ntfhjs/workbench/rpc')
  const backend = installation.getBackend()
  assert.ok(backend, '09 必须装配真实 backend，而不是返回 null 或 mock')
  assert.equal(backend.mode, undefined, 'backend 不应伪装成浏览器门面，也不带 mock 标记')
  assert.equal(backend.openFile, undefined)
  assert.equal(typeof backend.getRoomSheetStates, 'function')
  const bundle = getIntegratedWorkbench(host.ctx)
  assert.ok(bundle)
  assert.equal(bundle.backend, backend)
  assert.equal(ensureIntegratedWorkbench(host.ctx, integration), bundle, '同一 ctx 重复 ensure 必须同一实例')

  const server = await startRpcServer(host.routes[0].handler)
  const rpc = async (method, ...params) => {
    const response = await server.rpc({ method, params })
    return { status: response.status, body: await response.json() }
  }
  try {
    const empty = await rpc('listProjects')
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.body, { ok: true, value: [] })

    const created = await rpc('createProject', { name: '集成测试工程', directory: projectDirectory })
    assert.equal(created.status, 200)
    const project = created.body.value
    assert.equal(project.name, '集成测试工程')
    assert.equal(project.directory, path.resolve(projectDirectory))
    assert.equal((await rpc('listProjects')).body.value.length, 1)
    assert.equal((await rpc('getProject', project.id)).body.value.id, project.id)

    const progress = await rpc('getProgress', project.id)
    assert.equal(progress.status, 200)
    assert.equal(progress.body.value.stages.length, 8)
    assert.equal(progress.body.value.currentStageId, 'project_prep')
    const prompt = await rpc('getPrompt', project.id, 'project_prep')
    assert.equal(prompt.status, 200)
    assert.equal(prompt.body.value.stageId, 'project_prep')
    assert.equal(prompt.body.value.isCurrent, true)
    assert.ok(prompt.body.value.text.trim().length > 0)

    const userReport = await rpc('reportStage', {
      projectId: project.id,
      stageId: 'project_prep',
      status: 'completed',
      source: 'user',
      note: '用户手工确认已核对',
      artifacts: [],
    })
    assert.equal(userReport.status, 200)
    assert.equal(userReport.body.value.stages[0].source, 'user')
    const agentForgery = await rpc('reportStage', {
      projectId: project.id,
      stageId: 'drawing_basics',
      status: 'completed',
      source: 'agent',
    })
    assert.equal(agentForgery.status, 400)
    assert.equal(agentForgery.body.error.code, 'INVALID_INPUT')

    const missingSummary = await rpc('getSummary', project.id)
    assert.equal(missingSummary.status, 200)
    assert.equal(missingSummary.body.value.status, 'missing')

    const summaryPath = path.join(projectDirectory, ...SUMMARY_RELATIVE)
    await fs.mkdir(path.dirname(summaryPath), { recursive: true })
    await fs.copyFile(SUMMARY_FIXTURE, summaryPath)
    const ready = await rpc('getSummary', project.id)
    assert.equal(ready.status, 200)
    assert.equal(ready.body.value.status, 'ready')
    assert.equal(ready.body.value.table.rows.length, 27)
    assert.ok(ready.body.value.table.fingerprint)
    const registered = installation.registry.list(project.id)
    assert.ok(registered.some((entry) => entry.path === path.resolve(summaryPath)), '真实摘要读取后必须在宿主登记簿登记源工作簿')
    const opened = await rpc('openFile', { projectId: project.id, path: summaryPath })
    assert.equal(opened.status, 200)
    assert.equal(opened.body.value.opened, true)
    assert.equal(host.opened.length, 1)
    assert.equal(host.opened[0].request.path, path.resolve(summaryPath))

    const states = await rpc(
      'getRoomSheetStates',
      project.id,
      ['1F-01', '2F-05'],
      ready.body.value.table.fingerprint,
    )
    assert.equal(states.status, 200)
    assert.equal(states.body.value.length, 2)
    assert.deepEqual(states.body.value.map((item) => item.roomId), ['1F-01', '2F-05'])
    for (const item of states.body.value) {
      assert.ok(['current', 'needs_generation', 'stale', 'unavailable'].includes(item.state))
    }
    const wrongFingerprint = await rpc('getRoomSheetStates', project.id, ['1F-01'], 'not-the-current-fingerprint')
    assert.equal(wrongFingerprint.status, 400)
    assert.equal(wrongFingerprint.body.error.code, 'SUMMARY_CHANGED')
    const unknownJob = await rpc('getRoomSheetJob', 'missing-job')
    assert.equal(unknownJob.status, 400)
    assert.equal(unknownJob.body.error.code, 'JOB_NOT_FOUND')
    assert.equal((await rpc('getSummary', 'no-such-project')).body.error.code, 'PROJECT_NOT_FOUND')

    installation.dispose()
    assert.equal(host.routes.length, 0)
    assert.equal(getInstalledWorkbenchHost(host.ctx), null)
    assert.equal(getIntegratedWorkbench(host.ctx), null)
    host.dispose()

    // 重新安装（全新 ctx / 全新服务实例）仍从同一宿主数据区读回项目与阶段记录。
    const restarted = routesContext()
    const second = installWorkbenchHost(restarted.ctx, { integration: { ...integration, logger: restarted.ctx.logger } })
    try {
      const projects = await second.getBackend().listProjects()
      assert.equal(projects.length, 1)
      assert.equal(projects[0].id, project.id)
      const afterRestart = await second.getBackend().getProgress(project.id)
      assert.equal(afterRestart.stages[0].status, 'completed')
      assert.equal(afterRestart.stages[0].source, 'user')
      // registerFile 回调在安装时重新绑定到新登记簿，而不是残留第一次安装的旧登记簿。
      const summaryAfterRestart = await second.getBackend().getSummary(project.id)
      assert.equal(summaryAfterRestart.status, 'ready')
      assert.ok(second.registry.list(project.id).some((entry) => entry.path === path.resolve(summaryPath)))
    } finally {
      second.dispose()
      restarted.dispose()
    }
  } finally {
    await server.close()
    if (getInstalledWorkbenchHost(host.ctx)) installation.dispose()
  }
})

test('09 阶段回报工具先注册也能共享同一真实服务，浏览器与 Agent 写同一份进度', async (t) => {
  const temp = await makeTemp(t, 'ntfhjs-workbench-09-tool-')
  const definitions = []
  let disposeListeners = []
  const warnings = []
  const ctx = {
    webServer: { register: () => () => {} },
    logger: { warn: (...args) => warnings.push(args.map(String).join(' ')) },
    tools: {
      register(definition) {
        definitions.push(definition)
        return () => {
          const index = definitions.indexOf(definition)
          if (index >= 0) definitions.splice(index, 1)
        }
      },
    },
    inject(names, callback) {
      if (names.includes('tools')) {
        return callback({
          tools: ctx.tools,
          effect: (fn) => fn(),
        })
      }
      return undefined
    },
    on(event, listener) {
      if (event !== 'dispose') return undefined
      disposeListeners.push(listener)
      return () => { disposeListeners = disposeListeners.filter((item) => item !== listener) }
    },
  }
  const options = {
    pluginDataDir: path.join(temp, 'plugin-data'),
    skillsDirectory: path.join(temp, 'skills'),
    logger: ctx.logger,
  }
  t.after(() => {
    for (const listener of disposeListeners) listener()
  })
  registerWorkbenchReportTool(ctx, options)
  assert.equal(definitions.length, 1)
  assert.equal(definitions[0].name, WORKBENCH_REPORT_TOOL_NAME)
  const bundleBeforeInstall = getIntegratedWorkbench(ctx)
  assert.ok(bundleBeforeInstall)

  const installation = installWorkbenchHost(ctx, { integration: options })
  assert.equal(getIntegratedWorkbench(ctx), bundleBeforeInstall, '安装必须复用工具已创建的业务层')
  assert.equal(installation.getBackend(), bundleBeforeInstall.backend)
  const backend = installation.getBackend()
  try {
    const project = await backend.createProject({
      name: 'Agent 回报工程',
      directory: path.join(temp, '工程 Agent'),
    })
    const artifactRelative = '00_准备/阶段确认.txt'
    const artifactPath = path.join(project.directory, ...artifactRelative.split('/'))
    await fs.mkdir(path.dirname(artifactPath), { recursive: true })
    await fs.writeFile(artifactPath, '阶段真实产物\n', 'utf8')

    const result = await definitions[0].execute({
      projectId: project.id,
      stageId: 'project_prep',
      status: 'completed',
      note: '宿主工具登记：图纸与需求已核对',
      artifacts: [{ path: artifactRelative, label: '阶段确认' }],
    })
    assert.equal(result.ok, true)
    assert.equal(result.source, 'agent')
    assert.equal(result.stageId, 'project_prep')
    assert.equal(result.currentStageId, 'drawing_basics')
    assert.equal(result.artifacts.length, 1)
    assert.equal(result.artifacts[0].verified, true)

    // 与 UI 调的是同一个 workflow 实例/同一份落盘记录。
    const progress = await backend.getProgress(project.id)
    assert.equal(progress.stages[0].status, 'completed')
    assert.equal(progress.stages[0].source, 'agent')
    assert.equal(progress.stages[0].artifacts[0].path, artifactRelative)
    assert.equal(progress.stages[0].artifacts[0].verified, true)
    assert.equal(progress.currentStageId, 'drawing_basics')
    const viaBundle = await bundleBeforeInstall.workflow.getProgress(project.id)
    assert.deepEqual(viaBundle, progress)

    // Agent 工具不能靠参数伪造来源；不存在的产物也不能登记为完成。
    await assert.rejects(
      definitions[0].execute({
        projectId: project.id,
        stageId: 'drawing_basics',
        status: 'completed',
        artifacts: [{ path: '不存在的产物.txt' }],
      }),
      (error) => error?.code === 'INVALID_INPUT' || error?.code === 'ARTIFACT_NOT_FOUND' || error?.code === 'STAGE_COMPLETION_REQUIRES_ARTIFACT',
    )
    const unchanged = await backend.getProgress(project.id)
    assert.equal(unchanged.stages[1].status, 'not_started')
    assert.equal((await backend.getProgress(project.id)).stages[0].source, 'agent')
  } finally {
    installation.dispose()
  }
  assert.equal(definitions.length, 1, '报告工具的注销由宿主工具作用域负责，安装卸载不应越权移除')
})

test('09 真实装配：插件数据根下的 _data 数据库能被计算书工具链发现', async (t) => {
  const temp = await makeTemp(t, 'ntfhjs-workbench-09-data-')
  const pluginDataDir = path.join(temp, 'plugin-data')
  const skillsDirectory = path.join(temp, 'skills')
  const projectDirectory = path.join(temp, '工程 数据')
  const host = routesContext()

  // 按真实安装布局：数据库位于插件数据根的 _data 子目录，工具链其余依赖只补最小占位文件。
  const databaseDirectory = path.join(pluginDataDir, '_data')
  await fs.mkdir(databaseDirectory, { recursive: true })
  await fs.writeFile(path.join(databaseDirectory, '城市气象库.json'), '{}', 'utf8')
  await fs.writeFile(path.join(databaseDirectory, '规范参数库.json'), '{}', 'utf8')
  const toolchainFiles = [
    path.join(skillsDirectory, 'room-load-detail', 'tools', 'fill_room_detail.py'),
    path.join(skillsDirectory, 'room-load-detail', 'tools', 'verify_detail.py'),
    path.join(skillsDirectory, 'room-load-detail', 'assets', '房间负荷计算明细_模板v7.xlsx'),
  ]
  for (const file of toolchainFiles) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, 'placeholder', 'utf8')
  }
  const python = path.join(temp, 'python.exe')
  await fs.writeFile(python, 'placeholder', 'utf8')

  const installation = installWorkbenchHost(host.ctx, {
    integration: { pluginDataDir, skillsDirectory, python, logger: host.ctx.logger },
  })
  try {
    const backend = installation.getBackend()
    const project = await backend.createProject({ name: '数据库路径回归工程', directory: projectDirectory })
    const summaryPath = path.join(projectDirectory, ...SUMMARY_RELATIVE)
    await fs.mkdir(path.dirname(summaryPath), { recursive: true })
    await fs.copyFile(SUMMARY_FIXTURE, summaryPath)
    const roomsPath = path.join(projectDirectory, '03_负荷', '房间参数.json')
    await fs.mkdir(path.dirname(roomsPath), { recursive: true })
    await fs.copyFile(ROOMS_FIXTURE, roomsPath)

    const summary = await backend.getSummary(project.id)
    assert.equal(summary.status, 'ready')
    const states = await backend.getRoomSheetStates(
      project.id,
      ['1F-01', '2F-05'],
      summary.table.fingerprint,
    )
    assert.deepEqual(
      states.map((item) => item.state),
      ['needs_generation', 'needs_generation'],
      '真实 _data 布局应识别工具链；不能再把数据根当数据库目录而误报 missing_database',
    )
  } finally {
    installation.dispose()
    host.dispose()
  }
})
