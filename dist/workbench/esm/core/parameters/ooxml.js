import path from 'node:path/posix';
import { SafeZip } from './zip.js';
const CELL_RE = /<c(?=[\s/>])([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const ATTR_RE = /([A-Za-z_:][\w:.-]*)="([^"]*)"/g;
export function decodeXml(text) {
    return text.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g, (_all, name) => {
        if (name === 'amp')
            return '&';
        if (name === 'lt')
            return '<';
        if (name === 'gt')
            return '>';
        if (name === 'quot')
            return '"';
        if (name === 'apos')
            return "'";
        const code = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _all;
    });
}
export function escapeXml(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}
function attrs(text) {
    const result = {};
    for (const match of text.matchAll(ATTR_RE))
        result[match[1]] = decodeXml(match[2]);
    return result;
}
function attrText(attrsText, name) {
    const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrsText);
    return match ? decodeXml(match[1]) : undefined;
}
export function parseSharedStrings(xml) {
    if (!xml)
        return [];
    const out = [];
    for (const si of xml.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)) {
        let value = '';
        for (const t of si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g))
            value += decodeXml(t[1]);
        out.push(value);
    }
    return out;
}
function parseCell(attrsText, body, shared) {
    const attr = attrs(attrsText);
    if (!attr.r)
        return null;
    const formulaMatch = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
    const formulaAttrs = attrs(formulaMatch?.[1] ?? '');
    const formula = formulaMatch?.[2] !== undefined ? decodeXml(formulaMatch[2]) : undefined;
    const sharedId = formulaAttrs.t === 'shared' ? formulaAttrs.si ?? '0' : undefined;
    const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
    let value = null;
    const type = attr.t ?? 'n';
    if (type === 'inlineStr') {
        let text = '';
        for (const t of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g))
            text += decodeXml(t[1]);
        value = text;
    }
    else if (v) {
        const rawValue = decodeXml(v[1].trim());
        if (rawValue === '')
            value = null;
        else if (type === 's')
            value = shared[Number.parseInt(rawValue, 10)] ?? null;
        else if (type === 'str' || type === 'e')
            value = rawValue;
        else if (type === 'b')
            value = rawValue === '1';
        else {
            const number = Number(rawValue);
            value = Number.isFinite(number) ? number : rawValue;
        }
    }
    return {
        ref: attr.r, value, ...(formula ? { formula } : {}), raw: `<c${attrsText}>${body}</c>`,
        ...(sharedId ? { sharedId, sharedMaster: formula !== undefined } : {}),
    };
}
function columnNumber(letters) {
    let number = 0;
    for (const letter of letters)
        number = number * 26 + letter.charCodeAt(0) - 64;
    return number;
}
function columnLetters(number) {
    let letters = '';
    while (number > 0) {
        const remainder = (number - 1) % 26;
        letters = String.fromCharCode(65 + remainder) + letters;
        number = Math.floor((number - 1) / 26);
    }
    return letters;
}
/** 将共享公式主格的相对行列引用平移到从属格；字符串和带引号的工作表名不参与替换。 */
function shiftSharedFormula(formula, rowDelta, columnDelta) {
    let output = '';
    let index = 0;
    while (index < formula.length) {
        const char = formula[index];
        if (char === '"' || char === "'") {
            let end = index + 1;
            while (end < formula.length) {
                if (formula[end] === char) {
                    if (formula[end + 1] === char)
                        end += 2;
                    else {
                        end += 1;
                        break;
                    }
                }
                else
                    end += 1;
            }
            output += formula.slice(index, end);
            index = end;
            continue;
        }
        const reference = /^(\$?)([A-Z]{1,3})(\$?)([1-9]\d*)/.exec(formula.slice(index));
        const previous = index > 0 ? formula[index - 1] : '';
        if (reference && !/[A-Za-z0-9_.]/.test(previous)) {
            const end = index + reference[0].length;
            const next = formula[end] ?? '';
            if (!/[A-Za-z0-9_.$(]/.test(next)) {
                const column = columnNumber(reference[2]) + (reference[1] ? 0 : columnDelta);
                const row = Number(reference[4]) + (reference[3] ? 0 : rowDelta);
                if (column >= 1 && column <= 16384 && row >= 1 && row <= 1048576) {
                    output += `${reference[1]}${columnLetters(column)}${reference[3]}${row}`;
                    index = end;
                    continue;
                }
            }
        }
        output += char;
        index += 1;
    }
    return output;
}
export function parseWorksheet(xml, shared) {
    const cells = new Map();
    const masters = new Map();
    for (const match of xml.matchAll(CELL_RE)) {
        const cell = parseCell(match[1], match[2] ?? '', shared);
        if (cell) {
            cells.set(cell.ref, cell);
            if (cell.sharedId && cell.sharedMaster)
                masters.set(cell.sharedId, cell);
        }
    }
    for (const cell of cells.values()) {
        if (!cell.sharedId || cell.sharedMaster)
            continue;
        const master = masters.get(cell.sharedId);
        if (!master?.formula)
            continue;
        const masterRef = /^([A-Z]{1,3})(\d+)$/.exec(master.ref);
        const cellRef = /^([A-Z]{1,3})(\d+)$/.exec(cell.ref);
        if (!masterRef || !cellRef)
            continue;
        cell.formula = shiftSharedFormula(master.formula, Number(cellRef[2]) - Number(masterRef[2]), columnNumber(cellRef[1]) - columnNumber(masterRef[1]));
    }
    for (const cell of cells.values()) {
        delete cell.sharedId;
        delete cell.sharedMaster;
    }
    return cells;
}
function styleAttr(attrsText) {
    const style = attrText(attrsText, 's');
    return style === undefined ? '' : ` s="${escapeXml(style)}"`;
}
/** 公式格保留公式本身，只去掉 t 属性与旧缓存，等待 Excel/WPS 重算。 */
export function sanitizeFormulaCell(raw) {
    return raw.replace(/^<c([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)$/, (_all, attr, body = '') => {
        if (!/<f(?:\s|>)/.test(body))
            return raw;
        const cleanAttrs = attr.replace(/\s+t="[^"]*"/g, '');
        return `<c${cleanAttrs}>${body.replace(/<v(?:\s[^>]*)?>[\s\S]*?<\/v>/g, '')}</c>`;
    });
}
export function clearFormulaCaches(xml) {
    return xml.replace(CELL_RE, (all, attr, body = '') => {
        if (!/<f(?:\s|>)/.test(body))
            return all;
        return sanitizeFormulaCell(`<c${attr}>${body}</c>`);
    });
}
/** 只覆盖指定单元格的值节点；保留样式 s。文本以 inlineStr 写入，不触碰 sharedStrings。 */
export function patchCells(xml, replacements) {
    const seen = new Set();
    let output = xml.replace(CELL_RE, (all, attr, body = '') => {
        const ref = attrText(attr, 'r');
        if (!ref || !replacements.has(ref))
            return all;
        seen.add(ref);
        return replacements.get(ref);
    });
    const missing = [...replacements.keys()].filter((ref) => !seen.has(ref));
    for (const ref of missing) {
        const row = /^([A-Z]+)(\d+)$/.exec(ref);
        if (!row)
            throw new Error(`非法单元格引用：${ref}`);
        const rowNumber = row[2];
        const rowRe = new RegExp(`(<row\\b[^>]*\\br="${rowNumber}"[^>]*>)([\\s\\S]*?)(<\\/row>)`);
        if (!rowRe.test(output))
            throw new Error(`工作表缺少第 ${rowNumber} 行，不能写入 ${ref}。`);
        output = output.replace(rowRe, (_m, open, body, close) => `${open}${body}${replacements.get(ref)}${close}`);
    }
    return output;
}
export function makeCellXml(ref, existingRaw, value) {
    const attrMatch = existingRaw ? /^<c([^>]*?)(?:\/>|>)/.exec(existingRaw) : null;
    const style = attrMatch ? styleAttr(attrMatch[1]) : '';
    if (value === null)
        return `<c r="${ref}"${style}/>`;
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw new Error('不能把 NaN/Infinity 写入工作簿。');
        return `<c r="${ref}"${style}><v>${String(value)}</v></c>`;
    }
    return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}
export function ensureFullCalcOnLoad(xml) {
    const existing = /<calcPr\b([^>]*?)(\/?)>/.exec(xml);
    if (existing) {
        let body = existing[1].replace(/\s+fullCalcOnLoad="[^"]*"/, '');
        body = `${body} fullCalcOnLoad="1"`;
        return xml.replace(existing[0], `<calcPr${body}${existing[2]}>`);
    }
    return xml.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
}
export function workbookSheets(zip) {
    const workbook = zip.read('xl/workbook.xml')?.toString('utf8');
    const rels = zip.read('xl/_rels/workbook.xml.rels')?.toString('utf8');
    if (!workbook || !rels)
        throw new Error('工作簿缺少 workbook.xml 或其关系文件。');
    const relTargets = new Map();
    for (const rel of rels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
        const id = attrText(rel[1], 'Id');
        const target = attrText(rel[1], 'Target');
        if (id && target)
            relTargets.set(id, target);
    }
    const sheets = [];
    for (const sheet of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
        const name = attrText(sheet[1], 'name');
        const id = attrText(sheet[1], 'r:id');
        if (!name || !id)
            continue;
        const target = relTargets.get(id);
        if (!target)
            throw new Error(`工作表「${name}」缺少关系目标。`);
        const resolved = target.startsWith('/') ? target.slice(1) : path.normalize(path.join('xl', target));
        sheets.push({ name, path: resolved });
    }
    return sheets;
}
export function openMainWorkbook(bytes) {
    const zip = SafeZip.parse(bytes);
    const sheets = workbookSheets(zip);
    if (sheets.length === 0)
        throw new Error('工作簿没有工作表。');
    const main = sheets[0];
    const worksheetXml = zip.read(main.path)?.toString('utf8');
    if (!worksheetXml)
        throw new Error(`第一张工作表「${main.name}」的内容缺失。`);
    const shared = parseSharedStrings(zip.read('xl/sharedStrings.xml')?.toString('utf8'));
    return { zip, sheets, shared, cells: parseWorksheet(worksheetXml, shared), worksheetXml };
}
export function columnOf(letter, row) {
    return `${letter}${row}`;
}
