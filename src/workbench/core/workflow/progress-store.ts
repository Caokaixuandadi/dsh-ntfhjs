import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { IsoDateTime, StageProgress } from '../../contracts/types.js'
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../../contracts/types.js'
import { WorkbenchError, isWorkbenchError } from '../../contracts/errors.js'

/**
 * 03 自有进度文件的内容。它按 projectId 隔离，不缓存工程目录或项目名称；
 * 那些仍由 02 项目库维护，结合读取时使用当前项目记录。
 */
export interface WorkflowProgressRecord {
  version: 1
  projectId: string
  stages: StageProgress[]
  updatedAt: IsoDateTime
}

/**
 * 09 装配时注入的持久化边界。load 返回 undefined 表示该工程尚无进度文件。
 * service 负责每工程的读-改-写串行化；同一存储被多个 service 并发写入不由本接口保证。
 */
export interface WorkflowProgressStore {
  load(projectId: string): Promise<WorkflowProgressRecord | undefined>
  save(record: WorkflowProgressRecord): Promise<void>
}

export interface FileWorkflowProgressStoreOptions {
  /** 建议由 09 放在宿主自己的持久数据目录内，不要再放进用户工程目录。 */
  directory: string
}

export function createFileWorkflowProgressStore(options: FileWorkflowProgressStoreOptions): WorkflowProgressStore {
  if (!isPlainObject(options) || typeof options.directory !== 'string' || !options.directory.trim() || !path.isAbsolute(options.directory)) {
    throw new WorkbenchError('INVALID_INPUT', '进度存储目录必须是已确定的绝对路径。')
  }
  const directory = path.resolve(options.directory)

  function pathFor(projectId: string): string {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。')
    }
    // 不透明项目标识可能包含任意字符，不能直接用作文件名或路径片段。
    const digest = createHash('sha256').update(projectId, 'utf8').digest('hex')
    return path.join(directory, `workflow-${digest}.json`)
  }

  return {
    async load(projectId) {
      const file = pathFor(projectId)
      let text: string
      try {
        text = await fs.readFile(file, 'utf8')
      } catch (error) {
        if (isNodeError(error) && error.code === 'ENOENT') return undefined
        throw new WorkbenchError('INTERNAL_ERROR', '无法读取工作台进度数据。', { operation: 'read', reason: errorCode(error) }, { cause: error })
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch (error) {
        throw new WorkbenchError('STORAGE_CORRUPT', '工作台进度数据不是有效的 JSON，未覆盖原文件。', { reason: 'invalid-json' }, { cause: error })
      }
      assertWorkflowProgressRecord(parsed, projectId)
      return parsed
    },

    async save(record) {
      assertWorkflowProgressRecord(record)
      const file = pathFor(record.projectId)
      const temporary = path.join(directory, `${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`)
      try {
        await fs.mkdir(directory, { recursive: true })
        await fs.writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
        // 临时文件与正式文件同目录；写完整内容后才替换，避免半截 JSON。
        await fs.rename(temporary, file)
      } catch (error) {
        // writeFile 失败也可能已留下半截临时文件；无条件清理，不碰正式文件。
        await fs.rm(temporary, { force: true }).catch(() => undefined)
        throw new WorkbenchError('INTERNAL_ERROR', '无法保存工作台进度数据，原记录未确认变更。', { operation: 'write', reason: errorCode(error) }, { cause: error })
      }
    },
  }
}

/** 02 项目库 ProjectStorageScope 中本适配器实际依赖的能力（不耦合其内部实现）。 */
export interface WorkflowProjectProgressScope {
  readonly projectId: string
  readJson<T = unknown>(name: string): Promise<T | undefined>
  writeJson<T = unknown>(name: string, value: T): Promise<void>
}

/** 02 `ProjectLibrary` 的结构子集：通过 projectScope(projectId) 取得工程级状态作用域。 */
export interface WorkflowProjectScopeProvider {
  projectScope(projectId: string): Promise<WorkflowProjectProgressScope>
}

export interface ProjectScopeWorkflowProgressStoreOptions {
  /** 由 09 传入 `createProjectLibrary(...)` 的实例。 */
  scopes: WorkflowProjectScopeProvider
}

/**
 * 正式装配用适配器：把进度写进 02 的项目状态作用域（固定单层文件名 workflow.json），
 * 由 02 保证目录隔离、原子写、坏 JSON 诊断以及同进程跨实例的文件锁。
 * 本文件不导入 02 的实现，避免 03 分支依赖尚未合并的工程库；09 负责把两者接起来。
 */
