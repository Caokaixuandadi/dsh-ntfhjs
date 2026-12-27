import { DEFAULT_ERROR_MESSAGES, WorkbenchError } from '../contracts/errors.js'
import type { WorkbenchDataBackend } from '../contracts/api.js'
import { WORKBENCH_RPC_PATH } from '../contracts/protocol.js'
import { createWorkbenchRpcHandler } from './bridge.js'
import {
  disposeIntegratedWorkbench,
  ensureIntegratedWorkbench,
  type WorkbenchIntegrationOptions,
} from './integration.js'
import { WorkbenchFileRegistry, type DesktopFilesLike, type WorkbenchFileRegistration } from './registry.js'

export interface HostLoggerLike {
  warn?(message: string, ...args: unknown[]): void
}

export interface HostWebServerLike {
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void | Promise<void>
    auth?: 'anonymous' | 'required' | 'deny'
  }): () => void
}

/** 只用结构类型描述宿主 Context，避免把 01 的构建绑定到某一份 DSH 安装路径。 */
export interface HostContextLike {
  webServer?: HostWebServerLike
  desktopFiles?: DesktopFilesLike
  logger?: HostLoggerLike
  get?(name: string): unknown
  on?(event: string, listener: (...args: any[]) => void): unknown
}

export interface InstallWorkbenchHostOptions {
  /** 测试/自定义装配可显式覆盖；未给出时调用 integration.ts。 */
  backend?: WorkbenchDataBackend | null
  onError?: (error: unknown) => void
  /**
   * 由插件入口通过 `ctx.inject(['webServer'], ...)` 解析后传入。
   * Cordis 的根插件 Context 不允许直接读取未声明的服务，所以不能只依赖 `ctx.webServer`。
   */
  webServer?: HostWebServerLike
  /** 从注入作用域按次读取官方 DesktopFiles 服务；未给出时回退到 ctx 的 get/property。 */
  getDesktopFiles?: () => DesktopFilesLike | undefined
  /** 09 真实业务层的路径/解释器配置（来自根插件 config 与 makeLogger）。 */
  integration?: WorkbenchIntegrationOptions
}

export interface WorkbenchHostInstallation {
  readonly rpcPath: string
  /** 可信宿主模块用它登记可打开产物；浏览器没有任何改写登记簿的 RPC。 */
  readonly registry: WorkbenchFileRegistry
  registerFile(input: WorkbenchFileRegistration): () => void
  setBackend(backend: WorkbenchDataBackend | null): void
  getBackend(): WorkbenchDataBackend | null
  dispose(): void
}

const installations = new WeakMap<object, WorkbenchHostInstallation>()

/** 09 集成时按同一个宿主 ctx 取回当前底座（含 registerFile / setBackend）。 */
export function getInstalledWorkbenchHost(ctx: object): WorkbenchHostInstallation | null {
  return installations.get(ctx) ?? null
}

export function installWorkbenchHost(
  ctx: HostContextLike,
  options: InstallWorkbenchHostOptions = {},
): WorkbenchHostInstallation {
  if (!ctx || typeof ctx !== 'object') throw new TypeError('installWorkbenchHost 需要宿主 Context。')
  const existing = installations.get(ctx)
  if (existing) return existing
  let webServer = options.webServer
  if (!webServer) {
    // 直接读取 Cordis 根 Context 上未声明注入的服务会抛错；保留对
    // 普通对象/测试替身的兼容，同时不让真实宿主的异常逃出诊断边界。
    try {
      webServer = ctx.webServer
    } catch {
      webServer = undefined
    }
    if (!webServer && typeof ctx.get === 'function') {
      try {
        webServer = ctx.get('webServer') as HostWebServerLike | undefined
      } catch {
        webServer = undefined
      }
    }
  }
  if (!webServer || typeof webServer.register !== 'function') {
    throw new Error('[ntfhjs-workbench] 当前宿主没有 webServer，无法安装工作台路由。')
  }
  const logger = ctx.logger
  const reportBackgroundError = (error: unknown): void => {
    options.onError?.(error)
    try {
      logger?.warn?.('[ntfhjs-workbench] 工作台内部异常：%s', error instanceof Error ? (error.stack ?? error.message) : String(error))
    } catch {
      // 日志后端自身失败不能打断 RPC 应答。
    }
  }
  const resolveDesktopFiles = (): DesktopFilesLike | undefined => {
    try {
      const injected = options.getDesktopFiles?.()
      if (injected) return injected
    } catch {
      // 注入作用域已经失效时继续尝试原 Context，仍取不到就返回 FILE_OPEN_UNAVAILABLE。
    }
    try {
      if (ctx.desktopFiles) return ctx.desktopFiles
    } catch {
      // Cordis 插件 Context 上未声明注入的服务会抛错，交由 get 回退或空值。
    }
    if (typeof ctx.get === 'function') {
      try {
        return ctx.get('desktopFiles') as DesktopFilesLike | undefined
      } catch {
        return undefined
      }
    }
    return undefined
  }

  const registry = new WorkbenchFileRegistry()
  let backend: WorkbenchDataBackend | null = options.backend ?? null
  let disposed = false
  let removeDisposeListener: (() => void) | undefined

  const handler = createWorkbenchRpcHandler({
    registry,
    getBackend: () => backend,
    getDesktopFiles: resolveDesktopFiles,
    onError: reportBackgroundError,
  })
  const removeRoute = webServer.register({
    kind: 'exact',
    path: WORKBENCH_RPC_PATH,
    handler,
    // 保持 WebServer 默认 auth:'required'；不在这里重复做凭据校验或放宽来源。
  })

  const installation: WorkbenchHostInstallation = {
    rpcPath: WORKBENCH_RPC_PATH,
    registry,
    registerFile: (input) => registry.register(input),
    setBackend: (next) => {
      if (disposed) throw new WorkbenchError('BACKEND_UNAVAILABLE', DEFAULT_ERROR_MESSAGES.BACKEND_UNAVAILABLE)
      backend = next
    },
    getBackend: () => backend,
    dispose: () => {
      if (disposed) return
      disposed = true
      installations.delete(ctx)
      try {
        removeRoute()
      } finally {
        registry.dispose()
        disposeIntegratedWorkbench(ctx)
        backend = null
        const remove = removeDisposeListener
        removeDisposeListener = undefined
        if (typeof remove === 'function') remove()
      }
    },
  }

  installations.set(ctx, installation)
  try {
    if (options.backend === undefined) {
      // 09 的装配层在 install 期间也能通过 getInstalledWorkbenchHost(ctx) 登记文件；
      // 报告工具先启动时复用同一缓存 bundle，这里补上真实登记簿回调。
      const bundle = ensureIntegratedWorkbench(ctx, options.integration)
      bundle.setRegisterFile((input) => installation.registerFile(input))
      backend = bundle.backend
    }
    if (typeof ctx.on === 'function') {
      const off = ctx.on('dispose', () => installation.dispose())
      if (typeof off === 'function') removeDisposeListener = off as () => void
    }
    return installation
  } catch (error) {
    reportBackgroundError(error)
    installation.dispose()
    throw error
  }
}

export * from './registry.js'
export * from './bridge.js'
export {
  integrateWorkbenchBackend,
  ensureIntegratedWorkbench,
  getIntegratedWorkbench,
  disposeIntegratedWorkbench,
  createIntegratedWorkbench,
  registerWorkbenchReportTool,
} from './integration.js'
export type {
  WorkbenchIntegrationLogger,
  WorkbenchIntegrationOptions,
  WorkbenchSheetOverrides,
  IntegratedWorkbench,
} from './integration.js'
