import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { WorkbenchError } from '../../contracts/errors.js'

export function invalid(message: string): never {
  throw new WorkbenchError('INVALID_INPUT', message)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 与 01 模拟适配器相同的标识校验：必须是数组、元素为非空文本（保留原始值），
 * 去重但保持首次出现的顺序；空数组允许（由调用方决定是否必须非空）。
 */
export function dedupeIds(ids: unknown, label: string): string[] {
  if (!Array.isArray(ids)) invalid(`${label}必须是数组。`)
  const result: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (typeof id !== 'string' || !id.trim()) invalid(`${label}中包含无效标识。`)
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

export async function sha256File(file: string): Promise<string> {
  return sha256Hex(await readFile(file))
}

/** 规范化 JSON（对象键排序、数组保持顺序），使房间参数输入散列不受排版/键序影响。 */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    const parts: string[] = []
    for (const key of Object.keys(record).sort()) {
      const item = record[key]
      if (item === undefined) continue
      parts.push(`${JSON.stringify(key)}:${stableStringify(item)}`)
    }
    return `{${parts.join(',')}}`
  }
  return 'null'
}

/** 把 `target` 解析到 `root` 之内；越界或非法返回 null。root 本身不算“之内”。 */
export function resolveInside(root: string, target: string): string | null {
  if (typeof target !== 'string' || !target.trim()) return null
  const base = path.resolve(root)
  const abs = path.resolve(base, target)
  const rel = path.relative(base, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return abs
}

/** 相对工程目录的 POSIX 路径（落盘用，跨平台可读）。 */
export function toPosixRelative(root: string, abs: string): string {
  return path.relative(path.resolve(root), path.resolve(abs)).split(path.sep).join('/')
}

/** 由 roomId 得到稳定、文件名安全的键（避免中文/非法字符/大小写冲突）。 */
export function roomKeyOf(roomId: string): string {
  return `room-${sha256Hex(roomId).slice(0, 24)}`
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return '未知错误'
}

/** 取输出末尾若干字符（命令行报错一般最后几行最关键）。 */
export function tail(text: string, maxLength = 400): string {
  const compact = text.replace(/\r\n?/g, '\n').trim()
  if (compact.length <= maxLength) return compact
  return `…${compact.slice(-maxLength)}`
}

/** 截断子进程输出，避免异常刷屏占内存。 */
export function cappedCollector(limit = 64 * 1024): { push(text: string): void; text(): string } {
  let value = ''
  return {
    push(text: string) {
      if (value.length >= limit) return
      value += text.slice(0, limit - value.length)
    },
    text() {
      return value
    },
  }
}

export function isNodeError(error: unknown, code: string): boolean {
  return isRecord(error) && (error as { code?: unknown }).code === code
}
