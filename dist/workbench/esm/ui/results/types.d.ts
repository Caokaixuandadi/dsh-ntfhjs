import type { ExportResult, RoomSheetState, SheetJob, SheetJobStatus, SummarySource, SummaryTable } from '../../contracts/index.js';
/** 界面可读的错误信息：message 永远来自真实错误（含后端给出的原因）。 */
export interface UiError {
    message: string;
    code?: string;
}
/** 语义色名；实际颜色由 theme.ts 提供，随深浅主题变化。 */
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
/** 简略表读取状态。ready 时才渲染表格，其余状态绝不拿空表冒充已产出。 */
export type SummaryPhase = {
    phase: 'loading';
} | {
    phase: 'failed';
    error: UiError;
} | {
    phase: 'missing';
    reason: string | null;
} | {
    phase: 'invalid';
    reason: string;
    source?: SummarySource;
} | {
    phase: 'ready';
    table: SummaryTable;
};
/** 房间计算书现状（getRoomSheetStates 的结果）。 */
export type SheetStatesPhase = {
    phase: 'idle';
} | {
    phase: 'loading';
} | {
    phase: 'failed';
    error: UiError;
} | {
    phase: 'ready';
    byRoom: ReadonlyMap<string, RoomSheetState>;
    fingerprint: string;
};
/**
 * 生成任务的界面状态。
 * - starting：已点击生成、正在等待 startRoomSheets 返回 jobId；
 * - start_failed：startRoomSheets 调用失败或未返回有效 jobId，未创建任何可查询的任务；
 * - running / completed / completed_with_errors / failed：getRoomSheetJob 返回的真实状态；
 * - poll_error：拉取任务状态失败（任务可能仍在后台运行），可重试查询。
 */
export type JobUiStatus = SheetJobStatus | 'starting' | 'start_failed' | 'poll_error';
export interface JobState {
    /** 启动请求尚未返回时为空字符串。 */
    jobId: string;
    status: JobUiStatus;
    job: SheetJob | null;
    error: UiError | null;
    summaryFingerprint: string;
}
/** 导出请求状态；phase 与真实结果一一对应。 */
export type ExportPhase = {
    phase: 'idle';
} | {
    phase: 'exporting';
} | {
    phase: 'done';
    result: ExportResult;
} | {
    phase: 'failed';
    error: UiError;
    destination?: boolean;
};
/** 打开文件后的反馈（成功或真实错误）。 */
export interface OpenFeedback {
    tone: 'success' | 'danger';
    message: string;
    code?: string;
}
export interface BadgeDisplay {
    label: string;
    tone: Tone;
    detail?: string;
}
