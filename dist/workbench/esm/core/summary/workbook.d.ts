/**
 * 只读的最小 xlsx 读取层：按 workbook.xml + rels 找工作表，按单元格引用还原稀疏网格。
 * 只读取缓存值（<v>），不执行公式；无共享字符串表时也能读 inlineStr 工作簿。
 */
export type XlsxScalar = string | number | boolean | null;
export interface XlsxCell {
    value: XlsxScalar;
    /**
     * 便于诊断的原始种类：number / string / boolean / error。
     * 简略表适配器靠它区分“数值单元格里的文本”和真正的数字。
     */
    type: 'number' | 'string' | 'boolean' | 'error';
}
/** 行号、列号都从 0 开始（行 0 = Excel 第 1 行，列 0 = A 列）。 */
export type XlsxSheet = Map<number, Map<number, XlsxCell>>;
export interface XlsxSheetRef {
    name: string;
    path: string;
}
export declare function columnIndexToLetters(index: number): string;
export declare class XlsxWorkbook {
    private readonly pkg;
    private readonly sheetRefs;
    private readonly sharedStrings;
    private constructor();
    static open(input: Uint8Array): XlsxWorkbook;
    sheetNames(): string[];
    /** 名称精确匹配；找不到返回 undefined，由上层给出可读原因。 */
    readSheet(name: string): XlsxSheet | undefined;
    private readCell;
}
