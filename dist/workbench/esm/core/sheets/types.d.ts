/**
 * 05 按房间出计算书：对外依赖与工具契约。
 *
 * 本模块不依赖宿主、Electron 或 02/04 的具体实现；09 装配时只需要注入
 * `getProject`、`getSummary` 与可选的 `registerFile`，即可把四个 RPC 方法拼进后端。
 */
import type { ExportResult, ExportRoomSheetsInput, ProjectRecord, RoomSheetState, SheetJob, SheetJobItem, SheetJobRef, StartRoomSheetsInput, SummaryView } from '../../contracts/types.js';
/** 供 `openFile` 使用的文件登记入参（与 01 的 WorkbenchFileRegistration 同形）。 */
export interface RoomSheetFileRegistration {
    projectId: string;
    path: string;
    label?: string;
}
/** 只记录告警，不抛出；默认静默，09 可接宿主日志。 */
export interface RoomSheetLogger {
    warn(message: string, details?: Record<string, unknown>): void;
}
/** 已解析的真实工具链（技能脚本 + 数据文件 + Python 解释器）。 */
export interface RoomSheetToolchain {
    python: string;
    fillScript: string;
    verifyScript: string;
    templateFile: string;
    cityDatabase: string;
    parameterDatabase: string;
}
export type RoomSheetToolchainResolution = {
    ok: true;
    toolchain: RoomSheetToolchain;
    problems: [];
} | {
    ok: false;
    reason: string;
    problems: string[];
};
/** 一次工具调用的描述；默认由 child_process.spawn 执行，测试可注入替身。 */
export interface RoomSheetToolInvocation {
    kind: 'fill' | 'verify';
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    timeoutMs: number;
    signal: AbortSignal;
}
export interface RoomSheetToolResult {
    exitCode: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
    aborted: boolean;
    /** spawn 自身失败（ENOENT/EACCES 等）的人类可读信息。 */
    error?: string;
}
/**
 * 口径告警（并非公式失败）：
 *  - `input`：05 自己的前置检查根据房间 JSON 读懂的实际生效口径；
 *  - `generator`：生成器（fill_room_detail.py）在 stdout 以 `!` 开头打印的告警，05 逐条分类保留；
 *  - `record`：从旧版记录派生（旧版没有保存过口径评估，不能当作“无保留通过”）。
 * verify_detail 通过只表示公式、表结构和内部一致性通过；是否存在未确认输入假设由 warnings 表达。
 */
export interface RoomSheetWarning {
    /** 稳定的机读码（点分命名空间，如 `input.use_hours.missing`）。 */
    code: string;
    source: 'input' | 'generator' | 'record';
    /** 实际采用了什么值、对当前结果有什么影响、需要谁确认。 */
    message: string;
    /** 原始证据（输入字段位置或生成器告警原文）。 */
    evidence?: string;
}
/** 口径评估结果。needsReview 为 true 当且仅当存在至少一条 warning（警告不计入公式失败）。 */
export interface RoomSheetReviewInfo {
    warnings: RoomSheetWarning[];
    needsReview: boolean;
}
export type RoomSheetToolRunner = (invocation: RoomSheetToolInvocation) => Promise<RoomSheetToolResult>;
export interface RoomSheetServiceDependencies {
    /** 02 的工程读取；找不到时按 02 约定抛 WORKBENCH 错误（PROJECT_NOT_FOUND 等）。 */
    getProject(projectId: string): Promise<ProjectRecord>;
    /** 04 的简略表读取；返回的 SummaryView 可能为 missing / invalid / ready。 */
    getSummary(projectId: string): Promise<SummaryView>;
    /** 把可打开的计算书登记到宿主登记簿（重启后靠每次 current 读取/导出重新登记）。 */
    registerFile?(input: RoomSheetFileRegistration): unknown;
    /** 可选：显式指定 Python 解释器（优先于 NTFHJS_PY、DSH 自带运行时与 PATH）。 */
    python?: string;
    /** 可选：技能根目录（默认 `<home>/skills`）。 */
    skillsDirectory?: string;
    /** 可选：数据库所在目录，直接包含 `城市气象库.json`/`规范参数库.json`（默认 `<home>/ntfhjs/_data`）。 */
    dataDirectory?: string;
    /** 可选：直接覆盖模板/数据库路径。 */
    templateFile?: string;
    cityDatabaseFile?: string;
    parameterDatabaseFile?: string;
    /**
     * 可选：指定读取哪一份房间输入 JSON（相对工程目录或位于工程目录内的绝对路径）。
     * 不指定时在工程目录内自动发现含 `code` 字段的房间数组（取每间最新的一份）。
     */
    roomInputFile?: string | ((project: ProjectRecord) => string | undefined | Promise<string | undefined>);
    /**
     * 可选：简略表 roomId → 房间参数编号 code 的映射。默认 roomId 本身即 code。
     */
    resolveRoomCode?(context: {
        roomId: string;
        label: string;
        project: ProjectRecord;
    }): string | undefined | Promise<string | undefined>;
    /** 单次生成/校验的超时（毫秒），默认 180000。 */
    timeoutMs?: number;
    logger?: RoomSheetLogger;
    now?: () => Date;
    /** 测试用：注入工具执行器；默认真实 spawn Python。 */
    toolRunner?: RoomSheetToolRunner;
    /** 平台/环境覆盖（测试用；生产走 process.platform / process.env / os.homedir()）。 */
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    homeDirectory?: string;
}
/** 05 对 09 暴露的服务对象。 */
export interface RoomSheetService {
    getRoomSheetStates(projectId: string, roomIds: string[], summaryFingerprint: string): Promise<RoomSheetStateInfo[]>;
    startRoomSheets(input: StartRoomSheetsInput): Promise<SheetJobRef>;
    getRoomSheetJob(jobId: string): Promise<RoomSheetJobInfo>;
    exportRoomSheets(input: ExportRoomSheetsInput): Promise<RoomSheetExportResultInfo>;
    /** 宿主卸载时调用：中止当前子进程，排队中的任务标记失败。 */
    dispose(): void;
    /** 等待当前已入队任务全部落定（测试/优雅退出用）。 */
    waitForIdle(): Promise<void>;
}
/**
 * 对既有契约的向后兼容扩展（只追加可选字段；原字段与语义不变）：
 * current 状态额外携带该记录的口径评估，旧记录也会得到 needsReview=true 与一条 record 来源告警。
 * stale / needs_generation / unavailable 不携带这两个字段。
 */
