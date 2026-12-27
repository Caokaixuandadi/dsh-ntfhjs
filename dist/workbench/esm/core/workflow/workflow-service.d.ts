import type { IsoDateTime, ProgressView, PromptView, StageId, StageSource, StageStatus } from '../../contracts/types.js';
import { type WorkflowProgressStore } from './progress-store.js';
export type WorkflowProjectRecord = Pick<import('../../contracts/types.js').ProjectRecord, 'id' | 'name' | 'directory'> & {
    createdAt?: IsoDateTime;
};
/** 工具/宿主回报只需要这些字段；verified 永远不接收调用方的值。 */
export interface WorkflowReportArtifactInput {
    path: string;
    label?: string;
}
/** ReportStageInput 可赋给本类型；这里把 verified 明确排除在业务输入之外。 */
export interface WorkflowStageReportInput {
    projectId: string;
    stageId: StageId;
    status: StageStatus;
    note?: string;
    artifacts?: WorkflowReportArtifactInput[];
    source: StageSource;
}
export interface WorkflowPromptInput {
    projectId: string;
    stageId: StageId;
}
export interface WorkflowServiceOptions {
    /** 02 项目库的查找边界，可同步或异步。找不到返回 undefined，或由实现抛出 PROJECT_NOT_FOUND。 */
    getProject: (projectId: string) => WorkflowProjectRecord | undefined | Promise<WorkflowProjectRecord | undefined>;
    /** 09 注入持久化实现；服务自己拥有每工程串行化。 */
    store: WorkflowProgressStore;
    /** 可注入时钟便于确定性测试；必须是返回有效 Date 的函数。 */
    now?: () => Date;
}
export interface WorkflowService {
    getProgress(projectId: string): Promise<ProgressView>;
    getPrompt(input: WorkflowPromptInput): Promise<PromptView>;
    reportStage(input: WorkflowStageReportInput): Promise<ProgressView>;
}
export declare function createWorkflowService(options: WorkflowServiceOptions): WorkflowService;
