import type { ProgressView, ProjectRecord, PromptView, RoomSheetState, RoomSheetWarning, SheetJob, StageId, SummaryView } from '../contracts/types.js';
/**
 * 全部是联调用的虚构数据：目录以 -MOCK 结尾，名称和备注都带“模拟”。
 * 适配器不会访问这些路径，也不会读写任何真实工程文件。
 */
export declare const MOCK_API_NOTICE = "\u6A21\u62DF\u6570\u636E\uFF08\u975E\u771F\u5B9E\u5DE5\u7A0B\uFF09\uFF1A\u4EE5\u4E0B\u5185\u5BB9\u4EC5\u7528\u4E8E\u754C\u9762\u8054\u8C03\uFF0C\u4E0D\u4F1A\u8BFB\u53D6\u6216\u5199\u5165\u672C\u673A\u6587\u4EF6\u3002";
export declare const MOCK_ROOT: string;
export declare const MOCK_PROJECT_IDS: {
    readonly ready: "mock-project-ready";
    readonly missing: "mock-project-missing";
    readonly invalid: "mock-project-invalid";
};
export declare const MOCK_JOB_IDS: {
    readonly allSuccess: "mock-job-all-success";
    readonly partialFailure: "mock-job-partial-failure";
    readonly failed: "mock-job-failed";
    readonly running: "mock-job-running";
};
export declare const MOCK_ROOM_IDS: {
    readonly lobby: "mock-room-lobby";
    readonly meeting: "mock-room-meeting-1";
    readonly office: "mock-room-office-1";
    readonly equipment: "mock-room-equipment";
};
export declare const MOCK_PROJECT_DIRECTORIES: {
    readonly ready: string;
    readonly missing: string;
    readonly invalid: string;
};
export declare const MOCK_SUMMARY_FINGERPRINT = "mock-fp-ready-v1";
/**
 * 带口径警告的既有记录夹具（8 条，含输入口径、生成器、旧记录未评估三种来源）。
 * 只在 `createMockWorkbenchApi({ sheetReview: ... })` 开启口径评估场景时使用；
 * 默认的 `clean` 场景保持旧夹具形状不变。
 */
export declare const MOCK_SHEET_REVIEW_WARNINGS: RoomSheetWarning[];
export declare function mockPrompt(progressView: ProgressView, stageId: StageId): PromptView;
export declare const mockStageIds: ("project_prep" | "drawing_basics" | "room_selection" | "envelope_params" | "envelope_compliance" | "internal_gains" | "room_loads" | "summary_books")[];
export declare const mockReadyRoomIds: string[];
export declare const mockRoomLabels: Record<string, string>;
export declare const mockPromptTitles: Record<"project_prep" | "drawing_basics" | "room_selection" | "envelope_params" | "envelope_compliance" | "internal_gains" | "room_loads" | "summary_books", string>;
export declare const mockFixtures: {
    readonly projects: ProjectRecord[];
    readonly progress: Record<string, ProgressView>;
    readonly summaries: Record<string, SummaryView>;
    readonly sheetJobs: Record<string, SheetJob>;
    readonly roomSheetStates: Record<string, RoomSheetState>;
    readonly sheetStatesByProject: {
        readonly "mock-project-ready": Record<string, RoomSheetState>;
    };
};