export interface RoomSheetStateInfo extends RoomSheetState, Partial<RoomSheetReviewInfo> {
}
/** 成功产出的任务项携带口径评估（复用的 current 记录与本次新生成的记录都会带）。 */
export type RoomSheetJobItemInfo = SheetJobItem & Partial<RoomSheetReviewInfo>;
export type RoomSheetJobInfo = Omit<SheetJob, 'items'> & {
    items: RoomSheetJobItemInfo[];
};
export type RoomSheetExportedFileInfo = ExportResult['files'][number] & Partial<RoomSheetReviewInfo>;
export type RoomSheetExportResultInfo = Omit<ExportResult, 'files'> & {
    files: RoomSheetExportedFileInfo[];
};
/** 内部使用的、经校验的房间输入候选。 */
export interface RoomInputCandidate {
    code: string;
    raw: Record<string, unknown>;
    /** 相对于工程目录的 POSIX 形式相对路径。 */
    fileRelPath: string;
    filePath: string;
    mtimeMs: number;
    /** 规范化（键排序）后的房间输入 JSON 的 sha256。 */
    inputSha256: string;
}
export interface RoomCatalog {
    rooms: Map<string, RoomInputCandidate>;
    issues: string[];
    scannedFiles: number;
    roomFiles: string[];
}
/** 落盘的来源记录：校验通过才写入，读取时重新核对文件散列。 */
export interface RoomSheetRecord {
    schema: 'ntfhjs-workbench.room-sheet-record/1';
    projectId: string;
    roomId: string;
    roomLabel: string;
    roomCode: string;
    summaryFingerprint: string;
    inputRelPath: string;
    inputSha256: string;
    artifactRelPath: string;
    sidecarRelPath: string;
    artifactBytes: number;
    artifactSha256: string;
    sidecarSha256: string;
    generator: {
        tool: 'fill_room_detail.py';
        sha256: string;
    };
    verification: {
        tool: 'verify_detail.py';
        passed: true;
        exitCode: 0;
        totalFails: 0;
        checks: number;
    };
    /**
     * 生成时的口径告警（追加字段：旧记录没有该字段，读取时按遗留记录处理）。
     * 为空数组表示 05 的前置检查与生成器 stdout 均未提出需要确认的口径事项。
     */
    warnings?: RoomSheetWarning[];
    /** 是否仍有需要设计人确认的口径事项；生成记录里等于 `warnings.length > 0`。 */
    needsReview?: boolean;
    createdAt: string;
}
