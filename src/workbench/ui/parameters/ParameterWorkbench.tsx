import { useCallback, useEffect, useRef, useState } from 'react'
import type { WorkbenchApi } from '../../contracts/api.js'
import type {
  ParameterFormDetail, ParameterFormSummary, ParameterFormsView, ParameterWorkbookKind,
} from '../../contracts/types.js'
import { ParameterFormEditor } from './form-editor.js'
import { parametersCss } from './styles.js'

export interface ParameterWorkbenchProps {
  api: WorkbenchApi
  projectId: string
}

function messageOf(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown }
    if (typeof candidate.message === 'string' && candidate.message) {
      return `${candidate.message}${typeof candidate.code === 'string' ? `（${candidate.code}）` : ''}`
    }
  }
  return typeof error === 'string' ? error : '参数录入区操作失败，请稍后重试。'
}

function summaryOf(detail: ParameterFormDetail): ParameterFormSummary {
  const { fields: _fields, rows: _rows, issues: _issues, importSource: _importSource, ...summary } = detail
  return summary
}

function toneOf(summary: ParameterFormSummary): 'neutral' | 'info' | 'success' | 'warning' | 'danger' {
  if (summary.conflict || summary.state === 'conflict' || summary.state === 'invalid_template') return 'danger'
  if (summary.state === 'published') return 'success'
  if (summary.state === 'draft' || summary.isDirty || summary.sourceChanged || summary.state === 'external_changed') return 'warning'
  if (summary.state === 'ready_to_import' || summary.state === 'ready') return 'info'
  return 'neutral'
}

function timeOf(value: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false })
}

/**
 * 项目页的参数录入区。它只经统一 WorkbenchApi 访问 Host；
 * 是否可导入、字段映射、校验和发布均由 Host 的核心模块决定，不在 UI 重复一套规则。
 */
