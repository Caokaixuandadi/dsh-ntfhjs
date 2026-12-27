import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const bundlePath = path.join(repo, 'dist', 'workbench', 'client.js')
const bundle = readFileSync(bundlePath, 'utf8')

test('构建出的浏览器入口包在 DSH Web ModuleLoader 外壳中，不依赖 Node 内置模块', () => {
  assert.ok(statSync(bundlePath).size > 5_000)
  assert.ok(bundle.startsWith('/* dsh-ntfhjs workbench client'))
  assert.ok(bundle.includes('window.__ModuleLoader__.load({id:`dsh-ntfhjs`,factory:require=>'))
  assert.equal((bundle.match(/__ModuleLoader__\.load\(/g) ?? []).length, 1)
  assert.equal(bundle.includes('node:fs'), false)
  assert.equal(bundle.includes('node:http'), false)
  assert.equal(bundle.includes('child_process'), false)
  assert.equal(bundle.includes('sourceMappingURL'), false)
  // 只应 require 宿主提供的 React 运行时；不得把 React 本体或 mock 适配器打进生产入口。
  const required = [...bundle.matchAll(/require\((["'])([^"']+)\1\)/g)].map((match) => match[2])
  assert.ok(required.length > 0)
  assert.ok(required.every((name) => ['react', 'react/jsx-runtime', 'react-dom'].includes(name)), `意外 require：${required.join(', ')}`)
  assert.equal(bundle.includes('MOCK_API_NOTICE'), false)
  assert.equal(bundle.includes('createMockWorkbenchApi'), false)
  assert.equal(bundle.includes('/__ntfhjs/workbench/rpc'), true)
})

test('浏览器入口可执行并导出 apply/inject，注册宿主约定的 native main 与 sidebar.panellist', () => {
  const loaded = []
  const errors = []
  const window = { __ModuleLoader__: { load(module) { loaded.push(module) } } }
  const sandbox = { window, console: { error: (...args) => errors.push(args), warn: (...args) => errors.push(args) } }
  vm.createContext(sandbox)
  vm.runInContext(bundle, sandbox, { filename: 'dsh-ntfhjs-client.js', timeout: 5_000 })
  assert.equal(errors.length, 0)
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].id, 'dsh-ntfhjs')
  assert.equal(typeof loaded[0].factory, 'function')

  const reactStub = {
    useEffect: () => {},
    useState: (initial) => [initial, () => {}],
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
  }
  const jsxStub = { jsx: (...args) => ({ args }), jsxs: (...args) => ({ args }), Fragment: Symbol('Fragment') }
  // 07 的复制反馈弹窗使用 createPortal；宿主与 esbuild 外部化清单均提供 react-dom。
  const reactDomStub = { createPortal: (node) => node }
  const exports = loaded[0].factory((name) => {
    if (name === 'react') return reactStub
    if (name === 'react/jsx-runtime') return jsxStub
    if (name === 'react-dom') return reactDomStub
    throw new Error(`unexpected require ${name}`)
  })
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(Array.from(exports.inject), ['slots', 'layout'])
  assert.equal(exports.apply, exports.default.apply)

  const registrations = []
  const effectCalls = []
  let disposed = 0
  const ctx = {
    effect(fn, label) {
      effectCalls.push(label)
      const cleanup = fn()
      assert.equal(typeof cleanup, 'function')
      return () => { cleanup(); disposed += 1 }
    },
    slots: {
      inject(slot, register) {
        assert.equal(typeof register, 'function')
        const cleanup = register()
        assert.equal(typeof cleanup, 'function')
        return cleanup
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
  exports.apply(ctx)
  assert.equal(effectCalls.length, 2)
  assert.deepEqual(registrations.map((item) => item.options.name), ['main', 'sidebar.panellist'])
  assert.equal(registrations[0].options.key, 'ntfhjs.workbench')
  assert.equal(registrations[1].options.id, 'ntfhjs.workbench')
  assert.equal(registrations[1].options.order, 30)
  assert.equal(registrations[1].options.label(), '负荷计算工作台')
  for (const item of registrations) assert.equal(typeof item.component, 'function')
  assert.equal(registrations[0].component.name, 'WorkbenchPage')
  assert.equal(registrations[1].component.name, 'WorkbenchIcon')
})
