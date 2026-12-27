import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { IsoDateTime, ProgressView, PromptView, StageId, StageProgress, StageSource, StageStatus } from '../../contracts/types.js'
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../../contracts/types.js'
import { WorkbenchError } from '../../contracts/errors.js'
import { renderWorkflowPrompt } from './prompts.js'
import { assertWorkflowProgressRecord, type WorkflowProgressRecord, type WorkflowProgressStore } from './progress-store.js'

export type WorkflowProjectRecord = Pick<import('../../contracts/types.js').ProjectRecord, 'id' | 'name' | 'directory'> & {
  createdAt?: IsoDateTime
}

/** 工具/宿主回报只需要这些字段；verified 永远不接收调用方的值。 */
export interface WorkflowReportArtifactInput {
  path: string
  label?: string
}

/** ReportStageInput 可赋给本类型；这里把 verified 明确排除在业务输入之外。 */
export interface WorkflowStageReportInput {
  projectId: string
  stageId: StageId
  status: StageStatus
  note?: string
  artifacts?: WorkflowReportArtifactInput[]
  source: StageSource
}

export interface WorkflowPromptInput {
  projectId: string
  stageId: StageId
}

export interface WorkflowServiceOptions {
  /** 02 项目库的查找边界，可同步或异步。找不到返回 undefined，或由实现抛出 PROJECT_NOT_FOUND。 */
  getProject: (projectId: string) => WorkflowProjectRecord | undefined | Promise<WorkflowProjectRecord | undefined>
  /** 09 注入持久化实现；服务自己拥有每工程串行化。 */
  store: WorkflowProgressStore
  /** 可注入时钟便于确定性测试；必须是返回有效 Date 的函数。 */
  now?: () => Date
}

export interface WorkflowService {
  getProgress(projectId: string): Promise<ProgressView>
  getPrompt(input: WorkflowPromptInput): Promise<PromptView>
  reportStage(input: WorkflowStageReportInput): Promise<ProgressView>
}

