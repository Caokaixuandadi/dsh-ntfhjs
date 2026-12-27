import { promises as fs } from 'node:fs';
import path from 'node:path';
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../../contracts/types.js';
import { WorkbenchError } from '../../contracts/errors.js';
import { renderWorkflowPrompt } from './prompts.js';
import { assertWorkflowProgressRecord } from './progress-store.js';
export function createWorkflowService(options) {
    if (!isPlainObject(options) || typeof options.getProject !== 'function' || !options.store ||
        typeof options.store.load !== 'function' || typeof options.store.save !== 'function') {
        throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务缺少项目查找或进度存储。');
    }
    const getProject = options.getProject;
    const store = options.store;
    const now = options.now ?? (() => new Date());
    if (typeof now !== 'function')
        throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务的时钟配置无效。');
    const queues = new Map();
    async function exclusive(projectId, task) {
        const previous = queues.get(projectId) ?? Promise.resolve();
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const tail = previous.then(() => gate);
        queues.set(projectId, tail);
        await previous;
        try {
            return await task();
        }
        finally {
            release();
            if (queues.get(projectId) === tail)
                queues.delete(projectId);
        }
    }
    function currentIso() {
        let date;
        try {
            date = now();
        }
        catch (error) {
            throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务无法取得当前时间。', undefined, { cause: error });
        }
        if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
            throw new WorkbenchError('INTERNAL_ERROR', '工作台进度服务取得的当前时间无效。');
        }
        return date.toISOString();
    }
    async function resolveProject(projectId) {
        const project = await getProject(projectId);
        if (project === undefined) {
            throw new WorkbenchError('PROJECT_NOT_FOUND', '找不到对应的工程，不能读取或登记进度。', { projectId });
        }
        if (!isPlainObject(project) || project.id !== projectId || typeof project.name !== 'string' || !project.name.trim() ||
            typeof project.directory !== 'string' || !project.directory.trim() || !path.isAbsolute(project.directory) ||
            (project.createdAt !== undefined && !isIso(project.createdAt))) {
            throw new WorkbenchError('INTERNAL_ERROR', '工程库返回的项目记录无效，无法关联工作台进度。', { projectId });
        }
        return project;
    }
    function emptyStages() {
        return WORKBENCH_STAGE_IDS.map((id) => ({
            id,
            status: 'not_started',
            note: '',
            artifacts: [],
            source: null,
            updatedAt: null,
        }));
    }
    async function loadProgress(projectId, project) {
        const raw = await store.load(projectId);
        if (raw === undefined) {
            return {
                version: 1,
                projectId,
                stages: emptyStages(),
                updatedAt: isIso(project.createdAt) ? project.createdAt : currentIso(),
            };
        }
        assertWorkflowProgressRecord(raw, projectId);
        return raw;
    }
    /**
     * 只对之前已 verified 的产物重新核验。失效时写回 false，并只在本轮发生失效时追加说明，
     * 因而连续读取稳定，不会重复堆积同一段“已失效”。用户确认从不升级为宿主核验。
     */
    async function refreshInvalidArtifacts(record, project) {
        let root;
        let dirty = false;
        for (const stage of record.stages) {
            const newlyInvalid = [];
            for (const artifact of stage.artifacts) {
                if (!artifact.verified)
                    continue;
                if (stage.source !== 'agent') {
                    // 用户确认的产物没有宿主文件核验；即使遇到手工改写的记录也不让该标志漏出。
                    artifact.verified = false;
                    dirty = true;
                    continue;
                }
                if (root === undefined) {
                    root = await realProjectRoot(project.directory);
                }
                const checked = await verifyArtifact(root, artifact.path);
                if (!checked.ok) {
                    artifact.verified = false;
                    newlyInvalid.push(artifact.path);
                    dirty = true;
                }
            }
            const shouldDowngrade = stage.status === 'completed' && stage.source === 'agent' &&
                !stage.artifacts.some((artifact) => artifact.verified);
            if (newlyInvalid.length === 0 && !shouldDowngrade)
                continue;
            const explanations = [];
            if (newlyInvalid.length > 0) {
                explanations.push(`原已核验产物已失效，不再视为宿主已核验：${newlyInvalid.map(inlineText).join('、')}。文件可能已删除、不再是可读普通文件，或已移出工程目录。`);
            }
            if (shouldDowngrade) {
                stage.status = 'blocked';
                explanations.push('原登记为已完成，但已没有经宿主核验存在的产物，状态已回退为已阻塞；请补齐或重新生成产物后再次登记。');
            }
            stage.note = appendNote(stage.note, explanations.join('\n'));
            const timestamp = currentIso();
            stage.updatedAt = timestamp;
            record.updatedAt = timestamp;
            dirty = true;
        }
        return dirty;
    }
    async function loadFresh(projectId, project) {
        const record = await loadProgress(projectId, project);
        if (await refreshInvalidArtifacts(record, project)) {
            await store.save(record);
        }
        return record;
    }
    function toView(record) {
        return {
            projectId: record.projectId,
            stages: record.stages.map((stage) => ({
                ...stage,
                artifacts: stage.artifacts.map((artifact) => (artifact.label === undefined
                    ? { path: artifact.path, verified: artifact.verified }
                    : { path: artifact.path, label: artifact.label, verified: artifact.verified })),
            })),
            currentStageId: record.stages.find((stage) => stage.status !== 'completed')?.id ?? null,
            updatedAt: record.updatedAt,
        };
    }
    async function getProgressLocked(projectId, project) {
        return toView(await loadFresh(projectId, project));
    }
    return {
        async getProgress(projectId) {
            if (typeof projectId !== 'string' || !projectId.trim()) {
                throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。');
            }
            return exclusive(projectId, async () => getProgressLocked(projectId, await resolveProject(projectId)));
        },
        async getPrompt(input) {
            assertPlainInput(input, '提示词请求');
            if (typeof input.projectId !== 'string' || !input.projectId.trim())
                throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。');
            if (!isStageId(input.stageId))
                throw new WorkbenchError('INVALID_INPUT', 'stageId 不是已知的工作台阶段。');
            return exclusive(input.projectId, async () => {
                const project = await resolveProject(input.projectId);
                const record = await loadFresh(input.projectId, project);
                return renderWorkflowPrompt(project, toView(record), input.stageId);
            });
        },
        async reportStage(input) {
            const report = parseReportInput(input);
            return exclusive(report.projectId, async () => {
                const project = await resolveProject(report.projectId);
                const record = await loadFresh(report.projectId, project);
                const root = await realProjectRoot(project.directory);
                const artifacts = [];
                for (const [index, artifact] of report.artifacts.entries()) {
                    const checked = await verifyArtifact(root, artifact.path);
                    if (!checked.ok)
                        throw invalidArtifactError(artifact.path, checked.reason, index);
                    artifacts.push({
                        path: checked.relativePath,
                        ...(artifact.label === undefined ? {} : { label: artifact.label }),
                        verified: report.source === 'agent',
                    });
                }
                if (report.source === 'agent' && report.status === 'completed' && artifacts.length === 0) {
                    // 正常已在 parseReportInput 拦住；保留此处作为防御，绝不让零产物代理完成落盘。
                    throw new WorkbenchError('INVALID_INPUT', 'Agent 登记阶段完成时至少需要一个真实存在的交付产物。');
                }
                const timestamp = currentIso();
                const stage = record.stages.find((item) => item.id === report.stageId);
                stage.status = report.status;
                stage.note = report.note;
                stage.artifacts = artifacts;
                stage.source = report.source;
                stage.updatedAt = timestamp;
                record.updatedAt = timestamp;
                await store.save(record);
                return toView(record);
            });
        },
    };
}
function parseReportInput(value) {
    assertPlainInput(value, '阶段进度回报');
    if (typeof value.projectId !== 'string' || !value.projectId.trim())
        throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。');
    if (!isStageId(value.stageId))
        throw new WorkbenchError('INVALID_INPUT', 'stageId 不是已知的工作台阶段。');
    if (!isStageStatus(value.status))
        throw new WorkbenchError('INVALID_INPUT', 'status 不是已知的阶段状态。');
    if (value.source !== 'agent' && value.source !== 'user')
        throw new WorkbenchError('INVALID_INPUT', 'source 只能是 agent 或 user。');
    if (value.note !== undefined && typeof value.note !== 'string')
        throw new WorkbenchError('INVALID_INPUT', 'note 必须是字符串。');
    const note = value.note ?? '';
    if ((value.status === 'waiting_user' || value.status === 'blocked') && !note.trim()) {
        throw new WorkbenchError('INVALID_INPUT', '等待用户或已阻塞时必须填写具体说明（note）。');
    }
    if (value.artifacts !== undefined && !Array.isArray(value.artifacts))
        throw new WorkbenchError('INVALID_INPUT', 'artifacts 必须是产物路径数组。');
    const artifacts = [];
    for (const [index, raw] of (value.artifacts ?? []).entries()) {
        if (!isPlainObject(raw) || typeof raw.path !== 'string' || !raw.path.trim()) {
            throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物缺少有效的相对/绝对路径。`, { artifactIndex: index });
        }
        if (raw.path.includes('\0'))
            throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物的路径包含非法字符。`, { artifactIndex: index });
        if (raw.label !== undefined && typeof raw.label !== 'string')
            throw new WorkbenchError('INVALID_INPUT', `第 ${index + 1} 个产物的 label 必须是字符串。`, { artifactIndex: index });
        const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : undefined;
        artifacts.push({ path: raw.path, ...(label === undefined ? {} : { label }) });
    }
    if (value.source === 'agent' && value.status === 'completed' && artifacts.length === 0) {
        throw new WorkbenchError('INVALID_INPUT', 'Agent 登记阶段完成时至少需要一个真实存在的交付产物，不能只报文字。');
    }
    return {
        projectId: value.projectId,
        stageId: value.stageId,
        status: value.status,
        note,
        artifacts,
        source: value.source,
    };
}
function assertPlainInput(value, name) {
    if (!isPlainObject(value))
        throw new WorkbenchError('INVALID_INPUT', `${name}必须是对象。`);
}
function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
function isStageId(value) {
    return typeof value === 'string' && WORKBENCH_STAGE_IDS.includes(value);
}
function isStageStatus(value) {
    return typeof value === 'string' && WORKBENCH_STAGE_STATUSES.includes(value);
}
function isIso(value) {
    return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}
