/**
 * DSH 文件夹选择器接入测试。
 * 被测模块从构建产物 dist/workbench/esm 导入，需先 build:workbench。
 */
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'

const esm = '../../dist/workbench/esm'
const {
  resolveDshDirectoryPicker,
  installDefaultDirectoryPicker,
  getDefaultDirectoryPicker,
  setDefaultDirectoryPicker,
  subscribeDefaultDirectoryPicker,
} = await import(`${esm}/client/directory-picker.js`)

afterEach(() => {
  setDefaultDirectoryPicker(undefined)
  delete globalThis.__DSH_DIRECTORY_PICKER__
  delete globalThis.__DSH_DIRECTORY_PICKER_BACKEND__
})

test('目录选择器解析：desktop preload 优先于 uiWorkspace；browse 不回退；取消归一化为 null', async () => {
  const calls = []
  const desktop = {
    pick() {
      calls.push('desktop')
      return '  D:\\桌面选择\\工程  '
    },
  }
  const workspace = {
    pickDirectory() {
      calls.push('workspace')
      return 'E:\\工作区选择\\工程'
    },
  }

  const preferred = resolveDshDirectoryPicker({ desktop, workspace, backendKind: 'browse' })
  assert.equal(typeof preferred, 'function')
  // desktop 原生 preload 可用时优先，即使远程 browse 声明存在。
  assert.equal(await preferred(), '  D:\\桌面选择\\工程  ')
  assert.deepEqual(calls, ['desktop'])

  const fromWorkspace = resolveDshDirectoryPicker({ workspace, backendKind: 'native' })
  assert.equal(typeof fromWorkspace, 'function')
  assert.equal(await fromWorkspace(), 'E:\\工作区选择\\工程')
  assert.deepEqual(calls, ['desktop', 'workspace'])

  // 远程浏览没有原生目录选择能力，不能假装能选。
  assert.equal(resolveDshDirectoryPicker({ workspace, backendKind: 'browse' }), undefined)
  // 缺失/形状不对的服务返回 undefined，不抛错。
  assert.equal(resolveDshDirectoryPicker({}), undefined)
  assert.equal(resolveDshDirectoryPicker({ desktop: { pick: 'x' }, workspace: {}, backendKind: 'native' }), undefined)
  assert.equal(resolveDshDirectoryPicker({ workspace: null, backendKind: undefined }), undefined)

  // 取消 / 空串统一成 null，由界面保留原输入。
  for (const value of ['', '   ', null, undefined, 42]) {
    const picker = resolveDshDirectoryPicker({ workspace: { pickDirectory: () => value } })
    assert.ok(picker)
    assert.equal(await picker(), null, `返回值 ${String(value)} 应归一化为 null`)
  }
})

test('目录选择器解析：选择器抛出的错误原样传给界面，不被吞掉或伪装成取消', async () => {
  const boom = new Error('目录选择窗口打开失败')
  const picker = resolveDshDirectoryPicker({
    workspace: {
      pickDirectory() {
        throw boom
      },
    },
  })
  assert.ok(picker)
  await assert.rejects(picker, (error) => error === boom)

  const asyncBoom = new Error('异步失败')
  const asyncPicker = resolveDshDirectoryPicker({
    desktop: {
      async pick() {
        throw asyncBoom
      },
    },
  })
  assert.ok(asyncPicker)
  await assert.rejects(asyncPicker, (error) => error === asyncBoom)
})

test('安装目录选择器：可选注入 uiWorkspace，注册/退订/清理默认选择器跟随 scope 生命周期', async () => {
  let injectedDeps
  let injectCallback
  const ctx = {
    inject(deps, callback) {
      injectedDeps = deps
      injectCallback = callback
    },
    effect() {
      throw new Error('应通过 uiWorkspace scope.effect 注册，不应直接落到外层 effect')
    },
    get() {
      throw new Error('有 ctx.inject 时不应同步读取外层 ctx.get')
    },
  }
  installDefaultDirectoryPicker(ctx)
  assert.deepEqual(injectedDeps, ['uiWorkspace'])
  assert.equal(typeof injectCallback, 'function')
  assert.equal(getDefaultDirectoryPicker(), undefined)

  const workspace = { pickDirectory: async () => 'E:\\工作区\\选中目录' }
  let scopeEffect
  let scopeEffectLabel
  let scopeCleanupCalls = 0
  const scope = {
    get(name) {
      assert.equal(name, 'uiWorkspace')
      return workspace
    },
    effect(fn, label) {
      scopeEffect = fn
      scopeEffectLabel = label
      return () => {
        scopeCleanupCalls += 1
      }
    },
  }
  injectCallback(scope)
  assert.equal(typeof scopeEffect, 'function')
  assert.match(scopeEffectLabel, /directory picker/)

  let notifications = 0
  const unsubscribe = subscribeDefaultDirectoryPicker(() => {
    notifications += 1
  })
  const cleanup = scopeEffect()
  assert.equal(typeof cleanup, 'function')
  const picker = getDefaultDirectoryPicker()
  assert.equal(typeof picker, 'function')
  assert.equal(notifications, 1)
  assert.equal(await picker(), 'E:\\工作区\\选中目录')

  cleanup()
  assert.equal(getDefaultDirectoryPicker(), undefined)
  assert.equal(notifications, 2)
  assert.equal(scopeCleanupCalls, 0, '注册的 scope effect 自己返回的清理由宿主调用，默认选择器清理不依赖它')
  unsubscribe()
  const late = async () => 'D:\\不应通知'
  setDefaultDirectoryPicker(late)
  assert.equal(notifications, 2)
  setDefaultDirectoryPicker(undefined)
})

test('安装目录选择器：宿主无 ctx.inject 时只读取已就绪的 uiWorkspace，并服从全局能力声明', async () => {
  globalThis.__DSH_DIRECTORY_PICKER__ = { pick: async () => 'D:\\preload\\目录' }
  globalThis.__DSH_DIRECTORY_PICKER_BACKEND__ = { kind: 'browse' }
  const workspace = { pickDirectory: async () => 'E:\\workspace\\目录' }
  let outerEffectCalls = 0
  let cleanup
  const ctx = {
    get(name) {
      assert.equal(name, 'uiWorkspace')
      return workspace
    },
    effect(fn, label) {
      outerEffectCalls += 1
      assert.match(label, /directory picker/)
      cleanup = fn()
      return cleanup
    },
  }
  installDefaultDirectoryPicker(ctx)
  assert.equal(outerEffectCalls, 1)
  const picker = getDefaultDirectoryPicker()
  assert.equal(typeof picker, 'function')
  // preload 在 browse 声明下仍然优先（desktop 自带原生选择能力）。
  assert.equal(await picker(), 'D:\\preload\\目录')
  cleanup()
  assert.equal(getDefaultDirectoryPicker(), undefined)

  // 没有可用的 uiWorkspace 时不注册假的默认选择器，手填路径照常可用。
  let ran = 0
  installDefaultDirectoryPicker({
    get() {
      return undefined
    },
    effect() {
      ran += 1
    },
  })
  assert.equal(ran, 0)
  assert.equal(getDefaultDirectoryPicker(), undefined)
})
