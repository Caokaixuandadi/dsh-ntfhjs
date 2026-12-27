import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { isWorkbenchError } from '../contracts/errors.js';
import { createWorkbenchClient } from './transport.js';
const defaultApi = createWorkbenchClient();
const labelPrimary = 'var(--dsw-alias-label-primary, CanvasText)';
const labelSecondary = 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))';
const labelTertiary = 'var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent))';
const cardBackground = 'var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent))';
const softBorder = 'var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent))';
/** 左侧栏图标也使用同一个线稿，保证深浅主题都随 currentColor 变化。 */
export function WorkbenchIcon({ size = 20 }) {
    return (_jsxs("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [_jsx("rect", { x: "3", y: "3", width: "18", height: "18", rx: "4" }), _jsx("path", { d: "M7.5 8h5.5M7.5 12h3M7.5 16h3" }), _jsx("path", { d: "m14.4 12.3 1.6 1.6 3-3.2" })] }));
}
function BridgeBadge({ bridge }) {
    const tone = bridge.state === 'ready'
        ? { color: '#1c9a6b', label: '底座已连接' }
        : bridge.state === 'waiting'
            ? { color: '#d18a28', label: '界面已加载 · 业务后端待接入' }
            : bridge.state === 'error'
                ? { color: '#d25050', label: '底座响应异常' }
                : { color: '#7a8aa3', label: '正在检查工作台底座…' };
    return (_jsxs("div", { role: "status", "aria-live": "polite", style: { display: 'flex', flexDirection: 'column', gap: 6 }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'center', gap: 9, color: labelPrimary, fontSize: 14, fontWeight: 600 }, children: [_jsx("span", { "aria-hidden": "true", style: {
                            width: 8,
                            height: 8,
                            borderRadius: 99,
                            background: tone.color,
                            boxShadow: `0 0 0 4px color-mix(in srgb, ${tone.color} 16%, transparent)`,
                            flex: '0 0 auto',
                        } }), tone.label] }), 'message' in bridge && (_jsx("div", { style: { color: labelTertiary, fontSize: 12.5, lineHeight: 1.65, paddingLeft: 17 }, children: bridge.message }))] }));
}
/**
 * 原生主工作区占位页：只确认底座挂载与连接状态。
 * 工程列表、阶段、简略表和计算书界面由 06–08 通过 WorkbenchApi 接入。
 */
