/**
 * 工作台共享类型（任务包 00《共享接口约定》的可执行版本）。
 *
 * 本文件只描述边界数据，不包含任何业务计算、读写实现或界面状态。
 * 02–08 只能通过这里导出的类型以及 WorkbenchApi 交互。
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | {
    [key: string]: JsonValue;
};
/** ISO-8601 时间字符串。 */
export type IsoDateTime = string;
export declare const WORKBENCH_STAGE_IDS: readonly ["project_prep", "drawing_basics", "room_selection", "envelope_params", "envelope_compliance", "internal_gains", "room_loads", "summary_books"];
export type StageId = (typeof WORKBENCH_STAGE_IDS)[number];
export declare const WORKBENCH_STAGE_STATUSES: readonly ["not_started", "in_progress", "waiting_user", "completed", "blocked"];
export type StageStatus = (typeof WORKBENCH_STAGE_STATUSES)[number];
/** 区分 Agent 已核实的产物与用户手工确认。 */
export type StageSource = 'agent' | 'user';
/** 产物引用。verified 只能由宿主在核实文件真实存在后写入。 */
export interface ArtifactRef {
    path: string;
    label?: string;
    verified: boolean;
}
export interface ProjectRecord {
    /** 宿主生成的稳定、不透明标识。 */
    id: string;
    name: string;
    /** 已绑定的绝对目录。 */
    directory: string;
    createdAt: IsoDateTime;
    updatedAt: IsoDateTime;
}
export interface CreateProjectInput {
    name: string;
    /** 绝对路径；目录可以尚不存在，由宿主创建，但不能覆盖既有工程内容。 */
    directory: string;
}
export interface StageProgress {
    id: StageId;
    status: StageStatus;
    note: string;
    artifacts: ArtifactRef[];
    /** 尚未登记过的阶段可为 null；已有值时只能是 agent 或 user。 */
    source: StageSource | null;
    /** 尚未登记过的阶段可为 null。 */
    updatedAt: IsoDateTime | null;
}
export interface ProgressView {
    projectId: string;
    stages: StageProgress[];
    /** 中央进度视图高亮的当前阶段；全部完成时为 null。 */
    currentStageId: StageId | null;
    updatedAt: IsoDateTime;
}
export interface PromptView {
    stageId: StageId;
    title: string;
    text: string;
    isCurrent: boolean;
}
export interface ReportStageInput {
    projectId: string;
    stageId: StageId;
    status: StageStatus;
    note?: string;
    artifacts?: ArtifactRef[];
    source: StageSource;
}
export interface SummarySource {
    /** 宿主上次读取的真实简略表文件。 */
    file: string;
    modifiedAt: IsoDateTime;
}
export type SummaryColumnKind = 'text' | 'number' | 'integer';
export interface SummaryColumn {
    key: string;
    label: string;
    unit?: string;
    precision?: number;
    kind: SummaryColumnKind;
    totals?: boolean;
}
/** null 表示源表为空或未给出；绝不能等同于数值 0。 */
export type SummaryCell = string | number | null;
export interface SummaryRow {
    roomId: string;
    label: string;
    values: Record<string, SummaryCell>;
}
export interface SummaryTable {
    columns: SummaryColumn[];
    rows: SummaryRow[];
    /** 源表给出合计行时为键值表；源表没有合计行时必须为 null，前端不得自行求和冒充。 */
    totals: Record<string, SummaryCell> | null;
    /** 宿主维护的不透明指纹；简略表内容变化时必须改变。 */
    fingerprint: string;
    source: SummarySource;
}
export type SummaryView = {
    status: 'missing';
    reason?: string;
} | {
    status: 'invalid';
    reason: string;
    source?: SummarySource;
} | {
    status: 'ready';
    table: SummaryTable;
};
export type RoomSheetStateValue = 'current' | 'needs_generation' | 'stale' | 'unavailable';
/** 口径警告来源：输入口径、生成器、或缺少历史评估的旧记录。 */
export type RoomSheetWarningSource = 'input' | 'generator' | 'record';
/**
 * 计算书口径警告。它是“输入假设仍需设计人确认”的提示，
 * 不是公式失败，也不是任务失败。
 */
export interface RoomSheetWarning {
    code: string;
    source: RoomSheetWarningSource;
    message: string;
    evidence?: string;
}
/**
 * 05 对一份计算书的口径评估结果。
 * `needsReview` 为 true 表示输入假设仍需设计人确认，不代表生成失败。
 */
export interface RoomSheetReviewInfo {
    warnings: RoomSheetWarning[];
    needsReview: boolean;
}
/**
 * 可携带口径评估的可选字段集合。
 * 旧后端/历史记录可能没有这两个字段；两者存在时必须按原样透传，不得改写。
 */
