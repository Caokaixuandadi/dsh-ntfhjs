import type { ArtifactRef, JsonValue, ProgressView, StageId, StageStatus } from '../../contracts/types.js'
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../../contracts/types.js'
import { WorkbenchError } from '../../contracts/errors.js'
import { STAGE_STATUS_LABELS, getWorkflowStage } from './catalog.js'
import { WORKBENCH_REPORT_TOOL_NAME } from './names.js'
import type { WorkflowReportArtifactInput, WorkflowService, WorkflowStageReportInput } from './workflow-service.js'

/** tools.register 的返回值是取消注册的函数。这里只依赖这条运行时结构，不把 03 绑定到 DSH 源码包。 */
export interface WorkflowReportToolsRegistry {
  register(definition: WorkflowReportToolDefinition): () => void
}

export interface WorkflowReportToolLogger {
  warn(message: string, error?: unknown): void
}

export interface RegisterWorkflowReportToolOptions {
  /** 已拿到注册表的宿主/测试可直接注入；常规宿主使用 ctx.inject 自动解析。 */
  tools?: WorkflowReportToolsRegistry
  logger?: WorkflowReportToolLogger
  /** 注册或解析失败时通知宿主；回调本身抛错会被隔离。 */
  onError?: (error: unknown) => void
}

/**
 * Cordis 风格宿主的最小结构。root index.js 已验证的用法是：
 * ctx.inject(['tools'], scoped => scoped.effect(() => scoped.tools.register(definition)))。
 */
export interface WorkflowReportToolHostContext {
  inject?: (names: readonly string[], callback: (scope: unknown) => unknown) => unknown
  effect?: (callback: () => void | (() => void)) => unknown
  get?: (name: string) => unknown
  [key: string]: unknown
}

export interface WorkflowReportToolSuccess {
  ok: true
  text: string
  projectId: string
  stageId: StageId
  status: StageStatus
  source: 'agent'
  note: string
  artifacts: ArtifactRef[]
  updatedAt: string
  currentStageId: StageId | ''
  allCompleted: boolean
}

export interface WorkflowReportToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render(args: unknown, value: JsonValue): Array<{ type: 'text'; text: string }>
  }
  execute(args: unknown, exec?: unknown): Promise<WorkflowReportToolSuccess>
}

const REPORT_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    projectId: {
      type: 'string',
      description: '当前工程 ID，必须等于提示词页显示的工程 ID；不能猜或用目录名代替。',
    },
    stageId: {
      type: 'string',
      enum: [...WORKBENCH_STAGE_IDS],
      description: '本次回报对应的阶段 ID：project_prep、drawing_basics、room_selection、envelope_params、envelope_compliance、internal_gains、room_loads、summary_books 之一。',
    },
    status: {
      type: 'string',
      enum: [...WORKBENCH_STAGE_STATUSES],
      description: '本阶段当前真实状态。agent 报 completed 必须至少带一个工程目录内真实存在的产物；waiting_user/blocked 必须写非空 note 说明缺什么、已做到哪与如何继续。',
    },
    note: {
      type: 'string',
      description: '本阶段说明：已完成内容、核验结果、等待用户补齐/确认的事项或阻塞原因。不要写虚假完成或不存在的产物。',
    },
    artifacts: {
      type: 'array',
      description: '本阶段已真实保存的交付文件；不要列计划生成的文件、空模板或工程目录外的文件。verified 由宿主重新核验，不能传入。',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工程目录的路径（优先、用 / 分隔）或工程目录内的绝对路径。' },
          label: { type: 'string', description: '可选的简短中文说明。' },
        },
        required: ['path'],
        additionalProperties: false,
      },
    },
  },
  required: ['projectId', 'stageId', 'status'],
  additionalProperties: false,
}

