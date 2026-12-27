/**
 * 06 项目库组件测试（node:test + jsdom + @testing-library/react + user-event）。
 * 被测组件从构建产物 dist/workbench/esm/ui/project-library/index.js 导入，
 * 所以需要先 `npm run build:workbench`（或直接 `npm run check:workbench`）。
 */
import './06-test-setup.mjs'
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const esm = '../../dist/workbench/esm'
const { ProjectLibrary } = await import(`${esm}/ui/project-library/index.js`)
const { WORKBENCH_STAGE_IDS } = await import(`${esm}/contracts/types.js`)
const { WorkbenchError } = await import(`${esm}/contracts/errors.js`)

const CREATED_AT = '2026-12-26T08:30:00.000Z'
const UPDATED_AT = '2026-12-26T09:45:00.000Z'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

function makeProject(id, name, directory = `D:\\工程资料\\${name}`) {
  return { id, name, directory, createdAt: CREATED_AT, updatedAt: UPDATED_AT }
}

function makeProgress(projectId, statuses, currentStageId, updatedAt = UPDATED_AT) {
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
    updatedAt,
  }
}

const ALL_DONE = Array(8).fill('completed')

function baseApi(overrides = {}) {
  return {
    mode: 'live',
    listProjects: async () => [],
    getProgress: async (projectId) => makeProgress(projectId, [], 'project_prep'),
    createProject: async () => {
      throw new Error('测试没有提供 createProject 实现')
    },
    ...overrides,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function renderLibrary(api, onOpenProject) {
  return render(createElement(ProjectLibrary, onOpenProject ? { api, onOpenProject } : { api }))
}

async function openNewProjectDialog(user) {
  const trigger = screen.getAllByRole('button', { name: '新建项目' })[0]
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: '新建项目' })
  return { trigger, dialog }
}

function fieldsOf(dialog) {
  return {
    nameInput: within(dialog).getByLabelText(/^项目名称/),
    directoryInput: within(dialog).getByLabelText(/^项目目录/),
  }
}

function submitButton(dialog) {
  return within(dialog).getByRole('button', { name: '创建并打开' })
}

test('加载中有占位；空列表显示引导性空状态（不是空表格），并提供新建入口', async () => {
  const listGate = deferred()
  let listCalls = 0
  const api = baseApi({
    listProjects: () => {
      listCalls += 1
      return listGate.promise
    },
  })
  renderLibrary(api)

  // 首帧：加载占位、还没有列表
  assert.ok(screen.getByText('正在读取项目列表…'))
  assert.equal(screen.getByRole('status').getAttribute('aria-busy'), 'true')
  assert.equal(screen.queryByRole('heading', { name: '我的项目' }), null)
  assert.equal(screen.queryByRole('table'), null)
  await waitFor(() => assert.equal(listCalls, 1))
  // 加载未结束前仍停留在占位状态，不会闪出空态
  assert.ok(screen.getByText('正在读取项目列表…'))
  assert.equal(screen.queryByRole('heading', { name: '还没有项目' }), null)

  await act(async () => {
    listGate.resolve([])
  })

  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  assert.match(screen.getByText(/新建一个负荷计算项目/).textContent, /八个阶段/)
  const newButtons = screen.getAllByRole('button', { name: '新建项目' })
  assert.ok(newButtons.length >= 1)
  assert.equal(screen.queryByRole('article'), null)
  assert.equal(screen.queryByRole('table'), null)
  assert.equal(screen.queryByText('正在读取项目列表…'), null)
})

test('mock 门面显眼标注「模拟数据（非真实工程）」并展示 notice 细节；live 门面不显示提示', async () => {
  const mockApi = {
    ...baseApi({ listProjects: async () => [] }),
    mode: 'mock',
    notice: '模拟数据（非真实工程）：以下是演示项目，只用于确认布局与交互。',
  }
  const first = renderLibrary(mockApi)
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const note = screen.getByRole('note', { name: '模拟数据（非真实工程）' })
  assert.match(note.textContent, /模拟数据（非真实工程）/)
  assert.match(note.textContent, /以下是演示项目，只用于确认布局与交互。/)
  first.unmount()

  renderLibrary(baseApi({ listProjects: async () => [] }))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  assert.equal(screen.queryByRole('note'), null)
  assert.equal(document.body.textContent.includes('模拟数据'), false)
})

