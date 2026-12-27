import { SafeZip } from './zip.js';
export interface SheetCell {
    ref: string;
    value: string | number | boolean | null;
    formula?: string;
    raw: string;
}
export declare function decodeXml(text: string): string;
export declare function escapeXml(text: string): string;
export declare function parseSharedStrings(xml: string | undefined): string[];
export declare function parseWorksheet(xml: string, shared: string[]): Map<string, SheetCell>;
/** 公式格保留公式本身，只去掉 t 属性与旧缓存，等待 Excel/WPS 重算。 */
export declare function sanitizeFormulaCell(raw: string): string;
export declare function clearFormulaCaches(xml: string): string;
/** 只覆盖指定单元格的值节点；保留样式 s。文本以 inlineStr 写入，不触碰 sharedStrings。 */
export declare function patchCells(xml: string, replacements: ReadonlyMap<string, string>): string;
export declare function makeCellXml(ref: string, existingRaw: string | undefined, value: string | number | null): string;
export declare function ensureFullCalcOnLoad(xml: string): string;
export interface WorkbookSheet {
    name: string;
    path: string;
}
export declare function workbookSheets(zip: SafeZip): WorkbookSheet[];
export interface OpenedWorkbook {
    zip: SafeZip;
    sheets: WorkbookSheet[];
    shared: string[];
    cells: Map<string, SheetCell>;
    worksheetXml: string;
}
export declare function openMainWorkbook(bytes: Uint8Array): OpenedWorkbook;
export declare function columnOf(letter: string, row: number): string;
