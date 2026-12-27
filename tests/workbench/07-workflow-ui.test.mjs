import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'

// Real React + the real built component in a DOM. No shallow renderer and no
// test-only props: every state below comes from a WorkbenchApi implementation.
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const win = dom.window
for (const [name, value] of Object.entries({
  window: win,
  document: win.document,
  navigator: win.navigator,
  Node: win.Node,
  Element: win.Element,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement,
  Event: win.Event,
  KeyboardEvent: win.KeyboardEvent,
  MouseEvent: win.MouseEvent,
  MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win),
})) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const React = (await import('react')).default
const { act } = React
const { createRoot } = await import('react-dom/client')
const { createMockWorkbenchApi, MOCK_PROJECT_IDS } = await import('../../dist/workbench/esm/mock/index.js')
const { WorkbenchError } = await import('../../dist/workbench/esm/contracts/index.js')
const {
  WorkflowGuide,
  STAGE_STATUS_LABELS,
  attentionReason,
  completionEvidence,
  copyPromptText,
} = await import('../../dist/workbench/esm/ui/workflow/index.js')

const READY = MOCK_PROJECT_IDS.ready
const WAITING = MOCK_PROJECT_IDS.missing
const BLOCKED = MOCK_PROJECT_IDS.invalid
const STAGE_IDS = [
  'project_prep',
  'drawing_basics',
  'room_selection',
  'envelope_params',
  'envelope_compliance',
  'internal_gains',
  'room_loads',
  'summary_books',
]

const mounted = []
const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))
const norm = (value) => (value ?? '').replace(/\s+/g, ' ').trim()

async function mount(api, projectId, copyText) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(React.createElement(WorkflowGuide, { api, projectId, ...(copyText ? { copyText } : {}) }))
  })
  let alive = true
  const entry = {
    container,
    root,
    async unmount() {
      if (!alive) return
      alive = false
      await act(async () => root.unmount())
      container.remove()
    },
    async rerender(api2, projectId2) {
      await act(async () => {
        entry.root.render(React.createElement(WorkflowGuide, { api: api2, projectId: projectId2 }))
      })
    },
  }
  mounted.push(entry)
  return entry
}

async function flush(rounds = 2) {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await sleep(0)
    })
  }
}

async function waitFor(check, message = '界面未进入预期状态', timeout = 4000) {
  const deadline = Date.now() + timeout
  let lastError
  while (Date.now() < deadline) {
    try {
      return check()
    } catch (error) {
      lastError = error
    }
    await flush(1)
  }
  throw new Error(`${message}：${lastError?.message ?? '超时'}`)
}

async function click(element, label = '按钮') {
  assert.ok(element, `找不到可点击的${label}`)
  assert.equal(element.disabled, false, `${label}处于禁用状态`)
  await act(async () => {
    element.click()
  })
}