test('已有项目：渲染名称、目录、创建/修改时间，并逐项显示阶段进度（含全部完成）', async () => {
  const p1 = makeProject('p1', '星河办公楼空调工程', 'D:\\工程资料\\星河办公楼')
  const p2 = makeProject('p2', '滨江酒店空调改造', 'E:\\工程资料\\滨江酒店')
  const progressCalls = []
  const api = baseApi({
    listProjects: async () => [p1, p2],
    getProgress: async (projectId) => {
      progressCalls.push(projectId)
      if (projectId === 'p1') {
        return makeProgress(
          'p1',
          ['completed', 'completed', 'completed', 'in_progress', 'blocked', 'waiting_user', 'not_started', 'not_started'],
          'envelope_params',
        )
      }
      return makeProgress('p2', ALL_DONE, null)
    },
  })
  renderLibrary(api)

  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))
  assert.equal(screen.getByText('共 2 个项目').textContent, '共 2 个项目')

  const card1 = screen.getByRole('article', { name: '项目：星河办公楼空调工程' })
  const card2 = screen.getByRole('article', { name: '项目：滨江酒店空调改造' })
  assert.ok(within(card1).getByRole('heading', { name: '星河办公楼空调工程', level: 3 }))
  assert.ok(within(card1).getByText('D:\\工程资料\\星河办公楼'))
  assert.ok(within(card2).getByText('E:\\工程资料\\滨江酒店'))
  for (const [card, project] of [[card1, p1], [card2, p2]]) {
    const times = card.querySelectorAll('time')
    assert.equal(times.length, 2)
    assert.equal(times[0].getAttribute('datetime'), project.createdAt)
    assert.equal(times[1].getAttribute('datetime'), project.updatedAt)
    assert.match(card.textContent, /创建于/)
    assert.match(card.textContent, /最近修改/)
  }

  // p1：3/8 完成，当前阶段 围护参数（进行中）
  const bar1 = await within(card1).findByRole('progressbar', { name: '「星河办公楼空调工程」阶段完成度' })
  assert.equal(bar1.getAttribute('aria-valuenow'), '3')
  assert.equal(bar1.getAttribute('aria-valuemax'), '8')
  assert.equal(bar1.getAttribute('aria-valuemin'), '0')
  assert.equal(bar1.getAttribute('aria-valuetext'), '已完成 3 / 8 个阶段')
  assert.match(card1.textContent, /3\s*\/\s*8 已完成/)
  assert.ok(within(card1).getByText('围护参数'))
  assert.ok(within(card1).getByText('进行中'))
  assert.match(card1.textContent, /当前阶段/)
  const fill1 = bar1.querySelector('.ntfhjs-pl-bar-fill')
  assert.equal(fill1.style.width, '38%')

  // p2：全部 8 步完成
  const bar2 = await within(card2).findByRole('progressbar', { name: '「滨江酒店空调改造」阶段完成度' })
  assert.equal(bar2.getAttribute('aria-valuenow'), '8')
  assert.equal(bar2.getAttribute('aria-valuetext'), '已完成 8 / 8 个阶段')
  assert.match(card2.textContent, /8\s*\/\s*8 已完成/)
  assert.match(card2.textContent, /全部 8 个阶段已完成/)
  assert.equal(bar2.querySelector('.ntfhjs-pl-bar-fill').style.width, '100%')
  assert.equal(card2.textContent.includes('当前阶段'), false)

  // 每个项目各调用一次，按传入的 id 取进度
  assert.deepEqual([...progressCalls].sort(), ['p1', 'p2'])
  // 没有删除/重命名/同步等做不到的按钮
  assert.equal(screen.queryByRole('button', { name: /删除|重命名|同步|云端/ }), null)
  assert.equal(screen.queryByText('进度暂不可用'), null)
})

test('单个项目进度读取失败：只把该卡片标为“进度暂不可用”，错误可读、可重试，不影响列表和其他卡片', async () => {
  const user = userEvent.setup()
  const p1 = makeProject('p1', '星河办公楼空调工程')
  const p2 = makeProject('p2', '滨江酒店空调改造')
  let p2Attempts = 0
  const opened = []
  const api = baseApi({
    listProjects: async () => [p1, p2],
    getProgress: async (projectId) => {
      if (projectId === 'p1') {
        return makeProgress('p1', ['completed', 'completed', 'completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started'], 'envelope_params')
      }
      p2Attempts += 1
      if (p2Attempts === 1) throw new WorkbenchError('BACKEND_UNAVAILABLE', '滨江酒店的阶段进度暂时读取不到。')
      return makeProgress('p2', ['completed', 'completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'room_selection')
    },
  })
  renderLibrary(api, (id) => opened.push(id))

  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))
  const card1 = screen.getByRole('article', { name: '项目：星河办公楼空调工程' })
  const card2 = screen.getByRole('article', { name: '项目：滨江酒店空调改造' })

  await within(card1).findByRole('progressbar')
  await within(card2).findByText('进度暂不可用')
  assert.ok(within(card2).getByText('滨江酒店的阶段进度暂时读取不到。'))
  assert.equal(within(card2).queryByRole('progressbar'), null)
  // 整个项目库仍在，A 卡进度正常，列表级错误态没有出现
  assert.ok(screen.getByRole('heading', { name: '我的项目' }))
  assert.ok(within(card1).getByRole('progressbar'))
  assert.equal(screen.queryByRole('heading', { name: '项目列表读取失败' }), null)
  assert.equal(within(card1).queryByText('进度暂不可用'), null)

  const retry = within(card2).getByRole('button', { name: '重试读取「滨江酒店空调改造」的阶段进度' })
  await user.click(retry)

  const bar2 = await within(card2).findByRole('progressbar', { name: '「滨江酒店空调改造」阶段完成度' })
  assert.equal(bar2.getAttribute('aria-valuenow'), '2')
  assert.equal(bar2.getAttribute('aria-valuetext'), '已完成 2 / 8 个阶段')
  assert.ok(within(card2).getByText('房间框选'))
  assert.ok(within(card2).getByText('进行中'))
  assert.equal(within(card2).queryByText('进度暂不可用'), null)
  assert.equal(p2Attempts, 2)
  assert.equal(within(card1).getByRole('progressbar').getAttribute('aria-valuenow'), '3')
  // 点“重试”不能误触打开项目
  assert.deepEqual(opened, [])
})

