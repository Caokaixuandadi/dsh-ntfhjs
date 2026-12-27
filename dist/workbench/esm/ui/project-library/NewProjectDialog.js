import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
/**
 * 新建项目弹窗：名称 + 项目目录（可手填绝对路径，也可用系统文件夹选择器）。
 * 提交失败时保留全部输入并把后端错误显示在对应字段/表单附近；
 * 提交中用 ref 同步锁 + disabled 双保险，防止连点创建出两个项目。
 */
import { useEffect, useId, useRef, useState } from 'react';
import { CloseIcon } from './icons.js';
import { mapCreateError, validateNewProjectForm } from './model.js';
const FOCUSABLE_SELECTOR = [
    'button:not([disabled])',
    'input:not([disabled])',
    'textarea:not([disabled])',
    'select:not([disabled])',
    'a[href]',
    '[tabindex]:not([tabindex="-1"])',
].join(',');
export function NewProjectDialog({ onCreate, onCancel, pickDirectory }) {
    const baseId = useId();
    const titleId = `${baseId}-title`;
    const descId = `${baseId}-desc`;
    const nameId = `${baseId}-name`;
    const dirId = `${baseId}-directory`;
    const nameErrorId = `${baseId}-name-error`;
    const dirErrorId = `${baseId}-directory-error`;
    const dirHintId = `${baseId}-directory-hint`;
    const pickErrorId = `${baseId}-directory-pick-error`;
    const [name, setName] = useState('');
    const [directory, setDirectory] = useState('');
    const [errors, setErrors] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [picking, setPicking] = useState(false);
    const [pickError, setPickError] = useState(null);
    const submittingRef = useRef(false);
    const pickBusyRef = useRef(false);
    const mountedRef = useRef(true);
    const dialogRef = useRef(null);
    const nameRef = useRef(null);
    const dirRef = useRef(null);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);
    useEffect(() => {
        nameRef.current?.focus();
    }, []);
    function requestClose() {
        if (submittingRef.current || pickBusyRef.current)
            return;
        onCancel();
    }
    function handleBackdropMouseDown(event) {
        if (event.target === event.currentTarget)
            requestClose();
    }
    function handleKeyDown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            requestClose();
            return;
        }
        if (event.key !== 'Tab')
            return;
        const root = dialogRef.current;
        if (!root)
            return;
        const focusables = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => element.getAttribute('aria-hidden') !== 'true' && element.tabIndex !== -1);
        if (focusables.length === 0) {
            event.preventDefault();
            return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
                event.preventDefault();
                last.focus();
            }
        }
        else if (active === last) {
            event.preventDefault();
            first.focus();
        }
    }
    async function handleSubmit(event) {
        event.preventDefault();
        // 同步锁：同一帧内的第二次提交（含直接 submit 事件）在这里就被拦下。
        if (submittingRef.current || pickBusyRef.current)
            return;
        const result = validateNewProjectForm({ name, directory });
        if (!result.ok) {
            setErrors(result.errors);
            if (result.errors.name)
                nameRef.current?.focus();
            else if (result.errors.directory)
                dirRef.current?.focus();
            return;
        }
        submittingRef.current = true;
        setSubmitting(true);
        setErrors({});
        try {
            await onCreate(result.value);
            // 成功后由父级关闭/卸载本弹窗并打开项目；这里不再改表单状态，避免短暂闪回可提交。
        }
        catch (error) {
            if (!mountedRef.current)
                return;
            submittingRef.current = false;
            setSubmitting(false);
            setErrors(mapCreateError(error));
        }
    }
    function handleNameChange(value) {
        setName(value);
        setErrors((prev) => prev.name || prev.form ? { ...prev, name: undefined, form: undefined, code: undefined } : prev);
    }
    function handleDirectoryChange(value) {
        setDirectory(value);
        setPickError(null);
        setErrors((prev) => prev.directory || prev.form
            ? { ...prev, directory: undefined, form: undefined, code: undefined }
            : prev);
    }
    async function handlePickDirectory() {
        if (!pickDirectory || submittingRef.current || pickBusyRef.current)
            return;
        pickBusyRef.current = true;
        setPicking(true);
        setPickError(null);
        try {
            const selected = await pickDirectory();
            if (!mountedRef.current)
                return;
            if (typeof selected === 'string' && selected.trim() !== '') {
                // 复用与手动输入完全相同的目录写入路径：清掉旧的目录/表单错误。
                handleDirectoryChange(selected.trim());
            }
            // null / 空串代表用户取消选择：保留原值和原错误，不触碰表单。
        }
        catch (error) {
            if (!mountedRef.current)
                return;
            const message = error instanceof Error && error.message.trim() ? error.message.trim() : String(error).trim() || '未知错误';
            setPickError(message);
        }
        finally {
            pickBusyRef.current = false;
            if (mountedRef.current)
                setPicking(false);
        }
    }
    const busy = submitting || picking;
    return (_jsx("div", { className: "ntfhjs-pl-overlay", "data-ntfhjs-pl-overlay": "", onMouseDown: handleBackdropMouseDown, onKeyDown: handleKeyDown, children: _jsxs("div", { ref: dialogRef, className: "ntfhjs-pl-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, "aria-describedby": descId, "aria-busy": busy, children: [_jsxs("div", { className: "ntfhjs-pl-dialog-head", children: [_jsxs("div", { className: "ntfhjs-pl-dialog-heading", children: [_jsx("p", { className: "ntfhjs-pl-eyebrow", children: "\u65B0\u9879\u76EE" }), _jsx("h2", { id: titleId, className: "ntfhjs-pl-dialog-title", children: "\u65B0\u5EFA\u9879\u76EE" })] }), _jsx("button", { type: "button", className: "ntfhjs-pl-icon-btn", onClick: requestClose, disabled: busy, "aria-label": "\u5173\u95ED\u65B0\u5EFA\u9879\u76EE\u5BF9\u8BDD\u6846", children: _jsx(CloseIcon, {}) })] }), _jsx("p", { id: descId, className: "ntfhjs-pl-dialog-desc", children: "\u7ED9\u9879\u76EE\u8D77\u4E2A\u540D\u5B57\uFF0C\u5E76\u6307\u5B9A\u4E00\u4E2A\u72EC\u7ACB\u7684\u5DE5\u7A0B\u76EE\u5F55\u3002\u521B\u5EFA\u6210\u529F\u540E\u4F1A\u81EA\u52A8\u6253\u5F00\u8FD9\u4E2A\u9879\u76EE\u3002" }), _jsxs("form", { className: "ntfhjs-pl-form", onSubmit: handleSubmit, noValidate: true, "aria-busy": busy, children: [_jsxs("div", { className: "ntfhjs-pl-field", children: [_jsxs("label", { htmlFor: nameId, className: "ntfhjs-pl-label", children: ["\u9879\u76EE\u540D\u79F0", _jsx("span", { className: "ntfhjs-pl-req", "aria-hidden": "true", children: "*" })] }), _jsx("input", { ref: nameRef, id: nameId, name: "projectName", className: "ntfhjs-pl-input", type: "text", value: name, onChange: (event) => handleNameChange(event.target.value), placeholder: "\u4F8B\u5982\uFF1A\u6EE8\u6C5F\u9152\u5E97\u7A7A\u8C03\u6539\u9020", autoComplete: "off", spellCheck: false, required: true, disabled: busy, "aria-invalid": errors.name ? true : undefined, "aria-describedby": errors.name ? nameErrorId : undefined }), errors.name ? (_jsx("p", { id: nameErrorId, className: "ntfhjs-pl-field-error", role: "alert", children: errors.name })) : null] }), _jsxs("div", { className: "ntfhjs-pl-field", children: [_jsxs("label", { htmlFor: dirId, className: "ntfhjs-pl-label", children: ["\u9879\u76EE\u76EE\u5F55", _jsx("span", { className: "ntfhjs-pl-req", "aria-hidden": "true", children: "*" })] }), _jsxs("div", { className: "ntfhjs-pl-dir-row", children: [_jsx("input", { ref: dirRef, id: dirId, name: "projectDirectory", className: "ntfhjs-pl-input", type: "text", value: directory, onChange: (event) => handleDirectoryChange(event.target.value), placeholder: "\u4F8B\u5982\uFF1AD:\\\u5DE5\u7A0B\u8D44\u6599\\\u6EE8\u6C5F\u9152\u5E97\u4E2D\u592E\u7A7A\u8C03", autoComplete: "off", spellCheck: false, autoCapitalize: "off", required: true, disabled: busy, "aria-invalid": errors.directory ? true : undefined, "aria-describedby": [errors.directory ? `${dirHintId} ${dirErrorId}` : dirHintId, pickError ? pickErrorId : '']
                                                .filter(Boolean)
                                                .join(' ') || undefined }), pickDirectory ? (_jsx("button", { type: "button", className: "ntfhjs-pl-btn ntfhjs-pl-btn--outline ntfhjs-pl-dir-pick", "data-testid": "project-directory-pick", onClick: () => void handlePickDirectory(), disabled: busy, children: picking ? '正在选择…' : '选择文件夹…' })) : null] }), _jsx("p", { id: dirHintId, className: "ntfhjs-pl-hint", children: pickDirectory
                                        ? '可直接填写绝对路径，也可点「选择文件夹…」选择本机文件夹。不存在的目录将自动创建；已有目录仅绑定到本项目，不会改动其中的文件。'
                                        : '请填写绝对路径。不存在的目录将自动创建；已有目录仅绑定到本项目，不会改动其中的文件。' }), errors.directory ? (_jsx("p", { id: dirErrorId, className: "ntfhjs-pl-field-error", role: "alert", children: errors.directory })) : null, pickError ? (_jsxs("p", { id: pickErrorId, className: "ntfhjs-pl-field-error", role: "alert", "data-testid": "project-directory-pick-error", children: ["\u65E0\u6CD5\u6253\u5F00\u6587\u4EF6\u5939\u9009\u62E9\u7A97\u53E3\uFF1A", pickError, "\u3002\u4ECD\u53EF\u76F4\u63A5\u8F93\u5165\u7EDD\u5BF9\u8DEF\u5F84\u3002"] })) : null] }), errors.form ? (_jsxs("div", { id: `${baseId}-form-error`, className: "ntfhjs-pl-form-error", role: "alert", children: [_jsx("strong", { children: "\u521B\u5EFA\u5931\u8D25" }), _jsx("span", { children: errors.form }), errors.code ? _jsxs("span", { className: "ntfhjs-pl-error-code", children: ["\u9519\u8BEF\u7801\uFF1A", errors.code] }) : null] })) : null, _jsx("span", { className: "ntfhjs-pl-sr-only", role: "status", "aria-live": "polite", children: picking ? '正在打开文件夹选择窗口…' : submitting ? '正在创建项目，请稍候…' : '' }), _jsxs("div", { className: "ntfhjs-pl-dialog-actions", children: [_jsx("button", { type: "button", className: "ntfhjs-pl-btn ntfhjs-pl-btn--ghost", onClick: requestClose, disabled: busy, children: "\u53D6\u6D88" }), _jsx("button", { type: "submit", className: "ntfhjs-pl-btn ntfhjs-pl-btn--primary", disabled: busy, "aria-disabled": busy, children: submitting ? (_jsxs(_Fragment, { children: [_jsx("span", { className: "ntfhjs-pl-spinner", "aria-hidden": "true" }), "\u6B63\u5728\u521B\u5EFA\u2026"] })) : ('创建并打开') })] })] })] }) }));
}
