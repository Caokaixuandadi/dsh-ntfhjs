import type { RoomCatalog } from './types.js';
/**
 * 判断房间编号能否安全用作输出文件名的一部分（Windows 规则最严）：
 * 不允许路径分隔符/保留字符/控制字符/首尾空白或点/保留设备名，并限制长度。
 */
export declare function roomCodeProblem(code: string): string | undefined;
export interface ParsedRoomFile {
    /** 是否为“房间数组”形态的 JSON（供诊断与忽略无关 JSON）。 */
    isRoomFile: boolean;
    entries: Array<{
        code: string;
        raw: Record<string, unknown>;
    }>;
    problem?: string;
}
/** 解析单个 JSON 文件中的房间数组：元素必须是带非空文本 `code` 的对象，编号不可重复。 */
export declare function parseRoomFile(text: string): ParsedRoomFile;
/**
 * 在工程目录范围内组装“房间编号 → 房间输入”目录。
 * 自动发现策略：递归查找工程目录内形如房间数组的 `*.json`（跳过隐藏目录/依赖/校验侧车），
 * 同一编号出现在多份文件中时取文件修改时间最新的一份（时间相同优先 `03_负荷`、较短路径）。
 * 显式指定 `roomInputFile` 时只读该文件（仍必须位于工程目录内）。
 */
export declare function buildRoomCatalog(projectDir: string, roomInputFile?: string): Promise<RoomCatalog>;