test('返回的进度不属于当前项目时不展示、不猜测，只提示该卡片不可用', async () => {
  const p1 = makeProject('p1', '星河办公楼空调工程')
  const api = baseApi({
    listProjects: async () => [p1],
    // 后端错把另一个项目的全完成进度返回给 p1
    getProgress: async () => makeProgress('another-project', ALL_DONE, null),
  })
  renderLibrary(api)

  const card = await screen.findByRole('article', { name: '项目：星河办公楼空调工程' })
  assert.ok(await within(card).findByText('返回的阶段进度不属于当前项目，已忽略该结果。'))
  assert.ok(within(card).getByText('进度暂不可用'))
  assert.equal(within(card).queryByRole('progressbar'), null)
  assert.equal(card.textContent.includes('全部 8 个阶段已完成'), false)
  assert.ok(within(card).getByRole('button', { name: '重试读取「星河办公楼空调工程」的阶段进度' }))
})

test('列表读取失败显示真实错误与错误码并可重试；重试成功后恢复正常列表', async () => {
  const user = userEvent.setup()
  const p1 = makeProject('p1', '星河办公楼空调工程')
  let attempts = 0
  const api = baseApi({
    listProjects: async () => {
      attempts += 1
      if (attempts === 1) throw new WorkbenchError('BACKEND_UNAVAILABLE', '工作台后端服务尚未接入，请稍后再试。')
      return [p1]
    },
    getProgress: async (projectId) => makeProgress(projectId, ['completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'drawing_basics'),
  })
  renderLibrary(api)

  const alert = await screen.findByRole('alert')
  assert.match(alert.textContent, /项目列表读取失败/)
  assert.match(alert.textContent, /工作台后端服务尚未接入，请稍后再试。/)
  assert.match(alert.textContent, /错误码：BACKEND_UNAVAILABLE/)
  assert.equal(screen.queryByRole('heading', { name: '我的项目' }), null)
  assert.equal(screen.queryByText(p1.name), null)
  assert.equal(screen.queryByRole('article'), null)
  assert.equal(attempts, 1)

  await user.click(screen.getByRole('button', { name: '重试' }))

  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))
  assert.equal(screen.queryByRole('alert'), null)
  assert.equal(attempts, 2)
  const card = screen.getByRole('article', { name: '项目：星河办公楼空调工程' })
  const bar = await within(card).findByRole('progressbar')
  assert.equal(bar.getAttribute('aria-valuenow'), '1')
  assert.ok(within(card).getByText('图纸基础'))
})

