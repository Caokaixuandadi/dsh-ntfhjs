import type { WorkbenchApi } from '../../contracts/api.js';
import type { DirectoryPicker } from '../directory-choice.js';
export interface ProjectLibraryProps {
    api: WorkbenchApi;
    /** 打开项目（进入项目详情路由/视图）。点卡片、点“打开项目”或新建成功后调用。 */
    onOpenProject?: (projectId: string) => void;
    className?: string;
    /** 可选的文件夹选择器；不传/为 null 时新建弹窗只保留绝对路径手动输入。 */
    pickDirectory?: DirectoryPicker | null;
}
export declare function ProjectLibrary({ api, onOpenProject, className, pickDirectory }: ProjectLibraryProps): import("react").JSX.Element;
export default ProjectLibrary;
