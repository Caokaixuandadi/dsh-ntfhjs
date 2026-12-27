import { open, realpath, stat, type FileHandle } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import { WorkbenchError, type SummarySource, type SummaryView } from '../../contracts/index.js'
import {
  SUMMARY_OVERVIEW_SHEET_NAME,
  SUMMARY_WORKBOOK_RELATIVE_PATH,
  parseSummaryWorkbook,
} from './summary-table.js'
import type {
  SummaryProjectRecord,
  SummaryRegisterFile,
  SummaryService,
  SummaryServiceOptions,
} from './types.js'

/** 工作簿读取上限；避免误指向超大文件时把整份文件读进内存。 */
const MAX_SUMMARY_WORKBOOK_BYTES = 64 * 1024 * 1024

interface ResolvedConfig {
  getProject: NonNullable<SummaryServiceOptions['getProject']>
  registerFile?: SummaryRegisterFile
  onRegisterError?: (error: unknown) => void
  relativePath: string
  displayRelativePath: string
  overviewSheetName: string
}

function inputError(message: string): never {
  throw new WorkbenchError('INVALID_INPUT', message)
}

function fsErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string') return code
  }
  return undefined
}

function isNotFound(error: unknown): boolean {
  const code = fsErrorCode(error)
  return code === 'ENOENT' || code === 'ENOTDIR'
}

function describeFsError(error: unknown): string {
  const code = fsErrorCode(error)
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return '没有读取权限'
    case 'EBUSY':
      return '文件正被其他程序占用'
    case 'EISDIR':
      return '路径是目录'
    case 'EIO':
      return '磁盘读取失败'
    case 'EMFILE':
    case 'ENFILE':
      return '系统打开的文件过多'
    default:
      return code ? `读取失败（${code}）` : '未知读取错误'
  }
}

function isStrictlyInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  if (rel === '' || rel === '..' || isAbsolute(rel)) return false
  return !rel.startsWith(`..${sep}`)
}

function validateRelativePath(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    inputError('简略表相对路径必须是非空字符串。')
  }
  if (isAbsolute(value) || /^[A-Za-z]:/.test(value)) {
    inputError('简略表相对路径不能是绝对路径，必须是工程目录内的相对位置。')
  }
  if (value.split(/[\\/]+/).includes('..')) {
    inputError('简略表相对路径不能包含上级目录（..）。')
  }
  return value
}

function resolveConfig(options: SummaryServiceOptions): ResolvedConfig {
  if (!options || typeof options.getProject !== 'function') {
    inputError('创建简略表服务需要 getProject(projectId) 回调。')
  }
  if (options.registerFile !== undefined && typeof options.registerFile !== 'function') {
    inputError('registerFile 必须是函数。')
  }
  if (options.onRegisterError !== undefined && typeof options.onRegisterError !== 'function') {
    inputError('onRegisterError 必须是函数。')
  }
  if (
    options.overviewSheetName !== undefined &&
    (typeof options.overviewSheetName !== 'string' || options.overviewSheetName.trim() === '')
  ) {
    inputError('overviewSheetName 必须是非空字符串。')
  }
  const relativePath = validateRelativePath(options.summaryRelativePath ?? SUMMARY_WORKBOOK_RELATIVE_PATH)
  return {
    getProject: options.getProject,
    registerFile: options.registerFile,
    onRegisterError: options.onRegisterError,
    relativePath,
    displayRelativePath: relativePath.replace(/\\/g, '/'),
    overviewSheetName: options.overviewSheetName ?? SUMMARY_OVERVIEW_SHEET_NAME,
  }
}

function missingView(displayRelativePath: string): SummaryView {
  return {
    status: 'missing',
    reason: `尚未找到负荷汇总文件：${displayRelativePath}。`,
  }
}

function invalidView(reason: string, source?: SummarySource): SummaryView {
  const view: SummaryView = { status: 'invalid', reason }
  if (source) view.source = source
  return view
}

function projectDirectoryOf(record: SummaryProjectRecord | null | undefined, projectId: string): string {
  if (!record || typeof record !== 'object' || typeof record.directory !== 'string' || record.directory.trim() === '') {
    throw new WorkbenchError('STORAGE_CORRUPT', `工程 ${projectId} 缺少可读取的工程目录记录。`)
  }
  if (!isAbsolute(record.directory)) {
    throw new WorkbenchError('STORAGE_CORRUPT', `工程 ${projectId} 的工程目录不是绝对路径，无法定位简略表。`)
  }
  return resolve(record.directory)
}

/**
 * 每次调用都重新读盘并重新解析，不缓存成功的 SummaryTable；
 * 因此源工作簿被替换或修改后，下一次读取要么给出新指纹的新表，要么明确 missing/invalid，
 * 不会把旧表当作 current 返回。
 */
