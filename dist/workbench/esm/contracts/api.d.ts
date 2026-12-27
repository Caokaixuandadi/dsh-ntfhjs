import type { CreateProjectInput, ExportResult, ExportRoomSheetsInput, OpenFileInput, OpenFileResult, ParameterFormDetail, ParameterFormsView, ParameterWorkbookKind, PublishParameterFormInput, ProgressView, ProjectRecord, PromptView, ReportStageInput, RoomSheetState, SheetJob, SheetJobRef, StageId, SaveParameterDraftInput, StartRoomSheetsInput, SummaryView } from './types.js';
/**
 * 06–08 唯一允许依赖的数据门面。浏览器代码不得自行读取文件、开 Excel 进程或调用 Electron IPC。
 *
 * mode === 'mock' 时界面必须显示“模拟数据（非真实工程）”；生产装配只能使用 mode === 'live' 的门面。
 */
export interface WorkbenchApi {
    readonly mode: 'live' | 'mock';
    listProjects(): Promise<ProjectRecord[]>;
    createProject(input: CreateProjectInput): Promise<ProjectRecord>;
    /** 契约补充：按不透明 id 读取一个工程的记录。 */
    getProject(projectId: string): Promise<ProjectRecord>;
    getProgress(projectId: string): Promise<ProgressView>;
    getPrompt(projectId: string, stageId: StageId): Promise<PromptView>;
    /**
     * 提交阶段进展。前端门面只能提交 source:'user' 的用户手工确认；
     * Agent 的 source:'agent' 由 03 后端/宿主工具直接调用，不能经浏览器伪造。
     */
    reportStage(input: ReportStageInput): Promise<ProgressView>;
    getSummary(projectId: string): Promise<SummaryView>;
    /** 返回顺序与去重后的 roomIds 一一对应；summaryFingerprint 必须与当前有效简略表一致。 */
    getRoomSheetStates(projectId: string, roomIds: string[], summaryFingerprint: string): Promise<RoomSheetState[]>;
    startRoomSheets(input: StartRoomSheetsInput): Promise<SheetJobRef>;
    getRoomSheetJob(jobId: string): Promise<SheetJob>;
    /**
     * 契约补充：00 的导出签名没有携带目标目录，这里显式要求 destinationDirectory。
     * 只列出真正写出的文件；同名冲突必须报告，不覆盖。
     */
    exportRoomSheets(input: ExportRoomSheetsInput): Promise<ExportResult>;
    /** 两张正式参数录入表的总览；只读取项目内固定交接位置与工作台状态。 */
    getParameterForms(projectId: string): Promise<ParameterFormsView>;
    getParameterForm(projectId: string, kind: ParameterWorkbookKind): Promise<ParameterFormDetail>;
    /** 用户明确确认后，把固定交接位置现有预填工作簿复制为工作台内部工作副本；不直接写回源文件。 */
    importParameterWorkbook(projectId: string, kind: ParameterWorkbookKind): Promise<ParameterFormDetail>;
    /** 自动保存草稿；只接受业务字段名与后端签发的行 id，可暂时不完整。 */
    saveParameterDraft(projectId: string, kind: ParameterWorkbookKind, input: SaveParameterDraftInput): Promise<ParameterFormDetail>;
    discardParameterDraft(projectId: string, kind: ParameterWorkbookKind): Promise<ParameterFormDetail>;
    /** 字段校验通过后，以原子替换把有限输入写回交接工作簿；不改变阶段进度。 */
    publishParameterForm(projectId: string, kind: ParameterWorkbookKind, input: PublishParameterFormInput): Promise<ParameterFormDetail>;
    /**
     * 用宿主官方桌面文件能力打开已登记的文件。
     * 只接受宿主通过 registerWorkbenchFile 登记（或 05 本次登记返回）且仍存在的路径。
     */
    openFile(input: OpenFileInput): Promise<OpenFileResult>;
}
/** 02–05 在宿主内提供的业务后端形状；mode 与 openFile 由 01 的桥负责。 */
export type WorkbenchDataBackend = Omit<WorkbenchApi, 'mode' | 'openFile'>;
