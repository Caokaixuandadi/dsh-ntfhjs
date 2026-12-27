import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { WorkbenchApi } from '../../contracts/api.js'
import { isWorkbenchError } from '../../contracts/errors.js'
import type { ProjectRecord, PromptView, ProgressView, StageId, StageProgress } from '../../contracts/types.js'
import { copyPromptText, describeError } from './clipboard.js'
import type { CopyPromptText } from './clipboard.js'
import {
  attentionReason,
  completionEvidence,
  fallbackStageTitle,
  stageOrdinal,
  stageStatusLabel,
} from './view-model.js'
import type { CompletionEvidenceKind } from './view-model.js'
import { WORKFLOW_STYLES } from './styles.js'

export interface WorkflowGuideProps {
  /** 工作台公共门面。组件只通过它读取项目、进度、提示词，并提交人工确认。 */
  api: WorkbenchApi
  /** 当前查看的项目；父组件切换项目时，界面会丢弃旧项目未完成的请求结果。 */
  projectId: string
  /** 可选的剪贴板窄接口，供宿主或测试注入；默认使用浏览器剪贴板。 */
  copyText?: CopyPromptText
}

type PromptEntry =
  | { status: 'loading' }
  | { status: 'ready'; prompt: PromptView }
  | { status: 'unavailable'; message: string }

type PromptMap = Partial<Record<StageId, PromptEntry>>

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; project: ProjectRecord; progress: ProgressView }
  | {
      status: 'error'
      kind: 'not_found' | 'project_failed' | 'progress_failed'
      message: string
      project?: ProjectRecord
    }

type CopyState =
  | { status: 'idle' }
  | { status: 'copying' }
  | { status: 'success' }
  | { status: 'error'; message: string }

interface IconProps {
  size?: number
}

function IconClipboard({ size = 18 }: IconProps) {
  return (
    <Svg size={size}>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </Svg>
  )
}

function IconCheck({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m20 6-11 11-5-5" />
    </Svg>
  )
}

function IconCheckCircle({ size = 22 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 2.7 2.7L16.2 9" />
    </Svg>
  )
}

function IconAlert({ size = 17 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m10.3 4.7-7.5 13a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3l-7.5-13a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Svg>
  )
}

function IconInfo({ size = 17 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </Svg>
  )
}

function IconClock({ size = 17 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Svg>
  )
}

function IconUserCheck({ size = 19 }: IconProps) {
  return (
    <Svg size={size}>
      <circle cx="9" cy="7" r="4" />
      <path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" />
      <path d="m16 11 2 2 4-4" />
    </Svg>
  )
}

function IconShield({ size = 18 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
      <path d="m9 12 2 2 4-4" />
    </Svg>
  )
}

function IconChevron({ size = 15 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m6 9 6 6 6-6" />
    </Svg>
  )
}

function IconRefresh({ size = 16 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
      <path d="M3 21v-5h5" />
    </Svg>
  )
}

function IconX({ size = 18 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="m18 6-12 12" />
      <path d="M6 6l12 12" />
    </Svg>
  )
}

function IconFolder({ size = 14 }: IconProps) {
  return (
    <Svg size={size}>
      <path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </Svg>
  )
}

