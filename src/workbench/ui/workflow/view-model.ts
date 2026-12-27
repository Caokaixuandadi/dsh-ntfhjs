import type { StageProgress, StageStatus } from '../../contracts/types.js'

/** 五种阶段状态的唯一中文显示文案。 */
export const STAGE_STATUS_LABELS: Readonly<Record<StageStatus, string>> = {
  not_started: '未开始',
  in_progress: '进行中',
  waiting_user: '等待用户补充',
  completed: '已完成',
  blocked: '有问题',
}

export function stageStatusLabel(status: StageStatus): string {
  return STAGE_STATUS_LABELS[status]
}

export type CompletionEvidenceKind = 'manual' | 'verified' | 'partial' | 'unverified' | 'unknown'

export interface CompletionEvidence {
  kind: CompletionEvidenceKind
  label: string
  detail: string
}

/** 两步编号，只用于展示；不参与契约比较。 */
export function stageOrdinal(index: number): string {
  return String(index + 1).padStart(2, '0')
}

export function fallbackStageTitle(index: number): string {
  return `阶段 ${stageOrdinal(index)}`
}

/**
 * 把“已完成”的完成依据说清楚。
 *
 * 人工确认优先于产物：即使用户确认的阶段里登记了未核实产物，也只显示人工确认。
 * 只有 Agent 登记的全部产物都通过验证，才显示“产物已验证”。
 */
export function completionEvidence(
  stage: Pick<StageProgress, 'status' | 'source' | 'artifacts'>,
): CompletionEvidence | null {
  if (stage.status !== 'completed') return null

  if (stage.source === 'user') {
    return {
      kind: 'manual',
      label: '人工确认',
      detail: '由用户手工确认完成，不代表工具已验证产物。',
    }
  }

  if (stage.source === 'agent') {
    const total = stage.artifacts.length
    const verified = stage.artifacts.filter((artifact) => artifact.verified).length
    if (total > 0 && verified === total) {
      return {
        kind: 'verified',
        label: '产物已验证',
        detail: `登记的 ${total} 项产物均已验证。`,
      }
    }
    if (verified > 0) {
      return {
        kind: 'partial',
        label: '产物部分已验证',
        detail: `已登记 ${total} 项产物，其中 ${verified} 项已验证。`,
      }
    }
    return {
      kind: 'unverified',
      label: '产物尚未验证',
      detail: total > 0 ? `已登记 ${total} 项产物，尚无已验证记录。` : 'Agent 登记完成，但没有可核实的产物记录。',
    }
  }

  return {
    kind: 'unknown',
    label: '完成依据未注明',
    detail: '该阶段已完成，但没有注明是人工确认还是 Agent 产物验证。',
  }
}

/** 等待或阻断原因必须使用接口返回的原文；原文为空时也要明确说明。 */
export function attentionReason(stage: Pick<StageProgress, 'status' | 'note'>): string | null {
  if (stage.status !== 'waiting_user' && stage.status !== 'blocked') return null
  const note = stage.note.trim()
  return note || '未提供具体原因，请查看项目资料或联系负责人。'
}
