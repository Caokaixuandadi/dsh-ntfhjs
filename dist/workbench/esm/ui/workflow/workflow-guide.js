import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { isWorkbenchError } from '../../contracts/errors.js';
import { copyPromptText, describeError } from './clipboard.js';
import { attentionReason, completionEvidence, fallbackStageTitle, stageOrdinal, stageStatusLabel, } from './view-model.js';
import { WORKFLOW_STYLES } from './styles.js';
function IconClipboard({ size = 18 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("rect", { x: "8", y: "8", width: "12", height: "12", rx: "2" }), _jsx("path", { d: "M16 8V6a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" })] }));
}
function IconCheck({ size = 16 }) {
    return (_jsx(Svg, { size: size, children: _jsx("path", { d: "m20 6-11 11-5-5" }) }));
}
function IconCheckCircle({ size = 22 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "m8 12 2.7 2.7L16.2 9" })] }));
}
function IconAlert({ size = 17 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("path", { d: "m10.3 4.7-7.5 13a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3l-7.5-13a2 2 0 0 0-3.4 0Z" }), _jsx("path", { d: "M12 9v4" }), _jsx("path", { d: "M12 17h.01" })] }));
}
function IconInfo({ size = 17 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "M12 11v5" }), _jsx("path", { d: "M12 8h.01" })] }));
}
function IconClock({ size = 17 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("circle", { cx: "12", cy: "12", r: "9" }), _jsx("path", { d: "M12 7v5l3 2" })] }));
}
function IconUserCheck({ size = 19 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("circle", { cx: "9", cy: "7", r: "4" }), _jsx("path", { d: "M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" }), _jsx("path", { d: "m16 11 2 2 4-4" })] }));
}
function IconShield({ size = 18 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" }), _jsx("path", { d: "m9 12 2 2 4-4" })] }));
}
function IconChevron({ size = 15 }) {
    return (_jsx(Svg, { size: size, children: _jsx("path", { d: "m6 9 6 6 6-6" }) }));
}
function IconRefresh({ size = 16 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("path", { d: "M3 12a9 9 0 0 1 15-6.7L21 8" }), _jsx("path", { d: "M21 3v5h-5" }), _jsx("path", { d: "M21 12a9 9 0 0 1-15 6.7L3 16" }), _jsx("path", { d: "M3 21v-5h5" })] }));
}
function IconX({ size = 18 }) {
    return (_jsxs(Svg, { size: size, children: [_jsx("path", { d: "m18 6-12 12" }), _jsx("path", { d: "M6 6l12 12" })] }));
}
function IconFolder({ size = 14 }) {
    return (_jsx(Svg, { size: size, children: _jsx("path", { d: "M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" }) }));
}
function Svg({ size, children }) {
    return (_jsx("svg", { className: "ntf-wf-icon", width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false", children: children }));
}
function WorkflowFrame({ isMock, children }) {
    return (_jsxs("section", { className: "ntf-wf", "aria-label": "\u9879\u76EE\u6D41\u7A0B\u8FDB\u5EA6\u4E0E\u63A8\u8350\u63D0\u793A\u8BCD", "data-ntfhjs-workflow": "07", children: [_jsx("style", { children: WORKFLOW_STYLES }), isMock ? (_jsxs("div", { className: "ntf-wf-mockBanner", role: "note", children: [_jsx(IconInfo, { size: 18 }), _jsx("span", { children: "\u6A21\u62DF\u6570\u636E\uFF08\u975E\u771F\u5B9E\u5DE5\u7A0B\uFF09\uFF1A\u4EE5\u4E0B\u5185\u5BB9\u4EC5\u7528\u4E8E\u754C\u9762\u68C0\u67E5\uFF0C\u4E0D\u4F1A\u8BFB\u53D6\u6216\u5199\u5165\u672C\u673A\u5DE5\u7A0B\u6587\u4EF6\u3002" })] })) : null, children] }));
}
function StatePanel({ tone, title, message, projectName, busy, children, }) {
    return (_jsxs("div", { className: "ntf-wf-card ntf-wf-stateCard", role: tone === 'error' ? 'alert' : 'status', "aria-busy": busy, children: [_jsx("div", { className: `ntf-wf-stateIcon ntf-wf-stateIcon--${tone}`, "aria-hidden": "true", children: tone === 'loading' ? _jsx("span", { className: "ntf-wf-spinner" }) : tone === 'error' ? _jsx(IconAlert, { size: 22 }) : _jsx(IconInfo, { size: 22 }) }), _jsxs("div", { className: "ntf-wf-stateCopy", children: [_jsx("h2", { className: "ntf-wf-stateTitle", children: title }), projectName ? _jsxs("p", { className: "ntf-wf-stateProject", children: ["\u9879\u76EE\uFF1A", projectName] }) : null, _jsx("p", { className: "ntf-wf-stateMessage", children: message }), children ? _jsx("div", { className: "ntf-wf-stateActions", children: children }) : null] })] }));
}
function WorkflowHero({ project, currentStage, currentIndex, total, finished, completedCount, currentTitle, }) {
    const totalLabel = stageOrdinal(Math.max(0, total - 1));
    const statusText = finished
        ? '流程已完成'
        : currentStage
            ? stageStatusLabel(currentStage.status)
            : '当前阶段信息缺失';
    const statusTone = finished ? 'completed' : currentStage ? currentStage.status : 'blocked';
    return (_jsxs("header", { className: "ntf-wf-hero", "data-workflow-header": "true", children: [_jsxs("div", { className: "ntf-wf-heroMain", children: [_jsxs("div", { className: "ntf-wf-eyebrow", children: [_jsx("span", { className: "ntf-wf-eyebrowMark", "aria-hidden": "true" }), "\u9879\u76EE\u5DE5\u4F5C\u53F0", _jsx("span", { "aria-hidden": "true", children: "/" }), "\u6D41\u7A0B\u8FDB\u5EA6"] }), _jsx("h2", { className: "ntf-wf-projectName", children: project.name }), _jsxs("p", { className: "ntf-wf-directory", title: project.directory, children: [_jsx(IconFolder, {}), _jsx("span", { children: project.directory.trim() || '未提供工程目录' })] })] }), _jsxs("div", { className: "ntf-wf-heroSummary", "aria-label": "\u5F53\u524D\u9636\u6BB5\u4E0E\u5B8C\u6210\u6570\u91CF\u6458\u8981", children: [_jsxs("div", { className: "ntf-wf-heroCurrent", children: [_jsx("span", { className: "ntf-wf-summaryLabel", children: finished ? '流程状态' : '当前阶段' }), _jsxs("span", { className: "ntf-wf-heroStageLine", children: [!finished && currentStage ? (_jsxs("span", { className: "ntf-wf-heroOrdinal", children: ["\u9636\u6BB5 ", stageOrdinal(currentIndex), " / ", totalLabel] })) : null, _jsx("span", { className: "ntf-wf-heroStageTitle", children: finished ? '全部阶段已完成' : currentStage ? currentTitle : '无法识别当前阶段' })] }), _jsx("span", { className: `ntf-wf-status ntf-wf-status--${statusTone}`, children: statusText })] }), _jsxs("div", { className: "ntf-wf-heroCount", role: "status", "aria-label": `已完成 ${completedCount} / ${total} 个阶段`, children: [_jsxs("span", { className: "ntf-wf-heroCountValue", "aria-hidden": "true", children: [_jsx("strong", { children: completedCount }), _jsxs("span", { children: [" / ", total] })] }), _jsx("span", { className: "ntf-wf-heroCountLabel", "aria-hidden": "true", children: "\u9636\u6BB5\u5DF2\u5B8C\u6210" })] })] })] }));
}
function EvidenceBadge({ label, kind, detail, }) {
    return (_jsxs("span", { className: `ntf-wf-evidence ntf-wf-evidence--${kind}`, title: detail, children: [kind === 'verified' ? (_jsx(IconShield, { size: 14 })) : kind === 'manual' ? (_jsx(IconUserCheck, { size: 14 })) : kind === 'unknown' ? (_jsx(IconInfo, { size: 14 })) : (_jsx(IconAlert, { size: 13 })), label] }));
}
function StatusBadge({ stage }) {
    return (_jsx("span", { className: `ntf-wf-status ntf-wf-status--${stage.status}`, children: stageStatusLabel(stage.status) }));
}
function promptTitle(entry, index) {
    if (entry?.status === 'ready') {
        const title = entry.prompt.title.trim();
        if (title)
            return title;
    }
    return fallbackStageTitle(index);
}
function StageContextNote({ stage }) {
    const note = attentionReason(stage) ?? stage.note.trim();
    if (!note || stage.status === 'not_started')
        return null;
    const label = stage.status === 'blocked'
        ? '阻塞原因'
        : stage.status === 'waiting_user'
            ? '等待原因'
            : stage.status === 'in_progress'
                ? '当前进展'
                : '阶段备注';
    return (_jsxs("div", { className: `ntf-wf-promptContext ntf-wf-promptContext--${stage.status}`, children: [_jsx("span", { className: "ntf-wf-promptContextLabel", children: label }), _jsx("span", { className: "ntf-wf-promptContextText", children: note })] }));
}
function usePromptCopy(text, copyText) {
    const [state, setState] = useState({ status: 'idle' });
    const mountedRef = useRef(true);
    const inFlightRef = useRef(false);
    const runIdRef = useRef(0);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    useEffect(() => {
        // 正文或复制实现变了，旧的“已复制”状态不再适用于新正文。
        runIdRef.current += 1;
        inFlightRef.current = false;
        setState({ status: 'idle' });
    }, [text, copyText]);
    const copy = useCallback(async () => {
        if (inFlightRef.current || !text.trim())
            return;
        inFlightRef.current = true;
        const runId = runIdRef.current;
        setState({ status: 'copying' });
        try {
            await copyPromptText(text, copyText);
            if (mountedRef.current && runId === runIdRef.current)
                setState({ status: 'success' });
        }
        catch (error) {
            if (mountedRef.current && runId === runIdRef.current) {
                setState({
                    status: 'error',
                    message: describeError(error, '浏览器未能写入剪贴板，请选中正文后手动复制。'),
                });
            }
        }
        finally {
            if (runId === runIdRef.current)
                inFlightRef.current = false;
        }
    }, [text, copyText]);
    return { state, copy };
}
function CopyFeedback({ state }) {
    return (_jsx("div", { className: `ntf-wf-copyFeedback ntf-wf-copyFeedback--${state.status}`, role: "status", "aria-live": state.status === 'error' ? 'assertive' : 'polite', children: state.status === 'idle' ? (_jsx("span", { className: "ntf-wf-copyHint", children: "\u53EA\u590D\u5236\u7EAF\u6587\u672C\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u53D1\u9001\u6216\u6267\u884C\u4EFB\u4F55\u64CD\u4F5C\u3002" })) : state.status === 'copying' ? (_jsx("span", { children: "\u6B63\u5728\u5199\u5165\u526A\u8D34\u677F\u2026" })) : state.status === 'success' ? (_jsxs("span", { className: "ntf-wf-copySuccess", children: [_jsx(IconCheck, { size: 15 }), "\u5DF2\u590D\u5236\u5230\u526A\u8D34\u677F"] })) : (_jsxs("span", { className: "ntf-wf-copyError", children: [_jsx(IconAlert, { size: 15 }), "\u590D\u5236\u5931\u8D25\uFF1A", state.message] })) }));
}
function PromptReady({ prompt, copyText, variant, }) {
    const { state, copy } = usePromptCopy(prompt.text, copyText);
    const buttonLabel = variant === 'current' ? '复制提示词' : '复制此阶段提示词';
    return (_jsxs(_Fragment, { children: [_jsxs("div", { className: "ntf-wf-promptBody", children: [_jsxs("div", { className: "ntf-wf-bodyLabelRow", children: [_jsx("span", { children: "\u63D0\u793A\u8BCD\u6B63\u6587" }), _jsx("span", { className: "ntf-wf-plainTag", children: "\u7EAF\u6587\u672C" })] }), _jsx("pre", { className: `ntf-wf-promptPre ntf-wf-promptPre--${variant}`, tabIndex: 0, "aria-label": variant === 'current' ? '当前阶段提示词正文' : '该阶段提示词正文', children: prompt.text })] }), _jsxs("div", { className: `ntf-wf-promptFooter ntf-wf-promptFooter--${variant}`, children: [_jsx(CopyFeedback, { state: state }), _jsxs("button", { type: "button", className: variant === 'current' ? 'ntf-wf-btnPrimary' : 'ntf-wf-btnSecondary', onClick: () => void copy(), disabled: state.status === 'copying' || !prompt.text.trim(), "aria-busy": state.status === 'copying', children: [state.status === 'copying' ? _jsx("span", { className: "ntf-wf-btnSpinner", "aria-hidden": "true" }) : _jsx(IconClipboard, { size: 17 }), buttonLabel] })] })] }));
}
function PromptUnavailable({ variant, loading, message, onRetry, }) {
    if (loading) {
        return (_jsxs("div", { className: `ntf-wf-promptState ntf-wf-promptState--${variant}`, role: "status", "aria-live": "polite", children: [_jsx("span", { className: "ntf-wf-spinner", "aria-hidden": "true" }), _jsxs("div", { children: [_jsx("p", { className: "ntf-wf-promptStateTitle", children: variant === 'current' ? '正在读取当前阶段的推荐提示词…' : '正在读取该阶段的提示词…' }), _jsx("p", { className: "ntf-wf-promptStateMessage", children: "\u8BF7\u7A0D\u5019\uFF0C\u754C\u9762\u4F1A\u6309\u5DE5\u4F5C\u53F0\u8FD4\u56DE\u7684\u7ED3\u679C\u5C55\u793A\u6B63\u6587\u3002" })] })] }));
    }
    return (_jsxs("div", { className: `ntf-wf-promptState ntf-wf-promptState--${variant}`, role: "status", children: [_jsx("span", { className: "ntf-wf-promptStateIcon", "aria-hidden": "true", children: _jsx(IconAlert, { size: 19 }) }), _jsxs("div", { children: [_jsx("p", { className: "ntf-wf-promptStateTitle", children: variant === 'current' ? '暂时没有可用的推荐提示词' : '该阶段暂时没有可显示的提示词' }), _jsx("p", { className: "ntf-wf-promptStateMessage", children: message || '接口没有返回提示词正文，请稍后重试。' }), _jsxs("button", { type: "button", className: "ntf-wf-btnSecondary ntf-wf-btnSmall", onClick: onRetry, children: [_jsx(IconRefresh, { size: 15 }), "\u91CD\u65B0\u8BFB\u53D6\u63D0\u793A\u8BCD"] })] })] }));
}
function CurrentPromptCard({ headingId, stage, stageIndex, total, title, entry, copyText, onRetry, }) {
    const ready = entry?.status === 'ready' ? entry.prompt : undefined;
    const loading = entry === undefined || entry.status === 'loading';
    return (_jsxs("section", { className: "ntf-wf-card ntf-wf-promptCard", "aria-labelledby": headingId, "aria-busy": loading || undefined, "data-current-prompt": "true", "data-stage-id": stage.id, children: [_jsxs("div", { className: "ntf-wf-promptHeading", children: [_jsxs("div", { className: "ntf-wf-promptHeadingText", children: [_jsxs("div", { className: "ntf-wf-promptKicker", children: [_jsx(IconClipboard, { size: 16 }), "\u5F53\u524D\u9636\u6BB5 \u00B7 \u63A8\u8350\u63D0\u793A\u8BCD", _jsxs("span", { className: "ntf-wf-stageRange", children: ["\u9636\u6BB5 ", stageOrdinal(stageIndex), " / ", stageOrdinal(Math.max(0, total - 1))] })] }), _jsx("h3", { id: headingId, className: "ntf-wf-promptTitle", children: ready ? ready.title.trim() || title : title }), _jsx("p", { className: "ntf-wf-promptApplicability", children: "\u9002\u7528\u4E8E\u5F53\u524D\u9636\u6BB5\u3002\u590D\u5236\u540E\u7C98\u8D34\u7ED9\u6B64\u9879\u76EE\u7684 Agent\uFF1B\u5DE5\u4F5C\u53F0\u4E0D\u4F1A\u81EA\u52A8\u53D1\u9001\u6216\u6267\u884C\uFF0C\u4E5F\u4E0D\u4F1A\u6539\u52A8\u5DE5\u7A0B\u6587\u4EF6\u3002" })] }), _jsx(StatusBadge, { stage: stage })] }), _jsx(StageContextNote, { stage: stage }), ready && ready.text.trim() ? (_jsx(PromptReady, { prompt: ready, copyText: copyText, variant: "current" })) : (_jsx(PromptUnavailable, { variant: "current", loading: loading, message: entry?.status === 'unavailable' ? entry.message : undefined, onRetry: onRetry }))] }));
}
function FinishedPanel({ headingId }) {
    return (_jsxs("section", { className: "ntf-wf-card ntf-wf-finished", role: "status", "aria-labelledby": headingId, "data-workflow-finished": "true", children: [_jsx("div", { className: "ntf-wf-finishedIcon", "aria-hidden": "true", children: _jsx(IconCheck, { size: 26 }) }), _jsxs("div", { children: [_jsx("div", { className: "ntf-wf-eyebrow", children: "\u6D41\u7A0B\u5DF2\u5B8C\u6210" }), _jsx("h3", { id: headingId, className: "ntf-wf-finishedTitle", children: "\u6D41\u7A0B\u5DF2\u5B8C\u6210" }), _jsx("p", { className: "ntf-wf-finishedText", children: "\u516B\u4E2A\u9636\u6BB5\u90FD\u5DF2\u5B8C\u6210\uFF0C\u4E0D\u518D\u663E\u793A\u7A7A\u7684\u63A8\u8350\u63D0\u793A\u8BCD\u3002\u4F60\u53EF\u4EE5\u67E5\u770B\u5404\u9636\u6BB5\u7684\u5B8C\u6210\u4F9D\u636E\u4E0E\u4EA7\u7269\u8BB0\u5F55\u3002" })] })] }));
}
function ManualConfirmSection({ headingId, helpId, stage, supported, onOpen, }) {
    return (_jsxs("section", { className: "ntf-wf-card ntf-wf-manualCard", "aria-labelledby": headingId, "data-manual-section": stage.id, children: [_jsx("div", { className: "ntf-wf-manualIcon", "aria-hidden": "true", children: _jsx(IconUserCheck, { size: 21 }) }), _jsxs("div", { className: "ntf-wf-manualText", children: [_jsx("h3", { id: headingId, className: "ntf-wf-manualTitle", children: "\u5DF2\u81EA\u884C\u5B8C\u6210\u8FD9\u4E00\u9636\u6BB5\uFF1F" }), _jsx("p", { id: helpId, className: "ntf-wf-manualDesc", children: "\u5982\u679C Agent \u6682\u65F6\u65E0\u6CD5\u81EA\u52A8\u767B\u8BB0\uFF0C\u800C\u4F60\u5DF2\u4EB2\u81EA\u5B8C\u6210\uFF0C\u53EF\u4EE5\u5728\u8FD9\u91CC\u63D0\u4EA4\u4EBA\u5DE5\u786E\u8BA4\u3002\u4EBA\u5DE5\u786E\u8BA4\u53EA\u8868\u793A\u7531\u4F60\u624B\u5DE5\u786E\u8BA4\uFF0C\u4E0D\u4F1A\u88AB\u5F53\u6210\u4EA7\u7269\u5DF2\u9A8C\u8BC1\uFF0C\u4E5F\u4E0D\u4F1A\u81EA\u52A8\u5B8C\u6210\u540E\u9762\u7684\u9636\u6BB5\u3002" }), !supported ? (_jsx("p", { className: "ntf-wf-manualWarn", role: "note", children: "\u5F53\u524D\u5DE5\u4F5C\u53F0\u540E\u7AEF\u672A\u63D0\u4F9B\u4EBA\u5DE5\u786E\u8BA4\u64CD\u4F5C\uFF0C\u56E0\u6B64\u6B64\u529F\u80FD\u6682\u4E0D\u53EF\u7528\u3002" })) : null] }), _jsxs("button", { type: "button", className: "ntf-wf-btnSecondary ntf-wf-manualButton", onClick: onOpen, disabled: !supported, "aria-describedby": helpId, children: [_jsx(IconUserCheck, { size: 17 }), "\u624B\u52A8\u786E\u8BA4\u6B64\u9636\u6BB5"] })] }));
}
function Artifacts({ stage }) {
    if (stage.artifacts.length === 0) {
        return _jsx("p", { className: "ntf-wf-emptyText", children: "\u8BE5\u9636\u6BB5\u6CA1\u6709\u767B\u8BB0\u4EA7\u7269\u9879\u76EE\u3002" });
    }
    return (_jsx("ul", { className: "ntf-wf-artifacts", "aria-label": "\u9636\u6BB5\u4EA7\u7269\u8BB0\u5F55", children: stage.artifacts.map((artifact, index) => (_jsxs("li", { className: "ntf-wf-artifact", children: [_jsx("span", { className: `ntf-wf-artifactBadge ntf-wf-artifactBadge--${artifact.verified ? 'verified' : 'unverified'}`, children: artifact.verified ? '已验证' : '未核实' }), _jsx("span", { className: "ntf-wf-artifactLabel", children: artifact.label?.trim() || '未命名产物' }), _jsx("code", { className: "ntf-wf-artifactPath", children: artifact.path })] }, `${artifact.path}-${index}`))) }));
}
function StageDetail({ stage, stageIndex, total, title, entry, detailId, prompts, onClose, onRetryPrompt, copyText, }) {
    const evidence = completionEvidence(stage);
    const loading = entry === undefined || entry.status === 'loading';
    return (_jsxs("section", { id: detailId, className: "ntf-wf-stageDetail", "aria-label": `阶段 ${stageOrdinal(stageIndex)} ${title} 的详情`, children: [_jsxs("div", { className: "ntf-wf-detailTop", children: [_jsxs("div", { children: [_jsxs("div", { className: "ntf-wf-detailKicker", children: ["\u9636\u6BB5 ", stageOrdinal(stageIndex), " / ", stageOrdinal(Math.max(0, total - 1)), " \u00B7 ", stageStatusLabel(stage.status), _jsx("span", { className: "ntf-wf-notCurrentTag", children: "\u975E\u5F53\u524D\u9636\u6BB5" })] }), _jsx("h4", { className: "ntf-wf-detailTitle", children: prompts[stage.id]?.status === 'ready'
                                    ? promptTitle(prompts[stage.id], stageIndex)
                                    : title })] }), _jsxs("button", { type: "button", className: "ntf-wf-closeLink", onClick: onClose, "aria-label": "\u6536\u8D77\u9636\u6BB5\u8BE6\u60C5", children: [_jsx(IconX, { size: 16 }), "\u6536\u8D77"] })] }), _jsxs("div", { className: "ntf-wf-detailGrid", children: [_jsxs("div", { className: "ntf-wf-detailInfo", children: [_jsxs("div", { className: "ntf-wf-detailBlock", children: [_jsx("div", { className: "ntf-wf-blockLabel", children: "\u8FDB\u5EA6\u4E0E\u5B8C\u6210\u4F9D\u636E" }), evidence ? (_jsxs("div", { className: "ntf-wf-evidenceDetail", children: [_jsx(EvidenceBadge, { label: evidence.label, kind: evidence.kind, detail: evidence.detail }), _jsx("p", { className: "ntf-wf-detailNote", children: evidence.detail })] })) : null, _jsx("p", { className: "ntf-wf-detailNote ntf-wf-detailNote--main", children: stage.note.trim() || (stage.status === 'not_started' ? '尚未开始这一阶段。' : '暂无补充说明。') })] }), _jsxs("div", { className: "ntf-wf-detailBlock", children: [_jsx("div", { className: "ntf-wf-blockLabel", children: "\u4EA7\u7269\u8BB0\u5F55" }), _jsx(Artifacts, { stage: stage })] })] }), _jsxs("div", { className: "ntf-wf-promptPanel", children: [_jsxs("div", { className: "ntf-wf-promptPanelHead", children: [_jsxs("span", { className: "ntf-wf-promptPanelTitle", children: [_jsx(IconClipboard, { size: 16 }), "\u9636\u6BB5\u63D0\u793A\u8BCD"] }), _jsx("span", { className: "ntf-wf-promptPanelHint", children: "\u975E\u5F53\u524D\u9ED8\u8BA4\u63A8\u8350\uFF0C\u4EC5\u4F9B\u67E5\u770B" })] }), entry?.status === 'ready' && entry.prompt.text.trim() ? (_jsx(PromptReady, { prompt: entry.prompt, copyText: copyText, variant: "compact" })) : (_jsx(PromptUnavailable, { variant: "compact", loading: loading, message: entry?.status === 'unavailable' ? entry.message : undefined, onRetry: () => onRetryPrompt(stage.id) }))] })] })] }));
}
function ProgressPanel({ stages, prompts, currentStageId, expandedStageId, expandedStage, expandedIndex, detailId, headingId, onToggle, onRetryPrompt, onCloseDetail, copyText, }) {
    const total = stages.length;
    return (_jsxs("section", { className: "ntf-wf-card ntf-wf-stepsCard", "aria-labelledby": headingId, children: [_jsxs("div", { className: "ntf-wf-panelHead", children: [_jsxs("div", { children: [_jsx("div", { className: "ntf-wf-eyebrow", children: "\u5168\u6D41\u7A0B" }), _jsx("h3", { id: headingId, className: "ntf-wf-panelTitle", children: "\u516B\u9636\u6BB5\u8FDB\u5EA6" })] }), _jsx("span", { className: "ntf-wf-panelHint", children: "\u70B9\u9009\u975E\u5F53\u524D\u9636\u6BB5\uFF0C\u53EF\u5C55\u5F00\u67E5\u770B\u8BF4\u660E\u4E0E\u63D0\u793A\u8BCD" })] }), _jsx("ol", { className: "ntf-wf-steps", "aria-label": "\u516B\u4E2A\u9636\u6BB5\u7684\u6D41\u7A0B\u8FDB\u5EA6", children: stages.map((stage, index) => {
                    const isCurrent = stage.id === currentStageId;
                    const isExpanded = !isCurrent && stage.id === expandedStageId;
                    const title = promptTitle(prompts[stage.id], index);
                    const evidence = completionEvidence(stage);
                    const reason = attentionReason(stage);
                    const note = stage.note.trim();
                    const classes = [
                        'ntf-wf-step',
                        isCurrent ? 'ntf-wf-step--current' : '',
                        isExpanded ? 'ntf-wf-step--expanded' : '',
                    ]
                        .filter(Boolean)
                        .join(' ');
                    const body = (_jsxs(_Fragment, { children: [_jsxs("span", { className: "ntf-wf-stepHead", children: [_jsxs("span", { className: "ntf-wf-stepLead", children: [_jsx("span", { className: "ntf-wf-stepNumber", "aria-hidden": "true", children: stageOrdinal(index) }), _jsx("span", { className: "ntf-wf-stepTitle", children: title })] }), _jsx(StatusBadge, { stage: stage })] }), _jsxs("span", { className: "ntf-wf-stepMeta", children: [isCurrent ? _jsx("span", { className: "ntf-wf-currentTag", children: "\u5F53\u524D\u9636\u6BB5" }) : null, evidence ? _jsx(EvidenceBadge, { label: evidence.label, kind: evidence.kind, detail: evidence.detail }) : null, !isCurrent ? (_jsxs("span", { className: "ntf-wf-stepAction", "aria-hidden": "true", children: [isExpanded ? '收起提示词' : '查看提示词', _jsx("span", { className: `ntf-wf-chevron${isExpanded ? ' ntf-wf-chevron--open' : ''}`, children: _jsx(IconChevron, { size: 14 }) })] })) : null] }), reason ? (_jsxs("span", { className: `ntf-wf-reason ntf-wf-reason--${stage.status}`, children: [_jsx("span", { className: "ntf-wf-reasonLabel", children: stage.status === 'blocked' ? '阻塞原因' : '等待原因' }), _jsx("span", { className: "ntf-wf-reasonText", children: reason })] })) : stage.status === 'in_progress' && note ? (_jsx("span", { className: "ntf-wf-stepNote", children: note })) : null] }));
                    return (_jsx("li", { className: "ntf-wf-stepItem", children: isCurrent ? (_jsx("div", { className: classes, "data-stage-id": stage.id, "data-status": stage.status, "data-current": "true", "aria-current": "step", children: body })) : (_jsx("button", { type: "button", className: classes, "data-stage-id": stage.id, "data-status": stage.status, "aria-expanded": isExpanded, "aria-controls": detailId, onClick: () => onToggle(stage.id), children: body })) }, stage.id));
                }) }), expandedStage ? (_jsx(StageDetail, { stage: expandedStage, stageIndex: expandedIndex, total: total, title: promptTitle(prompts[expandedStage.id], expandedIndex), entry: prompts[expandedStage.id], detailId: detailId, prompts: prompts, onClose: onCloseDetail, onRetryPrompt: onRetryPrompt, copyText: copyText })) : null] }));
}
function ManualConfirmDialog({ stageId, stageTitle, ordinal, total, onCancel, onConfirm, }) {
    const titleId = useId();
    const descriptionId = useId();
    const infoId = useId();
    const noteId = useId();
    const noteHintId = useId();
    const errorId = useId();
    const dialogRef = useRef(null);
    const openerRef = useRef(null);
    const callbacksRef = useRef({ onCancel, onConfirm });
    callbacksRef.current = { onCancel, onConfirm };
    const [checked, setChecked] = useState(false);
    const [note, setNote] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState(null);
    const submittingRef = useRef(false);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        openerRef.current = document.activeElement;
        dialogRef.current?.focus({ preventScroll: true });
        const handleKeyDown = (event) => {
            const dialog = dialogRef.current;
            if (!dialog)
                return;
            if (event.key === 'Escape') {
                if (submittingRef.current)
                    return;
                event.preventDefault();
                event.stopPropagation();
                callbacksRef.current.onCancel();
                return;
            }
            if (event.key !== 'Tab')
                return;
            const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'));
            if (focusable.length === 0) {
                event.preventDefault();
                dialog.focus();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;
            if (event.shiftKey) {
                if (active === first || active === dialog || !dialog.contains(active)) {
                    event.preventDefault();
                    last.focus();
                }
            }
            else if (active === last || !dialog.contains(active)) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', handleKeyDown, true);
        return () => {
            mountedRef.current = false;
            document.removeEventListener('keydown', handleKeyDown, true);
            const opener = openerRef.current;
            if (opener && typeof opener.focus === 'function' && opener.isConnected) {
                opener.focus({ preventScroll: true });
            }
        };
    }, []);
    const requestCancel = () => {
        if (submittingRef.current)
            return;
        callbacksRef.current.onCancel();
    };
    const handleSubmit = async (event) => {
        event.preventDefault();
        if (!checked || submittingRef.current)
            return;
        submittingRef.current = true;
        setSubmitting(true);
        setError(null);
        try {
            await callbacksRef.current.onConfirm(note.trim());
            if (mountedRef.current)
                setSubmitting(false);
        }
        catch (submitError) {
            if (mountedRef.current) {
                setError(describeError(submitError, '人工确认未能提交，请稍后重试。'));
                setSubmitting(false);
            }
        }
        finally {
            submittingRef.current = false;
        }
    };
    const handleOverlayPointerDown = (event) => {
        if (event.target === event.currentTarget)
            requestCancel();
    };
    const modal = (_jsx("div", { className: "ntf-wf-modalOverlay", onMouseDown: handleOverlayPointerDown, children: _jsxs("div", { ref: dialogRef, className: "ntf-wf-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, "aria-describedby": `${descriptionId} ${infoId}`, tabIndex: -1, "data-manual-confirm-dialog": stageId, children: [_jsxs("div", { className: "ntf-wf-dialogTop", children: [_jsx("div", { className: "ntf-wf-dialogIcon", "aria-hidden": "true", children: _jsx(IconUserCheck, { size: 22 }) }), _jsxs("div", { className: "ntf-wf-dialogTopText", children: [_jsx("div", { className: "ntf-wf-eyebrow", children: "\u4EBA\u5DE5\u786E\u8BA4" }), _jsx("h2", { id: titleId, className: "ntf-wf-dialogTitle", children: "\u624B\u52A8\u786E\u8BA4\u6B64\u9636\u6BB5" })] }), _jsx("button", { type: "button", className: "ntf-wf-iconBtn", onClick: requestCancel, disabled: submitting, "aria-label": "\u5173\u95ED\u4EBA\u5DE5\u786E\u8BA4\u5BF9\u8BDD\u6846", children: _jsx(IconX, { size: 18 }) })] }), _jsxs("div", { className: "ntf-wf-dialogStage", children: [_jsx("span", { className: "ntf-wf-dialogOrdinal", "aria-hidden": "true", children: stageOrdinal(ordinal) }), _jsxs("div", { children: [_jsxs("div", { className: "ntf-wf-dialogStageLabel", children: ["\u5C06\u6807\u8BB0\u4E3A\u201C\u5DF2\u5B8C\u6210\u201D\u7684\u9636\u6BB5 \u00B7 \u5171 ", stageOrdinal(Math.max(0, total - 1)), " \u4E2A\u9636\u6BB5"] }), _jsx("div", { className: "ntf-wf-dialogStageTitle", children: stageTitle })] })] }), _jsx("p", { id: descriptionId, className: "ntf-wf-dialogLead", children: "\u786E\u8BA4\u540E\uFF0C\u5DE5\u4F5C\u53F0\u4F1A\u628A\u8FD9\u4E00\u9636\u6BB5\u6807\u8BB0\u4E3A\u201C\u5DF2\u5B8C\u6210\u201D\uFF0C\u5B8C\u6210\u6765\u6E90\u8BB0\u4E3A\u201C\u4EBA\u5DE5\u786E\u8BA4\u201D\u3002" }), _jsxs("div", { id: infoId, className: "ntf-wf-dialogInfo", children: [_jsx(IconShield, { size: 19 }), _jsx("p", { children: "\u4EBA\u5DE5\u786E\u8BA4\u53EA\u8868\u793A\u4F60\u5DF2\u81EA\u884C\u6838\u5BF9\u8BE5\u9636\u6BB5\u3002\u5B83\u4E0D\u4F1A\u628A\u4EFB\u4F55\u4EA7\u7269\u6807\u8BB0\u4E3A\u201C\u5DF2\u9A8C\u8BC1\u201D\uFF0C\u4E5F\u4E0D\u4F1A\u81EA\u52A8\u786E\u8BA4\u540E\u7EED\u9636\u6BB5\u3002" })] }), _jsxs("form", { className: "ntf-wf-dialogForm", onSubmit: (event) => void handleSubmit(event), noValidate: true, children: [_jsxs("label", { className: `ntf-wf-check${submitting ? ' ntf-wf-check--disabled' : ''}`, children: [_jsx("input", { type: "checkbox", checked: checked, onChange: (event) => setChecked(event.target.checked), disabled: submitting }), _jsx("span", { children: "\u6211\u5DF2\u624B\u52A8\u786E\u8BA4\u6B64\u9636\u6BB5\u5B8C\u6210" })] }), _jsxs("label", { htmlFor: noteId, className: "ntf-wf-fieldLabel", children: ["\u786E\u8BA4\u8BF4\u660E ", _jsx("span", { className: "ntf-wf-optional", children: "\u9009\u586B" })] }), _jsx("textarea", { id: noteId, className: "ntf-wf-textarea", value: note, onChange: (event) => setNote(event.target.value), disabled: submitting, rows: 3, placeholder: "\u4F8B\u5982\uFF1A\u6211\u5DF2\u4EBA\u5DE5\u6838\u5BF9\u623F\u95F4\u6E05\u5355\uFF0C\u53EF\u4EE5\u8FDB\u5165\u4E0B\u4E00\u9636\u6BB5\u3002", "aria-describedby": `${noteHintId}${error ? ` ${errorId}` : ''}` }), _jsx("p", { id: noteHintId, className: "ntf-wf-fieldHint", children: "\u53EF\u586B\u5199\u6838\u5BF9\u4F9D\u636E\u6216\u5907\u6CE8\uFF1B\u7559\u7A7A\u65F6\u4E0D\u4F1A\u63D0\u4EA4\u7A7A\u8BF4\u660E\u3002" }), error ? (_jsxs("div", { id: errorId, className: "ntf-wf-dialogError", role: "alert", children: [_jsx(IconAlert, { size: 17 }), _jsxs("span", { children: ["\u63D0\u4EA4\u5931\u8D25\uFF1A", error] })] })) : null, _jsxs("div", { className: "ntf-wf-dialogActions", children: [_jsx("button", { type: "button", className: "ntf-wf-btnSecondary", onClick: requestCancel, disabled: submitting, children: "\u53D6\u6D88" }), _jsxs("button", { type: "submit", className: "ntf-wf-btnPrimary", disabled: !checked || submitting, "aria-busy": submitting, children: [submitting ? _jsx("span", { className: "ntf-wf-btnSpinner", "aria-hidden": "true" }) : _jsx(IconUserCheck, { size: 17 }), submitting ? '正在提交…' : '确认已完成'] })] })] })] }) }));
    return createPortal(modal, document.body);
}
/**
 * 项目流程进度、当前阶段推荐提示词、其他阶段提示词与人工确认入口。
 * 组件不持有真实业务状态；完成与否始终以 WorkbenchApi 返回的进度为准。
 */
export function WorkflowGuide(props) {
    return _jsx(WorkflowGuideInstance, { ...props }, props.projectId);
}
function WorkflowGuideInstance({ api, projectId, copyText }) {
    const uid = useId();
    const [load, setLoad] = useState({ status: 'loading' });
    const [prompts, setPrompts] = useState({});
    const [expandedStageId, setExpandedStageId] = useState(null);
    const [dialogStageId, setDialogStageId] = useState(null);
    const [reloadKey, setReloadKey] = useState(0);
    const [announcement, setAnnouncement] = useState('');
    const aliveRef = useRef(true);
    const loadGenerationRef = useRef(0);
    const promptRequestRef = useRef({});
    const contextRef = useRef({ api, projectId });
    if (contextRef.current.api !== api || contextRef.current.projectId !== projectId) {
        contextRef.current = { api, projectId };
    }
    useEffect(() => {
        aliveRef.current = true;
        return () => {
            aliveRef.current = false;
        };
    }, []);
    const loadPrompt = useCallback(async (stageId) => {
        if (!aliveRef.current)
            return;
        const requestId = (promptRequestRef.current[stageId] ?? 0) + 1;
        promptRequestRef.current[stageId] = requestId;
        setPrompts((previous) => ({ ...previous, [stageId]: { status: 'loading' } }));
        try {
            const prompt = await api.getPrompt(projectId, stageId);
            if (!aliveRef.current || promptRequestRef.current[stageId] !== requestId)
                return;
            if (!prompt || typeof prompt.text !== 'string' || !prompt.text.trim()) {
                setPrompts((previous) => ({
                    ...previous,
                    [stageId]: { status: 'unavailable', message: '接口没有返回可用的提示词正文，请稍后重试。' },
                }));
                return;
            }
            if (prompt.stageId !== stageId) {
                setPrompts((previous) => ({
                    ...previous,
                    [stageId]: { status: 'unavailable', message: '读取到的提示词不属于这一阶段，请重新读取。' },
                }));
                return;
            }
            setPrompts((previous) => ({ ...previous, [stageId]: { status: 'ready', prompt } }));
        }
        catch (error) {
            if (!aliveRef.current || promptRequestRef.current[stageId] !== requestId)
                return;
            setPrompts((previous) => ({
                ...previous,
                [stageId]: {
                    status: 'unavailable',
                    message: describeError(error, '未能读取这一阶段的提示词，请稍后重试。'),
                },
            }));
        }
    }, [api, projectId]);
    useEffect(() => {
        let cancelled = false;
        const generation = ++loadGenerationRef.current;
        for (const key of Object.keys(promptRequestRef.current)) {
            const stageId = key;
            promptRequestRef.current[stageId] = (promptRequestRef.current[stageId] ?? 0) + 1;
        }
        setLoad({ status: 'loading' });
        setPrompts({});
        setExpandedStageId(null);
        setDialogStageId(null);
        setAnnouncement('');
        void (async () => {
            const [projectResult, progressResult] = await Promise.allSettled([
                api.getProject(projectId),
                api.getProgress(projectId),
            ]);
            if (cancelled || !aliveRef.current || generation !== loadGenerationRef.current)
                return;
            if (projectResult.status === 'rejected' || progressResult.status === 'rejected') {
                const failure = projectResult.status === 'rejected' ? projectResult.reason : progressResult.status === 'rejected' ? progressResult.reason : undefined;
                const kind = isWorkbenchError(failure) && failure.code === 'PROJECT_NOT_FOUND'
                    ? 'not_found'
                    : projectResult.status === 'rejected'
                        ? 'project_failed'
                        : 'progress_failed';
                const fallback = kind === 'not_found'
                    ? '找不到该工程。'
                    : kind === 'project_failed'
                        ? '无法读取项目资料，请稍后重试。'
                        : '无法读取阶段进度，请稍后重试。';
                setLoad({
                    status: 'error',
                    kind,
                    message: describeError(failure, fallback),
                    ...(projectResult.status === 'fulfilled' ? { project: projectResult.value } : {}),
                });
                return;
            }
            const project = projectResult.value;
            const progress = progressResult.value;
            if (project.id !== projectId || progress.projectId !== projectId) {
                setLoad({
                    status: 'error',
                    kind: 'progress_failed',
                    message: '读到的项目资料或进度不属于当前项目，请重新加载。',
                });
                return;
            }
            setLoad({ status: 'ready', project, progress });
            for (const stage of progress.stages) {
                void loadPrompt(stage.id);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [api, projectId, reloadKey, loadPrompt]);
    const currentStageId = load.status === 'ready' ? load.progress.currentStageId : null;
    useEffect(() => {
        if (load.status !== 'ready' || !currentStageId)
            return;
        if (prompts[currentStageId])
            return;
        void loadPrompt(currentStageId);
    }, [load.status, currentStageId, prompts, loadPrompt]);
    const handleToggleStage = useCallback((stageId) => {
        setExpandedStageId((previous) => (previous === stageId ? null : stageId));
    }, []);
    const handleRetryPrompt = useCallback((stageId) => {
        void loadPrompt(stageId);
    }, [loadPrompt]);
    const handleConfirmManual = useCallback(async (note) => {
        if (!dialogStageId)
            return;
        const context = contextRef.current;
        const generation = loadGenerationRef.current;
        const trimmedNote = note.trim();
        const response = await api.reportStage({
            projectId,
            stageId: dialogStageId,
            status: 'completed',
            source: 'user',
            ...(trimmedNote ? { note: trimmedNote } : {}),
        });
        if (!aliveRef.current || contextRef.current !== context || generation !== loadGenerationRef.current)
            return;
        if (!response || response.projectId !== projectId) {
            throw new Error('工作台返回了其他项目的进度，界面未更新，请重新加载后重试。');
        }
        setLoad((previous) => {
            if (previous.status !== 'ready' || previous.project.id !== projectId)
                return previous;
            return { ...previous, progress: response };
        });
        setDialogStageId(null);
        setExpandedStageId(null);
        setAnnouncement('已提交人工确认，流程进度已按工作台返回的结果更新。');
    }, [api, dialogStageId, projectId]);
    if (load.status === 'loading') {
        return (_jsx(WorkflowFrame, { isMock: api.mode === 'mock', children: _jsx(StatePanel, { tone: "loading", busy: true, title: "\u6B63\u5728\u52A0\u8F7D\u9879\u76EE\u8FDB\u5EA6\u2026", message: "\u6B63\u5728\u8BFB\u53D6\u9879\u76EE\u8D44\u6599\u3001\u516B\u4E2A\u9636\u6BB5\u7684\u8FDB\u5EA6\u4E0E\u63A8\u8350\u63D0\u793A\u8BCD\u3002" }) }));
    }
    if (load.status === 'error') {
        return (_jsx(WorkflowFrame, { isMock: api.mode === 'mock', children: _jsx("div", { "data-workflow-error": load.kind, children: _jsx(StatePanel, { tone: "error", title: load.kind === 'not_found' ? '找不到这个项目' : load.kind === 'progress_failed' ? '进度读取失败' : '项目资料读取失败', projectName: load.project?.name, message: load.message, children: _jsxs("button", { type: "button", className: "ntf-wf-btnSecondary", onClick: () => setReloadKey((value) => value + 1), children: [_jsx(IconRefresh, { size: 16 }), "\u91CD\u65B0\u52A0\u8F7D"] }) }) }) }));
    }
    const { project, progress } = load;
    const stages = progress.stages;
    const total = stages.length;
    const finished = progress.currentStageId === null;
    const completedCount = stages.filter((stage) => stage.status === 'completed').length;
    const currentIndex = finished ? -1 : stages.findIndex((stage) => stage.id === progress.currentStageId);
    const currentStage = currentIndex >= 0 ? stages[currentIndex] : undefined;
    const currentTitle = currentStage ? promptTitle(prompts[currentStage.id], currentIndex) : '';
    const manualSupported = typeof api.reportStage === 'function';
    const expandedIndex = expandedStageId ? stages.findIndex((stage) => stage.id === expandedStageId) : -1;
    const expandedStage = expandedIndex >= 0 && expandedStageId !== progress.currentStageId ? stages[expandedIndex] : undefined;
    const dialogIndex = dialogStageId ? stages.findIndex((stage) => stage.id === dialogStageId) : -1;
    const dialogStage = dialogIndex >= 0 && dialogStageId === progress.currentStageId ? stages[dialogIndex] : undefined;
    const dialogTitle = dialogStage ? promptTitle(prompts[dialogStage.id], dialogIndex) : '';
    const stepsTitleId = `${uid}-steps-title`;
    const currentPromptTitleId = `${uid}-current-prompt-title`;
    const finishedTitleId = `${uid}-finished-title`;
    const manualHeadingId = `${uid}-manual-heading`;
    const manualHelpId = `${uid}-manual-help`;
    const detailId = `${uid}-stage-detail`;
    return (_jsxs(WorkflowFrame, { isMock: api.mode === 'mock', children: [_jsx(WorkflowHero, { project: project, currentStage: currentStage, currentIndex: currentIndex, total: total, finished: finished, completedCount: completedCount, currentTitle: currentTitle }), finished ? (_jsx(FinishedPanel, { headingId: finishedTitleId })) : currentStage ? (_jsx(CurrentPromptCard, { headingId: currentPromptTitleId, stage: currentStage, stageIndex: currentIndex, total: total, title: currentTitle, entry: prompts[currentStage.id], copyText: copyText, onRetry: () => void loadPrompt(currentStage.id) })) : (_jsx("div", { "data-workflow-invalid-current": "true", children: _jsx(StatePanel, { tone: "notice", title: "\u5F53\u524D\u9636\u6BB5\u4FE1\u606F\u4E0D\u5B8C\u6574", message: "\u5DE5\u4F5C\u53F0\u8FD4\u56DE\u7684\u5F53\u524D\u9636\u6BB5\u4E0D\u5728\u9636\u6BB5\u5217\u8868\u4E2D\uFF0C\u56E0\u6B64\u6CA1\u6709\u5C55\u793A\u63A8\u8350\u63D0\u793A\u8BCD\u3002\u8BF7\u91CD\u65B0\u52A0\u8F7D\u8FDB\u5EA6\u3002", children: _jsxs("button", { type: "button", className: "ntf-wf-btnSecondary", onClick: () => setReloadKey((value) => value + 1), children: [_jsx(IconRefresh, { size: 16 }), "\u91CD\u65B0\u52A0\u8F7D"] }) }) })), !finished && currentStage ? (_jsx(ManualConfirmSection, { headingId: manualHeadingId, helpId: manualHelpId, stage: currentStage, supported: manualSupported, onOpen: () => {
                    setAnnouncement('');
                    setDialogStageId(currentStage.id);
                } })) : null, _jsx(ProgressPanel, { stages: stages, prompts: prompts, currentStageId: progress.currentStageId, expandedStageId: expandedStageId, expandedStage: expandedStage, expandedIndex: expandedIndex, detailId: detailId, headingId: stepsTitleId, onToggle: handleToggleStage, onRetryPrompt: handleRetryPrompt, onCloseDetail: () => setExpandedStageId(null), copyText: copyText }), _jsx("span", { className: "ntf-wf-visuallyHidden", role: "status", "aria-live": "polite", children: announcement }), dialogStage && dialogStageId ? (_jsx(ManualConfirmDialog, { stageId: dialogStageId, stageTitle: dialogTitle, ordinal: dialogIndex + 1, total: total, onCancel: () => setDialogStageId(null), onConfirm: handleConfirmManual }, dialogStageId)) : null] }));
}
