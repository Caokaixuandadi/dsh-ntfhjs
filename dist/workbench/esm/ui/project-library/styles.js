/**
 * 06 项目库的样式（随模块一起注入一个 <style>，09 无需再引 CSS 文件）。
 * 颜色全部来自 DSH 主题变量（--dsw-alias-*）+ 会随 CanvasText / label-primary 自适应的派生态，
 * 因此浅色、深色主题下文字都可读；布局在 320px 宽的容器内也不会横向溢出。
 */
export const PROJECT_LIBRARY_CSS = `
.ntfhjs-pl {
  --pl-accent: var(--dsw-alias-brand-primary, #2f76e8);
  --pl-teal: #159a9c;
  --pl-text: var(--dsw-alias-label-primary, CanvasText);
  --pl-text-2: var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent));
  --pl-text-3: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 55%, transparent));
  --pl-surface: var(--dsw-alias-bg-layer-1, color-mix(in srgb, CanvasText 2%, transparent));
  --pl-surface-2: var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent));
  --pl-border: var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  --pl-border-strong: color-mix(in srgb, var(--pl-text) 24%, transparent);
  --pl-accent-soft: color-mix(in srgb, var(--pl-accent) 12%, transparent);
  --pl-accent-line: color-mix(in srgb, var(--pl-accent) 34%, transparent);
  --pl-danger: color-mix(in srgb, #d94a4a 58%, var(--pl-text));
  --pl-warn: color-mix(in srgb, #e08a1a 62%, var(--pl-text));
  --pl-success: color-mix(in srgb, #12a06a 62%, var(--pl-text));
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  color: var(--pl-text);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.55;
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
.ntfhjs-pl *,
.ntfhjs-pl *::before,
.ntfhjs-pl *::after { box-sizing: border-box; }
.ntfhjs-pl :where(h1, h2, h3, p, ul, ol) { margin: 0; }
.ntfhjs-pl :where(ul, ol) { list-style: none; padding: 0; }
.ntfhjs-pl :where(button, input) { font: inherit; }
.ntfhjs-pl :where(button) { color: inherit; }

.ntfhjs-pl-shell {
  display: flex;
  flex-direction: column;
  gap: 22px;
  width: 100%;
  max-width: 1180px;
  min-width: 0;
  margin: 0 auto;
  padding: clamp(20px, 3vw, 36px) clamp(16px, 3vw, 36px) 44px;
}

/* ---------- 页头 ---------- */
.ntfhjs-pl-hero {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px 24px;
  padding: clamp(20px, 3vw, 32px);
  padding-left: clamp(24px, 3.4vw, 38px);
  border-radius: 22px;
  border: 1px solid var(--pl-border);
  background:
    radial-gradient(120% 150% at 100% 0%, var(--pl-accent-soft) 0%, transparent 58%),
    linear-gradient(135deg, var(--pl-surface) 0%, var(--pl-surface-2) 100%);
  overflow: hidden;
}
.ntfhjs-pl-hero::before {
  content: "";
  position: absolute;
  inset: 0 auto 0 0;
  width: 4px;
  background: linear-gradient(180deg, var(--pl-accent), var(--pl-teal));
}
.ntfhjs-pl-hero-copy {
  flex: 1 1 360px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.ntfhjs-pl-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 650;
  letter-spacing: 0.08em;
  color: var(--pl-accent);
}
.ntfhjs-pl-eyebrow-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  box-shadow: 0 0 0 4px var(--pl-accent-soft);
}
.ntfhjs-pl-title {
  font-size: clamp(28px, 3.6vw, 38px);
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--pl-text);
}
.ntfhjs-pl-lede {
  max-width: 640px;
  font-size: 14px;
  line-height: 1.75;
  color: var(--pl-text-2);
  overflow-wrap: anywhere;
}
.ntfhjs-pl-hero-action {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  max-width: 100%;
}
.ntfhjs-pl-hero-note {
  padding-left: 4px;
  font-size: 12px;
  color: var(--pl-text-3);
}

/* ---------- 按钮 ---------- */
.ntfhjs-pl .ntfhjs-pl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 18px;
  border-radius: 12px;
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 150ms ease, border-color 150ms ease, box-shadow 160ms ease, transform 120ms ease, filter 150ms ease;
}
.ntfhjs-pl .ntfhjs-pl-btn svg { flex: none; width: 17px; height: 17px; }
.ntfhjs-pl .ntfhjs-pl-btn:focus-visible { outline: 2px solid var(--pl-accent); outline-offset: 2px; }
.ntfhjs-pl .ntfhjs-pl-btn:active:not(:disabled) { transform: translateY(1px); }
.ntfhjs-pl .ntfhjs-pl-btn:disabled { cursor: not-allowed; opacity: 0.66; }
.ntfhjs-pl .ntfhjs-pl-btn--primary {
  color: #fff;
  background: linear-gradient(135deg, #2f7bf0 0%, #1d9aa1 100%);
  box-shadow: 0 8px 18px -8px rgba(35, 110, 230, 0.62), inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.ntfhjs-pl .ntfhjs-pl-btn--primary:hover:not(:disabled) {
  box-shadow: 0 11px 24px -9px rgba(35, 110, 230, 0.74), inset 0 1px 0 rgba(255, 255, 255, 0.2);
  filter: saturate(1.06);
}
.ntfhjs-pl .ntfhjs-pl-btn--ghost {
  color: var(--pl-text-2);
  background: transparent;
  border-color: var(--pl-border);
}
.ntfhjs-pl .ntfhjs-pl-btn--ghost:hover:not(:disabled) {
  color: var(--pl-text);
  background: var(--pl-surface-2);
  border-color: var(--pl-border-strong);
}
.ntfhjs-pl .ntfhjs-pl-btn--outline {
  color: var(--pl-text);
  background: var(--pl-surface);
  border-color: var(--pl-border-strong);
}
.ntfhjs-pl .ntfhjs-pl-btn--outline:hover:not(:disabled) { background: var(--pl-surface-2); }
.ntfhjs-pl .ntfhjs-pl-btn--hero,
.ntfhjs-pl .ntfhjs-pl-btn--lg {
  min-height: 46px;
  padding: 0 24px;
  border-radius: 14px;
  font-size: 15px;
}
.ntfhjs-pl .ntfhjs-pl-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: -4px -6px;
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--pl-accent);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
}
.ntfhjs-pl .ntfhjs-pl-link-btn:hover { text-decoration: underline; }
.ntfhjs-pl .ntfhjs-pl-link-btn:focus-visible { outline: 2px solid var(--pl-accent); outline-offset: 2px; }
.ntfhjs-pl .ntfhjs-pl-link-btn svg { width: 13px; height: 13px; flex: none; }
.ntfhjs-pl .ntfhjs-pl-open-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  padding: 7px 11px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--pl-accent);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, gap 140ms ease;
}
.ntfhjs-pl .ntfhjs-pl-open-btn:hover { gap: 8px; background: var(--pl-accent-soft); border-color: var(--pl-accent-line); }
.ntfhjs-pl .ntfhjs-pl-open-btn:focus-visible { outline: 2px solid var(--pl-accent); outline-offset: 2px; }
.ntfhjs-pl .ntfhjs-pl-open-btn svg { width: 15px; height: 15px; flex: none; }

/* ---------- mock 提示 ---------- */
.ntfhjs-pl-mock {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 16px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb, #e6a23c 42%, var(--pl-border));
  background: color-mix(in srgb, #e6a23c 11%, var(--pl-surface));
  color: var(--pl-warn);
}
.ntfhjs-pl-mock-icon { flex: none; display: inline-flex; margin-top: 2px; }
.ntfhjs-pl-mock-icon svg { width: 17px; height: 17px; }
.ntfhjs-pl-mock p {
  min-width: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--pl-text-2);
  overflow-wrap: anywhere;
}
.ntfhjs-pl-mock strong { margin-right: 8px; font-weight: 700; color: var(--pl-text); }

/* ---------- 内容区 / 列表 ---------- */
.ntfhjs-pl-content { min-width: 0; }
.ntfhjs-pl-list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-bottom: 14px;
  padding: 0 2px;
}
.ntfhjs-pl-list-title { font-size: 18px; font-weight: 700; letter-spacing: -0.01em; color: var(--pl-text); }
.ntfhjs-pl-count { font-size: 12px; color: var(--pl-text-3); font-variant-numeric: tabular-nums; }
.ntfhjs-pl-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr));
  gap: 18px;
  align-items: stretch;
}
.ntfhjs-pl-grid-item { display: flex; min-width: 0; }
.ntfhjs-pl-grid-item > * { flex: 1 1 auto; }

/* ---------- 项目卡片 ---------- */
.ntfhjs-pl-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  min-width: 0;
  padding: 20px;
  border-radius: 18px;
  border: 1px solid var(--pl-border);
  background: linear-gradient(180deg, var(--pl-surface-2) 0%, var(--pl-surface) 100%);
  box-shadow: 0 1px 2px rgba(15, 35, 70, 0.04), 0 10px 28px -22px rgba(25, 60, 120, 0.35);
  color: var(--pl-text);
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: border-color 160ms ease, box-shadow 180ms ease, transform 160ms ease;
}
.ntfhjs-pl-card:hover {
  border-color: var(--pl-accent-line);
  transform: translateY(-2px);
  box-shadow: 0 16px 34px -22px rgba(25, 60, 120, 0.5);
}
.ntfhjs-pl-card:focus-within { border-color: var(--pl-accent-line); }
.ntfhjs-pl-card-head { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
.ntfhjs-pl-tile {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 13px;
  border: 1px solid transparent;
}
.ntfhjs-pl-tile svg { width: 22px; height: 22px; }
.ntfhjs-pl-tone--blue {
  color: color-mix(in srgb, #3b82f6 68%, var(--pl-text));
  background: color-mix(in srgb, #3b82f6 12%, transparent);
  border-color: color-mix(in srgb, #3b82f6 24%, transparent);
}
.ntfhjs-pl-tone--teal {
  color: color-mix(in srgb, #14a39f 68%, var(--pl-text));
  background: color-mix(in srgb, #14b8b0 12%, transparent);
  border-color: color-mix(in srgb, #14b8b0 24%, transparent);
}
.ntfhjs-pl-tone--amber {
  color: color-mix(in srgb, #e59a1a 68%, var(--pl-text));
  background: color-mix(in srgb, #e59a1a 12%, transparent);
  border-color: color-mix(in srgb, #e59a1a 26%, transparent);
}
.ntfhjs-pl-tone--rose {
  color: color-mix(in srgb, #e0607a 66%, var(--pl-text));
  background: color-mix(in srgb, #e0607a 12%, transparent);
  border-color: color-mix(in srgb, #e0607a 24%, transparent);
}
.ntfhjs-pl-card-titles { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.ntfhjs-pl-card-name {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--pl-text);
  overflow-wrap: anywhere;
  word-break: break-word;
}
.ntfhjs-pl-dir { display: flex; align-items: flex-start; gap: 5px; min-width: 0; font-size: 12px; line-height: 1.55; color: var(--pl-text-3); }
.ntfhjs-pl-dir-icon { flex: none; width: 13px !important; height: 13px !important; margin-top: 2px; }
.ntfhjs-pl-dir-text {
  min-width: 0;
  font-family: ui-monospace, "Cascadia Mono", "SF Mono", Consolas, "Liberation Mono", monospace;
  overflow-wrap: anywhere;
  word-break: break-all;
}

/* ---------- 卡片内进度 ---------- */
.ntfhjs-pl-progress {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--pl-text) 7%, transparent);
  background: color-mix(in srgb, var(--pl-text) 4%, transparent);
}
.ntfhjs-pl-progress-loading { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 12px; color: var(--pl-text-3); }
.ntfhjs-pl-bar {
  position: relative;
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--pl-text) 10%, transparent);
  overflow: hidden;
}
.ntfhjs-pl-progress-loading .ntfhjs-pl-bar--pending {
  flex: none;
  width: 56px;
  height: 6px;
  background: color-mix(in srgb, var(--pl-text) 14%, transparent);
  animation: ntfhjs-pl-pulse 1.4s ease-in-out infinite;
}
.ntfhjs-pl-bar-fill {
  display: block;
  height: 100%;
  min-width: 0;
  border-radius: inherit;
  background: linear-gradient(90deg, #2f7bf0 0%, #1d9aa1 100%);
  transition: width 240ms ease;
}
.ntfhjs-pl-progress-top { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 2px 8px; }
.ntfhjs-pl-progress-caption { font-size: 12px; color: var(--pl-text-3); }
.ntfhjs-pl-progress-count { font-size: 12px; color: var(--pl-text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ntfhjs-pl-progress-count strong { font-size: 15px; font-weight: 700; color: var(--pl-text); }
.ntfhjs-pl-current {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 7px;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--pl-text-2);
  overflow-wrap: anywhere;
}
.ntfhjs-pl-current strong { color: var(--pl-text); font-weight: 600; }
.ntfhjs-pl-current--done { color: var(--pl-success); font-weight: 600; }
.ntfhjs-pl-dot { flex: none; width: 7px; height: 7px; border-radius: 999px; background: var(--pl-text-3); }
.ntfhjs-pl-dot--in_progress { background: var(--pl-accent); box-shadow: 0 0 0 3px var(--pl-accent-soft); }
.ntfhjs-pl-dot--waiting_user,
.ntfhjs-pl-dot--not_started { background: var(--pl-warn); }
.ntfhjs-pl-dot--not_started { background: var(--pl-text-3); box-shadow: none; }
.ntfhjs-pl-dot--blocked { background: var(--pl-danger); }
.ntfhjs-pl-dot--completed { background: var(--pl-success); }
.ntfhjs-pl-current--done .ntfhjs-pl-dot { background: var(--pl-success); }
.ntfhjs-pl-chip {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
}
.ntfhjs-pl-chip--warn,
.ntfhjs-pl-chip--waiting_user {
  color: var(--pl-warn);
  background: color-mix(in srgb, var(--pl-warn) 11%, transparent);
  border-color: color-mix(in srgb, var(--pl-warn) 28%, transparent);
}
.ntfhjs-pl-chip--in_progress { color: var(--pl-accent); background: var(--pl-accent-soft); border-color: var(--pl-accent-line); }
.ntfhjs-pl-chip--blocked { color: var(--pl-danger); background: color-mix(in srgb, var(--pl-danger) 11%, transparent); border-color: color-mix(in srgb, var(--pl-danger) 28%, transparent); }
.ntfhjs-pl-chip--not_started { color: var(--pl-text-2); background: var(--pl-surface-2); border-color: var(--pl-border); }
.ntfhjs-pl-chip--completed { color: var(--pl-success); background: color-mix(in srgb, var(--pl-success) 11%, transparent); border-color: color-mix(in srgb, var(--pl-success) 28%, transparent); }
.ntfhjs-pl-progress-error { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ntfhjs-pl-progress-error-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 8px; }
.ntfhjs-pl-progress-error-msg { font-size: 12px; line-height: 1.55; color: var(--pl-text-2); overflow-wrap: anywhere; }

.ntfhjs-pl-card-foot {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 10px;
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px dashed var(--pl-border);
}
.ntfhjs-pl-times { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 11.5px; line-height: 1.55; color: var(--pl-text-3); font-variant-numeric: tabular-nums; }
.ntfhjs-pl-times span { overflow-wrap: anywhere; }

/* ---------- 骨架 ---------- */
.ntfhjs-pl-skeleton {
  display: block;
  border-radius: 8px;
  background: color-mix(in srgb, var(--pl-text) 10%, transparent);
  animation: ntfhjs-pl-pulse 1.4s ease-in-out infinite;
}
.ntfhjs-pl-loading .ntfhjs-pl-list-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.ntfhjs-pl-skeleton--title { width: 128px; height: 22px; }
.ntfhjs-pl-skeleton--count { width: 76px; height: 14px; }
.ntfhjs-pl-skeleton--tile { flex: none; width: 44px; height: 44px; border-radius: 13px; }
.ntfhjs-pl-skeleton--name { width: min(70%, 190px); height: 18px; }
.ntfhjs-pl-skeleton--dir { width: 86%; height: 12px; }
.ntfhjs-pl-skeleton--bar { width: 100%; height: 32px; border-radius: 10px; }
.ntfhjs-pl-skeleton--meta { width: 62%; height: 14px; }
.ntfhjs-pl-card--skeleton { cursor: default; }
.ntfhjs-pl-card--skeleton:hover { transform: none; box-shadow: none; border-color: var(--pl-border); }

/* ---------- 空态 / 错误态 ---------- */
.ntfhjs-pl-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: clamp(28px, 5vw, 52px) clamp(16px, 3vw, 36px);
  border-radius: 20px;
  border: 1px solid var(--pl-border);
  background: linear-gradient(180deg, var(--pl-surface-2) 0%, var(--pl-surface) 100%);
  text-align: center;
  overflow-wrap: anywhere;
}
.ntfhjs-pl-state--error { border-color: color-mix(in srgb, var(--pl-danger) 32%, var(--pl-border)); }
.ntfhjs-pl-state-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: 20px;
  border: 1px solid transparent;
}
.ntfhjs-pl-state-icon svg { width: 30px; height: 30px; }
.ntfhjs-pl-state-icon--empty { color: var(--pl-accent); background: var(--pl-accent-soft); border-color: var(--pl-accent-line); }
.ntfhjs-pl-state-icon--error { color: var(--pl-danger); background: color-mix(in srgb, var(--pl-danger) 11%, transparent); border-color: color-mix(in srgb, var(--pl-danger) 26%, transparent); }
.ntfhjs-pl-state-alert { display: flex; flex-direction: column; align-items: center; gap: 8px; min-width: 0; }
.ntfhjs-pl-state-title { font-size: 20px; font-weight: 700; letter-spacing: -0.01em; line-height: 1.4; color: var(--pl-text); }
.ntfhjs-pl-state-text { max-width: 520px; font-size: 13.5px; line-height: 1.75; color: var(--pl-text-2); }
.ntfhjs-pl .ntfhjs-pl-empty-steps { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 2px 0 6px; }
.ntfhjs-pl-empty-steps li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid var(--pl-border);
  background: var(--pl-surface-2);
  font-size: 12px;
  line-height: 1.5;
  color: var(--pl-text-2);
}
.ntfhjs-pl-empty-steps li::before { content: ""; flex: none; width: 5px; height: 5px; border-radius: 999px; background: var(--pl-accent); }
.ntfhjs-pl-empty-note { max-width: 460px; font-size: 12px; line-height: 1.65; color: var(--pl-text-3); }
.ntfhjs-pl-error-code {
  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace;
  font-size: 11.5px;
  line-height: 1.5;
  letter-spacing: 0.02em;
  color: var(--pl-text-3);
  overflow-wrap: anywhere;
}

/* ---------- 新建弹窗 ---------- */
.ntfhjs-pl-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow-y: auto;
  background: color-mix(in srgb, #08172b 55%, transparent);
  animation: ntfhjs-pl-fade-in 140ms ease-out;
}
.ntfhjs-pl-dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: min(560px, 100%);
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  padding: clamp(20px, 3vw, 28px);
  border-radius: 22px;
  border: 1px solid var(--pl-border-strong);
  background: var(--dsw-alias-bg-base, Canvas);
  color: var(--pl-text);
  box-shadow: 0 30px 70px -20px rgba(5, 20, 45, 0.55), 0 2px 8px rgba(5, 20, 45, 0.12);
  animation: ntfhjs-pl-pop-in 160ms ease-out;
}
.ntfhjs-pl-dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.ntfhjs-pl-dialog-heading { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ntfhjs-pl-dialog-title { font-size: 21px; font-weight: 700; line-height: 1.35; letter-spacing: -0.01em; color: var(--pl-text); }
.ntfhjs-pl-dialog-desc { margin-top: -8px; font-size: 13px; line-height: 1.7; color: var(--pl-text-2); overflow-wrap: anywhere; }
.ntfhjs-pl .ntfhjs-pl-icon-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--pl-text-3);
  cursor: pointer;
}
.ntfhjs-pl .ntfhjs-pl-icon-btn:hover:not(:disabled) { color: var(--pl-text); background: var(--pl-surface-2); }
.ntfhjs-pl .ntfhjs-pl-icon-btn:focus-visible { outline: 2px solid var(--pl-accent); outline-offset: 2px; }
.ntfhjs-pl .ntfhjs-pl-icon-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.ntfhjs-pl .ntfhjs-pl-icon-btn svg { width: 18px; height: 18px; }
  .ntfhjs-pl-form { display: flex; flex-direction: column; gap: 15px; min-width: 0; }
  .ntfhjs-pl-dir-row { display: flex; align-items: stretch; gap: 8px; flex-wrap: wrap; min-width: 0; }
  .ntfhjs-pl-dir-row .ntfhjs-pl-input { flex: 1 1 260px; width: auto; min-width: 0; }
  .ntfhjs-pl .ntfhjs-pl-dir-pick { flex: none; min-height: 44px; white-space: nowrap; }
  .ntfhjs-pl-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.ntfhjs-pl-label { display: inline-flex; align-items: baseline; gap: 3px; font-size: 13px; font-weight: 650; line-height: 1.5; color: var(--pl-text); }
.ntfhjs-pl-req { color: var(--pl-danger); }
.ntfhjs-pl-input {
  width: 100%;
  height: 44px;
  padding: 0 13px;
  border-radius: 11px;
  border: 1px solid var(--pl-border-strong);
  background: var(--dsw-alias-bg-layer-1, color-mix(in srgb, CanvasText 2%, transparent));
  color: var(--pl-text);
  font-size: 14px;
  line-height: 1.4;
  outline: none;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.ntfhjs-pl-input::placeholder { color: var(--pl-text-3); opacity: 0.85; }
.ntfhjs-pl-input:hover:not(:disabled) { border-color: var(--pl-accent-line); }
.ntfhjs-pl-input:focus { border-color: var(--pl-accent); box-shadow: 0 0 0 3px var(--pl-accent-soft); }
.ntfhjs-pl-input[aria-invalid="true"] { border-color: var(--pl-danger); box-shadow: 0 0 0 3px color-mix(in srgb, var(--pl-danger) 12%, transparent); }
.ntfhjs-pl-input:disabled { opacity: 0.66; cursor: not-allowed; }
.ntfhjs-pl-hint { font-size: 12px; line-height: 1.65; color: var(--pl-text-3); overflow-wrap: anywhere; }
.ntfhjs-pl-field-error {
  display: flex;
  align-items: flex-start;
  font-size: 12.5px;
  font-weight: 550;
  line-height: 1.55;
  color: var(--pl-danger);
  overflow-wrap: anywhere;
}
.ntfhjs-pl-form-error {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 11px 13px;
  border-radius: 11px;
  border: 1px solid color-mix(in srgb, var(--pl-danger) 34%, transparent);
  background: color-mix(in srgb, var(--pl-danger) 9%, transparent);
  color: var(--pl-danger);
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.ntfhjs-pl-form-error strong { font-size: 12px; font-weight: 700; letter-spacing: 0.02em; }
.ntfhjs-pl-form-error .ntfhjs-pl-error-code { color: inherit; opacity: 0.8; }
.ntfhjs-pl-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 10px; padding-top: 4px; }
.ntfhjs-pl-dialog-actions .ntfhjs-pl-btn { min-width: 96px; }
.ntfhjs-pl-spinner {
  display: inline-block;
  flex: none;
  width: 15px;
  height: 15px;
  border-radius: 999px;
  border: 2px solid rgba(255, 255, 255, 0.42);
  border-top-color: #fff;
  animation: ntfhjs-pl-spin 700ms linear infinite;
}
.ntfhjs-pl-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@keyframes ntfhjs-pl-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.55; } }
@keyframes ntfhjs-pl-spin { to { transform: rotate(360deg); } }
@keyframes ntfhjs-pl-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes ntfhjs-pl-pop-in { from { opacity: 0; transform: translateY(8px) scale(0.985); } to { opacity: 1; transform: none; } }

/* ---------- 窄窗口 ---------- */
@media (max-width: 640px) {
  .ntfhjs-pl-shell { gap: 16px; padding: 16px 12px 32px; }
  .ntfhjs-pl-hero { gap: 16px; padding: 18px 16px 18px 22px; border-radius: 18px; }
  .ntfhjs-pl-hero-action { width: 100%; }
  .ntfhjs-pl .ntfhjs-pl-btn--hero { width: 100%; }
  .ntfhjs-pl-hero-note { padding-left: 2px; }
  .ntfhjs-pl-grid { gap: 14px; }
  .ntfhjs-pl-card { gap: 14px; padding: 16px; border-radius: 16px; }
  .ntfhjs-pl-card-foot { align-items: stretch; }
  .ntfhjs-pl .ntfhjs-pl-open-btn { width: 100%; justify-content: center; border-color: var(--pl-border); }
  .ntfhjs-pl-overlay { align-items: flex-end; padding: 12px; }
  .ntfhjs-pl-dialog { max-height: calc(100vh - 24px); padding: 20px 16px; border-radius: 18px; }
  .ntfhjs-pl-dialog-actions { flex-direction: column-reverse; }
  .ntfhjs-pl-dialog-actions .ntfhjs-pl-btn { width: 100%; }
}
@media (max-width: 380px) {
  .ntfhjs-pl-shell { padding-left: 10px; padding-right: 10px; }
  .ntfhjs-pl-hero { padding: 16px 12px 16px 18px; }
  .ntfhjs-pl-card { padding: 14px; }
  .ntfhjs-pl-state { padding: 24px 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .ntfhjs-pl *, .ntfhjs-pl *::before, .ntfhjs-pl *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
  .ntfhjs-pl-card:hover { transform: none; }
}
`;
