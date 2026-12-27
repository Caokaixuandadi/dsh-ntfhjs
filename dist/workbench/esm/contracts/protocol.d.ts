import type { WorkbenchWireError } from './errors.js';
/** 01 的宿主路由与同源浏览器传输共用的精确路径。 */
export declare const WORKBENCH_RPC_PATH = "/__ntfhjs/workbench/rpc";
export declare const WORKBENCH_API_METHODS: readonly ["listProjects", "createProject", "getProject", "getProgress", "getPrompt", "reportStage", "getSummary", "getRoomSheetStates", "startRoomSheets", "getRoomSheetJob", "exportRoomSheets", "getParameterForms", "getParameterForm", "importParameterWorkbook", "saveParameterDraft", "discardParameterDraft", "publishParameterForm", "openFile"];
export type WorkbenchApiMethod = (typeof WORKBENCH_API_METHODS)[number];
export interface WorkbenchRpcRequest {
    method: WorkbenchApiMethod;
    params: unknown[];
}
export type WorkbenchRpcResponse = {
    ok: true;
    value: unknown;
} | {
    ok: false;
    error: WorkbenchWireError;
};
export declare function isWorkbenchApiMethod(value: unknown): value is WorkbenchApiMethod;
