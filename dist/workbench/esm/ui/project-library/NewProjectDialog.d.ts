import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js';
import type { DirectoryPicker } from '../directory-choice.js';
export interface NewProjectDialogProps {
    /** 调 api.createProject 并处理后续（入列表/关闭弹窗/打开项目）；失败时 reject。 */
    onCreate: (input: CreateProjectInput) => Promise<ProjectRecord>;
    /** 取消（按钮、Esc、点遮罩）；仅在非提交中调用。 */
    onCancel: () => void;
    /** 可选文件夹选择器；不传/为 null 时只显示手动绝对路径输入。 */
    pickDirectory?: DirectoryPicker | null;
}
export declare function NewProjectDialog({ onCreate, onCancel, pickDirectory }: NewProjectDialogProps): import("react").JSX.Element;
