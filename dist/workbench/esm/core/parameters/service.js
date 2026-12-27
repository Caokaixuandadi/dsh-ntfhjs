import { createHash, randomBytes } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { WorkbenchError } from '../../contracts/errors.js';
import { runExclusive } from '../../host/projects/atomic.js';
import { adapterFor } from './schema.js';
import { clearFormulaCaches, ensureFullCalcOnLoad, makeCellXml, openMainWorkbook, patchCells } from './ooxml.js';
export const PARAMETER_HANDOFF_SEGMENTS = ['工作台记录', '输入'];
export const PARAMETER_STATE_SCHEMA_VERSION = 1;
export const PARAMETER_KINDS = ['enclosure', 'heat'];
const STATE_LABELS = {
    waiting_source: '等待预填工作簿',
    ready_to_import: '找到预填工作簿，可导入工作台',
    ready: '已导入工作台工作副本',
    draft: '草稿已自动保存，尚未发布',
    published: '已发布到交接工作簿',
    external_changed: '交接文件已在外部改变，需要重新导入后再编辑发布',
    missing_source: '交接工作簿缺失，未自动覆盖或重建',
    conflict: '草稿发生并发冲突，请刷新或放弃草稿后重试',
    invalid_template: '预填工作簿不符合支持的模板结构',
};
function fingerprint(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
function isPlainRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function isJsonPrimitive(value) {
    return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}
function assertKind(kind) {
    if (kind !== 'enclosure' && kind !== 'heat')
        throw new WorkbenchError('INVALID_INPUT', '参数录入表类型必须是围护结构或室内热源。');
}
function rowId(kind, rowNumber) {
    return `${kind}:${rowNumber}`;
}
/**
 * Excel/WPS 中常把数字保存成文本单元格。真实 v7/v18 模板里这些值仍是数字输入；
 * 读取后只在内存中按数字解释，无法解析的文本原样保留交给校验器报 INVALID_NUMBER。
 * 未修改的原始文本不会造成丢数据：发布只覆盖本次用户改动过的格子。
 */
function numericCellValue(field, value) {
    if (field.control !== 'number' || typeof value !== 'string' || value.trim() === '')
        return value;
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : value;
}
function handoffRelative(kind) {
    return [...PARAMETER_HANDOFF_SEGMENTS, adapterFor(kind).workbookFileName].join('/');
}
function stateFileBase(kind) {
    return `parameter-${kind}`;
}
function errorCode(error) {
    return typeof error?.code === 'string' ? String(error.code) : '';
}
async function hashFileIfExists(file) {
    try {
        return fingerprint(await fsp.readFile(file));
    }
    catch (error) {
        if (errorCode(error) === 'ENOENT')
            return null;
        throw new WorkbenchError('INVALID_INPUT', '工作簿无法读取，请检查文件权限或是否被其他程序独占打开。', { reason: errorCode(error) || 'READ_FAILED' });
    }
}
async function pathIsFile(file) {
    try {
        return (await fsp.stat(file)).isFile();
    }
    catch (error) {
        if (errorCode(error) === 'ENOENT')
            return false;
        throw new WorkbenchError('INVALID_INPUT', '无法访问工作台记录目录，请检查文件权限。', { reason: errorCode(error) || 'STAT_FAILED' });
    }
}
async function writeBytesAtomic(target, bytes, beforeReplace) {
    const directory = path.dirname(target);
    await fsp.mkdir(directory, { recursive: true });
    const temp = path.join(directory, `.${path.basename(target)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
    let handle;
    try {
        handle = await fsp.open(temp, 'wx', 0o600);
        await handle.writeFile(bytes);
        await handle.sync();
        await handle.close();
        handle = undefined;
        if (beforeReplace)
            await beforeReplace();
        for (let attempt = 0;; attempt += 1) {
            try {
                await fsp.rename(temp, target);
                break;
            }
            catch (error) {
                if (process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error)) && attempt < 5) {
                    await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1)));
                    continue;
                }
                throw error;
            }
        }
    }
    catch (error) {
        if (handle) {
            try {
                await handle.close();
            }
            catch { /* 清理阶段尽力而为 */ }
        }
        try {
            await fsp.unlink(temp);
        }
        catch { /* 临时文件可能尚未创建 */ }
        throw error;
    }
}
function emptyOverrides() {
    return {};
}
function normalizeOverrideMap(raw, adapter) {
    if (raw === undefined)
        return emptyOverrides();
    if (!isPlainRecord(raw))
        throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数草稿结构已损坏。');
    const out = {};
    const fields = new Map(adapter.fields.map((field) => [field.key, field]));
    for (const [id, rowChanges] of Object.entries(raw)) {
        const match = new RegExp(`^${adapter.kind}:(\\d+)$`).exec(id);
        if (!match || !isPlainRecord(rowChanges))
            throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数草稿的行标识已损坏。');
        const rowNumber = Number(match[1]);
        if (!Number.isInteger(rowNumber) || rowNumber < adapter.firstRow || rowNumber > adapter.lastRow)
            throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数草稿的行号超出模板范围。');
        const row = {};
        for (const [key, value] of Object.entries(rowChanges)) {
            const field = fields.get(key);
            if (!field || !isJsonPrimitive(value))
                throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数草稿包含无效字段。');
            row[key] = value;
        }
        if (Object.keys(row).length > 0)
            out[id] = row;
    }
    return out;
}
function normalizeState(raw, kind) {
    const adapter = adapterFor(kind);
    if (!isPlainRecord(raw) || raw.schemaVersion !== PARAMETER_STATE_SCHEMA_VERSION || raw.kind !== kind ||
        typeof raw.importedAt !== 'string' || !Number.isInteger(raw.revision) || raw.revision < 0 ||
        typeof raw.lastKnownHandoffFingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(raw.lastKnownHandoffFingerprint) ||
        (raw.publishedAt !== null && typeof raw.publishedAt !== 'string') ||
        (raw.draftUpdatedAt !== null && typeof raw.draftUpdatedAt !== 'string') ||
        typeof raw.conflict !== 'boolean') {
        throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数录入状态已损坏；为避免误覆盖，已停止读取。');
    }
    const state = {
        schemaVersion: PARAMETER_STATE_SCHEMA_VERSION,
        kind,
        importedAt: raw.importedAt,
        revision: raw.revision,
        publishedOverrides: normalizeOverrideMap(raw.publishedOverrides, adapter),
        draftOverrides: normalizeOverrideMap(raw.draftOverrides, adapter),
        lastKnownHandoffFingerprint: raw.lastKnownHandoffFingerprint,
        publishedAt: raw.publishedAt,
        draftUpdatedAt: raw.draftUpdatedAt,
        conflict: raw.conflict,
    };
    if (raw.invalidTemplate !== undefined) {
        if (!isPlainRecord(raw.invalidTemplate) || typeof raw.invalidTemplate.message !== 'string' || typeof raw.invalidTemplate.fingerprint !== 'string' || typeof raw.invalidTemplate.at !== 'string') {
            throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数模板错误状态已损坏。');
        }
        state.invalidTemplate = { message: raw.invalidTemplate.message, fingerprint: raw.invalidTemplate.fingerprint, at: raw.invalidTemplate.at };
    }
    if (raw.pendingPublish !== undefined) {
        const pending = raw.pendingPublish;
        if (!isPlainRecord(pending) || typeof pending.newHash !== 'string' || !/^[0-9a-f]{64}$/.test(pending.newHash) || typeof pending.publishedAt !== 'string') {
            throw new WorkbenchError('STORAGE_CORRUPT', '工作台待确认发布记录已损坏。');
        }
        state.pendingPublish = { newHash: pending.newHash, overrides: normalizeOverrideMap(pending.overrides, adapter), publishedAt: pending.publishedAt };
    }
    return state;
}
function overrideHasValue(row) {
    return !!row && Object.keys(row).length > 0;
}
function overridesEmpty(overrides) {
    return !Object.values(overrides).some(overrideHasValue);
}
function rowOverrides(overrides, id) {
    return overrides[id] ?? {};
}
function same(a, b) {
    return a === b || (a == null && b == null);
}
function schemaIssue(message, rowNumber, key) {
    return {
        roomId: null,
        roomLabel: rowNumber === undefined ? '模板结构' : `第 ${rowNumber} 行`,
        fieldKey: key ?? null,
        severity: 'error',
        code: 'INVALID_TEMPLATE',
        message,
    };
}
function templateInvalidMessage(error) {
    if (error instanceof WorkbenchError)
        return error.message;
    if (error instanceof Error && error.message)
        return error.message;
    return '工作簿损坏，无法解析为支持的 v7 / v18 模板。';
}
/**
 * 只接受真实模板的结构，不把结构错配的“看起来像 Excel”的文件写回正式位置。
 * 对公式蓝图逐行核对，避免丢掉自动列或把别的工作簿误当模板。
 */
function validateTemplateStructure(book, adapter) {
    if (book.sheets[0]?.name !== adapter.sheetName)
        throw new Error(`第一张工作表应为「${adapter.sheetName}」，实际为「${book.sheets[0]?.name ?? '（空）'}」。`);
    const headerRow = adapter.firstRow - 1;
    for (const field of adapter.fields) {
        const header = book.cells.get(`${field.column}${headerRow}`);
        if (!header || header.formula || typeof header.value !== 'string' || !header.value.trim())
            throw new Error(`模板缺少表头「${field.column}${headerRow}」（${field.label}）；文件可能不是受支持的 ${adapter.title} ${adapter.version}。`);
    }
    for (let row = adapter.firstRow; row <= adapter.lastRow; row += 1) {
        if (adapter.kind === 'enclosure') {
            const volume = book.cells.get(`E${row}`);
            const rate = book.cells.get(`AF${row}`);
            const volumeFormula = volume?.formula?.replace(/\s+/g, '');
            const rateFormula = rate?.formula?.replace(/\s+/g, '');
            if (!volumeFormula || volumeFormula !== `IF(OR($C${row}="",$D${row}=""),"",$C${row}*$D${row})`)
                throw new Error(`模板公式蓝图不完整：E${row} 应为体积自动公式。`);
            if (!rateFormula || rateFormula !== `IF($AA${row}="无外门","",IF($AA${row}="一道门",65*$AB${row},IF($AA${row}="两道门（有门斗）",80*$AB${row},IF($AA${row}="三道门（两个门斗）",60*$AB${row},500))))`)
                throw new Error(`模板公式蓝图不完整：AF${row} 应为外门附加率自动公式。`);
        }
        else {
            const g = book.cells.get(`G${row}`);
            const i = book.cells.get(`I${row}`);
            const j = book.cells.get(`J${row}`);
            const k = book.cells.get(`K${row}`);
            const l = book.cells.get(`L${row}`);
            const m = book.cells.get(`M${row}`);
            // 客房/病房的 G 列允许按模板说明直接填人数；发布/重新导入的合法工作簿
            // 在这里是正数常量，而不是原公式。其它行仍必须是模板公式。
            const roomFunction = book.cells.get(`D${row}`)?.value;
            const headcountOverride = !g?.formula && typeof g?.value === 'number' && g.value > 0 &&
                (roomFunction === '客房' || roomFunction === '病房');
            if ((!g?.formula?.includes(`$D${row}`) && !headcountOverride) || !i?.formula?.includes(`$H${row}`) || !j?.formula?.includes(`$H${row}`) ||
                !k?.formula?.includes(`$H${row}`) || !l?.formula?.includes(`$D${row}`) || !m?.formula?.includes(`$C${row}`) || !m.formula.includes(`$G${row}`)) {
                throw new Error(`模板公式蓝图不完整：第 ${row} 行的 G/I/J/K/L/M 自动列已缺失或被改写。`);
            }
            if (typeof book.cells.get(`AG${row}`)?.value !== 'number' || typeof book.cells.get(`AH${row}`)?.value !== 'number')
                throw new Error(`模板默认参数缺失：第 ${row} 行的食物单位散热/散湿（AG/AH）不完整。`);
        }
    }
}
function buildStateMessage(adapter, state, workingExists, sourceExists, sourceChanged) {
    if (!workingExists) {
        if (!sourceExists)
            return { state: 'waiting_source', message: `尚未找到预填工作簿 ${adapter.workbookFileName}。可先按既有流程把真实模板副本预填到「工作台记录/输入」，再回来导入；本工作台不会自动覆盖预填文件。` };
        if (state?.invalidTemplate)
            return { state: 'invalid_template', message: state.invalidTemplate.message };
        return { state: 'ready_to_import', message: `已找到 ${adapter.workbookFileName}。明确确认导入后，工作台只读取并复制它，所有草稿与发布都使用工作台工作副本；不改写未发布的源文件。` };
    }
    if (!state)
        return { state: 'invalid_template', message: '找到工作副本蓝图，但缺少对应状态；请重新导入真实模板副本。' };
    if (!sourceExists)
        return { state: 'missing_source', message: `交接位置已找不到 ${adapter.workbookFileName}。工作台不会静默重建；请把交接文件恢复后刷新，或重新导入。` };
    if (sourceChanged)
        return { state: 'external_changed', message: `${adapter.workbookFileName} 在最近一次导入/发布后被外部修改。为避免覆盖人工在 Excel 中的成果，工作台不会直接发布；请核对后明确重新导入。` };
    if (state.conflict)
        return { state: 'conflict', message: '另一个窗口或已过期的版本修改了此表单。已保留磁盘上的最新草稿；请刷新读取后再提交，或放弃草稿重来。' };
    if (!overridesEmpty(state.draftOverrides))
        return { state: 'draft', message: '草稿已自动保存到本工程工作区；尚未发布到交接工作簿。' };
    if (state.publishedAt)
        return { state: 'published', message: `已原子发布到固定交接位置「${handoffRelative(adapter.kind)}」；已保留模板公式并安排 Excel/WPS 重新计算。` };
    return { state: 'ready', message: '工作副本已导入并校验模板结构。可开始录入；保存草稿不会修改交接工作簿，需点击发布才写回。' };
}
function buildSummary(adapter, state, workingExists, sourceExists, sourceChanged, errors = [], warnings = []) {
    const display = buildStateMessage(adapter, state, workingExists, sourceExists, sourceChanged);
    const dirty = !!state && !overridesEmpty(state.draftOverrides);
    const canImport = !workingExists ? sourceExists : sourceExists && sourceChanged;
    return {
        kind: adapter.kind,
        title: adapter.title,
        version: adapter.version,
        workbookFileName: adapter.workbookFileName,
        handoffPath: handoffRelative(adapter.kind),
        state: display.state,
        stateLabel: STATE_LABELS[display.state],
        message: display.message,
        canImport,
        canEdit: workingExists && !!state,
        canPublish: workingExists && !!state && !sourceChanged && sourceExists && !state.conflict && !state.pendingPublish && display.state !== 'invalid_template',
        isDirty: dirty,
        sourceChanged,
        conflict: !!state?.conflict,
        draftRevision: state?.revision ?? 0,
        updatedAt: state?.draftUpdatedAt ?? state?.publishedAt ?? null,
        publishedAt: state?.publishedAt ?? null,
        errors: errors.length,
        warnings: warnings.length,
        requiresExcelRecalculation: workingExists,
    };
}
export function createParameterService(deps) {
    if (!deps || typeof deps.getProject !== 'function')
        throw new TypeError('createParameterService 需要 getProject。');
    const now = deps.now ?? (() => new Date());
    const timestamp = () => now().toISOString();
    async function scopeOf(projectId) {
        const project = await deps.getProject(projectId);
        if (deps.getScope)
            return deps.getScope(projectId);
        // 延迟导入避免纯 OOXML 单元测试反向依赖 Host 项目库。
        const { createProjectLibrary } = await import('../../host/projects/index.js');
        void createProjectLibrary;
        throw new WorkbenchError('INTERNAL_ERROR', '参数服务缺少项目状态作用域。');
    }
    async function lock(projectId, kind, task) {
        assertKind(kind);
        const adapter = adapterFor(kind);
        const scope = await scopeOf(projectId);
        return runExclusive(`parameter:${scope.directory}:${kind}`, async () => {
            await fsp.mkdir(scope.directory, { recursive: true });
            const paths = {
                stateFile: `${stateFileBase(kind)}.state.json`,
                blueprintFile: `${stateFileBase(kind)}.blueprint.xlsx`,
            };
            return task(adapter, paths, scope);
        });
    }
    async function handoffPath(projectId, kind) {
        const project = await deps.getProject(projectId);
        return path.join(project.directory, ...PARAMETER_HANDOFF_SEGMENTS, adapterFor(kind).workbookFileName);
    }
    async function readState(scope, paths, kind) {
        const raw = await scope.readJson(paths.stateFile);
        return raw === undefined ? undefined : normalizeState(raw, kind);
    }
    async function finalizePending(scope, paths, adapter, state, handoffFile, keepExistingFile) {
        if (!state.pendingPublish)
            return state;
        const pending = state.pendingPublish;
        const current = keepExistingFile ? pending.newHash : await hashFileIfExists(handoffFile);
        let next;
        if (current === pending.newHash) {
            next = {
                ...state,
                publishedOverrides: pending.overrides,
                draftOverrides: {},
                lastKnownHandoffFingerprint: pending.newHash,
                publishedAt: pending.publishedAt,
                draftUpdatedAt: null,
                conflict: false,
                revision: state.revision + 1,
            };
            delete next.pendingPublish;
        }
        else {
            next = { ...state };
            delete next.pendingPublish;
        }
        await scope.writeJson(paths.stateFile, next);
        return next;
    }
    async function recoverPending(scope, paths, adapter, state, handoffFile) {
        if (!state.pendingPublish)
            return state;
        return finalizePending(scope, paths, adapter, state, handoffFile, false);
    }
    async function loadBlueprint(scope, paths) {
        let bytes;
        try {
            bytes = await fsp.readFile(scope.filePath(paths.blueprintFile));
        }
        catch (error) {
            throw new WorkbenchError('STORAGE_CORRUPT', '工作台参数工作副本蓝图已丢失；请明确重新导入真实模板副本。', { reason: errorCode(error) || 'MISSING_BLUEPRINT' });
        }
        return openMainWorkbook(bytes);
    }
    function normalizeWritableChange(adapter, state, reservedD, fieldKey, value) {
        if (adapter.kind === 'heat' && fieldKey === 'G') {
            const normalized = adapter.normalize('G', value);
            if (normalized === null)
                return null;
            if (typeof normalized !== 'number' || normalized <= 0)
                throw new Error('仅客房/病房可填写 G 列人数，且须为正数。');
            if (!(reservedD === '客房' || reservedD === '病房'))
                throw new Error('G 列是模板自动人员密度列；只有房间功能为「客房」或「病房」时才可直接填写人数。');
            return normalized;
        }
        try {
            return adapter.normalize(fieldKey, value);
        }
        catch (error) {
            throw new Error(error instanceof Error ? error.message : '字段值无效。');
        }
    }
    async function buildRows(book, adapter, state) {
        const rows = [];
        for (let rowNumber = adapter.firstRow; rowNumber <= adapter.lastRow; rowNumber += 1) {
            const id = rowId(adapter.kind, rowNumber);
            const published = rowOverrides(state.publishedOverrides, id);
            const draft = rowOverrides(state.draftOverrides, id);
            const combined = { ...published, ...draft };
            const values = {};
            const rawValues = {};
            for (const field of adapter.fields) {
                const cell = book.cells.get(`${field.column}${rowNumber}`);
                const base = !cell || cell.formula ? null : numericCellValue(field, cell.value);
                rawValues[field.key] = Object.prototype.hasOwnProperty.call(combined, field.key) ? combined[field.key] : base;
            }
            const countable = adapter.kind === 'heat' && (rawValues.D === '客房' || rawValues.D === '病房');
            for (const field of adapter.fields) {
                if (adapter.kind === 'heat' && field.key === 'G') {
                    // 重新导入已发布工作簿时，合法人数是无公式的正数常量；不能只认草稿/发布覆盖层。
                    values.G = countable ? rawValues.G ?? null : null;
                }
                else {
                    values[field.key] = rawValues[field.key] ?? null;
                }
            }
            const active = adapter.isActive(rawValues);
            // G 是条件列：普通过程房间为模板密度公式，只有客房/病房才由用户直接填人数。
            // 因此不能把静态字段元数据的 readonly 原样传给界面，必须按当前行功能计算。
            const readonlySet = new Set(adapter.fields.filter((field) => field.readonly && !(adapter.kind === 'heat' && field.key === 'G')).map((field) => field.key));
            if (adapter.kind === 'heat' && !countable)
                readonlySet.add('G');
            const readonlyFields = [...readonlySet];
            const options = {};
            for (const field of adapter.fields) {
                if (field.control === 'select')
                    options[field.key] = adapter.optionsFor(field.key, rawValues);
            }
            const name = typeof rawValues.A === 'string' && rawValues.A.trim() ? rawValues.A.trim() : `第 ${rowNumber} 行（空白）`;
            const references = active ? adapter.fields.filter((field) => !readonlySet.has(field.key) && values[field.key] !== null && values[field.key] !== '')
                .map((field) => ({ label: `${field.label}（${field.column}${rowNumber}${field.unit ? `，${field.unit}` : ''}）`, value: String(values[field.key]) })) : [];
            const suggestions = active
                ? adapter.suggestionsFor({ id, rowNumber, active, values: rawValues, readonlyFields }).filter((item) => !readonlySet.has(item.fieldKey) && adapter.fields.some((field) => field.key === item.fieldKey))
                : [];
            const row = {
                id, rowNumber, roomLabel: name, active, values, readonlyFields, options, references,
                suggestions,
                issues: [],
            };
            rows.push(row);
        }
        const activeRows = rows.filter((row) => row.active);
        const issues = adapter.validate(activeRows.map((row) => ({ id: row.id, rowNumber: row.rowNumber, active: row.active, values: row.values, readonlyFields: row.readonlyFields })));
        for (const issue of issues) {
            const row = issue.roomId ? rows.find((candidate) => candidate.id === issue.roomId) : undefined;
            if (row)
                row.issues.push(issue);
        }
        // 字段级校验在前，整表级（例如没有录入任何房间）在后。
        const rowOrder = new Map(rows.map((row, index) => [row.id, index]));
        issues.sort((a, b) => {
            if (a.severity !== b.severity)
                return a.severity === 'error' ? -1 : 1;
            const ai = a.roomId ? rowOrder.get(a.roomId) ?? 9999 : 10000;
            const bi = b.roomId ? rowOrder.get(b.roomId) ?? 9999 : 10000;
            return ai - bi;
        });
        for (const row of rows)
            row.issues.sort((a, b) => a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1);
        return { rows, issues };
    }
    async function detail(projectId, kind) {
        return lock(projectId, kind, async (adapter, paths, scope) => {
            const handoffFile = await handoffPath(projectId, kind);
            let state = await readState(scope, paths, kind);
            const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
            const working = !!state && hasBlueprint;
            if (state && hasBlueprint)
                state = await recoverPending(scope, paths, adapter, state, handoffFile);
            const sourceHash = await hashFileIfExists(handoffFile);
            const sourceExists = sourceHash !== null;
            const sourceChanged = working && state !== undefined && sourceHash !== state.lastKnownHandoffFingerprint;
            const summary = buildSummary(adapter, state, working, sourceExists, sourceChanged);
            if (!working || !state) {
                return { ...summary, fields: adapter.fields, rows: [], issues: [], importSource: sourceExists ? handoffRelative(kind) : null };
            }
            let book;
            try {
                book = await loadBlueprint(scope, paths);
            }
            catch (error) {
                const message = error instanceof Error ? error.message : '无法读取工作副本。';
                return { ...summary, state: 'invalid_template', stateLabel: STATE_LABELS.invalid_template, message, canEdit: false, canPublish: false, fields: adapter.fields, rows: [], issues: [], importSource: handoffRelative(kind) };
            }
            const { rows, issues } = await buildRows(book, adapter, state);
            const errors = issues.filter((issue) => issue.severity === 'error');
            const warnings = issues.filter((issue) => issue.severity === 'warning');
            const finalSummary = buildSummary(adapter, state, working, sourceExists, sourceChanged, errors, warnings);
            return {
                ...finalSummary,
                fields: adapter.fields,
                rows,
                issues,
                importSource: state.importedAt ? handoffRelative(kind) : null,
            };
        });
    }
    async function summaries(projectId) {
        const items = [];
        for (const kind of PARAMETER_KINDS) {
            const adapter = adapterFor(kind);
            const value = await lock(projectId, kind, async (_adapter, paths, scope) => {
                const handoffFile = await handoffPath(projectId, kind);
                let state = await readState(scope, paths, kind);
                const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
                const working = !!state && hasBlueprint;
                if (state && hasBlueprint)
                    state = await recoverPending(scope, paths, adapter, state, handoffFile);
                const sourceHash = await hashFileIfExists(handoffFile);
                const sourceExists = sourceHash !== null;
                const sourceChanged = working && state !== undefined && sourceHash !== state.lastKnownHandoffFingerprint;
                return buildSummary(adapter, state, working, sourceExists, sourceChanged);
            });
            items.push(value);
        }
        const hasErrors = items.some((item) => item.state === 'invalid_template' || item.state === 'missing_source' || item.state === 'external_changed' || item.state === 'conflict');
        return {
            projectId, items,
            notice: hasErrors
                ? '存在需处理的参数表状态：请先查看对应提示，避免覆盖外部修改。'
                : '两张表都使用固定交接位置的真实预填工作簿。草稿只保存在本工程工作台；发布才写回交接工作簿，阶段进度不会自动改变。',
        };
    }
    async function importWorkbook(projectId, kind) {
        await lock(projectId, kind, async (adapter, paths, scope) => {
            const handoffFile = await handoffPath(projectId, kind);
            let state = await readState(scope, paths, kind);
            const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
            if (state && hasBlueprint)
                state = await recoverPending(scope, paths, adapter, state, handoffFile);
            let bytes;
            try {
                bytes = await fsp.readFile(handoffFile);
            }
            catch (error) {
                if (errorCode(error) === 'ENOENT')
                    throw new WorkbenchError('INVALID_INPUT', `尚未找到固定交接位置的 ${adapter.workbookFileName}。请先按既有流程准备预填工作簿。`, { reason: 'SOURCE_MISSING' });
                throw new WorkbenchError('INVALID_INPUT', '预填工作簿无法读取，请检查文件权限或是否被其他程序独占打开。', { reason: errorCode(error) || 'READ_FAILED' });
            }
            const hash = fingerprint(bytes);
            const working = !!state && hasBlueprint;
            if (working && state && !state.invalidTemplate && hash === state.lastKnownHandoffFingerprint) {
                throw new WorkbenchError('INVALID_INPUT', '工作副本已存在；无需重复导入。若要放弃内部草稿，请使用「放弃草稿」；仅当交接文件在外部改变时才重新导入。', { reason: 'ALREADY_IMPORTED' });
            }
            try {
                const book = openMainWorkbook(bytes);
                validateTemplateStructure(book, adapter);
            }
            catch (error) {
                const message = `无法导入 ${adapter.workbookFileName}：${templateInvalidMessage(error)} 请确认它是真实 ${adapter.title} ${adapter.version} 的副本；其他版本或改坏公式蓝图的文件不会被写回。`;
                const invalidState = state ? { ...state, invalidTemplate: { message, fingerprint: hash, at: timestamp() }, conflict: false } : undefined;
                if (invalidState && !hasBlueprint)
                    await scope.writeJson(paths.stateFile, invalidState);
                // 无工作副本时，把无效模板状态单独保存为可列出的状态；不会生成蓝图或写入工程文件。
                if (!hasBlueprint) {
                    const record = {
                        schemaVersion: PARAMETER_STATE_SCHEMA_VERSION, kind, importedAt: '', revision: 0,
                        publishedOverrides: {}, draftOverrides: {}, lastKnownHandoffFingerprint: hash, publishedAt: null, draftUpdatedAt: null, conflict: false,
                        invalidTemplate: { message, fingerprint: hash, at: timestamp() },
                    };
                    await scope.writeJson(paths.stateFile, record);
                }
                throw new WorkbenchError('INVALID_INPUT', message, { reason: 'INVALID_TEMPLATE' });
            }
            await writeBytesAtomic(scope.filePath(paths.blueprintFile), bytes);
            const next = {
                schemaVersion: PARAMETER_STATE_SCHEMA_VERSION, kind, importedAt: timestamp(), revision: 0,
                publishedOverrides: {}, draftOverrides: {}, lastKnownHandoffFingerprint: hash, publishedAt: null, draftUpdatedAt: null, conflict: false,
            };
            await scope.writeJson(paths.stateFile, next);
            return next;
        });
        return detail(projectId, kind);
    }
    function parseSaveInput(input, adapter) {
        if (!isPlainRecord(input) || !Number.isInteger(input.revision) || input.revision < 0 || !Array.isArray(input.changes)) {
            throw new WorkbenchError('INVALID_INPUT', '保存草稿的输入必须是含 revision 与 changes 数组的对象。');
        }
        if (input.changes.length > 3000)
            throw new WorkbenchError('INVALID_INPUT', '一次提交的修改过多；请分批保存。');
        const changes = [];
        for (const raw of input.changes) {
            if (!isPlainRecord(raw) || typeof raw.roomId !== 'string' || typeof raw.fieldKey !== 'string' || !isJsonPrimitive(raw.value)) {
                throw new WorkbenchError('INVALID_INPUT', '每条草稿修改必须包含后端签发的 roomId、合法字段名及文本/数字/null 值。');
            }
            const match = new RegExp(`^${adapter.kind}:(\\d+)$`).exec(raw.roomId);
            const rowNumber = match ? Number(match[1]) : NaN;
            if (!match || !Number.isInteger(rowNumber) || rowNumber < adapter.firstRow || rowNumber > adapter.lastRow) {
                throw new WorkbenchError('INVALID_INPUT', '草稿行标识不是本表模板签发的有效行，不能写入任意单元格。');
            }
            if (!adapter.fields.some((field) => field.key === raw.fieldKey))
                throw new WorkbenchError('INVALID_INPUT', `未知参数字段：${raw.fieldKey}`);
            changes.push({ roomId: raw.roomId, fieldKey: raw.fieldKey, value: raw.value });
        }
        return { revision: input.revision, changes };
    }
    async function saveDraft(projectId, kind, input) {
        await lock(projectId, kind, async (adapter, paths, scope) => {
            const handoffFile = await handoffPath(projectId, kind);
            let state = await readState(scope, paths, kind);
            const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
            if (!state || !hasBlueprint)
                throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本，不能保存草稿。请先导入预填工作簿。', { reason: 'NOT_IMPORTED' });
            state = await recoverPending(scope, paths, adapter, state, handoffFile);
            const parsed = parseSaveInput(input, adapter);
            if (parsed.revision !== state.revision) {
                const conflictState = { ...state, conflict: true };
                await scope.writeJson(paths.stateFile, conflictState);
                throw new WorkbenchError('INVALID_INPUT', '草稿已被另一个窗口或较新的版本更新，本次修改未保存。请刷新读取最新草稿后再提交。', { reason: 'REVISION_CONFLICT', currentRevision: state.revision });
            }
            const book = await loadBlueprint(scope, paths);
            const draft = {};
            for (const [id, row] of Object.entries(state.draftOverrides))
                draft[id] = { ...row };
            const changes = parsed.changes;
            // 先应用非 G 的改动，使同一批中的 C/D 能影响随后的 G 校验与自动清理。
            for (const change of changes.filter((item) => item.fieldKey !== 'G')) {
                const rowNumber = Number(change.roomId.split(':')[1]);
                const row = draft[change.roomId] ?? {};
                let normalized;
                try {
                    normalized = normalizeWritableChange(adapter, state, undefined, change.fieldKey, change.value);
                }
                catch (error) {
                    throw new WorkbenchError('INVALID_INPUT', error instanceof Error ? error.message : '字段值无效。');
                }
                if (adapter.kind === 'heat' && change.fieldKey === 'C' && normalized !== '居民医疗') {
                    // 模板仍用「居民医疗」作为内部值；保留真实枚举，不支持虚构别名。
                }
                const cell = book.cells.get(`${change.fieldKey}${rowNumber}`);
                const base = cell && !cell.formula ? cell.value : null;
                // 草稿是相对“已发布内容”的差异，而不是相对蓝图模板的差异。
                // 这样已发布值也能被改回模板原值，而不会被误删成“继承已发布值”。
                const publishedRow = rowOverrides(state.publishedOverrides, change.roomId);
                const effectiveBase = Object.prototype.hasOwnProperty.call(publishedRow, change.fieldKey) ? publishedRow[change.fieldKey] : base;
                if (same(normalized, effectiveBase))
                    delete row[change.fieldKey];
                else
                    row[change.fieldKey] = normalized;
                if (Object.keys(row).length === 0)
                    delete draft[change.roomId];
                else
                    draft[change.roomId] = row;
            }
            // 清理：建筑类型/房间功能改动后不再满足客房/病房时，模板 G 列公式自动接管，删除旧人数覆盖。
            if (adapter.kind === 'heat') {
                for (const ch of changes) {
                    const rowNumber = Number(ch.roomId.split(':')[1]);
                    const published = rowOverrides(state.publishedOverrides, ch.roomId);
                    let fn = published.D;
                    const baseD = book.cells.get(`D${rowNumber}`);
                    if (fn === undefined || fn === null)
                        fn = baseD && !baseD.formula ? baseD.value : null;
                    if (Object.prototype.hasOwnProperty.call(draft[ch.roomId] ?? {}, 'D'))
                        fn = draft[ch.roomId].D;
                    if (fn !== '客房' && fn !== '病房' && draft[ch.roomId]) {
                        // 已发布人数也要被这次功能变更覆盖掉；保留显式空值，防止取消/改回功能时
                        // 未保存的旧人数重新出现。发布时会清除这条 G 覆盖。
                        if (Object.prototype.hasOwnProperty.call(published, 'G'))
                            draft[ch.roomId].G = null;
                        else
                            delete draft[ch.roomId].G;
                        if (Object.keys(draft[ch.roomId]).length === 0)
                            delete draft[ch.roomId];
                    }
                }
            }
            for (const change of changes.filter((item) => item.fieldKey === 'G')) {
                if (adapter.kind !== 'heat')
                    continue;
                const rowNumber = Number(change.roomId.split(':')[1]);
                const publishedD = rowOverrides(state.publishedOverrides, change.roomId).D;
                const baseD = book.cells.get(`D${rowNumber}`);
                let fn = publishedD !== undefined ? publishedD : baseD && !baseD.formula ? baseD.value : null;
                if (Object.prototype.hasOwnProperty.call(draft[change.roomId] ?? {}, 'D'))
                    fn = draft[change.roomId].D;
                let normalized;
                try {
                    normalized = normalizeWritableChange(adapter, state, fn, 'G', change.value);
                }
                catch (error) {
                    throw new WorkbenchError('INVALID_INPUT', error instanceof Error ? error.message : '人数无效。');
                }
                const publishedG = rowOverrides(state.publishedOverrides, change.roomId).G;
                const baseG = book.cells.get(`G${rowNumber}`)?.formula ? null : book.cells.get(`G${rowNumber}`)?.value;
                const effectiveG = publishedG !== undefined ? publishedG : baseG;
                if (normalized !== null && fn !== '客房' && fn !== '病房')
                    throw new WorkbenchError('INVALID_INPUT', '仅客房或病房可直接填写 G 列人数。');
                if (same(normalized, effectiveG)) {
                    if (draft[change.roomId])
                        delete draft[change.roomId].G;
                }
                else {
                    draft[change.roomId] = { ...(draft[change.roomId] ?? {}), G: normalized };
                }
                if (draft[change.roomId] && Object.keys(draft[change.roomId]).length === 0)
                    delete draft[change.roomId];
            }
            const next = {
                ...state, draftOverrides: draft, conflict: false, revision: state.revision + 1,
                draftUpdatedAt: timestamp(),
            };
            await scope.writeJson(paths.stateFile, next);
        });
        return detail(projectId, kind);
    }
    async function discardDraft(projectId, kind) {
        await lock(projectId, kind, async (adapter, paths, scope) => {
            const handoffFile = await handoffPath(projectId, kind);
            let state = await readState(scope, paths, kind);
            const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
            if (!state || !hasBlueprint)
                throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本，没有可放弃的草稿。', { reason: 'NOT_IMPORTED' });
            state = await recoverPending(scope, paths, adapter, state, handoffFile);
            const next = {
                ...state, draftOverrides: {}, conflict: false, draftUpdatedAt: null, revision: state.revision + 1,
            };
            await scope.writeJson(paths.stateFile, next);
        });
        return detail(projectId, kind);
    }
    function pruneCombined(book, adapter, combined) {
        const out = {};
        for (let rowNumber = adapter.firstRow; rowNumber <= adapter.lastRow; rowNumber += 1) {
            const id = rowId(adapter.kind, rowNumber);
            const source = rowOverrides(combined, id);
            const row = {};
            for (const [key, value] of Object.entries(source)) {
                const cell = book.cells.get(`${key}${rowNumber}`);
                const base = cell && !cell.formula ? cell.value : null;
                if (!same(value, base))
                    row[key] = value;
            }
            if (Object.keys(row).length > 0)
                out[id] = row;
        }
        return out;
    }
    function buildPublishedWorkbook(book, adapter, combined) {
        let worksheet = clearFormulaCaches(book.worksheetXml);
        const replacements = new Map();
        for (let rowNumber = adapter.firstRow; rowNumber <= adapter.lastRow; rowNumber += 1) {
            const id = rowId(adapter.kind, rowNumber);
            const changes = rowOverrides(combined, id);
            for (const [key, value] of Object.entries(changes)) {
                const field = adapter.fields.find((item) => item.key === key);
                if (!field)
                    throw new WorkbenchError('INTERNAL_ERROR', '发布草稿包含未签发的字段名。');
                if (value !== null && typeof value !== 'string' && typeof value !== 'number')
                    throw new WorkbenchError('INVALID_INPUT', `字段「${field.label}」只接受文本、数值或空值。`);
                if (field.readonly && !(adapter.kind === 'heat' && key === 'G'))
                    throw new WorkbenchError('INVALID_INPUT', `字段「${field.label}」为模板自动列，不能发布手填值。`);
                const ref = `${key}${rowNumber}`;
                const existing = book.cells.get(ref);
                if (existing?.formula && key !== 'G')
                    throw new WorkbenchError('INTERNAL_ERROR', `试图覆盖模板公式 ${ref}；已停止发布。`);
                if (key === 'G') {
                    // G 列只有客房/病房且存有正数人数覆盖时才替换公式；其他情况保留真实模板公式。
                    const d = combined[id]?.D ?? book.cells.get(`D${rowNumber}`)?.value;
                    if (d !== '客房' && d !== '病房')
                        continue;
                    if (typeof value !== 'number' || value <= 0)
                        throw new WorkbenchError('INVALID_INPUT', '客房/病房 G 列人数须为正数。');
                }
                // clearFormulaCaches 已移除旧 <v>，不能再拿原始 raw 去 replace；统一由 patchCells 替换整格。
                replacements.set(ref, makeCellXml(ref, existing?.raw, value));
            }
        }
        worksheet = patchCells(worksheet, replacements);
        const wbXml = book.zip.read('xl/workbook.xml')?.toString('utf8');
        if (!wbXml)
            throw new WorkbenchError('INTERNAL_ERROR', '工作副本缺少 workbook.xml。');
        const parts = new Map();
        parts.set(adapter.kind === 'enclosure' ? 'xl/worksheets/sheet1.xml' : (book.sheets[0]?.path ?? 'xl/worksheets/sheet1.xml'), Buffer.from(worksheet, 'utf8'));
        parts.set('xl/workbook.xml', Buffer.from(ensureFullCalcOnLoad(wbXml), 'utf8'));
        return book.zip.rebuild(parts);
    }
    async function publish(projectId, kind, input) {
        await lock(projectId, kind, async (adapter, paths, scope) => {
            const handoffFile = await handoffPath(projectId, kind);
            let state = await readState(scope, paths, kind);
            const hasBlueprint = await pathIsFile(scope.filePath(paths.blueprintFile));
            if (!state || !hasBlueprint)
                throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本，不能发布。', { reason: 'NOT_IMPORTED' });
            state = await recoverPending(scope, paths, adapter, state, handoffFile);
            if (!isPlainRecord(input) || !Number.isInteger(input.revision) || input.revision < 0)
                throw new WorkbenchError('INVALID_INPUT', '发布输入必须含有效的草稿 revision。');
            if (input.revision !== state.revision) {
                const conflict = { ...state, conflict: true };
                await scope.writeJson(paths.stateFile, conflict);
                throw new WorkbenchError('INVALID_INPUT', '发布所用的草稿版本已过期；未写入交接工作簿。请刷新最新草稿后复核再发布。', { reason: 'REVISION_CONFLICT', currentRevision: state.revision });
            }
            if (state.conflict)
                throw new WorkbenchError('INVALID_INPUT', '草稿存在并发冲突，已阻止发布。请刷新并保存最新修改，或放弃草稿后重新录入。', { reason: 'CONFLICT' });
            const sourceHash = await hashFileIfExists(handoffFile);
            if (sourceHash === null)
                throw new WorkbenchError('INVALID_INPUT', '交接工作簿已缺失。为避免静默重建或覆盖，请恢复原交接文件后再发布。', { reason: 'SOURCE_MISSING' });
            if (sourceHash !== state.lastKnownHandoffFingerprint)
                throw new WorkbenchError('INVALID_INPUT', '交接工作簿在导入/上次发布后已被外部修改；已阻止发布，请核对后明确重新导入。', { reason: 'EXTERNAL_CHANGED' });
            const book = await loadBlueprint(scope, paths);
            const { rows, issues } = await buildRows(book, adapter, state);
            const errors = issues.filter((issue) => issue.severity === 'error');
            if (errors.length > 0) {
                const first = errors.slice(0, 8).map((issue) => `• ${issue.roomLabel}：${issue.message}`).join('\n');
                throw new WorkbenchError('INVALID_INPUT', `发布前校验有 ${errors.length} 项错误，尚未写回交接工作簿：\n${first}${errors.length > 8 ? '\n…其余错误见页面校验列表。' : ''}`, {
                    reason: 'VALIDATION_FAILED', errorCount: errors.length,
                    errors: errors.slice(0, 20).map((item) => ({ roomId: item.roomId, fieldKey: item.fieldKey, code: item.code, message: item.message })),
                });
            }
            const merged = {};
            for (const [id, row] of Object.entries(state.publishedOverrides))
                merged[id] = { ...row };
            for (const [id, row] of Object.entries(state.draftOverrides))
                merged[id] = { ...(merged[id] ?? {}), ...row };
            const combined = pruneCombined(book, adapter, merged);
            // 再确认 G 覆盖只存在于客房/病房，避免保留无效跨类型覆盖。
            for (const [id, row] of Object.entries(combined)) {
                if (Object.prototype.hasOwnProperty.call(row, 'G')) {
                    const rowNumber = Number(id.split(':')[1]);
                    const d = row.D ?? book.cells.get(`D${rowNumber}`)?.value;
                    if (d !== '客房' && d !== '病房')
                        delete row.G;
                }
                if (Object.keys(row).length === 0)
                    delete combined[id];
            }
            let bytes;
            try {
                bytes = buildPublishedWorkbook(book, adapter, combined);
                const check = openMainWorkbook(bytes);
                validateTemplateStructure(check, adapter);
            }
            catch (error) {
                if (error instanceof WorkbenchError)
                    throw error;
                throw new WorkbenchError('INTERNAL_ERROR', `发布工作簿构建失败，尚未写回交接文件：${templateInvalidMessage(error)}`);
            }
            const newHash = fingerprint(bytes);
            const stamp = timestamp();
            const pending = { ...state, pendingPublish: { newHash, overrides: combined, publishedAt: stamp } };
            await scope.writeJson(paths.stateFile, pending);
            try {
                await writeBytesAtomic(handoffFile, bytes, async () => {
                    if (deps.beforeHandoffReplace)
                        await deps.beforeHandoffReplace();
                    const latest = await hashFileIfExists(handoffFile);
                    if (latest !== state.lastKnownHandoffFingerprint) {
                        throw new WorkbenchError('INVALID_INPUT', '发布前的最后检查发现交接工作簿刚被外部修改；已取消写入，未覆盖对方内容。', { reason: 'EXTERNAL_CHANGED' });
                    }
                });
            }
            catch (error) {
                // 若原子替换前失败/冲突，撤销待发布标记并标记冲突；若已经替换成功则不会走到这里。
                let current = await readState(scope, paths, kind);
                if (current?.pendingPublish) {
                    const rolled = { ...current, conflict: true };
                    delete rolled.pendingPublish;
                    await scope.writeJson(paths.stateFile, rolled);
                }
                if (error instanceof WorkbenchError)
                    throw error;
                throw new WorkbenchError('INVALID_INPUT', '发布写回失败；交接工作簿旧内容未被破坏。请确认文件未被 Excel/WPS 独占打开后重试。', { reason: errorCode(error) || 'PUBLISH_WRITE_FAILED' });
            }
            // 交接文件已原子替换成完整新工作簿；定稿元数据。即使此处中断，下一次读取也能按 pending hash 自动定稿。
            const latestState = await readState(scope, paths, kind);
            if (latestState?.pendingPublish)
                await finalizePending(scope, paths, adapter, latestState, handoffFile, true);
            return rows;
        });
        return detail(projectId, kind);
    }
    return {
        getParameterForms: summaries,
        getParameterForm: detail,
        importParameterWorkbook: importWorkbook,
        saveParameterDraft: saveDraft,
        discardParameterDraft: discardDraft,
        publishParameterForm: publish,
    };
}