export interface RoomSheetReviewFields {
    warnings?: RoomSheetWarning[];
    needsReview?: boolean;
}
export interface RoomSheetState extends RoomSheetReviewFields {
    roomId: string;
    state: RoomSheetStateValue;
    filePath?: string;
    reason?: string;
}
export interface StartRoomSheetsInput {
    projectId: string;
    roomIds: string[];
    summaryFingerprint: string;
    /**
     * 默认 false：current 且文件存在时复用已有计算书。
     * true：即使 current 也跳过复用捷径，重新调用 fill/verify 工具链并安全替换。
     */
    regenerate?: boolean;
}
export interface SheetJobRef {
    jobId: string;
}
export type SheetJobStatus = 'running' | 'completed' | 'completed_with_errors' | 'failed';
export type SheetJobItemStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export interface SheetJobItem extends RoomSheetReviewFields {
    roomId: string;
    roomLabel: string;
    status: SheetJobItemStatus;
    filePath?: string;
    message?: string;
}
export interface SheetJob {
    jobId: string;
    projectId: string;
    summaryFingerprint: string;
    status: SheetJobStatus;
    items: SheetJobItem[];
    startedAt: IsoDateTime;
    finishedAt?: IsoDateTime;
}
export interface ExportRoomSheetsInput {
    jobId: string;
    /** 省略时导出该任务所有已成功的房间；给出时只导出其中的成功房间。 */
    roomIds?: string[];
    /** 用户选定的导出目录；必须是绝对路径。不得覆盖已有同名文件。 */
    destinationDirectory: string;
}
export interface ExportedSheetFile extends RoomSheetReviewFields {
    roomId: string;
    roomLabel: string;
    filePath: string;
}
export interface ExportResult {
    jobId: string;
    directory: string;
    /** 只列出本次真实写出的文件，不列失败或跳过的房间。 */
    files: ExportedSheetFile[];
}
export interface OpenFileInput {
    /** 文件登记时所属的工程；防止拿 A 工程登记的路径去 B 工程打开。 */
    projectId: string;
    /** 宿主登记过的绝对文件路径。 */
    path: string;
}
export interface OpenFileResult {
    opened: true;
    path: string;
}
/** 参数录入：仅支持两张正式输入模板的第一张工作表。 */
export type ParameterWorkbookKind = 'enclosure' | 'heat';
export type ParameterControl = 'text' | 'number' | 'select';
export type ParameterFormState = 'waiting_source' | 'ready_to_import' | 'ready' | 'draft' | 'published' | 'external_changed' | 'missing_source' | 'conflict' | 'invalid_template';
export interface ParameterField {
    key: string;
    /** Excel 列字母；只用于说明/测试，浏览器不得用其提交任意坐标。 */
    column: string;
    label: string;
    group: string;
    unit?: string;
    control: ParameterControl;
    /** 公式或派生结果只读；仍显示字段、单位与来源说明，不暴露旧缓存为当前值。 */
    readonly?: boolean;
    required?: boolean;
    hint?: string;
    options?: string[];
}
export interface ParameterChange {
    roomId: string;
    fieldKey: string;
    value: JsonValue | null;
}
export interface ParameterIssue {
    roomId: string | null;
    roomLabel: string;
    fieldKey: string | null;
    severity: 'error' | 'warning';
    code: string;
    message: string;
}
export interface ParameterReference {
    label: string;
    value: string;
}
export interface ParameterSuggestion {
    fieldKey: string;
    label: string;
    value: string | number;
    reason: string;
    /** 建议永远不等于用户确认，界面必须保留这一语义。 */
    requiresConfirmation: true;
}
export interface ParameterRow {
    id: string;
    rowNumber: number;
    roomLabel: string;
    active: boolean;
    values: Record<string, JsonValue | null>;
    /** 本行只读字段（热源表 G 列在客房/病房时按模板说明例外放行）。 */
    readonlyFields: string[];
    options: Record<string, string[]>;
    references: ParameterReference[];
    suggestions: ParameterSuggestion[];
    issues: ParameterIssue[];
}
export interface ParameterFormSummary {
    kind: ParameterWorkbookKind;
    title: string;
    version: string;
    workbookFileName: string;
    handoffPath: string;
    state: ParameterFormState;
    stateLabel: string;
    message: string;
    canImport: boolean;
    canEdit: boolean;
    canPublish: boolean;
    isDirty: boolean;
    sourceChanged: boolean;
    conflict: boolean;
    draftRevision: number;
    updatedAt: string | null;
    publishedAt: string | null;
    errors: number;
    warnings: number;
    /** 固定机制：发布后主表公式缓存清空并 fullCalcOnLoad=1；不把旧缓存作为新结果。 */
    requiresExcelRecalculation: boolean;
}
export interface ParameterFormsView {
    projectId: string;
    items: ParameterFormSummary[];
    notice: string;
}
export interface ParameterFormDetail extends ParameterFormSummary {
    fields: ParameterField[];
    rows: ParameterRow[];
    issues: ParameterIssue[];
    importSource: string | null;
}
export interface SaveParameterDraftInput {
    revision: number;
    changes: ParameterChange[];
}
export interface PublishParameterFormInput {
    revision: number;
}
