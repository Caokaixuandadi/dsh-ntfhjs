import { crc32, inflateRawSync } from 'node:zlib';
import { WorkbenchError } from '../../contracts/index.js';
/**
 * 只读的最小 ZIP 容器读取器（任务 04 自用）。
 *
 * xlsx 就是一个 ZIP：这里只支持 OOXML 实际会用到的 stored / deflate 两种方式，
 * 不支持 ZIP64、分卷、加密。解析失败统一抛 SUMMARY_INVALID，由服务转成 invalid 视图。
 */
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
/** 单个条目解压后的上限，防止压缩炸弹把宿主内存吃光；真实汇总工作簿远小于此值。 */
export const MAX_ZIP_ENTRY_BYTES = 64 * 1024 * 1024;
function invalid(message) {
    throw new WorkbenchError('SUMMARY_INVALID', message);
}
export class ZipPackage {
    data;
    entries;
    constructor(data, entries) {
        this.data = data;
        this.entries = entries;
    }
    static open(input) {
        const data = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
        if (data.length < 22)
            invalid('不是有效的 xlsx 工作簿：文件过小，找不到 ZIP 目录。');
        // End of central directory 固定在文件尾部，后面只可能跟不超过 65535 字节的注释。
        let eocd = -1;
        const earliest = Math.max(0, data.length - 22 - 0xffff);
        for (let i = data.length - 22; i >= earliest; i -= 1) {
            if (data.readUInt32LE(i) !== EOCD_SIGNATURE)
                continue;
            const commentLength = data.readUInt16LE(i + 20);
            if (i + 22 + commentLength === data.length) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0)
            invalid('不是有效的 xlsx 工作簿：找不到 ZIP 目录（文件可能已损坏或不是 xlsx）。');
        const diskNumber = data.readUInt16LE(eocd + 4);
        const centralDisk = data.readUInt16LE(eocd + 6);
        const entriesOnDisk = data.readUInt16LE(eocd + 8);
        const totalEntries = data.readUInt16LE(eocd + 10);
        const centralSize = data.readUInt32LE(eocd + 12);
        const centralOffset = data.readUInt32LE(eocd + 16);
        if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== totalEntries) {
            invalid('不支持分卷 ZIP 工作簿。');
        }
        if (totalEntries === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff) {
            invalid('不支持 ZIP64 格式的工作簿。');
        }
        if (centralOffset + centralSize > eocd || centralOffset > data.length) {
            invalid('不是有效的 xlsx 工作簿：ZIP 目录位置越界（文件可能已损坏）。');
        }
        const entries = new Map();
        let cursor = centralOffset;
        for (let index = 0; index < totalEntries; index += 1) {
            if (cursor + 46 > eocd || data.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
                invalid('不是有效的 xlsx 工作簿：ZIP 目录条目损坏。');
            }
            const flags = data.readUInt16LE(cursor + 8);
            const method = data.readUInt16LE(cursor + 10);
            const entryCrc = data.readUInt32LE(cursor + 16);
            const compressedSize = data.readUInt32LE(cursor + 20);
            const uncompressedSize = data.readUInt32LE(cursor + 24);
            const nameLength = data.readUInt16LE(cursor + 28);
            const extraLength = data.readUInt16LE(cursor + 30);
            const commentLength = data.readUInt16LE(cursor + 32);
            const diskStart = data.readUInt16LE(cursor + 34);
            const localHeaderOffset = data.readUInt32LE(cursor + 42);
            const next = cursor + 46 + nameLength + extraLength + commentLength;
            if (next > eocd)
                invalid('不是有效的 xlsx 工作簿：ZIP 目录条目长度越界。');
            if (flags & 0x1)
                invalid('不支持加密的 xlsx 工作簿。');
            if (diskStart !== 0)
                invalid('不支持分卷 ZIP 工作簿。');
            if (method !== 0 && method !== 8)
                invalid(`不支持的工作簿压缩方式（${method}）。`);
            if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
                invalid('不支持 ZIP64 格式的工作簿。');
            }
            const rawName = data.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
            if (!rawName)
                invalid('不是有效的 xlsx 工作簿：ZIP 条目缺少名称。');
            const key = rawName.replace(/\\/g, '/').toLowerCase();
            if (entries.has(key))
                invalid(`不是有效的 xlsx 工作簿：ZIP 条目重复（${rawName}）。`);
            entries.set(key, {
                name: rawName.replace(/\\/g, '/'),
                method,
                crc32: entryCrc,
                compressedSize,
                uncompressedSize,
                localHeaderOffset,
            });
            cursor = next;
        }
        return new ZipPackage(data, entries);
    }
    names() {
        return [...this.entries.values()].map((entry) => entry.name);
    }
    has(name) {
        return this.entries.has(name.toLowerCase());
    }
    /** 未找到返回 undefined；条目存在但损坏时抛 SUMMARY_INVALID。 */
    read(name) {
        const entry = this.entries.get(name.toLowerCase());
        if (!entry)
            return undefined;
        if (entry.uncompressedSize > MAX_ZIP_ENTRY_BYTES) {
            invalid(`工作簿条目 ${entry.name} 解压后过大，已拒绝读取。`);
        }
        const offset = entry.localHeaderOffset;
        if (offset + 30 > this.data.length || this.data.readUInt32LE(offset) !== LOCAL_SIGNATURE) {
            invalid(`不是有效的 xlsx 工作簿：条目 ${entry.name} 的本地文件头损坏。`);
        }
        const nameLength = this.data.readUInt16LE(offset + 26);
        const extraLength = this.data.readUInt16LE(offset + 28);
        const start = offset + 30 + nameLength + extraLength;
        const end = start + entry.compressedSize;
        if (end > this.data.length)
            invalid(`不是有效的 xlsx 工作簿：条目 ${entry.name} 数据越界。`);
        const compressed = this.data.subarray(start, end);
        let content;
        try {
            if (entry.method === 0) {
                content = Buffer.from(compressed);
            }
            else {
                content = inflateRawSync(compressed, { maxOutputLength: MAX_ZIP_ENTRY_BYTES });
            }
        }
        catch {
            invalid(`不是有效的 xlsx 工作簿：条目 ${entry.name} 解压失败（文件可能已损坏）。`);
        }
        if (content.length !== entry.uncompressedSize) {
            invalid(`不是有效的 xlsx 工作簿：条目 ${entry.name} 大小与目录记录不一致。`);
        }
        if ((crc32(content) >>> 0) !== (entry.crc32 >>> 0)) {
            invalid(`不是有效的 xlsx 工作簿：条目 ${entry.name} 校验和不一致（文件可能已损坏）。`);
        }
        return content;
    }
}
