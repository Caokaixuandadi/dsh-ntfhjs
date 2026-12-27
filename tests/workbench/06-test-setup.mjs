/**
 * 06 组件测试的 DOM 环境（node:test + jsdom + @testing-library/react）。
 * 只被 06-*.test.mjs 引入；不会被 node --test 的 *.test.mjs 通配符单独执行。
 */
import { JSDOM, VirtualConsole } from 'jsdom'

// jsdom 的 CSS 解析器不认识 color-mix()，这里不把它的样式表告警转发到测试输出。
const virtualConsole = new VirtualConsole()
virtualConsole.on('jsdomError', () => {})

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole,
})
const { window } = dom

for (const key of Object.getOwnPropertyNames(window)) {
  if (key === 'undefined' || key.startsWith('_')) continue
  if (key in globalThis) continue
  try {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get: () => window[key],
      set: (value) => {
        window[key] = value
      },
    })
  } catch {
    // 少数只读宿主属性无需暴露。
  }
}

Object.defineProperty(globalThis, 'window', { value: window, configurable: true, writable: true })
Object.defineProperty(globalThis, 'document', { value: window.document, configurable: true, writable: true })
try {
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
} catch {
  // Node 自带只读 navigator 时保留宿主版本。
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
