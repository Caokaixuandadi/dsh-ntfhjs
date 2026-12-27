/**
 * 把 DSH 的目录选择能力接给工作台组件。
 *
 * DSH desktop 在页面全局提供窄接口 `__DSH_DIRECTORY_PICKER__.pick()`；
 * 本机 Web 则由 `uiWorkspace.pickDirectory()` 走同一套 Host 原生目录选择器。
 * 远程浏览（backendKind === 'browse'）没有原生目录选择能力：此时不注册选择器，
 * 工作台的目录输入继续保留手动填写，绝不会退化成浏览或猜测路径。
 */
import type { DirectoryPicker } from '../ui/directory-choice.js';
export interface DshDirectoryPickerSources {
    /** desktop preload 暴露的 `__DSH_DIRECTORY_PICKER__`。 */
    desktop?: unknown;
    /** DSH client 的 `uiWorkspace` 服务。 */
    workspace?: unknown;
    /** `__DSH_DIRECTORY_PICKER_BACKEND__.kind`：'native' | 'browse'。 */
    backendKind?: unknown;
}
/**
 * 纯函数选择顺序：desktop 原生 preload 优先；否则在 backend 不是 browse 时用
 * uiWorkspace 的 Host 选择器。服务缺失、方法形状不对或 browse 模式返回 undefined。
 */
export declare function resolveDshDirectoryPicker(sources: DshDirectoryPickerSources): DirectoryPicker | undefined;
export declare function getDefaultDirectoryPicker(): DirectoryPicker | undefined;
export declare function subscribeDefaultDirectoryPicker(listener: () => void): () => void;
export declare function setDefaultDirectoryPicker(picker: DirectoryPicker | undefined): void;
interface PickerScope {
    get?: (name: string) => unknown;
    effect?: (fn: () => () => void, label?: string) => unknown;
    uiWorkspace?: unknown;
}
export interface DirectoryPickerContext {
    effect(fn: () => () => void, label?: string): unknown;
    get?: (name: string) => unknown;
    inject?: (deps: readonly string[], callback: (scope: PickerScope) => void) => unknown;
}
/**
 * 在 client 插件 apply 中调用：可选等待 DSH 的 `uiWorkspace` 服务，注册默认选择器。
 * 不把 uiWorkspace 加进本插件顶层的 inject（缺失时工作台其余部分仍应可用）。
 */
export declare function installDefaultDirectoryPicker(ctx: DirectoryPickerContext): void;
export {};
