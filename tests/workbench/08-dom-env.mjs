// 08 结果与出书界面的 jsdom 测试环境：只在测试里使用，生产组件不依赖 jsdom。
// React / react-dom / 组件产物都必须在设置好 window/document 之后再加载。
import { JSDOM, VirtualConsole } from 'jsdom'

const virtualConsole = new VirtualConsole()
// jsdom 的 CSS 解析器不认识 color-mix()/:is() 等现代语法并会报 jsdomError；测试不依赖它的 CSS 解析。
virtualConsole.on('jsdomError', () => {})

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole,
})

const globals = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLFormElement',
  'HTMLTableElement',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'CustomEvent',
  'MutationObserver',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  // 注意：不能用 jsdom 的 performance 覆盖 Node 全局 —— jsdom 的 PerformanceImpl.now() 内部调用的
  // 就是全局 performance.now()，覆盖后会无限递归。Node 自带的 performance 足够 React 调度器使用。
]
for (const key of globals) {
  const value = dom.window[key]
  if (value === undefined) continue
  Object.defineProperty(globalThis, key, {
    value: typeof value === 'function' && /^(getComputedStyle|requestAnimationFrame|cancelAnimationFrame)$/.test(key) ? value.bind(dom.window) : value,
    configurable: true,
    writable: true,
  })
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

export const React = await import('react')
export const { act } = React
export const { createRoot } = await import('react-dom/client')
export const { ResultsPanel, SummaryTable, resultsCss } = await import('../../dist/workbench/esm/ui/results/index.js')
export {
  createMockWorkbenchApi,
  MOCK_API_NOTICE,
  MOCK_JOB_IDS,
  MOCK_PROJECT_IDS,
  MOCK_ROOM_IDS,
  MOCK_SUMMARY_FINGERPRINT,
  mockFixtures,
} from '../../dist/workbench/esm/mock/index.js'

/** 让真实定时器/微任务跑完，并用 act 冲出所有挂起的 React 更新。 */
export async function flush(ms = 0) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

/** 轮询条件直到成立；每次检查前都用 act 冲一轮更新。失败时附带当前页面文本便于定位。 */
export async function waitFor(check, label = '条件成立', { timeout = 3000, interval = 10 } = {}) {
  const start = Date.now()
  let lastError
  for (;;) {
    try {
      const value = check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    if (Date.now() - start > timeout) {
      const error = new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`)
      // 页面里 <style> 的 CSS 文本会占满 textContent 开头，所以取末尾的可见文案便于定位。
      const text = typeof globalThis.document === 'undefined' ? '' : globalThis.document.body?.textContent ?? ''
      error.detail = text.length > 6000 ? `…${text.slice(-6000)}` : text
      throw error
    }
    await flush(interval)
  }
}

/** 挂载 ResultsPanel 到独立容器；返回常用的查询/交互工具；t.after 自动卸载。 */
export async function mountResults(t, api, props = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let currentProps = { api, projectId: props.projectId ?? 'mock-project-ready', pollIntervalMs: 50, ...props }
  let unmounted = false

  async function rerender(next = {}) {
    currentProps = { ...currentProps, ...next }
    await act(async () => {
      root.render(React.createElement(ResultsPanel, currentProps))
    })
    await flush()
  }

  async function unmount() {
    if (unmounted) return
    unmounted = true
    await act(async () => {
      root.unmount()
    })
    container.remove()
    await flush()
  }

  t.after(async () => {
    await unmount()
  })

  await act(async () => {
    root.render(React.createElement(ResultsPanel, currentProps))
  })
  await flush()

  return {
    container,
    root,
    api,
    get currentApi() {
      return currentProps.api
    },
    rerender,
    unmount,
  }
}

/** 在 act 中点击元素（真实 DOM 激活行为，含复选框切换/表单提交）。 */
export async function click(element, label = '要点击的元素') {
  if (!element) throw new Error(`找不到${label}`)
  await act(async () => {
    element.click()
  })
  await flush()
}

/** 用原生 value setter + input 事件模拟用户输入，触发 React 的受控 onChange。 */
export async function typeInto(input, value) {
  if (!input) throw new Error('找不到输入框')
  const setter = Object.getOwnPropertyDescriptor(globalThis.HTMLInputElement.prototype, 'value').set
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new globalThis.Event('input', { bubbles: true }))
  })
  await flush()
}

export const byTestId = (container, id) => container.querySelector(`[data-testid="${id}"]`)
export const allByTestId = (container, id) => Array.from(container.querySelectorAll(`[data-testid="${id}"]`))

export function buttonByText(container, text, { exact = false } = {}) {
  const buttons = Array.from(container.querySelectorAll('button'))
  return buttons.find((button) => (exact ? button.textContent.trim() === text : button.textContent.includes(text)))
}

export function summaryRow(container, roomId) {
  return container.querySelector(`[data-testid="summary-row"][data-room-id="${roomId}"]`)
}

export function summaryCell(container, roomId, key) {
  const row = summaryRow(container, roomId)
  return row ? row.querySelector(`td[data-key="${key}"]`) : null
}

export function summaryRowIds(container) {
  return allByTestId(container, 'summary-row').map((row) => row.getAttribute('data-room-id'))
}

export function roomSheetRow(container, roomId) {
  return container.querySelector(`[data-testid="room-sheet-row"][data-room-id="${roomId}"]`)
}

export function jobItem(container, roomId) {
  return container.querySelector(`[data-testid="sheet-job-item"][data-room-id="${roomId}"]`)
}

/** 一个可手动 resolve/reject 的 Promise。 */
export function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 08 测试用的一组独立简略表列（与 mock fixture 不同，用于验证完全由元数据驱动）。 */
export const customColumns = [
  { key: 'floor', label: '楼层', kind: 'text' },
  { key: 'area', label: '面积', unit: 'm²', precision: 2, kind: 'number', totals: true },
  { key: 'coolingLoad', label: '夏季冷负荷', unit: 'kW', precision: 2, kind: 'number', totals: true },
  { key: 'heatingLoad', label: '冬季热负荷', unit: 'kW', precision: 2, kind: 'number', totals: true },
  { key: 'count', label: '设备数量', unit: '台', precision: 0, kind: 'integer', totals: true },
]

export const CUSTOM_ROOM_IDS = {
  hall: 'custom-room-hall',
  meeting: 'custom-room-meeting',
  office: 'custom-room-office',
  lobby: 'custom-room-lobby',
}

/** 4 行：null 与 0 并存、同值/不同值都有，供排序、筛选、选择与状态用例使用。 */
export function customTable(overrides = {}) {
  return {
    columns: customColumns,
    rows: [
      {
        roomId: CUSTOM_ROOM_IDS.hall,
        label: '门厅',
        values: { floor: '一层', area: 120.5, coolingLoad: 15.2, heatingLoad: null, count: 2 },
      },
      {
        roomId: CUSTOM_ROOM_IDS.meeting,
        label: '会议室',
        values: { floor: '一层', area: 88, coolingLoad: 8.05, heatingLoad: null, count: 0 },
      },
      {
        roomId: CUSTOM_ROOM_IDS.office,
        label: '办公室',
        values: { floor: '二层', area: 60.25, coolingLoad: 5.1, heatingLoad: 3.4, count: 1 },
      },
      {
        roomId: CUSTOM_ROOM_IDS.lobby,
        label: '大堂',
        values: { floor: '一层', area: 300, coolingLoad: 0, heatingLoad: 0, count: 0 },
      },
    ],
    totals: { floor: '合计', area: 568.75, coolingLoad: 28.35, heatingLoad: null, count: 3 },
    fingerprint: 'custom-fp-v1',
    source: { file: 'D:\\测试工程\\简略表.xlsx', modifiedAt: '2026-12-27T02:00:00.000Z' },
    ...overrides,
  }
}

/** 与 customTable 的房间一一对应的四类状态（数组顺序故意与表行不同，验证按 roomId 对齐）。 */
export function customStates(fingerprint = 'custom-fp-v1') {
  return [
    { roomId: CUSTOM_ROOM_IDS.lobby, state: 'unavailable', reason: '数据缺失，无法出书（测试）' },
    {
      roomId: CUSTOM_ROOM_IDS.office,
      state: 'stale',
      filePath: 'D:\\测试工程\\交回\\办公室-旧版计算书.xlsx',
      reason: '简略表已更新，需要重新生成（测试）',
    },
    { roomId: CUSTOM_ROOM_IDS.meeting, state: 'needs_generation' },
    {
      roomId: CUSTOM_ROOM_IDS.hall,
      state: 'current',
      filePath: 'D:\\测试工程\\交回\\门厅-计算书.xlsx',
    },
  ].map((state) => ({ ...state, fingerprint }))
}
