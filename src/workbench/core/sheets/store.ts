import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { RoomSheetRecord } from './types.js'
import { isNodeError, isRecord, resolveInside, roomKeyOf, sha256File } from './shared.js'

/** 工作台在工程目录内的自有状态目录（隐藏、不参与房间参数扫描）。 */
export const WORKBENCH_STATE_DIRECTORY = '.ntfhjs-workbench'
export const ROOM_SHEET_RECORD_SCHEMA = 'ntfhjs-workbench.room-sheet-record/1'

export function sheetsRoot(projectDir: string): string {
  return path.join(path.resolve(projectDir), WORKBENCH_STATE_DIRECTORY, 'room-sheets')
}
export function recordsDirectory(projectDir: string): string {
  return path.join(sheetsRoot(projectDir), 'records')
}
export function artifactsDirectory(projectDir: string): string {
  return path.join(sheetsRoot(projectDir), 'artifacts')
}
export function stagingDirectory(projectDir: string): string {
  return path.join(sheetsRoot(projectDir), 'staging')
}
export function recordFile(projectDir: string, roomId: string): string {
  return path.join(recordsDirectory(projectDir), `${roomKeyOf(roomId)}.json`)
}

export type ReadRecordResult =
  | { status: 'missing' }
  | { status: 'invalid'; reason: string }
  | { status: 'ok'; record: RoomSheetRecord }

const HASH = /^[0-9a-f]{64}$/

function isHash(value: unknown): value is string {
  return typeof value === 'string' && HASH.test(value)
}

/** 校验来源记录的完整形状（不访问文件系统）。返回 null 表示通过。 */
export function recordShapeProblem(value: unknown): string | null {
  if (!isRecord(value)) return '记录不是对象'
  if (value.schema !== ROOM_SHEET_RECORD_SCHEMA) return '记录版本标识不匹配'
  for (const key of ['projectId', 'roomId', 'roomLabel', 'roomCode', 'summaryFingerprint', 'inputRelPath'] as const) {
    if (typeof value[key] !== 'string' || (key !== 'roomLabel' && !(value[key] as string).trim())) {
      return `记录字段 ${key} 无效`
    }
  }
  for (const key of ['inputSha256', 'artifactSha256', 'sidecarSha256'] as const) {
    if (!isHash(value[key])) return `记录字段 ${key} 无效`
  }
  if (typeof value.artifactRelPath !== 'string' || !value.artifactRelPath.trim()) return '记录字段 artifactRelPath 无效'
  if (typeof value.sidecarRelPath !== 'string' || !value.sidecarRelPath.trim()) return '记录字段 sidecarRelPath 无效'
  if (typeof value.artifactBytes !== 'number' || !Number.isInteger(value.artifactBytes) || value.artifactBytes <= 0) {
    return '记录字段 artifactBytes 无效'
  }
  if (typeof value.createdAt !== 'string' || !value.createdAt.trim()) return '记录字段 createdAt 无效'
  if (!isRecord(value.generator) || value.generator.tool !== 'fill_room_detail.py' || !isHash(value.generator.sha256)) {
    return '记录字段 generator 无效'
  }
  const verification = value.verification
  if (
    !isRecord(verification) ||
    verification.tool !== 'verify_detail.py' ||
    verification.passed !== true ||
    verification.exitCode !== 0 ||
    verification.totalFails !== 0 ||
    typeof verification.checks !== 'number' ||
    !Number.isInteger(verification.checks) ||
    verification.checks < 0
  ) {
    return '记录字段 verification 无效'
  }
  // 口径评估是向后兼容的追加字段：旧记录没有它们仍有效（读取时按“未评估”处理）。
  if (value.warnings !== undefined) {
    if (!Array.isArray(value.warnings)) return '记录字段 warnings 无效'
    for (const warning of value.warnings) {
      if (
        !isRecord(warning) ||
        typeof warning.code !== 'string' ||
        !warning.code.trim() ||
        (warning.source !== 'input' && warning.source !== 'generator' && warning.source !== 'record') ||
        typeof warning.message !== 'string' ||
        !warning.message.trim() ||
        (warning.evidence !== undefined && typeof warning.evidence !== 'string')
      ) {
        return '记录字段 warnings 无效'
      }
    }
  }
  if (value.needsReview !== undefined && typeof value.needsReview !== 'boolean') {
    return '记录字段 needsReview 无效'
  }
  return null
}

