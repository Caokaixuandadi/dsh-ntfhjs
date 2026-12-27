import type { IncomingMessage, ServerResponse } from 'node:http';
import { type WorkbenchApiMethod } from '../contracts/protocol.js';
import type { WorkbenchDataBackend } from '../contracts/api.js';
import type { DesktopFilesLike, WorkbenchFileRegistry } from './registry.js';
/** 请求体上限：工作台 RPC 只传选择和 id，不传文件内容。 */
export declare const WORKBENCH_RPC_BODY_LIMIT: number;
export interface WorkbenchRpcOptions {
    registry: WorkbenchFileRegistry;
    getBackend: () => WorkbenchDataBackend | null | undefined;
    getDesktopFiles: () => DesktopFilesLike | undefined;
    /** 只用于宿主日志；未知异常不会把堆栈/原始路径返回浏览器。 */
    onError?: (error: unknown) => void;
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
export declare function createWorkbenchRpcHandler(options: WorkbenchRpcOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
export declare function isKnownRpcMethod(method: unknown): method is WorkbenchApiMethod;
export declare const WORKBENCH_ROUTE: {
    kind: "exact";
    path: string;
};
export declare const WORKBENCH_METHODS: readonly ["listProjects", "createProject", "getProject", "getProgress", "getPrompt", "reportStage", "getSummary", "getRoomSheetStates", "startRoomSheets", "getRoomSheetJob", "exportRoomSheets", "getParameterForms", "getParameterForm", "importParameterWorkbook", "saveParameterDraft", "discardParameterDraft", "publishParameterForm", "openFile"];
/** 保留给宿主集成方的结构化错误探测。 */
export declare function isKnownWorkbenchError(error: unknown): boolean;
