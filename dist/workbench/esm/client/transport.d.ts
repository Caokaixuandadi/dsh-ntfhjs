import type { WorkbenchApi } from '../contracts/api.js';
export type WorkbenchFetch = (input: string, init?: RequestInit) => Promise<Response>;
export interface WorkbenchClientOptions {
    /** 默认使用 01 注册的同源精确 RPC 路径。 */
    rpcPath?: string;
    /** 测试时可注入；默认 window.fetch/globalThis.fetch。 */
    fetch?: WorkbenchFetch;
    timeoutMs?: number;
}
/**
 * 生产门面：通过同源 fetch 调用宿主 01 的 RPC 桥。
 * 它不带任何模拟回退；网络错误、非 JSON 响应和后端未接入都作为 WorkbenchError 抛给界面。
 */
export declare function createWorkbenchClient(options?: WorkbenchClientOptions): WorkbenchApi;
