import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
const inputId = (kind, rowNumber, fieldKey) => `ntfp-${kind}-${rowNumber}-${fieldKey}`;
const pendingKey = (roomId, fieldKey) => `${roomId}\u0000${fieldKey}`;
function errorMessage(error) {
    if (error && typeof error === 'object') {
        const candidate = error;
        const code = typeof candidate.code === 'string' ? `（${candidate.code}）` : '';
        if (typeof candidate.message === 'string' && candidate.message)
            return `${candidate.message}${code}`;
    }
    return typeof error === 'string' ? error : '操作失败，请稍后重试。';
}
function formatTime(value) {
    if (!value)
        return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}
function sameValue(a, b) {
    return a === b || (a === null && b === undefined) || (a === undefined && b === null);
}
/** HTML 输入控件给的是字符串；数值字段必须在进入 API 前还原为 JSON 数字，否则校验器会按文本拒绝。 */
function editorInputValue(control, raw) {
    const trimmed = raw.trim();
    if (trimmed === '')
        return null;
    if (control === 'number') {
        const parsed = Number(trimmed);
        return Number.isFinite(parsed) ? parsed : trimmed;
    }
    return control === 'select' ? trimmed : raw;
}
/**
 * 一张表第一页的编辑区：左侧是真实活动房间，右侧按模板字段的业务分组逐房间填写。
 * 输入先进入本组件的待保存队列，经防抖调用 Host 草稿接口；此组件绝不读写 Excel。
 */
