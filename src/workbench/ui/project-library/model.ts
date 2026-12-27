/**
 * 06 项目库的纯函数：阶段显示、进度汇总、错误描述、输入校验、时间格式化。
 * 这里不依赖 React / DOM，方便单测，也方便 09 复用展示口径。
 */
import { isWorkbenchError, type WorkbenchErrorCode } from '../../contracts/errors.js'
import {
  WORKBENCH_STAGE_IDS,
  type ProgressView,
  type StageId,
  type StageStatus,
} from '../../contracts/types.js'

/** 阶段中文显示名（与 00 共享口径一致；后续如 03 提供权威标题，可由 09 统一替换本表）。 */
export const STAGE_LABELS: Record<StageId, string> = {
  project_prep: '工程准备',
  drawing_basics: '图纸基础',
  room_selection: '房间框选',
  envelope_params: '围护参数',
  envelope_compliance: '围护合规',
  internal_gains: '室内热源',
  room_loads: '房间负荷',
  summary_books: '简略表与计算书',
}

/** 阶段状态的中文短标签。 */
export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  waiting_user: '等待你补充',
  completed: '已完成',
  blocked: '需先处理问题',
}

export function stageLabel(stageId: string): string {
  return (STAGE_LABELS as Record<string, string>)[stageId] ?? stageId
}

export function stageStatusLabel(status: StageStatus): string {
  return STAGE_STATUS_LABELS[status] ?? status
}

export interface ProgressSummary {
  /** 状态确为 completed 的阶段数（不猜测、不按序号推断）。 */
  completed: number
  /** 契约固定的阶段总数（8）。 */
  total: number
  /** 0–100 的整数，仅用于进度条宽度。 */
  percent: number
  /** 契约返回值：第一个未完成阶段；全部完成时为 null。 */
  currentStageId: StageId | null
  currentStageLabel: string | null
  currentStatus: StageStatus | null
  /** currentStageId === null 即契约口径的全部完成。 */
  allCompleted: boolean
}

/**
 * 从 ProgressView 汇总卡片进度。
 * 只信任后端返回的 stages.status 与 currentStageId，绝不在前端推算“大概到第几步”。
 */
export function summarizeProgress(view: ProgressView): ProgressSummary {
  const stages = Array.isArray(view.stages) ? view.stages : []
  const total = WORKBENCH_STAGE_IDS.length
  const completed = stages.filter((stage) => stage?.status === 'completed').length
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((completed / total) * 100))) : 0
  const currentStageId = view.currentStageId ?? null
  const currentStage = currentStageId ? stages.find((stage) => stage.id === currentStageId) : undefined
  const currentStatus = currentStage ? currentStage.status : null
  return {
    completed,
    total,
    percent,
    currentStageId,
    currentStageLabel: currentStageId ? stageLabel(currentStageId) : null,
    currentStatus,
    allCompleted: currentStageId === null,
  }
}

export interface DescribedError {
  message: string
  code: WorkbenchErrorCode | null
}

/** 把任意抛出物转成可显示的中文说明；有契约错误码时一并保留。 */
export function describeError(error: unknown, fallback: string): DescribedError {
  if (isWorkbenchError(error)) {
    const message = typeof error.message === 'string' ? error.message.trim() : ''
    return { message: message || fallback, code: error.code }
  }
  if (error instanceof Error) {
    const message = error.message.trim()
    return { message: message || fallback, code: null }
  }
  if (typeof error === 'string' && error.trim()) {
    return { message: error.trim(), code: null }
  }
  return { message: fallback, code: null }
}

export interface NewProjectFieldErrors {
  name?: string
  directory?: string
  form?: string
  code?: string
}

/**
 * 后端创建失败 → 表单附近的字段级/表单级提示。
 * 人名、目录绑定错误保留后端原文；INVALID_INPUT 按原文关键词归位，其余进表单级提示。
 */
export function mapCreateError(error: unknown): NewProjectFieldErrors {
  const described = describeError(error, '创建项目失败，请稍后重试。')
  const message = described.message
  const code = described.code
  if (code === 'PROJECT_NAME_CONFLICT') return { name: message }
  if (code === 'DIRECTORY_ALREADY_BOUND') return { directory: message }
  if (code === 'INVALID_INPUT') {
    if (/名称|名字/.test(message)) return { name: message }
    if (/目录|路径/.test(message)) return { directory: message }
  }
  return { form: message, code: code ?? undefined }
}

/** 目录是否呈绝对路径形式（不访问文件系统；比 mock 门面更严：残缺的 UNC 不接受）。 */
export function isAbsoluteDirectory(directory: string): boolean {
  if (directory.includes('\0')) return false
  // 盘符绝对路径、完整的 UNC（\\server\share…）或 POSIX 根路径。
  // 残缺的 \\ 或 \server\share 不算绝对路径——它们不是可用的目录。
  return /^[A-Za-z]:[\\/]/.test(directory) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(directory) || directory.startsWith('/')
}

export type NewProjectValidation =
  | { ok: true; value: { name: string; directory: string } }
  | { ok: false; errors: { name?: string; directory?: string } }

/** 新建表单的前端校验：只做“非空 + 绝对路径形式”，真实合法性由后端判定。 */
export function validateNewProjectForm(input: { name: string; directory: string }): NewProjectValidation {
  const name = input.name.trim()
  const directory = input.directory.trim()
  const errors: { name?: string; directory?: string } = {}
  if (!name) errors.name = '请输入项目名称。'
  if (!directory) errors.directory = '请输入项目目录。'
  else if (!isAbsoluteDirectory(directory)) {
    errors.directory = '项目目录必须是绝对路径，例如 D:\\工程\\项目 或 /home/project。'
  }
  if (errors.name || errors.directory) return { ok: false, errors }
  return { ok: true, value: { name, directory } }
}

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

/** 把 ISO 时间显示为本地“年/月/日 时:分”；解析不了时原样返回，不抛错。 */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return dateTimeFormatter.format(date)
}

export const MOCK_BADGE_TEXT = '模拟数据（非真实工程）'
const MOCK_FALLBACK_DETAIL = '以下内容仅用于界面联调，不会读取或写入本机文件。'

/**
 * WorkbenchApi 契约里没有 notice 字段；mock 门面在运行时额外带 notice。
 * 这里安全读取：非 mock 模式不展示任何模拟提示。
 */
export function mockNoticeDetail(api: { readonly mode: 'live' | 'mock' }): string {
  if (api.mode !== 'mock') return ''
  const candidate = (api as { readonly notice?: unknown }).notice
  if (typeof candidate !== 'string') return MOCK_FALLBACK_DETAIL
  const detail = candidate.trim().replace(/^模拟数据（非真实工程）\s*[：:]?\s*/, '').trim()
  return detail || MOCK_FALLBACK_DETAIL
}
