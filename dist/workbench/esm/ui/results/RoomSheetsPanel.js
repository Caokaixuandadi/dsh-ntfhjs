import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from 'react';
import { describeJobItemStatus, describeJobStatus, describeSheetState, errorMessageOf, formatTimestamp, pendingReviewItemCount, sheetReviewOf, } from './format.js';
import { SheetReviewNotice } from './SheetReviewNotice.js';
import { EmptyHint, ErrorDetails, Notice, SectionTitle, ToneBadge, mutedText } from './shared.js';
import { tokens } from './theme.js';
function jobStatusBadge(job) {
    const status = job.status;
    if (status === 'starting')
        return { label: '正在启动生成任务…', tone: 'info' };
    if (status === 'start_failed')
        return { label: '生成任务启动失败', tone: 'danger', detail: job.error?.message };
    if (status === 'poll_error')
        return { label: '任务状态查询失败', tone: 'danger', detail: job.error?.message };
    return describeJobStatus(status, job.job?.items);
}
/**
 * 07 房间计算书：展示每间房的计算书现状，勾选房间发起生成任务，展示真实任务状态/失败原因，
 * 并允许打开已登记的计算书文件。
 *
 * 本组件不持有任务状态与轮询（由 ResultsPanel 统一调度），只通过回调发出意图；
 * 勾选集合始终由 ResultsPanel 按当前简略表房间收窄后再传进来。
 * 未勾选的房间绝不发送给后端；命令处于启动/运行/查询失败状态时锁定勾选。
 */
