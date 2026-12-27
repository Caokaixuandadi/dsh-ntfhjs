import type { JsonValue } from './types.js'

/**
 * 跨 Host → 浏览器传输的稳定错误码。
 * 每个码只表达一类可由界面识别的失败；细节放在 details.message/reason 等字段中。
 */
export const WORKBENCH_ERROR_CODES = [
  'INVALID_INPUT',
  'DIRECTORY_ALREADY_BOUND',
  'PROJECT_NOT_FOUND',
  'PROJECT_NAME_CONFLICT',
  'SUMMARY_MISSING',
  'SUMMARY_INVALID',
  'SUMMARY_CHANGED',
  'SHEET_GENERATION_FAILED',
  'SHEET_GENERATOR_UNAVAILABLE',
  'JOB_NOT_FOUND',
  'EXPORT_CONFLICT',
  'FILE_NOT_REGISTERED',
  'FILE_OPEN_UNAVAILABLE',
  'BACKEND_UNAVAILABLE',
  'STORAGE_CORRUPT',
  'INTERNAL_ERROR',
] as const

export type WorkbenchErrorCode = (typeof WORKBENCH_ERROR_CODES)[number]

export const DEFAULT_ERROR_MESSAGES: Record<WorkbenchErrorCode, string> = {
  INVALID_INPUT: '输入无效，请检查后重试。',
  DIRECTORY_ALREADY_BOUND: '该目录已绑定到另一个工程，不能重复绑定。',
  PROJECT_NOT_FOUND: '找不到该工程。',
  PROJECT_NAME_CONFLICT: '已存在同名工程，请换一个名称。',
  SUMMARY_MISSING: '尚未找到简略表。',
  SUMMARY_INVALID: '简略表无效，无法读取所需数据。',
  SUMMARY_CHANGED: '简略表与先前内容不一致，请刷新后重新确认。',
  SHEET_GENERATION_FAILED: '计算书生成失败。',
  SHEET_GENERATOR_UNAVAILABLE: '没有可用的计算书生成器。',
  JOB_NOT_FOUND: '找不到该生成任务。',
  EXPORT_CONFLICT: '导出目录存在同名文件，已停止以免覆盖。',
  FILE_NOT_REGISTERED: '该文件未在工作台登记，不能从界面打开。',
  FILE_OPEN_UNAVAILABLE: '当前宿主不能打开这个本地文件。',
  BACKEND_UNAVAILABLE: '工作台后端服务尚未接入或暂时不可用。',
  STORAGE_CORRUPT: '工作台数据已损坏，无法安全读取；请查看诊断信息。',
  INTERNAL_ERROR: '工作台服务内部错误。',
}

export interface WorkbenchWireError {
  code: WorkbenchErrorCode
  message: string
  details?: JsonValue
}

export function isWorkbenchErrorCode(value: unknown): value is WorkbenchErrorCode {
  return typeof value === 'string' && (WORKBENCH_ERROR_CODES as readonly string[]).includes(value)
}

/** 业务错误类型：保留稳定 code、可读中文 message 和可选结构化 details。 */
export class WorkbenchError extends Error {
  readonly code: WorkbenchErrorCode
  readonly details?: JsonValue

  constructor(code: WorkbenchErrorCode, message?: string, details?: JsonValue, options?: ErrorOptions) {
    super(message?.trim() ? message : DEFAULT_ERROR_MESSAGES[code], options)
    this.name = 'WorkbenchError'
    this.code = code
    this.details = details
    Object.setPrototypeOf(this, new.target.prototype)
  }

  toWire(): WorkbenchWireError {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details }
  }
}

/** 跨 bundle 也可识别的 WorkbenchError 形状。 */
export interface WorkbenchErrorLike extends Error {
  code: WorkbenchErrorCode
  details?: JsonValue
}

export function isWorkbenchError(value: unknown): value is WorkbenchErrorLike {
  return (
    value instanceof Error &&
    isWorkbenchErrorCode((value as { code?: unknown }).code) &&
    typeof value.message === 'string' &&
    value.message.length > 0
  )
}

/** 仅把带稳定错误码的已知错误交给界面；未知异常不泄漏堆栈和宿主路径。 */
export function toWireError(error: unknown): WorkbenchWireError {
  if (isWorkbenchError(error)) {
    return error.details === undefined
      ? { code: error.code, message: error.message }
      : { code: error.code, message: error.message, details: error.details }
  }
  return { code: 'INTERNAL_ERROR', message: DEFAULT_ERROR_MESSAGES.INTERNAL_ERROR }
}

/** 从浏览器响应/宿主协议中还原成可 catch 的 WorkbenchError。 */
export function errorFromWire(wire: WorkbenchWireError): WorkbenchError {
  if (!isWorkbenchErrorCode(wire.code) || typeof wire.message !== 'string' || !wire.message) {
    return new WorkbenchError('INTERNAL_ERROR', '工作台返回了无法识别的错误信息。')
  }
  return new WorkbenchError(wire.code, wire.message, wire.details)
}
