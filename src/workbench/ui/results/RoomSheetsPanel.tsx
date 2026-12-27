import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  SheetJobItem,
  SummaryTable as SummaryTableData,
  WorkbenchApi,
} from '../../contracts/index.js'
import {
  describeJobItemStatus,
  describeJobStatus,
  describeSheetState,
  errorMessageOf,
  formatTimestamp,
  pendingReviewItemCount,
  sheetReviewOf,
} from './format.js'
import { SheetReviewNotice } from './SheetReviewNotice.js'
import { EmptyHint, ErrorDetails, Notice, SectionTitle, ToneBadge, mutedText } from './shared.js'
import { tokens } from './theme.js'
import type { JobState, JobUiStatus, OpenFeedback, SheetStatesPhase } from './types.js'

export interface RoomSheetsPanelProps {
  api: WorkbenchApi
  projectId: string
  table: SummaryTableData
  states: SheetStatesPhase
  /** 已勾选的房间标识（只保留当前简略表中的房间）；勾选控件渲染在上方的 SummaryTable 中。 */
  selection: ReadonlySet<string>
  /** 当前筛选隐藏、但仍保留在已选中的房间数量（只用于提示）。 */
  hiddenSelectedCount?: number
  /** 是否有生成任务正在启动/运行（含任务状态暂不可查）。 */
  generating: boolean
  job: JobState | null
  onRefreshStates: (quiet?: boolean) => void
  onSetSelection: (roomIds: string[]) => void
  onGenerate: () => void
  /** 以 regenerate=true 强制重新生成并校验指定房间的计算书（当前结果是否转绿取决于本次真实结果）。 */
  onRegenerate: (roomIds: string[]) => void
  onRetryPoll: () => void
  onFeedback: (feedback: OpenFeedback | null) => void
}

function jobStatusBadge(job: JobState): { label: string; tone: 'neutral' | 'info' | 'success' | 'warning' | 'danger'; detail?: string } {
  const status: JobUiStatus = job.status
  if (status === 'starting') return { label: '正在启动生成任务…', tone: 'info' }
  if (status === 'start_failed') return { label: '生成任务启动失败', tone: 'danger', detail: job.error?.message }
  if (status === 'poll_error') return { label: '任务状态查询失败', tone: 'danger', detail: job.error?.message }
  return describeJobStatus(status, job.job?.items)
}

/**
 * 07 房间计算书：展示每间房的计算书现状，勾选房间发起生成任务，展示真实任务状态/失败原因，
 * 并允许打开已登记的计算书文件。
 *
 * 本组件不持有任务状态与轮询（由 ResultsPanel 统一调度），只通过回调发出意图；
 * 勾选集合始终由 ResultsPanel 按当前简略表房间收窄后再传进来。
 * 未勾选的房间绝不发送给后端；命令处于启动/运行/查询失败状态时锁定勾选。
 */
