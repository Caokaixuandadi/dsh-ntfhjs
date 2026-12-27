import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from 'react';
import { ParameterFormEditor } from './form-editor.js';
import { parametersCss } from './styles.js';
function messageOf(error) {
    if (error && typeof error === 'object') {
        const candidate = error;
        if (typeof candidate.message === 'string' && candidate.message) {
            return `${candidate.message}${typeof candidate.code === 'string' ? `（${candidate.code}）` : ''}`;
        }
    }
    return typeof error === 'string' ? error : '参数录入区操作失败，请稍后重试。';
}
function summaryOf(detail) {
    const { fields: _fields, rows: _rows, issues: _issues, importSource: _importSource, ...summary } = detail;
    return summary;
}
function toneOf(summary) {
    if (summary.conflict || summary.state === 'conflict' || summary.state === 'invalid_template')
        return 'danger';
    if (summary.state === 'published')
        return 'success';
    if (summary.state === 'draft' || summary.isDirty || summary.sourceChanged || summary.state === 'external_changed')
        return 'warning';
    if (summary.state === 'ready_to_import' || summary.state === 'ready')
        return 'info';
    return 'neutral';
}
function timeOf(value) {
    if (!value)
        return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', { hour12: false });
}
/**
 * 项目页的参数录入区。它只经统一 WorkbenchApi 访问 Host；
 * 是否可导入、字段映射、校验和发布均由 Host 的核心模块决定，不在 UI 重复一套规则。
 */
