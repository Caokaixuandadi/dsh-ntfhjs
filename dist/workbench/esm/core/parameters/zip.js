import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
/** 参数模板保真写回用的最小 ZIP 读写。未修改条目的压缩数据原字节复制，不重新压缩。 */
const MAX_ENTRY = 96 * 1024 * 1024;
export class SafeZip {
    entries;
    comment;
    constructor(entries, comment) {
        this.entries = entries;
        this.comment = comment;
    }
    static parse(input) {
        const data = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
        if (data.length < 22)
            throw new Error('文件过小，不是有效的 xlsx 工作簿。');
        let eocd = -1;
        const earliest = Math.max(0, data.length - 22 - 0xffff);
        for (let i = data.length - 22; i >= earliest; i -= 1) {
            if (data.readUInt32LE(i) === 0x06054b50 && i + 22 + data.readUInt16LE(i + 20) === data.length) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0)
            throw new Error('找不到 ZIP 目录，文件可能已损坏或不是 xlsx 工作簿。');
        const total = data.readUInt16LE(eocd + 10);
        const centralSize = data.readUInt32LE(eocd + 12);
        const centralOffset = data.readUInt32LE(eocd + 16);
        if (data.readUInt16LE(eocd + 4) !== 0 || data.readUInt16LE(eocd + 6) !== 0 ||
            total === 0xffff || centralOffset === 0xffffffff || centralSize === 0xffffffff ||
            centralOffset + centralSize > eocd) {
            throw new Error('不支持分卷、ZIP64 或损坏的 xlsx 工作簿。');
        }
        const entries = [];
        const seen = new Set();
        let cursor = centralOffset;
        for (let n = 0; n < total; n += 1) {
            if (cursor + 46 > eocd || data.readUInt32LE(cursor) !== 0x02014b50)
                throw new Error('ZIP 目录条目损坏。');
            const flags = data.readUInt16LE(cursor + 8);
            const method = data.readUInt16LE(cursor + 10);
            const entryCrc = data.readUInt32LE(cursor + 16);
            const compressedSize = data.readUInt32LE(cursor + 20);
            const uncompressedSize = data.readUInt32LE(cursor + 24);
            const nameLength = data.readUInt16LE(cursor + 28);
            const extraLength = data.readUInt16LE(cursor + 30);
            const commentLength = data.readUInt16LE(cursor + 32);
            const localOffset = data.readUInt32LE(cursor + 42);
            const next = cursor + 46 + nameLength + extraLength + commentLength;
            if (next > eocd)
                throw new Error('ZIP 目录条目越界。');
            if (flags & 0x1)
                throw new Error('不支持加密的 xlsx 工作簿。');
            if (method !== 0 && method !== 8)
                throw new Error(`不支持的工作簿压缩方式（${method}）。`);
            if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || uncompressedSize > MAX_ENTRY) {
                throw new Error('工作簿条目过大或使用了不支持的 ZIP64。');
            }
            const rawName = Buffer.from(data.subarray(cursor + 46, cursor + 46 + nameLength));
            const name = rawName.toString('utf8').replace(/\\/g, '/');
            if (!name || seen.has(name.toLowerCase()))
                throw new Error('工作簿存在空名称或重复 ZIP 条目。');
            seen.add(name.toLowerCase());
            if (localOffset + 30 > data.length || data.readUInt32LE(localOffset) !== 0x04034b50)
                throw new Error(`条目 ${name} 的本地文件头损坏。`);
            const localNameLength = data.readUInt16LE(localOffset + 26);
            const localExtraLength = data.readUInt16LE(localOffset + 28);
            const start = localOffset + 30 + localNameLength + localExtraLength;
            const end = start + compressedSize;
            if (end > data.length)
                throw new Error(`条目 ${name} 的数据越界。`);
            entries.push({
                name, rawName, flags: flags & ~0x8, method, time: data.readUInt16LE(cursor + 12),
                date: data.readUInt16LE(cursor + 14), crc: entryCrc, compressed: Buffer.from(data.subarray(start, end)),
                uncompressedSize, centralExtra: Buffer.from(data.subarray(cursor + 46 + nameLength, cursor + 46 + nameLength + extraLength)),
                comment: Buffer.from(data.subarray(cursor + 46 + nameLength + extraLength, next)),
                versionMadeBy: data.readUInt16LE(cursor + 4), versionNeeded: data.readUInt16LE(cursor + 6),
                internalAttrs: data.readUInt16LE(cursor + 36), externalAttrs: data.readUInt32LE(cursor + 38),
            });
            cursor = next;
        }
        return new SafeZip(entries, Buffer.from(data.subarray(eocd + 22, eocd + 22 + data.readUInt16LE(eocd + 20))));
    }
    names() {
        return this.entries.map((entry) => entry.name);
    }
    read(name) {
        const entry = this.entries.find((item) => item.name.toLowerCase() === name.toLowerCase());
        if (!entry)
            return undefined;
        if (entry.method === 0)
            return Buffer.from(entry.compressed);
        try {
            const out = inflateRawSync(entry.compressed, { maxOutputLength: MAX_ENTRY });
            if (out.length !== entry.uncompressedSize || (crc32(out) >>> 0) !== (entry.crc >>> 0))
                throw new Error('checksum');
            return out;
        }
        catch {
            throw new Error(`条目 ${name} 解压失败或校验和不一致。`);
        }
    }
    /** 按原顺序写回；只有 replacements 指定的条目会重新压缩，其余保留原压缩字节。 */
    rebuild(replacements) {
        const normalized = new Map();
        for (const [name, payload] of replacements)
            normalized.set(name.toLowerCase(), payload);
        const locals = [];
        const centrals = [];
        let offset = 0;
        for (const entry of this.entries) {
            const replacement = normalized.get(entry.name.toLowerCase());
            const payload = replacement === undefined ? entry.compressed : deflateRawSync(replacement);
            const method = replacement === undefined ? entry.method : 8;
            const entryCrc = replacement === undefined ? entry.crc : (crc32(replacement) >>> 0);
            const size = replacement === undefined ? entry.uncompressedSize : replacement.length;
            const local = Buffer.alloc(30);
            local.writeUInt32LE(0x04034b50, 0);
            local.writeUInt16LE(Math.max(20, entry.versionNeeded), 4);
            local.writeUInt16LE(entry.flags, 6);
            local.writeUInt16LE(method, 8);
            local.writeUInt16LE(entry.time, 10);
            local.writeUInt16LE(entry.date, 12);
            local.writeUInt32LE(entryCrc, 14);
            local.writeUInt32LE(payload.length, 18);
            local.writeUInt32LE(size, 22);
            local.writeUInt16LE(entry.rawName.length, 26);
            local.writeUInt16LE(0, 28);
            locals.push(local, entry.rawName, payload);
            const central = Buffer.alloc(46);
            central.writeUInt32LE(0x02014b50, 0);
            central.writeUInt16LE(entry.versionMadeBy, 4);
            central.writeUInt16LE(Math.max(20, entry.versionNeeded), 6);
            central.writeUInt16LE(entry.flags, 8);
            central.writeUInt16LE(method, 10);
            central.writeUInt16LE(entry.time, 12);
            central.writeUInt16LE(entry.date, 14);
            central.writeUInt32LE(entryCrc, 16);
            central.writeUInt32LE(payload.length, 20);
            central.writeUInt32LE(size, 24);
            central.writeUInt16LE(entry.rawName.length, 28);
            central.writeUInt16LE(entry.centralExtra.length, 30);
            central.writeUInt16LE(entry.comment.length, 32);
            central.writeUInt16LE(0, 34);
            central.writeUInt16LE(entry.internalAttrs, 36);
            central.writeUInt32LE(entry.externalAttrs, 38);
            central.writeUInt32LE(offset, 42);
            centrals.push(central, entry.rawName, entry.centralExtra, entry.comment);
            offset += local.length + entry.rawName.length + payload.length;
        }
        const centralOffset = offset;
        const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0);
        eocd.writeUInt16LE(this.entries.length, 8);
        eocd.writeUInt16LE(this.entries.length, 10);
        eocd.writeUInt32LE(centralSize, 12);
        eocd.writeUInt32LE(centralOffset, 16);
        eocd.writeUInt16LE(this.comment.length, 20);
        return Buffer.concat([...locals, ...centrals, eocd, this.comment]);
    }
}