export function ParameterFormEditor({ api, projectId, initialDetail, onDetailChanged, onClose }) {
    const [detail, setDetail] = useState(initialDetail);
    const detailRef = useRef(initialDetail);
    const [pending, setPending] = useState(() => new Map());
    const pendingRef = useRef(new Map());
    const inFlightRef = useRef(null);
    const flushRef = useRef(async () => null);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState(null);
    const [actionError, setActionError] = useState(null);
    const [published, setPublished] = useState(null);
    const [discardArmed, setDiscardArmed] = useState(false);
    const [publishing, setPublishing] = useState(false);
    const [search, setSearch] = useState('');
    const [onlyProblems, setOnlyProblems] = useState(false);
    const [selectedRoomId, setSelectedRoomId] = useState(() => initialDetail.rows.find((row) => row.active && row.issues.length > 0)?.id
        ?? initialDetail.rows.find((row) => row.active)?.id ?? null);
    const [groupFilter, setGroupFilter] = useState('all');
    const [showIssues, setShowIssues] = useState(initialDetail.errors > 0);
    const [focusTarget, setFocusTarget] = useState(null);
    const commitDetail = useCallback((next) => {
        detailRef.current = next;
        setDetail(next);
        onDetailChanged(next);
    }, [onDetailChanged]);
    const setPendingBoth = useCallback((next) => {
        pendingRef.current = next;
        setPending(next);
    }, []);
    const flushPending = useCallback(async () => {
        // 保存一张表必须串行。若上一次还在路上，等它完成后继续处理新产生的改动。
        if (inFlightRef.current) {
            await inFlightRef.current;
            if (pendingRef.current.size > 0)
                return flushRef.current();
            return detailRef.current;
        }
        const snapshot = [...pendingRef.current.entries()];
        if (snapshot.length === 0)
            return detailRef.current;
        let task;
        const run = async () => {
            setSaving(true);
            try {
                const next = await api.saveParameterDraft(projectId, detailRef.current.kind, {
                    revision: detailRef.current.draftRevision,
                    changes: snapshot.map(([, change]) => change),
                });
                const remaining = new Map();
                for (const [key, current] of pendingRef.current.entries()) {
                    const sent = snapshot.find(([snapshotKey]) => snapshotKey === key)?.[1];
                    // 请求期间用户又改了同一格：新值继续留在队列里，不能被这次响应冲掉。
                    if (!sent || !sameValue(sent.value, current.value))
                        remaining.set(key, current);
                }
                setPendingBoth(remaining);
                setSaveError(null);
                commitDetail(next);
                setActionError(null);
                return next;
            }
            catch (error) {
                setSaveError(errorMessage(error));
                return null;
            }
            finally {
                if (inFlightRef.current === task)
                    inFlightRef.current = null;
                setSaving(false);
            }
        };
        task = run();
        inFlightRef.current = task;
        return task;
    }, [api, commitDetail, projectId, setPendingBoth]);
    flushRef.current = flushPending;
    // 输入后约 0.6 秒自动保存；失焦和点“立即保存草稿/发布”也会立刻推进队列。
    useEffect(() => {
        if (pending.size === 0)
            return;
        const timer = window.setTimeout(() => { void flushRef.current(); }, 600);
        return () => window.clearTimeout(timer);
    }, [pending]);
    // 切换工程或离开本编辑区时，最后一批输入仍会交给 Host 草稿队列。
    useEffect(() => () => {
        if (pendingRef.current.size > 0)
            void flushRef.current();
    }, []);
    const effectiveIssues = useMemo(() => detail.issues.filter((issue) => {
        if (!issue.roomId || !issue.fieldKey)
            return true;
        return !pending.has(pendingKey(issue.roomId, issue.fieldKey));
    }), [detail.issues, pending]);
    const errorCount = effectiveIssues.filter((issue) => issue.severity === 'error').length;
    const warningCount = effectiveIssues.filter((issue) => issue.severity === 'warning').length;
    const activeRows = useMemo(() => detail.rows.filter((row) => row.active), [detail.rows]);
    const visibleRows = useMemo(() => {
        const needle = search.trim().toLocaleLowerCase();
        // 空白模板行也必须可选：实际 v18 模板导入后没有任何活动房间，用户需要从
        // 某一空行开始录入（保存第一个值后该行才成为活动房间），不能只显示已有行。
        return detail.rows.filter((row) => {
            if (needle && !row.roomLabel.toLocaleLowerCase().includes(needle) && !String(row.rowNumber).includes(needle))
                return false;
            if (onlyProblems && (!row.active || row.issues.length === 0))
                return false;
            return true;
        });
    }, [detail.rows, onlyProblems, search]);
    const selectedRow = visibleRows.find((row) => row.id === selectedRoomId) ?? null;
    useEffect(() => {
        if (visibleRows.some((row) => row.id === selectedRoomId))
            return;
        setSelectedRoomId(visibleRows[0]?.id ?? null);
    }, [selectedRoomId, visibleRows]);
    const groups = useMemo(() => {
        const grouped = new Map();
        for (const field of detail.fields) {
            const list = grouped.get(field.group) ?? [];
            list.push(field);
            grouped.set(field.group, list);
        }
        return [...grouped.entries()];
    }, [detail.fields]);
    useEffect(() => {
        if (groupFilter !== 'all' && !groups.some(([name]) => name === groupFilter))
            setGroupFilter('all');
    }, [groupFilter, groups]);
    const displayedGroups = groupFilter === 'all' ? groups : groups.filter(([name]) => name === groupFilter);
    useEffect(() => {
        if (!focusTarget)
            return;
        const timer = window.setTimeout(() => {
            const row = detailRef.current.rows.find((candidate) => candidate.id === focusTarget.roomId);
            if (row) {
                const key = focusTarget.fieldKey ?? detailRef.current.fields.find((field) => field.key === 'A')?.key ?? detailRef.current.fields[0]?.key;
                const element = key ? document.getElementById(inputId(detailRef.current.kind, row.rowNumber, key)) : null;
                if (element instanceof HTMLElement) {
                    element.scrollIntoView?.({ block: 'center' });
                    element.focus?.();
                }
            }
            setFocusTarget(null);
        }, 30);
        return () => window.clearTimeout(timer);
    }, [focusTarget, selectedRoomId, displayedGroups]);
    const updateField = (roomId, fieldKey, value) => {
        const next = new Map(pendingRef.current);
        const key = pendingKey(roomId, fieldKey);
        const row = detail.rows.find((candidate) => candidate.id === roomId);
        if (!row)
            return;
        // 改回服务器当前值时，不必浪费一次写入。
        if (sameValue(row.values[fieldKey] ?? null, value))
            next.delete(key);
        else
            next.set(key, { roomId, fieldKey, value });
        setPendingBoth(next);
        setSaveError(null);
        setActionError(null);
        setPublished(null);
    };
    const locateIssue = (issue) => {
        if (!issue.roomId)
            return;
        setSearch('');
        setOnlyProblems(false);
        setSelectedRoomId(issue.roomId);
        setGroupFilter('all');
        setFocusTarget({ roomId: issue.roomId, fieldKey: issue.fieldKey });
    };
    const locateFirstError = () => {
        const first = effectiveIssues.find((issue) => issue.severity === 'error');
        if (!first)
            return;
        setShowIssues(true);
        if (first.roomId)
            setOnlyProblems(true);
        locateIssue(first);
    };
    const handlePublish = async () => {
        setActionError(null);
        setPublished(null);
        setDiscardArmed(false);
        setPublishing(true);
        try {
            let attempts = 0;
            while ((inFlightRef.current || pendingRef.current.size > 0) && attempts < 12) {
                attempts += 1;
                const result = await flushRef.current();
                if (!result && (inFlightRef.current || pendingRef.current.size > 0)) {
                    setActionError('还有改动未保存为草稿，暂不能发布。请查看保存错误后重试。');
                    return;
                }
                if (inFlightRef.current)
                    await inFlightRef.current;
            }
            if (inFlightRef.current || pendingRef.current.size > 0) {
                setActionError('改动仍在保存，请稍候再发布。');
                return;
            }
            const latest = detailRef.current;
            if (latest.errors > 0) {
                locateFirstError();
                setActionError(`有 ${latest.errors} 项错误会阻止发布；已在下方定位。修正并等待草稿保存后再发布。`);
                return;
            }
            const next = await api.publishParameterForm(projectId, latest.kind, { revision: latest.draftRevision });
            commitDetail(next);
            setDiscardArmed(false);
            setShowIssues(next.errors > 0);
            setPublished(next.requiresExcelRecalculation
                ? '已发布到项目交接工作簿。公式旧缓存已清除，需用 Excel/WPS 打开重算后才能作为计算结果；保存不等于用户确认全部工程假设，也不会自动把阶段标为完成。'
                : '已发布到项目交接工作簿，等待 Agent 核验。');
        }
        catch (error) {
            setActionError(errorMessage(error));
        }
        finally {
            setPublishing(false);
        }
    };
    const handleDiscard = async () => {
        if (!discardArmed) {
            setDiscardArmed(true);
            return;
        }
        setActionError(null);
        setPublished(null);
        try {
            if (inFlightRef.current)
                await inFlightRef.current;
            setPendingBoth(new Map());
            const next = await api.discardParameterDraft(projectId, detailRef.current.kind);
            commitDetail(next);
            setDiscardArmed(false);
            setSaveError(null);
        }
        catch (error) {
            setActionError(errorMessage(error));
        }
    };
    const handleClose = async () => {
        if (!onClose)
            return;
        if (inFlightRef.current || pendingRef.current.size > 0) {
            let attempts = 0;
            while ((inFlightRef.current || pendingRef.current.size > 0) && attempts < 4) {
                attempts += 1;
                const result = await flushRef.current();
                if (!result && (!detailRef.current || pendingRef.current.size > 0))
                    break;
                if (inFlightRef.current)
                    await inFlightRef.current;
            }
        }
        if (inFlightRef.current || pendingRef.current.size > 0) {
            setActionError('草稿还未保存完成，暂时不能收起。请查看保存错误后重试。');
            return;
        }
        onClose();
    };
    const canEdit = detail.canEdit && !publishing;
    const dirty = pending.size > 0 || saving || detail.isDirty || detail.state === 'draft';
    const stateText = pending.size > 0
        ? `有 ${pending.size} 项改动尚未写入草稿${saving ? '（正在保存…）' : '（即将自动保存）'}`
        : saving ? '正在保存草稿…'
            : detail.isDirty || detail.state === 'draft' ? '草稿已保存在工作台，尚未写入供计算的 Excel'
                : detail.state === 'published' ? '已保存待 Agent 核验' : detail.stateLabel;
    return (_jsxs("div", { className: "ntfp-editor", "data-parameter-editor": detail.kind, "data-parameter-state": detail.state, children: [_jsxs("div", { className: "ntfp-between", style: { marginBottom: 9 }, children: [_jsxs("div", { style: { minWidth: 0 }, children: [_jsxs("div", { className: "ntfp-row", children: [_jsxs("h4", { className: "ntfp-heading", children: [detail.title, " \u00B7 ", detail.version] }), _jsx("span", { className: "ntfp-badge", "data-tone": detail.state === 'published' ? 'success' : dirty ? 'warning' : 'info', children: detail.stateLabel }), _jsx("span", { className: "ntfp-badge", children: "\u7B2C 1 \u5F20\u5DE5\u4F5C\u8868" })] }), _jsxs("div", { className: "ntfp-subtle ntfp-path", children: [detail.kind === 'enclosure' ? '工作表：围护参数' : '工作表：参数录入', detail.importSource ? ` · 导入来源：${detail.importSource}` : ''] })] }), _jsx("div", { className: "ntfp-toolbar", children: onClose ? _jsx("button", { type: "button", className: "ntfp-btn", onClick: () => void handleClose(), disabled: publishing, children: "\u6536\u8D77\u7F16\u8F91\u533A" }) : null })] }), _jsx("div", { className: "ntfp-notice", "data-tone": detail.state === 'conflict' || detail.state === 'external_changed' ? 'warning' : 'info', style: { marginBottom: 9 }, children: detail.message }), detail.sourceChanged || detail.conflict ? (_jsx("div", { className: "ntfp-notice", "data-tone": "warning", role: "status", style: { marginBottom: 9 }, children: detail.conflict
                    ? '检测到冲突：来源工作簿已在外部修改，且工作台有未发布草稿。草稿已保留，不会静默覆盖来源。请先核对差异、导出/备份草稿或按流程处理后重试。'
                    : '来源已变化：外部工作簿内容或版本与当前草稿基准不同；发布前会重新核对，若草稿非空将拒绝覆盖。' })) : null, detail.state === 'published' && detail.requiresExcelRecalculation ? (_jsx("div", { className: "ntfp-notice", "data-tone": "warning", style: { marginBottom: 9 }, role: "status", children: "\u9700 Excel/WPS \u91CD\u7B97\uFF1A\u53D1\u5E03\u65F6\u5DF2\u6E05\u9664\u4E3B\u8868\u516C\u5F0F\u65E7\u7F13\u5B58\u5E76\u8BBE\u7F6E\u6253\u5F00\u65F6\u5168\u8868\u91CD\u7B97\uFF1B\u5728\u771F\u5B9E\u7535\u5B50\u8868\u683C\u91CD\u7B97\u5E76\u4FDD\u5B58\u524D\uFF0C\u4E0D\u5E94\u628A\u6D3E\u751F\u7ED3\u679C\u5F53\u4F5C\u6700\u65B0\u6570\u503C\u3002" })) : null, published ? _jsx("div", { className: "ntfp-notice", "data-tone": "success", role: "status", style: { marginBottom: 9 }, children: published }) : null, actionError ? _jsx("div", { className: "ntfp-notice", "data-tone": "danger", role: "alert", style: { marginBottom: 9 }, children: actionError }) : null, saveError ? (_jsxs("div", { className: "ntfp-notice", "data-tone": "danger", role: "alert", style: { marginBottom: 9 }, children: ["\u8349\u7A3F\u4FDD\u5B58\u5931\u8D25\uFF1A", saveError, ' ', _jsx("button", { type: "button", className: "ntfp-btn", onClick: () => { setSaveError(null); void flushRef.current(); }, children: "\u91CD\u8BD5\u4FDD\u5B58" })] })) : null, _jsxs("div", { className: "ntfp-between", style: { alignItems: 'center', marginBottom: 9 }, children: [_jsxs("div", { className: "ntfp-status-line", role: "status", "aria-live": "polite", children: [_jsx("span", { className: "ntfp-badge", "data-tone": saving || pending.size > 0 ? 'warning' : detail.state === 'published' ? 'success' : detail.state === 'conflict' || detail.state === 'external_changed' ? 'danger' : 'neutral', children: stateText }), _jsxs("span", { className: "ntfp-subtle", children: ["\u8349\u7A3F\u4FEE\u8BA2 ", detail.draftRevision, " \u00B7 \u66F4\u65B0 ", formatTime(detail.updatedAt), " \u00B7 \u53D1\u5E03 ", formatTime(detail.publishedAt)] })] }), _jsxs("div", { className: "ntfp-toolbar", children: [_jsx("button", { type: "button", className: "ntfp-btn", disabled: !canEdit || (pending.size === 0 && !saving && !saveError), onClick: () => { setSaveError(null); void flushRef.current(); }, children: "\u7ACB\u5373\u4FDD\u5B58\u8349\u7A3F" }), _jsx("button", { type: "button", className: "ntfp-btn ntfp-btn-primary", disabled: !canEdit, onClick: () => void handlePublish(), children: publishing ? '正在校验并发布…' : '保存并发布' }), detail.isDirty || pending.size > 0 || detail.state === 'draft' ? (_jsx("button", { type: "button", className: "ntfp-btn ntfp-btn-danger", disabled: !canEdit || saving || publishing, onClick: () => void handleDiscard(), children: discardArmed ? '再次点击确认放弃草稿' : '放弃草稿' })) : null] })] }), _jsxs("div", { className: "ntfp-row", style: { marginBottom: 9 }, children: [_jsxs("span", { className: "ntfp-badge", "data-tone": errorCount > 0 ? 'danger' : 'success', children: [errorCount, " \u9879\u9519\u8BEF"] }), _jsxs("span", { className: "ntfp-badge", "data-tone": warningCount > 0 ? 'warning' : 'neutral', children: [warningCount, " \u9879\u63D0\u9192"] }), _jsxs("span", { className: "ntfp-subtle", children: ["\u6D3B\u52A8\u623F\u95F4 ", activeRows.length, " \u95F4\uFF08\u5171 ", detail.rows.length, " \u4E2A\u6A21\u677F\u884C\uFF09\u3002\u9519\u8BEF\u963B\u6B62\u53D1\u5E03\uFF1B\u63D0\u9192\u4E0D\u963B\u6B62\u3002"] })] }), activeRows.length === 0 ? (_jsx("div", { className: "ntfp-notice", "data-tone": "info", role: "status", children: "\u5F53\u524D\u5C1A\u65E0\u5DF2\u542F\u7528\u7684\u53C2\u6570\u884C\u3002\u53EF\u76F4\u63A5\u4ECE\u5DE6\u4FA7\u6A21\u677F\u7A7A\u767D\u884C\u4E2D\u9009\u62E9\u5E76\u5F55\u5165\uFF1B\u4FDD\u5B58\u8349\u7A3F\u540E\u8BE5\u884C\u5373\u542F\u7528\uFF0C\u4E5F\u53EF\u5148\u7531\u4E0A\u6E38\u9884\u586B\u623F\u95F4\u540D\u79F0\u518D\u5BFC\u5165\u3002\u672C\u9875\u4E0D\u65B0\u589E\u6A21\u677F\u4EE5\u5916\u7684\u884C\u3002" })) : null, _jsxs(_Fragment, { children: [_jsxs("div", { className: "ntfp-toolbar", style: { marginBottom: 9 }, children: [_jsx("input", { className: "ntfp-input ntfp-search", type: "search", value: search, onChange: (event) => setSearch(event.target.value), placeholder: "\u641C\u7D22\u623F\u95F4\u540D\u79F0\u6216\u884C\u53F7\u2026", "aria-label": "\u641C\u7D22\u623F\u95F4" }), _jsxs("label", { className: "ntfp-check", children: [_jsx("input", { type: "checkbox", checked: onlyProblems, onChange: (event) => setOnlyProblems(event.target.checked) }), "\u53EA\u770B\u6709\u95EE\u9898\u7684\u623F\u95F4\uFF08", activeRows.filter((row) => row.issues.length > 0).length, "\uFF09"] }), search || onlyProblems ? _jsx("button", { type: "button", className: "ntfp-btn", onClick: () => { setSearch(''); setOnlyProblems(false); }, children: "\u6E05\u9664\u7B5B\u9009" }) : null, _jsxs("span", { className: "ntfp-subtle", children: ["\u663E\u793A ", visibleRows.length, " / ", detail.rows.length, " \u4E2A\u6A21\u677F\u884C\uFF08\u5DF2\u542F\u7528 ", activeRows.length, " \u95F4\uFF09"] })] }), _jsxs("div", { className: "ntfp-work", children: [_jsxs("nav", { className: "ntfp-rooms", "aria-label": "\u6D3B\u52A8\u623F\u95F4", children: [_jsxs("div", { className: "ntfp-rooms-head", children: [_jsx("strong", { style: { fontSize: 12 }, children: "\u623F\u95F4" }), _jsx("span", { className: "ntfp-subtle", children: "\u70B9\u9009\u4E00\u884C\uFF0C\u53F3\u4FA7\u9010\u9879\u586B\u5199" })] }), _jsxs("div", { className: "ntfp-room-list", children: [visibleRows.length === 0 ? _jsx("div", { className: "ntfp-subtle", style: { padding: 10 }, children: "\u6CA1\u6709\u7B26\u5408\u7B5B\u9009\u6761\u4EF6\u7684\u623F\u95F4\u884C\u3002" }) : null, visibleRows.map((row) => {
                                                const errors = row.issues.filter((issue) => issue.severity === 'error').length;
                                                const warnings = row.issues.filter((issue) => issue.severity === 'warning').length;
                                                return (_jsxs("button", { type: "button", className: "ntfp-room", "aria-current": row.id === selectedRow?.id, onClick: () => { setSelectedRoomId(row.id); setGroupFilter('all'); }, children: [_jsx("span", { className: "ntfp-room-name", children: row.roomLabel }), _jsxs("span", { className: "ntfp-room-meta ntfp-subtle", children: [_jsxs("span", { children: ["\u7B2C ", row.rowNumber, " \u884C"] }), !row.active ? _jsx("span", { "data-blank-row": "true", children: "\u7A7A\u767D\u6A21\u677F\u884C \u00B7 \u53EF\u586B\u5199\u542F\u7528" }) : null, row.active && errors > 0 ? _jsxs("span", { className: "ntfp-field-issue", "data-severity": "error", children: [errors, " \u9519\u8BEF"] }) : null, row.active && warnings > 0 ? _jsxs("span", { className: "ntfp-field-issue", "data-severity": "warning", children: [warnings, " \u63D0\u9192"] }) : null, row.active && errors === 0 && warnings === 0 ? _jsx("span", { children: "\u65E0\u95EE\u9898" }) : null] })] }, row.id));
                                            })] })] }), _jsxs("div", { className: "ntfp-form-pane", children: [effectiveIssues.length > 0 ? (_jsxs("div", { children: [_jsxs("button", { type: "button", className: "ntfp-btn", "aria-expanded": showIssues, onClick: () => setShowIssues((value) => !value), children: [showIssues ? '收起' : '展开', "\u6821\u9A8C\u95EE\u9898\uFF08", errorCount, " \u9519\u8BEF / ", warningCount, " \u63D0\u9192\uFF09"] }), showIssues ? (_jsx("ul", { className: "ntfp-issue-list", style: { marginTop: 6 }, "aria-label": "\u6821\u9A8C\u95EE\u9898\u5217\u8868", children: effectiveIssues.map((issue, index) => (_jsx("li", { children: _jsxs("button", { type: "button", onClick: () => locateIssue(issue), title: issue.roomId ? '定位到对应房间和字段' : '整表问题', children: [_jsx("span", { className: "ntfp-badge", "data-tone": issue.severity === 'error' ? 'danger' : 'warning', children: issue.severity === 'error' ? '错误' : '提醒' }), _jsxs("span", { children: [_jsx("strong", { children: issue.roomLabel }), issue.fieldKey ? ` · ${issue.fieldKey} 列` : '', "\uFF1A", issue.message] })] }) }, `${issue.code}-${issue.roomId ?? 'whole'}-${issue.fieldKey ?? 'row'}-${index}`))) })) : null] })) : null, selectedRow ? (_jsxs(_Fragment, { children: [_jsxs("div", { className: "ntfp-between", style: { alignItems: 'center' }, children: [_jsxs("div", { children: [_jsx("h4", { className: "ntfp-heading", children: selectedRow.roomLabel }), _jsxs("div", { className: "ntfp-subtle", children: ["\u6A21\u677F\u7B2C ", selectedRow.rowNumber, " \u884C \u00B7 \u5217\u5B57\u6BCD\u4EC5\u7528\u4E8E\u548C\u539F\u8868\u6838\u5BF9\uFF0C\u4FDD\u5B58\u53EA\u6309\u5141\u8BB8\u5B57\u6BB5\u63D0\u4EA4\u3002"] })] }), selectedRow.suggestions.length > 0 ? _jsxs("span", { className: "ntfp-badge", "data-tone": "info", children: ["\u6709 ", selectedRow.suggestions.length, " \u6761\u529F\u80FD\u5EFA\u8BAE\u5F85\u4F60\u786E\u8BA4"] }) : null] }), _jsxs("div", { className: "ntfp-groups", role: "group", "aria-label": "\u6309\u4E1A\u52A1\u5206\u7EC4\u7B5B\u9009\u5B57\u6BB5", children: [_jsx("button", { type: "button", className: "ntfp-group-chip", "aria-pressed": groupFilter === 'all', onClick: () => setGroupFilter('all'), children: "\u5168\u90E8\u5206\u7EC4" }), groups.map(([name, fields]) => (_jsxs("button", { type: "button", className: "ntfp-group-chip", "aria-pressed": groupFilter === name, onClick: () => setGroupFilter(name), children: [name, "\uFF08", fields.length, "\uFF09"] }, name)))] }), displayedGroups.map(([name, fields]) => (_jsxs("fieldset", { className: "ntfp-fieldset", "data-parameter-group": name, children: [_jsx("legend", { children: name }), _jsx("div", { className: "ntfp-fields", children: fields.map((field) => {
                                                            const key = pendingKey(selectedRow.id, field.key);
                                                            const pendingChange = pending.get(key);
                                                            const original = selectedRow.values[field.key] ?? null;
                                                            const value = pendingChange ? pendingChange.value : original;
                                                            // 只读状态以主机按当前行算出的 readonlyFields 为准；例如热源表 G 列
                                                            // 对普通过程是密度公式，对客房/病房则是用户必须直接填的人数列。
                                                            const readonly = selectedRow.readonlyFields.includes(field.key);
                                                            const fieldIssues = effectiveIssues.filter((issue) => issue.roomId === selectedRow.id && issue.fieldKey === field.key);
                                                            const suggestions = selectedRow.suggestions.filter((suggestion) => suggestion.fieldKey === field.key);
                                                            const inputValue = value === null || value === undefined ? '' : String(value);
                                                            const aria = `${inputId(detail.kind, selectedRow.rowNumber, field.key)}-desc`;
                                                            return (_jsxs("div", { className: "ntfp-field", "data-parameter-field": field.key, children: [_jsxs("label", { className: "ntfp-label", htmlFor: inputId(detail.kind, selectedRow.rowNumber, field.key), children: [_jsxs("span", { children: [field.label, field.unit ? _jsxs("span", { className: "ntfp-subtle", children: ["\uFF08", field.unit, "\uFF09"] }) : null] }), field.required ? _jsx("span", { className: "ntfp-required", title: "\u6A21\u677F\u5FC5\u586B\u9879", children: "\u5FC5\u586B" }) : null, _jsxs("span", { className: "ntfp-col", children: [field.column, readonly ? ' · 只读' : ''] })] }), readonly ? (_jsx("div", { className: "ntfp-readonly", "aria-readonly": "true", id: inputId(detail.kind, selectedRow.rowNumber, field.key), children: value === null || value === '' ? '由模板公式/派生规则给出 · 当前不采用旧缓存，详见提示并用 Excel/WPS 重算' : inputValue })) : field.control === 'select' ? (_jsxs("select", { id: inputId(detail.kind, selectedRow.rowNumber, field.key), className: "ntfp-input", value: inputValue, disabled: !canEdit, "aria-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "aria-describedby": aria, "data-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "data-pending": pendingChange ? 'true' : undefined, onChange: (event) => updateField(selectedRow.id, field.key, editorInputValue(field.control, event.target.value)), onBlur: () => { if (pendingRef.current.size > 0)
                                                                            void flushRef.current(); }, children: [_jsx("option", { value: "", children: "\u672A\u586B\u5199\uFF08\u8BF7\u9009\u62E9\uFF09" }), (selectedRow.options[field.key] ?? field.options ?? []).map((option) => _jsx("option", { value: option, children: option }, option))] })) : field.control === 'number' ? (_jsx("input", { id: inputId(detail.kind, selectedRow.rowNumber, field.key), className: "ntfp-input", type: "number", step: "any", inputMode: "decimal", value: inputValue, disabled: !canEdit, "aria-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "aria-describedby": aria, "data-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "data-pending": pendingChange ? 'true' : undefined, onChange: (event) => updateField(selectedRow.id, field.key, editorInputValue(field.control, event.target.value)), onBlur: () => { if (pendingRef.current.size > 0)
                                                                            void flushRef.current(); }, onPaste: (event) => handleGridPaste(event, selectedRow, field, fields, canEdit, updateField) })) : (_jsx("input", { id: inputId(detail.kind, selectedRow.rowNumber, field.key), className: "ntfp-input", type: "text", value: inputValue, disabled: !canEdit, "aria-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "aria-describedby": aria, "data-invalid": fieldIssues.some((issue) => issue.severity === 'error'), "data-pending": pendingChange ? 'true' : undefined, onChange: (event) => updateField(selectedRow.id, field.key, event.target.value === '' ? null : event.target.value), onBlur: () => { if (pendingRef.current.size > 0)
                                                                            void flushRef.current(); } })), _jsxs("div", { id: aria, className: "ntfp-subtle", children: [field.hint ?? '', pendingChange ? _jsx("span", { children: " \u00B7 \u672C\u5730\u5DF2\u6539\uFF0C\u7B49\u5F85\u8349\u7A3F\u4FDD\u5B58" }) : null, fieldIssues.map((issue, index) => (_jsx("div", { className: "ntfp-field-issue", "data-severity": issue.severity, "data-param-issue": "true", children: issue.message }, `${issue.code}-${index}`)))] }), suggestions.map((suggestion) => (_jsx(SuggestionBox, { suggestion: suggestion, unit: field.unit, disabled: !canEdit, onAccept: () => updateField(selectedRow.id, suggestion.fieldKey, suggestion.value) }, `${suggestion.fieldKey}-${String(suggestion.value)}-${suggestion.reason}`)))] }, field.key));
                                                        }) })] }, name))), selectedRow.references.length > 0 ? (_jsxs("details", { children: [_jsxs("summary", { className: "ntfp-subtle", style: { cursor: 'pointer' }, children: ["\u67E5\u770B\u672C\u884C\u5DF2\u6709\u503C\u8BB0\u5F55\uFF08\u53EA\u8BFB\uFF0C", selectedRow.references.length, " \u9879\uFF1B\u4E0D\u66FF\u4EE3\u6A21\u677F\u4FDD\u5B58\u4E0E\u6838\u9A8C\uFF09"] }), _jsx("div", { className: "ntfp-subtle", style: { display: 'flex', gap: '3px 12px', flexWrap: 'wrap', padding: '6px 0' }, children: selectedRow.references.map((reference) => _jsxs("span", { children: [reference.label, "\uFF1A", reference.value] }, `${reference.label}-${reference.value}`)) })] })) : null] })) : (_jsx("div", { className: "ntfp-notice", "data-tone": "info", children: "\u5F53\u524D\u7B5B\u9009\u4E0B\u6CA1\u6709\u53EF\u663E\u793A\u7684\u623F\u95F4\u884C\u3002\u6E05\u7A7A\u641C\u7D22\u6216\u5173\u95ED\u201C\u53EA\u770B\u6709\u95EE\u9898\u201D\u5373\u53EF\u91CD\u65B0\u9009\u62E9\u3002" }))] })] })] })] }));
}
function SuggestionBox({ suggestion, unit, disabled, onAccept }) {
    return (_jsxs("div", { className: "ntfp-suggestion", "data-parameter-suggestion": suggestion.fieldKey, children: [_jsx("strong", { children: "\u7A0B\u5E8F\u5EFA\u8BAE\u503C\uFF08\u5C1A\u672A\u91C7\u7528\uFF0C\u9700\u4F60\u786E\u8BA4\uFF09" }), _jsxs("span", { children: [suggestion.label, "\uFF1A", String(suggestion.value), unit ? ` ${unit}` : ''] }), _jsxs("span", { className: "ntfp-subtle", children: ["\u4F9D\u636E\uFF1A", suggestion.reason] }), _jsxs("button", { type: "button", disabled: disabled, onClick: onAccept, children: ["\u786E\u8BA4\u91C7\u7528\u5EFA\u8BAE\u503C ", String(suggestion.value), unit ? ` ${unit}` : ''] })] }));
}
/** 支持从电子表格复制带制表符的一行数值，粘贴到本业务分组中从当前格起连续的数值/文本字段。 */
function handleGridPaste(event, row, field, groupFields, canEdit, update) {
    if (!canEdit)
        return;
    const text = event.clipboardData.getData('text/plain');
    // 单列多行粘贴没有明确的纵向目标（本界面不是行列表格），交回浏览器默认行为，绝不擅自横填。
    if (!text || !text.includes('\t'))
        return;
    const parts = text.replace(/\r/g, '').trimEnd().split('\n')[0].split('\t');
    if (parts.length <= 1)
        return;
    event.preventDefault();
    const targets = groupFields.filter((candidate) => candidate.control !== 'select' && !row.readonlyFields.includes(candidate.key));
    const start = targets.findIndex((candidate) => candidate.key === field.key);
    if (start < 0)
        return;
    for (let offset = 0; offset < parts.length && start + offset < targets.length; offset += 1) {
        const raw = parts[offset].trim();
        update(row.id, targets[start + offset].key, editorInputValue(targets[start + offset].control, raw));
    }
}
