import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { WORKBENCH_STAGE_IDS, WORKBENCH_STAGE_STATUSES } from '../../contracts/types.js';
import { WorkbenchError, isWorkbenchError } from '../../contracts/errors.js';
export function createFileWorkflowProgressStore(options) {
    if (!isPlainObject(options) || typeof options.directory !== 'string' || !options.directory.trim() || !path.isAbsolute(options.directory)) {
        throw new WorkbenchError('INVALID_INPUT', '进度存储目录必须是已确定的绝对路径。');
    }
    const directory = path.resolve(options.directory);
    function pathFor(projectId) {
        if (typeof projectId !== 'string' || !projectId.trim()) {
            throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。');
        }
        // 不透明项目标识可能包含任意字符，不能直接用作文件名或路径片段。
        const digest = createHash('sha256').update(projectId, 'utf8').digest('hex');
        return path.join(directory, `workflow-${digest}.json`);
    }
    return {
        async load(projectId) {
            const file = pathFor(projectId);
            let text;
            try {
                text = await fs.readFile(file, 'utf8');
            }
            catch (error) {
                if (isNodeError(error) && error.code === 'ENOENT')
                    return undefined;
                throw new WorkbenchError('INTERNAL_ERROR', '无法读取工作台进度数据。', { operation: 'read', reason: errorCode(error) }, { cause: error });
            }
            let parsed;
            try {
                parsed = JSON.parse(text);
            }
            catch (error) {
                throw new WorkbenchError('STORAGE_CORRUPT', '工作台进度数据不是有效的 JSON，未覆盖原文件。', { reason: 'invalid-json' }, { cause: error });
            }
            assertWorkflowProgressRecord(parsed, projectId);
            return parsed;
        },
        async save(record) {
            assertWorkflowProgressRecord(record);
            const file = pathFor(record.projectId);
            const temporary = path.join(directory, `${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
            try {
                await fs.mkdir(directory, { recursive: true });
                await fs.writeFile(temporary, `${JSON.stringify(record, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
                // 临时文件与正式文件同目录；写完整内容后才替换，避免半截 JSON。
                await fs.rename(temporary, file);
            }
            catch (error) {
                // writeFile 失败也可能已留下半截临时文件；无条件清理，不碰正式文件。
                await fs.rm(temporary, { force: true }).catch(() => undefined);
                throw new WorkbenchError('INTERNAL_ERROR', '无法保存工作台进度数据，原记录未确认变更。', { operation: 'write', reason: errorCode(error) }, { cause: error });
            }
        },
    };
}
/**
 * 正式装配用适配器：把进度写进 02 的项目状态作用域（固定单层文件名 workflow.json），
 * 由 02 保证目录隔离、原子写、坏 JSON 诊断以及同进程跨实例的文件锁。
 * 本文件不导入 02 的实现，避免 03 分支依赖尚未合并的工程库；09 负责把两者接起来。
 */
export function createProjectScopeWorkflowProgressStore(options) {
    if (!isPlainObject(options) || !isPlainObject(options.scopes) || typeof options.scopes.projectScope !== 'function') {
        throw new WorkbenchError('INVALID_INPUT', '项目作用域进度存储需要提供 projectScope(projectId) 的项目库实例。');
    }
    const scopes = options.scopes;
    const fileName = 'workflow.json';
    async function scopeFor(projectId) {
        assertProjectId(projectId);
        let scope;
        try {
            scope = await scopes.projectScope(projectId);
        }
        catch (error) {
            if (isWorkbenchError(error))
                throw error;
            throw new WorkbenchError('INTERNAL_ERROR', '无法取得工程的工作台状态作用域。', { operation: 'scope', reason: errorCode(error) }, { cause: error });
        }
        if (!scope || typeof scope !== 'object' ||
            scope.projectId !== projectId ||
            typeof scope.readJson !== 'function' ||
            typeof scope.writeJson !== 'function') {
            throw new WorkbenchError('INTERNAL_ERROR', '项目库返回的工作台状态作用域与当前工程不匹配或接口不完整。', { operation: 'scope', reason: 'invalid-scope' });
        }
        return scope;
    }
    return {
        async load(projectId) {
            const scope = await scopeFor(projectId);
            let value;
            try {
                value = await scope.readJson(fileName);
            }
            catch (error) {
                if (isWorkbenchError(error))
                    throw error;
                throw new WorkbenchError('INTERNAL_ERROR', '无法读取工程工作台进度数据。', { operation: 'read', reason: errorCode(error) }, { cause: error });
            }
            if (value === undefined)
                return undefined;
            assertWorkflowProgressRecord(value, projectId);
            return value;
        },
        async save(record) {
            assertWorkflowProgressRecord(record);
            const scope = await scopeFor(record.projectId);
            try {
                await scope.writeJson(fileName, record);
            }
            catch (error) {
                if (isWorkbenchError(error))
                    throw error;
                throw new WorkbenchError('INTERNAL_ERROR', '无法保存工程工作台进度数据。', { operation: 'write', reason: errorCode(error) }, { cause: error });
            }
        },
    };
}
function assertProjectId(projectId) {
    if (typeof projectId !== 'string' || !projectId.trim()) {
        throw new WorkbenchError('INVALID_INPUT', 'projectId 必须是非空字符串。');
    }
}
/** 按工程隔离的内存实现；供集成测试和临时宿主使用，不提供跨进程持久化。 */
export function createMemoryWorkflowProgressStore() {
    const records = new Map();
    return {
        async load(projectId) {
            const found = records.get(projectId);
            return found === undefined ? undefined : structuredClone(found);
        },
        async save(record) {
            assertWorkflowProgressRecord(record);
            records.set(record.projectId, structuredClone(record));
        },
    };
}
/**
 * 检查磁盘/注入存储读出的内容。错误只说明损坏类型，不试图“修好”可疑记录，
 * 避免把损坏状态误当成某个用户确认或代理完成的结果。
 */
export function assertWorkflowProgressRecord(value, expectedProjectId) {
    if (!isPlainObject(value) || value.version !== 1 || typeof value.projectId !== 'string' || !value.projectId) {
        throw corrupt('进度记录结构或版本无效');
    }
    if (expectedProjectId !== undefined && value.projectId !== expectedProjectId)
        throw corrupt('进度记录所属工程不一致');
    if (!isIsoDateTime(value.updatedAt))
        throw corrupt('进度记录更新时间无效');
    if (!Array.isArray(value.stages) || value.stages.length !== WORKBENCH_STAGE_IDS.length)
        throw corrupt('进度阶段数量无效');
    value.stages.forEach((stage, index) => assertStageProgress(stage, WORKBENCH_STAGE_IDS[index]));
}
function assertStageProgress(value, expectedId) {
    if (!isPlainObject(value) || value.id !== expectedId)
        throw corrupt('进度阶段标识或顺序无效');
    if (typeof value.status !== 'string' || !WORKBENCH_STAGE_STATUSES.includes(value.status))
        throw corrupt('进度阶段状态无效');
    if (typeof value.note !== 'string')
        throw corrupt('进度阶段说明无效');
    if (value.source !== null && value.source !== 'agent' && value.source !== 'user')
        throw corrupt('进度阶段来源无效');
    if (value.updatedAt !== null && !isIsoDateTime(value.updatedAt))
        throw corrupt('进度阶段更新时间无效');
    if (!Array.isArray(value.artifacts))
        throw corrupt('进度阶段产物清单无效');
    for (const artifact of value.artifacts) {
        if (!isPlainObject(artifact) || typeof artifact.path !== 'string' || !artifact.path.trim())
            throw corrupt('进度产物路径无效');
        if (artifact.label !== undefined && typeof artifact.label !== 'string')
            throw corrupt('进度产物名称无效');
        if (typeof artifact.verified !== 'boolean')
            throw corrupt('进度产物核验标志无效');
    }
}
function corrupt(reason) {
    return new WorkbenchError('STORAGE_CORRUPT', `工作台进度数据已损坏：${reason}。请保留原文件并与管理员核对；未覆盖原数据。`, { reason });
}
function isIsoDateTime(value) {
    return typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}
function isPlainObject(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
}
function isNodeError(value) {
    return value instanceof Error && 'code' in value;
}
function errorCode(value) {
    return isNodeError(value) && typeof value.code === 'string' ? value.code : 'unknown';
}
