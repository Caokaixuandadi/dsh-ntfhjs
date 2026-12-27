import { randomBytes } from 'node:crypto'
import { constants as fsConstants, promises as fsp } from 'node:fs'
import path from 'node:path'
import type { WorkbenchDataBackend } from '../../contracts/api.js'
import { WorkbenchError } from '../../contracts/errors.js'
import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js'
import { errorCodeOf, runExclusive, writeTextFileAtomic, type AtomicWriteHooks } from './atomic.js'
import {
  inspectProjectCatalogBackup,
  parseProjectCatalog,
  readProjectCatalog,
  serializeProjectCatalog,
  type ProjectCatalogBackupStatus,
} from './catalog.js'
import {
  PROJECT_CATALOG_BACKUP_FILE_NAME,
  PROJECT_CATALOG_FILE_NAME,
  PROJECT_ID_PREFIX,
  PROJECT_QUARANTINE_DIR_NAME,
  PROJECT_STATE_DIR_NAME,
  assertProjectIdInput,
  isSameOrInsideDirectory,
  nameConflictKey,
  normalizeProjectDirectoryInput,
  normalizeProjectNameInput,
  normalizeStateFileName,
  pathIdentity,
  resolveWorkbenchDataDir,
  type WorkbenchDataDirOptions,
} from './paths.js'

export interface ProjectLibraryLogger {
  warn?(message: string, ...args: unknown[]): void
}

export interface ProjectLibraryOptions extends WorkbenchDataDirOptions {
  /** 时钟注入（测试/可复现）；默认系统时间。 */
  now?: () => Date
  /** 可选日志口（例如宿主传入的 ctx.logger）；只用于备份写入失败等非致命告警。 */
  logger?: ProjectLibraryLogger
  /** 测试用故障注入：在原子替换正式文件之前调用（只作用于项目库主文件与项目状态写入）。 */
  beforeReplace?: AtomicWriteHooks['beforeReplace']
}

/** 项目库主文件与备份的健康度快照（只读，不抛错）。 */
export interface ProjectCatalogDiagnostics {
  dataDir: string
  catalogFile: string
  status: 'ok' | 'missing' | 'corrupt'
  projectCount: number | null
  reason?: string
  backup: {
    file: string
    status: 'ok' | 'missing' | 'corrupt'
    projectCount: number | null
    reason?: string
  }
}

export interface RestoreProjectCatalogResult {
  restored: boolean
  reason: 'catalog-healthy' | 'catalog-missing' | 'restored-from-backup'
  projectCount: number
  /** 恢复成功时，损坏主文件被隔离保存到数据区的相对位置（backups/ 下），便于排查。 */
  quarantinedFile?: string
}

/**
 * 每个项目独立的工作台状态作用域（位于工作台数据区的 state/<projectId>/ 内）。
 * 供 03 进度、后续步骤与结果登记使用：文件永远落在这里，绝不写进用户工程目录或原始资料目录。
 */
export interface ProjectStorageScope {
  readonly projectId: string
  /** 该项目的状态目录绝对路径（由数据区 + 已校验的 projectId 拼成）。 */
  readonly directory: string
  /** 解析作用域内的单层文件名（校验名称并返回绝对路径，不触碰磁盘）。 */
  filePath(name: string): string
  /** 创建并返回该项目的状态目录。 */
  ensureDirectory(): Promise<string>
  /** 读取 JSON；文件不存在返回 undefined，内容损坏抛 STORAGE_CORRUPT。 */
  readJson<T = unknown>(name: string): Promise<T | undefined>
  /** 原子写入 JSON（覆盖旧文件）；失败不破坏旧内容。 */
  writeJson<T = unknown>(name: string, value: T): Promise<void>
  /** 在作用域内串行执行“读当前值 → 计算 → 原子写回”，返回新值；防止并发更新丢失。 */
  updateJson<T = unknown>(name: string, updater: (current: T | undefined) => T | Promise<T>): Promise<T>
  /** 删除 JSON；文件本不存在返回 false。 */
  deleteJson(name: string): Promise<boolean>
}