async function readSummaryWithConfig(projectId: string, config: ResolvedConfig): Promise<SummaryView> {
  if (typeof projectId !== 'string' || projectId.trim() === '') {
    inputError('读取简略表需要非空的工程标识。')
  }
  const record = await config.getProject(projectId)
  if (record === null || record === undefined) {
    throw new WorkbenchError('PROJECT_NOT_FOUND')
  }
  const projectDirectory = projectDirectoryOf(record, projectId)
  const candidate = resolve(projectDirectory, config.relativePath)
  if (!isStrictlyInside(projectDirectory, candidate)) {
    return invalidView('简略表的相对路径解析后不在工程目录范围内（路径包含无效的跳转）。')
  }

  let projectReal: string
  try {
    projectReal = await realpath(projectDirectory)
  } catch (error) {
    if (isNotFound(error)) return missingView(config.displayRelativePath)
    return invalidView(`无法访问工程目录：${describeFsError(error)}。`)
  }

  let candidateReal: string
  try {
    candidateReal = await realpath(candidate)
  } catch (error) {
    if (isNotFound(error)) return missingView(config.displayRelativePath)
    return invalidView(`无法访问负荷汇总文件：${describeFsError(error)}。`)
  }
  if (!isStrictlyInside(projectReal, candidateReal)) {
    // 符号链接/联接点跳出了工程目录：不读取，也不泄露外部路径。
    return invalidView('负荷汇总文件解析后的真实路径不在工程目录范围内，已拒绝读取。')
  }

  let initialStats
  try {
    initialStats = await stat(candidateReal)
  } catch (error) {
    if (isNotFound(error)) return missingView(config.displayRelativePath)
    return invalidView(`无法访问负荷汇总文件：${describeFsError(error)}。`)
  }
  const initialSource: SummarySource = {
    file: candidate,
    modifiedAt: initialStats.mtime.toISOString(),
  }
  if (!initialStats.isFile()) {
    return invalidView('负荷汇总路径不是普通文件（可能是目录）。', initialSource)
  }
  if (initialStats.size > MAX_SUMMARY_WORKBOOK_BYTES) {
    return invalidView('负荷汇总工作簿超过 64 MiB 读取上限，已拒绝读取。', initialSource)
  }

  let handle: FileHandle
  try {
    handle = await open(candidateReal, 'r')
  } catch (error) {
    if (isNotFound(error)) return missingView(config.displayRelativePath)
    return invalidView(`无法读取负荷汇总文件：${describeFsError(error)}。`, initialSource)
  }

  try {
    let source: SummarySource
    try {
      const openedStats = await handle.stat()
      source = { file: candidate, modifiedAt: openedStats.mtime.toISOString() }
      if (!openedStats.isFile()) {
        return invalidView('负荷汇总路径不是普通文件（可能是目录）。', source)
      }
      if (openedStats.size > MAX_SUMMARY_WORKBOOK_BYTES) {
        return invalidView('负荷汇总工作簿超过 64 MiB 读取上限，已拒绝读取。', source)
      }
    } catch (error) {
      return invalidView(`无法读取负荷汇总文件的文件状态：${describeFsError(error)}。`, initialSource)
    }

    let data: Buffer
    try {
      data = await handle.readFile()
    } catch (error) {
      return invalidView(`无法读取负荷汇总文件内容：${describeFsError(error)}。`, source)
    }

    let view: SummaryView
    try {
      const table = parseSummaryWorkbook(data, source, { overviewSheetName: config.overviewSheetName })
      view = { status: 'ready', table }
    } catch (error) {
      if (error instanceof WorkbenchError && error.code === 'SUMMARY_INVALID') {
        return invalidView(error.message, source)
      }
      throw error
    }

    // 只有读取且校验成功的简略表才重新登记；登记是附加动作，失败不影响 ready 结果。
    if (config.registerFile && view.status === 'ready') {
      const report = (error: unknown): void => {
        try {
          config.onRegisterError?.(error)
        } catch {
          // 诊断回调自身失败不能打断已经成功的一次读取。
        }
      }
      try {
        const registration: unknown = config.registerFile({
          projectId,
          path: candidate,
          label: basename(config.displayRelativePath),
        })
        if (
          registration !== null &&
          (typeof registration === 'object' || typeof registration === 'function') &&
          typeof (registration as { then?: unknown }).then === 'function'
        ) {
          void Promise.resolve(registration).catch(report)
        }
      } catch (error) {
        report(error)
      }
    }
    return view
  } finally {
    try {
      await handle.close()
    } catch {
      // 关闭句柄的失败不覆盖已经得到的读取结论。
    }
  }
}

/** 创建简略表服务；配置有问题在创建时立即以 INVALID_INPUT 抛出。 */
export function createSummaryService(options: SummaryServiceOptions): SummaryService {
  const config = resolveConfig(options)
  return {
    getSummary(projectId: string): Promise<SummaryView> {
      return readSummaryWithConfig(projectId, config)
    },
  }
}

/** 一次性便捷入口；与 createSummaryService(options).getSummary(projectId) 行为相同。 */
export function readSummaryView(projectId: string, options: SummaryServiceOptions): Promise<SummaryView> {
  return createSummaryService(options).getSummary(projectId)
}
