import type { WorkbenchApi } from '../../contracts/api.js';
import type { CopyPromptText } from './clipboard.js';
export interface WorkflowGuideProps {
    /** 工作台公共门面。组件只通过它读取项目、进度、提示词，并提交人工确认。 */
    api: WorkbenchApi;
    /** 当前查看的项目；父组件切换项目时，界面会丢弃旧项目未完成的请求结果。 */
    projectId: string;
    /** 可选的剪贴板窄接口，供宿主或测试注入；默认使用浏览器剪贴板。 */
    copyText?: CopyPromptText;
}
/**
 * 项目流程进度、当前阶段推荐提示词、其他阶段提示词与人工确认入口。
 * 组件不持有真实业务状态；完成与否始终以 WorkbenchApi 返回的进度为准。
 */
export declare function WorkflowGuide(props: WorkflowGuideProps): import("react").JSX.Element;