export function createWorkflowService(options: WorkflowServiceOptions): WorkflowService {
  if (!isPlainObject(options) || typeof options.getProject !== 'function' || !options.store ||
    typeof options.store.load !== 'function' || typeof options.store.save !== 'function') {
    throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务缺少项目查找或进度存储。')
  }
  const getProject = options.getProject
  const store = options.store
  const now = options.now ?? (() => new Date())
  if (typeof now !== 'function') throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务的时钟配置无效。')
  const queues = new Map<string, Promise<void>>()

  async function exclusive<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(projectId) ?? Promise.resolve()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.then(() => gate)
    queues.set(projectId, tail)
    await previous
    try {
      return await task()
    } finally {
      release()
      if (queues.get(projectId) === tail) queues.delete(projectId)
    }
  }

  function currentIso(): string {
    let date: Date
    try {
      date = now()
    } catch (error) {
      throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务无法取得当前时间。', undefined, { cause: error })
    }
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
      throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务取得的当前时间无效。')
    }
    return date.toISOString()
  }

  async function resolveProject(projectId: string): Promise<WorkflowProjectRecord> {
    const project = await getProject(projectId)
    if (project === undefined) {
      throw new WorkbenchError('PROJECT_NOT_FOUND', '找不到对应的工程，不能读取或登记进度。', { projectId })
    }
    if (!isPlainObject(project) || project.id !== projectId || typeof project.name !== 'string' || !project.name.trim() ||
      typeof project.directory !== 'string' || !project.directory.trim() || !path.isAbsolute(project.directory) ||
      (project.createdAt !== undefined && !isIso(project.createdAt))) {
      throw new WorkbenchError('INTERNAL_ERROR', '工程库返回的项目记录无效，无法关联工作台进度。', { projectId })
    }
    return project
  }

  function emptyStages(): StageProgress[] {
    return WORKBENCH_STAGE_IDS.map((id) => ({
      id,
      status: 'not_started',
      note: '',
      artifacts: [],
      source: null,
      updatedAt: null,
    }))
  }

  async function loadProgress(projectId: string, project: WorkflowProjectRecord): Promise<WorkflowProgressRecord> {
    const raw: unknown = await store.load(projectId)
    if (raw === undefined) {
      return {
        version: 1,
        projectId,
        stages: emptyStages(),
        updatedAt: isIso(project.createdAt) ? project.createdAt : currentIso(),
      }
    }
    assertWorkflowProgressRecord(raw, projectId)
    return raw
  }

  /**
   * 只对之前已 verified 的产物重新核验。失效时写回 false，并只在本轮发生失效时追加说明，
   * 因而连续读取稳定，不会重复堆积同一段“已失效”。用户确认从不升级为宿主核验。
   */
  async function refreshInvalidArtifacts(record: WorkflowProgressRecord, project: WorkflowProjectRecord): Promise<boolean> {
    let root: string | null | undefined
    let dirty = false
    for (const stage of record.stages) {
      const newlyInvalid: string[] = []
      for (const artifact of stage.artifacts) {
        if (!artifact.verified) continue
        if (stage.source !== 'agent') {
          // 用户确认的产物没有宿主文件核验；即使遇到手工改写的记录也不让该标志漏出。
          artifact.verified = false
          dirty = true
          continue
        }
        if (root === undefined) {
          root = await realProjectRoot(project.directory)
        }
        const checked = await verifyArtifact(root, artifact.path)
        if (!checked.ok) {
          artifact.verified = false
          newlyInvalid.push(artifact.path)
          dirty = true
        }
      }

      const shouldDowngrade = stage.status === 'completed' && stage.source === 'agent' &&
        !stage.artifacts.some((artifact) => artifact.verified)
      if (newlyInvalid.length === 0 && !shouldDowngrade) continue

      const explanations: string[] = []
      if (newlyInvalid.length > 0) {
        explanations.push(`原已核验产物已失效，不再视为宿主已核验：${newlyInvalid.map(inlineText).join('、')}。文件可能已删除、不再是可读普通文件，或已移出工程目录。`)
      }
      if (shouldDowngrade) {
        stage.status = 'blocked'
        explanations.push('原登记为已完成，但已没有经宿主核验存在的产物，状态已回退为已阻塞；请补齐或重新生成产物后再次登记。')
      }
      stage.note = appendNote(stage.note, explanations.join('\n'))
      const timestamp = currentIso()
      stage.updatedAt = timestamp
      record.updatedAt = timestamp
      dirty = true
    }
    return dirty
  }

  async function loadFresh(projectId: string, project: WorkflowProjectRecord): Promise<WorkflowProgressRecord> {
    const record = await loadProgress(projectId, project)
    if (await refreshInvalidArtifacts(record, project)) {
      await store.save(record)
    }
    return record
  }

  function toView(record: WorkflowProgressRecord): ProgressView {
    return {
      projectId: record.projectId,
      stages: record.stages.map((stage) => ({
        ...stage,
        artifacts: stage.artifacts.map((artifact) => (
          artifact.label === undefined
            ? { path: artifact.path, verified: artifact.verified }
            : { path: artifact.path, label: artifact.label, verified: artifact.verified }
        )),
      })),
      currentStageId: record.stages.find((stage) => stage.status !== 'completed')?.id ?? null,
      updatedAt: record.updatedAt,
    }
  }

  async function getProgressLocked(projectId: string, project: WorkflowProjectRecord): Promise<ProgressView> {
    return toView(await loadFresh(projectId, project))
  }

  return {
    async getProgress(projectId) {
      if (typeof projectId !== 'string' || !projectId.trim()) {
        throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。')
      }
      return exclusive(projectId, async () => getProgressLocked(projectId, await resolveProject(projectId)))
    },

    async getPrompt(input) {
      assertPlainInput(input, '提示词请求')
      if (typeof input.projectId !== 'string' || !input.projectId.trim()) throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。')
      if (!isStageId(input.stageId)) throw new WorkbenchError('INVALID_INPUT', 'stageId 不是已知的工作台阶段。')
      return exclusive(input.projectId, async () => {
        const project = await resolveProject(input.projectId)
        const record = await loadFresh(input.projectId, project)
        return renderWorkflowPrompt(project, toView(record), input.stageId)
      })
    },

    async reportStage(input) {
      const report = parseReportInput(input)
      return exclusive(report.projectId, async () => {
        const project = await resolveProject(report.projectId)
        const record = await loadFresh(report.projectId, project)
        const root = await realProjectRoot(project.directory)
        const artifacts = []
        for (const [index, artifact] of report.artifacts.entries()) {
          const checked = await verifyArtifact(root, artifact.path)
          if (!checked.ok) throw invalidArtifactError(artifact.path, checked.reason, index)
          artifacts.push({
            path: checked.relativePath,
            ...(artifact.label === undefined ? {} : { label: artifact.label }),
            verified: report.source === 'agent',
          })
        }
        if (report.source === 'agent' && report.status === 'completed' && artifacts.length === 0) {
          // 正常已在 parseReportInput 拦住；保留此处作为防御，绝不让零产物代理完成落盘。
          throw new WorkbenchError('INVALID_INPUT', 'Agent 登记阶段完成时至少需要一个真实存在的交付产物。')
        }
        const timestamp = currentIso()
        const stage = record.stages.find((item) => item.id === report.stageId)!
        stage.status = report.status
        stage.note = report.note
        stage.artifacts = artifacts
        stage.source = report.source
        stage.updatedAt = timestamp
        record.updatedAt = timestamp
        await store.save(record)
        return toView(record)
      })
    },
  }
}

type ParsedReport = {
  projectId: string
  stageId: StageId
  status: StageStatus
  note: string
  artifacts: Array<{ path: string; label?: string }>
  source: StageSource
}