test('切换 api：重新加载时清空旧卡片与旧进度，旧请求的迟到结果不会串进新列表；错误态不显示残留卡片', async () => {
  const pOld = makeProject('p-old', '旧项目不应残留')
  const pNew = makeProject('p-new', '新项目星河办公楼')
  const oldProgressGate = deferred()
  const apiOld = baseApi({
    listProjects: async () => [pOld],
    getProgress: () => oldProgressGate.promise,
  })
  const apiNew = baseApi({
    listProjects: async () => [pNew],
    getProgress: async (projectId) => makeProgress(projectId, ['completed', 'completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'room_selection'),
  })
  const view = renderLibrary(apiOld)
  const oldCard = await screen.findByRole('article', { name: '项目：旧项目不应残留' })
  assert.ok(within(oldCard).getByText('正在读取阶段进度…'))

  view.rerender(createElement(ProjectLibrary, { api: apiNew }))
  const newCard = await screen.findByRole('article', { name: '项目：新项目星河办公楼' })
  assert.equal(screen.queryByText(pOld.name), null)
  const bar = await within(newCard).findByRole('progressbar', { name: '「新项目星河办公楼」阶段完成度' })
  assert.equal(bar.getAttribute('aria-valuenow'), '2')
  assert.ok(within(newCard).getByText('房间框选'))

  // 旧 api 的请求现在才返回：属于旧项目 p-old，不能出现在新列表里
  await act(async () => {
    oldProgressGate.resolve(makeProgress('p-old', ALL_DONE, null))
  })
  assert.equal(screen.queryByText(pOld.name), null)
  assert.equal(screen.queryByText('全部 8 个阶段已完成'), null)
  assert.equal(within(newCard).getByRole('progressbar').getAttribute('aria-valuenow'), '2')

  // 再切到一个列表直接失败的 api：错误态，不能有上一份列表的残留卡片
  const apiBroken = baseApi({
    listProjects: async () => {
      throw new WorkbenchError('STORAGE_CORRUPT', '工作台数据已损坏，无法安全读取。')
    },
  })
  view.rerender(createElement(ProjectLibrary, { api: apiBroken }))
  const alert = await screen.findByRole('alert')
  assert.match(alert.textContent, /工作台数据已损坏/)
  assert.match(alert.textContent, /STORAGE_CORRUPT/)
  assert.equal(screen.queryByRole('article'), null)
  assert.equal(screen.queryByText(pNew.name), null)
  assert.equal(screen.queryByRole('progressbar'), null)
})

test('点“新建项目”打开语义化弹窗并自动聚焦名称；取消按钮、Esc、点遮罩都只关闭弹窗，不改列表也不调用创建', async () => {
  const user = userEvent.setup()
  const p1 = makeProject('p1', '星河办公楼空调工程')
  let createCalls = 0
  const opened = []
  const api = baseApi({
    listProjects: async () => [p1],
    getProgress: async (projectId) => makeProgress(projectId, ['completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'drawing_basics'),
    createProject: async () => {
      createCalls += 1
      throw new Error('取消时不应调用 createProject')
    },
  })
  renderLibrary(api, (id) => opened.push(id))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))

  const trigger = screen.getByRole('button', { name: '新建项目' })
  await user.click(trigger)
  let dialog = await screen.findByRole('dialog', { name: '新建项目' })
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  const { nameInput, directoryInput } = fieldsOf(dialog)
  assert.equal(document.activeElement, nameInput)
  assert.equal(nameInput.value, '')
  assert.equal(directoryInput.value, '')
  const hint = within(dialog).getByText(/不存在的目录将自动创建/)
  assert.match(hint.textContent, /已有目录仅绑定到本项目，不会改动其中的文件/)
  assert.ok(within(dialog).getByRole('button', { name: '关闭新建项目对话框' }))

  // Esc
  await user.keyboard('{Escape}')
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(document.activeElement, trigger)

  // “取消”按钮
  await user.click(trigger)
  dialog = await screen.findByRole('dialog', { name: '新建项目' })
  await user.type(fieldsOf(dialog).nameInput, '临时项目名称')
  await user.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(document.activeElement, trigger)

  // 点遮罩（overlay 自身）关闭；点弹窗内部不会关闭
  await user.click(trigger)
  dialog = await screen.findByRole('dialog', { name: '新建项目' })
  const overlay = dialog.parentElement
  fireEvent.mouseDown(fieldsOf(dialog).nameInput)
  assert.ok(screen.getByRole('dialog', { name: '新建项目' }))
  fireEvent.mouseDown(overlay)
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(document.activeElement, trigger)

  assert.equal(createCalls, 0)
  assert.deepEqual(opened, [])
  // 原有列表保持不变
  assert.ok(screen.getByRole('article', { name: '项目：星河办公楼空调工程' }))
  assert.equal(screen.getByText('共 1 个项目').textContent, '共 1 个项目')
})

test('前端校验：名称为空/只有空白、目录为空或不是绝对路径时显示可见错误并聚焦首个错误，不调用后端', async () => {
  const user = userEvent.setup()
  let createCalls = 0
  const opened = []
  const api = baseApi({
    listProjects: async () => [],
    createProject: async () => {
      createCalls += 1
      throw new Error('前端校验未通过时不应调用 createProject')
    },
  })
  renderLibrary(api, (id) => opened.push(id))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))

  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)

  // 两格都空
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(within(dialog).getAllByRole('alert').length, 2))
  assert.ok(within(dialog).getByText('请输入项目名称。'))
  assert.ok(within(dialog).getByText('请输入项目目录。'))
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true')
  assert.equal(directoryInput.getAttribute('aria-invalid'), 'true')
  // aria-describedby 指向对应的错误文本
  const nameError = within(dialog).getByText('请输入项目名称。')
  const dirError = within(dialog).getByText('请输入项目目录。')
  assert.match(nameInput.getAttribute('aria-describedby'), new RegExp(nameError.id))
  assert.match(directoryInput.getAttribute('aria-describedby'), new RegExp(dirError.id))
  assert.ok(dirError.id.length > 0)
  assert.equal(document.activeElement, nameInput)
  assert.equal(createCalls, 0)

  // 名称只有空白、目录是相对路径：两个字段都仍然不合法，各自显示可见错误
  await user.type(nameInput, '   ')
  await user.type(directoryInput, '工程资料\\星河办公楼')
  assert.equal(nameInput.value, '   ')
  assert.equal(directoryInput.value, '工程资料\\星河办公楼')
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(within(dialog).getAllByRole('alert').length, 2))
  const alertsAfterWhitespace = within(dialog).getAllByRole('alert')
  assert.equal(alertsAfterWhitespace[0].textContent, '请输入项目名称。')
  assert.match(alertsAfterWhitespace[1].textContent, /绝对路径/)
  assert.ok(within(dialog).getByText('请输入项目名称。'))
  assert.ok(within(dialog).getByText(/项目目录必须是绝对路径/))
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true')
  assert.equal(directoryInput.getAttribute('aria-invalid'), 'true')
  assert.equal(document.activeElement, nameInput)
  assert.equal(createCalls, 0)

  // 补上名称，目录仍是相对路径 → 只剩目录错误，输入都保留
  await user.clear(nameInput)
  await user.type(nameInput, '星河办公楼空调工程')
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(within(dialog).queryByText('请输入项目名称。'), null))
  const onlyDirError = within(dialog).getAllByRole('alert')
  assert.equal(onlyDirError.length, 1)
  assert.match(onlyDirError[0].textContent, /项目目录必须是绝对路径/)
  assert.equal(nameInput.getAttribute('aria-invalid'), null)
  assert.equal(nameInput.value, '星河办公楼空调工程')
  assert.equal(directoryInput.value, '工程资料\\星河办公楼')
  assert.equal(document.activeElement, directoryInput)
  assert.equal(createCalls, 0)

  // 改成合法绝对路径后校验通过，调用后端
  await user.clear(directoryInput)
  await user.type(directoryInput, 'D:\\工程资料\\星河办公楼')
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(createCalls, 1))
  assert.deepEqual(opened, [])
})

