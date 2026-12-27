/**
 * 新建项目弹窗：名称 + 项目目录（可手填绝对路径，也可用系统文件夹选择器）。
 * 提交失败时保留全部输入并把后端错误显示在对应字段/表单附近；
 * 提交中用 ref 同步锁 + disabled 双保险，防止连点创建出两个项目。
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react'
import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js'
import type { DirectoryPicker } from '../directory-choice.js'
import { CloseIcon } from './icons.js'
import { mapCreateError, validateNewProjectForm, type NewProjectFieldErrors } from './model.js'

export interface NewProjectDialogProps {
  /** 调 api.createProject 并处理后续（入列表/关闭弹窗/打开项目）；失败时 reject。 */
  onCreate: (input: CreateProjectInput) => Promise<ProjectRecord>
  /** 取消（按钮、Esc、点遮罩）；仅在非提交中调用。 */
  onCancel: () => void
  /** 可选文件夹选择器；不传/为 null 时只显示手动绝对路径输入。 */
  pickDirectory?: DirectoryPicker | null
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

export function NewProjectDialog({ onCreate, onCancel, pickDirectory }: NewProjectDialogProps) {
  const baseId = useId()
  const titleId = `${baseId}-title`
  const descId = `${baseId}-desc`
  const nameId = `${baseId}-name`
  const dirId = `${baseId}-directory`
  const nameErrorId = `${baseId}-name-error`
  const dirErrorId = `${baseId}-directory-error`
  const dirHintId = `${baseId}-directory-hint`
  const pickErrorId = `${baseId}-directory-pick-error`

  const [name, setName] = useState('')
  const [directory, setDirectory] = useState('')
  const [errors, setErrors] = useState<NewProjectFieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [picking, setPicking] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)

  const submittingRef = useRef(false)
  const pickBusyRef = useRef(false)
  const mountedRef = useRef(true)
  const dialogRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  function requestClose() {
    if (submittingRef.current || pickBusyRef.current) return
    onCancel()
  }

  function handleBackdropMouseDown(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) requestClose()
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      requestClose()
      return
    }
    if (event.key !== 'Tab') return
    const root = dialogRef.current
    if (!root) return
    const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => element.getAttribute('aria-hidden') !== 'true' && element.tabIndex !== -1,
    )
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusables[0]!
    const last = focusables[focusables.length - 1]!
    const active = document.activeElement
    if (event.shiftKey) {
      if (active === first || !root.contains(active)) {
        event.preventDefault()
        last.focus()
      }
    } else if (active === last) {
      event.preventDefault()
      first.focus()
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // 同步锁：同一帧内的第二次提交（含直接 submit 事件）在这里就被拦下。
    if (submittingRef.current || pickBusyRef.current) return
    const result = validateNewProjectForm({ name, directory })
    if (!result.ok) {
      setErrors(result.errors)
      if (result.errors.name) nameRef.current?.focus()
      else if (result.errors.directory) dirRef.current?.focus()
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    setErrors({})
    try {
      await onCreate(result.value)
      // 成功后由父级关闭/卸载本弹窗并打开项目；这里不再改表单状态，避免短暂闪回可提交。
    } catch (error) {
      if (!mountedRef.current) return
      submittingRef.current = false
      setSubmitting(false)
      setErrors(mapCreateError(error))
    }
  }

  function handleNameChange(value: string) {
    setName(value)
    setErrors((prev) =>
      prev.name || prev.form ? { ...prev, name: undefined, form: undefined, code: undefined } : prev,
    )
  }

  function handleDirectoryChange(value: string) {
    setDirectory(value)
    setPickError(null)
    setErrors((prev) =>
      prev.directory || prev.form
        ? { ...prev, directory: undefined, form: undefined, code: undefined }
        : prev,
    )
  }

  async function handlePickDirectory() {
    if (!pickDirectory || submittingRef.current || pickBusyRef.current) return
    pickBusyRef.current = true
    setPicking(true)
    setPickError(null)
    try {
      const selected = await pickDirectory()
      if (!mountedRef.current) return
      if (typeof selected === 'string' && selected.trim() !== '') {
        // 复用与手动输入完全相同的目录写入路径：清掉旧的目录/表单错误。
        handleDirectoryChange(selected.trim())
      }
      // null / 空串代表用户取消选择：保留原值和原错误，不触碰表单。
    } catch (error) {
      if (!mountedRef.current) return
      const message =
        error instanceof Error && error.message.trim() ? error.message.trim() : String(error).trim() || '未知错误'
      setPickError(message)
    } finally {
      pickBusyRef.current = false
      if (mountedRef.current) setPicking(false)
    }
  }

  const busy = submitting || picking

  return (
    <div
      className="ntfhjs-pl-overlay"
      data-ntfhjs-pl-overlay=""
      onMouseDown={handleBackdropMouseDown}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        className="ntfhjs-pl-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        aria-busy={busy}
      >
        <div className="ntfhjs-pl-dialog-head">
          <div className="ntfhjs-pl-dialog-heading">
            <p className="ntfhjs-pl-eyebrow">新项目</p>
            <h2 id={titleId} className="ntfhjs-pl-dialog-title">
              新建项目
            </h2>
          </div>
          <button
            type="button"
            className="ntfhjs-pl-icon-btn"
            onClick={requestClose}
            disabled={busy}
            aria-label="关闭新建项目对话框"
          >
            <CloseIcon />
          </button>
        </div>
        <p id={descId} className="ntfhjs-pl-dialog-desc">
          给项目起个名字，并指定一个独立的工程目录。创建成功后会自动打开这个项目。
        </p>
        <form className="ntfhjs-pl-form" onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <div className="ntfhjs-pl-field">
            <label htmlFor={nameId} className="ntfhjs-pl-label">
              项目名称
              <span className="ntfhjs-pl-req" aria-hidden="true">
                *
              </span>
            </label>
            <input
              ref={nameRef}
              id={nameId}
              name="projectName"
              className="ntfhjs-pl-input"
              type="text"
              value={name}
              onChange={(event) => handleNameChange(event.target.value)}
              placeholder="例如：滨江酒店空调改造"
              autoComplete="off"
              spellCheck={false}
              required
              disabled={busy}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? nameErrorId : undefined}
            />
            {errors.name ? (
              <p id={nameErrorId} className="ntfhjs-pl-field-error" role="alert">
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="ntfhjs-pl-field">
            <label htmlFor={dirId} className="ntfhjs-pl-label">
              项目目录
              <span className="ntfhjs-pl-req" aria-hidden="true">
                *
              </span>
            </label>
            <div className="ntfhjs-pl-dir-row">
              <input
                ref={dirRef}
                id={dirId}
                name="projectDirectory"
                className="ntfhjs-pl-input"
                type="text"
                value={directory}
                onChange={(event) => handleDirectoryChange(event.target.value)}
                placeholder="例如：D:\工程资料\滨江酒店中央空调"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                required
                disabled={busy}
                aria-invalid={errors.directory ? true : undefined}
                aria-describedby={
                  [errors.directory ? `${dirHintId} ${dirErrorId}` : dirHintId, pickError ? pickErrorId : '']
                    .filter(Boolean)
                    .join(' ') || undefined
                }
              />
              {pickDirectory ? (
                <button
                  type="button"
                  className="ntfhjs-pl-btn ntfhjs-pl-btn--outline ntfhjs-pl-dir-pick"
                  data-testid="project-directory-pick"
                  onClick={() => void handlePickDirectory()}
                  disabled={busy}
                >
                  {picking ? '正在选择…' : '选择文件夹…'}
                </button>
              ) : null}
            </div>
            <p id={dirHintId} className="ntfhjs-pl-hint">
              {pickDirectory
                ? '可直接填写绝对路径，也可点「选择文件夹…」选择本机文件夹。不存在的目录将自动创建；已有目录仅绑定到本项目，不会改动其中的文件。'
                : '请填写绝对路径。不存在的目录将自动创建；已有目录仅绑定到本项目，不会改动其中的文件。'}
            </p>
            {errors.directory ? (
              <p id={dirErrorId} className="ntfhjs-pl-field-error" role="alert">
                {errors.directory}
              </p>
            ) : null}
            {pickError ? (
              <p id={pickErrorId} className="ntfhjs-pl-field-error" role="alert" data-testid="project-directory-pick-error">
                无法打开文件夹选择窗口：{pickError}。仍可直接输入绝对路径。
              </p>
            ) : null}
          </div>

          {errors.form ? (
            <div id={`${baseId}-form-error`} className="ntfhjs-pl-form-error" role="alert">
              <strong>创建失败</strong>
              <span>{errors.form}</span>
              {errors.code ? <span className="ntfhjs-pl-error-code">错误码：{errors.code}</span> : null}
            </div>
          ) : null}

          <span className="ntfhjs-pl-sr-only" role="status" aria-live="polite">
            {picking ? '正在打开文件夹选择窗口…' : submitting ? '正在创建项目，请稍候…' : ''}
          </span>

          <div className="ntfhjs-pl-dialog-actions">
            <button
              type="button"
              className="ntfhjs-pl-btn ntfhjs-pl-btn--ghost"
              onClick={requestClose}
              disabled={busy}
            >
              取消
            </button>
            <button
              type="submit"
              className="ntfhjs-pl-btn ntfhjs-pl-btn--primary"
              disabled={busy}
              aria-disabled={busy}
            >
              {submitting ? (
                <>
                  <span className="ntfhjs-pl-spinner" aria-hidden="true" />
                  正在创建…
                </>
              ) : (
                '创建并打开'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
