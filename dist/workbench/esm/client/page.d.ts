import type { WorkbenchApi } from '../contracts/api.js';
/** 左侧栏图标也使用同一个线稿，保证深浅主题都随 currentColor 变化。 */
export declare function WorkbenchIcon({ size }: {
    size?: number;
    active?: boolean;
}): import("react").JSX.Element;
export interface WorkbenchPageProps {
    /** 默认就是生产传输门面；只有测试/开发预览才会显式传入模拟适配器。 */
    api?: WorkbenchApi;
}
/**
 * 原生主工作区占位页：只确认底座挂载与连接状态。
 * 工程列表、阶段、简略表和计算书界面由 06–08 通过 WorkbenchApi 接入。
 */
export declare function WorkbenchPage({ api }?: WorkbenchPageProps): import("react").JSX.Element;
export default WorkbenchPage;