function parseReportInput(value: unknown): ParsedReport {
  assertPlainInput(value, '阶段进度回报')
  if (typeof value.projectId !== 'string' || !value.projectId.trim()) throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。')
  if (!isStageId(value.stageId)) throw new WorkbenchError('INVALID_INPUT', 'stageId 不是已知的工作台阶段。')
  if (!isStageStatus(value.status)) throw new WorkbenchError('INVALID_INPUT', 'status 不是已知的阶段状态。')
  if (value.source !== 'agent' && value.source !== 'user') throw new WorkbenchError('INVALID_INPUT', 'source 只能是 agent 或 user。')
  if (value.note !== undefined && typeof value.note !== 'string') throw new WorkbenchError('INVALID_INPUT', 'note 必须是字符串。')
  const note = value.note ?? ''
  if ((value.status === 'waiting_user' || value.status === 'blocked') && !note.trim()) {
    throw new WorkbenchError('INVALID_INPUT', '等待用户或已阻塞时必须填写具体说明（note）。')
  }
  if (value.artifacts !== undefined && !Array.isArray(value.artifacts)) throw new WorkbenchError('INVALID_INPUT', 'artifacts 必须是产物路径数组。')
  const artifacts: Array<{ path: string; label?: string }> = []
  for (const [index, raw] of (value.artifacts ?? []).entries()) {
    if (!isPlainObject(raw) || typeof raw.path !== 'string' || !raw.path.trim()) {
      throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物缺少有效的相对/绝对路径。`, { artifactIndex: index })
    }
    if (raw.path.includes('\0')) throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物的路径包含非法字符。`, { artifactIndex: index })
    if (raw.label !== undefined && typeof raw.label !== 'string') throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物的 label 必须是字符串。`, { artifactIndex: index })
    const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : undefined
    artifacts.push({ path: raw.path, ...(label === undefined ? {} : { label }) })
  }
  if (value.source === 'agent' && value.status === 'completed' && artifacts.length === 0) {
    throw new WorkbenchError('INVALID_INPUT', 'Agent 登记阶段完成时至少需要一个真实存在的交付产物，不能只报文字。')
  }
  return {
    projectId: value.projectId,
    stageId: value.stageId,
    status: value.status,
    note,
    artifacts,
    source: value.source,
  }
}

function assertPlainInput(value: unknown, name: string): asserts value is Record<string, any> {
  if (!isPlainObject(value)) throw new WorkbenchError('INVALID_INPUT', `${name}必须是对象。`)
}

function isPlainObject(value: unknown): value is Record<string, any> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isStageId(value: unknown): value is StageId {
  return typeof value === 'string' && (WORKBENCH_STAGE_IDS as readonly string[]).includes(value)
}

function isStageStatus(value: unknown): value is StageStatus {
  return typeof value === 'string' && (WORKBENCH_STAGE_STATUSES as readonly string[]).includes(value)
}

function isIso(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value))
}

async function realProjectRoot(directory: string): Promise<string | null> {
  try {
    const real = await fs.realpath(directory)
    const stats = await fs.stat(real)
    return stats.isDirectory() ? real : null
  } catch {
    return null
  }
}

type ArtifactCheck = { ok: true; relativePath: string } | { ok: false; reason: 'project-root-unavailable' | 'invalid-path' | 'outside-project' | 'not-file' | 'not-found' }

/**
 * 判定的对象是“最终真实文件”：既查词法路径在目录内，也查 realpath，阻止工程内链接指向外部。
 * 返回的 relativePath 使用 / 分隔，来自真实目标，供存储与界面跨平台一致地展示。
 */
async function verifyArtifact(root: string | null, rawPath: string): Promise<ArtifactCheck> {
  if (root === null) return { ok: false, reason: 'project-root-unavailable' }
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0')) return { ok: false, reason: 'invalid-path' }
  const candidate = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(root, rawPath)
  if (!isInside(root, candidate)) return { ok: false, reason: 'outside-project' }
  let real: string
  try {
    real = await fs.realpath(candidate)
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  if (!isInside(root, real)) return { ok: false, reason: 'outside-project' }
  try {
    const stats = await fs.stat(real)
    if (!stats.isFile()) return { ok: false, reason: 'not-file' }
  } catch {
    return { ok: false, reason: 'not-found' }
  }
  return { ok: true, relativePath: path.relative(root, real).split(path.sep).join('/') }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative.length > 0 && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function invalidArtifactError(rawPath: string, reason: Extract<ArtifactCheck, { ok: false }>['reason'], index: number): WorkbenchError {
  const message = reason === 'outside-project'
    ? `产物必须位于已绑定的工程目录内：${rawPath}`
    : reason === 'not-file'
      ? `产物路径不是普通文件：${rawPath}`
      : reason === 'project-root-unavailable'
        ? '工程目录当前不可访问，无法核验产物，未登记本次回报。'
        : reason === 'invalid-path'
          ? `产物路径无效：${rawPath}`
          : `产物文件不存在或不可读取：${rawPath}`
  return new WorkbenchError('INVALID_INPUT', message, { reason, artifactIndex: index })
}

function appendNote(existing: string, addition: string): string {
  const old = existing.trimEnd()
  return old ? `${old}\n${addition}` : addition
}

function inlineText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ')
}
