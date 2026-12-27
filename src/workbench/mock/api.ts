import { WorkbenchError, type WorkbenchWireError } from '../contracts/errors.js'
import type { WorkbenchApi } from '../contracts/api.js'
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../contracts/types.js'
import type {
  ArtifactRef,
  CreateProjectInput,
  ExportResult,
  ExportRoomSheetsInput,
  OpenFileInput,
  OpenFileResult,
  ProgressView,
  ProjectRecord,
  PromptView,
  ReportStageInput,
  RoomSheetState,
  RoomSheetWarning,
  SheetJob,
  SheetJobItem,
  SheetJobRef,
  StageId,
  StageProgress,
  StartRoomSheetsInput,
  SummaryView,
} from '../contracts/types.js'
import {
  MOCK_API_NOTICE,
  MOCK_JOB_IDS,
  MOCK_ROOT,
  MOCK_ROOM_IDS,
  MOCK_SHEET_REVIEW_WARNINGS,
  mockFixtures,
  mockPrompt,
} from './fixtures.js'
import { createMockParameterApi } from './parameters.js'

export type MockScenario = 'populated' | 'empty'
/** startRoomSheets 创建的任务初始结局；静态 MOCK_JOB_IDS 也可以直接 getRoomSheetJob 查看。 */
export type MockJobOutcome = 'all_success' | 'partial_failure' | 'failed' | 'running'

/**
 * 模拟口径评估场景：
 *  - clean：默认，既有记录无警告；
 *  - warn_persists：既有 current 记录带 8 条警告，强制重生成后仍是警告；
 *  - warn_then_clean：既有 current 记录带 8 条警告，强制重生成并成功后无警告。
 */
export type MockSheetReviewOutcome = 'clean' | 'warn_persists' | 'warn_then_clean'

export interface MockWorkbenchOptions {
  scenario?: MockScenario
  jobOutcome?: MockJobOutcome
  sheetReview?: MockSheetReviewOutcome
}

