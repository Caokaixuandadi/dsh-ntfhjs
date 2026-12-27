import type { WorkbenchApi } from '../../contracts/api.js';
export interface ParameterWorkbenchProps {
    api: WorkbenchApi;
    projectId: string;
}
/**
 * 项目页的参数录入区。它只经统一 WorkbenchApi 访问 Host；
 * 是否可导入、字段映射、校验和发布均由 Host 的核心模块决定，不在 UI 重复一套规则。
 */
export declare function ParameterWorkbench({ api, projectId }: ParameterWorkbenchProps): import("react").JSX.Element | null;
