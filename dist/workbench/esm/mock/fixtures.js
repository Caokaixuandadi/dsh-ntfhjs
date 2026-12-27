/**
 * 全部是联调用的虚构数据：目录以 -MOCK 结尾，名称和备注都带“模拟”。
 * 适配器不会访问这些路径，也不会读写任何真实工程文件。
 */
export const MOCK_API_NOTICE = '模拟数据（非真实工程）：以下内容仅用于界面联调，不会读取或写入本机文件。';
export const MOCK_ROOT = String.raw `C:\ntfhjs-workbench-MOCK`;
const MOCK_CREATED = '2026-01-12T01:00:00.000Z';
const MOCK_UPDATED = '2026-01-15T03:00:00.000Z';
export const MOCK_PROJECT_IDS = {
    ready: 'mock-project-ready',
    missing: 'mock-project-missing',
    invalid: 'mock-project-invalid',
};
export const MOCK_JOB_IDS = {
    allSuccess: 'mock-job-all-success',
    partialFailure: 'mock-job-partial-failure',
    failed: 'mock-job-failed',
    running: 'mock-job-running',
};
export const MOCK_ROOM_IDS = {
    lobby: 'mock-room-lobby',
    meeting: 'mock-room-meeting-1',
    office: 'mock-room-office-1',
    equipment: 'mock-room-equipment',
};
const readyDirectory = `${MOCK_ROOT}\\星河办公楼（模拟）`;
const missingDirectory = `${MOCK_ROOT}\\滨江酒店（模拟）`;
const invalidDirectory = `${MOCK_ROOT}\\老校区图书馆（模拟）`;
export const MOCK_PROJECT_DIRECTORIES = {
    ready: readyDirectory,
    missing: missingDirectory,
    invalid: invalidDirectory,
};
export const MOCK_SUMMARY_FINGERPRINT = 'mock-fp-ready-v1';
/**
 * 带口径警告的既有记录夹具（8 条，含输入口径、生成器、旧记录未评估三种来源）。
 * 只在 `createMockWorkbenchApi({ sheetReview: ... })` 开启口径评估场景时使用；
 * 默认的 `clean` 场景保持旧夹具形状不变。
 */
