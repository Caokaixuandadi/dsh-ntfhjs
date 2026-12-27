import type { Tone } from './types.js'

/**
 * 颜色与字体全部取自 DSH 页面的语义 token（与现有 page.tsx 使用同一组变量与回退值），
 * 因此浅色/深色主题下都由宿主变量驱动，不写死浅色背景或白色文字。
 */
export const tokens = {
  labelPrimary: 'var(--dsw-alias-label-primary, CanvasText)',
  labelSecondary: 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))',
  labelTertiary: 'var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent))',
  cardBackground: 'var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent))',
  elevatedBackground: 'var(--dsw-alias-bg-layer-3, color-mix(in srgb, CanvasText 7%, transparent))',
  softBorder: 'var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent))',
  brand: 'var(--dsw-alias-brand-primary, #2f76e8)',
  onBrand: '#ffffff',
} as const

/** 语义色，与现有页面相同的色值。 */
export const toneColor: Record<Tone, string> = {
  neutral: '#7a8aa3',
  info: '#2f76e8',
  success: '#1c9a6b',
  warning: '#d18a28',
  danger: '#d25050',
}

export const toneSurface: Record<Tone, string> = {
  neutral: 'color-mix(in srgb, #7a8aa3 14%, transparent)',
  info: 'color-mix(in srgb, #2f76e8 14%, transparent)',
  success: 'color-mix(in srgb, #1c9a6b 14%, transparent)',
  warning: 'color-mix(in srgb, #d18a28 16%, transparent)',
  danger: 'color-mix(in srgb, #d25050 14%, transparent)',
}

/** 只使用一次：键盘焦点可见的样式、hover、禁用态与表格基础外观。 */
export const resultsCss = `
.ntfhjs-results :is(button, input):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2f76e8);
  outline-offset: 2px;
}
.ntfhjs-results button { font-family: inherit; }
.ntfhjs-card {
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent));
}
.ntfhjs-btn {
  font: inherit;
  line-height: 1.5;
  cursor: pointer;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  padding: 5px 12px;
  color: var(--dsw-alias-label-primary, CanvasText);
  background: transparent;
  white-space: nowrap;
}
.ntfhjs-btn:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary, #2f76e8);
}
.ntfhjs-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ntfhjs-btn-primary {
  background: var(--dsw-alias-brand-primary, #2f76e8);
  border-color: transparent;
  color: #ffffff;
}
.ntfhjs-btn-primary:hover:not(:disabled) {
  filter: brightness(1.08);
  border-color: transparent;
}
.ntfhjs-link {
  font: inherit;
  border: none;
  background: none;
  padding: 0;
  cursor: pointer;
  color: var(--dsw-alias-brand-primary, #2f76e8);
  text-decoration: underline;
  text-align: left;
  white-space: nowrap;
}
.ntfhjs-input {
  font: inherit;
  color: var(--dsw-alias-label-primary, CanvasText);
  background: transparent;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  border-radius: 6px;
  padding: 5px 10px;
  min-width: 0;
}
.ntfhjs-input::placeholder { color: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent)); }
.ntfhjs-table-wrap {
  overflow: auto;
  max-height: 440px;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  border-radius: 8px;
}
.ntfhjs-table {
  border-collapse: separate;
  border-spacing: 0;
  width: max-content;
  min-width: 100%;
  font-size: 13px;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
}
.ntfhjs-table th, .ntfhjs-table td {
  padding: 6px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  white-space: nowrap;
  text-align: left;
}
.ntfhjs-table th { font-weight: 600; color: var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent)); }
.ntfhjs-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--dsw-alias-bg-layer-2, Canvas);
  box-shadow: inset 0 -1px 0 var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
}
.ntfhjs-table tbody tr:hover { background: color-mix(in srgb, CanvasText 4%, transparent); }
.ntfhjs-table tbody tr:last-child td { border-bottom: none; }
.ntfhjs-table th.ntfhjs-num, .ntfhjs-table td.ntfhjs-num { text-align: right; }
.ntfhjs-table td.ntfhjs-null { color: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent)); }
.ntfhjs-table tfoot td {
  font-weight: 600;
  background: color-mix(in srgb, CanvasText 3%, transparent);
}
.ntfhjs-table th.ntfhjs-check-cell, .ntfhjs-table td.ntfhjs-check-cell {
  width: 36px;
  padding-left: 10px;
  padding-right: 4px;
  text-align: center;
  vertical-align: top;
}
.ntfhjs-table input[type="checkbox"] {
  width: 15px;
  height: 15px;
  accent-color: var(--dsw-alias-brand-primary, #2f76e8);
  cursor: pointer;
}
.ntfhjs-table input[type="checkbox"]:disabled { cursor: not-allowed; }
.ntfhjs-sort {
  font: inherit;
  font-weight: 600;
  color: inherit;
  border: none;
  background: none;
  padding: 0;
  margin: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.ntfhjs-sort:hover { color: var(--dsw-alias-label-primary, CanvasText); }
.ntfhjs-sort .ntfhjs-sort-icon { font-size: 10px; opacity: 0.55; }
.ntfhjs-sort[data-active="true"] .ntfhjs-sort-icon { opacity: 1; color: var(--dsw-alias-brand-primary, #2f76e8); }
@media (prefers-reduced-motion: no-preference) {
  .ntfhjs-btn { transition: border-color 120ms ease, filter 120ms ease; }
}
`
