import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkbenchError } from '../../contracts/errors.js';
import { dedupeIds, errorMessage, invalid, isNodeError, isRecord, roomKeyOf, sha256File, sha256Hex, tail, toPosixRelative, } from './shared.js';
import { buildRoomCatalog, roomCodeProblem } from './rooms.js';
import { ROOM_SHEET_RECORD_SCHEMA, artifactsDirectory, readRecord, resolveRecordPaths, stagingDirectory, verifyRecordIntegrity, writeRecordAtomic, } from './store.js';
import { childEnvironment, resolveRoomSheetToolchain, runToolProcess } from './toolchain.js';
import { collectRoomSheetWarnings, lookupCityWinterTemps, reviewInfoFromRecord, reviewInfoFromWarnings, } from './warnings.js';
const DEFAULT_TIMEOUT_MS = 180_000;
function safeLogger(logger, message, details) {
    try {
        logger?.warn(message, details);
    }
    catch {
        // 日志失败不影响业务。
    }
}
function isThenable(value) {
    return (typeof value === 'object' || typeof value === 'function') && value !== null && typeof value.then === 'function';
}
/** 仅保留文件系统错误码，避免把绝对路径以外的敏感细节拼进堆栈。 */
function fsErrorCode(error) {
    if (isRecord(error) && typeof error.code === 'string')
        return error.code;
    return '';
}
/**
 * 创建 05 房间计算书服务。不触碰 01 的传输层与页面，只依赖注入的工程/简略表读取
 * 与可选的宿主文件登记；四个方法与 `WorkbenchDataBackend` 中对应签名一致，由 09 装配。
 */
