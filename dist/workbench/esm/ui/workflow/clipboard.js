import { isWorkbenchError } from '../../contracts/errors.js';
function legacyCopy(text) {
    if (typeof document === 'undefined' || !document.body) {
        throw new Error('当前环境不支持剪贴板写入。');
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.setAttribute('aria-hidden', 'true');
    textarea.tabIndex = -1;
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
        textarea.focus({ preventScroll: true });
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        if (typeof document.execCommand !== 'function' || !document.execCommand('copy')) {
            throw new Error('浏览器没有允许写入剪贴板，请选中提示词正文后手动复制。');
        }
    }
    finally {
        textarea.remove();
    }
}
/**
 * 把提示词正文写入剪贴板。只写剪贴板，不发送消息、不调用任何 Agent 接口。
 * `copyText` 是给宿主或测试注入的窄接口，优先于浏览器实现。
 */
export async function copyPromptText(text, copyText) {
    if (!text.trim())
        throw new Error('提示词正文为空，没有可复制的内容。');
    if (copyText) {
        await copyText(text);
        return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
        try {
            await navigator.clipboard.writeText(text);
            return;
        }
        catch (error) {
            // 权限拒绝或非安全上下文时，尝试仅在用户点击后有效的旧式选区复制。
            // 如果也不可用，抛出原始失败的说明，避免误报“已复制”。
            try {
                legacyCopy(text);
                return;
            }
            catch {
                throw error instanceof Error ? error : new Error('浏览器没有允许写入剪贴板，请选中提示词正文后手动复制。');
            }
        }
    }
    legacyCopy(text);
}
/** 只展示应用自身的可读错误；未知异常不泄漏堆栈或宿主路径。 */
export function describeError(error, fallback) {
    if (isWorkbenchError(error) && error.message.trim())
        return error.message;
    if (error instanceof Error && error.message.trim())
        return error.message;
    if (typeof error === 'string' && error.trim())
        return error;
    return fallback;
}
