export type CopyPromptText = (text: string) => Promise<void>;
/**
 * 把提示词正文写入剪贴板。只写剪贴板，不发送消息、不调用任何 Agent 接口。
 * `copyText` 是给宿主或测试注入的窄接口，优先于浏览器实现。
 */
export declare function copyPromptText(text: string, copyText?: CopyPromptText): Promise<void>;
/** 只展示应用自身的可读错误；未知异常不泄漏堆栈或宿主路径。 */
export declare function describeError(error: unknown, fallback: string): string;
