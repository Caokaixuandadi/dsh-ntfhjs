import { homedir } from 'node:os'
import path from 'node:path'
import { WorkbenchError } from '../../contracts/errors.js'

/**
 * 02 项目库在插件工作台数据区内的文件约定。
 *
 * 工作台数据根由 {@link resolveWorkbenchDataDir} 按宿主运行环境推导，不写死任何开发机绝对路径：
 *   - 显式 dataDir（测试/自定义部署）优先；
 *   - 否则按插件配置的 pluginDataDir（等同 index.js 的 config.dataDir）追加 workbench；
 *   - 否则按 DSH_HOME（再退回 ~/.dsh）下的 ntfhjs/workbench，与 index.js 的 dataDir(config) 规则一致。
 */
export const DSH_PLUGIN_DIR_NAME = 'ntfhjs'
export const WORKBENCH_DATA_DIR_NAME = 'workbench'

/** 工作台数据根下的布局。 */
export const PROJECT_CATALOG_FILE_NAME = 'projects.json'
export const PROJECT_CATALOG_BACKUP_FILE_NAME = 'projects.json.bak'
export const PROJECT_STATE_DIR_NAME = 'state'
export const PROJECT_QUARANTINE_DIR_NAME = 'backups'

export const PROJECT_CATALOG_SCHEMA_VERSION = 1
export const PROJECT_ID_PREFIX = 'prj_'
export const PROJECT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/
export const PROJECT_NAME_MAX_LENGTH = 100

export interface WorkbenchDataDirOptions {
  /** 工作台数据根目录直接覆盖（最高优先级；测试或自定义部署）。相对值按 cwd 解析后仍落在解析结果。 */
  dataDir?: string
  /** 插件数据根，等同 index.js 的 config.dataDir；工作台数据落在 `<pluginDataDir>/workbench`。 */
  pluginDataDir?: string
  /** DSH 主目录；默认取 env.DSH_HOME，再退回 ~/.dsh。工作台数据落在 `<dshHome>/ntfhjs/workbench`。 */
  dshHome?: string
  /** 环境变量来源；默认 process.env。 */
  env?: Readonly<Record<string, string | undefined>>
}

function resolveDirectoryOption(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`[ntfhjs-workbench] ${label} 必须是非空路径。`)
  }
  return path.resolve(value.trim())
}

/**
 * 解析本插件自己的工作台数据根目录（存放项目库目录文件与各项目状态作用域）。
 * 该目录由宿主运行时环境推导，是项目元数据唯一的写入位置；用户工程目录只读或按需创建，从不写元数据。
 */
export function resolveWorkbenchDataDir(options: WorkbenchDataDirOptions = {}): string {
  if (options.dataDir !== undefined) return resolveDirectoryOption(options.dataDir, 'dataDir')
  if (options.pluginDataDir !== undefined) {
    return path.join(resolveDirectoryOption(options.pluginDataDir, 'pluginDataDir'), WORKBENCH_DATA_DIR_NAME)
  }
  if (options.dshHome !== undefined) {
    return path.join(resolveDirectoryOption(options.dshHome, 'dshHome'), DSH_PLUGIN_DIR_NAME, WORKBENCH_DATA_DIR_NAME)
  }
  const env = options.env ?? process.env
  const fromEnv = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const home = fromEnv ? path.resolve(fromEnv) : path.join(homedir(), '.dsh')
  return path.join(home, DSH_PLUGIN_DIR_NAME, WORKBENCH_DATA_DIR_NAME)
}

