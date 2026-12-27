import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useSyncExternalStore, useState } from 'react';
import { createWorkbenchClient } from './transport.js';
import { getDefaultDirectoryPicker, subscribeDefaultDirectoryPicker } from './directory-picker.js';
import { ProjectLibrary } from '../ui/project-library/index.js';
import { WorkflowGuide } from '../ui/workflow/index.js';
import { ResultsPanel } from '../ui/results/index.js';
import { ParameterWorkbench } from '../ui/parameters/index.js';
const defaultApi = createWorkbenchClient();
const labelPrimary = 'var(--dsw-alias-label-primary, CanvasText)';
const labelSecondary = 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))';
const labelTertiary = 'var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent))';
const softBorder = 'var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent))';
const shellCss = `
.ntfhjs-workbench-back {
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 9px;
  border: 1px solid ${softBorder};
  background: var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent));
  color: ${labelPrimary};
  white-space: nowrap;
  transition: border-color .15s ease, color .15s ease;
}
.ntfhjs-workbench-back:hover {
  border-color: var(--dsw-alias-brand-primary, #2f76e8);
  color: var(--dsw-alias-brand-primary, #2f76e8);
}
.ntfhjs-workbench-back:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary, #2f76e8);
  outline-offset: 2px;
}
`;
/** 左侧栏图标也使用同一个线稿，保证深浅主题都随 currentColor 变化。 */
export function WorkbenchIcon({ size = 20 }) {
    return (_jsxs("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [_jsx("rect", { x: "3", y: "3", width: "18", height: "18", rx: "4" }), _jsx("path", { d: "M7.5 8h5.5M7.5 12h3M7.5 16h3" }), _jsx("path", { d: "m14.4 12.3 1.6 1.6 3-3.2" })] }));
}
/**
 * 09 组装后的工作台主页面：
 *   项目库（06）→ 点击工程 → 详情内的八步流程（07）与结果出书（08）→ 返回项目库。
 *
 * 页面只持有“当前工程 id”这一项导航状态；所有业务状态仍归三个模块组件，经同一个
 * WorkbenchApi 访问宿主。这里不读写文件、不生成假数据，也不复制它们的业务规则。
 */
export function WorkbenchPage({ api = defaultApi, pickDirectory } = {}) {
    const [selectedProjectId, setSelectedProjectId] = useState(null);
    const registeredPicker = useSyncExternalStore(subscribeDefaultDirectoryPicker, getDefaultDirectoryPicker, getDefaultDirectoryPicker);
    const directoryPicker = pickDirectory === undefined ? registeredPicker : pickDirectory;
    return (_jsxs("div", { "data-workbench-shell": "ntfhjs.workbench", "data-workbench-view": selectedProjectId === null ? 'library' : 'project', style: {
            boxSizing: 'border-box',
            height: '100%',
            minHeight: 0,
            overflow: 'auto',
            color: labelPrimary,
            background: 'radial-gradient(1100px 440px at 12% -12%, color-mix(in srgb, #3579f6 13%, transparent), transparent 62%), var(--dsw-alias-bg-base, transparent)',
        }, children: [_jsx("style", { children: shellCss }), selectedProjectId === null ? (_jsx("div", { "data-workbench-route": "library", style: { minHeight: '100%' }, children: _jsx(ProjectLibrary, { api: api, onOpenProject: (projectId) => setSelectedProjectId(projectId), pickDirectory: directoryPicker }) })) : (_jsxs("div", { "data-workbench-route": "project", style: {
                    boxSizing: 'border-box',
                    width: '100%',
                    maxWidth: 1288,
                    margin: '0 auto',
                    padding: 'clamp(14px, 2.2vw, 24px) clamp(10px, 2vw, 22px) 48px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 14,
                    minWidth: 0,
                }, children: [_jsxs("header", { style: {
                            display: 'flex',
                            alignItems: 'center',
                            gap: 12,
                            flexWrap: 'wrap',
                            padding: '0 2px',
                            minWidth: 0,
                        }, children: [_jsxs("button", { type: "button", className: "ntfhjs-workbench-back", "data-workbench-back": "library", onClick: () => setSelectedProjectId(null), "aria-label": "\u8FD4\u56DE\u9879\u76EE\u5E93", children: [_jsx("span", { "aria-hidden": "true", style: { fontSize: 15, lineHeight: 1 }, children: "\u2190" }), "\u8FD4\u56DE\u9879\u76EE\u5E93"] }), _jsxs("div", { style: {
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    flexWrap: 'wrap',
                                    minWidth: 0,
                                    color: labelSecondary,
                                    fontSize: 13,
                                    lineHeight: 1.5,
                                }, children: [_jsx("span", { style: { display: 'inline-flex', color: 'var(--dsw-alias-brand-primary, #2f76e8)' }, children: _jsx(WorkbenchIcon, { size: 18 }) }), _jsx("span", { style: { color: labelPrimary, fontWeight: 600 }, children: "\u8D1F\u8377\u8BA1\u7B97\u5DE5\u4F5C\u53F0" }), _jsx("span", { "aria-hidden": "true", style: { color: labelTertiary }, children: "\u00B7" }), _jsx("span", { style: { color: labelTertiary }, children: "\u5F53\u524D\u5DE5\u7A0B" }), _jsx("span", { "data-workbench-project-id": selectedProjectId, style: {
                                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                                            fontSize: 12,
                                            color: labelSecondary,
                                            maxWidth: '100%',
                                            overflowWrap: 'anywhere',
                                        }, children: selectedProjectId })] })] }), _jsx(ParameterWorkbench, { api: api, projectId: selectedProjectId }, `parameters:${selectedProjectId}`), _jsx(WorkflowGuide, { api: api, projectId: selectedProjectId }, `workflow:${selectedProjectId}`), _jsx(ResultsPanel, { api: api, projectId: selectedProjectId, pickDirectory: directoryPicker }, `results:${selectedProjectId}`)] }))] }));
}
export default WorkbenchPage;