export function WorkbenchPage({ api = defaultApi } = {}) {
    const [bridge, setBridge] = useState({ state: 'checking' });
    useEffect(() => {
        let alive = true;
        api
            .listProjects()
            .then(() => {
            if (alive)
                setBridge({ state: 'ready' });
        })
            .catch((error) => {
            if (!alive)
                return;
            const message = isWorkbenchError(error) ? error.message : '工作台后端暂时不可用。';
            if (isWorkbenchError(error) && error.code === 'BACKEND_UNAVAILABLE') {
                setBridge({ state: 'waiting', message });
            }
            else {
                setBridge({ state: 'error', message });
            }
        });
        return () => {
            alive = false;
        };
    }, [api]);
    return (_jsx("div", { "data-workbench-shell": "ntfhjs.workbench", style: {
            boxSizing: 'border-box',
            height: '100%',
            minHeight: 0,
            overflow: 'auto',
            padding: 'clamp(22px, 4.5vw, 56px)',
            color: labelPrimary,
            background: 'radial-gradient(1100px 440px at 12% -12%, color-mix(in srgb, #3579f6 13%, transparent), transparent 62%), var(--dsw-alias-bg-base, transparent)',
        }, children: _jsxs("main", { style: { maxWidth: 920, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 26 }, children: [_jsxs("section", { style: {
                        border: `1px solid ${softBorder}`,
                        borderRadius: 22,
                        padding: 'clamp(22px, 4vw, 40px)',
                        background: 'var(--dsw-alias-bg-layer-1, color-mix(in srgb, CanvasText 2%, transparent))',
                        boxShadow: '0 18px 48px color-mix(in srgb, #172554 7%, transparent)',
                    }, children: [_jsxs("div", { style: { display: 'flex', alignItems: 'flex-start', gap: 18, flexWrap: 'wrap' }, children: [_jsx("div", { "aria-hidden": "true", style: {
                                        width: 62,
                                        height: 62,
                                        borderRadius: 18,
                                        display: 'grid',
                                        placeItems: 'center',
                                        color: '#ffffff',
                                        background: 'linear-gradient(135deg, #3279f0 0%, #1a9a9d 100%)',
                                        boxShadow: '0 10px 26px rgba(43, 120, 220, .28)',
                                        flex: '0 0 auto',
                                    }, children: _jsx(WorkbenchIcon, { size: 32 }) }), _jsxs("div", { style: { minWidth: 220, flex: '1 1 280px' }, children: [_jsx("div", { style: {
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                padding: '4px 10px',
                                                borderRadius: 99,
                                                fontSize: 12,
                                                letterSpacing: '.08em',
                                                fontWeight: 600,
                                                color: 'var(--dsw-alias-brand-primary, #2f76e8)',
                                                background: 'color-mix(in srgb, #3279f0 10%, transparent)',
                                                marginBottom: 13,
                                            }, children: "\u57FA\u7840\u5E95\u5EA7 \u00B7 \u5360\u4F4D\u9875" }), _jsx("h1", { style: { margin: 0, fontSize: 'clamp(25px, 4vw, 36px)', fontWeight: 700, letterSpacing: '-.02em', lineHeight: 1.22 }, children: "\u8D1F\u8377\u8BA1\u7B97\u5DE5\u4F5C\u53F0" }), _jsx("p", { style: { margin: '12px 0 0', color: labelSecondary, fontSize: 15, lineHeight: 1.75, maxWidth: 610 }, children: "\u4ECE\u56FE\u7EB8\u51C6\u5907\u5230\u5DE5\u7A0B\u8BA1\u7B97\u4E66\u7684\u516B\u6B65\u5DE5\u4F5C\u6D41\uFF0C\u5C06\u5728\u8FD9\u91CC\u9010\u6B65\u5C55\u5F00\u3002\u5F53\u524D\u9875\u9762\u53EA\u8D1F\u8D23\u786E\u8BA4\u5DE5\u4F5C\u53F0\u5E95\u5EA7\u5DF2\u7ECF\u52A0\u8F7D\uFF0C\u5E76\u8FDE\u63A5\u5230\u5BBF\u4E3B\u670D\u52A1\u3002" })] })] }), _jsx("div", { style: {
                                marginTop: 28,
                                padding: '16px 18px',
                                borderRadius: 14,
                                background: cardBackground,
                                border: `1px solid ${softBorder}`,
                            }, children: _jsx(BridgeBadge, { bridge: bridge }) })] }), _jsx("section", { "aria-label": "\u540E\u7EED\u63A5\u5165\u7684\u6A21\u5757", style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }, children: [
                        { index: '01', title: '工程库', detail: '新建与绑定工程' },
                        { index: '02', title: '八步流程', detail: '阶段指引与人工确认' },
                        { index: '03', title: '简略表与计算书', detail: '逐间计算、导出与打开' },
                    ].map((item) => (_jsxs("div", { style: {
                            border: `1px solid ${softBorder}`,
                            borderRadius: 15,
                            padding: '16px 16px 15px',
                            background: 'color-mix(in srgb, CanvasText 1.5%, transparent)',
                        }, children: [_jsxs("div", { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }, children: [_jsx("span", { style: { fontSize: 11.5, fontWeight: 700, letterSpacing: '.08em', color: labelTertiary }, children: item.index }), _jsx("span", { style: {
                                            fontSize: 11,
                                            padding: '2px 7px',
                                            borderRadius: 99,
                                            border: `1px solid ${softBorder}`,
                                            color: labelTertiary,
                                        }, children: "\u540E\u7EED\u63A5\u5165" })] }), _jsx("div", { style: { fontSize: 15, fontWeight: 650, color: labelPrimary }, children: item.title }), _jsx("div", { style: { marginTop: 4, fontSize: 12.5, color: labelTertiary, lineHeight: 1.6 }, children: item.detail })] }, item.index))) }), _jsx("footer", { style: { color: labelTertiary, fontSize: 12, lineHeight: 1.7, padding: '0 2px' }, children: "\u6B64\u9875\u662F\u4EFB\u52A1 01 \u7684\u5E95\u5EA7\u5360\u4F4D\u9875\uFF0C\u4E0D\u5305\u542B\u771F\u5B9E\u4E1A\u52A1\u754C\u9762\u3002\u540E\u7EED\u6A21\u5757\u63A5\u5165\u540E\uFF0C\u8FD9\u91CC\u4F1A\u663E\u793A\u5DE5\u7A0B\u4E0E\u8D1F\u8377\u8BA1\u7B97\u5DE5\u4F5C\u6D41\u3002" })] }) }));
}
export default WorkbenchPage;
