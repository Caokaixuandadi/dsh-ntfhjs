import type { ArtifactRef, JsonValue, StageId, StageStatus } from '../../contracts/types.js';
import type { WorkflowService } from './workflow-service.js';
/** tools.register 的返回值是取消注册的函数。这里只依赖这条运行时结构，不把 03 绑定到 DSH 源码包。 */
export interface WorkflowReportToolsRegistry {
    register(definition: WorkflowReportToolDefinition): () => void;
}
export interface WorkflowReportToolLogger {
    warn(message: string, error?: unknown): void;
}
export interface RegisterWorkflowReportToolOptions {
    /** 已拿到注册表的宿主/测试可直接注入；常规宿主使用 ctx.inject 自动解析。 */
    tools?: WorkflowReportToolsRegistry;
    logger?: WorkflowReportToolLogger;
    /** 注册或解析失败时通知宿主；回调本身抛错会被隔离。 */
    onError?: (error: unknown) => void;
}
/**
 * Cordis 风格宿主的最小结构。root index.js 已验证的用法是：
 * ctx.inject(['tools'], scoped => scoped.effect(() => scoped.tools.register(definition)))。
 */
export interface WorkflowReportToolHostContext {
    inject?: (names: readonly string[], callback: (scope: unknown) => unknown) => unknown;
    effect?: (callback: () => void | (() => void)) => unknown;
    get?: (name: string) => unknown;
    [key: string]: unknown;
}
export interface WorkflowReportToolSuccess {
    ok: true;
    text: string;
    projectId: string;
    stageId: StageId;
    status: StageStatus;
    source: 'agent';
    note: string;
    artifacts: ArtifactRef[];
    updatedAt: string;
    currentStageId: StageId | '';
    allCompleted: boolean;
}
export interface WorkflowReportToolDefinition {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    output: {
        schema: Record<string, unknown>;
        render(args: unknown, value: JsonValue): Array<{
            type: 'text';
            text: string;
        }>;
    };
    execute(args: unknown, exec?: unknown): Promise<WorkflowReportToolSuccess>;
}
/**
 * 生成一个普通 DSH ToolDefinition：只有 execute 通过 service.reportStage 落盘，
 * 调用方永远无法用参数指定 source:'user' 或 verified:true 来冒充宿主核验。
 */
export declare function createWorkflowReportToolDefinition(service: WorkflowService): WorkflowReportToolDefinition;
/**
 * 在插件 apply 的根上下文调用。优先使用与 root index.js 相同的 inject/effect 作用域注册；
 * tools 尚未提供时记录警告而不让工作台整体崩溃，等工具服务可用后再注册。
 */
export declare function registerWorkflowReportTool(ctx: WorkflowReportToolHostContext, service: WorkflowService, options?: RegisterWorkflowReportToolOptions): void;