function findButton(root, text) {
  return [...root.querySelectorAll('button')].find((button) => norm(button.textContent).includes(text))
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

function distinctPrompts(base, overrides = {}) {
  return {
    ...base,
    ...overrides,
    async getPrompt(projectId, stageId) {
      const prompt = await base.getPrompt(projectId, stageId)
      return { ...prompt, text: `${prompt.text}\n[stage:${stageId}]` }
    },
  }
}

async function setTextarea(textarea, value) {
  const setter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set
  await act(async () => {
    setter.call(textarea, value)
    textarea.dispatchEvent(new win.Event('input', { bubbles: true }))
  })
}

async function pressEscape(target = document) {
  await act(async () => {
    target.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
}

function currentCard(container) {
  return container.querySelector('[data-current-prompt="true"]')
}

function stageTile(container, stageId) {
  return container.querySelector(`.ntf-wf-steps [data-stage-id="${stageId}"]`)
}

function openDialog() {
  return document.querySelector('[role="dialog"]')
}

afterEach(async () => {
  while (mounted.length) await mounted.pop().unmount()
  for (const node of document.querySelectorAll('.ntf-wf-modalOverlay')) node.remove()
  assert.equal(document.body.querySelector('[role="dialog"]'), null, '测试结束后仍有未关闭的对话框')
})

test('状态视图模型明确区分五种状态，以及人工确认、已验证和未验证的依据', () => {
  assert.deepEqual(
    { ...STAGE_STATUS_LABELS },
    {
      not_started: '未开始',
      in_progress: '进行中',
      waiting_user: '等待用户补充',
      completed: '已完成',
      blocked: '有问题',
    },
  )
  const base = { id: 'x', note: '  ', artifacts: [], source: 'agent', updatedAt: '2026-01-01T00:00:00.000Z' }
  assert.equal(completionEvidence({ ...base, status: 'completed', source: 'user' }).kind, 'manual')
  assert.equal(
    completionEvidence({
      ...base,
      status: 'completed',
      artifacts: [{ path: 'C:\\mock\\a.md', verified: true }],
    }).kind,
    'verified',
  )
  assert.equal(
    completionEvidence({
      ...base,
      status: 'completed',
      artifacts: [
        { path: 'C:\\mock\\a.md', verified: true },
        { path: 'C:\\mock\\b.md', verified: false },
      ],
    }).kind,
    'partial',
  )
  assert.equal(completionEvidence({ ...base, status: 'completed' }).kind, 'unverified')
  assert.equal(attentionReason({ ...base, status: 'waiting_user', note: '  等待参数  ' }), '等待参数')
  assert.match(attentionReason({ ...base, status: 'blocked', note: '' }), /未提供具体原因/)
  assert.equal(attentionReason({ ...base, status: 'completed' }), null)
})

test('当前阶段：显示项目、八阶段进度与唯一推荐提示词，只复制纯文本且不提交进展', async () => {
  const base = createMockWorkbenchApi()
  let reports = 0
  const api = {
    ...base,
    async reportStage(input) {
      reports += 1
      return base.reportStage(input)
    },
  }
  const expectedProgress = await base.getProgress(READY)
  const expectedPrompt = await base.getPrompt(READY, 'room_selection')
  const copied = []
  const copyText = async (text) => {
    copied.push(text)
  }
  const { container } = await mount(api, READY, copyText)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')), '推荐提示词未显示')

  assert.match(norm(container.querySelector('.ntf-wf-mockBanner').textContent), /模拟数据（非真实工程）/)
  assert.equal(norm(container.querySelector('.ntf-wf-projectName').textContent), '星河办公楼空调工程（模拟）')
  assert.equal(container.querySelectorAll('.ntf-wf-steps [data-stage-id]').length, 8)
  assert.deepEqual(
    [...container.querySelectorAll('.ntf-wf-steps [data-stage-id]')].map((tile) => tile.dataset.stageId),
    STAGE_IDS,
  )
  assert.equal(norm(container.querySelector('.ntf-wf-heroStageTitle').textContent), expectedPrompt.title)
  assert.match(norm(container.querySelector('.ntf-wf-heroOrdinal').textContent), /阶段 03 \/ 08/)
  assert.equal(container.querySelector('.ntf-wf-heroCount').getAttribute('aria-label'), '已完成 2 / 8 个阶段')

  for (const stage of expectedProgress.stages) {
    const tile = stageTile(container, stage.id)
    assert.equal(tile.dataset.status, stage.status)
    assert.ok(norm(tile.textContent).includes(STAGE_STATUS_LABELS[stage.status]), `${stage.id} 缺少状态文案`)
  }
  assert.match(norm(stageTile(container, 'project_prep').textContent), /产物已验证/)
  assert.match(norm(stageTile(container, 'drawing_basics').textContent), /人工确认/)
  assert.doesNotMatch(norm(stageTile(container, 'drawing_basics').textContent), /产物已验证|未验证/)
  assert.match(norm(stageTile(container, 'room_selection').textContent), /进行中/)
  assert.match(norm(stageTile(container, 'room_selection').textContent), /当前阶段/)
  assert.match(norm(stageTile(container, 'envelope_params').textContent), /未开始/)
  const currentTile = stageTile(container, 'room_selection')
  assert.equal(currentTile.tagName, 'DIV')
  assert.equal(currentTile.dataset.current, 'true')
  assert.equal(currentTile.getAttribute('aria-current'), 'step')
  for (const id of STAGE_IDS.filter((id) => id !== 'room_selection')) {
    const tile = stageTile(container, id)
    assert.equal(tile.tagName, 'BUTTON')
    assert.equal(tile.getAttribute('aria-expanded'), 'false')
    assert.equal(tile.dataset.current, undefined)
  }

  assert.equal(container.querySelectorAll('[data-current-prompt="true"]').length, 1)
  assert.equal(currentCard(container).dataset.stageId, 'room_selection')
  assert.equal(norm(currentCard(container).querySelector('.ntf-wf-promptTitle').textContent), expectedPrompt.title)
  assert.equal(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent, expectedPrompt.text)
  assert.equal(container.querySelectorAll('.ntf-wf-promptPre').length, 1, '默认不应铺开其他阶段的提示词')
  assert.equal(container.querySelector('.ntf-wf-stageDetail'), null)
  assert.equal(container.querySelectorAll('[data-manual-section]').length, 1)
  assert.equal(container.querySelector('[data-manual-section]').dataset.manualSection, 'room_selection')

  const copy = findButton(currentCard(container), '复制提示词')
  await click(copy, '复制提示词')
  await waitFor(() => assert.match(norm(currentCard(container).querySelector('.ntf-wf-copyFeedback').textContent), /已复制到剪贴板/))
  assert.deepEqual(copied, [expectedPrompt.text])
  assert.equal(copy.disabled, false)
  assert.equal(copy.getAttribute('aria-busy'), 'false')
  assert.equal(reports, 0)
  assert.equal(openDialog(), null)
})

test('非当前阶段可按需展开说明和提示词；切换或收起不会影响当前提示词，复制不会写入进展', async () => {
  const base = createMockWorkbenchApi()
  let reports = 0
  const api = distinctPrompts(base, {
    async reportStage(input) {
      reports += 1
      return base.reportStage(input)
    },
  })
  const prompt0 = await api.getPrompt(READY, 'project_prep')
  const prompt4 = await api.getPrompt(READY, 'envelope_params')
  const progress = await base.getProgress(READY)
  const copied = []
  const { container } = await mount(api, READY, async (text) => {
    copied.push(text)
  })
  await waitFor(() => assert.match(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent, /\[stage:room_selection\]$/))

  const tile0 = stageTile(container, 'project_prep')
  assert.match(norm(tile0.textContent), /查看提示词/)
  await click(tile0, '工程准备阶段')
  let detail = await waitFor(() => {
    const found = container.querySelector('.ntf-wf-stageDetail')
    assert.ok(found, '阶段详情未展开')
    return found
  })
  assert.equal(tile0.getAttribute('aria-expanded'), 'true')
  assert.match(norm(tile0.textContent), /收起提示词/)
  assert.equal(norm(detail.querySelector('.ntf-wf-detailTitle').textContent), prompt0.title)
  assert.equal(detail.querySelector('.ntf-wf-promptPre--compact').textContent, prompt0.text)
  assert.equal(norm(detail.querySelector('.ntf-wf-evidence').textContent), '产物已验证')
  assert.equal(norm(detail.querySelector('.ntf-wf-artifactBadge').textContent), '已验证')
  assert.equal(detail.querySelector('.ntf-wf-artifactPath').textContent, progress.stages[0].artifacts[0].path)
  assert.ok(norm(detail.textContent).includes(progress.stages[0].note))
  assert.equal(currentCard(container).dataset.stageId, 'room_selection')
  assert.match(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent, /\[stage:room_selection\]$/)

  await click(findButton(detail, '复制此阶段提示词'), '复制此阶段提示词')
  await waitFor(() => assert.match(norm(detail.querySelector('.ntf-wf-copyFeedback').textContent), /已复制到剪贴板/))
  assert.deepEqual(copied, [prompt0.text])
  assert.equal(reports, 0)

  const tile4 = stageTile(container, 'envelope_params')
  await click(tile4, '围护参数阶段')
  detail = await waitFor(() => {
    const found = container.querySelector('.ntf-wf-stageDetail')
    assert.equal(norm(found?.querySelector('.ntf-wf-detailTitle')?.textContent), prompt4.title)
    return found
  })
  assert.equal(container.querySelectorAll('.ntf-wf-stageDetail').length, 1)
  assert.equal(tile0.getAttribute('aria-expanded'), 'false')
  assert.equal(tile4.getAttribute('aria-expanded'), 'true')
  assert.equal(detail.querySelector('.ntf-wf-promptPre--compact').textContent, prompt4.text)
  assert.match(norm(detail.textContent), /尚未开始/)
  assert.equal(detail.querySelector('.ntf-wf-evidence'), null, '未完成的阶段不应显示完成依据')
  assert.equal(norm(detail.textContent).includes('产物已验证'), false)
  assert.match(norm(detail.textContent), /该阶段没有登记产物项目/)
  assert.equal(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent.includes('[stage:envelope_params]'), false)

  await click(detail.querySelector('.ntf-wf-closeLink'), '收起阶段详情')
  assert.equal(container.querySelector('.ntf-wf-stageDetail'), null)
  assert.equal(tile4.getAttribute('aria-expanded'), 'false')
  assert.equal(stageTile(container, 'room_selection').dataset.current, 'true')
  assert.equal(reports, 0)
})

test('等待与阻塞分别显示原因，不把等待误写成错误，也不伪造当前提示词', async () => {
  const base = createMockWorkbenchApi()
  const waitingProgress = await base.getProgress(WAITING)
  const waitingPrompt = await base.getPrompt(WAITING, 'envelope_params')
  const waiting = await mount(base, WAITING)
  await waitFor(() => assert.ok(currentCard(waiting.container)?.querySelector('.ntf-wf-promptPre--current')))
  const waitingTile = stageTile(waiting.container, 'envelope_params')
  assert.equal(waitingTile.dataset.status, 'waiting_user')
  assert.equal(norm(waiting.container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '等待用户补充')
  assert.equal(norm(waiting.container.querySelector('.ntf-wf-heroStageTitle').textContent), waitingPrompt.title)
  assert.equal(norm(waitingTile.querySelector('.ntf-wf-reasonLabel').textContent), '等待原因')
  assert.equal(norm(waitingTile.querySelector('.ntf-wf-reasonText').textContent), waitingProgress.stages[3].note)
  assert.equal(waiting.container.querySelector('[data-manual-section]').dataset.manualSection, 'envelope_params')
  assert.equal(norm(currentCard(waiting.container).querySelector('.ntf-wf-promptContextText').textContent), waitingProgress.stages[3].note)

  const blockedProgress = await base.getProgress(BLOCKED)
  const blocked = await mount(base, BLOCKED)
  await waitFor(() => assert.ok(currentCard(blocked.container)?.querySelector('.ntf-wf-promptPre--current')))
  const blockedTile = stageTile(blocked.container, 'envelope_compliance')
  assert.equal(blockedTile.dataset.status, 'blocked')
  assert.equal(norm(blocked.container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '有问题')
  assert.match(norm(blockedTile.textContent), /有问题/)
  assert.equal(norm(blockedTile.querySelector('.ntf-wf-reasonLabel').textContent), '阻塞原因')
  assert.equal(norm(blockedTile.querySelector('.ntf-wf-reasonText').textContent), blockedProgress.stages[4].note)
  assert.equal(blocked.container.querySelector('.ntf-wf-status--blocked') === null, false)
})

test('八个阶段全部完成时显示完成面板，不渲染空的当前提示词或人工确认入口；仍可查看其他阶段', async () => {
  const base = createMockWorkbenchApi()
  const original = await base.getProgress(READY)
  const finished = {
    ...original,
    currentStageId: null,
    stages: original.stages.map((stage) => {
      if (stage.status === 'completed') return { ...stage, status: 'completed' }
      return {
        ...stage,
        status: 'completed',
        source: 'agent',
        note: '模拟：该阶段已完成并核实。',
        artifacts: [{ path: `C:\\ntfhjs-workbench-MOCK\\星河办公楼（模拟）\\${stage.id}.md`, label: '模拟产物', verified: true }],
      }
    }),
  }
  const api = {
    ...base,
    async getProgress() {
      return structuredClone(finished)
    },
  }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(container.querySelector('[data-workflow-finished="true"]')), '完成面板未显示')
  const finishedPanel = container.querySelector('[data-workflow-finished="true"]')
  assert.match(norm(finishedPanel.textContent), /流程已完成/)
  assert.ok(norm(finishedPanel.textContent).includes('不再显示空的推荐提示词'))
  assert.equal(norm(container.querySelector('.ntf-wf-summaryLabel').textContent), '流程状态')
  assert.equal(norm(container.querySelector('.ntf-wf-heroStageTitle').textContent), '全部阶段已完成')
  assert.equal(norm(container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '流程已完成')
  assert.equal(container.querySelector('.ntf-wf-heroCount').getAttribute('aria-label'), '已完成 8 / 8 个阶段')
  assert.equal(container.querySelector('[data-current-prompt]'), null)
  assert.equal(container.querySelector('[data-manual-section]'), null)
  assert.equal(container.querySelector('[data-workflow-invalid-current]'), null)
  assert.equal(container.querySelector('.ntf-wf-manualButton'), null)
  assert.equal(findButton(container, '复制提示词'), undefined)
  const tiles = [...container.querySelectorAll('.ntf-wf-steps [data-stage-id]')]
  assert.equal(tiles.length, 8)
  for (const tile of tiles) {
    assert.equal(tile.tagName, 'BUTTON')
    assert.equal(tile.dataset.status, 'completed')
    assert.equal(tile.getAttribute('aria-expanded'), 'false')
    assert.equal(tile.dataset.current, undefined)
  }
  assert.equal(container.querySelectorAll('.ntf-wf-steps [data-current]').length, 0)
  await flush()
  await click(stageTile(container, 'project_prep'), '已完成的工程准备阶段')
  const detail = await waitFor(() => {
    const found = container.querySelector('.ntf-wf-stageDetail')
    assert.ok(found?.querySelector('.ntf-wf-promptPre--compact'), '已完成阶段仍应可查看提示词')
    return found
  })
  assert.equal(norm(detail.querySelector('.ntf-wf-promptPre--compact').textContent).endsWith('[stage:project_prep]'), false)
  assert.ok(findButton(detail, '复制此阶段提示词'))
  assert.equal(container.querySelector('[data-current-prompt]'), null)
  assert.equal(container.querySelector('[data-manual-section]'), null)
})

test('初始读取有忙碌占位，完成后才显示真实进度和提示词', async () => {
  const base = createMockWorkbenchApi()
  const gate = deferred()
  const readyProgress = await base.getProgress(READY)
  let reads = 0
  const api = {
    ...base,
    getProgress(projectId) {
      reads += 1
      if (reads === 1) return gate.promise
      return base.getProgress(projectId)
    },
  }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(container.querySelector('.ntf-wf-stateCard[aria-busy="true"]')), '未显示加载占位')
  assert.match(norm(container.querySelector('.ntf-wf-stateTitle').textContent), /正在加载项目进度/)
  assert.equal(container.querySelector('.ntf-wf-steps'), null)
  assert.equal(container.querySelector('[data-current-prompt]'), null)
  assert.equal(container.querySelector('[data-manual-section]'), null)
  assert.ok(norm(container.querySelector('.ntf-wf-mockBanner').textContent).includes('模拟数据（非真实工程）'))

  await act(async () => gate.resolve(readyProgress))
  await waitFor(() => assert.ok(container.querySelector('.ntf-wf-steps')), '进度返回后仍未显示流程')
  assert.equal(container.querySelector('.ntf-wf-stateCard'), null)
  assert.equal(container.querySelectorAll('.ntf-wf-steps [data-stage-id]').length, 8)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  assert.equal(reads, 1)
})

test('进度读取失败可重试，成功后替换为真实流程；项目不存在则给出明确空态', async () => {
  const base = createMockWorkbenchApi()
  let shouldFail = true
  let reads = 0
  const api = {
    ...base,
    async getProgress(projectId) {
      reads += 1
      if (shouldFail) {
        shouldFail = false
        throw new WorkbenchError('BACKEND_UNAVAILABLE', '工作台服务暂时不可用（测试）。')
      }
      return base.getProgress(projectId)
    },
  }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(container.querySelector('[data-workflow-error="progress_failed"]')), '未显示进度读取失败')
  assert.equal(norm(container.querySelector('.ntf-wf-stateTitle').textContent), '进度读取失败')
  assert.equal(norm(container.querySelector('.ntf-wf-stateMessage').textContent), '工作台服务暂时不可用（测试）。')
  assert.match(norm(container.querySelector('.ntf-wf-stateProject').textContent), /星河办公楼空调工程（模拟）/)
  assert.equal(container.querySelector('.ntf-wf-steps'), null)
  assert.equal(container.querySelector('[data-current-prompt]'), null)
  assert.equal(container.querySelector('.ntf-wf-stateCard').getAttribute('role'), 'alert')
  await click(findButton(container, '重新加载'), '重新加载')
  await waitFor(() => assert.equal(container.querySelectorAll('.ntf-wf-steps [data-stage-id]').length, 8), '重试后未显示流程')
  assert.equal(container.querySelector('[data-workflow-error]'), null)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  assert.equal(reads, 2)

  const missing = await mount(base, 'mock-project-does-not-exist')
  await waitFor(() => assert.ok(missing.container.querySelector('[data-workflow-error="not_found"]')), '未显示项目不存在')
  assert.equal(norm(missing.container.querySelector('.ntf-wf-stateTitle').textContent), '找不到这个项目')
  assert.ok(norm(missing.container.querySelector('.ntf-wf-stateMessage').textContent).length > 0)
  assert.equal(missing.container.querySelector('.ntf-wf-stateCard').getAttribute('role'), 'alert')
  assert.equal(missing.container.querySelector('.ntf-wf-steps'), null)
  assert.equal(missing.container.querySelector('[data-current-prompt]'), null)
  assert.ok(findButton(missing.container, '重新加载'))
})

test('提示词读取失败显示不可用原因并可重试；空白提示词不展示空正文或复制按钮', async () => {
  const base = createMockWorkbenchApi()
  let promptReads = 0
  let rejectOnce = true
  const api = {
    ...base,
    async getPrompt(projectId, stageId) {
      let prompt = await base.getPrompt(projectId, stageId)
      if (stageId === 'room_selection') {
        promptReads += 1
        if (rejectOnce) {
          rejectOnce = false
          throw new WorkbenchError('BACKEND_UNAVAILABLE', '提示词服务暂时不可用（测试）。')
        }
        prompt = { ...prompt, text: `${prompt.text}\n[retry:${promptReads}]` }
      }
      return prompt
    },
  }
  const { container } = await mount(api, READY)
  const card = () => currentCard(container)
  await waitFor(
    () => assert.equal(norm(card().querySelector('.ntf-wf-promptStateTitle')?.textContent), '暂时没有可用的推荐提示词'),
    '未显示提示词不可用',
  )
  assert.ok(norm(card().querySelector('.ntf-wf-promptStateMessage').textContent).includes('提示词服务暂时不可用（测试）。'))
  assert.equal(card().querySelector('.ntf-wf-promptPre'), null)
  assert.equal(findButton(card(), '复制提示词'), undefined)
  assert.equal(container.querySelectorAll('.ntf-wf-steps [data-stage-id]').length, 8, '提示词失败不应让整页失败')
  await click(findButton(card(), '重新读取提示词'), '重新读取提示词')
  await waitFor(() => assert.ok(card().querySelector('.ntf-wf-promptPre--current')), '重试后仍未显示提示词')
  assert.ok(card().querySelector('.ntf-wf-promptPre--current').textContent.includes('[retry:2]'))
  assert.equal(promptReads, 2)
  assert.ok(findButton(card(), '复制提示词'))

  let blankReads = 0
  const blankApi = {
    ...base,
    async getPrompt(projectId, stageId) {
      const prompt = await base.getPrompt(projectId, stageId)
      if (stageId === 'room_selection') {
        blankReads += 1
        return { ...prompt, text: ' \n\t ' }
      }
      return prompt
    },
  }
  const blank = await mount(blankApi, READY)
  await waitFor(
    () =>
      assert.equal(
        norm(currentCard(blank.container).querySelector('.ntf-wf-promptStateTitle')?.textContent),
        '暂时没有可用的推荐提示词',
      ),
    '空白提示词未显示不可用状态',
  )
  assert.ok(norm(currentCard(blank.container).querySelector('.ntf-wf-promptStateMessage').textContent).includes('没有返回可用的提示词正文'))
  assert.equal(currentCard(blank.container).querySelector('.ntf-wf-promptPre'), null)
  assert.equal(findButton(currentCard(blank.container), '复制提示词'), undefined)
  assert.equal(blankReads, 1)
  assert.ok(findButton(currentCard(blank.container), '重新读取提示词'))
})

test('复制失败可见且不伪报成功；再次复制成功后反馈正确', async () => {
  const base = createMockWorkbenchApi()
  const expectedPrompt = await base.getPrompt(READY, 'room_selection')
  const attempts = []
  let fail = true
  const copyText = async (text) => {
    attempts.push(text)
    if (fail) {
      fail = false
      throw new Error('剪贴板被拒绝')
    }
  }
  const { container } = await mount(base, READY, copyText)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  const copy = findButton(currentCard(container), '复制提示词')
  await click(copy, '复制提示词')
  await waitFor(() => assert.match(norm(currentCard(container).querySelector('.ntf-wf-copyFeedback').textContent), /复制失败：剪贴板被拒绝/))
  assert.equal(currentCard(container).querySelector('.ntf-wf-copySuccess'), null)
  assert.equal(copy.disabled, false)
  assert.equal(copy.getAttribute('aria-busy'), 'false')
  await click(copy, '再次复制提示词')
  await waitFor(() => assert.match(norm(currentCard(container).querySelector('.ntf-wf-copyFeedback').textContent), /已复制到剪贴板/))
  assert.deepEqual(attempts, [expectedPrompt.text, expectedPrompt.text])
  assert.equal(norm(currentCard(container).querySelector('.ntf-wf-copyFeedback').textContent).includes('复制失败'), false)
})

test('默认剪贴板适配器把错误交给界面，只在写入成功后完成', async () => {
  const original = Object.getOwnPropertyDescriptor(win.navigator, 'clipboard')
  try {
    const writes = []
    Object.defineProperty(win.navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(text) {
          writes.push(text)
        },
      },
    })
    await copyPromptText('提示词正文\n第二行')
    assert.deepEqual(writes, ['提示词正文\n第二行'])
    Object.defineProperty(win.navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText() {
          throw new Error('浏览器拒绝写入')
        },
      },
    })
    await assert.rejects(copyPromptText('another'), /浏览器拒绝写入/)
  } finally {
    if (original) Object.defineProperty(win.navigator, 'clipboard', original)
    else delete win.navigator.clipboard
  }
})