export function RoomSheetsPanel(props: RoomSheetsPanelProps) {
  const { api, projectId, table, states, selection, generating, job } = props
  const [openingPath, setOpeningPath] = useState<string | null>(null)
  // 打开文件的回执只在“仍是同一工程、同一简略表版本、组件仍挂载”时上报，防止旧回执串到新界面。
  const liveRef = useRef(true)
  const tableAtRender = useRef(table)
  tableAtRender.current = table
  useEffect(
    () => () => {
      liveRef.current = false
    },
    [],
  )

  const statesReady = states.phase === 'ready'
  const mismatched = states.phase === 'ready' && states.fingerprint !== table.fingerprint
  const stateOf = (roomId: string) =>
    states.phase === 'ready' && !mismatched ? states.byRoom.get(roomId) : undefined

  const selectableIds = useMemo(
    () =>
      table.rows
        .filter((row) => {
          const state = states.phase === 'ready' && states.fingerprint === table.fingerprint ? states.byRoom.get(row.roomId) : undefined
          return state !== undefined && state.state !== 'unavailable'
        })
        .map((row) => row.roomId),
    [table, states],
  )
  const selectableSet = useMemo(() => new Set(selectableIds), [selectableIds])

  const selectedRows = table.rows.filter((row) => selection.has(row.roomId) && selectableSet.has(row.roomId))
  const selectionLocked = generating || states.phase !== 'ready' || mismatched
  /** 已生成但仍待核对、且允许重新生成的房间（不可用房间保持不可选）。 */
  const pendingReviewIds = table.rows
    .filter((row) => {
      if (!selectableSet.has(row.roomId)) return false
      const state = stateOf(row.roomId)
      return state !== undefined && state.state === 'current' && sheetReviewOf(state).needsReview
    })
    .map((row) => row.roomId)
  const selectedPendingIds = selectedRows.filter((row) => pendingReviewIds.includes(row.roomId)).map((row) => row.roomId)

  const handleOpen = async (path: string, label: string) => {
    if (openingPath) return
    const tableAtStart = table
    props.onFeedback(null)
    setOpeningPath(path)
    const stillCurrent = () => liveRef.current && tableAtRender.current === tableAtStart
    try {
      await api.openFile({ projectId, path })
      if (!stillCurrent()) return
      props.onFeedback({ tone: 'success', message: `已打开「${label}」的计算书：${path}` })
    } catch (error) {
      if (!stillCurrent()) return
      const info = errorMessageOf(error)
      props.onFeedback({
        tone: 'danger',
        message: `无法打开「${label}」的计算书：${info.message}`,
        ...(info.code ? { code: info.code } : {}),
      })
    } finally {
      if (stillCurrent()) setOpeningPath(null)
    }
  }

  const jobStatus = job ? jobStatusBadge(job) : null
  const items: SheetJobItem[] = job?.job?.items ?? []
  const itemCounts = {
    succeeded: items.filter((item) => item.status === 'succeeded').length,
    running: items.filter((item) => item.status === 'running').length,
    queued: items.filter((item) => item.status === 'queued').length,
    failed: items.filter((item) => item.status === 'failed').length,
  }
  const hasSucceededItems = items.some((item) => item.status === 'succeeded')
  const pendingReviewRooms = pendingReviewItemCount(items)
  const terminal = job !== null && (job.status === 'completed' || job.status === 'completed_with_errors' || job.status === 'failed')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div
        className="ntfhjs-card"
        style={{ borderWidth: 1, borderRadius: 10, borderStyle: 'solid', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <SectionTitle
          right={
            <>
              <span style={{ color: tokens.labelSecondary }}>已选 {selectedRows.length} 间</span>
              <button
                type="button"
                className="ntfhjs-btn"
                onClick={() => props.onSetSelection(selectableIds)}
                disabled={selectionLocked || selectableIds.length === 0 || selectedRows.length === selectableIds.length}
                title="全选本简略表中全部可生成的房间（不受上方筛选影响）"
              >
                全选全部可用房间（{selectableIds.length} 间）
              </button>
              <button
                type="button"
                className="ntfhjs-btn"
                onClick={() => props.onSetSelection([])}
                disabled={generating || selectedRows.length === 0}
              >
                清空已选
              </button>
              <button
                type="button"
                className="ntfhjs-btn"
                onClick={() => props.onRefreshStates(true)}
                disabled={states.phase === 'loading' || generating}
              >
                {states.phase === 'loading' ? '读取中…' : '刷新状态'}
              </button>
            </>
          }
        >
          房间计算书
        </SectionTitle>

        <p style={mutedText()}>
          请在上方简略表中勾选需要出书的房间（表头复选框只全选/取消当前筛选结果，单行复选框逐间切换），再生成所选房间的计算书。标记为「已有计算书，可复用」的房间可直接打开或复用；「待生成」「已过期」的房间需要生成；「不可用」的房间不能勾选。显示「已生成，待核对」的房间仍可打开，但输入假设需设计人确认，确认前不要直接使用；可点该房间旁的「重新生成并复核」按当前输入重新生成并校验。
        </p>

        {props.hiddenSelectedCount && props.hiddenSelectedCount > 0 ? (
          <Notice tone="info">
            当前筛选隐藏了 {props.hiddenSelectedCount} 间已选房间；已选仍保留（共已选 {selectedRows.length} 间），不会因筛选而悄悄丢弃。可用「清空已选」移除，或清除筛选后查看。
          </Notice>
        ) : null}

        {states.phase === 'loading' || states.phase === 'idle' ? (
          <p style={mutedText()} role="status">正在读取各房间的计算书现状…</p>
        ) : null}

        {states.phase === 'failed' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <ErrorDetails error={states.error} what="读取房间计算书状态失败" />
            <div>
              <button type="button" className="ntfhjs-btn" onClick={() => props.onRefreshStates(false)}>
                重试读取状态
              </button>
            </div>
          </div>
        ) : null}

        {mismatched ? (
          <Notice tone="warning">
            房间计算书状态对应的简略表版本与当前简略表不一致，已暂停勾选与生成。请点击「刷新状态」重新读取。
          </Notice>
        ) : null}

        {statesReady && !mismatched ? (
          <>
            {table.rows.length === 0 ? (
              <EmptyHint>当前简略表没有任何房间，暂无可出书的房间。</EmptyHint>
            ) : (
              <div
                role="group"
                aria-label="选择要生成计算书的房间"
                style={{
                  maxHeight: 300,
                  overflowY: 'auto',
                  border: `1px solid ${tokens.softBorder}`,
                  borderRadius: 8,
                  padding: '4px 0',
                }}
              >
                {table.rows.map((row) => {
                  const state = states.byRoom.get(row.roomId)
                  const badge = describeSheetState(state)
                  const isUnavailable = state?.state === 'unavailable'
                  const hasRecord = state !== undefined
                  const openable = hasRecord && state.filePath && (state.state === 'current' || state.state === 'stale')
                  const review = sheetReviewOf(state)
                  const pendingReview = state?.state === 'current' && review.needsReview
                  return (
                    <div
                      key={row.roomId}
                      data-testid="room-sheet-row"
                      data-room-id={row.roomId}
                      data-needs-review={pendingReview ? 'true' : 'false'}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: 10,
                        padding: '6px 12px',
                        fontSize: 13,
                        lineHeight: 1.6,
                        opacity: isUnavailable ? 0.78 : 1,
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          marginTop: 8,
                          flexShrink: 0,
                          background: selection.has(row.roomId) && !isUnavailable ? tokens.brand : tokens.softBorder,
                        }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <span style={{ fontWeight: 500, color: tokens.labelPrimary }}>{row.label}</span>
                          <ToneBadge display={badge} />
                          {openable && state?.filePath ? (
                            <button
                              type="button"
                              className="ntfhjs-link"
                              onClick={() => void handleOpen(state.filePath as string, row.label)}
                              disabled={openingPath !== null}
                              aria-label={`打开「${row.label}」${state.state === 'stale' ? '的现有（已过期）' : '的当前'}计算书`}
                            >
                              {openingPath === state.filePath ? '打开中…' : state.state === 'stale' ? '打开现有计算书（已过期）' : '打开当前计算书'}
                            </button>
                          ) : null}
                          {pendingReview ? (
                            <button
                              type="button"
                              className="ntfhjs-btn"
                              onClick={() => props.onRegenerate([row.roomId])}
                              disabled={generating || selectionLocked}
                              aria-label={`重新生成并复核「${row.label}」的计算书`}
                              title="跳过复用，按当前输入真实重新生成并校验；只有新结果无警告才会转为可复用"
                            >
                              重新生成并复核
                            </button>
                          ) : null}
                        </div>
                        {state?.reason ? (
                          <span style={{ fontSize: 12, color: tokens.labelSecondary, overflowWrap: 'anywhere' }}>{state.reason}</span>
                        ) : null}
                        {state?.filePath ? (
                          <span style={{ fontSize: 12, color: tokens.labelTertiary, overflowWrap: 'anywhere' }}>{state.filePath}</span>
                        ) : null}
                        {review.needsReview ? <SheetReviewNotice review={state} heading="本房间待核对" /> : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                className="ntfhjs-btn ntfhjs-btn-primary"
                onClick={() => props.onGenerate()}
                disabled={generating || selectionLocked || selectedRows.length === 0}
              >
                {generating ? '正在生成所选房间的计算书…' : `生成所选房间计算书（${selectedRows.length} 间）`}
              </button>
              <span style={{ fontSize: 12, color: tokens.labelSecondary }}>
                只对已勾选的房间发起生成；不会改动未勾选的房间。
              </span>
            </div>
            {pendingReviewIds.length > 0 ? (
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  className="ntfhjs-btn"
                  onClick={() => props.onRegenerate(selectedPendingIds)}
                  disabled={generating || selectionLocked || selectedPendingIds.length === 0}
                  title="强制重新生成并复核所选待核对房间；新结果仍有警告则继续保持待核对"
                >
                  重新生成并复核所选待核对房间（{selectedPendingIds.length} 间）
                </button>
                <span style={{ fontSize: 12, color: tokens.labelSecondary }}>
                  仅对已勾选的待核对房间生效（共 {pendingReviewIds.length} 间待核对）；会真实重新调用生成与校验，不复用旧文件。
                </span>
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {job && jobStatus ? (
        <div
          className="ntfhjs-card"
          role="region"
          aria-label="房间计算书生成任务"
          style={{ borderWidth: 1, borderRadius: 10, borderStyle: 'solid', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <SectionTitle
            right={
              <>
                <ToneBadge display={jobStatus} />
                <span style={{ color: tokens.labelSecondary, fontSize: 12 }}>任务 {job.jobId || '（等待分配）'}</span>
              </>
            }
          >
            生成任务
          </SectionTitle>

          {job.status === 'starting' ? (
            <p style={mutedText()} role="status">
              正在提交生成请求，等待宿主返回任务编号…勾选已暂时锁定。
            </p>
          ) : null}

          {job.status === 'start_failed' && job.error ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <Notice tone="danger">
                <strong>无法启动生成任务</strong>
                {job.error.code ? `（${job.error.code}）` : ''}：{job.error.message}
              </Notice>
              <p style={mutedText({ margin: 0 })}>
                本次没有创建可查询的生成任务。请根据上面的原因处理后，再点击「生成所选房间计算书」重试；当前勾选保持不变。
              </p>
            </div>
          ) : null}

          {job.status === 'poll_error' && job.error ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Notice tone="warning">
                查询任务状态失败：{job.error.code ? `（${job.error.code}）` : ''}
                {job.error.message}
                <br />
                已保留当前显示的上一次任务状态；任务可能仍在后台运行，结果尚未确认。请重试查询。
              </Notice>
              <div>
                <button type="button" className="ntfhjs-btn" onClick={() => props.onRetryPoll()}>
                  重试查询任务状态
                </button>
              </div>
            </div>
          ) : null}

          {job.job ? (
            <>
              <div style={{ fontSize: 13, color: tokens.labelSecondary, display: 'flex', flexWrap: 'wrap', gap: '2px 16px' }}>
                <span>开始于 {formatTimestamp(job.job.startedAt)}</span>
                {job.job.finishedAt ? <span>结束于 {formatTimestamp(job.job.finishedAt)}</span> : null}
                <span>
                  成功 {itemCounts.succeeded - pendingReviewRooms} · 生成中 {itemCounts.running} · 等待 {itemCounts.queued} · 失败 {itemCounts.failed}
                  {pendingReviewRooms > 0 ? ` · 待核对 ${pendingReviewRooms}` : ''}
                </span>
              </div>

              {terminal && job.status === 'completed' ? (
                pendingReviewRooms > 0 ? (
                  <Notice tone="warning">
                    生成任务已完成：{itemCounts.succeeded} 间房间的计算书已生成，其中 {pendingReviewRooms} 间待核对。输入假设仍需设计人确认，确认前不要直接使用；请查看下方每条警告，或点「重新生成并复核」。
                  </Notice>
                ) : (
                  <Notice tone="info">生成任务已完成：全部 {itemCounts.succeeded} 间房间的计算书已成功生成。</Notice>
                )
              ) : null}
              {terminal && job.status === 'completed_with_errors' ? (
                <Notice tone="warning">
                  生成任务已结束，但有 {itemCounts.failed} 间房间失败（成功 {itemCounts.succeeded} 间）。失败原因见下方明细；可重新生成失败房间，或仅导出成功的房间。
                </Notice>
              ) : null}
              {terminal && job.status === 'failed' ? (
                <Notice tone="danger">
                  生成任务失败：{itemCounts.failed} 间房间均未成功。失败原因见下方明细，请处理后重试。
                </Notice>
              ) : null}

              {items.length === 0 ? (
                <p style={mutedText()}>任务详情中没有返回房间条目。</p>
              ) : (
                <div
                  style={{
                    border: `1px solid ${tokens.softBorder}`,
                    borderRadius: 8,
                    overflow: 'hidden',
                  }}
                >
                  {items.map((item, index) => {
                    const badge = describeJobItemStatus(item.status, item)
                    const itemReview = sheetReviewOf(item)
                    const itemPendingReview = item.status === 'succeeded' && itemReview.needsReview
                    const itemOpenable = item.status === 'succeeded' && Boolean(item.filePath)
                    return (
                      <div
                        key={`${item.roomId}-${index}`}
                        data-testid="sheet-job-item"
                        data-room-id={item.roomId}
                        data-status={item.status}
                        data-needs-review={itemPendingReview ? 'true' : 'false'}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          padding: '8px 12px',
                          fontSize: 13,
                          lineHeight: 1.6,
                          borderTop: index === 0 ? 'none' : `1px solid ${tokens.softBorder}`,
                          flexWrap: 'wrap',
                        }}
                      >
                        <span style={{ fontWeight: 500, minWidth: 80, flex: '1 1 120px', color: tokens.labelPrimary }}>
                          {item.roomLabel || item.roomId}
                        </span>
                        <ToneBadge display={badge} />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, flex: '2 1 220px', minWidth: 0 }}>
                          {item.status === 'failed' ? (
                            <span style={{ color: 'var(--dsw-alias-label-primary, CanvasText)', overflowWrap: 'anywhere' }}>
                              {item.message && item.message.trim() ? `失败原因：${item.message}` : '失败原因：后端未提供原因。'}
                            </span>
                          ) : item.message && item.message.trim() ? (
                            <span style={{ color: tokens.labelSecondary, overflowWrap: 'anywhere' }}>{item.message}</span>
                          ) : null}
                          {item.filePath ? (
                            <span style={{ fontSize: 12, color: tokens.labelTertiary, overflowWrap: 'anywhere' }}>{item.filePath}</span>
                          ) : null}
                          {itemPendingReview ? <SheetReviewNotice review={item} heading="本房间待核对" /> : null}
                        </div>
                        {itemOpenable && item.filePath ? (
                          <button
                            type="button"
                            className="ntfhjs-link"
                            onClick={() => void handleOpen(item.filePath as string, item.roomLabel || item.roomId)}
                            disabled={openingPath !== null}
                            aria-label={`打开「${item.roomLabel || item.roomId}」新生成的计算书`}
                          >
                            {openingPath === item.filePath ? '打开中…' : '打开计算书'}
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              )}

              {terminal && hasSucceededItems ? (
                <p style={mutedText()}>
                  任务已结束，可在下方「导出房间计算书」把本次成功生成的计算书导出到您指定的目录。
                </p>
              ) : null}
            </>
          ) : job.status === 'starting' || job.status === 'start_failed' ? null : job.status === 'running' ? (
            <p style={mutedText()} role="status">
              任务已提交，正在读取任务详情…
            </p>
          ) : (
            <p style={mutedText()}>暂未取得任务详情。</p>
          )}
        </div>
      ) : null}
    </div>
  )
}

export default RoomSheetsPanel