export function createRoomSheetsService(deps) {
    if (!deps || typeof deps.getProject !== 'function' || typeof deps.getSummary !== 'function') {
        throw new TypeError('createRoomSheetsService 需要注入 getProject 与 getSummary。');
    }
    const impl = new RoomSheetsServiceImpl(deps);
    // 返回普通对象（自身可枚举的箭头函数属性）：09 既可直接挂四个方法，也可 `{ ...service }` 展开。
    return {
        getRoomSheetStates: (projectId, roomIds, summaryFingerprint) => impl.getRoomSheetStates(projectId, roomIds, summaryFingerprint),
        startRoomSheets: (input) => impl.startRoomSheets(input),
        getRoomSheetJob: (jobId) => impl.getRoomSheetJob(jobId),
        exportRoomSheets: (input) => impl.exportRoomSheets(input),
        dispose: () => impl.dispose(),
        waitForIdle: () => impl.waitForIdle(),
    };
}
class RoomSheetsServiceImpl {
    deps;
    runner;
    timeoutMs;
    childEnv;
    platform;
    jobs = new Map();
    activeControllers = new Set();
    queue = Promise.resolve();
    disposed = false;
    constructor(deps) {
        this.deps = deps;
        this.runner = deps.toolRunner ?? runToolProcess;
        this.timeoutMs =
            typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
                ? Math.floor(deps.timeoutMs)
                : DEFAULT_TIMEOUT_MS;
        this.platform = deps.platform ?? process.platform;
        const extra = {};
        if (deps.env) {
            for (const [key, value] of Object.entries(deps.env))
                if (typeof value === 'string')
                    extra[key] = value;
        }
        this.childEnv = childEnvironment(extra);
    }
    // ───────────────────────────── 公共方法 ─────────────────────────────
    async getRoomSheetStates(projectId, roomIds, summaryFingerprint) {
        // 与 01 模拟适配器一致的校验顺序：工程 → 房间标识 → 简略表 → 房间归属。
        const project = await this.deps.getProject(projectId);
        const ids = dedupeIds(roomIds, '房间标识列表');
        const summary = await this.readySummary(project.id, summaryFingerprint);
        const labels = this.labelMap(summary);
        this.validateRooms(ids, labels);
        if (ids.length === 0)
            return [];
        const ctx = this.createContext(project, summary.table.fingerprint, labels);
        const evaluations = await Promise.all(ids.map((roomId) => this.evaluateRoom(ctx, roomId, labels.get(roomId) ?? roomId)));
        return evaluations.map((evaluation) => evaluation.state);
    }
    async startRoomSheets(input) {
        if (!isRecord(input))
            invalid('房间计算书参数格式无效。');
        if (input.regenerate !== undefined && typeof input.regenerate !== 'boolean') {
            invalid('regenerate 必须是布尔值。');
        }
        const regenerate = input.regenerate === true;
        const project = await this.deps.getProject(input.projectId);
        const ids = dedupeIds(input.roomIds, '房间标识列表');
        if (ids.length === 0)
            invalid('至少选择一个房间才能生成计算书。');
        const summary = await this.readySummary(project.id, input.summaryFingerprint);
        const labels = this.labelMap(summary);
        this.validateRooms(ids, labels);
        if (this.disposed)
            throw new WorkbenchError('SHEET_GENERATION_FAILED', '计算书服务已停止，无法开始新的生成。');
        const dto = {
            jobId: randomUUID(),
            projectId: project.id,
            summaryFingerprint: summary.table.fingerprint,
            status: 'running',
            items: ids.map((roomId) => ({
                roomId,
                roomLabel: labels.get(roomId) ?? roomId,
                status: 'queued',
            })),
            startedAt: this.nowIso(),
        };
        const job = { dto, codes: new Map(), regenerate };
        this.jobs.set(dto.jobId, job);
        // 串行队列：前一个任务（无论成败）落定后才开始下一个，避免并发写入同房间来源记录。
        this.queue = this.queue
            .then(() => this.runJob(job))
            .catch((error) => {
            safeLogger(this.deps.logger, '计算书任务意外失败', { jobId: dto.jobId, message: errorMessage(error) });
            for (const item of dto.items) {
                if (item.status === 'queued' || item.status === 'running') {
                    item.status = 'failed';
                    item.message = '生成任务异常中止。';
                    delete item.warnings;
                    delete item.needsReview;
                }
            }
            this.finishJob(job);
        });
        return { jobId: dto.jobId };
    }
    async getRoomSheetJob(jobId) {
        if (typeof jobId !== 'string' || !jobId.trim())
            invalid('任务标识必须是非空文本。');
        const job = this.jobs.get(jobId);
        if (!job)
            throw new WorkbenchError('JOB_NOT_FOUND');
        return this.cloneJob(job.dto);
    }
    async exportRoomSheets(input) {
        if (!isRecord(input))
            invalid('导出参数格式无效。');
        if (typeof input.jobId !== 'string' || !input.jobId.trim())
            invalid('缺少生成任务标识。');
        const job = this.jobs.get(input.jobId);
        if (!job)
            throw new WorkbenchError('JOB_NOT_FOUND');
        if (job.dto.status === 'running') {
            throw new WorkbenchError('SHEET_GENERATION_FAILED', '计算书仍在生成中，请稍后再导出。');
        }
        const destinationText = typeof input.destinationDirectory === 'string' ? input.destinationDirectory.trim() : '';
        if (!destinationText || !path.isAbsolute(destinationText))
            invalid('导出目录必须是绝对路径。');
        const destination = path.resolve(destinationText);
        // 导出前重新读取工程、简略表和每份来源记录：旧指纹/损坏文件不允许交付。
        const project = await this.deps.getProject(job.dto.projectId);
        const summary = await this.readySummary(project.id, job.dto.summaryFingerprint);
        const labels = this.labelMap(summary);
        const projectDir = this.projectDirectory(project);
        if (!projectDir)
            throw new WorkbenchError('SHEET_GENERATION_FAILED', '工程目录无效，无法导出计算书。');
        let selected = job.dto.items.filter((item) => item.status === 'succeeded');
        if (input.roomIds !== undefined) {
            const requested = dedupeIds(input.roomIds, '导出房间列表');
            const known = new Set(job.dto.items.map((item) => item.roomId));
            for (const id of requested)
                if (!known.has(id))
                    invalid(`房间 ${id} 不属于这个生成任务。`);
            const wanted = new Set(requested);
            selected = selected.filter((item) => wanted.has(item.roomId));
        }
        if (selected.length === 0) {
            throw new WorkbenchError('SHEET_GENERATION_FAILED', '这个任务没有可导出的成功计算书。');
        }
        const ctx = this.createContext(project, summary.table.fingerprint, labels);
        const planned = [];
        for (const item of selected) {
            const label = labels.get(item.roomId);
            if (label === undefined) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `房间 ${item.roomId} 已不在当前简略表中，请重新生成后再导出。`);
            }
            const evaluation = await this.evaluateRoom(ctx, item.roomId, label);
            if (evaluation.kind !== 'current') {
                const reason = evaluation.state.reason ?? '计算书已过时或无效，请重新生成后再导出。';
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `不能导出该计算书：${reason}`);
            }
            const sourceAbs = evaluation.state.filePath;
            const targetAbs = path.join(destination, path.basename(sourceAbs));
            const sourceInfo = await stat(sourceAbs);
            planned.push({
                item: { ...item, roomLabel: label },
                sourceAbs,
                targetAbs,
                artifactSha256: evaluation.artifactSha256,
                artifactBytes: sourceInfo.size,
                review: evaluation.review,
            });
        }
        // 同名目标冲突在任何写入之前整体拒绝；大小写不敏感平台按小写比较。
        const caseInsensitive = this.platform === 'win32';
        const normalizeName = (name) => (caseInsensitive ? name.toLowerCase() : name);
        const seenNames = new Map();
        const conflictNames = [];
        for (const entry of planned) {
            const name = path.basename(entry.targetAbs);
            const key = normalizeName(name);
            if (seenNames.has(key))
                conflictNames.push(name);
            else
                seenNames.set(key, name);
        }
        let destinationInfo;
        try {
            destinationInfo = await stat(destination);
        }
        catch (error) {
            if (!isNodeError(error, 'ENOENT')) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `导出目录无法访问：${fsErrorCode(error) || errorMessage(error)}`);
            }
        }
        if (destinationInfo && !destinationInfo.isDirectory()) {
            invalid('导出目录路径已被文件占用，无法作为目录。');
        }
        if (!destinationInfo) {
            try {
                await mkdir(destination, { recursive: true });
            }
            catch (error) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `无法创建导出目录：${fsErrorCode(error) || errorMessage(error)}`);
            }
        }
        for (const entry of planned) {
            if (await this.pathExists(entry.targetAbs)) {
                const name = path.basename(entry.targetAbs);
                if (!conflictNames.includes(name))
                    conflictNames.push(name);
            }
        }
        if (conflictNames.length > 0) {
            throw new WorkbenchError('EXPORT_CONFLICT', `导出目录中存在同名文件，已停止导出以免覆盖：${conflictNames.join('、')}。`, { directory: destination, conflicts: conflictNames });
        }
        const created = [];
        const cleanupCreated = async () => {
            for (const file of created)
                await rm(file, { force: true }).catch(() => undefined);
        };
        try {
            for (const entry of planned) {
                try {
                    await copyFile(entry.sourceAbs, entry.targetAbs, fsConstants.COPYFILE_EXCL);
                }
                catch (error) {
                    if (isNodeError(error, 'EEXIST')) {
                        throw new WorkbenchError('EXPORT_CONFLICT', `导出目录中存在同名文件，已停止导出以免覆盖：${path.basename(entry.targetAbs)}。`, { directory: destination, conflicts: [path.basename(entry.targetAbs)] });
                    }
                    throw new WorkbenchError('SHEET_GENERATION_FAILED', `写入导出文件失败：${fsErrorCode(error) || errorMessage(error)}`);
                }
                created.push(entry.targetAbs);
            }
            for (const entry of planned) {
                const copiedSha = await sha256File(entry.targetAbs).catch(() => '');
                if (copiedSha !== entry.artifactSha256) {
                    throw new WorkbenchError('SHEET_GENERATION_FAILED', `导出文件校验失败：${path.basename(entry.targetAbs)}`);
                }
                const info = await stat(entry.targetAbs).catch(() => null);
                if (!info || info.size !== entry.artifactBytes) {
                    throw new WorkbenchError('SHEET_GENERATION_FAILED', `导出文件大小校验失败：${path.basename(entry.targetAbs)}`);
                }
            }
        }
        catch (error) {
            await cleanupCreated();
            throw error;
        }
        const files = planned.map((entry) => {
            const filePath = entry.targetAbs;
            this.registerFileSafe({ projectId: job.dto.projectId, path: filePath, label: `${entry.item.roomLabel} 计算书` });
            return {
                roomId: entry.item.roomId,
                roomLabel: entry.item.roomLabel,
                filePath,
                warnings: entry.review.warnings.map((w) => ({ ...w })),
                needsReview: entry.review.needsReview,
            };
        });
        return { jobId: job.dto.jobId, directory: destination, files };
    }
    dispose() {
        if (this.disposed)
            return;
        this.disposed = true;
        for (const controller of this.activeControllers)
            controller.abort();
        this.activeControllers.clear();
    }
    async waitForIdle() {
        for (;;) {
            const current = this.queue;
            await current;
            if (current === this.queue)
                return;
        }
    }
    // ───────────────────────────── 校验与摘要 ─────────────────────────────
    nowIso() {
        const date = this.deps.now ? this.deps.now() : new Date();
        return date.toISOString();
    }
    /** 与 01 模拟适配器一致的 SUMMARY_MISSING / SUMMARY_INVALID / SUMMARY_CHANGED 语义。 */
    async readySummary(projectId, fingerprint) {
        const view = await this.deps.getSummary(projectId);
        if (view.status === 'missing')
            throw new WorkbenchError('SUMMARY_MISSING', view.reason?.trim() || undefined);
        if (view.status === 'invalid')
            throw new WorkbenchError('SUMMARY_INVALID', view.reason?.trim() || undefined);
        if (view.status !== 'ready' || !view.table)
            throw new WorkbenchError('SUMMARY_INVALID');
        if (typeof fingerprint !== 'string' || fingerprint !== view.table.fingerprint) {
            throw new WorkbenchError('SUMMARY_CHANGED');
        }
        return view;
    }
    labelMap(summary) {
        return new Map(summary.table.rows.map((row) => [row.roomId, row.label]));
    }
    validateRooms(ids, labels) {
        for (const roomId of ids) {
            if (!labels.has(roomId))
                invalid(`房间 ${roomId} 不在当前简略表中。`);
        }
    }
    cloneJob(job) {
        return {
            jobId: job.jobId,
            projectId: job.projectId,
            summaryFingerprint: job.summaryFingerprint,
            status: job.status,
            items: job.items.map((item) => ({
                ...item,
                ...(item.warnings !== undefined ? { warnings: item.warnings.map((w) => ({ ...w })) } : {}),
            })),
            startedAt: job.startedAt,
            ...(job.finishedAt !== undefined ? { finishedAt: job.finishedAt } : {}),
        };
    }
    // ───────────────────────────── 上下文与状态评估 ─────────────────────────────
    projectDirectory(project) {
        const directory = project?.directory;
        if (typeof directory !== 'string' || !directory.trim() || !path.isAbsolute(directory))
            return null;
        return path.resolve(directory);
    }
    createContext(project, fingerprint, labels) {
        const projectDir = this.projectDirectory(project);
        const deps = this.deps;
        let catalog;
        if (!projectDir) {
            catalog = Promise.resolve({ ok: false, error: '工程目录无效。' });
        }
        else {
            catalog = (async () => {
                let override;
                try {
                    const spec = deps.roomInputFile;
                    override = typeof spec === 'function' ? await spec(project) : spec;
                }
                catch (error) {
                    return { ok: false, error: `无法确定房间参数文件：${errorMessage(error)}` };
                }
                try {
                    return { ok: true, catalog: await buildRoomCatalog(projectDir, override) };
                }
                catch (error) {
                    return { ok: false, error: errorMessage(error) };
                }
            })();
        }
        const toolchain = resolveRoomSheetToolchain({
            python: deps.python,
            skillsDirectory: deps.skillsDirectory,
            dataDirectory: deps.dataDirectory,
            templateFile: deps.templateFile,
            cityDatabaseFile: deps.cityDatabaseFile,
            parameterDatabaseFile: deps.parameterDatabaseFile,
            homeDirectory: deps.homeDirectory,
            env: deps.env,
            platform: deps.platform,
        }).catch((error) => ({ ok: false, reason: errorMessage(error), problems: [errorMessage(error)] }));
        return { project, projectDir, fingerprint, labels, catalog, toolchain };
    }
    /** roomId → 房间参数编号（默认相同）；映射失败给出原因。 */
    async resolveRoomCode(project, roomId, label) {
        const resolver = this.deps.resolveRoomCode;
        if (typeof resolver !== 'function')
            return { code: roomId };
        try {
            const code = await resolver({ roomId, label, project });
            if (typeof code !== 'string' || !code.trim())
                return { error: '映射结果为空' };
            return { code };
        }
        catch (error) {
            return { error: errorMessage(error) };
        }
    }
    unavailable(roomId, reason) {
        return { kind: 'unavailable', state: { roomId, state: 'unavailable', reason } };
    }
    /**
     * 单间状态评估：
     *  1) 有完整来源记录、指纹与输入散列一致、产物与侧车文件再次核对通过 → current；
     *  2) 存在旧/损坏记录（指纹更新、输入变化、文件缺失或被改） → stale；
     *  3) 从未生成：生成器或房间输入不可用 → unavailable，否则 needs_generation。
     */
    async evaluateRoom(ctx, roomId, roomLabel) {
        const projectDir = ctx.projectDir;
        if (!projectDir)
            return this.unavailable(roomId, '工程目录无效，无法读取或生成计算书。');
        let staleReason;
        let staleArtifactAbs;
        const stored = await readRecord(projectDir, roomId);
        let record;
        if (stored.status === 'invalid') {
            staleReason = '原计算书记录已损坏或无效，需要重新生成。';
        }
        else if (stored.status === 'ok') {
            record = stored.record;
            const paths = resolveRecordPaths(projectDir, record);
            if (paths && (await this.pathExists(paths.artifactAbs)))
                staleArtifactAbs = paths.artifactAbs;
            const codeInfo = await this.resolveRoomCode(ctx.project, roomId, roomLabel);
            if (record.projectId !== ctx.project.id) {
                staleReason = '原计算书记录属于其他工程，需要重新生成。';
            }
            else if (record.roomId !== roomId) {
                staleReason = '原计算书记录与房间不一致，需要重新生成。';
            }
            else if (!paths) {
                staleReason = '原计算书记录的文件位置不在工作台产物目录内，需要重新生成。';
            }
            else if (record.summaryFingerprint !== ctx.fingerprint) {
                staleReason = '简略表已更新，原计算书需要重新生成。';
            }
            else if (codeInfo.error) {
                staleReason = `无法确定当前房间参数编号（${codeInfo.error}），原计算书需要重新生成。`;
            }
            else if (!codeInfo.code) {
                staleReason = '找不到该房间对应的负荷参数编号，原计算书需要重新生成。';
            }
            else if (record.roomCode !== codeInfo.code) {
                staleReason = '房间参数编号已变化，原计算书需要重新生成。';
            }
            else {
                const catalogResult = await ctx.catalog;
                if (!catalogResult.ok) {
                    staleReason = '无法确认当前房间负荷输入，原计算书需要重新生成。';
                }
                else {
                    const candidate = catalogResult.catalog.rooms.get(codeInfo.code);
                    if (!candidate)
                        staleReason = '当前房间负荷输入已不存在，原计算书需要重新生成。';
                    else if (candidate.inputSha256 !== record.inputSha256)
                        staleReason = '房间负荷输入已更新，原计算书需要重新生成。';
                }
            }
            if (!staleReason) {
                const integrity = await verifyRecordIntegrity(projectDir, record);
                if (integrity.ok) {
                    // 口径评估与 verify 结果分列：warnings/needsReview 追加在 current 状态上（旧记录按“未评估”处理）。
                    const review = reviewInfoFromRecord(record);
                    const state = {
                        roomId,
                        state: 'current',
                        filePath: integrity.artifactAbs,
                        warnings: review.warnings,
                        needsReview: review.needsReview,
                    };
                    this.registerFileSafe({
                        projectId: ctx.project.id,
                        path: integrity.artifactAbs,
                        label: `${roomLabel || record.roomLabel || roomId} 计算书`,
                    });
                    return { kind: 'current', state, code: record.roomCode, artifactSha256: record.artifactSha256, review };
                }
                staleReason = `${integrity.reason}，需要重新生成。`;
                if (integrity.artifactExists && integrity.artifactAbs)
                    staleArtifactAbs = integrity.artifactAbs;
            }
        }
        if (staleReason) {
            const state = {
                roomId,
                state: 'stale',
                reason: staleReason,
                ...(staleArtifactAbs ? { filePath: staleArtifactAbs } : {}),
            };
            return { kind: 'stale', state };
        }
        // 从未生成：检查生成条件。
        const codeInfo = await this.resolveRoomCode(ctx.project, roomId, roomLabel);
        if (codeInfo.error)
            return this.unavailable(roomId, `无法确定房间参数编号：${codeInfo.error}。`);
        if (!codeInfo.code)
            return this.unavailable(roomId, '找不到该房间对应的负荷参数编号，无法生成计算书。');
        const codeProblem = roomCodeProblem(codeInfo.code);
        if (codeProblem)
            return this.unavailable(roomId, `${codeProblem}，无法生成计算书文件。`);
        const catalogResult = await ctx.catalog;
        if (!catalogResult.ok)
            return this.unavailable(roomId, `无法读取房间负荷参数：${catalogResult.error}`);
        const catalog = catalogResult.catalog;
        if (!catalog.rooms.has(codeInfo.code)) {
            const detail = catalog.issues.length > 0 ? `（${catalog.issues[0]}）` : '';
            return this.unavailable(roomId, `在工程目录内未找到编号为 ${codeInfo.code} 的房间负荷参数 JSON${detail}。`);
        }
        const toolchain = await ctx.toolchain;
        if (!toolchain.ok)
            return this.unavailable(roomId, `没有可用的计算书生成器：${toolchain.reason}。`);
        return { kind: 'needs_generation', state: { roomId, state: 'needs_generation' } };
    }
    // ───────────────────────────── 任务执行 ─────────────────────────────
    finishJob(job) {
        const dto = job.dto;
        if (dto.status !== 'running')
            return;
        const succeeded = dto.items.filter((item) => item.status === 'succeeded').length;
        dto.status = succeeded === dto.items.length && succeeded > 0 ? 'completed' : succeeded === 0 ? 'failed' : 'completed_with_errors';
        dto.finishedAt = this.nowIso();
    }
    async runJob(job) {
        const controller = new AbortController();
        this.activeControllers.add(controller);
        try {
            if (this.disposed)
                controller.abort();
            for (const item of job.dto.items) {
                if (controller.signal.aborted) {
                    item.status = 'failed';
                    delete item.filePath;
                    item.message = '计算书生成已中止。';
                    continue;
                }
                item.status = 'running';
                try {
                    const outcome = await this.produceItem(job, item, controller.signal);
                    item.status = 'succeeded';
                    item.filePath = outcome.filePath;
                    item.warnings = outcome.warnings;
                    item.needsReview = outcome.needsReview;
                    delete item.message;
                }
                catch (error) {
                    item.status = 'failed';
                    delete item.filePath;
                    // 失败项不能继承上一次成功/旧记录的评估信息；原记录本身保持不变。
                    delete item.warnings;
                    delete item.needsReview;
                    item.message = error instanceof WorkbenchError ? error.message : errorMessage(error) || '计算书生成失败。';
                    safeLogger(this.deps.logger, '房间计算书生成失败', {
                        jobId: job.dto.jobId,
                        roomId: item.roomId,
                        message: item.message,
                    });
                }
            }
        }
        finally {
            this.activeControllers.delete(controller);
            this.finishJob(job);
        }
    }
    async produceItem(job, item, signal) {
        // 每间开始前都重新取工程与当前简略表并校验任务指纹：中途结果更新则旧任务不能继续产出。
        const project = await this.deps.getProject(job.dto.projectId);
        const summary = await this.readySummary(project.id, job.dto.summaryFingerprint);
        const labels = this.labelMap(summary);
        const label = labels.get(item.roomId);
        if (label === undefined) {
            throw new WorkbenchError('SUMMARY_CHANGED', '房间已不在当前简略表中，请重新开始生成。');
        }
        const ctx = this.createContext(project, summary.table.fingerprint, labels);
        const evaluation = await this.evaluateRoom(ctx, item.roomId, label);
        if (evaluation.kind === 'current' && !job.regenerate) {
            job.codes.set(item.roomId, evaluation.code);
            this.registerFileSafe({ projectId: project.id, path: evaluation.state.filePath, label: `${label} 计算书` });
            return {
                filePath: evaluation.state.filePath,
                warnings: evaluation.review.warnings.map((w) => ({ ...w })),
                needsReview: evaluation.review.needsReview,
            };
        }
        if (evaluation.kind === 'unavailable') {
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', evaluation.state.reason ?? '没有可用的计算书生成器。');
        }
        const { filePath, code, warnings, needsReview } = await this.generate(project, ctx, item, label, signal);
        job.codes.set(item.roomId, code);
        this.registerFileSafe({ projectId: project.id, path: filePath, label: `${label} 计算书` });
        return { filePath, warnings, needsReview };
    }
    async generate(project, ctx, item, roomLabel, signal) {
        const projectDir = ctx.projectDir;
        if (!projectDir)
            throw new WorkbenchError('SHEET_GENERATION_FAILED', '工程目录无效，无法生成计算书。');
        const codeInfo = await this.resolveRoomCode(project, item.roomId, roomLabel);
        if (codeInfo.error)
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', `无法确定房间参数编号：${codeInfo.error}。`);
        if (!codeInfo.code)
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', '找不到该房间对应的负荷参数编号，无法生成计算书。');
        const code = codeInfo.code;
        const codeProblem = roomCodeProblem(code);
        if (codeProblem)
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', `${codeProblem}，无法生成计算书文件。`);
        const catalogResult = await ctx.catalog;
        if (!catalogResult.ok)
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', `无法读取房间负荷参数：${catalogResult.error}`);
        const candidate = catalogResult.catalog.rooms.get(code);
        if (!candidate) {
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', `在工程目录内未找到编号为 ${code} 的房间负荷参数 JSON。`);
        }
        const toolchainResolution = await ctx.toolchain;
        if (!toolchainResolution.ok) {
            throw new WorkbenchError('SHEET_GENERATOR_UNAVAILABLE', `没有可用的计算书生成器：${toolchainResolution.reason}。`);
        }
        const toolchain = toolchainResolution.toolchain;
        const stagingParent = stagingDirectory(projectDir);
        await mkdir(stagingParent, { recursive: true });
        const workDir = await mkdtemp(path.join(stagingParent, 'job-'));
        try {
            const inputFile = path.join(workDir, 'rooms.json');
            await writeFile(inputFile, JSON.stringify([candidate.raw], null, 2), 'utf8');
            const outDir = path.join(workDir, 'out');
            await mkdir(outDir);
            // 1) 生成（真实 fill_room_detail.py）
            const fillArgs = [
                toolchain.fillScript,
                '--rooms',
                inputFile,
                '--out',
                outDir,
                '--project',
                project.name?.trim() || '工作台工程',
                '--city-db',
                toolchain.cityDatabase,
                '--param-db',
                toolchain.parameterDatabase,
                '--template',
                toolchain.templateFile,
            ];
            const fill = await this.runner({
                kind: 'fill',
                command: toolchain.python,
                args: fillArgs,
                cwd: projectDir,
                env: this.childEnv,
                timeoutMs: this.timeoutMs,
                signal,
            });
            this.assertToolSucceeded(fill, '生成');
            // 口径评估：05 前置检查（只读 raw，不改数）+ 生成器 stdout 的 `!` 告警逐条分类保留。
            // 它只表达“输入口径是否仍需确认”，不改变 verify 的结论、也不改变任务的成败。
            const cityTemps = await lookupCityWinterTemps(toolchain.cityDatabase, candidate.raw.city).catch(() => null);
            const review = reviewInfoFromWarnings(collectRoomSheetWarnings({ raw: candidate.raw, stdout: fill.stdout ?? '', cityTemps }));
            // 2) 在隔离的暂存目录里确认输出：恰好一个 xlsx 与其校验侧车。
            const outNames = await readdir(outDir).catch(() => []);
            const xlsxNames = outNames.filter((name) => name.toLowerCase().endsWith('.xlsx') && !name.startsWith('~$'));
            if (xlsxNames.length !== 1) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `生成器输出异常：应恰好产生一个计算书 xlsx，实际 ${xlsxNames.length} 个。`);
            }
            const xlsxName = xlsxNames[0];
            const xlsxAbs = path.join(outDir, xlsxName);
            const stem = xlsxName.slice(0, -'.xlsx'.length);
            const sidecarAbs = path.join(outDir, `${stem}.verify.json`);
            const xlsxInfo = await stat(xlsxAbs).catch(() => null);
            const sidecarInfo = await stat(sidecarAbs).catch(() => null);
            if (!xlsxInfo || !xlsxInfo.isFile() || xlsxInfo.size <= 0) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', '生成器输出的计算书文件为空或不存在。');
            }
            if (!sidecarInfo || !sidecarInfo.isFile() || sidecarInfo.size <= 0) {
                throw new WorkbenchError('SHEET_GENERATION_FAILED', '生成器未产生计算书校验侧车文件（.verify.json）。');
            }
            // 3) 独立复核（真实 verify_detail.py），只看这一间房的暂存目录。
            const reportPath = path.join(workDir, 'verify-report.json');
            const verify = await this.runner({
                kind: 'verify',
                command: toolchain.python,
                args: [toolchain.verifyScript, '--dir', outDir, '--json', reportPath, '--quiet'],
                cwd: projectDir,
                env: this.childEnv,
                timeoutMs: this.timeoutMs,
                signal,
            });
            let report;
            try {
                report = JSON.parse((await readFile(reportPath, 'utf8')).replace(/^\uFEFF/, ''));
            }
            catch {
                report = undefined;
            }
            if (verify.aborted || verify.timedOut || verify.error)
                this.assertToolSucceeded(verify, '复核');
            if (verify.exitCode !== 0) {
                const detail = this.verifyDetail(report) || tail(verify.stderr) || tail(verify.stdout);
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `生成的计算书未通过复核（退出码 ${verify.exitCode ?? '未知'}）${detail ? `：${detail}` : '。'}`);
            }
            const reportProblem = this.verifyReportProblem(report, code);
            if (reportProblem)
                throw new WorkbenchError('SHEET_GENERATION_FAILED', `生成的计算书未通过复核：${reportProblem}`);
            const checks = report.files[0].checks;
            // 4) 散列入账，产物移入工程自有产物目录（旧产物不原地覆盖）。
            const artifactSha256 = await sha256File(xlsxAbs);
            const sidecarSha256 = await sha256File(sidecarAbs);
            const generatorSha256 = await sha256File(toolchain.fillScript).catch(() => sha256Hex(''));
            const artifactDir = path.join(artifactsDirectory(projectDir), roomKeyOf(item.roomId));
            await mkdir(artifactDir, { recursive: true });
            const buildBase = `${sha256Hex(ctx.fingerprint).slice(0, 8)}-${artifactSha256.slice(0, 12)}`;
            let finalDir;
            for (let attempt = 1; attempt <= 200; attempt++) {
                const directory = path.join(artifactDir, attempt === 1 ? buildBase : `${buildBase}-${attempt}`);
                try {
                    await mkdir(directory);
                    finalDir = directory;
                    break;
                }
                catch (error) {
                    if (isNodeError(error, 'EEXIST'))
                        continue;
                    throw error;
                }
            }
            if (!finalDir)
                throw new WorkbenchError('SHEET_GENERATION_FAILED', '无法创建计算书产物目录。');
            const finalXlsx = path.join(finalDir, xlsxName);
            const finalSidecar = path.join(finalDir, `${stem}.verify.json`);
            try {
                await rename(xlsxAbs, finalXlsx);
                await rename(sidecarAbs, finalSidecar);
            }
            catch (error) {
                await rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
                throw error;
            }
            const record = {
                schema: ROOM_SHEET_RECORD_SCHEMA,
                projectId: project.id,
                roomId: item.roomId,
                roomLabel,
                roomCode: code,
                summaryFingerprint: ctx.fingerprint,
                inputRelPath: candidate.fileRelPath,
                inputSha256: candidate.inputSha256,
                artifactRelPath: toPosixRelative(projectDir, finalXlsx),
                sidecarRelPath: toPosixRelative(projectDir, finalSidecar),
                artifactBytes: xlsxInfo.size,
                artifactSha256,
                sidecarSha256,
                generator: { tool: 'fill_room_detail.py', sha256: generatorSha256 },
                verification: { tool: 'verify_detail.py', passed: true, exitCode: 0, totalFails: 0, checks },
                warnings: review.warnings,
                needsReview: review.needsReview,
                createdAt: this.nowIso(),
            };
            try {
                await writeRecordAtomic(projectDir, record);
            }
            catch (error) {
                await rm(finalDir, { recursive: true, force: true }).catch(() => undefined);
                throw error;
            }
            // 成功入账后才清理旧版本产物与暂存目录；失败路径不触碰旧产物/旧记录。
            await this.cleanupOtherBuilds(artifactDir, path.basename(finalDir)).catch(() => undefined);
            await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
            return { filePath: finalXlsx, code, warnings: review.warnings, needsReview: review.needsReview };
        }
        catch (error) {
            await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
            throw error;
        }
    }
    assertToolSucceeded(result, stage) {
        if (result.aborted)
            throw new WorkbenchError('SHEET_GENERATION_FAILED', `计算书${stage}已中止。`);
        if (result.timedOut) {
            throw new WorkbenchError('SHEET_GENERATION_FAILED', `计算书${stage}超时（${Math.round(this.timeoutMs / 1000)} 秒）。`);
        }
        if (result.error)
            throw new WorkbenchError('SHEET_GENERATION_FAILED', `无法启动计算书${stage}程序：${result.error}`);
        if (result.exitCode !== 0) {
            const detail = tail(result.stderr) || tail(result.stdout);
            throw new WorkbenchError('SHEET_GENERATION_FAILED', `计算书${stage}失败（退出码 ${result.exitCode ?? '无'}）${detail ? `：${detail}` : '。'}`);
        }
    }
    /** 从复核报告里提取前几条不合格项；无则返回空串。 */
    verifyDetail(report) {
        if (!isRecord(report) || !Array.isArray(report.files))
            return '';
        const first = report.files[0];
        if (!isRecord(first) || !Array.isArray(first.fails))
            return '';
        const parts = [];
        for (const fail of first.fails.slice(0, 3)) {
            if (isRecord(fail) && typeof fail.item === 'string') {
                parts.push(typeof fail.detail === 'string' && fail.detail ? `${fail.item}（${fail.detail}）` : fail.item);
            }
        }
        return parts.join('；');
    }
    /** 校验 verify_detail.py --json 报告：恰好一份、编号一致、零失败、检查项为正整数。 */
    verifyReportProblem(report, expectedCode) {
        if (!isRecord(report))
            return '复核报告缺失或不是有效 JSON';
        if (typeof report.total_fails !== 'number' || report.total_fails !== 0) {
            return `复核报告存在 ${typeof report.total_fails === 'number' ? report.total_fails : '未知数量'} 处不合格`;
        }
        if (!Array.isArray(report.files) || report.files.length !== 1)
            return '复核报告的文件数不是 1';
        const first = report.files[0];
        if (!isRecord(first))
            return '复核报告的文件条目格式无效';
        if (first.code !== expectedCode)
            return '复核报告的房间编号与生成请求不一致';
        if (!Array.isArray(first.fails) || first.fails.length > 0) {
            const detail = this.verifyDetail(report);
            return `复核存在不合格项${detail ? `：${detail}` : ''}`;
        }
        if (typeof first.checks !== 'number' || !Number.isInteger(first.checks) || first.checks <= 0) {
            return '复核报告的检查项数量无效';
        }
        return null;
    }
    async cleanupOtherBuilds(artifactDir, keepName) {
        const entries = await readdir(artifactDir, { withFileTypes: true });
        for (const entry of entries) {
            if (entry.isDirectory() && entry.name !== keepName) {
                await rm(path.join(artifactDir, entry.name), { recursive: true, force: true }).catch(() => undefined);
            }
        }
    }
    // ───────────────────────────── 小工具 ─────────────────────────────
    async pathExists(target) {
        try {
            await lstat(target);
            return true;
        }
        catch {
            return false;
        }
    }
    registerFileSafe(registration) {
        const register = this.deps.registerFile;
        if (typeof register !== 'function')
            return;
        try {
            const outcome = register(registration);
            if (isThenable(outcome)) {
                Promise.resolve(outcome).catch((error) => {
                    safeLogger(this.deps.logger, '登记计算书文件失败', { path: registration.path, message: errorMessage(error) });
                });
            }
        }
        catch (error) {
            safeLogger(this.deps.logger, '登记计算书文件失败', { path: registration.path, message: errorMessage(error) });
        }
    }
}