test('后端未提供人工确认操作时入口禁用并解释，其他只读功能仍正常', async () => {
  const base = createMockWorkbenchApi()
  const api = { ...base, reportStage: undefined }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  const manual = container.querySelector('.ntf-wf-manualButton')
  assert.equal(manual.disabled, true)
  assert.match(norm(container.querySelector('.ntf-wf-manualWarn').textContent), /未提供人工确认操作.*暂不可用/)
  await act(async () => manual.click())
  assert.equal(openDialog(), null)
  assert.equal(container.querySelector('[data-manual-section]').dataset.manualSection, 'room_selection')
})

test('项目切换后，迟到的旧项目进度不会覆盖新项目的当前阶段与提示词', async () => {
  const base = createMockWorkbenchApi()
  const oldGate = deferred()
  const oldProgress = await base.getProgress(READY)
  const api = {
    ...base,
    getProgress(projectId) {
      if (projectId === READY) return oldGate.promise
      return base.getProgress(projectId)
    },
  }
  const view = await mount(api, READY)
  await waitFor(() => assert.ok(view.container.querySelector('.ntf-wf-stateCard[aria-busy="true"]')), '旧项目未处于读取中')
  await view.rerender(api, WAITING)
  await waitFor(
    () => assert.equal(currentCard(view.container)?.dataset.stageId, 'envelope_params'),
    '切换后的新项目未显示',
  )
  await waitFor(() => assert.ok(currentCard(view.container).querySelector('.ntf-wf-promptPre--current')))
  assert.equal(norm(view.container.querySelector('.ntf-wf-projectName').textContent), '滨江酒店空调改造（模拟）')
  assert.equal(norm(view.container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '等待用户补充')
  assert.equal(view.container.querySelector('.ntf-wf-heroStageTitle').textContent.includes('围护参数'), true)
  assert.equal(norm(view.container.textContent).includes('星河办公楼'), false)
  assert.equal(stageTile(view.container, 'room_selection').dataset.status, 'completed')
  assert.equal(stageTile(view.container, 'room_selection').dataset.current, undefined)

  await act(async () => oldGate.resolve(oldProgress))
  await flush(3)
  assert.equal(currentCard(view.container).dataset.stageId, 'envelope_params')
  assert.equal(norm(view.container.querySelector('.ntf-wf-projectName').textContent), '滨江酒店空调改造（模拟）')
  assert.equal(norm(view.container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '等待用户补充')
  assert.equal(view.container.querySelectorAll('[data-current-prompt]').length, 1)
  assert.equal(view.container.querySelectorAll('.ntf-wf-steps [data-status="in_progress"]').length, 0)
  assert.equal(norm(view.container.textContent).includes('星河办公楼'), false)
  assert.equal(norm(view.container.textContent).includes('[stage:room_selection]'), false)
})

test('人工确认对话框：必须勾选、取消与 Esc 不提交且重开重置，校验说明与焦点恢复', async () => {
  const base = createMockWorkbenchApi()
  let reports = 0
  const api = {
    ...base,
    async reportStage(input) {
      reports += 1
      return base.reportStage(input)
    },
  }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  const manual = container.querySelector('.ntf-wf-manualButton')
  assert.equal(norm(manual.textContent), '手动确认此阶段')
  manual.focus()
  assert.equal(document.activeElement, manual)
  await click(manual, '手动确认此阶段')

  let dialog = await waitFor(() => {
    const found = openDialog()
    assert.ok(found, '人工确认对话框未打开')
    return found
  })
  assert.equal(dialog.getAttribute('aria-modal'), 'true')
  assert.equal(dialog.dataset.manualConfirmDialog, 'room_selection')
  assert.equal(norm(dialog.querySelector('.ntf-wf-dialogTitle').textContent), '手动确认此阶段')
  assert.equal(norm(dialog.querySelector('.ntf-wf-dialogOrdinal').textContent), '03')
  assert.equal(document.activeElement, dialog)
  assert.match(norm(dialog.textContent), /完成来源记为“人工确认”/)
  assert.match(norm(dialog.textContent), /不会把任何产物标记为“已验证”/)
  assert.equal(norm(dialog.querySelector('.ntf-wf-dialogStageTitle').textContent), '房间框选（模拟指引）')
  let checkbox = dialog.querySelector('input[type="checkbox"]')
  let textarea = dialog.querySelector('textarea')
  let submit = dialog.querySelector('button[type="submit"]')
  assert.equal(norm(checkbox.closest('label').textContent), '我已手动确认此阶段完成')
  assert.equal(checkbox.checked, false)
  assert.equal(textarea.value, '')
  assert.equal(submit.disabled, true)
  assert.match(norm(dialog.querySelector('.ntf-wf-fieldLabel').textContent), /确认说明.*选填/)
  await act(async () => checkbox.click())
  assert.equal(checkbox.checked, true)
  assert.equal(submit.disabled, false)
  await setTextarea(textarea, '这段说明会被取消。')
  assert.equal(textarea.value, '这段说明会被取消。')
  assert.equal(reports, 0)

  await pressEscape()
  await waitFor(() => assert.equal(openDialog(), null), 'Esc 未关闭对话框')
  assert.equal(reports, 0)
  assert.equal(document.activeElement, manual)
  assert.equal(stageTile(container, 'room_selection').dataset.status, 'in_progress')
  assert.equal(norm(container.querySelector('.ntf-wf-heroStageTitle').textContent), '房间框选（模拟指引）')

  await click(manual, '再次打开人工确认')
  dialog = await waitFor(() => {
    const found = openDialog()
    assert.ok(found, '对话框未重新打开')
    return found
  })
  checkbox = dialog.querySelector('input[type="checkbox"]')
  textarea = dialog.querySelector('textarea')
  submit = dialog.querySelector('button[type="submit"]')
  assert.equal(checkbox.checked, false, '取消后再次打开不应保留上次勾选')
  assert.equal(textarea.value, '', '取消后再次打开不应保留上次说明')
  assert.equal(submit.disabled, true)
  await act(async () => checkbox.click())
  await setTextarea(textarea, '草稿说明')
  await click(findButton(dialog, '取消'), '取消人工确认')
  await waitFor(() => assert.equal(openDialog(), null))
  assert.equal(reports, 0)
  assert.equal(document.activeElement, manual)
  assert.equal(stageTile(container, 'room_selection').dataset.status, 'in_progress')
})

test('人工确认只提交当前阶段与允许字段；提交中防重、Esc 不关闭，成功后以返回进度切换并保留人工依据', async () => {
  const base = createMockWorkbenchApi()
  const oldPromptGate = deferred()
  const reportGate = deferred()
  const reportCalls = []
  let progressReads = 0
  const oldPrompt = await base.getPrompt(READY, 'room_selection')
  const api = {
    ...base,
    async getPrompt(projectId, stageId) {
      if (stageId === 'room_selection') return oldPromptGate.promise
      const prompt = await base.getPrompt(projectId, stageId)
      return { ...prompt, text: `${prompt.text}\n[stage:${stageId}]` }
    },
    async getProgress(projectId) {
      progressReads += 1
      return base.getProgress(projectId)
    },
    async reportStage(input) {
      reportCalls.push(input)
      await reportGate.promise
      return base.reportStage(input)
    },
  }
  const newPrompt = await base.getPrompt(READY, 'envelope_params')
  const expectedNextText = `${newPrompt.text}\n[stage:envelope_params]`
  const { container } = await mount(api, READY)
  const manual = await waitFor(() => {
    const found = container.querySelector('.ntf-wf-manualButton')
    assert.ok(found, '人工确认入口未显示')
    return found
  })
  assert.equal(progressReads, 1)
  assert.equal(norm(currentCard(container).querySelector('.ntf-wf-promptStateTitle').textContent), '正在读取当前阶段的推荐提示词…')
  assert.equal(currentCard(container).querySelector('.ntf-wf-promptPre'), null, '提示词尚未返回时不应显示假正文')
  await click(manual, '手动确认此阶段')
  let dialog = await waitFor(() => {
    const found = openDialog()
    assert.ok(found)
    return found
  })
  const checkbox = dialog.querySelector('input[type="checkbox"]')
  const textarea = dialog.querySelector('textarea')
  const submit = dialog.querySelector('button[type="submit"]')
  const form = dialog.querySelector('form')
  await act(async () => checkbox.click())
  await setTextarea(textarea, '  我已核对房间清单  \n')
  assert.equal(submit.disabled, false)

  await click(submit, '确认已完成')
  await waitFor(
    () => assert.equal(norm(dialog.querySelector('button[type="submit"]').textContent), '正在提交…'),
    '未进入提交中状态',
  )
  assert.equal(reportCalls.length, 1)
  assert.deepEqual(reportCalls[0], {
    projectId: READY,
    stageId: 'room_selection',
    status: 'completed',
    source: 'user',
    note: '我已核对房间清单',
  })
  assert.deepEqual(Object.keys(reportCalls[0]).sort(), ['note', 'projectId', 'source', 'stageId', 'status'])
  assert.equal('artifacts' in reportCalls[0] || 'verified' in reportCalls[0], false)
  const busySubmit = dialog.querySelector('button[type="submit"]')
  assert.equal(busySubmit.disabled, true)
  assert.equal(checkbox.disabled, true)
  assert.equal(textarea.disabled, true)
  assert.equal(findButton(dialog, '取消').disabled, true)
  assert.equal(dialog.querySelector('button[aria-label="关闭人工确认对话框"]').disabled, true)
  assert.equal(openDialog(), dialog, '提交尚未返回时不应关闭')
  await act(async () => busySubmit.click())
  await act(async () => {
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }))
  })
  await pressEscape()
  assert.equal(openDialog(), dialog, '提交中 Esc 不应关闭')
  assert.equal(reportCalls.length, 1, '提交中不得重复调用 reportStage')
  assert.equal(stageTile(container, 'room_selection').dataset.status, 'in_progress')
  assert.equal(progressReads, 1)

  await act(async () => reportGate.resolve())
  await waitFor(
    () => assert.equal(currentCard(container)?.dataset.stageId, 'envelope_params'),
    '提交成功后未切换至返回的当前阶段',
  )
  assert.equal(openDialog(), null)
  assert.equal(reportCalls.length, 1)
  assert.equal(progressReads, 1, '成功后应使用返回进度，不应额外刷新一次')
  assert.equal(norm(container.querySelector('.ntf-wf-projectName').textContent), '星河办公楼空调工程（模拟）')
  assert.equal(norm(container.querySelector('.ntf-wf-heroOrdinal').textContent), '阶段 04 / 08')
  assert.equal(norm(container.querySelector('.ntf-wf-heroStageTitle').textContent), newPrompt.title)
  // 模拟后端把空着的下一阶段作为当前阶段，其状态仍是“未开始”；界面不得自行改写为进行中。
  assert.equal(norm(container.querySelector('.ntf-wf-hero .ntf-wf-status').textContent), '未开始')
  assert.equal(stageTile(container, 'envelope_params').dataset.status, 'not_started')
  assert.equal(container.querySelector('.ntf-wf-heroCount').getAttribute('aria-label'), '已完成 3 / 8 个阶段')
  assert.equal(currentCard(container).querySelectorAll('.ntf-wf-promptPre').length, 1)
  assert.equal(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent, expectedNextText)
  assert.equal(norm(currentCard(container).querySelector('.ntf-wf-promptTitle').textContent), newPrompt.title)
  assert.equal(container.querySelectorAll('[data-current-prompt]').length, 1)
  assert.equal(container.querySelectorAll('[data-manual-section]').length, 1)
  assert.equal(container.querySelector('[data-manual-section]').dataset.manualSection, 'envelope_params')
  assert.equal(container.querySelectorAll('.ntf-wf-manualButton').length, 1)
  assert.equal(stageTile(container, 'envelope_params').dataset.current, 'true')

  const completedTile = stageTile(container, 'room_selection')
  assert.equal(completedTile.tagName, 'BUTTON')
  assert.equal(completedTile.dataset.status, 'completed')
  assert.equal(completedTile.getAttribute('aria-expanded'), 'false')
  assert.match(norm(completedTile.textContent), /人工确认/)
  assert.match(norm(completedTile.textContent), /已完成/)
  assert.doesNotMatch(norm(completedTile.textContent), /产物已验证|未验证|自动完成/)
  assert.equal(stageTile(container, 'drawing_basics').dataset.status, 'completed')
  assert.match(norm(stageTile(container, 'envelope_compliance').textContent), /未开始/)
  assert.match(norm(container.querySelector('.ntf-wf-visuallyHidden').textContent), /已提交人工确认.*按工作台返回的结果更新/)

  await act(async () =>
    oldPromptGate.resolve({ ...oldPrompt, text: '迟到的旧阶段提示词，不应占据当前卡片。' }),
  )
  await flush(3)
  assert.equal(currentCard(container).dataset.stageId, 'envelope_params')
  assert.equal(currentCard(container).querySelector('.ntf-wf-promptPre--current').textContent, expectedNextText)
  assert.equal(norm(currentCard(container).querySelector('.ntf-wf-promptTitle').textContent), newPrompt.title)
  assert.equal(norm(currentCard(container).textContent).includes('迟到的旧阶段提示词'), false)
  assert.equal(container.querySelectorAll('[data-current-prompt]').length, 1)

  await click(completedTile, '已完成的人工确认阶段')
  const detail = await waitFor(() => {
    const found = container.querySelector('.ntf-wf-stageDetail')
    assert.ok(found?.querySelector('.ntf-wf-promptPre--compact'))
    return found
  })
  assert.equal(norm(detail.querySelector('.ntf-wf-detailTitle').textContent), oldPrompt.title)
  assert.equal(detail.querySelector('.ntf-wf-promptPre--compact').textContent, '迟到的旧阶段提示词，不应占据当前卡片。')
  assert.match(norm(detail.textContent), /人工确认/)
  assert.ok(norm(detail.textContent).includes('我已核对房间清单'))
  assert.equal(currentCard(container).dataset.stageId, 'envelope_params')
})

