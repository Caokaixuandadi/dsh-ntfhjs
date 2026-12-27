import type { IncomingMessage, ServerResponse } from 'node:http'
import { DEFAULT_ERROR_MESSAGES, WorkbenchError, isWorkbenchError, toWireError, type WorkbenchWireError } from '../contracts/errors.js'
import {
  WORKBENCH_API_METHODS,
  WORKBENCH_RPC_PATH,
  isWorkbenchApiMethod,
  type WorkbenchApiMethod,
  type WorkbenchRpcResponse,
} from '../contracts/protocol.js'
import type { WorkbenchDataBackend } from '../contracts/api.js'
import type { DesktopFilesLike, WorkbenchFileRegistry } from './registry.js'

/** 请求体上限：工作台 RPC 只传选择和 id，不传文件内容。 */
export const WORKBENCH_RPC_BODY_LIMIT = 256 * 1024

export interface WorkbenchRpcOptions {
  registry: WorkbenchFileRegistry
  getBackend: () => WorkbenchDataBackend | null | undefined
  getDesktopFiles: () => DesktopFilesLike | undefined
  /** 只用于宿主日志；未知异常不会把堆栈/原始路径返回浏览器。 */
  onError?: (error: unknown) => void
}

const ARITY: Record<WorkbenchApiMethod, number> = {
  listProjects: 0,
  createProject: 1,
  getProject: 1,
  getProgress: 1,
  getPrompt: 2,
  reportStage: 1,
  getSummary: 1,
  getRoomSheetStates: 3,
  startRoomSheets: 1,
  getRoomSheetJob: 1,
  exportRoomSheets: 1,
  getParameterForms: 1,
  getParameterForm: 2,
  importParameterWorkbook: 2,
  saveParameterDraft: 3,
  discardParameterDraft: 2,
  publishParameterForm: 3,
  openFile: 1,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function needString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new WorkbenchError('INVALID_INPUT', `${label}必须是文本。`)
  return value
}

function needObject(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new WorkbenchError('INVALID_INPUT', `${label}格式无效。`)
  return value
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      fn()
    }
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > WORKBENCH_RPC_BODY_LIMIT) {
        finish(() => reject(new WorkbenchError('INVALID_INPUT', '请求内容过大，工作台只接受简短的选择与标识。')))
        return
      }
      chunks.push(buffer)
    })
    req.on('end', () => finish(() => resolve(Buffer.concat(chunks))))
    req.on('error', (error) => finish(() => reject(new WorkbenchError('INVALID_INPUT', '请求读取失败。', undefined, { cause: error }))))
    req.on('aborted', () => finish(() => reject(new WorkbenchError('INVALID_INPUT', '请求已中断。'))))
  })
}

function serialize(payload: WorkbenchRpcResponse): string {
  return JSON.stringify(payload)
}

function sendRpcError(res: ServerResponse, status: number, error: WorkbenchWireError): void {
  sendSerialized(res, status, serialize({ ok: false, error }))
}

function sendSerialized(res: ServerResponse, status: number, serialized: string): void {
  if (res.writableEnded) return
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.end(serialized)
}

/**
 * 精确路由的 handler。冻结的错误状态口径：
 * - 成功的 RPC：HTTP 200 + {ok:true,value}；
 * - 已知错误（WorkbenchError，含业务错误、桥校验错误与 BACKEND_UNAVAILABLE）：HTTP 400 + {ok:false,error}；
 * - 未知异常：HTTP 500 + {ok:false,error}（INTERNAL_ERROR，不回传原始异常）；
 * - 非 POST：HTTP 405 + 同一错误信封，并带 Allow: POST。
 * 浏览器传输只按统一 JSON 信封解析，不依赖 HTTP 状态码。
 * 该路由不显式设置 auth：WebServer 默认 required，由 DSH Connection 执行来源和凭据准入。
 */
export function createWorkbenchRpcHandler(options: WorkbenchRpcOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST')
        sendRpcError(res, 405, new WorkbenchError('INVALID_INPUT', '工作台 RPC 只支持 POST 请求。').toWire())
        return
      }
      const raw = await readBody(req)
      if (raw.length === 0) throw new WorkbenchError('INVALID_INPUT', '请求体为空。')
      let parsed: unknown
      try {
        parsed = JSON.parse(raw.toString('utf8'))
      } catch {
        throw new WorkbenchError('INVALID_INPUT', '请求体不是有效 JSON。')
      }
      if (!isRecord(parsed)) throw new WorkbenchError('INVALID_INPUT', '请求体必须是对象。')
      if (!isWorkbenchApiMethod(parsed.method)) {
        throw new WorkbenchError('INVALID_INPUT', '未知的工作台方法。', { method: typeof parsed.method === 'string' ? parsed.method.slice(0, 80) : null })
      }
      const method = parsed.method
      if (!Array.isArray(parsed.params)) throw new WorkbenchError('INVALID_INPUT', 'RPC 参数必须是数组。')
      if (parsed.params.length !== ARITY[method]) {
        throw new WorkbenchError('INVALID_INPUT', `方法 ${method} 需要 ${ARITY[method]} 个参数。`)
      }
      const value = await dispatch(options, method, parsed.params)
      sendSerialized(res, 200, serialize({ ok: true, value }))
    } catch (error) {
      if (!(error instanceof WorkbenchError)) options.onError?.(error)
      const status = error instanceof WorkbenchError ? 400 : 500
      sendRpcError(res, status, toWireError(error))
    }
  }
}

