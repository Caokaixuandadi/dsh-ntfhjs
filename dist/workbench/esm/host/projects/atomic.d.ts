/** 测试用故障注入钩子：只在“临时文件写好、准备替换正式文件”之前被调用。 */
export interface AtomicWriteHooks {
    beforeReplace?(info: {
        targetPath: string;
        tempPath: string;
    }): void | Promise<void>;
}
export interface AtomicWriteOptions {
    hooks?: AtomicWriteHooks;
}
export declare function errorCodeOf(error: unknown): string;
export declare function runExclusive<T>(key: string, task: () => Promise<T> | T): Promise<T>;
/**
 * 原子写文本文件（临时文件 + fsync + 同目录 rename）：
 *   - 临时文件与目标同目录，保证 rename 不跨卷；
 *   - 任一步失败都清理临时文件并抛出，目标文件保持写入前的内容；
 *   - 成功时目标文件只会是“旧内容”或“完整新内容”，不会出现半截 JSON。
 */
export declare function writeTextFileAtomic(targetPath: string, text: string, options?: AtomicWriteOptions): Promise<void>;
