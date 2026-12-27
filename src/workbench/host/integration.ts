import path from 'node:path'
import type { WorkbenchDataBackend } from '../contracts/api.js'
import type { HostContextLike } from './index.js'
import { createProjectLibrary, type ProjectLibrary, type ProjectLibraryOptions } from './projects/index.js'
import {
  createProjectScopeWorkflowProgressStore,
  createWorkflowService,
  registerWorkflowReportTool as registerWorkflowReportToolHost,
  type WorkflowReportToolHostContext,
  type WorkflowService,
} from '../core/workflow/index.js'
import { createSummaryService, type SummaryService } from '../core/summary/index.js'
import { createParameterService, type ParameterService } from '../core/parameters/service.js'
import {
  createRoomSheetsService,
  type RoomSheetService,
  type RoomSheetServiceDependencies,
} from '../core/sheets/index.js'
import type { WorkbenchFileRegistration } from './registry.js'

/** 与根插件 makeLogger / ctx.logger 兼容的最小日志形状（只使用告警）。 */
export interface WorkbenchIntegrationLogger {
  warn?(message: string, ...args: unknown[]): void
}

/** 可由 09 透传给 05 的安全覆盖项；工程/简略表/登记回调始终由装配层注入，不能被覆盖。 */
export type WorkbenchSheetOverrides = Partial<
  Pick<
    RoomSheetServiceDependencies,
    | 'python'
    | 'skillsDirectory'
    | 'dataDirectory'
    | 'templateFile'
    | 'cityDatabaseFile'
    | 'parameterDatabaseFile'
    | 'roomInputFile'
    | 'resolveRoomCode'
    | 'timeoutMs'
    | 'logger'
    | 'now'
    | 'toolRunner'
    | 'platform'
    | 'env'
    | 'homeDirectory'
  >
>

export interface WorkbenchIntegrationOptions {
  /** 等同于 index.js 的 config.dataDir：插件数据根，工作台数据落 `<pluginDataDir>/workbench`。 */
  pluginDataDir?: string
  /** 直接覆盖工作台数据根（测试/自定义部署），优先级高于 pluginDataDir。 */
  dataDir?: string
  dshHome?: string
  env?: Readonly<Record<string, string | undefined>>
  /** 等同于 config.skillsDir；默认 DSH 主目录下 skills。 */
  skillsDirectory?: string
  /** ntfhjs 用户数据根（数据库在 `<dataDirectory>/_data`）；默认 pluginDataDir 或 DSH 主目录下 ntfhjs。 */
  dataDirectory?: string
  /** 等同于 config.python。 */
  python?: string
  now?: () => Date
  logger?: WorkbenchIntegrationLogger
  /** 初始登记回调；安装宿主后会改为安装实例的 registerFile（同一个内存登记簿）。 */
  registerFile?: (input: WorkbenchFileRegistration) => unknown
  /** 测试/专家入口：覆盖 05 的非结构依赖（工具执行器、模板、超时等）。 */
  sheets?: WorkbenchSheetOverrides
  onError?: (error: unknown) => void
}

/**
 * 02–05 的同一个已装配业务层。浏览器 RPC 与 Agent 阶段回报工具都引用这里的
 * workflow / summary / sheets 实例，不存在两份状态或第二套数据来源。
 */
export interface IntegratedWorkbench {
  readonly backend: WorkbenchDataBackend
  readonly library: ProjectLibrary
  readonly workflow: WorkflowService
  readonly summary: SummaryService
  readonly parameters: ParameterService
  readonly sheets: RoomSheetService
  /** 安装完成后由宿主注入真实登记簿；之后每次摘要读取/出书都会重新登记可打开产物。 */
  setRegisterFile(register: ((input: WorkbenchFileRegistration) => unknown) | undefined): void
  dispose(): void
}

const integrated = new WeakMap<object, IntegratedWorkbench>()

function safeWarn(logger: WorkbenchIntegrationLogger | undefined, message: string, ...args: unknown[]): void {
  try {
    logger?.warn?.(message, ...args)
  } catch {
    // 日志后端失败不能影响业务装配与 RPC 应答。
  }
}

function formatDetails(details: unknown): string {
  if (details === undefined) return ''
  if (typeof details === 'string') return details
  try {
    return JSON.stringify(details)
  } catch {
    return String(details)
  }
}

