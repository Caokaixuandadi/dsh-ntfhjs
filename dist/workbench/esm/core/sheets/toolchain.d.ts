import type { RoomSheetToolRunner, RoomSheetToolchainResolution } from './types.js';
export interface RoomSheetToolchainOptions {
    python?: string;
    skillsDirectory?: string;
    dataDirectory?: string;
    templateFile?: string;
    cityDatabaseFile?: string;
    parameterDatabaseFile?: string;
    homeDirectory?: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
}
/**
 * 解析真实工具链：房间负荷明细生成器（fill_room_detail.py）、复核器（verify_detail.py）、
 * v7 模板、城市气象库与规范参数库、Python 解释器。任一项缺失都给出可读原因，
 * 由调用方把房间状态标为 `unavailable`。
 */
export declare function resolveRoomSheetToolchain(options?: RoomSheetToolchainOptions): Promise<RoomSheetToolchainResolution>;
/** 把 Node 的 ProcessEnv（可能含 undefined）转成可传给 spawn 的纯字符串表。 */
export declare function childEnvironment(extra?: Record<string, string>): Record<string, string>;
/**
 * 默认工具执行器：直接 spawn（不经过 shell，避免中文/空格参数注入与转义问题），
 * 捕获 stdout/stderr，支持超时与中止；Windows 下隐藏控制台窗口。
 */
export declare const runToolProcess: RoomSheetToolRunner;