const REPORT_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', const: true },
    text: { type: 'string' },
    projectId: { type: 'string' },
    stageId: { type: 'string', enum: [...WORKBENCH_STAGE_IDS] },
    status: { type: 'string', enum: [...WORKBENCH_STAGE_STATUSES] },
    source: { type: 'string', const: 'agent' },
    note: { type: 'string' },
    artifacts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          label: { type: 'string' },
          verified: { type: 'boolean', const: true },
        },
        required: ['path', 'verified'],
        additionalProperties: false,
      },
    },
    updatedAt: { type: 'string' },
    currentStageId: { type: 'string', enum: [...WORKBENCH_STAGE_IDS, ''] },
    allCompleted: { type: 'boolean' },
  },
  required: ['ok', 'text', 'projectId', 'stageId', 'status', 'source', 'note', 'artifacts', 'updatedAt', 'currentStageId', 'allCompleted'],
  additionalProperties: false,
}

/**
 * 生成一个普通 DSH ToolDefinition：只有 execute 通过 service.reportStage 落盘，
 * 调用方永远无法用参数指定 source:'user' 或 verified:true 来冒充宿主核验。
 */
export function createWorkflowReportToolDefinition(service: WorkflowService): WorkflowReportToolDefinition {
  if (!service || typeof service.reportStage !== 'function') {
    throw new WorkbenchError('INTERNAL_ERROR', '创建阶段回报工具需要已装配的进度服务。')
  }
  return {
    name: WORKBENCH_REPORT_TOOL_NAME,
    description:
      '暖通负荷计算工作台的阶段进度回报工具（宿主工具，不是 ntfhjs_status）。仅在提示词指定的阶段有真实新进展或需如实标记等待/阻塞时，用实际 projectId、stageId 调用。Agent 调用后 source 固定为 agent；completed 至少要有一个工程目录内真实存在的产物；waiting_user/blocked 必须写清缺什么和如何继续。工具只核验文件存在且在工程目录内，不判断计算内容，不负责代写或生成产物。调用成功后以返回的 currentStageId 与 allCompleted 为准。',
    parameters: REPORT_PARAMETERS,
    output: {
      schema: REPORT_OUTPUT_SCHEMA,
      render(_args, value) {
        const text = value !== null && typeof value === 'object' && !Array.isArray(value) &&
          typeof value.text === 'string' && value.text.trim()
          ? value.text
          : '已登记阶段进度。'
        return [{ type: 'text', text }]
      },
    },
    async execute(args) {
      // 只覆盖来源；参数里的 verified 等额外值由 service 的严格解析忽略，不赋予任何含义。
      const raw = (args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {}) as Record<string, unknown>
      const input: WorkflowStageReportInput = {
        projectId: raw.projectId as string,
        stageId: raw.stageId as StageId,
        status: raw.status as StageStatus,
        ...(raw.note === undefined ? {} : { note: raw.note as string }),
        ...(raw.artifacts === undefined ? {} : { artifacts: raw.artifacts as WorkflowReportArtifactInput[] }),
        source: 'agent' as const,
      }
      const view = await service.reportStage(input)
      return makeSuccess(view, input.stageId)
    },
  }
}

function makeSuccess(view: ProgressView, requestedStageId: unknown): WorkflowReportToolSuccess {
  const stage = view.stages.find((item) => item.id === requestedStageId)
  if (!stage) {
    throw new WorkbenchError('INTERNAL_ERROR', '阶段进度已回报但未能从结果中读取该阶段。')
  }
  const definition = getWorkflowStage(stage.id)
  const current = view.currentStageId === null ? null : getWorkflowStage(view.currentStageId)
  const currentText = current === null
    ? '中央进度显示全部八个阶段已完成。'
    : `中央进度当前高亮第 ${current.order} 步「${current.title}」（${current.id}${view.currentStageId === stage.id ? '，仍是本阶段' : ''}）。`
  const lines = [
    `已由 Agent 登记：第 ${definition.order} 步「${definition.title}」（${stage.id}）→ ${STAGE_STATUS_LABELS[stage.status]}（${stage.status}）。`,
    `进度记录时间：${view.updatedAt}。`,
    currentText,
  ]
  if (stage.note.trim()) lines.push(`登记说明：${stage.note.trim()}`)
  if (stage.artifacts.length > 0) {
    lines.push('宿主已核验存在于工程目录内的产物：')
    for (const artifact of stage.artifacts) {
      lines.push(`- ${artifact.path}${artifact.label ? `（${artifact.label}）` : ''}${artifact.verified ? '' : '（未核验）'}`)
    }
  } else {
    lines.push('本次未登记产物。')
  }
  lines.push('注意：宿主只核验产物文件确实存在且在工程目录内，不代替对公式、数值与内容正确性的复核；Agent 登记不等于用户手工确认。')
  return {
    ok: true,
    text: lines.join('\n'),
    projectId: view.projectId,
    stageId: stage.id,
    status: stage.status,
    source: 'agent',
    note: stage.note,
    artifacts: stage.artifacts.map((artifact) => ({
      path: artifact.path,
      ...(artifact.label === undefined ? {} : { label: artifact.label }),
      verified: artifact.verified,
    })),
    updatedAt: view.updatedAt,
    currentStageId: view.currentStageId ?? '',
    allCompleted: view.currentStageId === null,
  }
}

