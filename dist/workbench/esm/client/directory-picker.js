function nonEmptyPath(value) {
    return typeof value === 'string' && value.trim() !== '' ? value : null;
}
/**
 * 纯函数选择顺序：desktop 原生 preload 优先；否则在 backend 不是 browse 时用
 * uiWorkspace 的 Host 选择器。服务缺失、方法形状不对或 browse 模式返回 undefined。
 */
export function resolveDshDirectoryPicker(sources) {
    const desktop = sources.desktop;
    if (desktop && typeof desktop === 'object' && typeof desktop.pick === 'function') {
        const pick = desktop.pick.bind(desktop);
        return async () => nonEmptyPath(await pick());
    }
    if (sources.backendKind === 'browse')
        return undefined;
    const workspace = sources.workspace;
    if (workspace && typeof workspace === 'object' && typeof workspace.pickDirectory === 'function') {
        const pick = workspace.pickDirectory.bind(workspace);
        return async () => nonEmptyPath(await pick());
    }
    return undefined;
}
// ---- 工作台页面可订阅的默认目录选择器 ----
// 选择器由 client 插件在 uiWorkspace 就绪时注入；页面通过 useSyncExternalStore
// 读取它。这样即使用户先打开工作台、DSH 的目录服务稍后才激活，目录选择按钮也会
// 在真实可用时自动出现；服务卸载/插件卸载时按钮随之隐藏，不保留失效入口。
let defaultPicker;
const listeners = new Set();
export function getDefaultDirectoryPicker() {
    return defaultPicker;
}
export function subscribeDefaultDirectoryPicker(listener) {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
export function setDefaultDirectoryPicker(picker) {
    if (picker === defaultPicker)
        return;
    defaultPicker = picker;
    for (const listener of [...listeners])
        listener();
}
function clearDefaultDirectoryPicker(picker) {
    if (defaultPicker === picker)
        setDefaultDirectoryPicker(undefined);
}
function pickerSources(workspace) {
    const host = globalThis;
    const advertisement = host.__DSH_DIRECTORY_PICKER_BACKEND__;
    return {
        desktop: host.__DSH_DIRECTORY_PICKER__,
        workspace,
        backendKind: advertisement && typeof advertisement === 'object' ? advertisement.kind : undefined,
    };
}
/**
 * 在 client 插件 apply 中调用：可选等待 DSH 的 `uiWorkspace` 服务，注册默认选择器。
 * 不把 uiWorkspace 加进本插件顶层的 inject（缺失时工作台其余部分仍应可用）。
 */
export function installDefaultDirectoryPicker(ctx) {
    const register = (scope, workspace, useOuterEffect) => {
        const effect = useOuterEffect ? ctx.effect : (scope.effect?.bind(scope) ?? ctx.effect);
        effect(() => {
            const picker = resolveDshDirectoryPicker(pickerSources(workspace));
            if (!picker)
                return () => { };
            setDefaultDirectoryPicker(picker);
            return () => clearDefaultDirectoryPicker(picker);
        }, 'dsh-ntfhjs: workbench directory picker');
    };
    if (typeof ctx.inject === 'function') {
        ctx.inject(['uiWorkspace'], (scope) => {
            const workspace = scope && typeof scope.get === 'function' ? scope.get('uiWorkspace') : scope?.uiWorkspace;
            register(scope ?? {}, workspace, false);
        });
        return;
    }
    // 兼容不提供 ctx.inject 的宿主/测试桩：只读取已经就绪的服务，不强制依赖。
    const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined;
    if (workspace !== undefined)
        register({}, workspace, true);
}
