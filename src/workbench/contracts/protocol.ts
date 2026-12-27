import type { WorkbenchApi } from './api.js'
import type { WorkbenchWireError } from './errors.js'

/** 01 的宿主路由与同源浏览器传输共用的精确路径。 */
export const WORKBENCH_RPC_PATH = '/__ntfhjs/workbench/rpc'

export const WORKBENCH_API_METHODS = [
  'listProjects',
  'createProject',
  'getProject',
  'getProgress',
  'getPrompt',
  'reportStage',
  'getSummary',
  'getRoomSheetStates',
  'startRoomSheets',
  'getRoomSheetJob',
  'exportRoomSheets',
  'getParameterForms',
  'getParameterForm',
  'importParameterWorkbook',
  'saveParameterDraft',
  'discardParameterDraft',
  'publishParameterForm',
  'openFile',
] as const satisfies readonly (keyof WorkbenchApi)[]

export type WorkbenchApiMethod = (typeof WORKBENCH_API_METHODS)[number]

export interface WorkbenchRpcRequest {
  method: WorkbenchApiMethod
  params: unknown[]
}

export type WorkbenchRpcResponse =
  | { ok: true; value: unknown }
  | { ok: false; error: WorkbenchWireError }

export function isWorkbenchApiMethod(value: unknown): value is WorkbenchApiMethod {
  return typeof value === 'string' && (WORKBENCH_API_METHODS as readonly string[]).includes(value)
}
