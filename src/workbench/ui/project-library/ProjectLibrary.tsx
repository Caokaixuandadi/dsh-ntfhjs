/**
 * 06 项目库主组件：项目列表 / 空态 / 加载态 / 错误重试 / 新建项目入口。
 *
 * 公开 props：
 *   api          必填，只通过 WorkbenchApi 门面取数与创建（mode === 'mock' 时显著标注模拟数据）。
 *   onOpenProject 可选；用户点击已有项目、或新建成功后，以项目 id 调用，由 09 负责进入详情视图。
 *   className    可选；拼到根节点上，方便 09 调整外边距。
 */
import { useCallback, useId, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { WorkbenchApi } from '../../contracts/api.js'
import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js'
import type { DirectoryPicker } from '../directory-choice.js'
import { NewProjectDialog } from './NewProjectDialog.js'
import { ProjectCard } from './ProjectCard.js'
import { AlertIcon, InfoIcon, PlusIcon, RefreshIcon } from './icons.js'
import { MOCK_BADGE_TEXT, mockNoticeDetail } from './model.js'
import { useProjectLibrary } from './useProjectLibrary.js'
import { PROJECT_LIBRARY_CSS } from './styles.js'

export interface ProjectLibraryProps {
  api: WorkbenchApi
  /** 打开项目（进入项目详情路由/视图）。点卡片、点“打开项目”或新建成功后调用。 */
  onOpenProject?: (projectId: string) => void
  className?: string
  /** 可选的文件夹选择器；不传/为 null 时新建弹窗只保留绝对路径手动输入。 */
  pickDirectory?: DirectoryPicker | null
}

type NewProjectTrigger = (event: ReactMouseEvent<HTMLButtonElement>) => void

function LibraryLoading() {
  return (
    <div className="ntfhjs-pl-loading" role="status" aria-live="polite" aria-busy="true">
      <span className="ntfhjs-pl-sr-only">正在读取项目列表…</span>
      <div className="ntfhjs-pl-list-head" aria-hidden="true">
        <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--title" />
        <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--count" />
      </div>
      <div className="ntfhjs-pl-grid" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <div key={index} className="ntfhjs-pl-card ntfhjs-pl-card--skeleton">
            <div className="ntfhjs-pl-card-head">
              <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--tile" />
              <div className="ntfhjs-pl-card-titles">
                <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--name" />
                <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--dir" />
              </div>
            </div>
            <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--bar" />
            <span className="ntfhjs-pl-skeleton ntfhjs-pl-skeleton--meta" />
          </div>
        ))}
      </div>
    </div>
  )
}

function LibraryEmpty({ onNew }: { onNew: NewProjectTrigger }) {
  return (
    <div className="ntfhjs-pl-state ntfhjs-pl-state--empty">
      <span className="ntfhjs-pl-state-icon ntfhjs-pl-state-icon--empty" aria-hidden="true">
        <PlusIcon width={30} height={30} />
      </span>
      <h2 className="ntfhjs-pl-state-title">还没有项目</h2>
      <p className="ntfhjs-pl-state-text">
        新建一个负荷计算项目，填写名称并绑定工程目录，就可以按八个阶段推进，直到生成简略表与工程计算书。
      </p>
      <ol className="ntfhjs-pl-empty-steps">
        <li>填写项目名称</li>
        <li>绑定或自动创建独立目录</li>
        <li>按八个阶段逐步计算</li>
      </ol>
      <button type="button" className="ntfhjs-pl-btn ntfhjs-pl-btn--primary ntfhjs-pl-btn--lg" onClick={onNew}>
        <PlusIcon />
        新建项目
      </button>
      <p className="ntfhjs-pl-empty-note">
        不存在的目录会自动创建；已有目录只做绑定，不会改动其中的文件。
      </p>
    </div>
  )
}

interface LibraryErrorProps {
  message: string
  code: string | null
  onRetry: () => void
}

function LibraryError({ message, code, onRetry }: LibraryErrorProps) {
  return (
    <div className="ntfhjs-pl-state ntfhjs-pl-state--error">
      <span className="ntfhjs-pl-state-icon ntfhjs-pl-state-icon--error" aria-hidden="true">
        <AlertIcon width={30} height={30} />
      </span>
      <div className="ntfhjs-pl-state-alert" role="alert">
        <h2 className="ntfhjs-pl-state-title">项目列表读取失败</h2>
        <p className="ntfhjs-pl-state-text">{message}</p>
        {code ? <p className="ntfhjs-pl-error-code">错误码：{code}</p> : null}
      </div>
      <button type="button" className="ntfhjs-pl-btn ntfhjs-pl-btn--outline" onClick={onRetry}>
        <RefreshIcon />
        重试
      </button>
    </div>
  )
}

