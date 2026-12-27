/** 单个条目解压后的上限，防止压缩炸弹把宿主内存吃光；真实汇总工作簿远小于此值。 */
export declare const MAX_ZIP_ENTRY_BYTES: number;
export interface ZipEntryInfo {
    name: string;
    method: number;
    crc32: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
}
export declare class ZipPackage {
    private readonly data;
    private readonly entries;
    private constructor();
    static open(input: Uint8Array): ZipPackage;
    names(): string[];
    has(name: string): boolean;
    /** 未找到返回 undefined；条目存在但损坏时抛 SUMMARY_INVALID。 */
    read(name: string): Buffer | undefined;
}
