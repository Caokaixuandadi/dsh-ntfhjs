import type { WorkbenchApi } from '../../contracts/api.js';
import type { ParameterFormDetail } from '../../contracts/types.js';
export interface ParameterFormEditorProps {
    api: WorkbenchApi;
    projectId: string;
    initialDetail: ParameterFormDetail;
    onDetailChanged: (detail: ParameterFormDetail) => void;
    onClose?: () => void;
}
/**
 * 一张表第一页的编辑区：左侧是真实活动房间，右侧按模板字段的业务分组逐房间填写。
 * 输入先进入本组件的待保存队列，经防抖调用 Host 草稿接口；此组件绝不读写 Excel。
 */
export declare function ParameterFormEditor({ api, projectId, initialDetail, onDetailChanged, onClose }: ParameterFormEditorProps): import("react").JSX.Element;