/**
 * 在插件 apply 的根上下文调用。优先使用与 root index.js 相同的 inject/effect 作用域注册；
 * tools 尚未提供时记录警告而不让工作台整体崩溃，等工具服务可用后再注册。
 */
export function registerWorkflowReportTool(
  ctx: WorkflowReportToolHostContext,
  service: WorkflowService,
  options: RegisterWorkflowReportToolOptions = {},
): void {
  const definition = createWorkflowReportToolDefinition(service)
  const logger = options.logger ?? console
  const report = (error: unknown): void => {
    try {
      options.onError?.(error)
    } catch {
      // 诊断回调的错误不能反过来破坏插件启动。
    }
    try {
      logger.warn('[ntfhjs-workbench] 阶段回报工具未注册到当前会话。', error)
    } catch {
      // 日志器不可用时保持进程稳定。
    }
  }
  const install = (scope: unknown): void | (() => void) => {
    try {
      const tools = options.tools ?? readToolsRegistry(scope)
      if (!tools) {
        report(new WorkbenchError('INTERNAL_ERROR', '当前宿主未提供可用的 tools 服务，阶段回报工具保持未注册。'))
        return undefined
      }
      const dispose = tools.register(definition)
      if (typeof dispose !== 'function') {
        throw new WorkbenchError('INTERNAL_ERROR', 'tools.register 未返回可用的取消注册函数。')
      }
      return () => { try { dispose() } catch (error) { report(error) } }
    } catch (error) {
      report(error)
      return undefined
    }
  }

  try {
    if (!ctx || typeof ctx !== 'object') {
      report(new WorkbenchError('INTERNAL_ERROR', '工具注册需要可用的 Cordis 根上下文。'))
      return
    }
    if (options.tools) {
      // 与真实 Cordis 一致：有根上下文时就纳入 effect 生命周期；测试替身可不带 effect。
      if (typeof ctx.effect === 'function') ctx.effect(() => install(ctx))
      else install(ctx)
      return
    }
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], (scope: unknown) => {
        try {
          if (scope && typeof scope === 'object' && typeof (scope as { effect?: unknown }).effect === 'function') {
            return (scope as { effect: (callback: () => void | (() => void)) => unknown }).effect(() => install(scope))
          }
          return install(scope)
        } catch (error) {
          report(error)
          return undefined
        }
      })
      return
    }
    install(ctx)
  } catch (error) {
    report(error)
  }
}

function readToolsRegistry(scope: unknown): WorkflowReportToolsRegistry | undefined {
  if (!scope || typeof scope !== 'object') return undefined
  let direct: unknown
  try {
    direct = (scope as { tools?: unknown }).tools
  } catch {
    direct = undefined
  }
  if (isToolsRegistry(direct)) return direct
  const get = (scope as { get?: unknown }).get
  if (typeof get !== 'function') return undefined
  let fromContainer: unknown
  try {
    fromContainer = get.call(scope, 'tools')
  } catch {
    return undefined
  }
  return isToolsRegistry(fromContainer) ? fromContainer : undefined
}

function isToolsRegistry(value: unknown): value is WorkflowReportToolsRegistry {
  return value !== null && typeof value === 'object' && typeof (value as { register?: unknown }).register === 'function'
}
