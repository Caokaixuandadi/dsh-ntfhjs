export declare function invalid(message: string): never;
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/**
 * 与 01 模拟适配器相同的标识校验：必须是数组、元素为非空文本（保留原始值），
 * 去重但保持首次出现的顺序；空数组允许（由调用方决定是否必须非空）。
 */
export declare function dedupeIds(ids: unknown, label: string): string[];
export declare function sha256Hex(data: string | Uint8Array): string;
export declare function sha256File(file: string): Promise<string>;
/** 规范化 JSON（对象键排序、数组保持顺序），使房间参数输入散列不受排版/键序影响。 */
export declare function stableStringify(value: unknown): string;
/** 把 `target` 解析到 `root` 之内；越界或非法返回 null。root 本身不算“之内”。 */
export declare function resolveInside(root: string, target: string): string | null;
/** 相对工程目录的 POSIX 路径（落盘用，跨平台可读）。 */
export declare function toPosixRelative(root: string, abs: string): string;
/** 由 roomId 得到稳定、文件名安全的键（避免中文/非法字符/大小写冲突）。 */
export declare function roomKeyOf(roomId: string): string;
export declare function errorMessage(error: unknown): string;
/** 取输出末尾若干字符（命令行报错一般最后几行最关键）。 */
export declare function tail(text: string, maxLength?: number): string;
/** 截断子进程输出，避免异常刷屏占内存。 */
export declare function cappedCollector(limit?: number): {
    push(text: string): void;
    text(): string;
};
export declare function isNodeError(error: unknown, code: string): boolean;