function Svg({ size, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className="ntf-wf-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

function WorkflowFrame({ isMock, children }: { isMock: boolean; children: ReactNode }) {
  return (
    <section className="ntf-wf" aria-label="项目流程进度与推荐提示词" data-ntfhjs-workflow="07">
      <style>{WORKFLOW_STYLES}</style>
      {isMock ? (
        <div className="ntf-wf-mockBanner" role="note">
          <IconInfo size={18} />
          <span>模拟数据（非真实工程）：以下内容仅用于界面检查，不会读取或写入本机工程文件。</span>
        </div>
      ) : null}
      {children}
    </section>
  )
}

function StatePanel({
  tone,
  title,
  message,
  projectName,
  busy,
  children,
}: {
  tone: 'loading' | 'error' | 'notice'
  title: string
  message: string
  projectName?: string
  busy?: boolean
  children?: ReactNode
}) {
  return (
    <div className="ntf-wf-card ntf-wf-stateCard" role={tone === 'error' ? 'alert' : 'status'} aria-busy={busy}>
      <div className={`ntf-wf-stateIcon ntf-wf-stateIcon--${tone}`} aria-hidden="true">
        {tone === 'loading' ? <span className="ntf-wf-spinner" /> : tone === 'error' ? <IconAlert size={22} /> : <IconInfo size={22} />}
      </div>
      <div className="ntf-wf-stateCopy">
        <h2 className="ntf-wf-stateTitle">{title}</h2>
        {projectName ? <p className="ntf-wf-stateProject">项目：{projectName}</p> : null}
        <p className="ntf-wf-stateMessage">{message}</p>
        {children ? <div className="ntf-wf-stateActions">{children}</div> : null}
      </div>
    </div>
  )
}

function WorkflowHero({
  project,
  currentStage,
  currentIndex,
  total,
  finished,
  completedCount,
  currentTitle,
}: {
  project: ProjectRecord
  currentStage?: StageProgress
  currentIndex: number
  total: number
  finished: boolean
  completedCount: number
  currentTitle: string
}) {
  const totalLabel = stageOrdinal(Math.max(0, total - 1))
  const statusText = finished
    ? '流程已完成'
    : currentStage
      ? stageStatusLabel(currentStage.status)
      : '当前阶段信息缺失'
  const statusTone = finished ? 'completed' : currentStage ? currentStage.status : 'blocked'

  return (
    <header className="ntf-wf-hero" data-workflow-header="true">
      <div className="ntf-wf-heroMain">
        <div className="ntf-wf-eyebrow">
          <span className="ntf-wf-eyebrowMark" aria-hidden="true" />
          项目工作台
          <span aria-hidden="true">/</span>
          流程进度
        </div>
        <h2 className="ntf-wf-projectName">{project.name}</h2>
        <p className="ntf-wf-directory" title={project.directory}>
          <IconFolder />
          <span>{project.directory.trim() || '未提供工程目录'}</span>
        </p>
      </div>

      <div className="ntf-wf-heroSummary" aria-label="当前阶段与完成数量摘要">
        <div className="ntf-wf-heroCurrent">
          <span className="ntf-wf-summaryLabel">{finished ? '流程状态' : '当前阶段'}</span>
          <span className="ntf-wf-heroStageLine">
            {!finished && currentStage ? (
              <span className="ntf-wf-heroOrdinal">
                阶段 {stageOrdinal(currentIndex)} / {totalLabel}
              </span>
            ) : null}
            <span className="ntf-wf-heroStageTitle">
              {finished ? '全部阶段已完成' : currentStage ? currentTitle : '无法识别当前阶段'}
            </span>
          </span>
          <span className={`ntf-wf-status ntf-wf-status--${statusTone}`}>{statusText}</span>
        </div>
        <div
          className="ntf-wf-heroCount"
          role="status"
          aria-label={`已完成 ${completedCount} / ${total} 个阶段`}
        >
          <span className="ntf-wf-heroCountValue" aria-hidden="true">
            <strong>{completedCount}</strong>
            <span> / {total}</span>
          </span>
          <span className="ntf-wf-heroCountLabel" aria-hidden="true">
            阶段已完成
          </span>
        </div>
      </div>
    </header>
  )
}

function EvidenceBadge({
  label,
  kind,
  detail,
}: {
  label: string
  kind: CompletionEvidenceKind
  detail?: string
}) {
  return (
    <span className={`ntf-wf-evidence ntf-wf-evidence--${kind}`} title={detail}>
      {kind === 'verified' ? (
        <IconShield size={14} />
      ) : kind === 'manual' ? (
        <IconUserCheck size={14} />
      ) : kind === 'unknown' ? (
        <IconInfo size={14} />
      ) : (
        <IconAlert size={13} />
      )}
      {label}
    </span>
  )
}

function StatusBadge({ stage }: { stage: Pick<StageProgress, 'status'> }) {
  return (
    <span className={`ntf-wf-status ntf-wf-status--${stage.status}`}>
      {stageStatusLabel(stage.status)}
    </span>
  )
}

function promptTitle(entry: PromptEntry | undefined, index: number): string {
  if (entry?.status === 'ready') {
    const title = entry.prompt.title.trim()
    if (title) return title
  }
  return fallbackStageTitle(index)
}

function StageContextNote({ stage }: { stage: StageProgress }) {
  const note = attentionReason(stage) ?? stage.note.trim()
  if (!note || stage.status === 'not_started') return null
  const label =
    stage.status === 'blocked'
      ? '阻塞原因'
      : stage.status === 'waiting_user'
        ? '等待原因'
        : stage.status === 'in_progress'
          ? '当前进展'
          : '阶段备注'
  return (
    <div className={`ntf-wf-promptContext ntf-wf-promptContext--${stage.status}`}>
      <span className="ntf-wf-promptContextLabel">{label}</span>
      <span className="ntf-wf-promptContextText">{note}</span>
    </div>
  )
}

function usePromptCopy(text: string, copyText?: CopyPromptText) {
  const [state, setState] = useState<CopyState>({ status: 'idle' })
  const mountedRef = useRef(true)
  const inFlightRef = useRef(false)
  const runIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    // 正文或复制实现变了，旧的“已复制”状态不再适用于新正文。
    runIdRef.current += 1
    inFlightRef.current = false
    setState({ status: 'idle' })
  }, [text, copyText])

  const copy = useCallback(async () => {
    if (inFlightRef.current || !text.trim()) return
    inFlightRef.current = true
    const runId = runIdRef.current
    setState({ status: 'copying' })
    try {
      await copyPromptText(text, copyText)
      if (mountedRef.current && runId === runIdRef.current) setState({ status: 'success' })
    } catch (error) {
      if (mountedRef.current && runId === runIdRef.current) {
        setState({
          status: 'error',
          message: describeError(error, '浏览器未能写入剪贴板，请选中正文后手动复制。'),
        })
      }
    } finally {
      if (runId === runIdRef.current) inFlightRef.current = false
    }
  }, [text, copyText])

  return { state, copy }
}

function CopyFeedback({ state }: { state: CopyState }) {
  return (
    <div
      className={`ntf-wf-copyFeedback ntf-wf-copyFeedback--${state.status}`}
      role="status"
      aria-live={state.status === 'error' ? 'assertive' : 'polite'}
    >
      {state.status === 'idle' ? (
        <span className="ntf-wf-copyHint">只复制纯文本，不会自动发送或执行任何操作。</span>
      ) : state.status === 'copying' ? (
        <span>正在写入剪贴板…</span>
      ) : state.status === 'success' ? (
        <span className="ntf-wf-copySuccess">
          <IconCheck size={15} />
          已复制到剪贴板
        </span>
      ) : (
        <span className="ntf-wf-copyError">
          <IconAlert size={15} />
          复制失败：{state.message}
        </span>
      )}
    </div>
  )
}