/**
 * 创建真实的 02–05 业务服务，不绑定任何具体宿主实例，也不读取或写入模拟数据。
 * 生产入口由 ensureIntegratedWorkbench / integrateWorkbenchBackend 调用。
 */
export function createIntegratedWorkbench(options: WorkbenchIntegrationOptions = {}): IntegratedWorkbench {
  if (!options || typeof options !== 'object') throw new TypeError('createIntegratedWorkbench 需要选项对象。')
  const logger = options.logger
  const libraryOptions: ProjectLibraryOptions = {
    ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
    ...(options.pluginDataDir === undefined ? {} : { pluginDataDir: options.pluginDataDir }),
    ...(options.dshHome === undefined ? {} : { dshHome: options.dshHome }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.now === undefined ? {} : { now: options.now }),
  }
  // ProjectLibrary 需要 warn(message, ...args)（printf 风格），与根插件 makeLogger 一致。
  if (logger) libraryOptions.logger = logger
  const library: ProjectLibrary = createProjectLibrary(libraryOptions)
  // 03 的适配器只接受普通对象形状（类实例原型会被拒绝）；用普通对象桥接同一个 02 实例。
  const store = createProjectScopeWorkflowProgressStore({
    scopes: { projectScope: (projectId: string) => library.projectScope(projectId) },
  })
  const workflow = createWorkflowService({
    getProject: (projectId) => library.getProject(projectId),
    store,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  let registerFile = options.registerFile
  const register = (input: WorkbenchFileRegistration): unknown => registerFile?.(input)
  const registrationError = (error: unknown): void => {
    safeWarn(logger, '[ntfhjs-workbench] 简略表可读取，但源工作簿登记失败：%s', formatDetails(error))
  }
  const summary = createSummaryService({
    getProject: (projectId) => library.getProject(projectId),
    registerFile: register,
    onRegisterError: registrationError,
  })
  const parameters = createParameterService({
    getProject: (projectId) => library.getProject(projectId),
    getScope: (projectId) => library.projectScope(projectId),
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const overrides = options.sheets ?? {}
  // 计算书工具的数据库/技能/解释器默认值来自同一份插件配置，避免界面显示已就绪而 05 却在
  // 默认位置找文件的“两套配置”。显式 sheets 覆盖优先级最高，便于测试注入工具执行器。
  // 05 的 dataDirectory 直接指向数据库所在目录；对外选项 dataDirectory /
  // pluginDataDir 则是 ntfhjs 用户数据根，数据库固定放在其 _data 子目录。
  // 两者相差这一层，若不补齐，真实安装会误报“缺少城市气象库/规范参数库”。
  const defaultDataRoot = options.dataDirectory ?? options.pluginDataDir ??
    (options.dshHome === undefined ? undefined : path.join(options.dshHome, 'ntfhjs'))
  const defaultDataDirectory =
    defaultDataRoot === undefined ? undefined : path.join(defaultDataRoot, '_data')
  const sheets = createRoomSheetsService({
    ...overrides,
    getProject: (projectId) => library.getProject(projectId),
    getSummary: (projectId) => summary.getSummary(projectId),
    registerFile: register,
    ...(overrides.skillsDirectory === undefined && options.skillsDirectory !== undefined
      ? { skillsDirectory: options.skillsDirectory }
      : {}),
    ...(overrides.dataDirectory === undefined && defaultDataDirectory !== undefined
      ? { dataDirectory: defaultDataDirectory }
      : {}),
    ...(overrides.python === undefined && options.python !== undefined ? { python: options.python } : {}),
    ...(overrides.now === undefined && options.now !== undefined ? { now: options.now } : {}),
    ...(overrides.logger === undefined && logger !== undefined
      ? { logger: { warn: (message: string, details?: Record<string, unknown>) => safeWarn(logger, message, formatDetails(details)) } }
      : {}),
  })

  // 每个方法都显式转发到同一个真实服务实例；不使用 mock adapter，也不在集成层重写业务规则。
  const backend: WorkbenchDataBackend = {
    listProjects: () => library.listProjects(),
    createProject: (input) => library.createProject(input),
    getProject: (projectId) => library.getProject(projectId),
    getProgress: (projectId) => workflow.getProgress(projectId),
    getPrompt: (projectId, stageId) => workflow.getPrompt({ projectId, stageId }),
    reportStage: (input) => workflow.reportStage(input),
    getSummary: (projectId) => summary.getSummary(projectId),
    getRoomSheetStates: (projectId, roomIds, summaryFingerprint) =>
      sheets.getRoomSheetStates(projectId, roomIds, summaryFingerprint),
    startRoomSheets: (input) => sheets.startRoomSheets(input),
    getRoomSheetJob: (jobId) => sheets.getRoomSheetJob(jobId),
    exportRoomSheets: (input) => sheets.exportRoomSheets(input),
    getParameterForms: (projectId) => parameters.getParameterForms(projectId),
    getParameterForm: (projectId, kind) => parameters.getParameterForm(projectId, kind),
    importParameterWorkbook: (projectId, kind) => parameters.importParameterWorkbook(projectId, kind),
    saveParameterDraft: (projectId, kind, input) => parameters.saveParameterDraft(projectId, kind, input),
    discardParameterDraft: (projectId, kind) => parameters.discardParameterDraft(projectId, kind),
    publishParameterForm: (projectId, kind, input) => parameters.publishParameterForm(projectId, kind, input),
  }

  let disposed = false
  return {
    backend,
    library,
    workflow,
    summary,
    parameters,
    sheets,
    setRegisterFile(next) {
      registerFile = next
    },
    dispose() {
      if (disposed) return
      disposed = true
      registerFile = undefined
      try {
        sheets.dispose()
      } catch (error) {
        safeWarn(logger, '[ntfhjs-workbench] 卸载计算书服务失败：%s', formatDetails(error))
      }
    },
  }
}

/** 安装期间供 01 文件登记、03 工具注册与 05 出书共享同一业务层。 */
export function ensureIntegratedWorkbench(ctx: HostContextLike, options: WorkbenchIntegrationOptions = {}): IntegratedWorkbench {
  if (!ctx || typeof ctx !== 'object') throw new TypeError('ensureIntegratedWorkbench 需要宿主 Context。')
  const existing = integrated.get(ctx)
  if (existing) return existing
  let logger = options.logger
  if (!logger) {
    try {
      logger = ctx.logger
    } catch {
      logger = undefined
    }
  }
  const bundle = createIntegratedWorkbench({
    ...options,
    ...(logger === undefined ? {} : { logger }),
  })
  integrated.set(ctx, bundle)
  return bundle
}

/** 按宿主 ctx 取回已装配业务层（未装配返回 null）。 */
export function getIntegratedWorkbench(ctx: object): IntegratedWorkbench | null {
  return integrated.get(ctx) ?? null
}

/**
 * 09 的唯一后端装配点：真实 02–05 服务聚合为一个 WorkbenchDataBackend。
 * 同一 ctx 重复调用返回同一个 bundle / backend；配置以首次装配为准（index.js 两处入口传同一份）。
 */
export function integrateWorkbenchBackend(
  ctx: HostContextLike,
  options: WorkbenchIntegrationOptions = {},
): WorkbenchDataBackend {
  return ensureIntegratedWorkbench(ctx, options).backend
}

/** 宿主安装卸载时释放 05 子进程；报告工具持有的 workflow 仍可安全处理纯阶段记录。 */
export function disposeIntegratedWorkbench(ctx: object): void {
  const bundle = integrated.get(ctx)
  if (!bundle) return
  integrated.delete(ctx)
  bundle.dispose()
}

/**
 * 把 03 的阶段回报工具注册进 DSH 宿主工具表。工具直接使用与浏览器后端相同的
 * workflow 服务；source:'agent' 由工具定义强制，成功产物由 workflow 按工程目录核验。
 */
export function registerWorkbenchReportTool(
  ctx: HostContextLike,
  options: WorkbenchIntegrationOptions = {},
): void {
  const bundle = ensureIntegratedWorkbench(ctx, options)
  let contextLogger: WorkbenchIntegrationLogger | undefined
  try {
    contextLogger = ctx.logger
  } catch {
    contextLogger = undefined
  }
  const logger = options.logger ?? contextLogger
  registerWorkflowReportToolHost(ctx as unknown as WorkflowReportToolHostContext, bundle.workflow, {
    logger: {
      warn(message: string, error?: unknown) {
        safeWarn(logger, message, ...(error === undefined ? [] : [formatDetails(error)]))
      },
    },
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  })
}