/** 路径比较键：绝对化；Windows 下大小写不敏感（另由 realpath 处理符号链接/短名等别名）。 */
export function pathIdentity(value: string): string {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isWindows(): boolean {
  return process.platform === 'win32'
}

/** 判断 candidate 是否就是 parent 或位于 parent 之内（按路径比较键）。 */
export function isSameOrInsideDirectory(candidate: string, parent: string): boolean {
  const child = pathIdentity(candidate)
  const base = pathIdentity(parent)
  if (child === base) return true
  const prefix = base.endsWith(path.sep) ? base : `${base}${path.sep}`
  return child.startsWith(prefix)
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

function invalid(message: string, details?: Record<string, string>): WorkbenchError {
  return new WorkbenchError('INVALID_INPUT', message, details)
}

/**
 * 校验并规范化新建项目名称：去首尾空格后非空、无控制字符、长度（按 Unicode 码点）不超过
 * PROJECT_NAME_MAX_LENGTH；返回 trim 后的存储值（内部空白保留原样）。
 */
export function normalizeProjectNameInput(value: unknown): string {
  if (typeof value !== 'string') throw invalid('工程名称必须是文本。')
  const name = value.trim()
  if (!name) throw invalid('工程名称不能为空。')
  if (CONTROL_CHARACTERS.test(name)) throw invalid('工程名称不能包含换行或控制字符。')
  if (Array.from(name).length > PROJECT_NAME_MAX_LENGTH) {
    throw invalid(`工程名称不能超过 ${PROJECT_NAME_MAX_LENGTH} 个字符。`)
  }
  return name
}

/** 名称判重键：去首尾空格、Unicode NFC、不区分大小写（避免 Windows 用户眼里的“同名”绕过）。 */
export function nameConflictKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase()
}

function validateWindowsDirectorySyntax(input: string): void {
  if (input.startsWith('\\\\?\\') || input.startsWith('\\\\.\\')) {
    throw invalid('工程目录不支持设备路径（\\\\?\\ 或 \\\\.\\ 开头）。')
  }
  const backslashed = input.replace(/\//g, '\\')
  if (/[<>"|?*]/.test(backslashed)) {
    throw invalid('工程目录包含 Windows 不允许的字符（< > " | ? *）。')
  }
  for (let index = 0; index < backslashed.length; index += 1) {
    if (backslashed[index] === ':' && index !== 1) {
      throw invalid('工程目录包含非法的冒号（只允许盘符中的冒号）。')
    }
  }
  if (backslashed[1] === ':' && !/[A-Za-z]/.test(backslashed[0] ?? '')) {
    throw invalid('工程目录的盘符无效。')
  }
  const driveAbsolute = /^[A-Za-z]:\\/.test(backslashed)
  const uncAbsolute = /^\\\\[^\\/]+\\[^\\/]+/.test(backslashed)
  if (!driveAbsolute && !uncAbsolute) {
    throw invalid('工程目录必须是绝对路径（例如 D:\\工程 或 \\\\服务器\\共享\\工程）。')
  }
  const segments = driveAbsolute ? backslashed.slice(3).split('\\') : backslashed.replace(/^\\\\/, '').split('\\').slice(2)
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') continue
    if (WINDOWS_RESERVED_NAME.test(segment)) {
      throw invalid('工程目录包含 Windows 保留的设备名，不能用作工程目录。')
    }
    if (/[. ]$/.test(segment)) {
      throw invalid('工程目录中的文件夹名不能以空格或句点结尾。')
    }
  }
}

/**
 * 校验并规范化工程目录输入：
 *   - 必须是绝对路径、合法路径字符（Windows 盘符/UNC、拒绝 * ? < > " | 与控制字符等）；
 *   - 相对路径、设备路径、磁盘根目录明确拒绝；
 *   - 返回 path.resolve 后的绝对路径（去尾斜杠、消解 . 与 .. 段）。
 */
export function normalizeProjectDirectoryInput(value: unknown): string {
  if (typeof value !== 'string') throw invalid('工程目录必须是文本路径。')
  const trimmed = value.trim()
  if (!trimmed) throw invalid('工程目录不能为空。')
  if (trimmed.includes('\0') || CONTROL_CHARACTERS.test(trimmed)) {
    throw invalid('工程目录包含非法控制字符。')
  }
  if (isWindows()) {
    validateWindowsDirectorySyntax(trimmed)
  } else if (!path.isAbsolute(trimmed)) {
    throw invalid('工程目录必须是绝对路径。')
  }
  let resolved: string
  try {
    resolved = path.resolve(trimmed)
  } catch {
    throw invalid('工程目录不是合法路径。')
  }
  if (path.parse(resolved).root === resolved) {
    throw invalid('不能把磁盘根目录作为工程目录。')
  }
  return resolved
}

/** projectId 作为入参的形状校验；只要求非空文本，是否存在于目录由调用方查表。 */
export function assertProjectIdInput(projectId: unknown): asserts projectId is string {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    throw invalid('工程标识必须是非空文本。')
  }
}

/**
 * 校验项目工作台状态作用域内的文件名：只允许单层文件名，禁止分隔符、路径跳转、
 * 控制字符与 Windows 非法字符。绝不把调用方给的名字直接拼进任意路径。
 */
export function normalizeStateFileName(name: unknown): string {
  if (typeof name !== 'string' || !name) throw invalid('状态文件名不能为空。')
  if (name.trim() !== name) throw invalid('状态文件名不能以空白开头或结尾。')
  if (name.length > 120) throw invalid('状态文件名过长。')
  if (name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    throw invalid('状态文件名只能是作用域目录内的单层文件名，不能包含路径。')
  }
  if (CONTROL_CHARACTERS.test(name)) throw invalid('状态文件名包含非法控制字符。')
  if (/[<>:"|?*]/.test(name)) throw invalid('状态文件名包含 Windows 不允许的字符。')
  if (/[. ]$/.test(name)) throw invalid('状态文件名不能以空格或句点结尾。')
  if (WINDOWS_RESERVED_NAME.test(name)) throw invalid('状态文件名不能使用 Windows 保留的设备名。')
  return name
}
