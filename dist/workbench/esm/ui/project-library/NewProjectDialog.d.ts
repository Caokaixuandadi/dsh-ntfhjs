import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js';
export interface NewProjectDialogProps {
    /** 调 api.createProject 并处理后续（入列表/关闭弹窗/打开项目）；失败时 reject。 */
    onCreate: (input: CreateProjectInput) => Promise<ProjectRecord>;
    /** 取消（按钮、Esc、点遮罩）；仅在非提交中调用。 */
    onCancel: () => void;
}
export declare function NewProjectDialog({ onCreate, onCancel }: NewProjectDialogProps): import("react").JSX.Element;
