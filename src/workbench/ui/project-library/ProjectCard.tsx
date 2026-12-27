/**
 * 单个项目卡片：名称、目录、创建/最近修改时间、阶段进度。
 * 整卡可点打开项目；卡片内的“重试”“打开项目”按钮各自 stopPropagation，避免误触发。
 */
import type { ProjectRecord } from '../../contracts/types.js'
import { formatDateTime, stageStatusLabel } from './model.js'
import type { ProjectProgressState } from './useProjectLibrary.js'
import { ArrowRightIcon, BuildingIcon, FolderIcon, RefreshIcon } from './icons.js'

export interface ProjectCardProps {
  project: ProjectRecord
  /** 仅用于给图标块轮换配色，不参与逻辑。 */
  index: number
  /** undefined 等同 loading（列表刚 ready、进度请求尚未落状态的一帧）。 */
  progress: ProjectProgressState | undefined
  onOpen: (projectId: string) => void
  onRetryProgress: (projectId: string) => void
}

const TONES = ['blue', 'teal', 'amber', 'rose'] as const

export function ProjectCard({ project, index, progress, onOpen, onRetryProgress }: ProjectCardProps) {
  const tone = TONES[((index % TONES.length) + TONES.length) % TONES.length] ?? 'blue'
  const state: ProjectProgressState = progress ?? { status: 'loading' }
  const name = project.name

  return (
    <article
      className="ntfhjs-pl-card"
      aria-label={`项目：${name}`}
      data-project-id={project.id}
      onClick={() => onOpen(project.id)}
    >
      <div className="ntfhjs-pl-card-head">
        <span className={`ntfhjs-pl-tile ntfhjs-pl-tone--${tone}`} aria-hidden="true">
          <BuildingIcon />
        </span>
        <div className="ntfhjs-pl-card-titles">
          <h3 className="ntfhjs-pl-card-name">{name}</h3>
          <p className="ntfhjs-pl-dir" title={project.directory}>
            <FolderIcon className="ntfhjs-pl-dir-icon" />
            <span className="ntfhjs-pl-dir-text">{project.directory}</span>
          </p>
        </div>
      </div>

      <div className="ntfhjs-pl-progress">
        {state.status === 'loading' ? (
          <div className="ntfhjs-pl-progress-loading" role="status">
            <span className="ntfhjs-pl-bar ntfhjs-pl-bar--pending" aria-hidden="true" />
            <span>正在读取阶段进度…</span>
          </div>
        ) : null}

        {state.status === 'error' ? (
          <div className="ntfhjs-pl-progress-error">
            <div className="ntfhjs-pl-progress-error-head">
              <span className="ntfhjs-pl-chip ntfhjs-pl-chip--warn">进度暂不可用</span>
              <button
                type="button"
                className="ntfhjs-pl-link-btn"
                onClick={(event) => {
                  event.stopPropagation()
                  onRetryProgress(project.id)
                }}
                aria-label={`重试读取「${name}」的阶段进度`}
              >
                <RefreshIcon />
                重试
              </button>
            </div>
            <p className="ntfhjs-pl-progress-error-msg">{state.message}</p>
          </div>
        ) : null}

        {state.status === 'ready' ? (
          <>
            <div className="ntfhjs-pl-progress-top">
              <span className="ntfhjs-pl-progress-caption">阶段进度</span>
              <span className="ntfhjs-pl-progress-count">
                <strong>{state.summary.completed}</strong> / {state.summary.total} 已完成
              </span>
            </div>
            <div
              className="ntfhjs-pl-bar"
              role="progressbar"
              aria-label={`「${name}」阶段完成度`}
              aria-valuemin={0}
              aria-valuemax={state.summary.total}
              aria-valuenow={state.summary.completed}
              aria-valuetext={`已完成 ${state.summary.completed} / ${state.summary.total} 个阶段`}
            >
              <span className="ntfhjs-pl-bar-fill" style={{ width: `${state.summary.percent}%` }} />
            </div>
            {state.summary.allCompleted ? (
              <p className="ntfhjs-pl-current ntfhjs-pl-current--done">
                <span className="ntfhjs-pl-dot" aria-hidden="true" />
                全部 {state.summary.total} 个阶段已完成
              </p>
            ) : state.summary.currentStageId ? (
              <p className="ntfhjs-pl-current">
                <span
                  className={`ntfhjs-pl-dot ntfhjs-pl-dot--${state.summary.currentStatus ?? 'not_started'}`}
                  aria-hidden="true"
                />
                <span className="ntfhjs-pl-current-label">
                  当前阶段：<strong>{state.summary.currentStageLabel}</strong>
                </span>
                {state.summary.currentStatus ? (
                  <span className={`ntfhjs-pl-chip ntfhjs-pl-chip--${state.summary.currentStatus}`}>
                    {stageStatusLabel(state.summary.currentStatus)}
                  </span>
                ) : null}
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      <div className="ntfhjs-pl-card-foot">
        <div className="ntfhjs-pl-times">
          <span title={project.createdAt}>
            创建于 <time dateTime={project.createdAt}>{formatDateTime(project.createdAt)}</time>
          </span>
          <span title={project.updatedAt}>
            最近修改 <time dateTime={project.updatedAt}>{formatDateTime(project.updatedAt)}</time>
          </span>
        </div>
        <button
          type="button"
          className="ntfhjs-pl-open-btn"
          onClick={(event) => {
            event.stopPropagation()
            onOpen(project.id)
          }}
          aria-label={`打开项目「${name}」`}
        >
          打开项目
          <ArrowRightIcon />
        </button>
      </div>
    </article>
  )
}
