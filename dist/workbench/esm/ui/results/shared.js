import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { tokens, toneColor, toneSurface } from './theme.js';
/** 语义徽标：颜色之外始终带文字，不靠颜色单独传达状态。 */
export function ToneBadge({ display, title }) {
    return (_jsx("span", { title: title ?? display.detail, "data-tone": display.tone, style: {
            display: 'inline-block',
            padding: '1px 9px',
            borderRadius: 999,
            fontSize: 12,
            lineHeight: 1.6,
            whiteSpace: 'nowrap',
            color: toneColor[display.tone],
            background: toneSurface[display.tone],
            border: `1px solid color-mix(in srgb, ${toneColor[display.tone]} 35%, transparent)`,
        }, children: display.label }));
}
export function cardStyle(extra) {
    return {
        border: `1px solid ${tokens.softBorder}`,
        borderRadius: 10,
        background: tokens.cardBackground,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        minWidth: 0,
        ...extra,
    };
}
export function actionButtonStyle(kind = 'secondary') {
    if (kind === 'link') {
        return {
            font: 'inherit',
            border: 'none',
            background: 'none',
            padding: 0,
            cursor: 'pointer',
            color: tokens.brand,
            textDecoration: 'underline',
            textAlign: 'left',
            whiteSpace: 'nowrap',
        };
    }
    return kind === 'primary'
        ? {
            font: 'inherit',
            lineHeight: 1.5,
            borderRadius: 6,
            border: '1px solid transparent',
            padding: '5px 12px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            color: tokens.onBrand,
            background: tokens.brand,
        }
        : {
            font: 'inherit',
            lineHeight: 1.5,
            borderRadius: 6,
            border: `1px solid ${tokens.softBorder}`,
            padding: '5px 12px',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
            color: tokens.labelPrimary,
            background: 'transparent',
        };
}
export function SectionTitle({ children, right }) {
    return (_jsxs("div", { style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap',
        }, children: [_jsx("h3", { style: { margin: 0, fontSize: 15, fontWeight: 650, color: tokens.labelPrimary }, children: children }), right ? (_jsx("div", { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }, children: right })) : null] }));
}
const TONE_BORDER = {
    neutral: tokens.softBorder,
    info: 'color-mix(in srgb, #2f76e8 35%, transparent)',
    warning: 'color-mix(in srgb, #d18a28 45%, transparent)',
    danger: 'color-mix(in srgb, #d25050 40%, transparent)',
    success: 'color-mix(in srgb, #1c9a6b 40%, transparent)',
};
/** 需要用户注意的说明/警告/错误块；role 区分普通说明（status）与错误（alert）。 */
export function Notice({ tone, children, }) {
    const isAlert = tone === 'danger';
    return (_jsx("div", { role: isAlert ? 'alert' : 'status', style: {
            border: `1px solid ${TONE_BORDER[tone]}`,
            background: toneSurface[tone],
            borderRadius: 8,
            padding: '9px 12px',
            fontSize: 13,
            lineHeight: 1.6,
            color: isAlert ? toneColor.danger : tokens.labelPrimary,
            overflowWrap: 'anywhere',
        }, children: children }));
}
export function ErrorDetails({ error, what }) {
    return (_jsxs(Notice, { tone: "danger", children: [_jsx("strong", { children: what }), error.code ? `（${error.code}）` : '', "\uFF1A", error.message] }));
}
export function mutedText(extra) {
    return { color: tokens.labelSecondary, fontSize: 13, lineHeight: 1.6, margin: 0, ...extra };
}
export function EmptyHint({ children }) {
    return (_jsx("div", { style: {
            border: `1px dashed ${tokens.softBorder}`,
            borderRadius: 8,
            padding: '18px 16px',
            color: tokens.labelSecondary,
            fontSize: 13,
            lineHeight: 1.7,
            textAlign: 'center',
        }, children: children }));
}