function PromptReady({
  prompt,
  copyText,
  variant,
}: {
  prompt: PromptView
  copyText?: CopyPromptText
  variant: 'current' | 'compact'
}) {
  const { state, copy } = usePromptCopy(prompt.text, copyText)
  const buttonLabel = variant === 'current' ? '复制提示词' : '复制此阶段提示词'
  return (
    <>
      <div className="ntf-wf-promptBody">
        <div className="ntf-wf-bodyLabelRow">
          <span>提示词正文</span>
          <span className="ntf-wf-plainTag">纯文本</span>
        </div>
        <pre
          className={`ntf-wf-promptPre ntf-wf-promptPre--${variant}`}
          tabIndex={0}
          aria-label={variant === 'current' ? '当前阶段提示词正文' : '该阶段提示词正文'}
        >
          {prompt.text}
        </pre>
      </div>
      <div className={`ntf-wf-promptFooter ntf-wf-promptFooter--${variant}`}>
        <CopyFeedback state={state} />
        <button
          type="button"
          className={variant === 'current' ? 'ntf-wf-btnPrimary' : 'ntf-wf-btnSecondary'}
          onClick={() => void copy()}
          disabled={state.status === 'copying' || !prompt.text.trim()}
          aria-busy={state.status === 'copying'}
        >
          {state.status === 'copying' ? <span className="ntf-wf-btnSpinner" aria-hidden="true" /> : <IconClipboard size={17} />}
          {buttonLabel}
        </button>
      </div>
    </>
  )
}

function PromptUnavailable({
  variant,
  loading,
  message,
  onRetry,
}: {
  variant: 'current' | 'compact'
  loading: boolean
  message?: string
  onRetry: () => void
}) {
  if (loading) {
    return (
      <div className={`ntf-wf-promptState ntf-wf-promptState--${variant}`} role="status" aria-live="polite">
        <span className="ntf-wf-spinner" aria-hidden="true" />
        <div>
          <p className="ntf-wf-promptStateTitle">{variant === 'current' ? '正在读取当前阶段的推荐提示词…' : '正在读取该阶段的提示词…'}</p>
          <p className="ntf-wf-promptStateMessage">请稍候，界面会按工作台返回的结果展示正文。</p>
        </div>
      </div>
    )
  }
  return (
    <div className={`ntf-wf-promptState ntf-wf-promptState--${variant}`} role="status">
      <span className="ntf-wf-promptStateIcon" aria-hidden="true">
        <IconAlert size={19} />
      </span>
      <div>
        <p className="ntf-wf-promptStateTitle">{variant === 'current' ? '暂时没有可用的推荐提示词' : '该阶段暂时没有可显示的提示词'}</p>
        <p className="ntf-wf-promptStateMessage">{message || '接口没有返回提示词正文，请稍后重试。'}</p>
        <button type="button" className="ntf-wf-btnSecondary ntf-wf-btnSmall" onClick={onRetry}>
          <IconRefresh size={15} />
          重新读取提示词
        </button>
      </div>
    </div>
  )
}

function CurrentPromptCard({
  headingId,
  stage,
  stageIndex,
  total,
  title,
  entry,
  copyText,
  onRetry,
}: {
  headingId: string
  stage: StageProgress
  stageIndex: number
  total: number
  title: string
  entry: PromptEntry | undefined
  copyText?: CopyPromptText
  onRetry: () => void
}) {
  const ready = entry?.status === 'ready' ? entry.prompt : undefined
  const loading = entry === undefined || entry.status === 'loading'
  return (
    <section
      className="ntf-wf-card ntf-wf-promptCard"
      aria-labelledby={headingId}
      aria-busy={loading || undefined}
      data-current-prompt="true"
      data-stage-id={stage.id}
    >
      <div className="ntf-wf-promptHeading">
        <div className="ntf-wf-promptHeadingText">
          <div className="ntf-wf-promptKicker">
            <IconClipboard size={16} />
            当前阶段 · 推荐提示词
            <span className="ntf-wf-stageRange">阶段 {stageOrdinal(stageIndex)} / {stageOrdinal(Math.max(0, total - 1))}</span>
          </div>
          <h3 id={headingId} className="ntf-wf-promptTitle">
            {ready ? ready.title.trim() || title : title}
          </h3>
          <p className="ntf-wf-promptApplicability">
            适用于当前阶段。复制后粘贴给此项目的 Agent；工作台不会自动发送或执行，也不会改动工程文件。
          </p>
        </div>
        <StatusBadge stage={stage} />
      </div>
      <StageContextNote stage={stage} />
      {ready && ready.text.trim() ? (
        <PromptReady prompt={ready} copyText={copyText} variant="current" />
      ) : (
        <PromptUnavailable
          variant="current"
          loading={loading}
          message={entry?.status === 'unavailable' ? entry.message : undefined}
          onRetry={onRetry}
        />
      )}
    </section>
  )
}