export function RoomSheetsPanel(props) {
    const { api, projectId, table, states, selection, generating, job } = props;
    const [openingPath, setOpeningPath] = useState(null);
    // 打开文件的回执只在“仍是同一工程、同一简略表版本、组件仍挂载”时上报，防止旧回执串到新界面。
    const liveRef = useRef(true);
    const tableAtRender = useRef(table);
    tableAtRender.current = table;
    useEffect(() => () => {
        liveRef.current = false;
    }, []);
    const statesReady = states.phase === 'ready';
    const mismatched = states.phase === 'ready' && states.fingerprint !== table.fingerprint;
    const stateOf = (roomId) => states.phase === 'ready' && !mismatched ? states.byRoom.get(roomId) : undefined;
    const selectableIds = useMemo(() => table.rows
        .filter((row) => {
        const state = states.phase === 'ready' && states.fingerprint === table.fingerprint ? states.byRoom.get(row.roomId) : undefined;
        return state !== undefined && state.state !== 'unavailable';
    })
        .map((row) => row.roomId), [table, states]);
    const selectableSet = useMemo(() => new Set(selectableIds), [selectableIds]);
    const selectedRows = table.rows.filter((row) => selection.has(row.roomId) && selectableSet.has(row.roomId));
    const selectionLocked = generating || states.phase !== 'ready' || mismatched;
    /** 已生成但仍待核对、且允许重新生成的房间（不可用房间保持不可选）。 */
    const pendingReviewIds = table.rows
        .filter((row) => {
        if (!selectableSet.has(row.roomId))
            return false;
        const state = stateOf(row.roomId);
        return state !== undefined && state.state === 'current' && sheetReviewOf(state).needsReview;
    })
        .map((row) => row.roomId);
    const selectedPendingIds = selectedRows.filter((row) => pendingReviewIds.includes(row.roomId)).map((row) => row.roomId);
    const handleOpen = async (path, label) => {
        if (openingPath)
            return;
        const tableAtStart = table;
        props.onFeedback(null);
        setOpeningPath(path);
        const stillCurrent = () => liveRef.current && tableAtRender.current === tableAtStart;
        try {
            await api.openFile({ projectId, path });
            if (!stillCurrent())
                return;
            props.onFeedback({ tone: 'success', message: `已打开「${label}」的计算书：${path}` });
        }
        catch (error) {
            if (!stillCurrent())
                return;
            const info = errorMessageOf(error);
            props.onFeedback({
                tone: 'danger',
                message: `无法打开「${label}」的计算书：${info.message}`,
                ...(info.code ? { code: info.code } : {}),
            });
        }
        finally {
            if (stillCurrent())
                setOpeningPath(null);
        }
    };
    const jobStatus = job ? jobStatusBadge(job) : null;
    const items = job?.job?.items ?? [];
    const itemCounts = {
        succeeded: items.filter((item) => item.status === 'succeeded').length,
        running: items.filter((item) => item.status === 'running').length,
        queued: items.filter((item) => item.status === 'queued').length,
        failed: items.filter((item) => item.status === 'failed').length,
    };
    const hasSucceededItems = items.some((item) => item.status === 'succeeded');
    const pendingReviewRooms = pendingReviewItemCount(items);
    const terminal = job !== null && (job.status === 'completed' || job.status === 'completed_with_errors' || job.status === 'failed');
    return (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 12 }, children: [_jsxs("div", { className: "ntfhjs-card", style: { borderWidth: 1, borderRadius: 10, borderStyle: 'solid', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }, children: [_jsx(SectionTitle, { right: _jsxs(_Fragment, { children: [_jsxs("span", { style: { color: tokens.labelSecondary }, children: ["\u5DF2\u9009 ", selectedRows.length, " \u95F4"] }), _jsxs("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onSetSelection(selectableIds), disabled: selectionLocked || selectableIds.length === 0 || selectedRows.length === selectableIds.length, title: "\u5168\u9009\u672C\u7B80\u7565\u8868\u4E2D\u5168\u90E8\u53EF\u751F\u6210\u7684\u623F\u95F4\uFF08\u4E0D\u53D7\u4E0A\u65B9\u7B5B\u9009\u5F71\u54CD\uFF09", children: ["\u5168\u9009\u5168\u90E8\u53EF\u7528\u623F\u95F4\uFF08", selectableIds.length, " \u95F4\uFF09"] }), _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onSetSelection([]), disabled: generating || selectedRows.length === 0, children: "\u6E05\u7A7A\u5DF2\u9009" }), _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onRefreshStates(true), disabled: states.phase === 'loading' || generating, children: states.phase === 'loading' ? '读取中…' : '刷新状态' })] }), children: "\u623F\u95F4\u8BA1\u7B97\u4E66" }), _jsx("p", { style: mutedText(), children: "\u8BF7\u5728\u4E0A\u65B9\u7B80\u7565\u8868\u4E2D\u52FE\u9009\u9700\u8981\u51FA\u4E66\u7684\u623F\u95F4\uFF08\u8868\u5934\u590D\u9009\u6846\u53EA\u5168\u9009/\u53D6\u6D88\u5F53\u524D\u7B5B\u9009\u7ED3\u679C\uFF0C\u5355\u884C\u590D\u9009\u6846\u9010\u95F4\u5207\u6362\uFF09\uFF0C\u518D\u751F\u6210\u6240\u9009\u623F\u95F4\u7684\u8BA1\u7B97\u4E66\u3002\u6807\u8BB0\u4E3A\u300C\u5DF2\u6709\u8BA1\u7B97\u4E66\uFF0C\u53EF\u590D\u7528\u300D\u7684\u623F\u95F4\u53EF\u76F4\u63A5\u6253\u5F00\u6216\u590D\u7528\uFF1B\u300C\u5F85\u751F\u6210\u300D\u300C\u5DF2\u8FC7\u671F\u300D\u7684\u623F\u95F4\u9700\u8981\u751F\u6210\uFF1B\u300C\u4E0D\u53EF\u7528\u300D\u7684\u623F\u95F4\u4E0D\u80FD\u52FE\u9009\u3002\u663E\u793A\u300C\u5DF2\u751F\u6210\uFF0C\u5F85\u6838\u5BF9\u300D\u7684\u623F\u95F4\u4ECD\u53EF\u6253\u5F00\uFF0C\u4F46\u8F93\u5165\u5047\u8BBE\u9700\u8BBE\u8BA1\u4EBA\u786E\u8BA4\uFF0C\u786E\u8BA4\u524D\u4E0D\u8981\u76F4\u63A5\u4F7F\u7528\uFF1B\u53EF\u70B9\u8BE5\u623F\u95F4\u65C1\u7684\u300C\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838\u300D\u6309\u5F53\u524D\u8F93\u5165\u91CD\u65B0\u751F\u6210\u5E76\u6821\u9A8C\u3002" }), props.hiddenSelectedCount && props.hiddenSelectedCount > 0 ? (_jsxs(Notice, { tone: "info", children: ["\u5F53\u524D\u7B5B\u9009\u9690\u85CF\u4E86 ", props.hiddenSelectedCount, " \u95F4\u5DF2\u9009\u623F\u95F4\uFF1B\u5DF2\u9009\u4ECD\u4FDD\u7559\uFF08\u5171\u5DF2\u9009 ", selectedRows.length, " \u95F4\uFF09\uFF0C\u4E0D\u4F1A\u56E0\u7B5B\u9009\u800C\u6084\u6084\u4E22\u5F03\u3002\u53EF\u7528\u300C\u6E05\u7A7A\u5DF2\u9009\u300D\u79FB\u9664\uFF0C\u6216\u6E05\u9664\u7B5B\u9009\u540E\u67E5\u770B\u3002"] })) : null, states.phase === 'loading' || states.phase === 'idle' ? (_jsx("p", { style: mutedText(), role: "status", children: "\u6B63\u5728\u8BFB\u53D6\u5404\u623F\u95F4\u7684\u8BA1\u7B97\u4E66\u73B0\u72B6\u2026" })) : null, states.phase === 'failed' ? (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: [_jsx(ErrorDetails, { error: states.error, what: "\u8BFB\u53D6\u623F\u95F4\u8BA1\u7B97\u4E66\u72B6\u6001\u5931\u8D25" }), _jsx("div", { children: _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onRefreshStates(false), children: "\u91CD\u8BD5\u8BFB\u53D6\u72B6\u6001" }) })] })) : null, mismatched ? (_jsx(Notice, { tone: "warning", children: "\u623F\u95F4\u8BA1\u7B97\u4E66\u72B6\u6001\u5BF9\u5E94\u7684\u7B80\u7565\u8868\u7248\u672C\u4E0E\u5F53\u524D\u7B80\u7565\u8868\u4E0D\u4E00\u81F4\uFF0C\u5DF2\u6682\u505C\u52FE\u9009\u4E0E\u751F\u6210\u3002\u8BF7\u70B9\u51FB\u300C\u5237\u65B0\u72B6\u6001\u300D\u91CD\u65B0\u8BFB\u53D6\u3002" })) : null, statesReady && !mismatched ? (_jsxs(_Fragment, { children: [table.rows.length === 0 ? (_jsx(EmptyHint, { children: "\u5F53\u524D\u7B80\u7565\u8868\u6CA1\u6709\u4EFB\u4F55\u623F\u95F4\uFF0C\u6682\u65E0\u53EF\u51FA\u4E66\u7684\u623F\u95F4\u3002" })) : (_jsx("div", { role: "group", "aria-label": "\u9009\u62E9\u8981\u751F\u6210\u8BA1\u7B97\u4E66\u7684\u623F\u95F4", style: {
                                    maxHeight: 300,
                                    overflowY: 'auto',
                                    border: `1px solid ${tokens.softBorder}`,
                                    borderRadius: 8,
                                    padding: '4px 0',
                                }, children: table.rows.map((row) => {
                                    const state = states.byRoom.get(row.roomId);
                                    const badge = describeSheetState(state);
                                    const isUnavailable = state?.state === 'unavailable';
                                    const hasRecord = state !== undefined;
                                    const openable = hasRecord && state.filePath && (state.state === 'current' || state.state === 'stale');
                                    const review = sheetReviewOf(state);
                                    const pendingReview = state?.state === 'current' && review.needsReview;
                                    return (_jsxs("div", { "data-testid": "room-sheet-row", "data-room-id": row.roomId, "data-needs-review": pendingReview ? 'true' : 'false', style: {
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: 10,
                                            padding: '6px 12px',
                                            fontSize: 13,
                                            lineHeight: 1.6,
                                            opacity: isUnavailable ? 0.78 : 1,
                                        }, children: [_jsx("span", { "aria-hidden": "true", style: {
                                                    width: 6,
                                                    height: 6,
                                                    borderRadius: '50%',
                                                    marginTop: 8,
                                                    flexShrink: 0,
                                                    background: selection.has(row.roomId) && !isUnavailable ? tokens.brand : tokens.softBorder,
                                                } }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, flex: 1 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }, children: [_jsx("span", { style: { fontWeight: 500, color: tokens.labelPrimary }, children: row.label }), _jsx(ToneBadge, { display: badge }), openable && state?.filePath ? (_jsx("button", { type: "button", className: "ntfhjs-link", onClick: () => void handleOpen(state.filePath, row.label), disabled: openingPath !== null, "aria-label": `打开「${row.label}」${state.state === 'stale' ? '的现有（已过期）' : '的当前'}计算书`, children: openingPath === state.filePath ? '打开中…' : state.state === 'stale' ? '打开现有计算书（已过期）' : '打开当前计算书' })) : null, pendingReview ? (_jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onRegenerate([row.roomId]), disabled: generating || selectionLocked, "aria-label": `重新生成并复核「${row.label}」的计算书`, title: "\u8DF3\u8FC7\u590D\u7528\uFF0C\u6309\u5F53\u524D\u8F93\u5165\u771F\u5B9E\u91CD\u65B0\u751F\u6210\u5E76\u6821\u9A8C\uFF1B\u53EA\u6709\u65B0\u7ED3\u679C\u65E0\u8B66\u544A\u624D\u4F1A\u8F6C\u4E3A\u53EF\u590D\u7528", children: "\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838" })) : null] }), state?.reason ? (_jsx("span", { style: { fontSize: 12, color: tokens.labelSecondary, overflowWrap: 'anywhere' }, children: state.reason })) : null, state?.filePath ? (_jsx("span", { style: { fontSize: 12, color: tokens.labelTertiary, overflowWrap: 'anywhere' }, children: state.filePath })) : null, review.needsReview ? _jsx(SheetReviewNotice, { review: state, heading: "\u672C\u623F\u95F4\u5F85\u6838\u5BF9" }) : null] })] }, row.roomId));
                                }) })), _jsxs("div", { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }, children: [_jsx("button", { type: "button", className: "ntfhjs-btn ntfhjs-btn-primary", onClick: () => props.onGenerate(), disabled: generating || selectionLocked || selectedRows.length === 0, children: generating ? '正在生成所选房间的计算书…' : `生成所选房间计算书（${selectedRows.length} 间）` }), _jsx("span", { style: { fontSize: 12, color: tokens.labelSecondary }, children: "\u53EA\u5BF9\u5DF2\u52FE\u9009\u7684\u623F\u95F4\u53D1\u8D77\u751F\u6210\uFF1B\u4E0D\u4F1A\u6539\u52A8\u672A\u52FE\u9009\u7684\u623F\u95F4\u3002" })] }), pendingReviewIds.length > 0 ? (_jsxs("div", { style: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }, children: [_jsxs("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onRegenerate(selectedPendingIds), disabled: generating || selectionLocked || selectedPendingIds.length === 0, title: "\u5F3A\u5236\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838\u6240\u9009\u5F85\u6838\u5BF9\u623F\u95F4\uFF1B\u65B0\u7ED3\u679C\u4ECD\u6709\u8B66\u544A\u5219\u7EE7\u7EED\u4FDD\u6301\u5F85\u6838\u5BF9", children: ["\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838\u6240\u9009\u5F85\u6838\u5BF9\u623F\u95F4\uFF08", selectedPendingIds.length, " \u95F4\uFF09"] }), _jsxs("span", { style: { fontSize: 12, color: tokens.labelSecondary }, children: ["\u4EC5\u5BF9\u5DF2\u52FE\u9009\u7684\u5F85\u6838\u5BF9\u623F\u95F4\u751F\u6548\uFF08\u5171 ", pendingReviewIds.length, " \u95F4\u5F85\u6838\u5BF9\uFF09\uFF1B\u4F1A\u771F\u5B9E\u91CD\u65B0\u8C03\u7528\u751F\u6210\u4E0E\u6821\u9A8C\uFF0C\u4E0D\u590D\u7528\u65E7\u6587\u4EF6\u3002"] })] })) : null] })) : null] }), job && jobStatus ? (_jsxs("div", { className: "ntfhjs-card", role: "region", "aria-label": "\u623F\u95F4\u8BA1\u7B97\u4E66\u751F\u6210\u4EFB\u52A1", style: { borderWidth: 1, borderRadius: 10, borderStyle: 'solid', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10 }, children: [_jsx(SectionTitle, { right: _jsxs(_Fragment, { children: [_jsx(ToneBadge, { display: jobStatus }), _jsxs("span", { style: { color: tokens.labelSecondary, fontSize: 12 }, children: ["\u4EFB\u52A1 ", job.jobId || '（等待分配）'] })] }), children: "\u751F\u6210\u4EFB\u52A1" }), job.status === 'starting' ? (_jsx("p", { style: mutedText(), role: "status", children: "\u6B63\u5728\u63D0\u4EA4\u751F\u6210\u8BF7\u6C42\uFF0C\u7B49\u5F85\u5BBF\u4E3B\u8FD4\u56DE\u4EFB\u52A1\u7F16\u53F7\u2026\u52FE\u9009\u5DF2\u6682\u65F6\u9501\u5B9A\u3002" })) : null, job.status === 'start_failed' && job.error ? (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [_jsxs(Notice, { tone: "danger", children: [_jsx("strong", { children: "\u65E0\u6CD5\u542F\u52A8\u751F\u6210\u4EFB\u52A1" }), job.error.code ? `（${job.error.code}）` : '', "\uFF1A", job.error.message] }), _jsx("p", { style: mutedText({ margin: 0 }), children: "\u672C\u6B21\u6CA1\u6709\u521B\u5EFA\u53EF\u67E5\u8BE2\u7684\u751F\u6210\u4EFB\u52A1\u3002\u8BF7\u6839\u636E\u4E0A\u9762\u7684\u539F\u56E0\u5904\u7406\u540E\uFF0C\u518D\u70B9\u51FB\u300C\u751F\u6210\u6240\u9009\u623F\u95F4\u8BA1\u7B97\u4E66\u300D\u91CD\u8BD5\uFF1B\u5F53\u524D\u52FE\u9009\u4FDD\u6301\u4E0D\u53D8\u3002" })] })) : null, job.status === 'poll_error' && job.error ? (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 8 }, children: [_jsxs(Notice, { tone: "warning", children: ["\u67E5\u8BE2\u4EFB\u52A1\u72B6\u6001\u5931\u8D25\uFF1A", job.error.code ? `（${job.error.code}）` : '', job.error.message, _jsx("br", {}), "\u5DF2\u4FDD\u7559\u5F53\u524D\u663E\u793A\u7684\u4E0A\u4E00\u6B21\u4EFB\u52A1\u72B6\u6001\uFF1B\u4EFB\u52A1\u53EF\u80FD\u4ECD\u5728\u540E\u53F0\u8FD0\u884C\uFF0C\u7ED3\u679C\u5C1A\u672A\u786E\u8BA4\u3002\u8BF7\u91CD\u8BD5\u67E5\u8BE2\u3002"] }), _jsx("div", { children: _jsx("button", { type: "button", className: "ntfhjs-btn", onClick: () => props.onRetryPoll(), children: "\u91CD\u8BD5\u67E5\u8BE2\u4EFB\u52A1\u72B6\u6001" }) })] })) : null, job.job ? (_jsxs(_Fragment, { children: [_jsxs("div", { style: { fontSize: 13, color: tokens.labelSecondary, display: 'flex', flexWrap: 'wrap', gap: '2px 16px' }, children: [_jsxs("span", { children: ["\u5F00\u59CB\u4E8E ", formatTimestamp(job.job.startedAt)] }), job.job.finishedAt ? _jsxs("span", { children: ["\u7ED3\u675F\u4E8E ", formatTimestamp(job.job.finishedAt)] }) : null, _jsxs("span", { children: ["\u6210\u529F ", itemCounts.succeeded - pendingReviewRooms, " \u00B7 \u751F\u6210\u4E2D ", itemCounts.running, " \u00B7 \u7B49\u5F85 ", itemCounts.queued, " \u00B7 \u5931\u8D25 ", itemCounts.failed, pendingReviewRooms > 0 ? ` · 待核对 ${pendingReviewRooms}` : ''] })] }), terminal && job.status === 'completed' ? (pendingReviewRooms > 0 ? (_jsxs(Notice, { tone: "warning", children: ["\u751F\u6210\u4EFB\u52A1\u5DF2\u5B8C\u6210\uFF1A", itemCounts.succeeded, " \u95F4\u623F\u95F4\u7684\u8BA1\u7B97\u4E66\u5DF2\u751F\u6210\uFF0C\u5176\u4E2D ", pendingReviewRooms, " \u95F4\u5F85\u6838\u5BF9\u3002\u8F93\u5165\u5047\u8BBE\u4ECD\u9700\u8BBE\u8BA1\u4EBA\u786E\u8BA4\uFF0C\u786E\u8BA4\u524D\u4E0D\u8981\u76F4\u63A5\u4F7F\u7528\uFF1B\u8BF7\u67E5\u770B\u4E0B\u65B9\u6BCF\u6761\u8B66\u544A\uFF0C\u6216\u70B9\u300C\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838\u300D\u3002"] })) : (_jsxs(Notice, { tone: "info", children: ["\u751F\u6210\u4EFB\u52A1\u5DF2\u5B8C\u6210\uFF1A\u5168\u90E8 ", itemCounts.succeeded, " \u95F4\u623F\u95F4\u7684\u8BA1\u7B97\u4E66\u5DF2\u6210\u529F\u751F\u6210\u3002"] }))) : null, terminal && job.status === 'completed_with_errors' ? (_jsxs(Notice, { tone: "warning", children: ["\u751F\u6210\u4EFB\u52A1\u5DF2\u7ED3\u675F\uFF0C\u4F46\u6709 ", itemCounts.failed, " \u95F4\u623F\u95F4\u5931\u8D25\uFF08\u6210\u529F ", itemCounts.succeeded, " \u95F4\uFF09\u3002\u5931\u8D25\u539F\u56E0\u89C1\u4E0B\u65B9\u660E\u7EC6\uFF1B\u53EF\u91CD\u65B0\u751F\u6210\u5931\u8D25\u623F\u95F4\uFF0C\u6216\u4EC5\u5BFC\u51FA\u6210\u529F\u7684\u623F\u95F4\u3002"] })) : null, terminal && job.status === 'failed' ? (_jsxs(Notice, { tone: "danger", children: ["\u751F\u6210\u4EFB\u52A1\u5931\u8D25\uFF1A", itemCounts.failed, " \u95F4\u623F\u95F4\u5747\u672A\u6210\u529F\u3002\u5931\u8D25\u539F\u56E0\u89C1\u4E0B\u65B9\u660E\u7EC6\uFF0C\u8BF7\u5904\u7406\u540E\u91CD\u8BD5\u3002"] })) : null, items.length === 0 ? (_jsx("p", { style: mutedText(), children: "\u4EFB\u52A1\u8BE6\u60C5\u4E2D\u6CA1\u6709\u8FD4\u56DE\u623F\u95F4\u6761\u76EE\u3002" })) : (_jsx("div", { style: {
                                    border: `1px solid ${tokens.softBorder}`,
                                    borderRadius: 8,
                                    overflow: 'hidden',
                                }, children: items.map((item, index) => {
                                    const badge = describeJobItemStatus(item.status, item);
                                    const itemReview = sheetReviewOf(item);
                                    const itemPendingReview = item.status === 'succeeded' && itemReview.needsReview;
                                    const itemOpenable = item.status === 'succeeded' && Boolean(item.filePath);
                                    return (_jsxs("div", { "data-testid": "sheet-job-item", "data-room-id": item.roomId, "data-status": item.status, "data-needs-review": itemPendingReview ? 'true' : 'false', style: {
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: 10,
                                            padding: '8px 12px',
                                            fontSize: 13,
                                            lineHeight: 1.6,
                                            borderTop: index === 0 ? 'none' : `1px solid ${tokens.softBorder}`,
                                            flexWrap: 'wrap',
                                        }, children: [_jsx("span", { style: { fontWeight: 500, minWidth: 80, flex: '1 1 120px', color: tokens.labelPrimary }, children: item.roomLabel || item.roomId }), _jsx(ToneBadge, { display: badge }), _jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: 2, flex: '2 1 220px', minWidth: 0 }, children: [item.status === 'failed' ? (_jsx("span", { style: { color: 'var(--dsw-alias-label-primary, CanvasText)', overflowWrap: 'anywhere' }, children: item.message && item.message.trim() ? `失败原因：${item.message}` : '失败原因：后端未提供原因。' })) : item.message && item.message.trim() ? (_jsx("span", { style: { color: tokens.labelSecondary, overflowWrap: 'anywhere' }, children: item.message })) : null, item.filePath ? (_jsx("span", { style: { fontSize: 12, color: tokens.labelTertiary, overflowWrap: 'anywhere' }, children: item.filePath })) : null, itemPendingReview ? _jsx(SheetReviewNotice, { review: item, heading: "\u672C\u623F\u95F4\u5F85\u6838\u5BF9" }) : null] }), itemOpenable && item.filePath ? (_jsx("button", { type: "button", className: "ntfhjs-link", onClick: () => void handleOpen(item.filePath, item.roomLabel || item.roomId), disabled: openingPath !== null, "aria-label": `打开「${item.roomLabel || item.roomId}」新生成的计算书`, children: openingPath === item.filePath ? '打开中…' : '打开计算书' })) : null] }, `${item.roomId}-${index}`));
                                }) })), terminal && hasSucceededItems ? (_jsx("p", { style: mutedText(), children: "\u4EFB\u52A1\u5DF2\u7ED3\u675F\uFF0C\u53EF\u5728\u4E0B\u65B9\u300C\u5BFC\u51FA\u623F\u95F4\u8BA1\u7B97\u4E66\u300D\u628A\u672C\u6B21\u6210\u529F\u751F\u6210\u7684\u8BA1\u7B97\u4E66\u5BFC\u51FA\u5230\u60A8\u6307\u5B9A\u7684\u76EE\u5F55\u3002" })) : null] })) : job.status === 'starting' || job.status === 'start_failed' ? null : job.status === 'running' ? (_jsx("p", { style: mutedText(), role: "status", children: "\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u6B63\u5728\u8BFB\u53D6\u4EFB\u52A1\u8BE6\u60C5\u2026" })) : (_jsx("p", { style: mutedText(), children: "\u6682\u672A\u53D6\u5F97\u4EFB\u52A1\u8BE6\u60C5\u3002" }))] })) : null] }));
}
export default RoomSheetsPanel;
