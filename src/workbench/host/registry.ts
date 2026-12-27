import { statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { WorkbenchError } from '../contracts/errors.js'
import type { OpenFileInput, OpenFileResult } from '../contracts/types.js'

/**
 * 注入给文件打开能力的宿主官方 DesktopFiles 子集。
 * 这里只做结构声明，不把 01 绑定到某一条生成后的 Typert 客户端通道。
 */
export interface DesktopFilesLike {
  canOpen?(): boolean
  open(
    request: { path: string },
    signal: AbortSignal,
  ): Promise<{ opened: boolean }>
}

export interface WorkbenchFileRegistration {
  projectId: string
  /** 绝对路径，且登记时必须已存在、是普通文件。 */
  path: string
  label?: string
}

export interface RegisteredWorkbenchFile {
  projectId: string
  path: string
  label?: string
  registeredAt: string
}

function keyOf(path: string): string {
  const normalized = resolve(path)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function assertRegistration(input: WorkbenchFileRegistration): void {
  if (!input || typeof input !== 'object') {
    throw new WorkbenchError('INVALID_INPUT', '登记文件时缺少登记信息。')
  }
  if (typeof input.projectId !== 'string' || !input.projectId.trim()) {
    throw new WorkbenchError('INVALID_INPUT', '登记文件时缺少工程标识。')
  }
  if (
    typeof input.path !== 'string' ||
    !input.path.trim() ||
    input.path.includes('\0') ||
    !isAbsolute(input.path)
  ) {
    throw new WorkbenchError('INVALID_INPUT', '只能登记绝对文件路径。')
  }
  if (input.label !== undefined && typeof input.label !== 'string') {
    throw new WorkbenchError('INVALID_INPUT', '文件标签必须是文本。')
  }
  let stat
  try {
    stat = statSync(resolve(input.path))
  } catch {
    throw new WorkbenchError('INVALID_INPUT', '只能登记当前真实存在的文件。')
  }
  if (!stat.isFile()) {
    throw new WorkbenchError('INVALID_INPUT', '只能登记文件，不能登记目录。')
  }
}

/**
 * 宿主内存中的登记簿（不暴露为 RPC 方法）。
 *
 * 它是前端打开文件的第二道门：即便调用者知道任意宿主路径，只要没有先登记，
 * openFile 也只会得到 FILE_NOT_REGISTERED。登记由可信的宿主模块完成，
 * 浏览器无法写入这张表。宿主重启后需要由 05/09 重新登记本次产物。
 */
export class WorkbenchFileRegistry {
  private readonly files = new Map<string, Map<string, RegisteredWorkbenchFile>>()
  private disposed = false

  register(input: WorkbenchFileRegistration): () => void {
    this.assertUsable()
    assertRegistration(input)
    const canonical = resolve(input.path)
    const key = keyOf(canonical)
    let bucket = this.files.get(input.projectId)
    if (!bucket) {
      bucket = new Map()
      this.files.set(input.projectId, bucket)
    }
    const previous = bucket.get(key)
    const entry: RegisteredWorkbenchFile = {
      projectId: input.projectId,
      path: canonical,
      label: input.label,
      registeredAt: new Date().toISOString(),
    }
    bucket.set(key, entry)
    return () => {
      if (this.files.get(input.projectId)?.get(key) === entry) {
        bucket?.delete(key)
        if (bucket?.size === 0) this.files.delete(input.projectId)
      }
      // previous 仅用于表达“重复登记覆盖同一键”的语义；撤销旧登记不会移除新登记。
      void previous
    }
  }

  /** 仅用于宿主测试/诊断，不通过 RPC 暴露。返回规范路径和登记时间副本。 */
  list(projectId?: string): RegisteredWorkbenchFile[] {
    const result: RegisteredWorkbenchFile[] = []
    for (const [id, bucket] of this.files) {
      if (projectId !== undefined && id !== projectId) continue
      for (const entry of bucket.values()) result.push({ ...entry })
    }
    return result
  }

  private find(projectId: string, path: string): RegisteredWorkbenchFile | undefined {
    if (typeof projectId !== 'string' || !projectId.trim()) return undefined
    if (typeof path !== 'string' || !path.trim() || path.includes('\0') || !isAbsolute(path)) return undefined
    return this.files.get(projectId)?.get(keyOf(path))
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '工作台文件登记已失效，请刷新或重新加载插件。')
    }
  }

  dispose(): void {
    this.disposed = true
    this.files.clear()
  }

  /**
   * 只把已登记、仍存在的文件交给宿主官方 DesktopFiles.open。
   * 不写文件、不删除、不启动自定义进程。
   */
  async openWith(
    desktopFiles: DesktopFilesLike | undefined,
    input: OpenFileInput,
  ): Promise<OpenFileResult> {
    this.assertUsable()
    if (
      !input ||
      typeof input !== 'object' ||
      typeof input.projectId !== 'string' ||
      typeof input.path !== 'string'
    ) {
      throw new WorkbenchError('INVALID_INPUT', '打开文件时需要工程标识和文件路径。')
    }
    const entry = this.find(input.projectId, input.path)
    if (!entry) {
      throw new WorkbenchError('FILE_NOT_REGISTERED', '该文件未在工作台登记，不能打开。')
    }
    let stat
    try {
      stat = statSync(entry.path)
    } catch {
      throw new WorkbenchError('FILE_NOT_REGISTERED', '已登记的文件已不存在，请重新生成或登记。')
    }
    if (!stat.isFile()) {
      throw new WorkbenchError('FILE_NOT_REGISTERED', '已登记的路径不再是普通文件，无法打开。')
    }

    if (!desktopFiles || typeof desktopFiles.open !== 'function') {
      throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '当前宿主没有提供官方桌面文件打开能力。')
    }
    try {
      if (typeof desktopFiles.canOpen === 'function' && !desktopFiles.canOpen()) {
        throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '当前宿主环境不能打开本地文件。')
      }
      const result = await desktopFiles.open({ path: entry.path }, AbortSignal.timeout(30_000))
      if (!result || result.opened !== true) {
        throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '宿主的桌面文件打开能力未确认打开成功。')
      }
      return { opened: true, path: entry.path }
    } catch (error) {
      if (error instanceof WorkbenchError) throw error
      const detail = error instanceof Error ? error.message : String(error)
      throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '无法打开已登记的文件，请确认本机存在可打开它的应用。', {
        reason: detail,
      }, { cause: error })
    }
  }
}
