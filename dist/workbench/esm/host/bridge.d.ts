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
 * 精确路由的 handler。业务错误统一使用 HTTP 200 + {ok:false,error}，
 * 让浏览器能稳定拿到 code/message；请求格式本身错误才使用 400/405。
 * 该路由不显式设置 auth：WebServer 默认 required，由 DSH Connection 执行来源和凭据准入。
 */
export declare function createWorkbenchRpcHandler(options: WorkbenchRpcOptions): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
export declare function isKnownRpcMethod(method: unknown): method is WorkbenchApiMethod;
export declare const WORKBENCH_ROUTE: {
    kind: "exact";
    path: string;
};
export declare const WORKBENCH_METHODS: readonly ["listProjects", "createProject", "getProject", "getProgress", "getPrompt", "reportStage", "getSummary", "getRoomSheetStates", "startRoomSheets", "getRoomSheetJob", "exportRoomSheets", "openFile"];
/** 保留给宿主集成方的结构化错误探测。 */
export declare function isKnownWorkbenchError(error: unknown): boolean;
