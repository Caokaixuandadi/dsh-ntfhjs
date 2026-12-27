import type { WorkbenchDataBackend } from '../contracts/api.js';
import { type WorkbenchIntegrationOptions } from './integration.js';
import { WorkbenchFileRegistry, type DesktopFilesLike, type WorkbenchFileRegistration } from './registry.js';
export interface HostLoggerLike {
    warn?(message: string, ...args: unknown[]): void;
}
export interface HostWebServerLike {
    register(route: {
        kind: 'exact' | 'prefix';
        path: string;
        handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void | Promise<void>;
        auth?: 'anonymous' | 'required' | 'deny';
    }): () => void;
}
/** 只用结构类型描述宿主 Context，避免把 01 的构建绑定到某一份 DSH 安装路径。 */
export interface HostContextLike {
    webServer?: HostWebServerLike;
    desktopFiles?: DesktopFilesLike;
    logger?: HostLoggerLike;
    get?(name: string): unknown;
    on?(event: string, listener: (...args: any[]) => void): unknown;
}
export interface InstallWorkbenchHostOptions {
    /** 测试/自定义装配可显式覆盖；未给出时调用 integration.ts。 */
    backend?: WorkbenchDataBackend | null;
    onError?: (error: unknown) => void;
    /**
     * 由插件入口通过 `ctx.inject(['webServer'], ...)` 解析后传入。
     * Cordis 的根插件 Context 不允许直接读取未声明的服务，所以不能只依赖 `ctx.webServer`。
     */
    webServer?: HostWebServerLike;
    /** 从注入作用域按次读取官方 DesktopFiles 服务；未给出时回退到 ctx 的 get/property。 */
    getDesktopFiles?: () => DesktopFilesLike | undefined;
    /** 09 真实业务层的路径/解释器配置（来自根插件 config 与 makeLogger）。 */
    integration?: WorkbenchIntegrationOptions;
}
export interface WorkbenchHostInstallation {
    readonly rpcPath: string;
    /** 可信宿主模块用它登记可打开产物；浏览器没有任何改写登记簿的 RPC。 */
    readonly registry: WorkbenchFileRegistry;
    registerFile(input: WorkbenchFileRegistration): () => void;
    setBackend(backend: WorkbenchDataBackend | null): void;
    getBackend(): WorkbenchDataBackend | null;
    dispose(): void;
}
/** 09 集成时按同一个宿主 ctx 取回当前底座（含 registerFile / setBackend）。 */
export declare function getInstalledWorkbenchHost(ctx: object): WorkbenchHostInstallation | null;
export declare function installWorkbenchHost(ctx: HostContextLike, options?: InstallWorkbenchHostOptions): WorkbenchHostInstallation;
export * from './registry.js';
export * from './bridge.js';
export { integrateWorkbenchBackend, ensureIntegratedWorkbench, getIntegratedWorkbench, disposeIntegratedWorkbench, createIntegratedWorkbench, registerWorkbenchReportTool, } from './integration.js';
export type { WorkbenchIntegrationLogger, WorkbenchIntegrationOptions, WorkbenchSheetOverrides, IntegratedWorkbench, } from './integration.js';
