import type { ProjectRecord, PromptView, StageId, StageProgress, StageStatus } from '../../contracts/types.js'
import { WorkbenchError } from '../../contracts/errors.js'
import { STAGE_STATUS_LABELS, WORKFLOW_STAGES, getWorkflowStage } from './catalog.js'
import { WORKBENCH_REPORT_TOOL_NAME } from './names.js'

export type WorkflowProject = Pick<ProjectRecord, 'id' | 'name' | 'directory'>

/**
 * 把固定提示词与某个项目的真实进度拼成一份可复制的完整提示词。
 * 不调用模型、不读取任意模板文件，也没有可由输入决定执行内容的表达式。
 */
export function renderWorkflowPrompt(project: WorkflowProject, progress: import('../../contracts/types.js').ProgressView, stageId: StageId): PromptView {
  const stage = getWorkflowStage(stageId)
  const currentStage = progress.currentStageId === null ? null : getWorkflowStage(progress.currentStageId)
  const currentStageLabel = currentStage === null
    ? '全部八个阶段已完成，当前没有待推进阶段。'
    : `第 ${currentStage.order} 步 · ${currentStage.title}（${currentStage.id}）`

  const values: Record<string, string> = {
    projectId: inline(project.id),
    projectName: inline(project.name),
    projectDirectory: inline(project.directory),
    stageId: stage.id,
    stageTitle: stage.title,
    stageOrder: String(stage.order),
    stageSummary: stage.summary,
    completionCondition: stage.completionCondition,
    stuckGuidance: stage.stuckGuidance,
    currentStageLabel,
    pendingItems: formatPendingItems(progress.stages),
    upstreamArtifacts: formatUpstreamArtifacts(progress.stages, stage.order),
    stageBody: stage.promptTemplate.trim(),
    reportToolName: WORKBENCH_REPORT_TOOL_NAME,
  }

  return {
    stageId: stage.id,
    title: stage.title,
    text: interpolate(WORKFLOW_PROMPT_TEMPLATE, values),
    isCurrent: progress.currentStageId === stage.id,
  }
}

export const WORKFLOW_PROMPT_TEMPLATE = `# 暖通负荷计算工作台 · {{stageTitle}}

你正在协助推进一个暖通负荷计算工程的真实阶段，不是只讨论理论。请先看清项目状态与阶段口径，再使用当前会话真实可用的文件、命令和技能开展工作。没有实际完成的步骤，不得说成已完成。

## 项目与当前进度
- 工程名称：{{projectName}}
- 工程 ID：{{projectId}}
- 工程目录：{{projectDirectory}}
- 当前进度高亮：{{currentStageLabel}}
- 本提示词对应阶段：第 {{stageOrder}} 步 · {{stageTitle}}（{{stageId}}）

### 此前阶段已登记的产物
{{upstreamArtifacts}}

### 等待用户或已阻塞的事项
{{pendingItems}}

## 本阶段口径
- 要做什么：{{stageSummary}}
- 完成口径：{{completionCondition}}
- 卡住时怎么标：{{stuckGuidance}}

{{stageBody}}

## 怎样回报工作台
1. 本阶段有新的实际进展时，若当前会话的工具列表确实提供 {{reportToolName}}，请使用它回报；不要声称“已自动同步”“已写入进度”而没有真实工具结果。若当前会话没有这个工具，就把要登记的阶段、状态、说明、产物路径和缺项直接报告给用户，由用户在工作台人工确认或在接入工具后登记。
2. 回报时 projectId 填 {{projectId}}，stageId 填 {{stageId}}，source 不要传（宿主工具固定记录为 agent）。status 只能按事实取 not_started、in_progress、waiting_user、completed、blocked：正在做且尚未完成用 in_progress；等用户补资料或确认用 waiting_user；环境或技术问题卡住用 blocked；达到上面完成口径并有真实产物才用 completed。waiting_user 或 blocked 的 note 必须写清缺什么、已做到哪里、补齐后从哪里继续。
3. artifacts 只列已经保存在工程目录内、确实存在的交付文件，格式例如：[{"path":"工作台记录/01_开工核对.md","label":"开工核对记录"}]。路径可写相对工程目录的路径或项目内绝对路径；不要把计划生成的文件、随手摘录的片段、空目录、其他工程的文件或仅发给用户的空白模板写成已完成产物。verified 不要传，宿主会按真实文件重新核验；用户手工确认的 source 与 agent 的文件核验不是一回事，不能混用。
4. 工具成功后，以返回的 status、currentStageId 和 allCompleted 为准；若失败，按错误如实处理，不把失败的调用说成已登记。用户人工确认只证明用户确认，不代替 agent 对文件、公式和数值的核验。`

function interpolate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key: string) => {
    const value = values[key]
    if (value === undefined) {
      throw new WorkbenchError('INTERNAL_ERROR', `工作台提示词模板存在未知变量：${key}`, { templateVariable: key })
    }
    return value
  })
}

function inline(value: string): string {
  return value.replace(/[\r\n]+/g, ' ')
}

function formatPendingItems(stages: readonly StageProgress[]): string {
  const lines: string[] = []
  for (const stage of stages) {
    if (stage.status !== 'waiting_user' && stage.status !== 'blocked') continue
    const definition = getWorkflowStage(stage.id)
    const summary = stage.note.trim() || '未填写说明，请向用户确认。'
    lines.push(`- 第 ${definition.order} 步 ${definition.title}（${STAGE_STATUS_LABELS[stage.status]}）：${inline(summary)}`)
  }
  return lines.length > 0 ? lines.join('\n') : '- 当前没有登记为等待用户或已阻塞的阶段。'
}

function formatUpstreamArtifacts(stages: readonly StageProgress[], stageOrder: number): string {
  const lines: string[] = []
  for (const id of WORKFLOW_STAGES.map((stage) => stage.id)) {
    const definition = getWorkflowStage(id)
    if (definition.order >= stageOrder) continue
    const stage = stages.find((item) => item.id === id)
    if (!stage) continue
    for (const artifact of stage.artifacts) {
      const label = artifact.label ? `（${inline(artifact.label)}）` : ''
      const verification = artifact.verified ? '已核验文件存在' : '仅登记，未核验；请自行检查文件'
      lines.push(`- [第 ${definition.order} 步 ${definition.title}] ${inline(artifact.path)}${label} — ${verification}`)
    }
  }
  return lines.length > 0 ? lines.join('\n') : '- 此前阶段尚未登记真实产物。请先核对上游资料，不要假设计算结果已经存在。'
}

/** 供宿主/UI 枚举状态文案，避免不同界面自造“待补资料”等口径。 */
export function getStageStatusLabel(status: StageStatus): string {
  return STAGE_STATUS_LABELS[status]
}
