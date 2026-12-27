import type { RoomSheetRecord } from './types.js';
/** 工作台在工程目录内的自有状态目录（隐藏、不参与房间参数扫描）。 */
export declare const WORKBENCH_STATE_DIRECTORY = ".ntfhjs-workbench";
export declare const ROOM_SHEET_RECORD_SCHEMA = "ntfhjs-workbench.room-sheet-record/1";
export declare function sheetsRoot(projectDir: string): string;
export declare function recordsDirectory(projectDir: string): string;
export declare function artifactsDirectory(projectDir: string): string;
export declare function stagingDirectory(projectDir: string): string;
export declare function recordFile(projectDir: string, roomId: string): string;
export type ReadRecordResult = {
    status: 'missing';
} | {
    status: 'invalid';
    reason: string;
} | {
    status: 'ok';
    record: RoomSheetRecord;
};
/** 校验来源记录的完整形状（不访问文件系统）。返回 null 表示通过。 */
export declare function recordShapeProblem(value: unknown): string | null;
/** 读取并校验来源记录 JSON；损坏/缺失分别返回 invalid / missing，不抛出。 */
export declare function readRecord(projectDir: string, roomId: string): Promise<ReadRecordResult>;
/** 原子写入来源记录（先写临时文件再同目录 rename，避免半截 JSON）。 */
export declare function writeRecordAtomic(projectDir: string, record: RoomSheetRecord): Promise<void>;
export interface ResolvedRecordPaths {
    artifactAbs: string;
    sidecarAbs: string;
}
/**
 * 解析记录指向的文件位置：必须仍落在工程目录的 `.ntfhjs-workbench/room-sheets/artifacts` 内，
 * 防止被篡改的记录把工作台引向工程目录之外的任意文件。
 */
export declare function resolveRecordPaths(projectDir: string, record: RoomSheetRecord): ResolvedRecordPaths | null;
export type RecordIntegrity = {
    ok: true;
    artifactAbs: string;
    sidecarAbs: string;
    artifactBytes: number;
} | {
    ok: false;
    reason: string;
    artifactAbs?: string;
    artifactExists: boolean;
};
/**
 * 重新核对记录指向的产物：路径受控、两文件均为普通文件（非符号链接）、大小与 sha256 全部一致。
 * 任何一项不符都视为旧结果（stale），绝不把被替换/损坏的文件当作已校验成品。
 */
export declare function verifyRecordIntegrity(projectDir: string, record: RoomSheetRecord): Promise<RecordIntegrity>;
