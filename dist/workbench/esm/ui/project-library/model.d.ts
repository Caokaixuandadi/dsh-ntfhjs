/**
 * 06 项目库的纯函数：阶段显示、进度汇总、错误描述、输入校验、时间格式化。
 * 这里不依赖 React / DOM，方便单测，也方便 09 复用展示口径。
 */
import { type WorkbenchErrorCode } from '../../contracts/errors.js';
import { type ProgressView, type StageId, type StageStatus } from '../../contracts/types.js';
/** 阶段中文显示名（与 00 共享口径一致；后续如 03 提供权威标题，可由 09 统一替换本表）。 */
export declare const STAGE_LABELS: Record<StageId, string>;
/** 阶段状态的中文短标签。 */
export declare const STAGE_STATUS_LABELS: Record<StageStatus, string>;
export declare function stageLabel(stageId: string): string;
export declare function stageStatusLabel(status: StageStatus): string;
export interface ProgressSummary {
    /** 状态确为 completed 的阶段数（不猜测、不按序号推断）。 */
    completed: number;
    /** 契约固定的阶段总数（8）。 */
    total: number;
    /** 0–100 的整数，仅用于进度条宽度。 */
    percent: number;
    /** 契约返回值：第一个未完成阶段；全部完成时为 null。 */
    currentStageId: StageId | null;
    currentStageLabel: string | null;
    currentStatus: StageStatus | null;
    /** currentStageId === null 即契约口径的全部完成。 */
    allCompleted: boolean;
}
/**
 * 从 ProgressView 汇总卡片进度。
 * 只信任后端返回的 stages.status 与 currentStageId，绝不在前端推算“大概到第几步”。
 */
export declare function summarizeProgress(view: ProgressView): ProgressSummary;
export interface DescribedError {
    message: string;
    code: WorkbenchErrorCode | null;
}
/** 把任意抛出物转成可显示的中文说明；有契约错误码时一并保留。 */
export declare function describeError(error: unknown, fallback: string): DescribedError;
export interface NewProjectFieldErrors {
    name?: string;
    directory?: string;
    form?: string;
    code?: string;
}
/**
 * 后端创建失败 → 表单附近的字段级/表单级提示。
 * 人名、目录绑定错误保留后端原文；INVALID_INPUT 按原文关键词归位，其余进表单级提示。
 */
export declare function mapCreateError(error: unknown): NewProjectFieldErrors;
/** 目录是否呈绝对路径形式（不访问文件系统；比 mock 门面更严：残缺的 UNC 不接受）。 */
export declare function isAbsoluteDirectory(directory: string): boolean;
export type NewProjectValidation = {
    ok: true;
    value: {
        name: string;
        directory: string;
    };
} | {
    ok: false;
    errors: {
        name?: string;
        directory?: string;
    };
};
/** 新建表单的前端校验：只做“非空 + 绝对路径形式”，真实合法性由后端判定。 */
export declare function validateNewProjectForm(input: {
    name: string;
    directory: string;
}): NewProjectValidation;
/** 把 ISO 时间显示为本地“年/月/日 时:分”；解析不了时原样返回，不抛错。 */
export declare function formatDateTime(value: string | null | undefined): string;
export declare const MOCK_BADGE_TEXT = "\u6A21\u62DF\u6570\u636E\uFF08\u975E\u771F\u5B9E\u5DE5\u7A0B\uFF09";
/**
 * WorkbenchApi 契约里没有 notice 字段；mock 门面在运行时额外带 notice。
 * 这里安全读取：非 mock 模式不展示任何模拟提示。
 */
export declare function mockNoticeDetail(api: {
    readonly mode: 'live' | 'mock';
}): string;