export const MOCK_SHEET_REVIEW_WARNINGS = [
    {
        code: 'input.use_hours.missing',
        source: 'input',
        message: '大厅未提供全年使用时段，按默认工作时段 8:00–18:00 估算；请设计人确认实际使用时间。',
        evidence: 'rooms[0].useHours 缺省',
    },
    {
        code: 'input.cooling_setpoint.assumed',
        source: 'input',
        message: '夏季室内设计温度未单独给出，按 26 ℃ 取值；请确认是否与设计说明一致。',
        evidence: 'rooms[0].indoor.coolingSetpoint 缺省',
    },
    {
        code: 'input.fresh_air.assumed',
        source: 'generator',
        message: '新风量按人数 × 30 m³/(h·人) 估算，尚未按设备样本逐间核对。',
        evidence: 'fill_room_detail.py: ! 新风量按人数估算',
    },
    {
        code: 'input.light_power.assumed',
        source: 'generator',
        message: '照明功率密度按 9 W/m² 估算，未读取照明平面图核对。',
        evidence: 'fill_room_detail.py: ! 照明功率密度取默认值',
    },
    {
        code: 'input.equipment_power.assumed',
        source: 'input',
        message: '设备散热量缺少设备清单，按 15 W/m² 估算；请确认设备实际功率。',
        evidence: 'rooms[0].equipment 缺省',
    },
    {
        code: 'input.infiltration.assumed',
        source: 'generator',
        message: '外窗渗风按 0.5 次/h 估算，需结合气密性等级确认。',
        evidence: 'fill_room_detail.py: ! 渗透风按默认值',
    },
    {
        code: 'record.legacy_review',
        source: 'record',
        message: '旧记录缺少完整的历史口径评估，已保留“未评估”提示；请重新生成并复核。',
        evidence: 'record.warnings 缺省',
    },
    {
        code: 'input.total_people.assumed',
        source: 'input',
        message: '大厅总人数按面积指标 0.5 人/m² 估算，需设计人确认实际使用人数。',
        evidence: 'rooms[0].people 缺省',
    },
];
const projects = [
    {
        id: MOCK_PROJECT_IDS.ready,
        name: '星河办公楼空调工程（模拟）',
        directory: readyDirectory,
        createdAt: MOCK_CREATED,
        updatedAt: MOCK_UPDATED,
    },
    {
        id: MOCK_PROJECT_IDS.missing,
        name: '滨江酒店空调改造（模拟）',
        directory: missingDirectory,
        createdAt: '2026-01-13T01:00:00.000Z',
        updatedAt: '2026-01-14T02:00:00.000Z',
    },
    {
        id: MOCK_PROJECT_IDS.invalid,
        name: '老校区图书馆节能改造（模拟）',
        directory: invalidDirectory,
        createdAt: '2026-01-14T01:00:00.000Z',
        updatedAt: '2026-01-14T06:00:00.000Z',
    },
];
const stageIds = [
    'project_prep',
    'drawing_basics',
    'room_selection',
    'envelope_params',
    'envelope_compliance',
    'internal_gains',
    'room_loads',
    'summary_books',
];
function blankStages() {
    return stageIds.map((id) => ({
        id,
        status: 'not_started',
        note: '尚未开始（模拟）。',
        artifacts: [],
        source: 'agent',
        updatedAt: '2026-01-12T01:00:00.000Z',
    }));
}
function readyProgress() {
    const stages = blankStages();
    stages[0] = {
        ...stages[0],
        status: 'completed',
        note: '已核对工程资料清单（模拟）。',
        source: 'agent',
        artifacts: [{ path: `${readyDirectory}\\模拟-工程资料清单.md`, label: '工程资料清单（模拟）', verified: true }],
        updatedAt: '2026-01-13T01:00:00.000Z',
    };
    stages[1] = {
        ...stages[1],
        status: 'completed',
        note: '用户已手工确认图纸说明（模拟）。',
        source: 'user',
        artifacts: [],
        updatedAt: '2026-01-13T03:00:00.000Z',
    };
    stages[2] = {
        ...stages[2],
        status: 'in_progress',
        note: '正在整理房间选区（模拟）。',
        source: 'agent',
        artifacts: [],
        updatedAt: '2026-01-15T03:00:00.000Z',
    };
    return {
        projectId: MOCK_PROJECT_IDS.ready,
        stages,
        currentStageId: 'room_selection',
        updatedAt: MOCK_UPDATED,
    };
}
function missingProgress() {
    const stages = blankStages();
    stages[0] = { ...stages[0], status: 'completed', note: '工程资料已归档（模拟）。', updatedAt: '2026-01-13T02:00:00.000Z' };
    stages[1] = { ...stages[1], status: 'completed', note: '图纸基础已确认（模拟）。', updatedAt: '2026-01-13T04:00:00.000Z' };
    stages[2] = { ...stages[2], status: 'completed', note: '房间框选已完成（模拟）。', updatedAt: '2026-01-14T01:00:00.000Z' };
    stages[3] = {
        ...stages[3],
        status: 'waiting_user',
        note: '等待用户核对围护参数（模拟）。',
        source: 'user',
        updatedAt: '2026-01-14T02:00:00.000Z',
    };
    return {
        projectId: MOCK_PROJECT_IDS.missing,
        stages,
        currentStageId: 'envelope_params',
        updatedAt: '2026-01-14T02:00:00.000Z',
    };
}
function invalidProgress() {
    const stages = blankStages();
    for (let index = 0; index < 4; index += 1) {
        stages[index] = {
            ...stages[index],
            status: 'completed',
            note: '已完成（模拟）。',
            updatedAt: '2026-01-14T03:00:00.000Z',
        };
    }
    stages[4] = {
        ...stages[4],
        status: 'blocked',
        note: '示例被模拟阻断：围护合规资料缺失。',
        updatedAt: '2026-01-14T06:00:00.000Z',
    };
    return {
        projectId: MOCK_PROJECT_IDS.invalid,
        stages,
        currentStageId: 'envelope_compliance',
        updatedAt: '2026-01-14T06:00:00.000Z',
    };
}
const progress = {
    [MOCK_PROJECT_IDS.ready]: readyProgress(),
    [MOCK_PROJECT_IDS.missing]: missingProgress(),
    [MOCK_PROJECT_IDS.invalid]: invalidProgress(),
};
const READY_SUMMARY = {
    status: 'ready',
    table: {
        columns: [
            { key: 'area', label: '房间面积', unit: 'm²', precision: 1, kind: 'number', totals: true },
            { key: 'coolingLoad', label: '夏季冷负荷', unit: 'kW', precision: 2, kind: 'number', totals: true },
            { key: 'heatingLoad', label: '冬季热负荷', unit: 'kW', precision: 2, kind: 'number' },
            { key: 'remark', label: '备注', kind: 'text' },
        ],
        rows: [
            {
                roomId: MOCK_ROOM_IDS.lobby,
                label: '大厅（模拟）',
                values: { area: 128.5, coolingLoad: 18.6, heatingLoad: 12.4, remark: null },
            },
            {
                roomId: MOCK_ROOM_IDS.meeting,
                label: '会议室 1（模拟）',
                values: { area: 42.0, coolingLoad: 7.35, heatingLoad: null, remark: '冬季不使用（模拟）' },
            },
            {
                roomId: MOCK_ROOM_IDS.office,
                label: '办公室 1（模拟）',
                values: { area: 28.6, coolingLoad: null, heatingLoad: 2.1, remark: '待复核（模拟）' },
            },
            {
                roomId: MOCK_ROOM_IDS.equipment,
                label: '设备间（模拟）',
                values: { area: 16.0, coolingLoad: 0, heatingLoad: 0, remark: '数值 0 与空值不同（模拟）' },
            },
        ],
        totals: { area: 215.1, coolingLoad: 25.95, heatingLoad: null, remark: null },
        fingerprint: MOCK_SUMMARY_FINGERPRINT,
        source: {
            file: `${readyDirectory}\\负荷计算简略表（模拟）.xlsx`,
            modifiedAt: MOCK_UPDATED,
        },
    },
};
const summaries = {
    [MOCK_PROJECT_IDS.ready]: READY_SUMMARY,
    [MOCK_PROJECT_IDS.missing]: {
        status: 'missing',
        reason: '尚未收到简略表（模拟）。',
    },
    [MOCK_PROJECT_IDS.invalid]: {
        status: 'invalid',
        reason: '简略表缺少「房间名称」列，无法读取（模拟）。',
        source: {
            file: `${invalidDirectory}\\负荷计算简略表（模拟）.xlsx`,
            modifiedAt: '2026-01-14T06:00:00.000Z',
        },
    },
};
const READY_ROOM_IDS = [
    MOCK_ROOM_IDS.lobby,
    MOCK_ROOM_IDS.meeting,
    MOCK_ROOM_IDS.office,
    MOCK_ROOM_IDS.equipment,
];
const roomSheetStates = {
    [MOCK_ROOM_IDS.lobby]: {
        roomId: MOCK_ROOM_IDS.lobby,
        state: 'current',
        filePath: `${readyDirectory}\\交回\\大厅-计算书（模拟）.xlsx`,
    },
    [MOCK_ROOM_IDS.meeting]: {
        roomId: MOCK_ROOM_IDS.meeting,
        state: 'needs_generation',
    },
    [MOCK_ROOM_IDS.office]: {
        roomId: MOCK_ROOM_IDS.office,
        state: 'stale',
        filePath: `${readyDirectory}\\交回\\办公室1-旧版计算书（模拟）.xlsx`,
        reason: '简略表已更新，旧计算书需要重新生成（模拟）。',
    },
    [MOCK_ROOM_IDS.equipment]: {
        roomId: MOCK_ROOM_IDS.equipment,
        state: 'unavailable',
        reason: '未配置可用生成器（模拟）。',
    },
};
const labels = {
    [MOCK_ROOM_IDS.lobby]: '大厅（模拟）',
    [MOCK_ROOM_IDS.meeting]: '会议室 1（模拟）',
    [MOCK_ROOM_IDS.office]: '办公室 1（模拟）',
    [MOCK_ROOM_IDS.equipment]: '设备间（模拟）',
};
const startedAt = '2026-01-15T03:10:00.000Z';
const finishedAt = '2026-01-15T03:10:08.000Z';
const sheetFile = (roomId) => `${readyDirectory}\\交回\\${roomId}-计算书（模拟）.xlsx`;
const sheetJobs = {
    [MOCK_JOB_IDS.allSuccess]: {
        jobId: MOCK_JOB_IDS.allSuccess,
        projectId: MOCK_PROJECT_IDS.ready,
        summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
        status: 'completed',
        startedAt,
        finishedAt,
        items: READY_ROOM_IDS.map((roomId) => ({
            roomId,
            roomLabel: labels[roomId],
            status: 'succeeded',
            filePath: sheetFile(roomId),
        })),
    },
    [MOCK_JOB_IDS.partialFailure]: {
        jobId: MOCK_JOB_IDS.partialFailure,
        projectId: MOCK_PROJECT_IDS.ready,
        summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
        status: 'completed_with_errors',
        startedAt,
        finishedAt,
        items: READY_ROOM_IDS.map((roomId) => roomId === MOCK_ROOM_IDS.meeting
            ? {
                roomId,
                roomLabel: labels[roomId],
                status: 'failed',
                message: '模拟失败：该房间缺少生成计算书所需的数据。',
            }
            : {
                roomId,
                roomLabel: labels[roomId],
                status: 'succeeded',
                filePath: sheetFile(roomId),
            }),
    },
    [MOCK_JOB_IDS.failed]: {
        jobId: MOCK_JOB_IDS.failed,
        projectId: MOCK_PROJECT_IDS.ready,
        summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
        status: 'failed',
        startedAt,
        finishedAt,
        items: READY_ROOM_IDS.map((roomId) => ({
            roomId,
            roomLabel: labels[roomId],
            status: 'failed',
            message: '模拟失败：没有可用生成器。',
        })),
    },
    [MOCK_JOB_IDS.running]: {
        jobId: MOCK_JOB_IDS.running,
        projectId: MOCK_PROJECT_IDS.ready,
        summaryFingerprint: MOCK_SUMMARY_FINGERPRINT,
        status: 'running',
        startedAt,
        items: READY_ROOM_IDS.map((roomId, index) => ({
            roomId,
            roomLabel: labels[roomId],
            status: index === 0 ? 'running' : 'queued',
        })),
    },
};
const promptTitles = {
    project_prep: '工程准备',
    drawing_basics: '图纸基础',
    room_selection: '房间框选',
    envelope_params: '围护参数',
    envelope_compliance: '围护合规',
    internal_gains: '室内热源',
    room_loads: '房间负荷',
    summary_books: '简略表与计算书',
};
export function mockPrompt(progressView, stageId) {
    return {
        stageId,
        title: `${promptTitles[stageId]}（模拟指引）`,
        text: '这是一条用于界面联调的模拟指引，不代表正式的计算要求。',
        isCurrent: progressView.currentStageId === stageId,
    };
}
export const mockStageIds = stageIds;
export const mockReadyRoomIds = READY_ROOM_IDS;
export const mockRoomLabels = labels;
export const mockPromptTitles = promptTitles;
export const mockFixtures = {
    projects,
    progress,
    summaries,
    sheetJobs,
    roomSheetStates,
    sheetStatesByProject: { [MOCK_PROJECT_IDS.ready]: roomSheetStates },
};
