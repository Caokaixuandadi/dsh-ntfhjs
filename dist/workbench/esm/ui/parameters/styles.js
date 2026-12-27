/** 参数区沿用 result 区的 DSH 主题变量；不写死页面底色或浅色文字。 */
export const parametersCss = `
.ntfp-root {
  display: flex; flex-direction: column; gap: 12px; min-width: 0;
  color: var(--dsw-alias-label-primary, CanvasText);
  font-size: 13px; line-height: 1.55;
}
.ntfp-root :is(button, input, select):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2f76e8); outline-offset: 2px;
}
.ntfp-root button, .ntfp-root input, .ntfp-root select { font-family: inherit; }
.ntfp-card {
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent));
  padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; min-width: 0;
}
.ntfp-heading { margin: 0; font-size: 15px; font-weight: 650; }
.ntfp-subtle { color: var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent)); font-size: 12px; line-height: 1.6; }
.ntfp-muted { color: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent)); }
.ntfp-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.ntfp-between { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ntfp-btn {
  font: inherit; line-height: 1.5; cursor: pointer; border-radius: 7px; padding: 5px 12px;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  color: var(--dsw-alias-label-primary, CanvasText); background: transparent; white-space: nowrap;
}
.ntfp-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary, #2f76e8); }
.ntfp-btn:disabled { opacity: .5; cursor: not-allowed; }
.ntfp-btn-primary {
  color: #fff; background: var(--dsw-alias-brand-primary, #2f76e8); border-color: transparent;
}
.ntfp-btn-primary:hover:not(:disabled) { border-color: transparent; filter: brightness(1.08); }
.ntfp-btn-danger { color: #c84b4b; }
.ntfp-badge {
  display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; line-height: 1.6;
  white-space: nowrap; color: var(--dsw-alias-label-secondary, CanvasText); background: color-mix(in srgb, CanvasText 7%, transparent);
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
}
.ntfp-badge[data-tone="info"] { color: #2367c9; background: color-mix(in srgb, #2f76e8 12%, transparent); border-color: color-mix(in srgb, #2f76e8 32%, transparent); }
.ntfp-badge[data-tone="success"] { color: #127a54; background: color-mix(in srgb, #1c9a6b 12%, transparent); border-color: color-mix(in srgb, #1c9a6b 32%, transparent); }
.ntfp-badge[data-tone="warning"] { color: #a26712; background: color-mix(in srgb, #d18a28 14%, transparent); border-color: color-mix(in srgb, #d18a28 38%, transparent); }
.ntfp-badge[data-tone="danger"] { color: #bd3b3b; background: color-mix(in srgb, #d25050 12%, transparent); border-color: color-mix(in srgb, #d25050 34%, transparent); }
.ntfp-notice {
  border-radius: 8px; padding: 8px 11px; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  background: color-mix(in srgb, CanvasText 4%, transparent);
}
.ntfp-notice[data-tone="info"] { border-color: color-mix(in srgb, #2f76e8 32%, transparent); background: color-mix(in srgb, #2f76e8 9%, transparent); }
.ntfp-notice[data-tone="warning"] { border-color: color-mix(in srgb, #d18a28 38%, transparent); background: color-mix(in srgb, #d18a28 11%, transparent); }
.ntfp-notice[data-tone="danger"] { border-color: color-mix(in srgb, #d25050 38%, transparent); background: color-mix(in srgb, #d25050 9%, transparent); color: #b43333; }
.ntfp-notice[data-tone="success"] { border-color: color-mix(in srgb, #1c9a6b 34%, transparent); background: color-mix(in srgb, #1c9a6b 9%, transparent); }
.ntfp-source-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(270px, 1fr)); gap: 10px; }
.ntfp-source-card {
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent));
  border-radius: 9px; padding: 12px 13px; display: flex; flex-direction: column; gap: 7px; min-width: 0;
  background: color-mix(in srgb, CanvasText 2%, transparent);
}
.ntfp-source-card[data-selected="true"] { border-color: color-mix(in srgb, var(--dsw-alias-brand-primary, #2f76e8) 55%, transparent); box-shadow: 0 0 0 2px color-mix(in srgb, #2f76e8 9%, transparent); }
.ntfp-path { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; overflow-wrap: anywhere; }
.ntfp-editor { border-top: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent)); padding-top: 12px; }
.ntfp-toolbar { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.ntfp-input {
  font: inherit; color: inherit; background: transparent; min-width: 0; border-radius: 6px; padding: 5px 9px;
  border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 20%, transparent));
}
.ntfp-input:focus { border-color: var(--dsw-alias-brand-primary, #2f76e8); }
.ntfp-input:disabled { opacity: .62; background: color-mix(in srgb, CanvasText 4%, transparent); }
.ntfp-input[data-invalid="true"] { border-color: #d25050; box-shadow: 0 0 0 1px color-mix(in srgb, #d25050 22%, transparent); }
.ntfp-input[data-pending="true"] { border-color: #2f76e8; }
.ntfp-search { width: min(270px, 100%); }
.ntfp-work { display: grid; grid-template-columns: minmax(190px, 236px) minmax(0, 1fr); gap: 12px; align-items: start; min-width: 0; }
.ntfp-rooms { border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent)); border-radius: 9px; overflow: hidden; min-width: 0; }
.ntfp-rooms-head { padding: 9px 10px; border-bottom: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent)); display: flex; flex-direction: column; gap: 7px; }
.ntfp-room-list { max-height: 560px; overflow: auto; display: flex; flex-direction: column; }
.ntfp-room {
  border: none; border-bottom: 1px solid color-mix(in srgb, CanvasText 7%, transparent); background: transparent; color: inherit;
  font: inherit; text-align: left; cursor: pointer; padding: 8px 10px; display: flex; flex-direction: column; gap: 2px; min-width: 0;
}
.ntfp-room:hover { background: color-mix(in srgb, CanvasText 4%, transparent); }
.ntfp-room[aria-current="true"] { background: color-mix(in srgb, #2f76e8 10%, transparent); box-shadow: inset 3px 0 0 var(--dsw-alias-brand-primary, #2f76e8); }
.ntfp-room-name { font-weight: 600; overflow-wrap: anywhere; }
.ntfp-room-meta { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11px; }
.ntfp-form-pane { min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.ntfp-groups { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.ntfp-group-chip { border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent)); background: transparent; color: inherit; border-radius: 999px; padding: 3px 10px; font: inherit; font-size: 12px; cursor: pointer; }
.ntfp-group-chip[aria-pressed="true"] { border-color: var(--dsw-alias-brand-primary, #2f76e8); background: color-mix(in srgb, #2f76e8 11%, transparent); color: var(--dsw-alias-brand-primary, #2f76e8); }
.ntfp-fieldset { border: 1px solid var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent)); border-radius: 9px; padding: 10px 12px 12px; margin: 0; min-width: 0; }
.ntfp-fieldset legend { padding: 0 5px; font-weight: 650; font-size: 13px; }
.ntfp-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 11px 13px; align-items: start; }
.ntfp-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ntfp-label { display: flex; align-items: baseline; gap: 5px; flex-wrap: wrap; font-weight: 600; font-size: 12.5px; }
.ntfp-col { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; font-weight: 400; color: var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent)); }
.ntfp-required { color: #c84b4b; font-size: 11px; }
.ntfp-field .ntfp-input { width: 100%; box-sizing: border-box; }
.ntfp-readonly { padding: 5px 9px; border-radius: 6px; border: 1px dashed var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 26%, transparent)); background: color-mix(in srgb, CanvasText 4%, transparent); color: var(--dsw-alias-label-secondary, CanvasText); overflow-wrap: anywhere; min-height: 30px; box-sizing: border-box; }
.ntfp-field-issue { font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.ntfp-field-issue[data-severity="error"] { color: #c43d3d; }
.ntfp-field-issue[data-severity="warning"] { color: #a26712; }
.ntfp-suggestion { border: 1px dashed color-mix(in srgb, #2f76e8 40%, transparent); background: color-mix(in srgb, #2f76e8 6%, transparent); border-radius: 6px; padding: 5px 7px; font-size: 12px; display: flex; flex-direction: column; gap: 4px; }
.ntfp-suggestion button { font: inherit; font-size: 11.5px; cursor: pointer; border: 1px solid color-mix(in srgb, #2f76e8 38%, transparent); color: var(--dsw-alias-brand-primary, #2f76e8); background: transparent; border-radius: 5px; padding: 2px 6px; align-self: flex-start; text-align: left; white-space: normal; }
.ntfp-issue-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 5px; max-height: 240px; overflow: auto; }
.ntfp-issue-list button { font: inherit; font-size: 12px; color: inherit; border: none; background: transparent; cursor: pointer; padding: 3px 2px; text-align: left; display: flex; gap: 6px; align-items: baseline; width: 100%; }
.ntfp-issue-list button:hover { text-decoration: underline; }
.ntfp-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; cursor: pointer; }
.ntfp-status-line { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 12px; }
@media (max-width: 680px) {
  .ntfp-work { grid-template-columns: minmax(0, 1fr); }
  .ntfp-room-list { max-height: 190px; }
  .ntfp-card { padding: 11px 12px; }
  .ntfp-fields { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .ntfp-root * { scroll-behavior: auto !important; transition: none !important; }
}
`;