export interface MockWorkbenchApi extends WorkbenchApi {
  readonly mode: 'mock'
  /** 界面只要处于模拟模式，就必须显眼展示这条说明。 */
  readonly notice: string
  readonly scenario: MockScenario
  readonly jobOutcome: MockJobOutcome
  readonly sheetReview: MockSheetReviewOutcome
  readonly fixtureJobIds: typeof MOCK_JOB_IDS
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function invalid(message: string): never {
  throw new WorkbenchError('INVALID_INPUT', message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isStageId(value: unknown): value is StageId {
  return typeof value === 'string' && (WORKBENCH_STAGE_IDS as readonly string[]).includes(value)
}

function absolute(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\') || path.startsWith('/')
}

function normalizedDirectory(path: string): string {
  return path.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function trimDirectory(path: string): string {
  const trimmed = path.trim()
  return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, '') : trimmed
}

function joinPath(directory: string, name: string): string {
  const separator = directory.includes('\\') || /^[A-Za-z]:/.test(directory) ? '\\' : '/'
  return `${trimDirectory(directory)}${separator}${name}`
}

function dedupeIds(ids: unknown, label: string): string[] {
  if (!Array.isArray(ids)) invalid(`${label}必须是数组。`)
  const result: string[] = []
  const seen = new Set<string>()
  for (const id of ids) {
    if (typeof id !== 'string' || !id.trim()) invalid(`${label}中包含无效标识。`)
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result
}

function now(): string {
  return new Date().toISOString()
}

function blankStages(): StageProgress[] {
  return WORKBENCH_STAGE_IDS.map((id) => ({
    id,
    status: 'not_started',
    note: '尚未开始（模拟）。',
    artifacts: [],
    source: null,
    updatedAt: null,
  }))
}

/**
 * 模拟适配器：实现完整的 WorkbenchApi 形状供界面联调，所有记录都在内存里。
 * 它不读写本机文件，不调用宿主桥，也永远不会被 createWorkbenchClient 回退使用。
 * mode:'mock' 与 notice 是给最终展示层的明确模拟标识。
 */
export function createMockWorkbenchApi(options: MockWorkbenchOptions = {}): MockWorkbenchApi {
  const scenario: MockScenario = options.scenario ?? 'populated'
  const jobOutcome: MockJobOutcome = options.jobOutcome ?? 'all_success'
  const sheetReview: MockSheetReviewOutcome = options.sheetReview ?? 'clean'
  if (scenario !== 'populated' && scenario !== 'empty') invalid('未知的模拟场景。')
  if (!['all_success', 'partial_failure', 'failed', 'running'].includes(jobOutcome)) invalid('未知的模拟任务结局。')
  if (!['clean', 'warn_persists', 'warn_then_clean'].includes(sheetReview)) invalid('未知的模拟口径评估场景。')

  const projects: ProjectRecord[] = scenario === 'empty' ? [] : clone(mockFixtures.projects as unknown as ProjectRecord[])
  const progress = new Map<string, ProgressView>(
    scenario === 'empty' ? [] : Object.entries(mockFixtures.progress as unknown as Record<string, ProgressView>).map(([id, view]) => [id, clone(view)]),
  )
  const extraSummaries = new Map<string, SummaryView>()
  const jobs = new Map<string, SheetJob>(
    scenario === 'empty' ? [] : Object.entries(mockFixtures.sheetJobs as unknown as Record<string, SheetJob>).map(([id, job]) => [id, clone(job)]),
  )
  let createdProjectCount = 0
  let createdJobCount = 0
  /** warn_then_clean 场景下，大厅在一次成功的强制重生成后口径警告清零。 */
  let lobbyReviewCleared = false

  /**
   * 返回某房间当前的口径评估字段。
   *  - clean 场景返回 undefined：夹具保持旧形状（无 warnings/needsReview 字段）；
   *  - warn_* 场景：大厅的 current 记录带 8 条警告；
   *  - warn_then_clean 场景下成功重生成后：明确返回 warnings:[] 与 needsReview:false。
   */
  const reviewFor = (roomId: string): { warnings: RoomSheetWarning[]; needsReview: boolean } | undefined => {
    if (roomId !== MOCK_ROOM_IDS.lobby || sheetReview === 'clean') return undefined
    if (sheetReview === 'warn_persists' || !lobbyReviewCleared) {
      return { warnings: clone(MOCK_SHEET_REVIEW_WARNINGS), needsReview: true }
    }
    return { warnings: [], needsReview: false }
  }

  const summaryOf = (projectId: string): SummaryView => {
    const extra = extraSummaries.get(projectId)
    if (extra) return extra
    const fixture = (mockFixtures.summaries as unknown as Record<string, SummaryView>)[projectId]
    return fixture
      ? clone(fixture)
      : { status: 'missing', reason: '尚未收到简略表（模拟）。' }
  }

  const project = (projectId: unknown): ProjectRecord => {
    if (typeof projectId !== 'string' || !projectId.trim()) invalid('工程标识必须是非空文本。')
    const found = projects.find((item) => item.id === projectId)
    if (!found) throw new WorkbenchError('PROJECT_NOT_FOUND')
    return found
  }

  const progressOf = (projectId: string): ProgressView => {
    const found = progress.get(projectId)
    if (!found) throw new WorkbenchError('PROJECT_NOT_FOUND')
    return found
  }

  const readySummary = (projectId: string, fingerprint: string): Extract<SummaryView, { status: 'ready' }> => {
    const view = summaryOf(projectId)
    if (view.status === 'missing') throw new WorkbenchError('SUMMARY_MISSING', view.reason ?? '尚未找到简略表（模拟）。')
    if (view.status === 'invalid') throw new WorkbenchError('SUMMARY_INVALID', view.reason)
    if (typeof fingerprint !== 'string' || fingerprint !== view.table.fingerprint) {
      throw new WorkbenchError('SUMMARY_CHANGED', '简略表与先前内容不一致，请刷新后重新确认（模拟）。')
    }
    return view
  }

  const roomLabelMap = (summary: Extract<SummaryView, { status: 'ready' }>): Map<string, string> => {
    return new Map(summary.table.rows.map((row) => [row.roomId, row.label]))
  }

  const validateRooms = (roomIds: string[], labels: Map<string, string>): void => {
    for (const roomId of roomIds) {
      if (!labels.has(roomId)) invalid(`房间 ${roomId} 不在当前简略表中（模拟）。`)
    }
  }

  const listProjects = async (): Promise<ProjectRecord[]> => clone(projects)

  const createProject = async (input: CreateProjectInput): Promise<ProjectRecord> => {
    if (!isRecord(input)) invalid('新建工程参数格式无效。')
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!name) invalid('工程名称不能为空。')
    const directory = typeof input.directory === 'string' ? input.directory.trim() : ''
    if (!directory || !absolute(directory)) invalid('工程目录必须是绝对路径。')
    if (projects.some((item) => item.name === name)) throw new WorkbenchError('PROJECT_NAME_CONFLICT')
    if (projects.some((item) => normalizedDirectory(item.directory) === normalizedDirectory(directory))) {
      throw new WorkbenchError('DIRECTORY_ALREADY_BOUND')
    }
    const at = now()
    const record: ProjectRecord = {
      id: `mock-created-project-${++createdProjectCount}`,
      name,
      directory,
      createdAt: at,
      updatedAt: at,
    }
    projects.push(record)
    progress.set(record.id, {
      projectId: record.id,
      stages: blankStages(),
      currentStageId: 'project_prep',
      updatedAt: at,
    })
    extraSummaries.set(record.id, { status: 'missing', reason: '尚未收到简略表（模拟）。' })
    return clone(record)
  }

  const getProject = async (projectId: string): Promise<ProjectRecord> => clone(project(projectId))

  const getProgress = async (projectId: string): Promise<ProgressView> => clone(progressOf(project(projectId).id))

  const getPrompt = async (projectId: string, stageId: StageId): Promise<PromptView> => {
    const found = project(projectId)
    if (!isStageId(stageId)) invalid('未知的阶段标识。')
    return clone(mockPrompt(progressOf(found.id), stageId))
  }

  const reportStage = async (input: ReportStageInput): Promise<ProgressView> => {
    if (!isRecord(input)) invalid('阶段进展参数格式无效。')
    const found = project(input.projectId)
    if (!isStageId(input.stageId)) invalid('未知的阶段标识。')
    if (!(WORKBENCH_STAGE_STATUSES as readonly string[]).includes(input.status as string)) invalid('未知的阶段状态。')
    if (input.source !== 'user') invalid('模拟适配器只接受用户手工确认。')
    if (input.note !== undefined && typeof input.note !== 'string') invalid('阶段说明必须是文本。')
    if (input.artifacts !== undefined && !Array.isArray(input.artifacts)) invalid('产物列表必须是数组。')
    const artifacts: ArtifactRef[] = []
    for (const raw of input.artifacts ?? []) {
      if (!isRecord(raw) || typeof raw.path !== 'string' || !raw.path.trim()) invalid('产物路径无效。')
      if (raw.label !== undefined && typeof raw.label !== 'string') invalid('产物标签无效。')
      // 模拟适配器不访问文件系统，不能把任何手工填写路径当作“已核实”。
      artifacts.push({ path: raw.path, ...(raw.label !== undefined ? { label: raw.label } : {}), verified: false })
    }
    const view = progressOf(found.id)
    const at = now()
    view.stages = view.stages.map((stage) =>
      stage.id === input.stageId
        ? {
            ...stage,
            status: input.status,
            note: input.note ?? '',
            artifacts,
            source: 'user',
            updatedAt: at,
          }
        : stage,
    )
    view.currentStageId = view.stages.find((stage) => stage.status !== 'completed')?.id ?? null
    view.updatedAt = at
    found.updatedAt = at
    return clone(view)
  }

  const getSummary = async (projectId: string): Promise<SummaryView> => summaryOf(project(projectId).id)

  const getRoomSheetStates = async (
    projectId: string,
    roomIds: string[],
    summaryFingerprint: string,
  ): Promise<RoomSheetState[]> => {
    const found = project(projectId)
    const ids = dedupeIds(roomIds, '房间标识列表')
    const summary = readySummary(found.id, summaryFingerprint)
    const labels = roomLabelMap(summary)
    validateRooms(ids, labels)
    const states = mockFixtures.roomSheetStates as unknown as Record<string, RoomSheetState>
    return ids.map((roomId) => {
      const state = clone(states[roomId] ?? { roomId, state: 'needs_generation' as const })
      if (state.state !== 'current') return state
      const review = reviewFor(roomId)
      return review ? { ...state, ...review } : state
    })
  }

  const createJob = (
    found: ProjectRecord,
    roomIds: string[],
    summary: Extract<SummaryView, { status: 'ready' }>,
    regenerate: boolean,
  ): SheetJob => {
    const labels = roomLabelMap(summary)
    const at = now()
    const jobId = `mock-created-job-${++createdJobCount}`
    const fileOf = (roomId: string): string => joinPath(found.directory, `交回\\${roomId}-计算书（模拟）.xlsx`)
    const failAt = roomIds.length > 1 ? 1 : 0
    // 只有真实成功产出新结果的模拟任务才能清掉大厅的警告；失败/运行中/持久警告场景都不行。
    const lobbyIndex = roomIds.indexOf(MOCK_ROOM_IDS.lobby)
    const lobbyRegenerated =
      sheetReview === 'warn_then_clean' &&
      regenerate &&
      lobbyIndex >= 0 &&
      (jobOutcome === 'all_success' || (jobOutcome === 'partial_failure' && lobbyIndex !== failAt))
    if (lobbyRegenerated) lobbyReviewCleared = true
    const withReview = (item: SheetJobItem): SheetJobItem => {
      if (item.status !== 'succeeded') return item
      const review = reviewFor(item.roomId)
      return review ? { ...item, ...review } : item
    }
    let status: SheetJob['status']
    let items: SheetJobItem[]
    let finishedAt: string | undefined
    if (jobOutcome === 'running') {
      status = 'running'
      items = roomIds.map((roomId, index) => ({
        roomId,
        roomLabel: labels.get(roomId) as string,
        status: index === 0 ? 'running' : 'queued',
      }))
    } else if (jobOutcome === 'failed') {
      status = 'failed'
      finishedAt = at
      items = roomIds.map((roomId) => ({
        roomId,
        roomLabel: labels.get(roomId) as string,
        status: 'failed',
        message: '模拟失败：没有可用生成器。',
      }))
    } else if (jobOutcome === 'partial_failure') {
      status = 'completed_with_errors'
      finishedAt = at
      items = roomIds.map((roomId, index) =>
        index === failAt
          ? {
              roomId,
              roomLabel: labels.get(roomId) as string,
              status: 'failed' as const,
              message: '模拟失败：该房间缺少生成计算书所需的数据。',
            }
          : {
              roomId,
              roomLabel: labels.get(roomId) as string,
              status: 'succeeded' as const,
              filePath: fileOf(roomId),
            },
      )
    } else {
      status = 'completed'
      finishedAt = at
      items = roomIds.map((roomId) => ({
        roomId,
        roomLabel: labels.get(roomId) as string,
        status: 'succeeded',
        filePath: fileOf(roomId),
      }))
    }
    items = items.map(withReview)
    return {
      jobId,
      projectId: found.id,
      summaryFingerprint: summary.table.fingerprint,
      status,
      items,
      startedAt: at,
      ...(finishedAt !== undefined ? { finishedAt } : {}),
    }
  }

  const startRoomSheets = async (input: StartRoomSheetsInput): Promise<SheetJobRef> => {
    if (!isRecord(input)) invalid('房间计算书参数格式无效。')
    if (input.regenerate !== undefined && typeof input.regenerate !== 'boolean') invalid('regenerate 必须是布尔值。')
    const regenerate = input.regenerate === true
    const found = project(input.projectId)
    const ids = dedupeIds(input.roomIds, '房间标识列表')
    if (ids.length === 0) invalid('至少选择一个房间才能生成计算书。')
    const summary = readySummary(found.id, input.summaryFingerprint)
    validateRooms(ids, roomLabelMap(summary))
    const job = createJob(found, ids, summary, regenerate)
    jobs.set(job.jobId, job)
    return { jobId: job.jobId }
  }

  const getRoomSheetJob = async (jobId: string): Promise<SheetJob> => {
    if (typeof jobId !== 'string' || !jobId.trim()) invalid('任务标识必须是非空文本。')
    const found = jobs.get(jobId)
    if (!found) throw new WorkbenchError('JOB_NOT_FOUND')
    return clone(found)
  }

  const exportRoomSheets = async (input: ExportRoomSheetsInput): Promise<ExportResult> => {
    if (!isRecord(input)) invalid('导出参数格式无效。')
    if (typeof input.jobId !== 'string' || !input.jobId.trim()) invalid('缺少生成任务标识。')
    const job = jobs.get(input.jobId)
    if (!job) throw new WorkbenchError('JOB_NOT_FOUND')
    if (job.status === 'running') throw new WorkbenchError('SHEET_GENERATION_FAILED', '计算书仍在生成中，稍后再导出（模拟）。')
    const destination = typeof input.destinationDirectory === 'string' ? input.destinationDirectory.trim() : ''
    if (!destination || !absolute(destination)) invalid('导出目录必须是绝对路径。')
    let selected = job.items.filter((item) => item.status === 'succeeded')
    if (input.roomIds !== undefined) {
      const requested = dedupeIds(input.roomIds, '导出房间列表')
      const known = new Set(job.items.map((item) => item.roomId))
      for (const id of requested) if (!known.has(id)) invalid(`房间 ${id} 不属于这个生成任务（模拟）。`)
      const wanted = new Set(requested)
      selected = selected.filter((item) => wanted.has(item.roomId))
    }
    if (selected.length === 0) throw new WorkbenchError('SHEET_GENERATION_FAILED', '这个任务没有可导出的成功计算书（模拟）。')
    const files = selected.map((item) => ({
      roomId: item.roomId,
      roomLabel: item.roomLabel,
      filePath: joinPath(destination, `${item.roomId}-计算书（模拟）.xlsx`),
      ...(item.warnings !== undefined
        ? { warnings: clone(item.warnings), needsReview: item.needsReview === true }
        : {}),
    }))
    // 模拟适配器只返回“假如导出成功”的文件列表，绝不 touch 文件系统。
    return { jobId: job.jobId, directory: trimDirectory(destination), files }
  }

  const openFile = async (_input: OpenFileInput): Promise<OpenFileResult> => {
    throw new WorkbenchError('FILE_OPEN_UNAVAILABLE', '模拟适配器不会打开本机文件（模拟）。请在正式宿主中打开已登记的真实文件。')
  }
  const parameterApi = createMockParameterApi((projectId) => { void project(projectId) })

  return {
    mode: 'mock',
    notice: MOCK_API_NOTICE,
    scenario,
    jobOutcome,
    sheetReview,
    fixtureJobIds: MOCK_JOB_IDS,
    listProjects,
    createProject,
    getProject,
    getProgress,
    getPrompt,
    reportStage,
    getSummary,
    getRoomSheetStates,
    startRoomSheets,
    getRoomSheetJob,
    exportRoomSheets,
    ...parameterApi,
    openFile,
  }
}

export { MOCK_API_NOTICE }
export type { WorkbenchWireError }
export { MOCK_ROOT }