test('后端目录已绑定：在目录字段附近显示错误原文与错误码说明，保留输入且不关表单、不导航；再次提交成功后才打开新项目', async () => {
  const user = userEvent.setup()
  const existing = makeProject('p1', '滨江酒店空调改造', 'E:\\工程资料\\滨江酒店')
  const created = makeProject('p-new', '星河办公楼空调工程', 'D:\\工程资料\\星河办公楼')
  const createInputs = []
  let rejectFirst = true
  const opened = []
  const api = baseApi({
    listProjects: async () => [existing],
    getProgress: async (projectId) =>
      projectId === 'p-new'
        ? makeProgress('p-new', ['completed', 'completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'room_selection')
        : makeProgress('p1', ['completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'drawing_basics'),
    createProject: async (input) => {
      createInputs.push(input)
      if (rejectFirst) {
        rejectFirst = false
        throw new WorkbenchError('DIRECTORY_ALREADY_BOUND', '该目录已绑定到工程「滨江酒店空调改造」，请换一个目录。')
      }
      return created
    },
  })
  renderLibrary(api, (id) => opened.push(id))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))

  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  await user.type(nameInput, '星河办公楼空调工程')
  await user.type(directoryInput, 'D:\\工程资料\\星河办公楼')
  await user.click(submitButton(dialog))

  const alert = await within(dialog).findByRole('alert')
  assert.equal(alert.textContent, '该目录已绑定到工程「滨江酒店空调改造」，请换一个目录。')
  assert.equal(directoryInput.getAttribute('aria-invalid'), 'true')
  assert.match(directoryInput.getAttribute('aria-describedby'), new RegExp(alert.id))
  assert.equal(nameInput.getAttribute('aria-invalid'), null)
  // 保留全部输入、弹窗仍在、未导航、列表不变
  assert.equal(nameInput.value, '星河办公楼空调工程')
  assert.equal(directoryInput.value, 'D:\\工程资料\\星河办公楼')
  assert.ok(screen.getByRole('dialog', { name: '新建项目' }))
  assert.deepEqual(opened, [])
  assert.equal(createInputs.length, 1)
  assert.deepEqual(createInputs[0], { name: '星河办公楼空调工程', directory: 'D:\\工程资料\\星河办公楼' })
  assert.equal(screen.getByText('共 1 个项目').textContent, '共 1 个项目')
  // 提交按钮恢复可用
  const submit = submitButton(dialog)
  assert.equal(submit.disabled, false)
  assert.equal(within(dialog).getByRole('button', { name: '取消' }).disabled, false)

  // 不改输入直接重试
  await user.click(submit)
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(createInputs.length, 2)
  assert.deepEqual(opened, ['p-new'])
  assert.equal(screen.getByText('共 2 个项目').textContent, '共 2 个项目')
  const newCard = screen.getByRole('article', { name: '项目：星河办公楼空调工程' })
  const bar = await within(newCard).findByRole('progressbar')
  assert.equal(bar.getAttribute('aria-valuenow'), '2')
  assert.ok(within(newCard).getByText('房间框选'))
  // 新项目只加入一次
  assert.equal(screen.getAllByRole('heading', { name: '星河办公楼空调工程', level: 3 }).length, 1)
})

test('后端重名、非法路径、未知错误：分别在名称/目录字段或表单级显示，均保留输入且不关表单', async () => {
  const user = userEvent.setup()
  const failures = [
    new WorkbenchError('PROJECT_NAME_CONFLICT', '已存在同名工程「星河办公楼空调工程」，请换一个名称。'),
    new WorkbenchError('INVALID_INPUT', '目录路径包含非法字符。'),
    new WorkbenchError('INTERNAL_ERROR', '工作台服务内部错误。'),
  ]
  let attempt = 0
  const api = baseApi({
    listProjects: async () => [],
    createProject: async () => {
      const failure = failures[attempt]
      attempt += 1
      throw failure
    },
  })
  renderLibrary(api)
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  await user.type(nameInput, '  星河办公楼空调工程  ')
  await user.type(directoryInput, ' D:\\工程资料\\星河办公楼 ')

  // 1) 重名 → 名称字段
  await user.click(submitButton(dialog))
  await waitFor(() => assert.match(within(dialog).getByRole('alert').textContent, /已存在同名工程/))
  assert.equal(nameInput.getAttribute('aria-invalid'), 'true')
  assert.equal(directoryInput.getAttribute('aria-invalid'), null)
  assert.equal(nameInput.value, '  星河办公楼空调工程  ')
  assert.equal(directoryInput.value, ' D:\\工程资料\\星河办公楼 ')
  assert.ok(screen.getByRole('dialog', { name: '新建项目' }))

  // 2) 非法路径（INVALID_INPUT 带目录关键词）→ 目录字段
  await user.click(submitButton(dialog))
  await waitFor(() => assert.match(within(dialog).getByRole('alert').textContent, /目录路径包含非法字符/))
  const dirAlert = within(dialog).getByRole('alert')
  assert.equal(directoryInput.getAttribute('aria-invalid'), 'true')
  assert.match(directoryInput.getAttribute('aria-describedby'), new RegExp(dirAlert.id))
  assert.equal(nameInput.getAttribute('aria-invalid'), null)
  assert.equal(nameInput.value, '  星河办公楼空调工程  ')
  assert.equal(directoryInput.value, ' D:\\工程资料\\星河办公楼 ')

  // 3) 未知错误 → 表单级（字段仍保留）
  await user.click(submitButton(dialog))
  await waitFor(() => assert.match(within(dialog).getByRole('alert').textContent, /工作台服务内部错误/))
  const formAlert = within(dialog).getByRole('alert')
  assert.match(formAlert.textContent, /创建失败/)
  assert.match(formAlert.textContent, /错误码：INTERNAL_ERROR/)
  assert.equal(nameInput.getAttribute('aria-invalid'), null)
  assert.equal(directoryInput.getAttribute('aria-invalid'), null)
  assert.equal(nameInput.value, '  星河办公楼空调工程  ')
  assert.equal(directoryInput.value, ' D:\\工程资料\\星河办公楼 ')
  assert.equal(attempt, 3)
  // 表单内仍有输入，可继续修改后重试
  assert.equal(nameInput.disabled, false)
  assert.equal(submitButton(dialog).disabled, false)

  // 修改输入会清掉表单级错误
  await user.type(nameInput, '二')
  await waitFor(() => assert.equal(within(dialog).queryByRole('alert'), null))
})

test('创建成功：提交期间禁用并显示“正在创建…”，连点/重复提交只调用一次；成功后只入列表一次并打开新项目', async () => {
  const user = userEvent.setup()
  const existing = makeProject('p1', '滨江酒店空调改造', 'E:\\工程资料\\滨江酒店')
  const created = makeProject('p-new', '星河办公楼空调工程', 'D:\\工程资料\\星河办公楼')
  const gate = deferred()
  const createInputs = []
  const opened = []
  const progressCalls = []
  const api = baseApi({
    listProjects: async () => [existing],
    getProgress: async (projectId) => {
      progressCalls.push(projectId)
      if (projectId === 'p-new') {
        return makeProgress('p-new', ['completed', 'completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'room_selection')
      }
      return makeProgress('p1', ['completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'drawing_basics')
    },
    createProject: (input) => {
      createInputs.push(input)
      return gate.promise
    },
  })
  renderLibrary(api, (id) => opened.push(id))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '我的项目' })))
  await waitFor(() => assert.ok(screen.getByRole('article', { name: '项目：滨江酒店空调改造' })))
  await waitFor(() => {
    const card = screen.getByRole('article', { name: '项目：滨江酒店空调改造' })
    assert.ok(within(card).getByRole('progressbar'))
  })

  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  await user.type(nameInput, '  星河办公楼空调工程  ')
  await user.type(directoryInput, '  D:\\工程资料\\星河办公楼  ')
  const form = dialog.querySelector('form')
  assert.ok(form)

  await user.click(submitButton(dialog))

  const busy = await within(dialog).findByRole('button', { name: /正在创建/ })
  assert.equal(busy.disabled, true)
  assert.equal(busy.getAttribute('aria-disabled'), 'true')
  assert.equal(dialog.getAttribute('aria-busy'), 'true')
  assert.equal(nameInput.disabled, true)
  assert.equal(directoryInput.disabled, true)
  assert.equal(within(dialog).getByRole('button', { name: '取消' }).disabled, true)
  assert.equal(within(dialog).getByRole('button', { name: '关闭新建项目对话框' }).disabled, true)
  assert.equal(within(dialog).getByRole('status').textContent, '正在创建项目，请稍候…')
  assert.equal(createInputs.length, 1)
  // 传入后端的是 trim 后的值
  assert.deepEqual(createInputs[0], { name: '星河办公楼空调工程', directory: 'D:\\工程资料\\星河办公楼' })

  // 连点 / 同一时刻重复 submit：同步锁拦下，只提交一次；提交中 Esc 不关闭
  fireEvent.click(busy)
  fireEvent.submit(form)
  fireEvent.submit(form)
  fireEvent.keyDown(dialog, { key: 'Escape' })
  assert.equal(createInputs.length, 1)
  assert.ok(screen.getByRole('dialog', { name: '新建项目' }))

  // 期间列表仍是旧数据，不提前插入/不导航
  assert.deepEqual(opened, [])
  assert.equal(screen.getByText('共 1 个项目').textContent, '共 1 个项目')
  assert.equal(screen.queryByRole('heading', { name: '星河办公楼空调工程', level: 3 }), null)

  await act(async () => {
    gate.resolve(created)
  })

  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(createInputs.length, 1)
  assert.deepEqual(opened, ['p-new'])
  assert.equal(screen.getByText('共 2 个项目').textContent, '共 2 个项目')
  const newHeading = await screen.findByRole('heading', { name: '星河办公楼空调工程', level: 3 })
  assert.equal(screen.getAllByRole('heading', { name: '星河办公楼空调工程', level: 3 }).length, 1)
  const newCard = newHeading.closest('article')
  assert.equal(newCard.getAttribute('data-project-id'), 'p-new')
  assert.ok(within(newCard).getByText('D:\\工程资料\\星河办公楼'))
  const newBar = await within(newCard).findByRole('progressbar')
  assert.equal(newBar.getAttribute('aria-valuenow'), '2')
  assert.ok(within(newCard).getByText('房间框选'))
  // 新项目读取了进度；旧项目卡片和进度仍在
  assert.ok(progressCalls.includes('p-new'))
  const oldCard = screen.getByRole('article', { name: '项目：滨江酒店空调改造' })
  assert.equal(within(oldCard).getByRole('progressbar').getAttribute('aria-valuenow'), '1')
})

test('创建失败后按钮恢复可用，可以修改输入重试成功', async () => {
  const user = userEvent.setup()
  const created = makeProject('p-new', '星河办公楼空调工程')
  let attempts = 0
  const opened = []
  const api = baseApi({
    listProjects: async () => [],
    getProgress: async (projectId) => makeProgress(projectId, ['in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'project_prep'),
    createProject: async () => {
      attempts += 1
      if (attempts === 1) throw new WorkbenchError('DIRECTORY_ALREADY_BOUND', '该目录已绑定到另一个工程，不能重复绑定。')
      return created
    },
  })
  renderLibrary(api, (id) => opened.push(id))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  await user.type(nameInput, '星河办公楼空调工程')
  await user.type(directoryInput, 'D:\\工程资料\\星河办公楼')
  await user.click(submitButton(dialog))
  await within(dialog).findByRole('alert')
  assert.equal(submitButton(dialog).disabled, false)
  assert.equal(nameInput.disabled, false)

  // 改目录后目录错误消失
  await user.type(directoryInput, '-二期')
  await waitFor(() => assert.equal(within(dialog).queryByRole('alert'), null))
  assert.equal(directoryInput.getAttribute('aria-invalid'), null)
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(attempts, 2)
  assert.deepEqual(opened, ['p-new'])
  const card = screen.getByRole('article', { name: '项目：星河办公楼空调工程' })
  const bar = await within(card).findByRole('progressbar')
  assert.equal(bar.getAttribute('aria-valuenow'), '0')
  assert.ok(within(card).getByText('工程准备'))
})

test('点击已有项目卡片或“打开项目”按钮，准确把对应项目 id 交给 onOpenProject（且只触发一次）', async () => {
  const user = userEvent.setup()
  const p1 = makeProject('p-alpha', '星河办公楼空调工程')
  const p2 = makeProject('p-beta', '滨江酒店空调改造')
  const opened = []
  const api = baseApi({
    listProjects: async () => [p1, p2],
    getProgress: async (projectId) => makeProgress(projectId, ['completed', 'in_progress', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started', 'not_started'], 'drawing_basics'),
  })
  renderLibrary(api, (id) => opened.push(id))
  await screen.findByRole('heading', { name: '我的项目' })
  const card2 = screen.getByRole('article', { name: '项目：滨江酒店空调改造' })
  await within(card2).findByRole('progressbar')

  // 点卡片的标题（事件冒泡到整卡）
  await user.click(within(card2).getByRole('heading', { name: '滨江酒店空调改造', level: 3 }))
  assert.deepEqual(opened, ['p-beta'])

  // 点“打开项目”按钮：只触发一次（stopPropagation 不会先卡片一次再按钮一次）
  await user.click(screen.getByRole('button', { name: '打开项目「星河办公楼空调工程」' }))
  assert.deepEqual(opened, ['p-beta', 'p-alpha'])

  // 点卡片空白区域 / 目录也打开对应项目
  await user.click(within(card2).getByText('D:\\工程资料\\滨江酒店空调改造'))
  assert.deepEqual(opened, ['p-beta', 'p-alpha', 'p-beta'])
})

test('06 新建项目：选择文件夹后回填绝对路径并原样提交；选择中锁定表单，改选后旧目录错误消失', async () => {
  const user = userEvent.setup()
  const gate = deferred()
  let pickCalls = 0
  const created = makeProject('p-picked', '星河办公楼空调工程', 'E:\\所选\\新工程')
  const createCalls = []
  const opened = []
  const api = baseApi({
    listProjects: async () => [],
    createProject: async (input) => {
      createCalls.push(input)
      return created
    },
    getProgress: async (projectId) => makeProgress(projectId, [], 'project_prep'),
  })
  const pickDirectory = async () => {
    pickCalls += 1
    return gate.promise
  }
  render(createElement(ProjectLibrary, { api, onOpenProject: (id) => opened.push(id), pickDirectory }))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  const pickButton = within(dialog).getByTestId('project-directory-pick')
  assert.equal(pickButton.textContent, '选择文件夹…')

  // 先制造一个目录校验错误，确认选择成功后走的是与手填相同的错误清理路径。
  await user.type(nameInput, '星河办公楼空调工程')
  await user.type(directoryInput, '相对路径')
  await user.click(submitButton(dialog))
  await within(dialog).findByRole('alert')
  assert.equal(createCalls.length, 0)

  await user.click(pickButton)
  await waitFor(() => assert.equal(pickButton.textContent, '正在选择…'))
  assert.equal(pickButton.disabled, true)
  assert.equal(directoryInput.disabled, true)
  assert.equal(nameInput.disabled, true)
  assert.equal(submitButton(dialog).disabled, true)
  assert.equal(within(dialog).getByRole('button', { name: '取消' }).disabled, true)
  assert.equal(dialog.getAttribute('aria-busy'), 'true')

  await act(async () => {
    gate.resolve('  E:\\所选\\新工程  ')
  })
  await waitFor(() => assert.equal(directoryInput.value, 'E:\\所选\\新工程'))
  await waitFor(() => assert.equal(within(dialog).queryByRole('alert'), null))
  assert.equal(directoryInput.disabled, false)
  assert.equal(pickButton.disabled, false)
  assert.equal(pickButton.textContent, '选择文件夹…')
  assert.equal(within(dialog).getByRole('button', { name: '取消' }).disabled, false)
  assert.equal(dialog.getAttribute('aria-busy'), 'false')
  assert.equal(pickCalls, 1)

  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(createCalls.length, 1)
  assert.deepEqual(createCalls[0], { name: '星河办公楼空调工程', directory: 'E:\\所选\\新工程' })
  assert.deepEqual(opened, ['p-picked'])
})

test('06 新建项目：取消选择不改值；选择器失败有可读提示且仍能修改手填目录提交', async () => {
  const user = userEvent.setup()
  let outcome = 'cancel'
  let pickCalls = 0
  const pickDirectory = async () => {
    pickCalls += 1
    if (outcome === 'cancel') return null
    throw new Error('系统不支持文件夹选择')
  }
  const created = makeProject('p-manual', '手填工程', 'D:\\手填\\工程-二期')
  const createCalls = []
  const opened = []
  const api = baseApi({
    listProjects: async () => [],
    createProject: async (input) => {
      createCalls.push(input)
      return created
    },
    getProgress: async (projectId) => makeProgress(projectId, [], 'project_prep'),
  })
  render(createElement(ProjectLibrary, { api, onOpenProject: (id) => opened.push(id), pickDirectory }))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const { dialog } = await openNewProjectDialog(user)
  const { nameInput, directoryInput } = fieldsOf(dialog)
  await user.type(nameInput, '手填工程')
  await user.type(directoryInput, 'D:\\手填\\工程')
  const pickButton = within(dialog).getByTestId('project-directory-pick')

  await user.click(pickButton)
  await waitFor(() => assert.equal(pickCalls, 1))
  await waitFor(() => assert.equal(pickButton.disabled, false))
  assert.equal(directoryInput.value, 'D:\\手填\\工程')
  assert.equal(within(dialog).queryByTestId('project-directory-pick-error'), null)
  assert.equal(within(dialog).queryByRole('alert'), null)

  outcome = 'fail'
  await user.click(pickButton)
  await waitFor(() => assert.ok(within(dialog).getByTestId('project-directory-pick-error')))
  const error = within(dialog).getByTestId('project-directory-pick-error')
  assert.equal(error.getAttribute('role'), 'alert')
  assert.match(error.textContent, /无法打开文件夹选择窗口/)
  assert.match(error.textContent, /系统不支持文件夹选择/)
  assert.match(error.textContent, /仍可直接输入绝对路径/)
  assert.equal(pickCalls, 2)
  assert.equal(directoryInput.value, 'D:\\手填\\工程')
  assert.equal(nameInput.value, '手填工程')
  assert.equal(directoryInput.disabled, false)
  assert.ok((directoryInput.getAttribute('aria-describedby') ?? '').split(' ').includes(error.id))
  assert.equal(error.id.length > 0, true)

  // 手改目录即可清掉选择器错误；提交仍发出真实的手填路径。
  await user.type(directoryInput, '-二期')
  await waitFor(() => assert.equal(within(dialog).queryByTestId('project-directory-pick-error'), null))
  assert.equal(directoryInput.value, 'D:\\手填\\工程-二期')
  assert.equal(directoryInput.getAttribute('aria-invalid'), null)
  await user.click(submitButton(dialog))
  await waitFor(() => assert.equal(screen.queryByRole('dialog'), null))
  assert.equal(createCalls.length, 1)
  assert.deepEqual(createCalls[0], { name: '手填工程', directory: 'D:\\手填\\工程-二期' })
  assert.deepEqual(opened, ['p-manual'])
})

test('06 新建项目：宿主未提供选择器时仍可手动输入绝对路径，不出现「选择文件夹…」按钮', async () => {
  const user = userEvent.setup()
  renderLibrary(baseApi({ listProjects: async () => [] }))
  await waitFor(() => assert.ok(screen.getByRole('heading', { name: '还没有项目' })))
  const { dialog } = await openNewProjectDialog(user)
  const { directoryInput } = fieldsOf(dialog)
  assert.equal(within(dialog).queryByTestId('project-directory-pick'), null)
  assert.equal(directoryInput.disabled, false)
  assert.equal(within(dialog).getByLabelText(/^项目目录/), directoryInput)
  assert.ok(dialog.textContent.includes('请填写绝对路径'))
  assert.equal(dialog.textContent.includes('选择文件夹'), false)
})