export function ProjectLibrary({ api, onOpenProject, className, pickDirectory }: ProjectLibraryProps) {
  const { list, progress, reloadList, retryProgress, createProject } = useProjectLibrary(api)
  const [dialogOpen, setDialogOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const baseId = useId()
  const titleId = `${baseId}-title`
  const listTitleId = `${baseId}-list-title`

  const openNewProject = useCallback<NewProjectTrigger>((event) => {
    triggerRef.current = event.currentTarget
    setDialogOpen(true)
  }, [])

  const handleOpenProject = useCallback(
    (projectId: string) => {
      onOpenProject?.(projectId)
    },
    [onOpenProject],
  )

  /** 取消 / Esc / 点遮罩：只关弹窗，不碰列表、不调 api；焦点回到触发按钮。 */
  const closeDialog = useCallback(() => {
    setDialogOpen(false)
    const trigger = triggerRef.current
    triggerRef.current = null
    if (trigger && trigger.isConnected) trigger.focus()
  }, [])

  /** 弹窗提交入口：只有 api.createProject 成功才更新列表、关闭弹窗并打开项目。 */
  const handleCreate = useCallback(
    async (input: CreateProjectInput): Promise<ProjectRecord> => {
      const created = await createProject(input)
      setDialogOpen(false)
      triggerRef.current = null
      onOpenProject?.(created.id)
      return created
    },
    [createProject, onOpenProject],
  )

  const mock = api.mode === 'mock'
  const mockDetail = mock ? mockNoticeDetail(api) : ''

  return (
    <section className={className ? `ntfhjs-pl ${className}` : 'ntfhjs-pl'} aria-labelledby={titleId}>
      <style>{PROJECT_LIBRARY_CSS}</style>
      <div className="ntfhjs-pl-shell">
        <header className="ntfhjs-pl-hero">
          <div className="ntfhjs-pl-hero-copy">
            <p className="ntfhjs-pl-eyebrow">
              <span className="ntfhjs-pl-eyebrow-dot" aria-hidden="true" />
              暖通空调负荷计算工作台
            </p>
            <h1 id={titleId} className="ntfhjs-pl-title">
              项目库
            </h1>
            <p className="ntfhjs-pl-lede">
              从图纸到工程计算书，每个项目都在独立目录中推进八个阶段。选择一个项目继续，
              或新建项目开始。
            </p>
          </div>
          <div className="ntfhjs-pl-hero-action">
            <button
              type="button"
              className="ntfhjs-pl-btn ntfhjs-pl-btn--primary ntfhjs-pl-btn--hero"
              onClick={openNewProject}
            >
              <PlusIcon />
              新建项目
            </button>
            <span className="ntfhjs-pl-hero-note">独立目录 · 八步推进 · 随时继续</span>
          </div>
        </header>

        {mock ? (
          <div className="ntfhjs-pl-mock" role="note" aria-label={MOCK_BADGE_TEXT}>
            <span className="ntfhjs-pl-mock-icon" aria-hidden="true">
              <InfoIcon />
            </span>
            <p>
              <strong>{MOCK_BADGE_TEXT}</strong>
              <span>{mockDetail}</span>
            </p>
          </div>
        ) : null}

        <div className="ntfhjs-pl-content">
          {list.status === 'loading' ? <LibraryLoading /> : null}

          {list.status === 'error' ? (
            <LibraryError message={list.message} code={list.code} onRetry={reloadList} />
          ) : null}

          {list.status === 'ready' && list.projects.length === 0 ? (
            <LibraryEmpty onNew={openNewProject} />
          ) : null}

          {list.status === 'ready' && list.projects.length > 0 ? (
            <section className="ntfhjs-pl-list" aria-labelledby={listTitleId}>
              <div className="ntfhjs-pl-list-head">
                <h2 id={listTitleId} className="ntfhjs-pl-list-title">
                  我的项目
                </h2>
                <span className="ntfhjs-pl-count">共 {list.projects.length} 个项目</span>
              </div>
              <ul className="ntfhjs-pl-grid">
                {list.projects.map((project, index) => (
                  <li key={project.id} className="ntfhjs-pl-grid-item">
                    <ProjectCard
                      project={project}
                      index={index}
                      progress={progress[project.id]}
                      onOpen={handleOpenProject}
                      onRetryProgress={retryProgress}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>

      {dialogOpen ? (
        <NewProjectDialog onCreate={handleCreate} onCancel={closeDialog} pickDirectory={pickDirectory} />
      ) : null}
    </section>
  )
}

export default ProjectLibrary