async function realProjectRoot(directory) {
    try {
        const real = await fs.realpath(directory);
        const stats = await fs.stat(real);
        return stats.isDirectory() ? real : null;
    }
    catch {
        return null;
    }
}
/**
 * 判定的对象是“最终真实文件”：既查词法路径在目录内，也查 realpath，阻止工程内链接指向外部。
 * 返回的 relativePath 使用 / 分隔，来自真实目标，供存储与界面跨平台一致地展示。
 */
async function verifyArtifact(root, rawPath) {
    if (root === null)
        return { ok: false, reason: 'project-root-unavailable' };
    if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.includes('\0'))
        return { ok: false, reason: 'invalid-path' };
    const candidate = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(root, rawPath);
    if (!isInside(root, candidate))
        return { ok: false, reason: 'outside-project' };
    let real;
    try {
        real = await fs.realpath(candidate);
    }
    catch {
        return { ok: false, reason: 'not-found' };
    }
    if (!isInside(root, real))
        return { ok: false, reason: 'outside-project' };
    try {
        const stats = await fs.stat(real);
        if (!stats.isFile())
            return { ok: false, reason: 'not-file' };
    }
    catch {
        return { ok: false, reason: 'not-found' };
    }
    return { ok: true, relativePath: path.relative(root, real).split(path.sep).join('/') };
}
function isInside(root, candidate) {
    const relative = path.relative(root, candidate);
    return relative.length > 0 && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function invalidArtifactError(rawPath, reason, index) {
    const message = reason === 'outside-project'
        ? `产物必须位于已绑定的工程目录内：${rawPath}`
        : reason === 'not-file'
            ? `产物路径不是普通文件：${rawPath}`
            : reason === 'project-root-unavailable'
                ? '工程目录当前不可访问，无法核验产物，未登记本次回报。'
                : reason === 'invalid-path'
                    ? `产物路径无效：${rawPath}`
                    : `产物文件不存在或不可读取：${rawPath}`;
    return new WorkbenchError('INVALID_INPUT', message, { reason, artifactIndex: index });
}
function appendNote(existing, addition) {
    const old = existing.trimEnd();
    return old ? `${old}\n${addition}` : addition;
}
function inlineText(value) {
    return value.replace(/[\r\n]+/g, ' ');
}