export function ParameterWorkbench({ api, projectId }) {
    const supported = typeof api.getParameterForms === 'function';
    const [view, setView] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState(null);
    const [busyKind, setBusyKind] = useState(null);
    const [editor, setEditor] = useState(null);
    const requestSeq = useRef(0);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    const loadView = useCallback(async (background = false) => {
        if (!supported)
            return;
        const seq = ++requestSeq.current;
        if (background)
            setRefreshing(true);
        else
            setLoading(true);
        setError(null);
        try {
            const next = await api.getParameterForms(projectId);
            if (!mounted.current || seq !== requestSeq.current)
                return;
            setView(next);
        }
        catch (caught) {
            if (mounted.current && seq === requestSeq.current)
                setError(messageOf(caught));
        }
        finally {
            if (mounted.current && seq === requestSeq.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, [api, projectId, supported]);
    useEffect(() => {
        setView(null);
        setEditor(null);
        setError(null);
        void loadView(false);
    }, [loadView]);
    const syncSummary = useCallback((detail) => {
        setView((current) => {
            if (!current || current.projectId !== projectId)
                return current;
            const summary = summaryOf(detail);
            return { ...current, items: current.items.map((item) => item.kind === summary.kind ? summary : item) };
        });
    }, [projectId]);
    const openEditor = (detail) => {
        syncSummary(detail);
        setEditor({ kind: detail.kind, detail, nonce: Date.now() });
    };
    const openForm = async (kind) => {
        if (busyKind)
            return;
        setBusyKind(kind);
        setError(null);
        try {
            const detail = await api.getParameterForm(projectId, kind);
            if (mounted.current)
                openEditor(detail);
        }
        catch (caught) {
            if (mounted.current)
                setError(messageOf(caught));
        }
        finally {
            if (mounted.current)
                setBusyKind(null);
        }
    };
    const importForm = async (kind) => {
        if (busyKind)
            return;
        setBusyKind(kind);
        setError(null);
        try {
            // 点击此显式按钮即用户确认：由 Host 复制到工作台自己的草稿区，原预填工作簿不被覆盖。
            const detail = await api.importParameterWorkbook(projectId, kind);
            if (mounted.current)
                openEditor(detail);
        }
        catch (caught) {
            if (mounted.current)
                setError(messageOf(caught));
        }
        finally {
            if (mounted.current)
                setBusyKind(null);
        }
    };
    if (!supported)
        return null;
    const closeEditor = () => {
        setEditor(null);
        void loadView(true);
    };
    return (_jsxs("section", { className: "ntfp-root", "aria-labelledby": "ntfp-heading", "data-workbench-parameters": projectId, children: [_jsx("style", { children: parametersCss }), _jsxs("div", { className: "ntfp-card", children: [_jsxs("div", { className: "ntfp-between", children: [_jsxs("div", { style: { minWidth: 0 }, children: [_jsx("h3", { className: "ntfp-heading", id: "ntfp-heading", children: "\u53C2\u6570\u5F55\u5165" }), _jsx("div", { className: "ntfp-subtle", style: { marginTop: 3 }, children: "\u56F4\u62A4\u7ED3\u6784 v7\u300C\u56F4\u62A4\u53C2\u6570\u300D\u4E0E\u5BA4\u5185\u70ED\u6E90 v18\u300C\u53C2\u6570\u5F55\u5165\u300D\u7B2C\u4E00\u5F20\u5DE5\u4F5C\u8868\u3002\u6539\u503C\u5148\u8FDB\u5165\u5DE5\u4F5C\u53F0\u8349\u7A3F\u5E76\u81EA\u52A8\u4FDD\u5B58\uFF1B\u6821\u9A8C\u901A\u8FC7\u540E\u663E\u5F0F\u53D1\u5E03\u5230\u9879\u76EE\u4EA4\u63A5\u5DE5\u4F5C\u7C3F\uFF0C\u7531 Agent \u4ECE\u6700\u65B0\u5DF2\u53D1\u5E03\u7248\u63A5\u7EED\u3002" })] }), _jsx("div", { className: "ntfp-toolbar", children: _jsx("button", { type: "button", className: "ntfp-btn", disabled: refreshing || busyKind !== null, onClick: () => void loadView(true), children: refreshing ? '正在重新检查…' : '重新检查来源与草稿' }) })] }), error ? (_jsxs("div", { className: "ntfp-notice", "data-tone": "danger", role: "alert", children: [error, ' ', _jsx("button", { type: "button", className: "ntfp-btn", onClick: () => void loadView(true), children: "\u91CD\u8BD5\u52A0\u8F7D" })] })) : null, loading && !view ? _jsx("div", { className: "ntfp-notice", "data-tone": "info", role: "status", children: "\u6B63\u5728\u68C0\u67E5\u4E24\u5F20\u53C2\u6570\u8868\u7684\u6765\u6E90\u3001\u8349\u7A3F\u4E0E\u53D1\u5E03\u72B6\u6001\u2026" }) : null, view ? (_jsxs(_Fragment, { children: [view.notice ? _jsx("div", { className: "ntfp-notice", "data-tone": "info", role: "status", children: view.notice }) : null, _jsx("div", { className: "ntfp-source-cards", children: view.items.map((item) => {
                                    const waiting = item.state === 'waiting_source' || item.state === 'missing_source' || item.state === 'invalid_template';
                                    const canOpen = item.canEdit || item.isDirty || item.state === 'published' || item.state === 'conflict' || item.state === 'external_changed' || item.state === 'draft';
                                    const importing = item.canImport && item.state === 'ready_to_import';
                                    const isBusy = busyKind === item.kind;
                                    return (_jsxs("article", { className: "ntfp-source-card", "data-parameter-source": item.kind, "data-selected": editor?.kind === item.kind, "aria-busy": isBusy, children: [_jsxs("div", { className: "ntfp-between", style: { alignItems: 'center' }, children: [_jsxs("div", { className: "ntfp-row", children: [_jsx("strong", { style: { fontSize: 14 }, children: item.title }), _jsx("span", { className: "ntfp-badge", children: item.version })] }), _jsx("span", { className: "ntfp-badge", "data-tone": toneOf(item), children: item.stateLabel })] }), _jsxs("div", { className: "ntfp-subtle ntfp-path", title: item.handoffPath, children: ["\u56FA\u5B9A\u4EA4\u63A5\u4F4D\u7F6E\uFF1A", item.handoffPath] }), _jsx("div", { className: "ntfp-notice", "data-tone": toneOf(item) === 'danger' ? 'danger' : toneOf(item) === 'warning' ? 'warning' : 'info', style: { fontSize: 12 }, children: item.message }), _jsxs("div", { className: "ntfp-row", style: { gap: 6 }, children: [_jsxs("span", { className: "ntfp-badge", "data-tone": item.errors > 0 ? 'danger' : 'success', children: [item.errors, " \u9519\u8BEF"] }), _jsxs("span", { className: "ntfp-badge", "data-tone": item.warnings > 0 ? 'warning' : 'neutral', children: [item.warnings, " \u63D0\u9192"] }), item.isDirty ? _jsx("span", { className: "ntfp-badge", "data-tone": "warning", children: "\u8349\u7A3F\u672A\u53D1\u5E03" }) : null, item.sourceChanged ? _jsx("span", { className: "ntfp-badge", "data-tone": "warning", children: "\u6765\u6E90\u5DF2\u53D8\u5316" }) : null, item.conflict ? _jsx("span", { className: "ntfp-badge", "data-tone": "danger", children: "\u51B2\u7A81\u5F85\u5904\u7406" }) : null] }), item.updatedAt ? _jsxs("div", { className: "ntfp-subtle", children: ["\u8349\u7A3F\u66F4\u65B0\uFF1A", timeOf(item.updatedAt), item.publishedAt ? ` · 最近发布：${timeOf(item.publishedAt)}` : ''] }) : null, _jsx("div", { className: "ntfp-row", style: { marginTop: 2 }, children: importing ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "ntfp-btn ntfp-btn-primary", disabled: busyKind !== null, onClick: () => void importForm(item.kind), children: isBusy ? '正在导入…' : '确认导入并编辑' }), _jsx("span", { className: "ntfp-subtle", children: "\u590D\u5236\u5230\u5DE5\u4F5C\u53F0\u8349\u7A3F\u533A\uFF0C\u4E0D\u6539\u539F\u6587\u4EF6\u3002" })] })) : canOpen ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: item.state === 'published' ? 'ntfp-btn' : 'ntfp-btn ntfp-btn-primary', disabled: busyKind !== null, onClick: () => void openForm(item.kind), children: isBusy ? '正在打开…' : item.state === 'conflict' ? '查看冲突并保留草稿' : item.state === 'published' ? '查看 / 继续修改' : '打开编辑' }), waiting ? _jsx("span", { className: "ntfp-subtle", children: "\u91CD\u65B0\u68C0\u67E5\u540E\u518D\u8BD5\u3002" }) : null] })) : (_jsx("span", { className: "ntfp-subtle", children: "\u73B0\u5728\u4E0D\u53EF\u586B\u5199\u3002\u8BF7\u6309\u4E0A\u9762\u7684\u8BF4\u660E\u5148\u5B8C\u6210\u4E0A\u6E38\u51C6\u5907\uFF0C\u518D\u70B9\u201C\u91CD\u65B0\u68C0\u67E5\u6765\u6E90\u4E0E\u8349\u7A3F\u201D\u3002" })) })] }, item.kind));
                                }) }), view.items.length === 0 ? _jsx("div", { className: "ntfp-notice", "data-tone": "warning", children: "\u6B64\u5DE5\u7A0B\u6682\u65E0\u53EF\u663E\u793A\u7684\u4E24\u5F20\u53C2\u6570\u8868\u3002" }) : null] })) : null, editor ? (_jsx(ParameterFormEditor, { api: api, projectId: projectId, initialDetail: editor.detail, onDetailChanged: syncSummary, onClose: closeEditor }, `${editor.kind}:${editor.nonce}`)) : view && !loading ? (_jsx("div", { className: "ntfp-subtle", children: "\u6253\u5F00\u4EFB\u4E00\u5F20\u8868\u540E\uFF0C\u5C06\u5728\u8FD9\u91CC\u9010\u623F\u95F4\u586B\u5199\u3002\u4FDD\u5B58\u8349\u7A3F\u4E0D\u4F1A\u4FEE\u6539\u8BA1\u7B97\u6587\u4EF6\uFF1B\u53EA\u6709\u201C\u4FDD\u5B58\u5E76\u53D1\u5E03\u201D\u4F1A\u5199\u56DE\u771F\u5B9E\u5DE5\u4F5C\u7C3F\u3002" })) : null] })] }));
}
