import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { describeWarningSource, SHEET_REVIEW_CAUTION, sheetReviewOf } from './format.js';
import { toneColor, toneSurface, tokens } from './theme.js';
/**
 * 口径警告明细：逐条展示 message 和来源含义，evidence / 技术 code 可展开查看。
 * 只负责展示，不提供“忽略警告”或“标记已确认”的入口。
 */
export function SheetReviewNotice({ review, heading, }) {
    const summary = sheetReviewOf(review);
    if (!summary.needsReview)
        return null;
    return (_jsxs("div", { "data-testid": "sheet-review-notice", "data-needs-review": "true", "data-warning-count": summary.warningCount, style: {
            border: '1px solid color-mix(in srgb, #d18a28 45%, transparent)',
            background: toneSurface.warning,
            borderRadius: 8,
            padding: '8px 10px',
            fontSize: 13,
            lineHeight: 1.6,
            color: tokens.labelPrimary,
            overflowWrap: 'anywhere',
        }, children: [_jsxs("div", { style: { fontWeight: 650, color: toneColor.warning }, children: [heading ?? `待核对（${summary.warningCount} 项）`, "\uFF1A", SHEET_REVIEW_CAUTION] }), summary.warnings.length === 0 ? (_jsx("p", { style: { margin: '4px 0 0' }, children: "\u672C\u6B21\u7ED3\u679C\u88AB\u6807\u8BB0\u4E3A\u5F85\u6838\u5BF9\uFF0C\u4F46\u6CA1\u6709\u8FD4\u56DE\u9010\u6761\u8B66\u544A\u5185\u5BB9\uFF1B\u8BF7\u91CD\u65B0\u751F\u6210\u5E76\u590D\u6838\u3002" })) : (_jsx("ul", { "data-testid": "sheet-review-warning-list", style: { margin: '4px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }, children: summary.warnings.map((warning, index) => (_jsxs("li", { "data-testid": "sheet-review-warning", "data-warning-code": warning.code, "data-warning-source": warning.source, children: [_jsx("span", { style: {
                                display: 'inline-block',
                                padding: '0 6px',
                                marginRight: 4,
                                borderRadius: 999,
                                fontSize: 12,
                                color: toneColor.warning,
                                border: '1px solid color-mix(in srgb, #d18a28 35%, transparent)',
                                background: 'transparent',
                            }, children: describeWarningSource(warning.source) }), _jsx("span", { children: warning.message }), ' ', _jsxs("details", { style: { display: 'inline-block' }, children: [_jsx("summary", { style: { cursor: 'pointer', color: tokens.brand, display: 'inline' }, children: "\u4F9D\u636E / \u6280\u672F\u4EE3\u7801" }), _jsxs("div", { style: { marginTop: 2, fontSize: 12, color: tokens.labelSecondary }, children: [_jsx("code", { children: warning.code }), warning.evidence ? _jsxs("span", { children: ["\uFF1A", warning.evidence] }) : null] })] })] }, `${warning.code}-${index}`))) }))] }));
}