export function createProjectScopeWorkflowProgressStore(options: ProjectScopeWorkflowProgressStoreOptions): WorkflowProgressStore {
  if (!isPlainObject(options) || !isPlainObject(options.scopes) || typeof options.scopes.projectScope !== 'function') {
    throw new WorkbenchError('INVALID_INPUT', '项目作用域进度存储需要提供 projectScope(projectId) 的项目库实例。')
  }
  const scopes = options.scopes
  const fileName = 'workflow.json'

  async function scopeFor(projectId: string): Promise<WorkflowProjectProgressScope> {
    assertProjectId(projectId)
    let scope: unknown
    try {
      scope = await scopes.projectScope(projectId)
    } catch (error) {
      if (isWorkbenchError(error)) throw error
      throw new WorkbenchError('INTERNAL_ERROR', '无法取得工程的工作台状态作用域。', { operation: 'scope', reason: errorCode(error) }, { cause: error })
    }
    if (!scope || typeof scope !== 'object' ||
      (scope as { projectId?: unknown }).projectId !== projectId ||
      typeof (scope as { readJson?: unknown }).readJson !== 'function' ||
      typeof (scope as { writeJson?: unknown }).writeJson !== 'function') {
      throw new WorkbenchError('INTERNAL_ERROR', '项目库返回的工作台状态作用域与当前工程不匹配或接口不完整。', { operation: 'scope', reason: 'invalid-scope' })
    }
    return scope as WorkflowProjectProgressScope
  }

  return {
    async load(projectId) {
      const scope = await scopeFor(projectId)
      let value: unknown
      try {
        value = await scope.readJson<unknown>(fileName)
      } catch (error) {
        if (isWorkbenchError(error)) throw error
        throw new WorkbenchError('INTERNAL_ERROR', '无法读取工程工作台进度数据。', { operation: 'read', reason: errorCode(error) }, { cause: error })
      }
      if (value === undefined) return undefined
      assertWorkflowProgressRecord(value, projectId)
      return value
    },

    async save(record) {
      assertWorkflowProgressRecord(record)
      const scope = await scopeFor(record.projectId)
      try {
        await scope.writeJson(fileName, record)
      } catch (error) {
        if (isWorkbenchError(error)) throw error
        throw new WorkbenchError('INTERNAL_ERROR', '无法保存工程工作台进度数据。', { operation: 'write', reason: errorCode(error) }, { cause: error })
      }
    },
  }
}

function assertProjectId(projectId: string): void {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。')
  }
}

/** 按工程隔离的内存实现；供集成测试和临时宿主使用，不提供跨进程持久化。 */
export function createMemoryWorkflowProgressStore(): WorkflowProgressStore {
  const records = new Map<string, WorkflowProgressRecord>()
  return {
    async load(projectId) {
      const found = records.get(projectId)
      return found === undefined ? undefined : structuredClone(found)
    },
    async save(record) {
      assertWorkflowProgressRecord(record)
      records.set(record.projectId, structuredClone(record))
    },
  }
}

/**
 * 检查磁盘/注入存储读出的内容。错误只说明损坏类型，不试图“修好”可疑记录，
 * 避免把损坏状态误当成某个用户确认或代理完成的结果。
 */
export function assertWorkflowProgressRecord(value: unknown, expectedProjectId?: string): asserts value is WorkflowProgressRecord {
  if (!isPlainObject(value) || value.version !== 1 || typeof value.projectId !== 'string' || !value.projectId) {
    throw corrupt('进度记录结构或版本无效')
  }
  if (expectedProjectId !== undefined && value.projectId !== expectedProjectId) throw corrupt('进度记录所属工程不一致')
  if (!isIsoDateTime(value.updatedAt)) throw corrupt('进度记录更新时间无效')
  if (!Array.isArray(value.stages) || value.stages.length !== WORKBENCH_STAGE_IDS.length) throw corrupt('进度阶段数量无效')
  value.stages.forEach((stage, index) => assertStageProgress(stage, WORKBENCH_STAGE_IDS[index]))
}

function assertStageProgress(value: unknown, expectedId: string): asserts value is StageProgress {
  if (!isPlainObject(value) || value.id !== expectedId) throw corrupt('进度阶段标识或顺序无效')
  if (typeof value.status !== 'string' || !(WORKBENCH_STAGE_STATUSES as readonly string[]).includes(value.status)) throw corrupt('进度阶段状态无效')
  if (typeof value.note !== 'string') throw corrupt('进度阶段说明无效')
  if (value.source !== null && value.source !== 'agent' && value.source !== 'user') throw corrupt('进度阶段来源无效')
  if (value.updatedAt !== null && !isIsoDateTime(value.updatedAt)) throw corrupt('进度阶段更新时间无效')
  if (!Array.isArray(value.artifacts)) throw corrupt('进度阶段产物清单无效')
  for (const artifact of value.artifacts) {
    if (!isPlainObject(artifact) || typeof artifact.path !== 'string' || !artifact.path.trim()) throw corrupt('进度产物路径无效')
    if (artifact.label !== undefined && typeof artifact.label !== 'string') throw corrupt('进度产物名称无效')
    if (typeof artifact.verified !== 'boolean') throw corrupt('进度产物核验标志无效')
  }
}

function corrupt(reason: string): WorkbenchError {
  return new WorkbenchError('STORAGE_CORRUPT', `工作台进度数据已损坏：${reason}。请保留原文件并与管理员核对；未覆盖原数据。`, { reason })
}

function isIsoDateTime(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isNodeError(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && 'code' in value
}

function errorCode(value: unknown): string {
  return isNodeError(value) && typeof value.code === 'string' ? value.code : 'unknown'
}
