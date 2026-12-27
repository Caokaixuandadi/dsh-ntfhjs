import { promises as fsp } from 'node:fs'
import path from 'node:path'
import type { ProjectRecord } from '../../contracts/types.js'
import { errorCodeOf } from './atomic.js'
import {
  PROJECT_CATALOG_SCHEMA_VERSION,
  PROJECT_ID_PATTERN,
  PROJECT_NAME_MAX_LENGTH,
  nameConflictKey,
  normalizeProjectDirectoryInput,
  pathIdentity,
} from './paths.js'

export interface ProjectCatalogFile {
  version: typeof PROJECT_CATALOG_SCHEMA_VERSION
  projects: ProjectRecord[]
}

export type ParseProjectCatalogResult =
  | { ok: true; catalog: ProjectCatalogFile }
  | { ok: false; reason: string }

export type ProjectCatalogSnapshot =
  | { status: 'ok'; projects: ProjectRecord[] }
  | { status: 'missing'; projects: ProjectRecord[] }
  | { status: 'corrupt'; projects: []; reason: string }

export interface ProjectCatalogBackupStatus {
  status: 'ok' | 'missing' | 'corrupt'
  projectCount: number | null
  reason?: string
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

function stripUtf8Bom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(reason: string): ParseProjectCatalogResult {
  return { ok: false, reason }
}

/**
 * 解析并严格校验 projects.json 文本。任何结构、类型、唯一性或规范化问题都返回失败原因，
 * 不做“尽量修复”或“跳过坏记录”——项目库只有全部可信时才算可读。
 */
export function parseProjectCatalog(raw: string): ParseProjectCatalogResult {
  let value: unknown
  try {
    value = JSON.parse(stripUtf8Bom(raw))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return fail(`projects.json 不是有效的 JSON（${message}）。`)
  }
  if (!isPlainRecord(value)) return fail('项目库根节点必须是对象。')
  if (value.version !== PROJECT_CATALOG_SCHEMA_VERSION) {
    return fail(`不支持的项目库版本：${JSON.stringify(value.version ?? null)}（仅支持 ${PROJECT_CATALOG_SCHEMA_VERSION}）。`)
  }
  if (!Array.isArray(value.projects)) return fail('项目库缺少 projects 数组。')

  const projects: ProjectRecord[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  const directories = new Set<string>()
  for (let index = 0; index < value.projects.length; index += 1) {
    const rawRecord = value.projects[index] as unknown
    const where = `projects[${index}]`
    if (!isPlainRecord(rawRecord)) return fail(`${where} 必须是对象。`)
    for (const field of ['id', 'name', 'directory', 'createdAt', 'updatedAt'] as const) {
      if (typeof rawRecord[field] !== 'string' || !(rawRecord[field] as string).trim()) {
        return fail(`${where}.${field} 必须是非空文本。`)
      }
    }
    const id = rawRecord.id as string
    const name = rawRecord.name as string
    const directory = rawRecord.directory as string
    const createdAt = rawRecord.createdAt as string
    const updatedAt = rawRecord.updatedAt as string
    if (!PROJECT_ID_PATTERN.test(id)) return fail(`${where}.id 不是合法的工程标识。`)
    if (name !== name.trim()) return fail(`${where}.name 不是规范化后的工程名称（首尾带空白）。`)
    if (CONTROL_CHARACTERS.test(name)) return fail(`${where}.name 包含控制字符。`)
    if (Array.from(name).length > PROJECT_NAME_MAX_LENGTH) return fail(`${where}.name 超过 ${PROJECT_NAME_MAX_LENGTH} 个字符。`)
    if (!directory.trim() || directory !== directory.trim()) return fail(`${where}.directory 不是合法的工程目录。`)
    let normalizedDirectory: string
    try {
      normalizedDirectory = normalizeProjectDirectoryInput(directory)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return fail(`${where}.directory 不合法：${message}`)
    }
    if (normalizedDirectory !== directory) return fail(`${where}.directory 不是规范化后的绝对路径。`)
    if (!Number.isFinite(Date.parse(createdAt)) || !Number.isFinite(Date.parse(updatedAt))) {
      return fail(`${where} 的时间字段不是合法的时间文本。`)
    }
    const idKey = id.toLowerCase()
    if (ids.has(idKey)) return fail(`${where}.id 与其他工程重复。`)
    const nameKey = nameConflictKey(name)
    if (names.has(nameKey)) return fail(`${where}.name 与其他工程同名（名称比较不区分大小写）。`)
    const directoryKey = pathIdentity(directory)
    if (directories.has(directoryKey)) return fail(`${where}.directory 与其他工程重复绑定。`)
    ids.add(idKey)
    names.add(nameKey)
    directories.add(directoryKey)
    projects.push({ id, name, directory, createdAt, updatedAt })
  }
  return { ok: true, catalog: { version: PROJECT_CATALOG_SCHEMA_VERSION, projects } }
}

export function serializeProjectCatalog(projects: readonly ProjectRecord[]): string {
  const catalog: ProjectCatalogFile = {
    version: PROJECT_CATALOG_SCHEMA_VERSION,
    projects: projects.map((project) => ({ ...project })),
  }
  return `${JSON.stringify(catalog, null, 2)}\n`
}

async function readTextOrError(filePath: string): Promise<{ ok: true; raw: string } | { ok: false; missing: boolean; reason: string }> {
  try {
    const raw = await fsp.readFile(filePath, 'utf8')
    return { ok: true, raw }
  } catch (error) {
    const code = errorCodeOf(error)
    if (code === 'ENOENT') return { ok: false, missing: true, reason: 'ENOENT' }
    return { ok: false, missing: false, reason: `无法读取 ${path.basename(filePath)}（${code}）。` }
  }
}

/** 读取并校验项目库主文件。缺失视为全新安装；任何读取/解析失败都归为 corrupt 且绝不修改文件。 */
export async function readProjectCatalog(catalogFile: string): Promise<ProjectCatalogSnapshot> {
  const read = await readTextOrError(catalogFile)
  if (!read.ok) {
    if (read.missing) return { status: 'missing', projects: [] }
    return { status: 'corrupt', projects: [], reason: read.reason }
  }
  const parsed = parseProjectCatalog(read.raw)
  if (!parsed.ok) return { status: 'corrupt', projects: [], reason: parsed.reason }
  return { status: 'ok', projects: parsed.catalog.projects }
}

/** 只读检查 .bak 备份的健康度（用于诊断与损坏错误详情），不修改任何文件。 */
export async function inspectProjectCatalogBackup(backupFile: string): Promise<ProjectCatalogBackupStatus> {
  const read = await readTextOrError(backupFile)
  if (!read.ok) {
    if (read.missing) return { status: 'missing', projectCount: null }
    return { status: 'corrupt', projectCount: null, reason: read.reason }
  }
  const parsed = parseProjectCatalog(read.raw)
  if (!parsed.ok) return { status: 'corrupt', projectCount: null, reason: parsed.reason }
  return { status: 'ok', projectCount: parsed.catalog.projects.length }
}