/** 读取并校验来源记录 JSON；损坏/缺失分别返回 invalid / missing，不抛出。 */
export async function readRecord(projectDir: string, roomId: string): Promise<ReadRecordResult> {
  const file = recordFile(projectDir, roomId)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (isNodeError(error, 'ENOENT')) return { status: 'missing' }
    return { status: 'invalid', reason: '来源记录无法读取' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return { status: 'invalid', reason: '来源记录 JSON 无法解析' }
  }
  const problem = recordShapeProblem(parsed)
  if (problem) return { status: 'invalid', reason: problem }
  return { status: 'ok', record: parsed as RoomSheetRecord }
}

/** 原子写入来源记录（先写临时文件再同目录 rename，避免半截 JSON）。 */
export async function writeRecordAtomic(projectDir: string, record: RoomSheetRecord): Promise<void> {
  const directory = recordsDirectory(projectDir)
  await mkdir(directory, { recursive: true })
  const target = recordFile(projectDir, record.roomId)
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify(record, null, 2), 'utf8')
  try {
    await rename(temporary, target)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

export interface ResolvedRecordPaths {
  artifactAbs: string
  sidecarAbs: string
}

/**
 * 解析记录指向的文件位置：必须仍落在工程目录的 `.ntfhjs-workbench/room-sheets/artifacts` 内，
 * 防止被篡改的记录把工作台引向工程目录之外的任意文件。
 */
export function resolveRecordPaths(projectDir: string, record: RoomSheetRecord): ResolvedRecordPaths | null {
  const root = artifactsDirectory(projectDir)
  const artifactAbs = resolveInside(projectDir, record.artifactRelPath)
  const sidecarAbs = resolveInside(projectDir, record.sidecarRelPath)
  if (!artifactAbs || !sidecarAbs) return null
  if (resolveInside(root, artifactAbs) === null || resolveInside(root, sidecarAbs) === null) return null
  return { artifactAbs, sidecarAbs }
}

export type RecordIntegrity =
  | { ok: true; artifactAbs: string; sidecarAbs: string; artifactBytes: number }
  | { ok: false; reason: string; artifactAbs?: string; artifactExists: boolean }

async function regularFileInfo(file: string): Promise<{ exists: boolean; isFile: boolean; size: number }> {
  try {
    const info = await lstat(file)
    return { exists: true, isFile: info.isFile(), size: info.size }
  } catch {
    return { exists: false, isFile: false, size: 0 }
  }
}

/**
 * 重新核对记录指向的产物：路径受控、两文件均为普通文件（非符号链接）、大小与 sha256 全部一致。
 * 任何一项不符都视为旧结果（stale），绝不把被替换/损坏的文件当作已校验成品。
 */
export async function verifyRecordIntegrity(projectDir: string, record: RoomSheetRecord): Promise<RecordIntegrity> {
  const paths = resolveRecordPaths(projectDir, record)
  if (!paths) {
    return { ok: false, reason: '来源记录指向的文件路径不在工作台产物目录内', artifactExists: false }
  }
  const artifactInfo = await regularFileInfo(paths.artifactAbs)
  if (!artifactInfo.exists || !artifactInfo.isFile) {
    return { ok: false, reason: '原计算书文件已不存在', artifactAbs: paths.artifactAbs, artifactExists: false }
  }
  if (artifactInfo.size !== record.artifactBytes) {
    return { ok: false, reason: '原计算书文件大小已变化', artifactAbs: paths.artifactAbs, artifactExists: true }
  }
  const sidecarInfo = await regularFileInfo(paths.sidecarAbs)
  if (!sidecarInfo.exists || !sidecarInfo.isFile) {
    return { ok: false, reason: '原计算书校验侧车文件已不存在', artifactAbs: paths.artifactAbs, artifactExists: true }
  }
  let artifactSha: string
  let sidecarSha: string
  try {
    artifactSha = await sha256File(paths.artifactAbs)
    sidecarSha = await sha256File(paths.sidecarAbs)
  } catch {
    return { ok: false, reason: '原计算书或其校验侧车文件无法读取', artifactAbs: paths.artifactAbs, artifactExists: true }
  }
  if (artifactSha !== record.artifactSha256) {
    return { ok: false, reason: '原计算书文件内容已变化（散列不一致）', artifactAbs: paths.artifactAbs, artifactExists: true }
  }
  if (sidecarSha !== record.sidecarSha256) {
    return { ok: false, reason: '原计算书校验侧车文件内容已变化（散列不一致）', artifactAbs: paths.artifactAbs, artifactExists: true }
  }
  return { ok: true, artifactAbs: paths.artifactAbs, sidecarAbs: paths.sidecarAbs, artifactBytes: artifactInfo.size }
}