function FinishedPanel({ headingId }: { headingId: string }) {
  return (
    <section className="ntf-wf-card ntf-wf-finished" role="status" aria-labelledby={headingId} data-workflow-finished="true">
      <div className="ntf-wf-finishedIcon" aria-hidden="true">
        <IconCheck size={26} />
      </div>
      <div>
        <div className="ntf-wf-eyebrow">流程已完成</div>
        <h3 id={headingId} className="ntf-wf-finishedTitle">
          流程已完成
        </h3>
        <p className="ntf-wf-finishedText">
          八个阶段都已完成，不再显示空的推荐提示词。你可以查看各阶段的完成依据与产物记录。
        </p>
      </div>
    </section>
  )
}

function ManualConfirmSection({
  headingId,
  helpId,
  stage,
  supported,
  onOpen,
}: {
  headingId: string
  helpId: string
  stage: StageProgress
  supported: boolean
  onOpen: () => void
}) {
  return (
    <section
      className="ntf-wf-card ntf-wf-manualCard"
      aria-labelledby={headingId}
      data-manual-section={stage.id}
    >
      <div className="ntf-wf-manualIcon" aria-hidden="true">
        <IconUserCheck size={21} />
      </div>
      <div className="ntf-wf-manualText">
        <h3 id={headingId} className="ntf-wf-manualTitle">
          已自行完成这一阶段？
        </h3>
        <p id={helpId} className="ntf-wf-manualDesc">
          如果 Agent 暂时无法自动登记，而你已亲自完成，可以在这里提交人工确认。人工确认只表示由你手工确认，不会被当成产物已验证，也不会自动完成后面的阶段。
        </p>
        {!supported ? (
          <p className="ntf-wf-manualWarn" role="note">
            当前工作台后端未提供人工确认操作，因此此功能暂不可用。
          </p>
        ) : null}
      </div>
      <button
        type="button"
        className="ntf-wf-btnSecondary ntf-wf-manualButton"
        onClick={onOpen}
        disabled={!supported}
        aria-describedby={helpId}
      >
        <IconUserCheck size={17} />
        手动确认此阶段
      </button>
    </section>
  )
}

function Artifacts({ stage }: { stage: StageProgress }) {
  if (stage.artifacts.length === 0) {
    return <p className="ntf-wf-emptyText">该阶段没有登记产物项目。</p>
  }
  return (
    <ul className="ntf-wf-artifacts" aria-label="阶段产物记录">
      {stage.artifacts.map((artifact, index) => (
        <li className="ntf-wf-artifact" key={`${artifact.path}-${index}`}>
          <span className={`ntf-wf-artifactBadge ntf-wf-artifactBadge--${artifact.verified ? 'verified' : 'unverified'}`}>
            {artifact.verified ? '已验证' : '未核实'}
          </span>
          <span className="ntf-wf-artifactLabel">{artifact.label?.trim() || '未命名产物'}</span>
          <code className="ntf-wf-artifactPath">{artifact.path}</code>
        </li>
      ))}
    </ul>
  )
}

function StageDetail({
  stage,
  stageIndex,
  total,
  title,
  entry,
  detailId,
  prompts,
  onClose,
  onRetryPrompt,
  copyText,
}: {
  stage: StageProgress
  stageIndex: number
  total: number
  title: string
  entry: PromptEntry | undefined
  detailId: string
  prompts: PromptMap
  onClose: () => void
  onRetryPrompt: (stageId: StageId) => void
  copyText?: CopyPromptText
}) {
  const evidence = completionEvidence(stage)
  const loading = entry === undefined || entry.status === 'loading'
  return (
    <section id={detailId} className="ntf-wf-stageDetail" aria-label={`阶段 ${stageOrdinal(stageIndex)} ${title} 的详情`}>
      <div className="ntf-wf-detailTop">
        <div>
          <div className="ntf-wf-detailKicker">
            阶段 {stageOrdinal(stageIndex)} / {stageOrdinal(Math.max(0, total - 1))} · {stageStatusLabel(stage.status)}
            <span className="ntf-wf-notCurrentTag">非当前阶段</span>
          </div>
          <h4 className="ntf-wf-detailTitle">
            {prompts[stage.id]?.status === 'ready'
              ? promptTitle(prompts[stage.id], stageIndex)
              : title}
          </h4>
        </div>
        <button type="button" className="ntf-wf-closeLink" onClick={onClose} aria-label="收起阶段详情">
          <IconX size={16} />
          收起
        </button>
      </div>

      <div className="ntf-wf-detailGrid">
        <div className="ntf-wf-detailInfo">
          <div className="ntf-wf-detailBlock">
            <div className="ntf-wf-blockLabel">进度与完成依据</div>
            {evidence ? (
              <div className="ntf-wf-evidenceDetail">
                <EvidenceBadge label={evidence.label} kind={evidence.kind} detail={evidence.detail} />
                <p className="ntf-wf-detailNote">{evidence.detail}</p>
              </div>
            ) : null}
            <p className="ntf-wf-detailNote ntf-wf-detailNote--main">
              {stage.note.trim() || (stage.status === 'not_started' ? '尚未开始这一阶段。' : '暂无补充说明。')}
            </p>
          </div>
          <div className="ntf-wf-detailBlock">
            <div className="ntf-wf-blockLabel">产物记录</div>
            <Artifacts stage={stage} />
          </div>
        </div>

        <div className="ntf-wf-promptPanel">
          <div className="ntf-wf-promptPanelHead">
            <span className="ntf-wf-promptPanelTitle">
              <IconClipboard size={16} />
              阶段提示词
            </span>
            <span className="ntf-wf-promptPanelHint">非当前默认推荐，仅供查看</span>
          </div>
          {entry?.status === 'ready' && entry.prompt.text.trim() ? (
            <PromptReady prompt={entry.prompt} copyText={copyText} variant="compact" />
          ) : (
            <PromptUnavailable
              variant="compact"
              loading={loading}
              message={entry?.status === 'unavailable' ? entry.message : undefined}
              onRetry={() => onRetryPrompt(stage.id)}
            />
          )}
        </div>
      </div>
    </section>
  )
}

