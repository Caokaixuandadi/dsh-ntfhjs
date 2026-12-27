import type { JsonValue } from './types.js';
/**
 * 跨 Host → 浏览器传输的稳定错误码。
 * 每个码只表达一类可由界面识别的失败；细节放在 details.message/reason 等字段中。
 */
export declare const WORKBENCH_ERROR_CODES: readonly ["INVALID_INPUT", "DIRECTORY_ALREADY_BOUND", "PROJECT_NOT_FOUND", "PROJECT_NAME_CONFLICT", "SUMMARY_MISSING", "SUMMARY_INVALID", "SUMMARY_CHANGED", "SHEET_GENERATION_FAILED", "SHEET_GENERATOR_UNAVAILABLE", "JOB_NOT_FOUND", "EXPORT_CONFLICT", "FILE_NOT_REGISTERED", "FILE_OPEN_UNAVAILABLE", "BACKEND_UNAVAILABLE", "STORAGE_CORRUPT", "INTERNAL_ERROR"];
export type WorkbenchErrorCode = (typeof WORKBENCH_ERROR_CODES)[number];
export declare const DEFAULT_ERROR_MESSAGES: Record<WorkbenchErrorCode, string>;
export interface WorkbenchWireError {
    code: WorkbenchErrorCode;
    message: string;
    details?: JsonValue;
}
export declare function isWorkbenchErrorCode(value: unknown): value is WorkbenchErrorCode;
/** 业务错误类型：保留稳定 code、可读中文 message 和可选结构化 details。 */
export declare class WorkbenchError extends Error {
    readonly code: WorkbenchErrorCode;
    readonly details?: JsonValue;
    constructor(code: WorkbenchErrorCode, message?: string, details?: JsonValue, options?: ErrorOptions);
    toWire(): WorkbenchWireError;
}
/** 跨 bundle 也可识别的 WorkbenchError 形状。 */
export interface WorkbenchErrorLike extends Error {
    code: WorkbenchErrorCode;
    details?: JsonValue;
}
export declare function isWorkbenchError(value: unknown): value is WorkbenchErrorLike;
/** 仅把带稳定错误码的已知错误交给界面；未知异常不泄漏堆栈和宿主路径。 */
export declare function toWireError(error: unknown): WorkbenchWireError;
/** 从浏览器响应/宿主协议中还原成可 catch 的 WorkbenchError。 */
export declare function errorFromWire(wire: WorkbenchWireError): WorkbenchError;
