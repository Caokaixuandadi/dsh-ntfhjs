import { posix } from 'node:path';
import { WorkbenchError } from '../../contracts/index.js';
import { attribute, childElements, collectTextRuns, descendants, firstChild, parseXml, } from './xml.js';
import { ZipPackage } from './zip.js';
function invalid(message) {
    throw new WorkbenchError('SUMMARY_INVALID', message);
}
function decodeXmlPart(bytes, label) {
    if (bytes.includes(0))
        invalid(`工作簿的 ${label} 不是 UTF-8 文本。`);
    return bytes.toString('utf8');
}
function columnLettersToIndex(letters) {
    let value = 0;
    for (const ch of letters.toUpperCase()) {
        const code = ch.charCodeAt(0) - 64;
        if (code < 1 || code > 26)
            invalid(`工作表单元格引用无效（${letters}）。`);
        value = value * 26 + code;
    }
    return value - 1;
}
export function columnIndexToLetters(index) {
    let n = index + 1;
    let letters = '';
    while (n > 0) {
        const remainder = (n - 1) % 26;
        letters = String.fromCharCode(65 + remainder) + letters;
        n = Math.floor((n - 1) / 26);
    }
    return letters;
}
function resolveSheetPath(target) {
    const cleaned = target.replace(/\\/g, '/');
    if (!cleaned.trim())
        invalid('工作簿关系缺少工作表目标路径。');
    if (cleaned.startsWith('/')) {
        const absolute = posix.normalize(cleaned.slice(1));
        if (absolute.startsWith('..'))
            invalid('工作簿关系指向了包外路径，已拒绝读取。');
        return absolute;
    }
    const joined = posix.normalize(posix.join('xl', cleaned));
    if (joined === '..' || joined.startsWith('../') || joined.startsWith('/')) {
        invalid('工作簿关系指向了包外路径，已拒绝读取。');
    }
    return joined;
}
export class XlsxWorkbook {
    pkg;
    sheetRefs;
    sharedStrings;
    constructor(pkg, sheetRefs, sharedStrings) {
        this.pkg = pkg;
        this.sheetRefs = sheetRefs;
        this.sharedStrings = sharedStrings;
    }
    static open(input) {
        const pkg = ZipPackage.open(input);
        const workbookBytes = pkg.read('xl/workbook.xml');
        if (!workbookBytes)
            invalid('不是有效的 xlsx 工作簿：缺少 xl/workbook.xml。');
        const workbookDoc = parseXml(decodeXmlPart(workbookBytes, 'xl/workbook.xml'));
        const workbook = firstChild(workbookDoc, 'workbook');
        if (!workbook)
            invalid('不是有效的 xlsx 工作簿：xl/workbook.xml 缺少 workbook 根元素。');
        const sheetsNode = descendants(workbook, 'sheets')[0];
        const sheetNodes = sheetsNode ? childElements(sheetsNode, 'sheet') : [];
        if (sheetNodes.length === 0)
            invalid('工作簿里没有任何工作表。');
        const relsBytes = pkg.read('xl/_rels/workbook.xml.rels');
        if (!relsBytes)
            invalid('不是有效的 xlsx 工作簿：缺少 xl/_rels/workbook.xml.rels。');
        const relsDoc = parseXml(decodeXmlPart(relsBytes, 'xl/_rels/workbook.xml.rels'));
        const rels = descendants(relsDoc, 'Relationship');
        const targetById = new Map();
        for (const rel of rels) {
            const id = attribute(rel, 'Id');
            const target = attribute(rel, 'Target');
            const mode = attribute(rel, 'TargetMode');
            if (!id || !target)
                continue;
            if (mode === 'External')
                continue;
            targetById.set(id, target);
        }
        const sheetRefs = [];
        const seenNames = new Set();
        for (const sheet of sheetNodes) {
            const name = attribute(sheet, 'name');
            const relId = attribute(sheet, 'id');
            if (!name || !relId)
                invalid('工作簿的工作表清单缺少名称或关系标识。');
            if (seenNames.has(name))
                invalid(`工作簿里工作表名称重复（${name}）。`);
            const target = targetById.get(relId);
            if (!target)
                invalid(`找不到工作表「${name}」对应的文件关系。`);
            const path = resolveSheetPath(target);
            if (!pkg.has(path))
                invalid(`工作簿缺少工作表「${name}」的数据文件（${path}）。`);
            seenNames.add(name);
            sheetRefs.push({ name, path });
        }
        let sharedStrings = [];
        if (pkg.has('xl/sharedStrings.xml')) {
            const sstBytes = pkg.read('xl/sharedStrings.xml');
            const sstDoc = parseXml(decodeXmlPart(sstBytes, 'xl/sharedStrings.xml'));
            const sst = firstChild(sstDoc, 'sst');
            if (!sst)
                invalid('不是有效的 xlsx 工作簿：sharedStrings.xml 缺少 sst 根元素。');
            sharedStrings = childElements(sst, 'si').map((item) => collectTextRuns(item));
        }
        return new XlsxWorkbook(pkg, sheetRefs, sharedStrings);
    }
    sheetNames() {
        return this.sheetRefs.map((sheet) => sheet.name);
    }
    /** 名称精确匹配；找不到返回 undefined，由上层给出可读原因。 */
    readSheet(name) {
        const ref = this.sheetRefs.find((sheet) => sheet.name === name);
        if (!ref)
            return undefined;
        const bytes = this.pkg.read(ref.path);
        if (!bytes)
            invalid(`工作簿缺少工作表「${name}」的数据文件。`);
        const doc = parseXml(decodeXmlPart(bytes, ref.path));
        const sheetRoot = firstChild(doc, 'worksheet');
        if (!sheetRoot)
            invalid(`工作表「${name}」缺少 worksheet 根元素。`);
        const sheetData = firstChild(sheetRoot, 'sheetData');
        const rows = new Map();
        if (!sheetData)
            return rows;
        let lastRowNumber = 0;
        for (const rowNode of childElements(sheetData, 'row')) {
            const rawRowNumber = attribute(rowNode, 'r');
            let rowNumber;
            if (rawRowNumber === undefined) {
                rowNumber = lastRowNumber + 1;
            }
            else {
                if (!/^[1-9][0-9]*$/.test(rawRowNumber))
                    invalid(`工作表「${name}」的行号无效（${rawRowNumber}）。`);
                rowNumber = Number.parseInt(rawRowNumber, 10);
            }
            const rowIndex = rowNumber - 1;
            lastRowNumber = rowNumber;
            let row = rows.get(rowIndex);
            let lastColumn = -1;
            for (const cellNode of childElements(rowNode, 'c')) {
                const ref = attribute(cellNode, 'r');
                let columnIndex;
                if (ref === undefined) {
                    columnIndex = lastColumn + 1;
                }
                else {
                    const match = /^([A-Za-z]+)[1-9][0-9]*$/.exec(ref);
                    if (!match)
                        invalid(`工作表「${name}」的单元格引用无效（${ref}）。`);
                    columnIndex = columnLettersToIndex(match[1]);
                }
                lastColumn = columnIndex;
                const parsed = this.readCell(cellNode, name, columnIndexToLetters(columnIndex) + rowNumber);
                if (parsed === null)
                    continue;
                if (!row) {
                    row = new Map();
                    rows.set(rowIndex, row);
                }
                row.set(columnIndex, parsed);
            }
        }
        return rows;
    }
    readCell(cellNode, sheetName, coordinate) {
        const type = attribute(cellNode, 't') ?? 'n';
        const where = `工作表「${sheetName}」单元格 ${coordinate}`;
        if (type === 'inlineStr') {
            const inline = firstChild(cellNode, 'is');
            if (!inline)
                return null;
            return { value: collectTextRuns(inline), type: 'string' };
        }
        const valueNode = firstChild(cellNode, 'v');
        if (!valueNode)
            return null;
        const raw = valueNode.text;
        if (type === 's') {
            const trimmed = raw.trim();
            if (!/^[0-9]+$/.test(trimmed))
                invalid(`${where} 的共享字符串索引无效。`);
            const index = Number.parseInt(trimmed, 10);
            if (index >= this.sharedStrings.length)
                invalid(`${where} 引用了不存在的共享字符串（${index}）。`);
            return { value: this.sharedStrings[index], type: 'string' };
        }
        if (type === 'str')
            return { value: raw, type: 'string' };
        if (type === 'b') {
            const trimmed = raw.trim().toLowerCase();
            return { value: trimmed === '1' || trimmed === 'true', type: 'boolean' };
        }
        if (type === 'e')
            return { value: raw, type: 'error' };
        if (type === 'd')
            return { value: raw, type: 'string' };
        if (type === 'n') {
            const trimmed = raw.trim();
            if (trimmed === '')
                return null;
            const numeric = Number(trimmed);
            if (!Number.isFinite(numeric))
                invalid(`${where} 的数值无法解析（${trimmed}）。`);
            return { value: numeric, type: 'number' };
        }
        invalid(`${where} 使用了不支持的单元格类型（${type}）。`);
    }
}
