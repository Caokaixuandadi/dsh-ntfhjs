import type { WorkbenchPageProps } from './page.js';
import { WorkbenchIcon, WorkbenchPage } from './page.js';
import { type DirectoryPickerContext } from './directory-picker.js';
/** main key 与 sidebar.panellist id 必须相同，侧栏点击才会选中这个原生主工作区。 */
export declare const WORKBENCH_PANEL_ID: "ntfhjs.workbench";
/** 依赖 owner 包先加载；DSH client 加载器也会根据 package.json 的 dsh.client.inject 排依赖。 */
export declare const inject: readonly ["slots", "layout"];
interface WorkbenchSlotContext extends DirectoryPickerContext {
    slots: {
        inject(slot: string, register: () => () => void): () => void;
        register(options: Record<string, unknown>, component: (props: any) => unknown): () => void;
    };
}
export declare function apply(ctx: WorkbenchSlotContext): void;
export { WorkbenchIcon, WorkbenchPage };
export { createWorkbenchClient } from './transport.js';
export type { WorkbenchPageProps };
export type { DirectoryPicker } from '../ui/directory-choice.js';
declare const _default: {
    apply: typeof apply;
    inject: readonly ["slots", "layout"];
};
export default _default;