interface LoadedProjectCatalog {
  status: 'ok' | 'missing'
  projects: ProjectRecord[]
}

const CORRUPT_CATALOG_MESSAGE = '工作台项目库数据已损坏或无法读取；为避免误判为空，已停止读取并保留原文件。'

function cloneProject(record: ProjectRecord): ProjectRecord {
  return { ...record }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stripUtf8Bom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

function directoryBoundError(record: ProjectRecord): WorkbenchError {
  return new WorkbenchError('DIRECTORY_ALREADY_BOUND', `该目录已绑定到工程「${record.name}」，不能重复绑定。`, {
    projectId: record.id,
  })
}

export class ProjectLibrary implements Pick<WorkbenchDataBackend, 'listProjects' | 'createProject' | 'getProject'> {
  /** 本插件工作台数据根目录（仅此目录会被写入元数据/状态）。 */
  readonly dataDir: string
  readonly catalogFile: string
  readonly backupFile: string
  readonly stateRoot: string
  private readonly now: () => Date
  private readonly logger: ProjectLibraryLogger | undefined
  private readonly hooks: AtomicWriteHooks
  private readonly catalogLockKey: string

  constructor(options: ProjectLibraryOptions = {}) {
    this.dataDir = resolveWorkbenchDataDir(options)
    this.catalogFile = path.join(this.dataDir, PROJECT_CATALOG_FILE_NAME)
    this.backupFile = path.join(this.dataDir, PROJECT_CATALOG_BACKUP_FILE_NAME)
    this.stateRoot = path.join(this.dataDir, PROJECT_STATE_DIR_NAME)
    this.catalogLockKey = `catalog:${pathIdentity(this.dataDir)}`
    this.now = options.now ?? (() => new Date())
    this.logger = options.logger
    this.hooks = options.beforeReplace ? { beforeReplace: options.beforeReplace } : {}
  }

  async listProjects(): Promise<ProjectRecord[]> {
    return runExclusive(this.catalogLockKey, async () => {
      const loaded = await this.loadCatalogOrThrow()
      return loaded.projects.map(cloneProject)
    })
  }

  async getProject(projectId: string): Promise<ProjectRecord> {
    assertProjectIdInput(projectId)
    return runExclusive(this.catalogLockKey, async () => {
      const loaded = await this.loadCatalogOrThrow()
      const found = loaded.projects.find((item) => item.id === projectId)
      if (!found) throw new WorkbenchError('PROJECT_NOT_FOUND')
      return cloneProject(found)
    })
  }

  async createProject(input: CreateProjectInput): Promise<ProjectRecord> {
    if (!isPlainRecord(input)) throw new WorkbenchError('INVALID_INPUT', '新建工程参数格式无效。')
    const name = normalizeProjectNameInput(input.name)
    const directory = normalizeProjectDirectoryInput(input.directory)
    if (isSameOrInsideDirectory(directory, this.dataDir)) {
      throw new WorkbenchError('INVALID_INPUT', '不能把工作台自己的数据目录（或其子目录）绑定为工程目录。')
    }
    return runExclusive(this.catalogLockKey, async () => {
      const loaded = await this.loadCatalogOrThrow()
      const { projects } = loaded

      const conflict = projects.find((item) => nameConflictKey(item.name) === nameConflictKey(name))
      if (conflict) {
        throw new WorkbenchError('PROJECT_NAME_CONFLICT', `已存在同名工程「${conflict.name}」，请换一个名称。`, {
          name: conflict.name,
        })
      }
      const dirKey = pathIdentity(directory)
      const bound = projects.find((item) => pathIdentity(item.directory) === dirKey)
      if (bound) throw directoryBoundError(bound)

      let stat: Awaited<ReturnType<typeof fsp.stat>> | null = null
      try {
        stat = await fsp.stat(directory)
      } catch (error) {
        const code = errorCodeOf(error)
        if (code !== 'ENOENT') {
          throw new WorkbenchError('INVALID_INPUT', '工程目录无法访问，请检查路径是否合法以及当前用户是否有读取权限。', {
            reason: code,
          })
        }
      }
      if (stat) {
        if (!stat.isDirectory()) {
          throw new WorkbenchError('INVALID_INPUT', '工程目录路径已存在但不是文件夹，不能绑定为工程目录。', {
            reason: 'NOT_A_DIRECTORY',
          })
        }
        // 已存在的目录：只绑定，绝不清理、覆盖或移动其中任何文件。
        // 通过 realpath 识别符号链接/联接/短名等同一目录的别名，避免同一目录绑定两次。
        const realKey = await this.realPathKeyOf(directory)
        if (realKey) {
          for (const item of projects) {
            const boundReal = await this.realPathKeyOf(item.directory)
            if (boundReal && boundReal === realKey) throw directoryBoundError(item)
          }
        }
      } else {
        try {
          await fsp.mkdir(directory, { recursive: true })
        } catch (error) {
          throw new WorkbenchError('INVALID_INPUT', '工程目录无法创建，请检查路径是否合法以及当前用户是否有写入权限。', {
            reason: errorCodeOf(error),
          })
        }
        let created: Awaited<ReturnType<typeof fsp.stat>>
        try {
          created = await fsp.stat(directory)
        } catch (error) {
          throw new WorkbenchError('INVALID_INPUT', '工程目录无法访问，请检查路径是否合法以及当前用户是否有读取权限。', {
            reason: errorCodeOf(error),
          })
        }
        if (!created.isDirectory()) {
          throw new WorkbenchError('INVALID_INPUT', '工程目录路径已存在但不是文件夹，不能绑定为工程目录。', {
            reason: 'NOT_A_DIRECTORY',
          })
        }
      }

      const timestamp = this.now().toISOString()
      const usedIds = new Set(projects.map((item) => item.id))
      let id = ''
      do {
        id = `${PROJECT_ID_PREFIX}${randomBytes(12).toString('hex')}`
      } while (usedIds.has(id))
      const record: ProjectRecord = { id, name, directory, createdAt: timestamp, updatedAt: timestamp }
      await this.commitCatalog([...projects, record])
      return cloneProject(record)
    })
  }

  /**
   * 取得某项目的工作台状态作用域；未知 projectId 抛 PROJECT_NOT_FOUND。
   * 作用域内的数据落于 `<dataDir>/state/<projectId>/`，与工程目录、源文件目录完全隔离。
   */
  async projectScope(projectId: string): Promise<ProjectStorageScope> {
    assertProjectIdInput(projectId)
    const record = await runExclusive(this.catalogLockKey, async () => {
      const loaded = await this.loadCatalogOrThrow()
      const found = loaded.projects.find((item) => item.id === projectId)
      if (!found) throw new WorkbenchError('PROJECT_NOT_FOUND')
      return found
    })
    return this.createScope(record.id)
  }

  /** 只读诊断：给出主文件与备份的健康度（不抛错，不修改文件）。 */
  async diagnoseCatalog(): Promise<ProjectCatalogDiagnostics> {
    return runExclusive(this.catalogLockKey, async () => {
      const snapshot = await readProjectCatalog(this.catalogFile)
      const backup = await inspectProjectCatalogBackup(this.backupFile)
      const backupView: ProjectCatalogDiagnostics['backup'] = {
        file: this.backupFile,
        status: backup.status,
        projectCount: backup.projectCount,
        ...(backup.reason ? { reason: backup.reason } : {}),
      }
      if (snapshot.status === 'corrupt') {
        return {
          dataDir: this.dataDir,
          catalogFile: this.catalogFile,
          status: 'corrupt',
          projectCount: null,
          reason: snapshot.reason,
          backup: backupView,
        }
      }
      return {
        dataDir: this.dataDir,
        catalogFile: this.catalogFile,
        status: snapshot.status,
        projectCount: snapshot.projects.length,
        backup: backupView,
      }
    })
  }

  /**
   * 显式从 .bak 备份恢复损坏的项目库：
   *   1. 主文件健康或缺失时不动作（缺失不能凭空造数据，恢复备份另有语义）；
   *   2. 先把损坏主文件复制隔离到 backups/ 下（保留现场，供人工排查）；
   *   3. 再用已校验的备份内容原子替换主文件。
   * 备份缺失或同样损坏时抛 STORAGE_CORRUPT，且主文件保持不变。
   */
  async restoreCatalogFromBackup(): Promise<RestoreProjectCatalogResult> {
    return runExclusive(this.catalogLockKey, async () => {
      const snapshot = await readProjectCatalog(this.catalogFile)
      if (snapshot.status === 'ok') {
        return { restored: false, reason: 'catalog-healthy', projectCount: snapshot.projects.length }
      }
      if (snapshot.status === 'missing') {
        return { restored: false, reason: 'catalog-missing', projectCount: 0 }
      }

      const restoreFailed = (why: string, backupAvailable: boolean): WorkbenchError =>
        new WorkbenchError(
          'STORAGE_CORRUPT',
          '项目库备份不可用或已损坏，无法自动恢复；损坏的原文件保持不变。',
          {
            store: PROJECT_CATALOG_FILE_NAME,
            reason: snapshot.reason,
            backupFile: PROJECT_CATALOG_BACKUP_FILE_NAME,
            backupAvailable,
            recoveryFailure: why,
          },
        )

      let backupRaw: string
      try {
        backupRaw = await fsp.readFile(this.backupFile, 'utf8')
      } catch (error) {
        throw restoreFailed(`读取备份失败（${errorCodeOf(error)}）。`, false)
      }
      const parsed = parseProjectCatalog(backupRaw)
      if (!parsed.ok) throw restoreFailed(`备份文件也无法解析：${parsed.reason}`, false)

      const quarantineDirectory = path.join(this.dataDir, PROJECT_QUARANTINE_DIR_NAME)
      let quarantineName = ''
      try {
        await fsp.mkdir(quarantineDirectory, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        quarantineName = `projects.corrupt-${stamp}-${randomBytes(2).toString('hex')}.json`
        await fsp.copyFile(this.catalogFile, path.join(quarantineDirectory, quarantineName), fsConstants.COPYFILE_EXCL)
      } catch (error) {
        throw new WorkbenchError(
          'STORAGE_CORRUPT',
          '无法保存损坏项目库的隔离副本，已停止恢复；原文件保持不变。',
          {
            store: PROJECT_CATALOG_FILE_NAME,
            reason: snapshot.reason,
            backupFile: PROJECT_CATALOG_BACKUP_FILE_NAME,
            backupAvailable: true,
            recoveryFailure: `隔离损坏文件失败（${errorCodeOf(error)}）。`,
          },
          { cause: error },
        )
      }

      try {
        await writeTextFileAtomic(this.catalogFile, backupRaw, { hooks: this.hooks })
      } catch (error) {
        throw new WorkbenchError(
          'INTERNAL_ERROR',
          '恢复项目库失败，损坏副本已保存，主文件未修复。',
          {
            operation: 'restoreCatalog',
            reason: errorCodeOf(error),
            quarantinedFile: `${PROJECT_QUARANTINE_DIR_NAME}/${quarantineName}`,
          },
          { cause: error },
        )
      }
      return {
        restored: true,
        reason: 'restored-from-backup',
        projectCount: parsed.catalog.projects.length,
        quarantinedFile: `${PROJECT_QUARANTINE_DIR_NAME}/${quarantineName}`,
      }
    })
  }

  private async realPathKeyOf(directory: string): Promise<string | null> {
    try {
      return pathIdentity(await fsp.realpath(directory))
    } catch {
      return null
    }
  }

  private async loadCatalogOrThrow(): Promise<LoadedProjectCatalog> {
    const snapshot = await readProjectCatalog(this.catalogFile)
    if (snapshot.status === 'corrupt') {
      const backup: ProjectCatalogBackupStatus = await inspectProjectCatalogBackup(this.backupFile)
      throw new WorkbenchError('STORAGE_CORRUPT', CORRUPT_CATALOG_MESSAGE, {
        store: PROJECT_CATALOG_FILE_NAME,
        reason: snapshot.reason,
        backupFile: PROJECT_CATALOG_BACKUP_FILE_NAME,
        backupAvailable: backup.status === 'ok',
        ...(backup.status === 'corrupt' ? { backupReason: backup.reason ?? '备份文件已损坏。' } : {}),
      })
    }
    return snapshot
  }

  /**
   * 提交项目库：临时文件 + fsync + rename 原子替换主文件；主文件成功后同步刷新 .bak。
   * 备份只是主文件的副本，备份写入失败不影响已提交的结果（只记告警）。
   */
  private async commitCatalog(projects: readonly ProjectRecord[]): Promise<void> {
    const text = serializeProjectCatalog(projects)
    try {
      await writeTextFileAtomic(this.catalogFile, text, { hooks: this.hooks })
    } catch (error) {
      throw new WorkbenchError('INTERNAL_ERROR', '保存工程库失败，原有记录未受破坏。', {
        operation: 'saveCatalog',
        reason: errorCodeOf(error),
      }, { cause: error })
    }
    try {
      await writeTextFileAtomic(this.backupFile, text, {})
    } catch (error) {
      try {
        this.logger?.warn?.('[ntfhjs-workbench] 项目库备份写入失败：%s', errorCodeOf(error))
      } catch {
        // 日志出口失败不应影响已经提交的项目库结果。
      }
    }
  }

  private createScope(projectId: string): ProjectStorageScope {
    const library = this
    const directory = path.join(this.stateRoot, projectId)
    const resolveStateFile = (name: string): string => {
      const safeName = normalizeStateFileName(name)
      const file = path.join(directory, safeName)
      const relative = path.relative(directory, file)
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new WorkbenchError('INVALID_INPUT', '状态文件名不合法。')
      }
      return file
    }
    const stateLockKey = (file: string): string => `state:${pathIdentity(file)}`
    const assertProjectExists = async (): Promise<void> => {
      const loaded = await library.loadCatalogOrThrow()
      if (!loaded.projects.some((item) => item.id === projectId)) throw new WorkbenchError('PROJECT_NOT_FOUND')
    }
    const ioError = (action: '读取' | '写入' | '删除', name: string, error: unknown, message?: string): WorkbenchError =>
      new WorkbenchError(
        'INTERNAL_ERROR',
        message ?? `${action}项目工作台状态失败。`,
        { store: 'project-state', projectId, file: name, reason: errorCodeOf(error) },
        { cause: error },
      )
    const readUnlocked = async (name: string): Promise<unknown> => {
      const file = resolveStateFile(name)
      let raw: string
      try {
        raw = await fsp.readFile(file, 'utf8')
      } catch (error) {
        const code = errorCodeOf(error)
        if (code === 'ENOENT') return undefined
        throw ioError('读取', name, error, '读取项目工作台状态失败。')
      }
      try {
        return JSON.parse(stripUtf8Bom(raw)) as unknown
      } catch {
        throw new WorkbenchError('STORAGE_CORRUPT', '该项目的工作台状态数据已损坏，无法读取。', {
          store: 'project-state',
          projectId,
          file: name,
          reason: '不是有效的 JSON。',
        })
      }
    }
    const writeUnlocked = async (name: string, value: unknown): Promise<void> => {
      const file = resolveStateFile(name)
      let json: string | undefined
      try {
        json = JSON.stringify(value, null, 2)
      } catch (error) {
        throw new WorkbenchError('INVALID_INPUT', '项目状态内容必须是可序列化为 JSON 的数据。', {
          reason: error instanceof Error ? error.message : 'serialize-failed',
        })
      }
      if (typeof json !== 'string') {
        throw new WorkbenchError('INVALID_INPUT', '项目状态内容必须是可序列化为 JSON 的数据。', { reason: 'undefined' })
      }
      try {
        await writeTextFileAtomic(file, `${json}\n`, { hooks: library.hooks })
      } catch (error) {
        if (error instanceof WorkbenchError) throw error
        throw ioError('写入', name, error, '写入项目工作台状态失败，原有状态未被破坏。')
      }
    }

    return {
      projectId,
      directory,
      filePath: (name: string): string => resolveStateFile(name),
      ensureDirectory: async (): Promise<string> => {
        await assertProjectExists()
        try {
          await fsp.mkdir(directory, { recursive: true })
        } catch (error) {
          throw ioError('写入', '', error, '创建项目工作台状态目录失败。')
        }
        return directory
      },
      readJson: async <T = unknown>(name: string): Promise<T | undefined> => {
        const file = resolveStateFile(name)
        return runExclusive(stateLockKey(file), async () => {
          await assertProjectExists()
          return (await readUnlocked(name)) as T | undefined
        })
      },
      writeJson: async <T = unknown>(name: string, value: T): Promise<void> => {
        const file = resolveStateFile(name)
        // 序列化失败（循环引用/BigInt/undefined）必须在进入锁前就暴露，且不触碰磁盘。
        let serialized = ''
        try {
          const json = JSON.stringify(value, null, 2)
          if (typeof json !== 'string') throw new TypeError('undefined')
          serialized = `${json}\n`
        } catch (error) {
          throw new WorkbenchError('INVALID_INPUT', '项目状态内容必须是可序列化为 JSON 的数据。', {
            reason: error instanceof Error ? error.message : 'serialize-failed',
          })
        }
        await runExclusive(stateLockKey(file), async () => {
          await assertProjectExists()
          try {
            await writeTextFileAtomic(file, serialized, { hooks: library.hooks })
          } catch (error) {
            if (error instanceof WorkbenchError) throw error
            throw ioError('写入', name, error, '写入项目工作台状态失败，原有状态未被破坏。')
          }
        })
      },
      updateJson: async <T = unknown>(name: string, updater: (current: T | undefined) => T | Promise<T>): Promise<T> => {
        const file = resolveStateFile(name)
        if (typeof updater !== 'function') throw new WorkbenchError('INVALID_INPUT', '更新项目状态时必须提供更新函数。')
        return runExclusive(stateLockKey(file), async () => {
          await assertProjectExists()
          const current = (await readUnlocked(name)) as T | undefined
          let next: T
          try {
            next = await updater(current)
          } catch (error) {
            // 上层 updater 自己的业务错误（WorkbenchError）原样上抛；其它异常统一包成稳定的工作台错误，
            // 避免裸异常穿透到桥接层。此时还没有写盘，原有状态保持不变。
            if (error instanceof WorkbenchError) throw error
            throw new WorkbenchError(
              'INTERNAL_ERROR',
              '更新项目工作台状态失败，原有状态未被破坏。',
              { store: 'project-state', projectId, file: name, reason: errorCodeOf(error) },
              { cause: error },
            )
          }
          await writeUnlocked(name, next)
          return next
        })
      },
      deleteJson: async (name: string): Promise<boolean> => {
        const file = resolveStateFile(name)
        return runExclusive(stateLockKey(file), async () => {
          await assertProjectExists()
          try {
            await fsp.unlink(file)
            return true
          } catch (error) {
            if (errorCodeOf(error) === 'ENOENT') return false
            throw ioError('删除', name, error, '删除项目工作台状态失败。')
          }
        })
      },
    }
  }
}

/** 创建项目库服务（纯服务对象；由 09 装配进 host bridge，本身不注册任何 HTTP/插件入口）。 */
export function createProjectLibrary(options: ProjectLibraryOptions = {}): ProjectLibrary {
  return new ProjectLibrary(options)
}
