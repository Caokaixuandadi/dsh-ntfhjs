import { DEFAULT_ERROR_MESSAGES, WorkbenchError } from '../contracts/errors.js';
import { WORKBENCH_RPC_PATH } from '../contracts/protocol.js';
import { createWorkbenchRpcHandler } from './bridge.js';
import { disposeIntegratedWorkbench, ensureIntegratedWorkbench, } from './integration.js';
import { WorkbenchFileRegistry } from './registry.js';
const installations = new WeakMap();
/** 09 集成时按同一个宿主 ctx 取回当前底座（含 registerFile / setBackend）。 */
export function getInstalledWorkbenchHost(ctx) {
    return installations.get(ctx) ?? null;
}
export function installWorkbenchHost(ctx, options = {}) {
    if (!ctx || typeof ctx !== 'object')
        throw new TypeError('installWorkbenchHost 需要宿主 Context。');
    const existing = installations.get(ctx);
    if (existing)
        return existing;
    let webServer = options.webServer;
    if (!webServer) {
        // 直接读取 Cordis 根 Context 上未声明注入的服务会抛错；保留对
        // 普通对象/测试替身的兼容，同时不让真实宿主的异常逃出诊断边界。
        try {
            webServer = ctx.webServer;
        }
        catch {
            webServer = undefined;
        }
        if (!webServer && typeof ctx.get === 'function') {
            try {
                webServer = ctx.get('webServer');
            }
            catch {
                webServer = undefined;
            }
        }
    }
    if (!webServer || typeof webServer.register !== 'function') {
        throw new Error('[ntfhjs-workbench] 当前宿主没有 webServer，无法安装工作台路由。');
    }
    const logger = ctx.logger;
    const reportBackgroundError = (error) => {
        options.onError?.(error);
        try {
            logger?.warn?.('[ntfhjs-workbench] 工作台内部异常：%s', error instanceof Error ? (error.stack ?? error.message) : String(error));
        }
        catch {
            // 日志后端自身失败不能打断 RPC 应答。
        }
    };
    const resolveDesktopFiles = () => {
        try {
            const injected = options.getDesktopFiles?.();
            if (injected)
                return injected;
        }
        catch {
            // 注入作用域已经失效时继续尝试原 Context，仍取不到就返回 FILE_OPEN_UNAVAILABLE。
        }
        try {
            if (ctx.desktopFiles)
                return ctx.desktopFiles;
        }
        catch {
            // Cordis 插件 Context 上未声明注入的服务会抛错，交由 get 回退或空值。
        }
        if (typeof ctx.get === 'function') {
            try {
                return ctx.get('desktopFiles');
            }
            catch {
                return undefined;
            }
        }
        return undefined;
    };
    const registry = new WorkbenchFileRegistry();
    let backend = options.backend ?? null;
    let disposed = false;
    let removeDisposeListener;
    const handler = createWorkbenchRpcHandler({
        registry,
        getBackend: () => backend,
        getDesktopFiles: resolveDesktopFiles,
        onError: reportBackgroundError,
    });
    const removeRoute = webServer.register({
        kind: 'exact',
        path: WORKBENCH_RPC_PATH,
        handler,
        // 保持 WebServer 默认 auth:'required'；不在这里重复做凭据校验或放宽来源。
    });
    const installation = {
        rpcPath: WORKBENCH_RPC_PATH,
        registry,
        registerFile: (input) => registry.register(input),
        setBackend: (next) => {
            if (disposed)
                throw new WorkbenchError('BACKEND_UNAVAILABLE', DEFAULT_ERROR_MESSAGES.BACKEND_UNAVAILABLE);
            backend = next;
        },
        getBackend: () => backend,
        dispose: () => {
            if (disposed)
                return;
            disposed = true;
            installations.delete(ctx);
            try {
                removeRoute();
            }
            finally {
                registry.dispose();
                disposeIntegratedWorkbench(ctx);
                backend = null;
                const remove = removeDisposeListener;
                removeDisposeListener = undefined;
                if (typeof remove === 'function')
                    remove();
            }
        },
    };
    installations.set(ctx, installation);
    try {
        if (options.backend === undefined) {
            // 09 的装配层在 install 期间也能通过 getInstalledWorkbenchHost(ctx) 登记文件；
            // 报告工具先启动时复用同一缓存 bundle，这里补上真实登记簿回调。
            const bundle = ensureIntegratedWorkbench(ctx, options.integration);
            bundle.setRegisterFile((input) => installation.registerFile(input));
            backend = bundle.backend;
        }
        if (typeof ctx.on === 'function') {
            const off = ctx.on('dispose', () => installation.dispose());
            if (typeof off === 'function')
                removeDisposeListener = off;
        }
        return installation;
    }
    catch (error) {
        reportBackgroundError(error);
        installation.dispose();
        throw error;
    }
}
export * from './registry.js';
export * from './bridge.js';
export { integrateWorkbenchBackend, ensureIntegratedWorkbench, getIntegratedWorkbench, disposeIntegratedWorkbench, createIntegratedWorkbench, registerWorkbenchReportTool, } from './integration.js';