function ProgressPanel({
  stages,
  prompts,
  currentStageId,
  expandedStageId,
  expandedStage,
  expandedIndex,
  detailId,
  headingId,
  onToggle,
  onRetryPrompt,
  onCloseDetail,
  copyText,
}: {
  stages: StageProgress[]
  prompts: PromptMap
  currentStageId: StageId | null
  expandedStageId: StageId | null
  expandedStage?: StageProgress
  expandedIndex: number
  detailId: string
  headingId: string
  onToggle: (stageId: StageId) => void
  onRetryPrompt: (stageId: StageId) => void
  onCloseDetail: () => void
  copyText?: CopyPromptText
}) {
  const total = stages.length
  return (
    <section className="ntf-wf-card ntf-wf-stepsCard" aria-labelledby={headingId}>
      <div className="ntf-wf-panelHead">
        <div>
          <div className="ntf-wf-eyebrow">全流程</div>
          <h3 id={headingId} className="ntf-wf-panelTitle">
            八阶段进度
          </h3>
        </div>
        <span className="ntf-wf-panelHint">点选非当前阶段，可展开查看说明与提示词</span>
      </div>

      <ol className="ntf-wf-steps" aria-label="八个阶段的流程进度">
        {stages.map((stage, index) => {
          const isCurrent = stage.id === currentStageId
          const isExpanded = !isCurrent && stage.id === expandedStageId
          const title = promptTitle(prompts[stage.id], index)
          const evidence = completionEvidence(stage)
          const reason = attentionReason(stage)
          const note = stage.note.trim()
          const classes = [
            'ntf-wf-step',
            isCurrent ? 'ntf-wf-step--current' : '',
            isExpanded ? 'ntf-wf-step--expanded' : '',
          ]
            .filter(Boolean)
            .join(' ')

          const body = (
            <>
              <span className="ntf-wf-stepHead">
                <span className="ntf-wf-stepLead">
                  <span className="ntf-wf-stepNumber" aria-hidden="true">
                    {stageOrdinal(index)}
                  </span>
                  <span className="ntf-wf-stepTitle">{title}</span>
                </span>
                <StatusBadge stage={stage} />
              </span>
              <span className="ntf-wf-stepMeta">
                {isCurrent ? <span className="ntf-wf-currentTag">当前阶段</span> : null}
                {evidence ? <EvidenceBadge label={evidence.label} kind={evidence.kind} detail={evidence.detail} /> : null}
                {!isCurrent ? (
                  <span className="ntf-wf-stepAction" aria-hidden="true">
                    {isExpanded ? '收起提示词' : '查看提示词'}
                    <span className={`ntf-wf-chevron${isExpanded ? ' ntf-wf-chevron--open' : ''}`}>
                      <IconChevron size={14} />
                    </span>
                  </span>
                ) : null}
              </span>
              {reason ? (
                <span className={`ntf-wf-reason ntf-wf-reason--${stage.status}`}>
                  <span className="ntf-wf-reasonLabel">{stage.status === 'blocked' ? '阻塞原因' : '等待原因'}</span>
                  <span className="ntf-wf-reasonText">{reason}</span>
                </span>
              ) : stage.status === 'in_progress' && note ? (
                <span className="ntf-wf-stepNote">{note}</span>
              ) : null}
            </>
          )

          return (
            <li className="ntf-wf-stepItem" key={stage.id}>
              {isCurrent ? (
                <div
                  className={classes}
                  data-stage-id={stage.id}
                  data-status={stage.status}
                  data-current="true"
                  aria-current="step"
                >
                  {body}
                </div>
              ) : (
                <button
                  type="button"
                  className={classes}
                  data-stage-id={stage.id}
                  data-status={stage.status}
                  aria-expanded={isExpanded}
                  aria-controls={detailId}
                  onClick={() => onToggle(stage.id)}
                >
                  {body}
                </button>
              )}
            </li>
          )
        })}
      </ol>

      {expandedStage ? (
        <StageDetail
          stage={expandedStage}
          stageIndex={expandedIndex}
          total={total}
          title={promptTitle(prompts[expandedStage.id], expandedIndex)}
          entry={prompts[expandedStage.id]}
          detailId={detailId}
          prompts={prompts}
          onClose={onCloseDetail}
          onRetryPrompt={onRetryPrompt}
          copyText={copyText}
        />
      ) : null}
    </section>
  )
}

