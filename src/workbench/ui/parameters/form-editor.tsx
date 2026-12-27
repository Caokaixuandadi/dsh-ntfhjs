import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import type { WorkbenchApi } from '../../contracts/api.js'
import type {
  JsonValue, ParameterChange, ParameterField, ParameterFormDetail, ParameterIssue,
  ParameterRow, ParameterSuggestion, ParameterWorkbookKind,
} from '../../contracts/types.js'

const inputId = (kind: ParameterWorkbookKind, rowNumber: number, fieldKey: string) => `ntfp-${kind}-${rowNumber}-${fieldKey}`
const pendingKey = (roomId: string, fieldKey: string) => `${roomId}\u0000${fieldKey}`

function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown }
    const code = typeof candidate.code === 'string' ? `（${candidate.code}）` : ''
    if (typeof candidate.message === 'string' && candidate.message) return `${candidate.message}${code}`
  }
  return typeof error === 'string' ? error : '操作失败，请稍后重试。'
}

function formatTime(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

function sameValue(a: JsonValue | null, b: JsonValue | null): boolean {
  return a === b || (a === null && b === undefined) || (a === undefined && b === null)
}

/** HTML 输入控件给的是字符串；数值字段必须在进入 API 前还原为 JSON 数字，否则校验器会按文本拒绝。 */
function editorInputValue(control: ParameterField['control'], raw: string): JsonValue | null {
  const trimmed = raw.trim()
  if (trimmed === '') return null
  if (control === 'number') {
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : trimmed
  }
  return control === 'select' ? trimmed : raw
}

export interface ParameterFormEditorProps {
  api: WorkbenchApi
  projectId: string
  initialDetail: ParameterFormDetail
  onDetailChanged: (detail: ParameterFormDetail) => void
  onClose?: () => void
}

/**
 * 一张表第一页的编辑区：左侧是真实活动房间，右侧按模板字段的业务分组逐房间填写。
 * 输入先进入本组件的待保存队列，经防抖调用 Host 草稿接口；此组件绝不读写 Excel。
 */
export function ParameterFormEditor({ api, projectId, initialDetail, onDetailChanged, onClose }: ParameterFormEditorProps) {
  const [detail, setDetail] = useState(initialDetail)
  const detailRef = useRef(initialDetail)
  const [pending, setPending] = useState<Map<string, ParameterChange>>(() => new Map())
  const pendingRef = useRef<Map<string, ParameterChange>>(new Map())
  const inFlightRef = useRef<Promise<ParameterFormDetail | null> | null>(null)
  const flushRef = useRef<() => Promise<ParameterFormDetail | null>>(async () => null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [published, setPublished] = useState<string | null>(null)
  const [discardArmed, setDiscardArmed] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [search, setSearch] = useState('')
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(() =>
    initialDetail.rows.find((row) => row.active && row.issues.length > 0)?.id
    ?? initialDetail.rows.find((row) => row.active)?.id ?? null)
  const [groupFilter, setGroupFilter] = useState<string>('all')
  const [showIssues, setShowIssues] = useState(initialDetail.errors > 0)
  const [focusTarget, setFocusTarget] = useState<{ roomId: string; fieldKey: string | null } | null>(null)

  const commitDetail = useCallback((next: ParameterFormDetail) => {
    detailRef.current = next
    setDetail(next)
    onDetailChanged(next)
  }, [onDetailChanged])

  const setPendingBoth = useCallback((next: Map<string, ParameterChange>) => {
    pendingRef.current = next
    setPending(next)
  }, [])

  const flushPending = useCallback(async (): Promise<ParameterFormDetail | null> => {
    // 保存一张表必须串行。若上一次还在路上，等它完成后继续处理新产生的改动。
    if (inFlightRef.current) {
      await inFlightRef.current
      if (pendingRef.current.size > 0) return flushRef.current()
      return detailRef.current
    }
    const snapshot = [...pendingRef.current.entries()]
    if (snapshot.length === 0) return detailRef.current
    let task: Promise<ParameterFormDetail | null>
    const run = async (): Promise<ParameterFormDetail | null> => {
      setSaving(true)
      try {
        const next = await api.saveParameterDraft(projectId, detailRef.current.kind, {
          revision: detailRef.current.draftRevision,
          changes: snapshot.map(([, change]) => change),
        })
        const remaining = new Map<string, ParameterChange>()
        for (const [key, current] of pendingRef.current.entries()) {
          const sent = snapshot.find(([snapshotKey]) => snapshotKey === key)?.[1]
          // 请求期间用户又改了同一格：新值继续留在队列里，不能被这次响应冲掉。
          if (!sent || !sameValue(sent.value, current.value)) remaining.set(key, current)
        }
        setPendingBoth(remaining)
        setSaveError(null)
        commitDetail(next)
        setActionError(null)
        return next
      } catch (error) {
        setSaveError(errorMessage(error))
        return null
      } finally {
        if (inFlightRef.current === task) inFlightRef.current = null
        setSaving(false)
      }
    }
    task = run()
    inFlightRef.current = task
    return task
  }, [api, commitDetail, projectId, setPendingBoth])
  flushRef.current = flushPending

  // 输入后约 0.6 秒自动保存；失焦和点“立即保存草稿/发布”也会立刻推进队列。
  useEffect(() => {
    if (pending.size === 0) return
    const timer = window.setTimeout(() => { void flushRef.current() }, 600)
    return () => window.clearTimeout(timer)
  }, [pending])

  // 切换工程或离开本编辑区时，最后一批输入仍会交给 Host 草稿队列。
  useEffect(() => () => {
    if (pendingRef.current.size > 0) void flushRef.current()
  }, [])

  const effectiveIssues = useMemo(() => detail.issues.filter((issue) => {
    if (!issue.roomId || !issue.fieldKey) return true
    return !pending.has(pendingKey(issue.roomId, issue.fieldKey))
  }), [detail.issues, pending])
  const errorCount = effectiveIssues.filter((issue) => issue.severity === 'error').length
  const warningCount = effectiveIssues.filter((issue) => issue.severity === 'warning').length

  const activeRows = useMemo(() => detail.rows.filter((row) => row.active), [detail.rows])
  const visibleRows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase()
    // 空白模板行也必须可选：实际 v18 模板导入后没有任何活动房间，用户需要从
    // 某一空行开始录入（保存第一个值后该行才成为活动房间），不能只显示已有行。
    return detail.rows.filter((row) => {
      if (needle && !row.roomLabel.toLocaleLowerCase().includes(needle) && !String(row.rowNumber).includes(needle)) return false
      if (onlyProblems && (!row.active || row.issues.length === 0)) return false
      return true
    })
  }, [detail.rows, onlyProblems, search])
  const selectedRow = visibleRows.find((row) => row.id === selectedRoomId) ?? null

  useEffect(() => {
    if (visibleRows.some((row) => row.id === selectedRoomId)) return
    setSelectedRoomId(visibleRows[0]?.id ?? null)
  }, [selectedRoomId, visibleRows])

  const groups = useMemo(() => {
    const grouped = new Map<string, ParameterField[]>()
    for (const field of detail.fields) {
      const list = grouped.get(field.group) ?? []
      list.push(field)
      grouped.set(field.group, list)
    }
    return [...grouped.entries()]
  }, [detail.fields])

  useEffect(() => {
    if (groupFilter !== 'all' && !groups.some(([name]) => name === groupFilter)) setGroupFilter('all')
  }, [groupFilter, groups])

  const displayedGroups = groupFilter === 'all' ? groups : groups.filter(([name]) => name === groupFilter)

  useEffect(() => {
    if (!focusTarget) return
    const timer = window.setTimeout(() => {
      const row = detailRef.current.rows.find((candidate) => candidate.id === focusTarget.roomId)
      if (row) {
        const key = focusTarget.fieldKey ?? detailRef.current.fields.find((field) => field.key === 'A')?.key ?? detailRef.current.fields[0]?.key
        const element = key ? document.getElementById(inputId(detailRef.current.kind, row.rowNumber, key)) : null
        if (element instanceof HTMLElement) {
          element.scrollIntoView?.({ block: 'center' })
          element.focus?.()
        }
      }
      setFocusTarget(null)
    }, 30)
    return () => window.clearTimeout(timer)
  }, [focusTarget, selectedRoomId, displayedGroups])

  const updateField = (roomId: string, fieldKey: string, value: JsonValue | null) => {
    const next = new Map(pendingRef.current)
    const key = pendingKey(roomId, fieldKey)
    const row = detail.rows.find((candidate) => candidate.id === roomId)
    if (!row) return
    // 改回服务器当前值时，不必浪费一次写入。
    if (sameValue(row.values[fieldKey] ?? null, value)) next.delete(key)
    else next.set(key, { roomId, fieldKey, value })
    setPendingBoth(next)
    setSaveError(null)
    setActionError(null)
    setPublished(null)
  }

  const locateIssue = (issue: ParameterIssue) => {
    if (!issue.roomId) return
    setSearch('')
    setOnlyProblems(false)
    setSelectedRoomId(issue.roomId)
    setGroupFilter('all')
    setFocusTarget({ roomId: issue.roomId, fieldKey: issue.fieldKey })
  }

  const locateFirstError = () => {
    const first = effectiveIssues.find((issue) => issue.severity === 'error')
    if (!first) return
    setShowIssues(true)
    if (first.roomId) setOnlyProblems(true)
    locateIssue(first)
  }

  const handlePublish = async () => {
    setActionError(null)
    setPublished(null)
    setDiscardArmed(false)
    setPublishing(true)
    try {
      let attempts = 0
      while ((inFlightRef.current || pendingRef.current.size > 0) && attempts < 12) {
        attempts += 1
        const result = await flushRef.current()
        if (!result && (inFlightRef.current || pendingRef.current.size > 0)) {
          setActionError('还有改动未保存为草稿，暂不能发布。请查看保存错误后重试。')
          return
        }
        if (inFlightRef.current) await inFlightRef.current
      }
      if (inFlightRef.current || pendingRef.current.size > 0) {
        setActionError('改动仍在保存，请稍候再发布。')
        return
      }
      const latest = detailRef.current
      if (latest.errors > 0) {
        locateFirstError()
        setActionError(`有 ${latest.errors} 项错误会阻止发布；已在下方定位。修正并等待草稿保存后再发布。`)
        return
      }
      const next = await api.publishParameterForm(projectId, latest.kind, { revision: latest.draftRevision })
      commitDetail(next)
      setDiscardArmed(false)
      setShowIssues(next.errors > 0)
      setPublished(next.requiresExcelRecalculation
        ? '已发布到项目交接工作簿。公式旧缓存已清除，需用 Excel/WPS 打开重算后才能作为计算结果；保存不等于用户确认全部工程假设，也不会自动把阶段标为完成。'
        : '已发布到项目交接工作簿，等待 Agent 核验。')
    } catch (error) {
      setActionError(errorMessage(error))
    } finally {
      setPublishing(false)
    }
  }

  const handleDiscard = async () => {
    if (!discardArmed) { setDiscardArmed(true); return }
    setActionError(null)
    setPublished(null)
    try {
      if (inFlightRef.current) await inFlightRef.current
      setPendingBoth(new Map())
      const next = await api.discardParameterDraft(projectId, detailRef.current.kind)
      commitDetail(next)
      setDiscardArmed(false)
      setSaveError(null)
    } catch (error) {
      setActionError(errorMessage(error))
    }
  }

  const handleClose = async () => {
    if (!onClose) return
    if (inFlightRef.current || pendingRef.current.size > 0) {
      let attempts = 0
      while ((inFlightRef.current || pendingRef.current.size > 0) && attempts < 4) {
        attempts += 1
        const result = await flushRef.current()
        if (!result && (!detailRef.current || pendingRef.current.size > 0)) break
        if (inFlightRef.current) await inFlightRef.current
      }
    }
    if (inFlightRef.current || pendingRef.current.size > 0) {
      setActionError('草稿还未保存完成，暂时不能收起。请查看保存错误后重试。')
      return
    }
    onClose()
  }

  const canEdit = detail.canEdit && !publishing
  const dirty = pending.size > 0 || saving || detail.isDirty || detail.state === 'draft'
  const stateText = pending.size > 0
    ? `有 ${pending.size} 项改动尚未写入草稿${saving ? '（正在保存…）' : '（即将自动保存）'}`
    : saving ? '正在保存草稿…'
      : detail.isDirty || detail.state === 'draft' ? '草稿已保存在工作台，尚未写入供计算的 Excel'
        : detail.state === 'published' ? '已保存待 Agent 核验' : detail.stateLabel

  return (
    <div className="ntfp-editor" data-parameter-editor={detail.kind} data-parameter-state={detail.state}>
      <div className="ntfp-between" style={{ marginBottom: 9 }}>
        <div style={{ minWidth: 0 }}>
          <div className="ntfp-row">
            <h4 className="ntfp-heading">{detail.title} · {detail.version}</h4>
            <span className="ntfp-badge" data-tone={detail.state === 'published' ? 'success' : dirty ? 'warning' : 'info'}>{detail.stateLabel}</span>
            <span className="ntfp-badge">第 1 张工作表</span>
          </div>
          <div className="ntfp-subtle ntfp-path">{detail.kind === 'enclosure' ? '工作表：围护参数' : '工作表：参数录入'}{detail.importSource ? ` · 导入来源：${detail.importSource}` : ''}</div>
        </div>
        <div className="ntfp-toolbar">
          {onClose ? <button type="button" className="ntfp-btn" onClick={() => void handleClose()} disabled={publishing}>收起编辑区</button> : null}
        </div>
      </div>

      <div className="ntfp-notice" data-tone={detail.state === 'conflict' || detail.state === 'external_changed' ? 'warning' : 'info'} style={{ marginBottom: 9 }}>
        {detail.message}
      </div>
      {detail.sourceChanged || detail.conflict ? (
        <div className="ntfp-notice" data-tone="warning" role="status" style={{ marginBottom: 9 }}>
          {detail.conflict
            ? '检测到冲突：来源工作簿已在外部修改，且工作台有未发布草稿。草稿已保留，不会静默覆盖来源。请先核对差异、导出/备份草稿或按流程处理后重试。'
            : '来源已变化：外部工作簿内容或版本与当前草稿基准不同；发布前会重新核对，若草稿非空将拒绝覆盖。'}
        </div>
      ) : null}
      {detail.state === 'published' && detail.requiresExcelRecalculation ? (
        <div className="ntfp-notice" data-tone="warning" style={{ marginBottom: 9 }} role="status">
          需 Excel/WPS 重算：发布时已清除主表公式旧缓存并设置打开时全表重算；在真实电子表格重算并保存前，不应把派生结果当作最新数值。
        </div>
      ) : null}
      {published ? <div className="ntfp-notice" data-tone="success" role="status" style={{ marginBottom: 9 }}>{published}</div> : null}
      {actionError ? <div className="ntfp-notice" data-tone="danger" role="alert" style={{ marginBottom: 9 }}>{actionError}</div> : null}
      {saveError ? (
        <div className="ntfp-notice" data-tone="danger" role="alert" style={{ marginBottom: 9 }}>
          草稿保存失败：{saveError}{' '}
          <button type="button" className="ntfp-btn" onClick={() => { setSaveError(null); void flushRef.current() }}>重试保存</button>
        </div>
      ) : null}

      <div className="ntfp-between" style={{ alignItems: 'center', marginBottom: 9 }}>
        <div className="ntfp-status-line" role="status" aria-live="polite">
          <span className="ntfp-badge" data-tone={saving || pending.size > 0 ? 'warning' : detail.state === 'published' ? 'success' : detail.state === 'conflict' || detail.state === 'external_changed' ? 'danger' : 'neutral'}>{stateText}</span>
          <span className="ntfp-subtle">草稿修订 {detail.draftRevision} · 更新 {formatTime(detail.updatedAt)} · 发布 {formatTime(detail.publishedAt)}</span>
        </div>
        <div className="ntfp-toolbar">
          <button type="button" className="ntfp-btn" disabled={!canEdit || (pending.size === 0 && !saving && !saveError)} onClick={() => { setSaveError(null); void flushRef.current() }}>立即保存草稿</button>
          <button type="button" className="ntfp-btn ntfp-btn-primary" disabled={!canEdit} onClick={() => void handlePublish()}>
            {publishing ? '正在校验并发布…' : '保存并发布'}
          </button>
          {detail.isDirty || pending.size > 0 || detail.state === 'draft' ? (
            <button type="button" className="ntfp-btn ntfp-btn-danger" disabled={!canEdit || saving || publishing} onClick={() => void handleDiscard()}>
              {discardArmed ? '再次点击确认放弃草稿' : '放弃草稿'}
            </button>
          ) : null}
        </div>
      </div>

      <div className="ntfp-row" style={{ marginBottom: 9 }}>
        <span className="ntfp-badge" data-tone={errorCount > 0 ? 'danger' : 'success'}>{errorCount} 项错误</span>
        <span className="ntfp-badge" data-tone={warningCount > 0 ? 'warning' : 'neutral'}>{warningCount} 项提醒</span>
        <span className="ntfp-subtle">活动房间 {activeRows.length} 间（共 {detail.rows.length} 个模板行）。错误阻止发布；提醒不阻止。</span>
      </div>

      {activeRows.length === 0 ? (
        <div className="ntfp-notice" data-tone="info" role="status">
          当前尚无已启用的参数行。可直接从左侧模板空白行中选择并录入；保存草稿后该行即启用，也可先由上游预填房间名称再导入。本页不新增模板以外的行。
        </div>
      ) : null}
      <>
          <div className="ntfp-toolbar" style={{ marginBottom: 9 }}>
            <input className="ntfp-input ntfp-search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索房间名称或行号…" aria-label="搜索房间" />
            <label className="ntfp-check">
              <input type="checkbox" checked={onlyProblems} onChange={(event) => setOnlyProblems(event.target.checked)} />
              只看有问题的房间（{activeRows.filter((row) => row.issues.length > 0).length}）
            </label>
            {search || onlyProblems ? <button type="button" className="ntfp-btn" onClick={() => { setSearch(''); setOnlyProblems(false) }}>清除筛选</button> : null}
            <span className="ntfp-subtle">显示 {visibleRows.length} / {detail.rows.length} 个模板行（已启用 {activeRows.length} 间）</span>
          </div>

          <div className="ntfp-work">
            <nav className="ntfp-rooms" aria-label="活动房间">
              <div className="ntfp-rooms-head">
                <strong style={{ fontSize: 12 }}>房间</strong>
                <span className="ntfp-subtle">点选一行，右侧逐项填写</span>
              </div>
              <div className="ntfp-room-list">
                {visibleRows.length === 0 ? <div className="ntfp-subtle" style={{ padding: 10 }}>没有符合筛选条件的房间行。</div> : null}
                {visibleRows.map((row) => {
                  const errors = row.issues.filter((issue) => issue.severity === 'error').length
                  const warnings = row.issues.filter((issue) => issue.severity === 'warning').length
                  return (
                    <button key={row.id} type="button" className="ntfp-room" aria-current={row.id === selectedRow?.id} onClick={() => { setSelectedRoomId(row.id); setGroupFilter('all') }}>
                      <span className="ntfp-room-name">{row.roomLabel}</span>
                      <span className="ntfp-room-meta ntfp-subtle">
                        <span>第 {row.rowNumber} 行</span>
                        {!row.active ? <span data-blank-row="true">空白模板行 · 可填写启用</span> : null}
                        {row.active && errors > 0 ? <span className="ntfp-field-issue" data-severity="error">{errors} 错误</span> : null}
                        {row.active && warnings > 0 ? <span className="ntfp-field-issue" data-severity="warning">{warnings} 提醒</span> : null}
                        {row.active && errors === 0 && warnings === 0 ? <span>无问题</span> : null}
                      </span>
                    </button>
                  )
                })}
              </div>
            </nav>

            <div className="ntfp-form-pane">
              {effectiveIssues.length > 0 ? (
                <div>
                  <button type="button" className="ntfp-btn" aria-expanded={showIssues} onClick={() => setShowIssues((value) => !value)}>
                    {showIssues ? '收起' : '展开'}校验问题（{errorCount} 错误 / {warningCount} 提醒）
                  </button>
                  {showIssues ? (
                    <ul className="ntfp-issue-list" style={{ marginTop: 6 }} aria-label="校验问题列表">
                      {effectiveIssues.map((issue, index) => (
                        <li key={`${issue.code}-${issue.roomId ?? 'whole'}-${issue.fieldKey ?? 'row'}-${index}`}>
                          <button type="button" onClick={() => locateIssue(issue)} title={issue.roomId ? '定位到对应房间和字段' : '整表问题'}>
                            <span className="ntfp-badge" data-tone={issue.severity === 'error' ? 'danger' : 'warning'}>{issue.severity === 'error' ? '错误' : '提醒'}</span>
                            <span><strong>{issue.roomLabel}</strong>{issue.fieldKey ? ` · ${issue.fieldKey} 列` : ''}：{issue.message}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {selectedRow ? (
                <>
                  <div className="ntfp-between" style={{ alignItems: 'center' }}>
                    <div>
                      <h4 className="ntfp-heading">{selectedRow.roomLabel}</h4>
                      <div className="ntfp-subtle">模板第 {selectedRow.rowNumber} 行 · 列字母仅用于和原表核对，保存只按允许字段提交。</div>
                    </div>
                    {selectedRow.suggestions.length > 0 ? <span className="ntfp-badge" data-tone="info">有 {selectedRow.suggestions.length} 条功能建议待你确认</span> : null}
                  </div>
                  <div className="ntfp-groups" role="group" aria-label="按业务分组筛选字段">
                    <button type="button" className="ntfp-group-chip" aria-pressed={groupFilter === 'all'} onClick={() => setGroupFilter('all')}>全部分组</button>
                    {groups.map(([name, fields]) => (
                      <button key={name} type="button" className="ntfp-group-chip" aria-pressed={groupFilter === name} onClick={() => setGroupFilter(name)}>{name}（{fields.length}）</button>
                    ))}
                  </div>

                  {displayedGroups.map(([name, fields]) => (
                    <fieldset key={name} className="ntfp-fieldset" data-parameter-group={name}>
                      <legend>{name}</legend>
                      <div className="ntfp-fields">
                        {fields.map((field) => {
                          const key = pendingKey(selectedRow.id, field.key)
                          const pendingChange = pending.get(key)
                          const original = selectedRow.values[field.key] ?? null
                          const value = pendingChange ? pendingChange.value : original
                          // 只读状态以主机按当前行算出的 readonlyFields 为准；例如热源表 G 列
                          // 对普通过程是密度公式，对客房/病房则是用户必须直接填的人数列。
                          const readonly = selectedRow.readonlyFields.includes(field.key)
                          const fieldIssues = effectiveIssues.filter((issue) => issue.roomId === selectedRow.id && issue.fieldKey === field.key)
                          const suggestions = selectedRow.suggestions.filter((suggestion) => suggestion.fieldKey === field.key)
                          const inputValue = value === null || value === undefined ? '' : String(value)
                          const aria = `${inputId(detail.kind, selectedRow.rowNumber, field.key)}-desc`
                          return (
                            <div key={field.key} className="ntfp-field" data-parameter-field={field.key}>
                              <label className="ntfp-label" htmlFor={inputId(detail.kind, selectedRow.rowNumber, field.key)}>
                                <span>{field.label}{field.unit ? <span className="ntfp-subtle">（{field.unit}）</span> : null}</span>
                                {field.required ? <span className="ntfp-required" title="模板必填项">必填</span> : null}
                                <span className="ntfp-col">{field.column}{readonly ? ' · 只读' : ''}</span>
                              </label>
                              {readonly ? (
                                <div className="ntfp-readonly" aria-readonly="true" id={inputId(detail.kind, selectedRow.rowNumber, field.key)}>
                                  {value === null || value === '' ? '由模板公式/派生规则给出 · 当前不采用旧缓存，详见提示并用 Excel/WPS 重算' : inputValue}
                                </div>
                              ) : field.control === 'select' ? (
                                <select
                                  id={inputId(detail.kind, selectedRow.rowNumber, field.key)}
                                  className="ntfp-input"
                                  value={inputValue}
                                  disabled={!canEdit}
                                  aria-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  aria-describedby={aria}
                                  data-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  data-pending={pendingChange ? 'true' : undefined}
                                  onChange={(event) => updateField(selectedRow.id, field.key, editorInputValue(field.control, event.target.value))}
                                  onBlur={() => { if (pendingRef.current.size > 0) void flushRef.current() }}
                                >
                                  <option value="">未填写（请选择）</option>
                                  {(selectedRow.options[field.key] ?? field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
                                </select>
                              ) : field.control === 'number' ? (
                                <input
                                  id={inputId(detail.kind, selectedRow.rowNumber, field.key)}
                                  className="ntfp-input"
                                  type="number"
                                  step="any"
                                  inputMode="decimal"
                                  value={inputValue}
                                  disabled={!canEdit}
                                  aria-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  aria-describedby={aria}
                                  data-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  data-pending={pendingChange ? 'true' : undefined}
                                  onChange={(event) => updateField(selectedRow.id, field.key, editorInputValue(field.control, event.target.value))}
                                  onBlur={() => { if (pendingRef.current.size > 0) void flushRef.current() }}
                                  onPaste={(event) => handleGridPaste(event, selectedRow, field, fields, canEdit, updateField)}
                                />
                              ) : (
                                <input
                                  id={inputId(detail.kind, selectedRow.rowNumber, field.key)}
                                  className="ntfp-input"
                                  type="text"
                                  value={inputValue}
                                  disabled={!canEdit}
                                  aria-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  aria-describedby={aria}
                                  data-invalid={fieldIssues.some((issue) => issue.severity === 'error')}
                                  data-pending={pendingChange ? 'true' : undefined}
                                  onChange={(event) => updateField(selectedRow.id, field.key, event.target.value === '' ? null : event.target.value)}
                                  onBlur={() => { if (pendingRef.current.size > 0) void flushRef.current() }}
                                />
                              )}
                              <div id={aria} className="ntfp-subtle">
                                {field.hint ?? ''}
                                {pendingChange ? <span> · 本地已改，等待草稿保存</span> : null}
                                {fieldIssues.map((issue, index) => (
                                  <div key={`${issue.code}-${index}`} className="ntfp-field-issue" data-severity={issue.severity} data-param-issue="true">{issue.message}</div>
                                ))}
                              </div>
                              {suggestions.map((suggestion) => (
                                <SuggestionBox
                                  key={`${suggestion.fieldKey}-${String(suggestion.value)}-${suggestion.reason}`}
                                  suggestion={suggestion}
                                  unit={field.unit}
                                  disabled={!canEdit}
                                  onAccept={() => updateField(selectedRow.id, suggestion.fieldKey, suggestion.value)}
                                />
                              ))}
                            </div>
                          )
                        })}
                      </div>
                    </fieldset>
                  ))}
                  {selectedRow.references.length > 0 ? (
                    <details>
                      <summary className="ntfp-subtle" style={{ cursor: 'pointer' }}>查看本行已有值记录（只读，{selectedRow.references.length} 项；不替代模板保存与核验）</summary>
                      <div className="ntfp-subtle" style={{ display: 'flex', gap: '3px 12px', flexWrap: 'wrap', padding: '6px 0' }}>
                        {selectedRow.references.map((reference) => <span key={`${reference.label}-${reference.value}`}>{reference.label}：{reference.value}</span>)}
                      </div>
                    </details>
                  ) : null}
                </>
              ) : (
                <div className="ntfp-notice" data-tone="info">当前筛选下没有可显示的房间行。清空搜索或关闭“只看有问题”即可重新选择。</div>
              )}
            </div>
          </div>
        </>
    </div>
  )
}

function SuggestionBox({ suggestion, unit, disabled, onAccept }: {
  suggestion: ParameterSuggestion
  unit?: string
  disabled: boolean
  onAccept: () => void
}) {
  return (
    <div className="ntfp-suggestion" data-parameter-suggestion={suggestion.fieldKey}>
      <strong>程序建议值（尚未采用，需你确认）</strong>
      <span>{suggestion.label}：{String(suggestion.value)}{unit ? ` ${unit}` : ''}</span>
      <span className="ntfp-subtle">依据：{suggestion.reason}</span>
      <button type="button" disabled={disabled} onClick={onAccept}>确认采用建议值 {String(suggestion.value)}{unit ? ` ${unit}` : ''}</button>
    </div>
  )
}

/** 支持从电子表格复制带制表符的一行数值，粘贴到本业务分组中从当前格起连续的数值/文本字段。 */
function handleGridPaste(
  event: ClipboardEvent<HTMLInputElement>,
  row: ParameterRow,
  field: ParameterField,
  groupFields: ParameterField[],
  canEdit: boolean,
  update: (roomId: string, fieldKey: string, value: JsonValue | null) => void,
): void {
  if (!canEdit) return
  const text = event.clipboardData.getData('text/plain')
  // 单列多行粘贴没有明确的纵向目标（本界面不是行列表格），交回浏览器默认行为，绝不擅自横填。
  if (!text || !text.includes('\t')) return
  const parts = text.replace(/\r/g, '').trimEnd().split('\n')[0].split('\t')
  if (parts.length <= 1) return
  event.preventDefault()
  const targets = groupFields.filter((candidate) => candidate.control !== 'select' && !row.readonlyFields.includes(candidate.key))
  const start = targets.findIndex((candidate) => candidate.key === field.key)
  if (start < 0) return
  for (let offset = 0; offset < parts.length && start + offset < targets.length; offset += 1) {
    const raw = parts[offset].trim()
    update(row.id, targets[start + offset].key, editorInputValue(targets[start + offset].control, raw))
  }
}
