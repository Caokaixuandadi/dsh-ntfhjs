/**
 * 07 工作流界面的局部样式。全部选择器以 ntf-wf 开头，避免污染 DSH 其他面板。
 * 颜色优先沿用 DSH 主题变量，固定强调色只用于状态语义与主要操作。
 */
export const WORKFLOW_STYLES = `
.ntf-wf,
.ntf-wf-dialog {
  --wf-text: var(--dsw-alias-label-primary, CanvasText);
  --wf-secondary: var(--dsw-alias-label-secondary, color-mix(in srgb, var(--wf-text) 68%, transparent));
  --wf-tertiary: var(--dsw-alias-label-tertiary, color-mix(in srgb, var(--wf-text) 52%, transparent));
  --wf-surface: var(--dsw-alias-bg-layer-1, Canvas);
  --wf-border: var(--dsw-alias-border-tertiary, color-mix(in srgb, var(--wf-text) 16%, transparent));
  --wf-blue: #1769c2;
  --wf-blue-ink: color-mix(in srgb, #1769c2 68%, var(--wf-text));
  --wf-blue-soft: color-mix(in srgb, #1769c2 11%, transparent);
  --wf-blue-border: color-mix(in srgb, #1769c2 31%, transparent);
  --wf-good: #15803d;
  --wf-good-ink: color-mix(in srgb, #16a34a 64%, var(--wf-text));
  --wf-good-soft: color-mix(in srgb, #22c55e 13%, transparent);
  --wf-good-border: color-mix(in srgb, #22c55e 32%, transparent);
  --wf-warn-ink: color-mix(in srgb, #d97706 66%, var(--wf-text));
  --wf-warn-soft: color-mix(in srgb, #f59e0b 14%, transparent);
  --wf-warn-border: color-mix(in srgb, #f59e0b 36%, transparent);
  --wf-bad-ink: color-mix(in srgb, #dc2626 66%, var(--wf-text));
  --wf-bad-soft: color-mix(in srgb, #ef4444 12%, transparent);
  --wf-bad-border: color-mix(in srgb, #ef4444 32%, transparent);
  --wf-shadow: 0 18px 45px -34px rgba(15, 35, 65, .42), 0 2px 5px -4px rgba(15, 35, 65, .18);
  color: var(--wf-text);
}

.ntf-wf,
.ntf-wf *,
.ntf-wf *::before,
.ntf-wf *::after,
.ntf-wf-dialog,
.ntf-wf-dialog *,
.ntf-wf-dialog *::before,
.ntf-wf-dialog *::after {
  box-sizing: border-box;
}

.ntf-wf {
  container-type: inline-size;
  container-name: ntf-wf;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  padding: 2px 2px 26px;
  color: var(--wf-text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.55;
  text-align: left;
}

.ntf-wf button,
.ntf-wf textarea,
.ntf-wf-dialog button,
.ntf-wf-dialog textarea {
  font-family: inherit;
}

.ntf-wf-icon {
  display: inline-block;
  flex: 0 0 auto;
  vertical-align: middle;
}

.ntf-wf-visuallyHidden {
  position: absolute !important;
  width: 1px !important;
  height: 1px !important;
  padding: 0 !important;
  margin: -1px !important;
  overflow: hidden !important;
  clip: rect(0, 0, 0, 0) !important;
  white-space: nowrap !important;
  border: 0 !important;
}

.ntf-wf-eyebrow {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  color: var(--wf-secondary);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.5;
  letter-spacing: .06em;
}

.ntf-wf-eyebrowMark {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--wf-blue);
  box-shadow: 0 0 0 4px var(--wf-blue-soft);
}

.ntf-wf-card {
  background: var(--wf-surface);
  border: 1px solid var(--wf-border);
  border-radius: 18px;
  box-shadow: var(--wf-shadow);
}

/* ── 模拟数据提示 ─────────────────────────────────────────── */
.ntf-wf-mockBanner {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  padding: 11px 14px;
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border: 1px solid var(--wf-warn-border);
  border-radius: 12px;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.65;
}

.ntf-wf-mockBanner .ntf-wf-icon {
  margin-top: 2px;
}

/* ── 项目头部 ─────────────────────────────────────────────── */
.ntf-wf-hero {
  position: relative;
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 22px;
  overflow: hidden;
  padding: 24px 26px;
  border: 1px solid var(--wf-border);
  border-radius: 20px;
  background:
    radial-gradient(110% 170% at 100% 0%, var(--wf-blue-soft), transparent 58%),
    linear-gradient(135deg, color-mix(in srgb, var(--wf-blue) 6%, var(--wf-surface)), var(--wf-surface) 56%);
  box-shadow: var(--wf-shadow);
}

.ntf-wf-hero::after {
  content: "";
  position: absolute;
  top: -104px;
  right: -74px;
  width: 230px;
  height: 230px;
  border-radius: 50%;
  border: 34px solid color-mix(in srgb, var(--wf-blue) 6%, transparent);
  pointer-events: none;
}

.ntf-wf-heroMain,
.ntf-wf-heroSummary {
  position: relative;
  z-index: 1;
}

.ntf-wf-heroMain {
  flex: 1 1 320px;
  min-width: 0;
}

.ntf-wf-projectName {
  margin: 8px 0 8px;
  color: var(--wf-text);
  font-size: clamp(24px, 3.1vw, 32px);
  font-weight: 720;
  line-height: 1.28;
  letter-spacing: -.02em;
  overflow-wrap: anywhere;
}

.ntf-wf-directory {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  color: var(--wf-secondary);
  font-size: 12.5px;
  line-height: 1.65;
  min-width: 0;
}

.ntf-wf-directory .ntf-wf-icon {
  margin-top: 3px;
}

.ntf-wf-directory span {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.ntf-wf-heroSummary {
  display: flex;
  align-items: stretch;
  flex: 0 1 430px;
  min-width: min(100%, 370px);
  overflow: hidden;
  border: 1px solid var(--wf-border);
  border-radius: 15px;
  background: color-mix(in srgb, var(--wf-surface) 82%, transparent);
}

.ntf-wf-heroCurrent {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  padding: 14px 16px;
}

.ntf-wf-summaryLabel {
  color: var(--wf-tertiary);
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.5;
  letter-spacing: .06em;
}

.ntf-wf-heroStageLine {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 9px;
  min-width: 0;
}

.ntf-wf-heroOrdinal {
  display: inline-flex;
  padding: 2px 8px;
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border: 1px solid var(--wf-blue-border);
  border-radius: 7px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.55;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ntf-wf-heroStageTitle {
  color: var(--wf-text);
  font-size: 17px;
  font-weight: 720;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.ntf-wf-heroCount {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  align-items: flex-end;
  justify-content: center;
  gap: 2px;
  min-width: 108px;
  padding: 14px 18px;
  border-left: 1px solid var(--wf-border);
  background: color-mix(in srgb, var(--wf-blue) 4%, transparent);
}

.ntf-wf-heroCountValue {
  color: var(--wf-secondary);
  font-size: 14px;
  line-height: 1.2;
  white-space: nowrap;
}

.ntf-wf-heroCountValue strong {
  color: var(--wf-blue-ink);
  font-size: 31px;
  font-weight: 740;
  letter-spacing: -.03em;
}

.ntf-wf-heroCountLabel {
  color: var(--wf-secondary);
  font-size: 11.5px;
  line-height: 1.55;
  white-space: nowrap;
}

/* ── 状态标签 ─────────────────────────────────────────────── */
.ntf-wf-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 3px 9px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.55;
  white-space: normal;
  text-align: left;
}

.ntf-wf-status::before {
  content: "";
  display: block;
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: .9;
}

.ntf-wf-status--not_started {
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 5%, transparent);
  border-color: var(--wf-border);
}

.ntf-wf-status--in_progress {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border-color: var(--wf-blue-border);
}

.ntf-wf-status--waiting_user {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-status--completed {
  color: var(--wf-good-ink);
  background: var(--wf-good-soft);
  border-color: var(--wf-good-border);
}

.ntf-wf-status--blocked {
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
  border-color: var(--wf-bad-border);
}

/* ── 通用按钮 ─────────────────────────────────────────────── */
.ntf-wf-btnPrimary,
.ntf-wf-btnSecondary {
  appearance: none;
  -webkit-appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 42px;
  padding: 10px 18px;
  border: 1px solid transparent;
  border-radius: 11px;
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.4;
  text-align: center;
  cursor: pointer;
  transition: background-color .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease, transform .16s ease, filter .16s ease;
}

.ntf-wf-btnPrimary {
  color: #fff;
  background: linear-gradient(135deg, #125ea8 0%, #0f6e88 100%);
  border-color: rgba(255, 255, 255, .14);
  box-shadow: 0 7px 16px -9px rgba(12, 84, 150, .8);
}

.ntf-wf-btnPrimary:hover:not(:disabled) {
  filter: brightness(1.08);
  transform: translateY(-1px);
}

.ntf-wf-btnPrimary:active:not(:disabled) {
  transform: translateY(0);
  filter: brightness(.97);
}

.ntf-wf-btnSecondary {
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-surface) 88%, transparent);
  border-color: var(--wf-border);
}

.ntf-wf-btnSecondary:hover:not(:disabled) {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border-color: var(--wf-blue-border);
}

.ntf-wf-btnPrimary:focus-visible,
.ntf-wf-btnSecondary:focus-visible,
.ntf-wf-iconBtn:focus-visible,
.ntf-wf-closeLink:focus-visible,
.ntf-wf-step:focus-visible,
.ntf-wf-promptPre:focus-visible {
  outline: 3px solid color-mix(in srgb, #38bdf8 65%, transparent);
  outline-offset: 2px;
}

.ntf-wf-btnPrimary:disabled,
.ntf-wf-btnSecondary:disabled {
  opacity: .54;
  cursor: not-allowed;
  box-shadow: none;
  transform: none;
  filter: none;
}

.ntf-wf-btnSmall {
  min-height: 34px;
  padding: 7px 12px;
  border-radius: 9px;
  font-size: 12.5px;
}

.ntf-wf-btnSpinner {
  display: inline-block;
  flex: 0 0 auto;
  width: 15px;
  height: 15px;
  border: 2px solid rgba(255, 255, 255, .36);
  border-top-color: #fff;
  border-radius: 50%;
  animation: ntf-wf-spin .8s linear infinite;
}

.ntf-wf-btnSecondary .ntf-wf-btnSpinner {
  border-color: color-mix(in srgb, var(--wf-text) 22%, transparent);
  border-top-color: var(--wf-blue);
}

.ntf-wf-spinner {
  display: inline-block;
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  border: 2px solid color-mix(in srgb, var(--wf-blue) 22%, transparent);
  border-top-color: var(--wf-blue);
  border-radius: 50%;
  animation: ntf-wf-spin .8s linear infinite;
}

/* ── 推荐提示词主卡片 ─────────────────────────────────────── */
.ntf-wf-promptCard {
  position: relative;
  overflow: hidden;
  padding: 23px 24px;
  border-color: var(--wf-blue-border);
  box-shadow: 0 24px 55px -38px rgba(21, 103, 190, .62), var(--wf-shadow);
}

.ntf-wf-promptCard::before {
  content: "";
  position: absolute;
  inset: 0 0 auto 0;
  z-index: 0;
  height: 3px;
  background: linear-gradient(90deg, #1769c2 0%, #1594b6 58%, #7dd3fc 100%);
}

.ntf-wf-promptCard::after {
  content: "";
  position: absolute;
  top: -104px;
  right: -70px;
  z-index: 0;
  width: 210px;
  height: 210px;
  border-radius: 50%;
  background: radial-gradient(circle, var(--wf-blue-soft), transparent 70%);
  pointer-events: none;
}

.ntf-wf-promptCard > * {
  position: relative;
  z-index: 1;
}

.ntf-wf-promptHeading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px 16px;
}

.ntf-wf-promptHeadingText {
  flex: 1 1 290px;
  min-width: 0;
}

.ntf-wf-promptKicker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  color: var(--wf-blue-ink);
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.6;
  letter-spacing: .015em;
}

.ntf-wf-stageRange {
  display: inline-flex;
  padding: 2px 8px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 4%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.55;
  letter-spacing: 0;
  white-space: nowrap;
}

.ntf-wf-promptTitle {
  margin: 7px 0 6px;
  color: var(--wf-text);
  font-size: clamp(20px, 2.6vw, 24px);
  font-weight: 730;
  line-height: 1.36;
  letter-spacing: -.012em;
  overflow-wrap: anywhere;
}

.ntf-wf-promptApplicability {
  max-width: 74ch;
  margin: 0;
  color: var(--wf-secondary);
  font-size: 13px;
  line-height: 1.72;
}

.ntf-wf-promptContext {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 14px;
  padding: 9px 11px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 4%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 11px;
  font-size: 12.5px;
  line-height: 1.68;
}

.ntf-wf-promptContext--in_progress {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border-color: var(--wf-blue-border);
}

.ntf-wf-promptContext--waiting_user {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-promptContext--blocked {
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
  border-color: var(--wf-bad-border);
}

.ntf-wf-promptContextLabel {
  flex: 0 0 auto;
  font-weight: 700;
  white-space: nowrap;
}

.ntf-wf-promptContextText {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.ntf-wf-promptBody {
  margin-top: 17px;
}

.ntf-wf-bodyLabelRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 7px;
  color: var(--wf-secondary);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.6;
  letter-spacing: .035em;
}

.ntf-wf-plainTag {
  color: var(--wf-tertiary);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .03em;
}

.ntf-wf-promptPre {
  max-height: 360px;
  margin: 0;
  padding: 16px 18px;
  overflow: auto;
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-blue) 3.5%, var(--wf-surface));
  border: 1px solid var(--wf-border);
  border-radius: 13px;
  font-family: ui-monospace, "Cascadia Code", "Microsoft YaHei UI", "PingFang SC", Consolas, monospace;
  font-size: 13.5px;
  line-height: 1.88;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  tab-size: 2;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb, var(--wf-text) 25%, transparent) transparent;
}

.ntf-wf-promptFooter {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  margin-top: 14px;
}

.ntf-wf-promptFooter--compact {
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  margin-top: 11px;
}

.ntf-wf-promptFooter--compact .ntf-wf-btnSecondary {
  align-self: flex-start;
  min-height: 36px;
  padding: 7px 12px;
  border-radius: 9px;
  font-size: 12.5px;
}

.ntf-wf-copyFeedback {
  flex: 1 1 230px;
  min-width: 0;
  color: var(--wf-secondary);
  font-size: 12.5px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ntf-wf-copySuccess,
.ntf-wf-copyError {
  display: inline-flex;
  align-items: flex-start;
  gap: 6px;
  font-weight: 650;
}

.ntf-wf-copySuccess {
  color: var(--wf-good-ink);
}

.ntf-wf-copyError {
  color: var(--wf-bad-ink);
}

.ntf-wf-copySuccess .ntf-wf-icon,
.ntf-wf-copyError .ntf-wf-icon {
  margin-top: 3px;
}

/* ── 提示词读取中 / 无正文 ────────────────────────────────── */
.ntf-wf-promptState {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-top: 16px;
  padding: 15px 16px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 3.5%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 12px;
  font-size: 13px;
  line-height: 1.72;
}

.ntf-wf-promptState--compact {
  margin-top: 0;
  padding: 12px;
}

.ntf-wf-promptState > div {
  min-width: 0;
}

.ntf-wf-promptState .ntf-wf-spinner {
  margin-top: 2px;
  width: 18px;
  height: 18px;
}

.ntf-wf-promptStateIcon {
  display: inline-flex;
  flex: 0 0 auto;
  margin-top: 2px;
  color: var(--wf-warn-ink);
}

.ntf-wf-promptStateTitle {
  margin: 0;
  color: var(--wf-text);
  font-weight: 700;
  overflow-wrap: anywhere;
}

.ntf-wf-promptStateMessage {
  margin: 4px 0 0;
  color: var(--wf-secondary);
  overflow-wrap: anywhere;
}

.ntf-wf-promptState .ntf-wf-btnSecondary {
  margin-top: 10px;
}

/* ── 已完成收尾提示 ───────────────────────────────────────── */
.ntf-wf-finished {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 23px 25px;
  border-color: var(--wf-good-border);
  background:
    radial-gradient(100% 150% at 100% 0%, var(--wf-good-soft), transparent 56%),
    var(--wf-surface);
}

.ntf-wf-finishedIcon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 48px;
  height: 48px;
  color: #fff;
  background: linear-gradient(145deg, #16a34a, #0f766e);
  border-radius: 15px;
  box-shadow: 0 8px 18px -9px rgba(15, 118, 110, .7);
}

.ntf-wf-finished .ntf-wf-eyebrow {
  color: var(--wf-good-ink);
}

.ntf-wf-finishedTitle {
  margin: 3px 0 5px;
  color: var(--wf-text);
  font-size: 22px;
  font-weight: 720;
  line-height: 1.4;
}

.ntf-wf-finishedText {
  margin: 0;
  color: var(--wf-secondary);
  font-size: 13.5px;
  line-height: 1.75;
}

/* ── 人工确认入口 ─────────────────────────────────────────── */
.ntf-wf-manualCard {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 16px 20px;
  background: color-mix(in srgb, var(--wf-surface) 86%, transparent);
  border-style: dashed;
  border-radius: 16px;
  box-shadow: none;
}

.ntf-wf-manualIcon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 39px;
  height: 39px;
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border: 1px solid var(--wf-blue-border);
  border-radius: 12px;
}

.ntf-wf-manualText {
  flex: 1 1 auto;
  min-width: 0;
}

.ntf-wf-manualTitle {
  margin: 0;
  color: var(--wf-text);
  font-size: 14.5px;
  font-weight: 700;
  line-height: 1.5;
}

.ntf-wf-manualDesc {
  margin: 4px 0 0;
  color: var(--wf-secondary);
  font-size: 12.5px;
  line-height: 1.7;
}

.ntf-wf-manualWarn {
  margin: 6px 0 0;
  color: var(--wf-bad-ink);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.65;
}

.ntf-wf-manualButton {
  flex: 0 0 auto;
  min-height: 40px;
  padding: 9px 15px;
  border-radius: 10px;
  font-size: 13px;
}

/* ── 八阶段进度 ───────────────────────────────────────────── */
.ntf-wf-stepsCard {
  padding: 20px 22px 22px;
}

.ntf-wf-panelHead {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 6px 20px;
  margin-bottom: 14px;
}

.ntf-wf-panelTitle {
  margin: 3px 0 0;
  color: var(--wf-text);
  font-size: 18px;
  font-weight: 720;
  line-height: 1.4;
}

.ntf-wf-panelHint {
  color: var(--wf-secondary);
  font-size: 12px;
  line-height: 1.65;
}

.ntf-wf-steps {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ntf-wf-stepItem {
  display: flex;
  min-width: 0;
}

.ntf-wf-step {
  appearance: none;
  -webkit-appearance: none;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: stretch;
  gap: 7px;
  width: 100%;
  min-width: 0;
  min-height: 100%;
  margin: 0;
  padding: 12px 14px;
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-surface) 86%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 13px;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
  transition: background-color .16s ease, border-color .16s ease, box-shadow .16s ease, transform .16s ease;
}

.ntf-wf-step:not(.ntf-wf-step--current):hover {
  background: color-mix(in srgb, var(--wf-blue) 4%, var(--wf-surface));
  border-color: var(--wf-blue-border);
  box-shadow: 0 8px 18px -16px rgba(23, 105, 194, .5);
  transform: translateY(-1px);
}

.ntf-wf-step--expanded {
  background: color-mix(in srgb, var(--wf-blue) 5%, var(--wf-surface));
  border-color: var(--wf-blue-border);
}

.ntf-wf-step--current {
  background: linear-gradient(135deg, color-mix(in srgb, var(--wf-blue) 10%, var(--wf-surface)), var(--wf-surface));
  border-color: color-mix(in srgb, var(--wf-blue) 52%, var(--wf-border));
  box-shadow: inset 3px 0 0 var(--wf-blue), 0 8px 20px -18px rgba(23, 105, 194, .55);
  cursor: default;
}

.ntf-wf-stepHead {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px 8px;
  width: 100%;
}

.ntf-wf-stepLead {
  display: flex;
  flex: 1 1 140px;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.ntf-wf-stepNumber {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 29px;
  height: 29px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 5%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 9px;
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: .01em;
  font-variant-numeric: tabular-nums;
}

.ntf-wf-step[data-status="completed"] .ntf-wf-stepNumber {
  color: var(--wf-good-ink);
  background: var(--wf-good-soft);
  border-color: var(--wf-good-border);
}

.ntf-wf-step[data-status="waiting_user"] .ntf-wf-stepNumber {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-step[data-status="blocked"] .ntf-wf-stepNumber {
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
  border-color: var(--wf-bad-border);
}

.ntf-wf-step[data-status="in_progress"] .ntf-wf-stepNumber {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border-color: var(--wf-blue-border);
}

.ntf-wf-step--current .ntf-wf-stepNumber {
  color: #fff;
  background: linear-gradient(145deg, #1a73c9, #12569a);
  border-color: transparent;
  box-shadow: 0 4px 10px -5px rgba(23, 105, 194, .8);
}

.ntf-wf-stepTitle {
  min-width: 0;
  color: var(--wf-text);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.55;
  overflow-wrap: anywhere;
}

.ntf-wf-step--current .ntf-wf-stepTitle {
  font-size: 14.5px;
}

.ntf-wf-stepHead .ntf-wf-status {
  flex: 0 0 auto;
}

.ntf-wf-stepMeta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  min-width: 0;
}

.ntf-wf-currentTag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border: 1px solid var(--wf-blue-border);
  border-radius: 7px;
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.55;
}

.ntf-wf-evidence {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 7px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 4%, transparent);
  border: 1px solid transparent;
  border-radius: 7px;
  font-size: 11.5px;
  font-weight: 650;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.ntf-wf-evidence--verified {
  color: var(--wf-good-ink);
  background: var(--wf-good-soft);
  border-color: var(--wf-good-border);
}

.ntf-wf-evidence--manual {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border-color: var(--wf-blue-border);
}

.ntf-wf-evidence--partial,
.ntf-wf-evidence--unverified {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-stepAction {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
  color: var(--wf-secondary);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.6;
  white-space: nowrap;
}

.ntf-wf-step:not(.ntf-wf-step--current):hover .ntf-wf-stepAction {
  color: var(--wf-blue-ink);
}

.ntf-wf-chevron {
  display: inline-flex;
  transition: transform .18s ease;
}

.ntf-wf-chevron--open {
  transform: rotate(180deg);
}

.ntf-wf-reason {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
  padding: 7px 9px;
  border: 1px solid transparent;
  border-radius: 9px;
  font-size: 12px;
  line-height: 1.68;
}

.ntf-wf-reason--waiting_user {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-reason--blocked {
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
  border-color: var(--wf-bad-border);
}

.ntf-wf-reasonLabel {
  flex: 0 0 auto;
  font-weight: 700;
  white-space: nowrap;
}

.ntf-wf-reasonText {
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ntf-wf-stepNote {
  color: var(--wf-secondary);
  font-size: 12px;
  line-height: 1.68;
  overflow-wrap: anywhere;
}

/* ── 展开的非当前阶段详情 ─────────────────────────────────── */
.ntf-wf-stageDetail {
  margin-top: 14px;
  padding: 16px 18px 18px;
  background: linear-gradient(150deg, color-mix(in srgb, var(--wf-blue) 5.5%, var(--wf-surface)), var(--wf-surface) 58%);
  border: 1px solid var(--wf-blue-border);
  border-radius: 15px;
  animation: ntf-wf-detailIn .18s ease-out;
}

.ntf-wf-detailTop {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.ntf-wf-detailKicker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 8px;
  color: var(--wf-secondary);
  font-size: 12px;
  font-weight: 650;
  line-height: 1.6;
  letter-spacing: .01em;
}

.ntf-wf-notCurrentTag {
  display: inline-flex;
  padding: 1px 7px;
  color: var(--wf-tertiary);
  background: color-mix(in srgb, var(--wf-text) 3%, transparent);
  border: 1px dashed var(--wf-border);
  border-radius: 6px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.6;
}

.ntf-wf-detailTitle {
  margin: 5px 0 0;
  color: var(--wf-text);
  font-size: 17px;
  font-weight: 720;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.ntf-wf-closeLink {
  appearance: none;
  -webkit-appearance: none;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 5px 8px;
  color: var(--wf-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  cursor: pointer;
}

.ntf-wf-closeLink:hover {
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-text) 5%, transparent);
  border-color: var(--wf-border);
}

.ntf-wf-detailGrid {
  display: grid;
  grid-template-columns: minmax(0, .92fr) minmax(0, 1.1fr);
  gap: 16px;
  margin-top: 14px;
}

.ntf-wf-detailInfo {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.ntf-wf-blockLabel {
  margin-bottom: 6px;
  color: var(--wf-secondary);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.6;
  letter-spacing: .03em;
}

.ntf-wf-evidenceDetail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}

.ntf-wf-detailNote {
  margin: 0;
  color: var(--wf-secondary);
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.ntf-wf-detailNote--main {
  margin-top: 8px;
  color: var(--wf-text);
}

.ntf-wf-emptyText {
  margin: 0;
  color: var(--wf-tertiary);
  font-size: 12.5px;
  line-height: 1.7;
}

.ntf-wf-artifacts {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ntf-wf-artifact {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 5px 8px;
  min-width: 0;
  padding: 8px 10px;
  background: color-mix(in srgb, var(--wf-surface) 66%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 10px;
}

.ntf-wf-artifactBadge {
  display: inline-flex;
  flex: 0 0 auto;
  padding: 1px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 650;
  line-height: 1.6;
}

.ntf-wf-artifactBadge--verified {
  color: var(--wf-good-ink);
  background: var(--wf-good-soft);
  border-color: var(--wf-good-border);
}

.ntf-wf-artifactBadge--unverified {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
  border-color: var(--wf-warn-border);
}

.ntf-wf-artifactLabel {
  min-width: 0;
  color: var(--wf-text);
  font-size: 12.5px;
  font-weight: 650;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ntf-wf-artifactPath {
  flex-basis: 100%;
  min-width: 0;
  color: var(--wf-secondary);
  font-family: ui-monospace, Consolas, "Cascadia Code", monospace;
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.ntf-wf-promptPanel {
  min-width: 0;
  padding: 14px;
  background: color-mix(in srgb, var(--wf-surface) 64%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 14px;
}

.ntf-wf-promptPanelHead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 5px 10px;
  margin-bottom: 10px;
}

.ntf-wf-promptPanelTitle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--wf-text);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.6;
}

.ntf-wf-promptPanelHint {
  color: var(--wf-tertiary);
  font-size: 11.5px;
  line-height: 1.6;
}

.ntf-wf-promptPanel .ntf-wf-promptBody {
  margin-top: 0;
}

.ntf-wf-promptPanel .ntf-wf-promptPre {
  max-height: 255px;
  padding: 12px 13px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 1.82;
}

/* ── 加载 / 失败 / 异常状态 ───────────────────────────────── */
.ntf-wf-stateCard {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 24px 26px;
}

.ntf-wf-stateIcon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 13px;
}

.ntf-wf-stateIcon--loading {
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
}

.ntf-wf-stateIcon--error {
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
}

.ntf-wf-stateIcon--notice {
  color: var(--wf-warn-ink);
  background: var(--wf-warn-soft);
}

.ntf-wf-stateCopy {
  flex: 1 1 auto;
  min-width: 0;
}

.ntf-wf-stateTitle {
  margin: 0;
  color: var(--wf-text);
  font-size: 19px;
  font-weight: 720;
  line-height: 1.42;
  overflow-wrap: anywhere;
}

.ntf-wf-stateProject {
  margin: 6px 0 0;
  color: var(--wf-text);
  font-size: 13px;
  font-weight: 650;
  line-height: 1.65;
  overflow-wrap: anywhere;
}

.ntf-wf-stateMessage {
  max-width: 72ch;
  margin: 6px 0 0;
  color: var(--wf-secondary);
  font-size: 13.5px;
  line-height: 1.78;
  overflow-wrap: anywhere;
}

.ntf-wf-stateActions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}

/* ── 人工确认对话框 ───────────────────────────────────────── */
.ntf-wf-modalOverlay {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(5, 14, 28, .62);
  backdrop-filter: blur(4px);
  animation: ntf-wf-fadeIn .16s ease-out;
  overscroll-behavior: contain;
}

.ntf-wf-dialog {
  position: relative;
  width: min(590px, 100%);
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: 24px 24px 20px;
  color: var(--wf-text);
  background: var(--wf-surface);
  border: 1px solid var(--wf-border);
  border-radius: 20px;
  outline: none;
  box-shadow: 0 32px 90px -24px rgba(2, 6, 23, .68), 0 4px 12px -6px rgba(2, 6, 23, .25);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.55;
  text-align: left;
  animation: ntf-wf-modalIn .18s ease-out;
  scrollbar-width: thin;
}

.ntf-wf-dialogTop {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.ntf-wf-dialogIcon {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 43px;
  height: 43px;
  color: var(--wf-blue-ink);
  background: var(--wf-blue-soft);
  border: 1px solid var(--wf-blue-border);
  border-radius: 12px;
}

.ntf-wf-dialogTopText {
  flex: 1 1 auto;
  min-width: 0;
}

.ntf-wf-dialogTitle {
  margin: 2px 0 0;
  color: var(--wf-text);
  font-size: 21px;
  font-weight: 720;
  line-height: 1.4;
  letter-spacing: -.01em;
  overflow-wrap: anywhere;
}

.ntf-wf-iconBtn {
  appearance: none;
  -webkit-appearance: none;
  display: inline-grid;
  flex: 0 0 auto;
  place-items: center;
  width: 34px;
  height: 34px;
  margin: -2px -4px 0 auto;
  padding: 0;
  color: var(--wf-secondary);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 9px;
  cursor: pointer;
}

.ntf-wf-iconBtn:hover:not(:disabled) {
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-text) 6%, transparent);
  border-color: var(--wf-border);
}

.ntf-wf-iconBtn:disabled {
  opacity: .45;
  cursor: not-allowed;
}

.ntf-wf-dialogStage {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 18px;
  padding: 11px 13px;
  background: var(--wf-blue-soft);
  border: 1px solid var(--wf-blue-border);
  border-radius: 12px;
}

.ntf-wf-dialogOrdinal {
  display: inline-grid;
  flex: 0 0 auto;
  place-items: center;
  width: 37px;
  height: 37px;
  color: #fff;
  background: linear-gradient(145deg, #1a73c9, #12569a);
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.ntf-wf-dialogStageLabel {
  color: var(--wf-secondary);
  font-size: 11.5px;
  line-height: 1.6;
}

.ntf-wf-dialogStageTitle {
  margin-top: 1px;
  color: var(--wf-text);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.ntf-wf-dialogLead {
  margin: 15px 0 0;
  color: var(--wf-text);
  font-size: 13.5px;
  line-height: 1.75;
}

.ntf-wf-dialogInfo {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-top: 10px;
  padding: 11px 12px;
  color: var(--wf-secondary);
  background: color-mix(in srgb, var(--wf-text) 4%, transparent);
  border: 1px solid var(--wf-border);
  border-radius: 11px;
  font-size: 12.5px;
  line-height: 1.72;
}

.ntf-wf-dialogInfo .ntf-wf-icon {
  margin-top: 2px;
  color: var(--wf-blue-ink);
}

.ntf-wf-dialogInfo p {
  min-width: 0;
  margin: 0;
}

.ntf-wf-dialogForm {
  margin-top: 15px;
}

.ntf-wf-check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  color: var(--wf-text);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.65;
  cursor: pointer;
}

.ntf-wf-check input {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  margin: 3px 0 0;
  accent-color: #1769c2;
  cursor: pointer;
}

.ntf-wf-check--disabled {
  cursor: progress;
  opacity: .8;
}

.ntf-wf-check input:focus-visible {
  outline: 3px solid color-mix(in srgb, #38bdf8 65%, transparent);
  outline-offset: 2px;
}

.ntf-wf-fieldLabel {
  display: block;
  margin-top: 14px;
  color: var(--wf-text);
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.6;
}

.ntf-wf-optional {
  margin-left: 4px;
  color: var(--wf-tertiary);
  font-size: 11px;
  font-weight: 500;
}

.ntf-wf-textarea {
  display: block;
  width: 100%;
  min-height: 88px;
  margin-top: 6px;
  padding: 10px 12px;
  resize: vertical;
  color: var(--wf-text);
  background: color-mix(in srgb, var(--wf-text) 3%, var(--wf-surface));
  border: 1px solid var(--wf-border);
  border-radius: 11px;
  outline: none;
  font-family: inherit;
  font-size: 13.5px;
  line-height: 1.72;
  transition: border-color .16s ease, box-shadow .16s ease;
}

.ntf-wf-textarea::placeholder {
  color: var(--wf-tertiary);
  opacity: 1;
}

.ntf-wf-textarea:focus {
  border-color: var(--wf-blue);
  box-shadow: 0 0 0 3px var(--wf-blue-soft);
}

.ntf-wf-textarea:focus-visible {
  outline: 2px solid transparent;
}

.ntf-wf-textarea:disabled {
  opacity: .66;
  cursor: progress;
}

.ntf-wf-fieldHint {
  margin: 5px 0 0;
  color: var(--wf-tertiary);
  font-size: 11.5px;
  line-height: 1.65;
}

.ntf-wf-dialogError {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  color: var(--wf-bad-ink);
  background: var(--wf-bad-soft);
  border: 1px solid var(--wf-bad-border);
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}

.ntf-wf-dialogError .ntf-wf-icon {
  margin-top: 2px;
}

.ntf-wf-dialogActions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 18px;
}

/* ── 容器自适应 ───────────────────────────────────────────── */
@container ntf-wf (min-width: 900px) {
  .ntf-wf-steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container ntf-wf (max-width: 900px) {
  .ntf-wf-hero {
    flex-direction: column;
    gap: 16px;
  }

  /* 纵向排列时 flex-basis 会变成高度基准，不能沿用桌面端的 320px 宽度基准。 */
  .ntf-wf-heroMain {
    flex: 0 0 auto;
  }

  .ntf-wf-heroSummary {
    flex: 0 0 auto;
    width: 100%;
    max-width: none;
    min-width: 0;
  }

  .ntf-wf-detailGrid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@container ntf-wf (max-width: 640px) {
  .ntf-wf-hero {
    padding: 20px 18px;
  }

  .ntf-wf-promptCard {
    padding: 20px 17px;
  }

  .ntf-wf-stepsCard {
    padding: 18px 15px 18px;
  }

  .ntf-wf-stageDetail {
    padding: 15px 13px;
  }

  .ntf-wf-manualCard {
    flex-wrap: wrap;
    align-items: flex-start;
    padding: 15px 16px;
  }

  .ntf-wf-manualButton {
    flex: 1 1 100%;
  }

  .ntf-wf-promptFooter--current {
    flex-direction: column;
    align-items: stretch;
  }

  /* 同上：复制反馈改为纵向排列后按内容取高，不保留桌面端的 230px 横向基准。 */
  .ntf-wf-promptFooter--current .ntf-wf-copyFeedback {
    flex: 0 0 auto;
  }

  .ntf-wf-promptFooter--current .ntf-wf-btnPrimary {
    width: 100%;
  }

  .ntf-wf-stateCard {
    padding: 20px 18px;
  }
}

@container ntf-wf (max-width: 470px) {
  .ntf-wf-heroSummary {
    flex-direction: column;
  }

  .ntf-wf-heroCount {
    flex-direction: row;
    align-items: baseline;
    justify-content: flex-start;
    gap: 8px;
    min-width: 0;
    padding: 9px 15px;
    border-top: 1px solid var(--wf-border);
    border-left: 0;
  }

  .ntf-wf-heroCountValue strong {
    font-size: 23px;
  }

  .ntf-wf-heroStageTitle {
    font-size: 15.5px;
  }

  .ntf-wf-finished {
    padding: 18px 16px;
  }

  .ntf-wf-stateCard {
    gap: 12px;
  }
}

@keyframes ntf-wf-spin {
  to { transform: rotate(360deg); }
}

@keyframes ntf-wf-detailIn {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: translateY(0); }
}

@keyframes ntf-wf-fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes ntf-wf-modalIn {
  from { opacity: 0; transform: translateY(6px) scale(.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

@media (max-width: 520px) {
  .ntf-wf-modalOverlay {
    align-items: flex-end;
    padding: 10px;
  }

  .ntf-wf-dialog {
    width: 100%;
    max-height: calc(100dvh - 20px);
    padding: 20px 17px 17px;
    border-radius: 18px;
  }

  .ntf-wf-dialogActions > button {
    flex: 1 1 auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ntf-wf *,
  .ntf-wf *::before,
  .ntf-wf *::after,
  .ntf-wf-dialog,
  .ntf-wf-dialog * {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
`;