function ManualConfirmDialog({
  stageId,
  stageTitle,
  ordinal,
  total,
  onCancel,
  onConfirm,
}: {
  stageId: StageId
  stageTitle: string
  ordinal: number
  total: number
  onCancel: () => void
  onConfirm: (note: string) => Promise<void>
}) {
  const titleId = useId()
  const descriptionId = useId()
  const infoId = useId()
  const noteId = useId()
  const noteHintId = useId()
  const errorId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<Element | null>(null)
  const callbacksRef = useRef({ onCancel, onConfirm })
  callbacksRef.current = { onCancel, onConfirm }
  const [checked, setChecked] = useState(false)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submittingRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    openerRef.current = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })

    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (!dialog) return
      if (event.key === 'Escape') {
        if (submittingRef.current) return
        event.preventDefault()
        event.stopPropagation()
        callbacksRef.current.onCancel()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      mountedRef.current = false
      document.removeEventListener('keydown', handleKeyDown, true)
      const opener = openerRef.current as HTMLElement | null
      if (opener && typeof opener.focus === 'function' && opener.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [])

  const requestCancel = () => {
    if (submittingRef.current) return
    callbacksRef.current.onCancel()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!checked || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    try {
      await callbacksRef.current.onConfirm(note.trim())
      if (mountedRef.current) setSubmitting(false)
    } catch (submitError) {
      if (mountedRef.current) {
        setError(describeError(submitError, '人工确认未能提交，请稍后重试。'))
        setSubmitting(false)
      }
    } finally {
      submittingRef.current = false
    }
  }

  const handleOverlayPointerDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) requestCancel()
  }

  const modal = (
    <div className="ntf-wf-modalOverlay" onMouseDown={handleOverlayPointerDown}>
      <div
        ref={dialogRef}
        className="ntf-wf-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${descriptionId} ${infoId}`}
        tabIndex={-1}
        data-manual-confirm-dialog={stageId}
      >
        <div className="ntf-wf-dialogTop">
          <div className="ntf-wf-dialogIcon" aria-hidden="true">
            <IconUserCheck size={22} />
          </div>
          <div className="ntf-wf-dialogTopText">
            <div className="ntf-wf-eyebrow">人工确认</div>
            <h2 id={titleId} className="ntf-wf-dialogTitle">
              手动确认此阶段
            </h2>
          </div>
          <button
            type="button"
            className="ntf-wf-iconBtn"
            onClick={requestCancel}
            disabled={submitting}
            aria-label="关闭人工确认对话框"
          >
            <IconX size={18} />
          </button>
        </div>

        <div className="ntf-wf-dialogStage">
          <span className="ntf-wf-dialogOrdinal" aria-hidden="true">
            {stageOrdinal(ordinal)}
          </span>
          <div>
            <div className="ntf-wf-dialogStageLabel">
              将标记为“已完成”的阶段 · 共 {stageOrdinal(Math.max(0, total - 1))} 个阶段
            </div>
            <div className="ntf-wf-dialogStageTitle">{stageTitle}</div>
          </div>
        </div>

        <p id={descriptionId} className="ntf-wf-dialogLead">
          确认后，工作台会把这一阶段标记为“已完成”，完成来源记为“人工确认”。
        </p>
        <div id={infoId} className="ntf-wf-dialogInfo">
          <IconShield size={19} />
          <p>人工确认只表示你已自行核对该阶段。它不会把任何产物标记为“已验证”，也不会自动确认后续阶段。</p>
        </div>

        <form className="ntf-wf-dialogForm" onSubmit={(event) => void handleSubmit(event)} noValidate>
          <label className={`ntf-wf-check${submitting ? ' ntf-wf-check--disabled' : ''}`}>
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              disabled={submitting}
            />
            <span>我已手动确认此阶段完成</span>
          </label>

          <label htmlFor={noteId} className="ntf-wf-fieldLabel">
            确认说明 <span className="ntf-wf-optional">选填</span>
          </label>
          <textarea
            id={noteId}
            className="ntf-wf-textarea"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            disabled={submitting}
            rows={3}
            placeholder="例如：我已人工核对房间清单，可以进入下一阶段。"
            aria-describedby={`${noteHintId}${error ? ` ${errorId}` : ''}`}
          />
          <p id={noteHintId} className="ntf-wf-fieldHint">
            可填写核对依据或备注；留空时不会提交空说明。
          </p>

          {error ? (
            <div id={errorId} className="ntf-wf-dialogError" role="alert">
              <IconAlert size={17} />
              <span>提交失败：{error}</span>
            </div>
          ) : null}

          <div className="ntf-wf-dialogActions">
            <button type="button" className="ntf-wf-btnSecondary" onClick={requestCancel} disabled={submitting}>
              取消
            </button>
            <button type="submit" className="ntf-wf-btnPrimary" disabled={!checked || submitting} aria-busy={submitting}>
              {submitting ? <span className="ntf-wf-btnSpinner" aria-hidden="true" /> : <IconUserCheck size={17} />}
              {submitting ? '正在提交…' : '确认已完成'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  return createPortal(modal, document.body)
}

/**
 * 项目流程进度、当前阶段推荐提示词、其他阶段提示词与人工确认入口。
 * 组件不持有真实业务状态；完成与否始终以 WorkbenchApi 返回的进度为准。
 */
export function WorkflowGuide(props: WorkflowGuideProps) {
  return <WorkflowGuideInstance key={props.projectId} {...props} />
}

function WorkflowGuideInstance({ api, projectId, copyText }: WorkflowGuideProps) {
  const uid = useId()
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [prompts, setPrompts] = useState<PromptMap>({})
  const [expandedStageId, setExpandedStageId] = useState<StageId | null>(null)
  const [dialogStageId, setDialogStageId] = useState<StageId | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [announcement, setAnnouncement] = useState('')

  const aliveRef = useRef(true)
  const loadGenerationRef = useRef(0)
  const promptRequestRef = useRef<Partial<Record<StageId, number>>>({})
  const contextRef = useRef({ api, projectId })
  if (contextRef.current.api !== api || contextRef.current.projectId !== projectId) {
    contextRef.current = { api, projectId }
  }

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const loadPrompt = useCallback(
    async (stageId: StageId) => {
      if (!aliveRef.current) return
      const requestId = (promptRequestRef.current[stageId] ?? 0) + 1
      promptRequestRef.current[stageId] = requestId
      setPrompts((previous) => ({ ...previous, [stageId]: { status: 'loading' } }))
      try {
        const prompt = await api.getPrompt(projectId, stageId)
        if (!aliveRef.current || promptRequestRef.current[stageId] !== requestId) return
        if (!prompt || typeof prompt.text !== 'string' || !prompt.text.trim()) {
          setPrompts((previous) => ({
            ...previous,
            [stageId]: { status: 'unavailable', message: '接口没有返回可用的提示词正文，请稍后重试。' },
          }))
          return
        }
        if (prompt.stageId !== stageId) {
          setPrompts((previous) => ({
            ...previous,
            [stageId]: { status: 'unavailable', message: '读取到的提示词不属于这一阶段，请重新读取。' },
          }))
          return
        }
        setPrompts((previous) => ({ ...previous, [stageId]: { status: 'ready', prompt } }))
      } catch (error) {
        if (!aliveRef.current || promptRequestRef.current[stageId] !== requestId) return
        setPrompts((previous) => ({
          ...previous,
          [stageId]: {
            status: 'unavailable',
            message: describeError(error, '未能读取这一阶段的提示词，请稍后重试。'),
          },
        }))
      }
    },
    [api, projectId],
  )

  useEffect(() => {
    let cancelled = false
    const generation = ++loadGenerationRef.current
    for (const key of Object.keys(promptRequestRef.current)) {
      const stageId = key as StageId
      promptRequestRef.current[stageId] = (promptRequestRef.current[stageId] ?? 0) + 1
    }
    setLoad({ status: 'loading' })
    setPrompts({})
    setExpandedStageId(null)
    setDialogStageId(null)
    setAnnouncement('')

    void (async () => {
      const [projectResult, progressResult] = await Promise.allSettled([
        api.getProject(projectId),
        api.getProgress(projectId),
      ])
      if (cancelled || !aliveRef.current || generation !== loadGenerationRef.current) return

      if (projectResult.status === 'rejected' || progressResult.status === 'rejected') {
        const failure = projectResult.status === 'rejected' ? projectResult.reason : progressResult.status === 'rejected' ? progressResult.reason : undefined
        const kind: 'not_found' | 'project_failed' | 'progress_failed' = isWorkbenchError(failure) && failure.code === 'PROJECT_NOT_FOUND'
          ? 'not_found'
          : projectResult.status === 'rejected'
            ? 'project_failed'
            : 'progress_failed'
        const fallback =
          kind === 'not_found'
            ? '找不到该工程。'
            : kind === 'project_failed'
              ? '无法读取项目资料，请稍后重试。'
              : '无法读取阶段进度，请稍后重试。'
        setLoad({
          status: 'error',
          kind,
          message: describeError(failure, fallback),
          ...(projectResult.status === 'fulfilled' ? { project: projectResult.value } : {}),
        })
        return
      }

      const project = projectResult.value
      const progress = progressResult.value
      if (project.id !== projectId || progress.projectId !== projectId) {
        setLoad({
          status: 'error',
          kind: 'progress_failed',
          message: '读到的项目资料或进度不属于当前项目，请重新加载。',
        })
        return
      }

      setLoad({ status: 'ready', project, progress })
      for (const stage of progress.stages) {
        void loadPrompt(stage.id)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [api, projectId, reloadKey, loadPrompt])

  const currentStageId = load.status === 'ready' ? load.progress.currentStageId : null

  useEffect(() => {
    if (load.status !== 'ready' || !currentStageId) return
    if (prompts[currentStageId]) return
    void loadPrompt(currentStageId)
  }, [load.status, currentStageId, prompts, loadPrompt])

  const handleToggleStage = useCallback((stageId: StageId) => {
    setExpandedStageId((previous) => (previous === stageId ? null : stageId))
  }, [])

  const handleRetryPrompt = useCallback(
    (stageId: StageId) => {
      void loadPrompt(stageId)
    },
    [loadPrompt],
  )

  const handleConfirmManual = useCallback(
    async (note: string) => {
      if (!dialogStageId) return
      const context = contextRef.current
      const generation = loadGenerationRef.current
      const trimmedNote = note.trim()
      const response = await api.reportStage({
        projectId,
        stageId: dialogStageId,
        status: 'completed',
        source: 'user',
        ...(trimmedNote ? { note: trimmedNote } : {}),
      })
      if (!aliveRef.current || contextRef.current !== context || generation !== loadGenerationRef.current) return
      if (!response || response.projectId !== projectId) {
        throw new Error('工作台返回了其他项目的进度，界面未更新，请重新加载后重试。')
      }
      setLoad((previous) => {
        if (previous.status !== 'ready' || previous.project.id !== projectId) return previous
        return { ...previous, progress: response }
      })
      setDialogStageId(null)
      setExpandedStageId(null)
      setAnnouncement('已提交人工确认，流程进度已按工作台返回的结果更新。')
    },
    [api, dialogStageId, projectId],
  )

  if (load.status === 'loading') {
    return (
      <WorkflowFrame isMock={api.mode === 'mock'}>
        <StatePanel
          tone="loading"
          busy
          title="正在加载项目进度…"
          message="正在读取项目资料、八个阶段的进度与推荐提示词。"
        />
      </WorkflowFrame>
    )
  }

  if (load.status === 'error') {
    return (
      <WorkflowFrame isMock={api.mode === 'mock'}>
        <div data-workflow-error={load.kind}>
          <StatePanel
            tone="error"
            title={load.kind === 'not_found' ? '找不到这个项目' : load.kind === 'progress_failed' ? '进度读取失败' : '项目资料读取失败'}
            projectName={load.project?.name}
            message={load.message}
          >
            <button type="button" className="ntf-wf-btnSecondary" onClick={() => setReloadKey((value) => value + 1)}>
              <IconRefresh size={16} />
              重新加载
            </button>
          </StatePanel>
        </div>
      </WorkflowFrame>
    )
  }

  const { project, progress } = load
  const stages = progress.stages
  const total = stages.length
  const finished = progress.currentStageId === null
  const completedCount = stages.filter((stage) => stage.status === 'completed').length
  const currentIndex = finished ? -1 : stages.findIndex((stage) => stage.id === progress.currentStageId)
  const currentStage = currentIndex >= 0 ? stages[currentIndex] : undefined
  const currentTitle = currentStage ? promptTitle(prompts[currentStage.id], currentIndex) : ''
  const manualSupported = typeof api.reportStage === 'function'

  const expandedIndex = expandedStageId ? stages.findIndex((stage) => stage.id === expandedStageId) : -1
  const expandedStage =
    expandedIndex >= 0 && expandedStageId !== progress.currentStageId ? stages[expandedIndex] : undefined

  const dialogIndex = dialogStageId ? stages.findIndex((stage) => stage.id === dialogStageId) : -1
  const dialogStage =
    dialogIndex >= 0 && dialogStageId === progress.currentStageId ? stages[dialogIndex] : undefined
  const dialogTitle = dialogStage ? promptTitle(prompts[dialogStage.id], dialogIndex) : ''

  const stepsTitleId = `${uid}-steps-title`
  const currentPromptTitleId = `${uid}-current-prompt-title`
  const finishedTitleId = `${uid}-finished-title`
  const manualHeadingId = `${uid}-manual-heading`
  const manualHelpId = `${uid}-manual-help`
  const detailId = `${uid}-stage-detail`

  return (
    <WorkflowFrame isMock={api.mode === 'mock'}>
      <WorkflowHero
        project={project}
        currentStage={currentStage}
        currentIndex={currentIndex}
        total={total}
        finished={finished}
        completedCount={completedCount}
        currentTitle={currentTitle}
      />

      {finished ? (
        <FinishedPanel headingId={finishedTitleId} />
      ) : currentStage ? (
        <CurrentPromptCard
          headingId={currentPromptTitleId}
          stage={currentStage}
          stageIndex={currentIndex}
          total={total}
          title={currentTitle}
          entry={prompts[currentStage.id]}
          copyText={copyText}
          onRetry={() => void loadPrompt(currentStage.id)}
        />
      ) : (
        <div data-workflow-invalid-current="true">
          <StatePanel
            tone="notice"
            title="当前阶段信息不完整"
            message="工作台返回的当前阶段不在阶段列表中，因此没有展示推荐提示词。请重新加载进度。"
          >
            <button type="button" className="ntf-wf-btnSecondary" onClick={() => setReloadKey((value) => value + 1)}>
              <IconRefresh size={16} />
              重新加载
            </button>
          </StatePanel>
        </div>
      )}

      {!finished && currentStage ? (
        <ManualConfirmSection
          headingId={manualHeadingId}
          helpId={manualHelpId}
          stage={currentStage}
          supported={manualSupported}
          onOpen={() => {
            setAnnouncement('')
            setDialogStageId(currentStage.id)
          }}
        />
      ) : null}

      <ProgressPanel
        stages={stages}
        prompts={prompts}
        currentStageId={progress.currentStageId}
        expandedStageId={expandedStageId}
        expandedStage={expandedStage}
        expandedIndex={expandedIndex}
        detailId={detailId}
        headingId={stepsTitleId}
        onToggle={handleToggleStage}
        onRetryPrompt={handleRetryPrompt}
        onCloseDetail={() => setExpandedStageId(null)}
        copyText={copyText}
      />

      <span className="ntf-wf-visuallyHidden" role="status" aria-live="polite">
        {announcement}
      </span>

      {dialogStage && dialogStageId ? (
        <ManualConfirmDialog
          key={dialogStageId}
          stageId={dialogStageId}
          stageTitle={dialogTitle}
          ordinal={dialogIndex + 1}
          total={total}
          onCancel={() => setDialogStageId(null)}
          onConfirm={handleConfirmManual}
        />
      ) : null}
    </WorkflowFrame>
  )
}
