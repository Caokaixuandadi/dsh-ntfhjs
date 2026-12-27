import type { StageProgress, StageStatus } from '../../contracts/types.js';
/** 五种阶段状态的唯一中文显示文案。 */
export declare const STAGE_STATUS_LABELS: Readonly<Record<StageStatus, string>>;
export declare function stageStatusLabel(status: StageStatus): string;
export type CompletionEvidenceKind = 'manual' | 'verified' | 'partial' | 'unverified' | 'unknown';
export interface CompletionEvidence {
    kind: CompletionEvidenceKind;
    label: string;
    detail: string;
}
/** 两步编号，只用于展示；不参与契约比较。 */
export declare function stageOrdinal(index: number): string;
export declare function fallbackStageTitle(index: number): string;
/**
 * 把“已完成”的完成依据说清楚。
 *
 * 人工确认优先于产物：即使用户确认的阶段里登记了未核实产物，也只显示人工确认。
 * 只有 Agent 登记的全部产物都通过验证，才显示“产物已验证”。
 */
export declare function completionEvidence(stage: Pick<StageProgress, 'status' | 'source' | 'artifacts'>): CompletionEvidence | null;
/** 等待或阻断原因必须使用接口返回的原文；原文为空时也要明确说明。 */
export declare function attentionReason(stage: Pick<StageProgress, 'status' | 'note'>): string | null;
