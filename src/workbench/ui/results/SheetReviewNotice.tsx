import type { RoomSheetReviewFields } from '../../contracts/index.js'
import { describeWarningSource, SHEET_REVIEW_CAUTION, sheetReviewOf } from './format.js'
import { toneColor, toneSurface, tokens } from './theme.js'

/**
 * 口径警告明细：逐条展示 message 和来源含义，evidence / 技术 code 可展开查看。
 * 只负责展示，不提供“忽略警告”或“标记已确认”的入口。
 */
export function SheetReviewNotice({
  review,
  heading,
}: {
  review: RoomSheetReviewFields | null | undefined
  heading?: string
}) {
  const summary = sheetReviewOf(review)
  if (!summary.needsReview) return null
  return (
    <div
      data-testid="sheet-review-notice"
      data-needs-review="true"
      data-warning-count={summary.warningCount}
      style={{
        border: '1px solid color-mix(in srgb, #d18a28 45%, transparent)',
        background: toneSurface.warning,
        borderRadius: 8,
        padding: '8px 10px',
        fontSize: 13,
        lineHeight: 1.6,
        color: tokens.labelPrimary,
        overflowWrap: 'anywhere',
      }}
    >
      <div style={{ fontWeight: 650, color: toneColor.warning }}>
        {heading ?? `待核对（${summary.warningCount} 项）`}：{SHEET_REVIEW_CAUTION}
      </div>
      {summary.warnings.length === 0 ? (
        <p style={{ margin: '4px 0 0' }}>
          本次结果被标记为待核对，但没有返回逐条警告内容；请重新生成并复核。
        </p>
      ) : (
        <ul
          data-testid="sheet-review-warning-list"
          style={{ margin: '4px 0 0', paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}
        >
          {summary.warnings.map((warning, index) => (
            <li
              key={`${warning.code}-${index}`}
              data-testid="sheet-review-warning"
              data-warning-code={warning.code}
              data-warning-source={warning.source}
            >
              <span
                style={{
                  display: 'inline-block',
                  padding: '0 6px',
                  marginRight: 4,
                  borderRadius: 999,
                  fontSize: 12,
                  color: toneColor.warning,
                  border: '1px solid color-mix(in srgb, #d18a28 35%, transparent)',
                  background: 'transparent',
                }}
              >
                {describeWarningSource(warning.source)}
              </span>
              <span>{warning.message}</span>{' '}
              <details style={{ display: 'inline-block' }}>
                <summary style={{ cursor: 'pointer', color: tokens.brand, display: 'inline' }}>依据 / 技术代码</summary>
                <div style={{ marginTop: 2, fontSize: 12, color: tokens.labelSecondary }}>
                  <code>{warning.code}</code>
                  {warning.evidence ? <span>：{warning.evidence}</span> : null}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
