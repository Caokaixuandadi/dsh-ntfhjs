import type { WorkbenchApi } from '../../contracts/api.js';
export interface ProjectLibraryProps {
    api: WorkbenchApi;
    /** 打开项目（进入项目详情路由/视图）。点卡片、点“打开项目”或新建成功后调用。 */
    onOpenProject?: (projectId: string) => void;
    className?: string;
}
export declare function ProjectLibrary({ api, onOpenProject, className }: ProjectLibraryProps): import("react").JSX.Element;
export default ProjectLibrary;