export function ParameterWorkbench({ api, projectId }: ParameterWorkbenchProps) {
  const supported = typeof api.getParameterForms === 'function'
  const [view, setView] = useState<ParameterFormsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyKind, setBusyKind] = useState<ParameterWorkbookKind | null>(null)
  const [editor, setEditor] = useState<{ kind: ParameterWorkbookKind; detail: ParameterFormDetail; nonce: number } | null>(null)
  const requestSeq = useRef(0)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const loadView = useCallback(async (background = false) => {
    if (!supported) return
    const seq = ++requestSeq.current
    if (background) setRefreshing(true)
    else setLoading(true)
    setError(null)
    try {
      const next = await api.getParameterForms(projectId)
      if (!mounted.current || seq !== requestSeq.current) return
      setView(next)
    } catch (caught) {
      if (mounted.current && seq === requestSeq.current) setError(messageOf(caught))
    } finally {
      if (mounted.current && seq === requestSeq.current) { setLoading(false); setRefreshing(false) }
    }
  }, [api, projectId, supported])

  useEffect(() => {
    setView(null)
    setEditor(null)
    setError(null)
    void loadView(false)
  }, [loadView])

  const syncSummary = useCallback((detail: ParameterFormDetail) => {
    setView((current) => {
      if (!current || current.projectId !== projectId) return current
      const summary = summaryOf(detail)
      return { ...current, items: current.items.map((item) => item.kind === summary.kind ? summary : item) }
    })
  }, [projectId])

  const openEditor = (detail: ParameterFormDetail) => {
    syncSummary(detail)
    setEditor({ kind: detail.kind, detail, nonce: Date.now() })
  }

  const openForm = async (kind: ParameterWorkbookKind) => {
    if (busyKind) return
    setBusyKind(kind)
    setError(null)
    try {
      const detail = await api.getParameterForm(projectId, kind)
      if (mounted.current) openEditor(detail)
    } catch (caught) {
      if (mounted.current) setError(messageOf(caught))
    } finally {
      if (mounted.current) setBusyKind(null)
    }
  }

  const importForm = async (kind: ParameterWorkbookKind) => {
    if (busyKind) return
    setBusyKind(kind)
    setError(null)
    try {
      // 点击此显式按钮即用户确认：由 Host 复制到工作台自己的草稿区，原预填工作簿不被覆盖。
      const detail = await api.importParameterWorkbook(projectId, kind)
      if (mounted.current) openEditor(detail)
    } catch (caught) {
      if (mounted.current) setError(messageOf(caught))
    } finally {
      if (mounted.current) setBusyKind(null)
    }
  }

  if (!supported) return null

  const closeEditor = () => {
    setEditor(null)
    void loadView(true)
  }

  return (
    <section className="ntfp-root" aria-labelledby="ntfp-heading" data-workbench-parameters={projectId}>
      <style>{parametersCss}</style>
      <div className="ntfp-card">
        <div className="ntfp-between">
          <div style={{ minWidth: 0 }}>
            <h3 className="ntfp-heading" id="ntfp-heading">参数录入</h3>
            <div className="ntfp-subtle" style={{ marginTop: 3 }}>
              围护结构 v7「围护参数」与室内热源 v18「参数录入」第一张工作表。改值先进入工作台草稿并自动保存；校验通过后显式发布到项目交接工作簿，由 Agent 从最新已发布版接续。
            </div>
          </div>
          <div className="ntfp-toolbar">
            <button type="button" className="ntfp-btn" disabled={refreshing || busyKind !== null} onClick={() => void loadView(true)}>
              {refreshing ? '正在重新检查…' : '重新检查来源与草稿'}
            </button>
          </div>
        </div>

        {error ? (
          <div className="ntfp-notice" data-tone="danger" role="alert">
            {error}{' '}
            <button type="button" className="ntfp-btn" onClick={() => void loadView(true)}>重试加载</button>
          </div>
        ) : null}

        {loading && !view ? <div className="ntfp-notice" data-tone="info" role="status">正在检查两张参数表的来源、草稿与发布状态…</div> : null}

        {view ? (
          <>
            {view.notice ? <div className="ntfp-notice" data-tone="info" role="status">{view.notice}</div> : null}
            <div className="ntfp-source-cards">
              {view.items.map((item) => {
                const waiting = item.state === 'waiting_source' || item.state === 'missing_source' || item.state === 'invalid_template'
                const canOpen = item.canEdit || item.isDirty || item.state === 'published' || item.state === 'conflict' || item.state === 'external_changed' || item.state === 'draft'
                const importing = item.canImport && item.state === 'ready_to_import'
                const isBusy = busyKind === item.kind
                return (
                  <article key={item.kind} className="ntfp-source-card" data-parameter-source={item.kind} data-selected={editor?.kind === item.kind} aria-busy={isBusy}>
                    <div className="ntfp-between" style={{ alignItems: 'center' }}>
                      <div className="ntfp-row">
                        <strong style={{ fontSize: 14 }}>{item.title}</strong>
                        <span className="ntfp-badge">{item.version}</span>
                      </div>
                      <span className="ntfp-badge" data-tone={toneOf(item)}>{item.stateLabel}</span>
                    </div>
                    <div className="ntfp-subtle ntfp-path" title={item.handoffPath}>
                      固定交接位置：{item.handoffPath}
                    </div>
                    <div className="ntfp-notice" data-tone={toneOf(item) === 'danger' ? 'danger' : toneOf(item) === 'warning' ? 'warning' : 'info'} style={{ fontSize: 12 }}>
                      {item.message}
                    </div>
                    <div className="ntfp-row" style={{ gap: 6 }}>
                      <span className="ntfp-badge" data-tone={item.errors > 0 ? 'danger' : 'success'}>{item.errors} 错误</span>
                      <span className="ntfp-badge" data-tone={item.warnings > 0 ? 'warning' : 'neutral'}>{item.warnings} 提醒</span>
                      {item.isDirty ? <span className="ntfp-badge" data-tone="warning">草稿未发布</span> : null}
                      {item.sourceChanged ? <span className="ntfp-badge" data-tone="warning">来源已变化</span> : null}
                      {item.conflict ? <span className="ntfp-badge" data-tone="danger">冲突待处理</span> : null}
                    </div>
                    {item.updatedAt ? <div className="ntfp-subtle">草稿更新：{timeOf(item.updatedAt)}{item.publishedAt ? ` · 最近发布：${timeOf(item.publishedAt)}` : ''}</div> : null}
                    <div className="ntfp-row" style={{ marginTop: 2 }}>
                      {importing ? (
                        <>
                          <button type="button" className="ntfp-btn ntfp-btn-primary" disabled={busyKind !== null} onClick={() => void importForm(item.kind)}>
                            {isBusy ? '正在导入…' : '确认导入并编辑'}
                          </button>
                          <span className="ntfp-subtle">复制到工作台草稿区，不改原文件。</span>
                        </>
                      ) : canOpen ? (
                        <>
                          <button type="button" className={item.state === 'published' ? 'ntfp-btn' : 'ntfp-btn ntfp-btn-primary'} disabled={busyKind !== null} onClick={() => void openForm(item.kind)}>
                            {isBusy ? '正在打开…' : item.state === 'conflict' ? '查看冲突并保留草稿' : item.state === 'published' ? '查看 / 继续修改' : '打开编辑'}
                          </button>
                          {waiting ? <span className="ntfp-subtle">重新检查后再试。</span> : null}
                        </>
                      ) : (
                        <span className="ntfp-subtle">现在不可填写。请按上面的说明先完成上游准备，再点“重新检查来源与草稿”。</span>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
            {view.items.length === 0 ? <div className="ntfp-notice" data-tone="warning">此工程暂无可显示的两张参数表。</div> : null}
          </>
        ) : null}

        {editor ? (
          <ParameterFormEditor
            key={`${editor.kind}:${editor.nonce}`}
            api={api}
            projectId={projectId}
            initialDetail={editor.detail}
            onDetailChanged={syncSummary}
            onClose={closeEditor}
          />
        ) : view && !loading ? (
          <div className="ntfp-subtle">打开任一张表后，将在这里逐房间填写。保存草稿不会修改计算文件；只有“保存并发布”会写回真实工作簿。</div>
        ) : null}
      </div>
    </section>
  )
}