async function dispatch(
  options: WorkbenchRpcOptions,
  method: WorkbenchApiMethod,
  params: unknown[],
): Promise<unknown> {
  if (method === 'openFile') {
    const input = needObject(params[0], '打开文件参数')
    return options.registry.openWith(options.getDesktopFiles(), input as unknown as Parameters<WorkbenchFileRegistry['openWith']>[1])
  }

  // 在调用后端之前固定参数形状；业务层仍负责更细的校验（房间、阶段、指纹等）。
  switch (method) {
    case 'listProjects':
      break
    case 'getProject':
    case 'getProgress':
    case 'getSummary':
    case 'getRoomSheetJob':
    case 'getParameterForms':
      needString(params[0], '工程标识/任务标识')
      break
    case 'getPrompt':
      needString(params[0], '工程标识')
      needString(params[1], '阶段标识')
      break
    case 'createProject':
      needObject(params[0], '新建工程参数')
      break
    case 'reportStage': {
      const input = needObject(params[0], '阶段进展参数')
      if (input.source !== 'user') {
        throw new WorkbenchError('INVALID_INPUT', '界面只能提交用户手工确认，不能声明 Agent 来源。')
      }
      // 安全边界：不信任浏览器对来源或核实状态的任何声明。重建提交对象，只转交契约字段；
      // 用户确认永远记为 source:'user'，每个产物永远记为 verified:false。
      // 后端仍应独立校验，但不能依赖浏览器主动把 verified 改成 false。
      let artifacts: Array<Record<string, unknown>> | undefined
      if (input.artifacts !== undefined) {
        if (!Array.isArray(input.artifacts)) {
          throw new WorkbenchError('INVALID_INPUT', '产物列表必须是数组。')
        }
        artifacts = input.artifacts.map((raw) => {
          if (!isRecord(raw)) throw new WorkbenchError('INVALID_INPUT', '产物条目格式无效。')
          return {
            path: raw.path,
            ...(raw.label !== undefined ? { label: raw.label } : {}),
            verified: false,
          }
        })
      }
      params[0] = {
        projectId: input.projectId,
        stageId: input.stageId,
        status: input.status,
        ...(input.note !== undefined ? { note: input.note } : {}),
        ...(artifacts !== undefined ? { artifacts } : {}),
        source: 'user',
      }
      break
    }
    case 'getRoomSheetStates':
      needString(params[0], '工程标识')
      if (!Array.isArray(params[1]) || params[1].some((id) => typeof id !== 'string')) {
        throw new WorkbenchError('INVALID_INPUT', '房间标识列表格式无效。')
      }
      needString(params[2], '简略表指纹')
      break
    case 'getParameterForm':
    case 'importParameterWorkbook':
    case 'discardParameterDraft':
      needString(params[0], '工程标识')
      if (params[1] !== 'enclosure' && params[1] !== 'heat') throw new WorkbenchError('INVALID_INPUT', '参数录入表类型必须是 enclosure 或 heat。')
      break
    case 'saveParameterDraft':
    case 'publishParameterForm':
      needString(params[0], '工程标识')
      if (params[1] !== 'enclosure' && params[1] !== 'heat') throw new WorkbenchError('INVALID_INPUT', '参数录入表类型必须是 enclosure 或 heat。')
      needObject(params[2], method === 'saveParameterDraft' ? '草稿参数' : '发布参数')
      break
    case 'startRoomSheets':
    case 'exportRoomSheets':
      needObject(params[0], '房间计算书参数')
      break
  }

  const backend = options.getBackend()
  if (!backend) {
    throw new WorkbenchError('BACKEND_UNAVAILABLE', DEFAULT_ERROR_MESSAGES.BACKEND_UNAVAILABLE)
  }
  const target = backend[method] as ((...args: unknown[]) => unknown) | undefined
  if (typeof target !== 'function') {
    throw new WorkbenchError('BACKEND_UNAVAILABLE', `工作台后端尚未完整接入：缺少 ${method}。`)
  }
  return target.apply(backend, params)
}

export function isKnownRpcMethod(method: unknown): method is WorkbenchApiMethod {
  return isWorkbenchApiMethod(method) && Object.prototype.hasOwnProperty.call(ARITY, method)
}

export const WORKBENCH_ROUTE = {
  kind: 'exact' as const,
  path: WORKBENCH_RPC_PATH,
}

export const WORKBENCH_METHODS = WORKBENCH_API_METHODS

/** 保留给宿主集成方的结构化错误探测。 */
export function isKnownWorkbenchError(error: unknown): boolean {
  return isWorkbenchError(error)
}
