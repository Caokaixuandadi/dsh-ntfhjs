import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/**
 * 06 项目库主组件：项目列表 / 空态 / 加载态 / 错误重试 / 新建项目入口。
 *
 * 公开 props：
 *   api          必填，只通过 WorkbenchApi 门面取数与创建（mode === 'mock' 时显著标注模拟数据）。
 *   onOpenProject 可选；用户点击已有项目、或新建成功后，以项目 id 调用，由 09 负责进入详情视图。
 *   className    可选；拼到根节点上，方便 09 调整外边距。
 */
import { useCallback, useId, useRef, useState } from 'react';
import { NewProjectDialog } from './NewProjectDialog.js';
import { ProjectCard } from './ProjectCard.js';
import { AlertIcon, InfoIcon, PlusIcon, RefreshIcon } from './icons.js';
import { MOCK_BADGE_TEXT, mockNoticeDetail } from './model.js';
import { useProjectLibrary } from './useProjectLibrary.js';
import { PROJECT_LIBRARY_CSS } from './styles.js';
function LibraryLoading() {
    return (_jsxs("div", { className: "ntfhjs-pl-loading", role: "status", "aria-live": "polite", "aria-busy": "true", children: [_jsx("span", { className: "ntfhjs-pl-sr-only", children: "\u6B63\u5728\u8BFB\u53D6\u9879\u76EE\u5217\u8868\u2026" }), _jsxs("div", { className: "ntfhjs-pl-list-head", "aria-hidden": "true", children: [_jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--title" }), _jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--count" })] }), _jsx("div", { className: "ntfhjs-pl-grid", "aria-hidden": "true", children: [0, 1, 2].map((index) => (_jsxs("div", { className: "ntfhjs-pl-card ntfhjs-pl-card--skeleton", children: [_jsxs("div", { className: "ntfhjs-pl-card-head", children: [_jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--tile" }), _jsxs("div", { className: "ntfhjs-pl-card-titles", children: [_jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--name" }), _jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--dir" })] })] }), _jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--bar" }), _jsx("span", { className: "ntfhjs-pl-skeleton ntfhjs-pl-skeleton--meta" })] }, index))) })] }));
}
function LibraryEmpty({ onNew }) {
    return (_jsxs("div", { className: "ntfhjs-pl-state ntfhjs-pl-state--empty", children: [_jsx("span", { className: "ntfhjs-pl-state-icon ntfhjs-pl-state-icon--empty", "aria-hidden": "true", children: _jsx(PlusIcon, { width: 30, height: 30 }) }), _jsx("h2", { className: "ntfhjs-pl-state-title", children: "\u8FD8\u6CA1\u6709\u9879\u76EE" }), _jsx("p", { className: "ntfhjs-pl-state-text", children: "\u65B0\u5EFA\u4E00\u4E2A\u8D1F\u8377\u8BA1\u7B97\u9879\u76EE\uFF0C\u586B\u5199\u540D\u79F0\u5E76\u7ED1\u5B9A\u5DE5\u7A0B\u76EE\u5F55\uFF0C\u5C31\u53EF\u4EE5\u6309\u516B\u4E2A\u9636\u6BB5\u63A8\u8FDB\uFF0C\u76F4\u5230\u751F\u6210\u7B80\u7565\u8868\u4E0E\u5DE5\u7A0B\u8BA1\u7B97\u4E66\u3002" }), _jsxs("ol", { className: "ntfhjs-pl-empty-steps", children: [_jsx("li", { children: "\u586B\u5199\u9879\u76EE\u540D\u79F0" }), _jsx("li", { children: "\u7ED1\u5B9A\u6216\u81EA\u52A8\u521B\u5EFA\u72EC\u7ACB\u76EE\u5F55" }), _jsx("li", { children: "\u6309\u516B\u4E2A\u9636\u6BB5\u9010\u6B65\u8BA1\u7B97" })] }), _jsxs("button", { type: "button", className: "ntfhjs-pl-btn ntfhjs-pl-btn--primary ntfhjs-pl-btn--lg", onClick: onNew, children: [_jsx(PlusIcon, {}), "\u65B0\u5EFA\u9879\u76EE"] }), _jsx("p", { className: "ntfhjs-pl-empty-note", children: "\u4E0D\u5B58\u5728\u7684\u76EE\u5F55\u4F1A\u81EA\u52A8\u521B\u5EFA\uFF1B\u5DF2\u6709\u76EE\u5F55\u53EA\u505A\u7ED1\u5B9A\uFF0C\u4E0D\u4F1A\u6539\u52A8\u5176\u4E2D\u7684\u6587\u4EF6\u3002" })] }));
}
function LibraryError({ message, code, onRetry }) {
    return (_jsxs("div", { className: "ntfhjs-pl-state ntfhjs-pl-state--error", children: [_jsx("span", { className: "ntfhjs-pl-state-icon ntfhjs-pl-state-icon--error", "aria-hidden": "true", children: _jsx(AlertIcon, { width: 30, height: 30 }) }), _jsxs("div", { className: "ntfhjs-pl-state-alert", role: "alert", children: [_jsx("h2", { className: "ntfhjs-pl-state-title", children: "\u9879\u76EE\u5217\u8868\u8BFB\u53D6\u5931\u8D25" }), _jsx("p", { className: "ntfhjs-pl-state-text", children: message }), code ? _jsxs("p", { className: "ntfhjs-pl-error-code", children: ["\u9519\u8BEF\u7801\uFF1A", code] }) : null] }), _jsxs("button", { type: "button", className: "ntfhjs-pl-btn ntfhjs-pl-btn--outline", onClick: onRetry, children: [_jsx(RefreshIcon, {}), "\u91CD\u8BD5"] })] }));
}
export function ProjectLibrary({ api, onOpenProject, className, pickDirectory }) {
    const { list, progress, reloadList, retryProgress, createProject } = useProjectLibrary(api);
    const [dialogOpen, setDialogOpen] = useState(false);
    const triggerRef = useRef(null);
    const baseId = useId();
    const titleId = `${baseId}-title`;
    const listTitleId = `${baseId}-list-title`;
    const openNewProject = useCallback((event) => {
        triggerRef.current = event.currentTarget;
        setDialogOpen(true);
    }, []);
    const handleOpenProject = useCallback((projectId) => {
        onOpenProject?.(projectId);
    }, [onOpenProject]);
    /** 取消 / Esc / 点遮罩：只关弹窗，不碰列表、不调 api；焦点回到触发按钮。 */
    const closeDialog = useCallback(() => {
        setDialogOpen(false);
        const trigger = triggerRef.current;
        triggerRef.current = null;
        if (trigger && trigger.isConnected)
            trigger.focus();
    }, []);
    /** 弹窗提交入口：只有 api.createProject 成功才更新列表、关闭弹窗并打开项目。 */
    const handleCreate = useCallback(async (input) => {
        const created = await createProject(input);
        setDialogOpen(false);
        triggerRef.current = null;
        onOpenProject?.(created.id);
        return created;
    }, [createProject, onOpenProject]);
    const mock = api.mode === 'mock';
    const mockDetail = mock ? mockNoticeDetail(api) : '';
    return (_jsxs("section", { className: className ? `ntfhjs-pl ${className}` : 'ntfhjs-pl', "aria-labelledby": titleId, children: [_jsx("style", { children: PROJECT_LIBRARY_CSS }), _jsxs("div", { className: "ntfhjs-pl-shell", children: [_jsxs("header", { className: "ntfhjs-pl-hero", children: [_jsxs("div", { className: "ntfhjs-pl-hero-copy", children: [_jsxs("p", { className: "ntfhjs-pl-eyebrow", children: [_jsx("span", { className: "ntfhjs-pl-eyebrow-dot", "aria-hidden": "true" }), "\u6696\u901A\u7A7A\u8C03\u8D1F\u8377\u8BA1\u7B97\u5DE5\u4F5C\u53F0"] }), _jsx("h1", { id: titleId, className: "ntfhjs-pl-title", children: "\u9879\u76EE\u5E93" }), _jsx("p", { className: "ntfhjs-pl-lede", children: "\u4ECE\u56FE\u7EB8\u5230\u5DE5\u7A0B\u8BA1\u7B97\u4E66\uFF0C\u6BCF\u4E2A\u9879\u76EE\u90FD\u5728\u72EC\u7ACB\u76EE\u5F55\u4E2D\u63A8\u8FDB\u516B\u4E2A\u9636\u6BB5\u3002\u9009\u62E9\u4E00\u4E2A\u9879\u76EE\u7EE7\u7EED\uFF0C \u6216\u65B0\u5EFA\u9879\u76EE\u5F00\u59CB\u3002" })] }), _jsxs("div", { className: "ntfhjs-pl-hero-action", children: [_jsxs("button", { type: "button", className: "ntfhjs-pl-btn ntfhjs-pl-btn--primary ntfhjs-pl-btn--hero", onClick: openNewProject, children: [_jsx(PlusIcon, {}), "\u65B0\u5EFA\u9879\u76EE"] }), _jsx("span", { className: "ntfhjs-pl-hero-note", children: "\u72EC\u7ACB\u76EE\u5F55 \u00B7 \u516B\u6B65\u63A8\u8FDB \u00B7 \u968F\u65F6\u7EE7\u7EED" })] })] }), mock ? (_jsxs("div", { className: "ntfhjs-pl-mock", role: "note", "aria-label": MOCK_BADGE_TEXT, children: [_jsx("span", { className: "ntfhjs-pl-mock-icon", "aria-hidden": "true", children: _jsx(InfoIcon, {}) }), _jsxs("p", { children: [_jsx("strong", { children: MOCK_BADGE_TEXT }), _jsx("span", { children: mockDetail })] })] })) : null, _jsxs("div", { className: "ntfhjs-pl-content", children: [list.status === 'loading' ? _jsx(LibraryLoading, {}) : null, list.status === 'error' ? (_jsx(LibraryError, { message: list.message, code: list.code, onRetry: reloadList })) : null, list.status === 'ready' && list.projects.length === 0 ? (_jsx(LibraryEmpty, { onNew: openNewProject })) : null, list.status === 'ready' && list.projects.length > 0 ? (_jsxs("section", { className: "ntfhjs-pl-list", "aria-labelledby": listTitleId, children: [_jsxs("div", { className: "ntfhjs-pl-list-head", children: [_jsx("h2", { id: listTitleId, className: "ntfhjs-pl-list-title", children: "\u6211\u7684\u9879\u76EE" }), _jsxs("span", { className: "ntfhjs-pl-count", children: ["\u5171 ", list.projects.length, " \u4E2A\u9879\u76EE"] })] }), _jsx("ul", { className: "ntfhjs-pl-grid", children: list.projects.map((project, index) => (_jsx("li", { className: "ntfhjs-pl-grid-item", children: _jsx(ProjectCard, { project: project, index: index, progress: progress[project.id], onOpen: handleOpenProject, onRetryProgress: retryProgress }) }, project.id))) })] })) : null] })] }), dialogOpen ? (_jsx(NewProjectDialog, { onCreate: handleCreate, onCancel: closeDialog, pickDirectory: pickDirectory })) : null] }));
}
export default ProjectLibrary;
