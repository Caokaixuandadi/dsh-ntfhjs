import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { isRecord, resolveInside, sha256Hex, stableStringify, toPosixRelative } from './shared.js';
/** 不进入的目录：依赖/缓存/隐藏目录（含工作台自己的 `.ntfhjs-workbench`）。 */
const SKIP_DIRECTORY_NAMES = new Set(['node_modules', '__pycache__', 'dist', 'build', 'venv', '.venv']);
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_SCANNED_FILES = 6000;
const MAX_DEPTH = 6;
const MAX_ISSUES = 12;
/**
 * 判断房间编号能否安全用作输出文件名的一部分（Windows 规则最严）：
 * 不允许路径分隔符/保留字符/控制字符/首尾空白或点/保留设备名，并限制长度。
 */
export function roomCodeProblem(code) {
    if (!code)
        return '房间编号为空';
    if (code !== code.trim())
        return '房间编号包含首尾空白';
    if (code.length > 80)
        return '房间编号过长';
    if (/[<>:"/\\|?*\u0000-\u001f]/.test(code))
        return '房间编号包含文件名不允许的字符';
    if (/[. ]$/.test(code))
        return '房间编号以点或空格结尾';
    if (code === '.' || code === '..')
        return '房间编号无效';
    const base = code.split('.')[0].toUpperCase();
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(base))
        return '房间编号是 Windows 保留设备名';
    return undefined;
}
function extractRoomArray(parsed) {
    if (Array.isArray(parsed))
        return parsed;
    if (isRecord(parsed) && Array.isArray(parsed.rooms))
        return parsed.rooms;
    return null;
}
/** 解析单个 JSON 文件中的房间数组：元素必须是带非空文本 `code` 的对象，编号不可重复。 */
export function parseRoomFile(text) {
    let parsed;
    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
    }
    catch {
        return { isRoomFile: false, entries: [] };
    }
    const array = extractRoomArray(parsed);
    if (!array || array.length === 0)
        return { isRoomFile: false, entries: [] };
    const entries = [];
    const seen = new Set();
    for (const item of array) {
        if (!isRecord(item))
            return { isRoomFile: false, entries: [] };
        if (typeof item.code !== 'string' || !item.code.trim()) {
            // 有对象数组但没有 code 字段的 JSON（如普通配置表）不是房间参数文件。
            if (entries.length === 0)
                return { isRoomFile: false, entries: [] };
            return { isRoomFile: true, entries: [], problem: '房间数组中有条目缺少编号，已跳过该文件。' };
        }
        const code = item.code;
        if (seen.has(code)) {
            return { isRoomFile: true, entries: [], problem: `房间数组中出现重复编号 ${code}，已跳过该文件。` };
        }
        seen.add(code);
        entries.push({ code, raw: item });
    }
    return { isRoomFile: true, entries };
}
function loadPreference(next, current) {
    if (!current)
        return true;
    if (next.mtimeMs !== current.mtimeMs)
        return next.mtimeMs > current.mtimeMs;
    const score = (rel) => (rel.split('/').includes('03_负荷') ? 1 : 0);
    if (score(next.fileRelPath) !== score(current.fileRelPath))
        return score(next.fileRelPath) > score(current.fileRelPath);
    if (next.fileRelPath.length !== current.fileRelPath.length)
        return next.fileRelPath.length < current.fileRelPath.length;
    return next.fileRelPath > current.fileRelPath;
}
/**
 * 在工程目录范围内组装“房间编号 → 房间输入”目录。
 * 自动发现策略：递归查找工程目录内形如房间数组的 `*.json`（跳过隐藏目录/依赖/校验侧车），
 * 同一编号出现在多份文件中时取文件修改时间最新的一份（时间相同优先 `03_负荷`、较短路径）。
 * 显式指定 `roomInputFile` 时只读该文件（仍必须位于工程目录内）。
 */
export async function buildRoomCatalog(projectDir, roomInputFile) {
    const catalog = { rooms: new Map(), issues: [], scannedFiles: 0, roomFiles: [] };
    const root = path.resolve(projectDir);
    const addIssue = (message) => {
        if (catalog.issues.length < MAX_ISSUES && !catalog.issues.includes(message))
            catalog.issues.push(message);
    };
    let rootIsDirectory = false;
    try {
        rootIsDirectory = (await stat(root)).isDirectory();
    }
    catch {
        rootIsDirectory = false;
    }
    if (!rootIsDirectory) {
        addIssue('工程目录不存在或不可读。');
        return catalog;
    }
    const loadFile = async (abs, rel, mtimeMs) => {
        let text;
        try {
            text = await readFile(abs, 'utf8');
        }
        catch {
            addIssue(`无法读取房间参数文件 ${rel}。`);
            return;
        }
        const parsed = parseRoomFile(text);
        if (!parsed.isRoomFile)
            return;
        catalog.roomFiles.push(rel);
        if (parsed.problem) {
            addIssue(`${rel}：${parsed.problem}`);
            return;
        }
        for (const entry of parsed.entries) {
            const candidate = {
                code: entry.code,
                raw: entry.raw,
                fileRelPath: rel,
                filePath: abs,
                mtimeMs,
                inputSha256: sha256Hex(stableStringify(entry.raw)),
            };
            const current = catalog.rooms.get(entry.code);
            if (loadPreference(candidate, current))
                catalog.rooms.set(entry.code, candidate);
        }
    };
    const explicit = roomInputFile?.trim();
    if (explicit) {
        const abs = resolveInside(root, explicit);
        if (!abs) {
            addIssue('指定的房间参数文件必须位于工程目录内。');
            return catalog;
        }
        try {
            const info = await stat(abs);
            if (!info.isFile()) {
                addIssue(`指定的房间参数文件不存在：${explicit}`);
                return catalog;
            }
            if (info.size <= 0 || info.size > MAX_JSON_BYTES) {
                addIssue(`指定的房间参数文件为空或过大：${explicit}`);
                return catalog;
            }
            await loadFile(abs, toPosixRelative(root, abs), info.mtimeMs);
        }
        catch {
            addIssue(`指定的房间参数文件不存在：${explicit}`);
        }
        return catalog;
    }
    const walk = async (directory, depth) => {
        if (depth > MAX_DEPTH || catalog.scannedFiles >= MAX_SCANNED_FILES)
            return;
        let entries;
        try {
            entries = await readdir(directory, { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
            if (catalog.scannedFiles >= MAX_SCANNED_FILES)
                return;
            // 不跟随符号链接，避免读到工程目录之外。
            if (entry.isSymbolicLink())
                continue;
            const abs = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                if (entry.name.startsWith('.') || SKIP_DIRECTORY_NAMES.has(entry.name.toLowerCase()))
                    continue;
                await walk(abs, depth + 1);
                continue;
            }
            if (!entry.isFile())
                continue;
            const lower = entry.name.toLowerCase();
            if (!lower.endsWith('.json') || lower.endsWith('.verify.json'))
                continue;
            let info;
            try {
                info = await stat(abs);
            }
            catch {
                continue;
            }
            if (!info.isFile() || info.size <= 0 || info.size > MAX_JSON_BYTES)
                continue;
            catalog.scannedFiles += 1;
            await loadFile(abs, toPosixRelative(root, abs), info.mtimeMs);
        }
    };
    await walk(root, 0);
    return catalog;
}
