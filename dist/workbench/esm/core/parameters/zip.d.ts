export declare class SafeZip {
    private readonly entries;
    private readonly comment;
    private constructor();
    static parse(input: Uint8Array): SafeZip;
    names(): string[];
    read(name: string): Buffer | undefined;
    /** 按原顺序写回；只有 replacements 指定的条目会重新压缩，其余保留原压缩字节。 */
    rebuild(replacements: ReadonlyMap<string, Buffer>): Buffer;
}