test('人工确认提交失败：对话框保留勾选与说明、显示可读错误，重试成功后只更新一次进度', async () => {
  const base = createMockWorkbenchApi()
  let calls = 0
  const api = {
    ...base,
    async reportStage(input) {
      calls += 1
      if (calls === 1) throw new WorkbenchError('BACKEND_UNAVAILABLE', '人工确认服务暂时不可用（测试）。')
      return base.reportStage(input)
    },
  }
  const { container } = await mount(api, READY)
  await waitFor(() => assert.ok(currentCard(container)?.querySelector('.ntf-wf-promptPre--current')))
  await click(container.querySelector('.ntf-wf-manualButton'), '手动确认此阶段')
  const dialog = await waitFor(() => {
    const found = openDialog()
    assert.ok(found)
    return found
  })
  const checkbox = dialog.querySelector('input[type="checkbox"]')
  const textarea = dialog.querySelector('textarea')
  await act(async () => checkbox.click())
  await setTextarea(textarea, '保留这段核对说明')
  await click(dialog.querySelector('button[type="submit"]'), '确认已完成')
  const alert = await waitFor(() => {
    const found = dialog.querySelector('[role="alert"]')
    assert.ok(found, '未显示提交失败')
    return found
  })
  assert.equal(norm(alert.textContent), '提交失败：人工确认服务暂时不可用（测试）。')
  assert.equal(calls, 1)
  assert.equal(openDialog(), dialog, '失败后应保留对话框')
  assert.equal(checkbox.checked, true)
  assert.equal(checkbox.disabled, false)
  assert.equal(textarea.value, '保留这段核对说明')
  assert.equal(textarea.disabled, false)
  const submit = dialog.querySelector('button[type="submit"]')
  assert.equal(submit.disabled, false)
  assert.equal(norm(submit.textContent), '确认已完成')
  assert.equal(stageTile(container, 'room_selection').dataset.status, 'in_progress')
  assert.equal(currentCard(container).dataset.stageId, 'room_selection')
  assert.equal(norm(container.querySelector('.ntf-wf-heroStageTitle').textContent), '房间框选（模拟指引）')

  await click(submit, '重试确认已完成')
  await waitFor(() => assert.equal(currentCard(container)?.dataset.stageId, 'envelope_params'), '重试成功后未切换阶段')
  assert.equal(openDialog(), null)
  assert.equal(calls, 2)
  const tile = stageTile(container, 'room_selection')
  assert.equal(tile.dataset.status, 'completed')
  assert.match(norm(tile.textContent), /人工确认/)
  assert.doesNotMatch(norm(tile.textContent), /产物已验证/)
  assert.match(norm(container.querySelector('.ntf-wf-visuallyHidden').textContent), /已提交人工确认/)
})
