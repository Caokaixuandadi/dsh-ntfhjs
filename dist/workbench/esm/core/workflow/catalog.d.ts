import type { StageId, StageStatus } from '../../contracts/types.js';
/**
 * 03 的唯一阶段数据源：顺序、界面说明、完成/卡住口径、真实技能映射和固定提示词正文。
 *
 * 提示词是人工维护的固定文案，不在请求时调用模型生成。这里只定义正文；
 * prompts.ts 负责代入项目上下文并拼上统一的回报口径。
 */
export interface WorkflowStageDefinition {
    readonly id: StageId;
    /** 从 1 开始，与契约 WORKBENCH_STAGE_IDS 的顺序一致。 */
    readonly order: number;
    readonly title: string;
    readonly summary: string;
    readonly completionCondition: string;
    readonly stuckGuidance: string;
    /** 基线技能目录中的真实技能名；阶段一只需要内置状态工具，因此为空。 */
    readonly skillIds: readonly string[];
    /** 为什么把这些现有技能/产物放在此阶段（供交接与 UI 说明使用，不拼入提示词）。 */
    readonly selectionBasis: string;
    /** 固定提示词正文。占位符由 prompts.ts 的受控上下文替换。 */
    readonly promptTemplate: string;
}
export declare const WORKFLOW_STAGES: readonly WorkflowStageDefinition[];
export declare const STAGE_STATUS_LABELS: Readonly<Record<StageStatus, string>>;
/** 通过契约中的稳定 ID 取阶段；不会接受任意字符串。 */
export declare function getWorkflowStage(stageId: StageId): WorkflowStageDefinition;
