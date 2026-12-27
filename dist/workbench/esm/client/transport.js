import { WorkbenchError, isWorkbenchErrorCode } from '../contracts/errors.js';
import { WORKBENCH_RPC_PATH } from '../contracts/protocol.js';
/**
 * 生产门面：通过同源 fetch 调用宿主 01 的 RPC 桥。
 * 它不带任何模拟回退；网络错误、非 JSON 响应和后端未接入都作为 WorkbenchError 抛给界面。
 */
export function createWorkbenchClient(options = {}) {
    const rpcPath = options.rpcPath ?? WORKBENCH_RPC_PATH;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const fetchImpl = options.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    async function call(method, ...params) {
        if (!fetchImpl) {
            throw new WorkbenchError('BACKEND_UNAVAILABLE', '当前环境没有可用的网络连接，无法访问工作台后端。');
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        try {
            response = await fetchImpl(rpcPath, {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify({ method, params }),
                signal: controller.signal,
            });
        }
        catch (error) {
            const timedOut = controller.signal.aborted;
            throw new WorkbenchError('BACKEND_UNAVAILABLE', timedOut ? '工作台后端响应超时，请稍后重试。' : '无法连接工作台后端，请确认插件已加载并刷新页面。', undefined, { cause: error });
        }
        finally {
            clearTimeout(timer);
        }
        // 宿主对已知错误返回 HTTP 400、未知异常返回 HTTP 500，响应体都是统一 JSON 信封；
        // 状态码不参与业务分支，只按信封内的 ok/error 还原结果。
        let payload;
        try {
            payload = await response.json();
        }
        catch {
            throw new WorkbenchError('BACKEND_UNAVAILABLE', `工作台后端响应异常（HTTP ${response.status}）。`);
        }
        if (payload === null || typeof payload !== 'object') {
            throw new WorkbenchError('BACKEND_UNAVAILABLE', '工作台后端返回了无法识别的响应。');
        }
        const envelope = payload;
        if (envelope.ok === true && Object.prototype.hasOwnProperty.call(envelope, 'value'))
            return envelope.value;
        if (envelope.ok === false && envelope.error && typeof envelope.error === 'object') {
            const error = envelope.error;
            if (isWorkbenchErrorCode(error.code) && typeof error.message === 'string' && error.message) {
                throw new WorkbenchError(error.code, error.message, error.details);
            }
        }
        throw new WorkbenchError('BACKEND_UNAVAILABLE', '工作台后端返回了无法识别的响应。');
    }
    return {
        mode: 'live',
        listProjects: () => call('listProjects'),
        createProject: (input) => call('createProject', input),
        getProject: (projectId) => call('getProject', projectId),
        getProgress: (projectId) => call('getProgress', projectId),
        getPrompt: (projectId, stageId) => call('getPrompt', projectId, stageId),
        reportStage: (input) => call('reportStage', input),
        getSummary: (projectId) => call('getSummary', projectId),
        getRoomSheetStates: (projectId, roomIds, summaryFingerprint) => call('getRoomSheetStates', projectId, roomIds, summaryFingerprint),
        startRoomSheets: (input) => call('startRoomSheets', input),
        getRoomSheetJob: (jobId) => call('getRoomSheetJob', jobId),
        exportRoomSheets: (input) => call('exportRoomSheets', input),
        getParameterForms: (projectId) => call('getParameterForms', projectId),
        getParameterForm: (projectId, kind) => call('getParameterForm', projectId, kind),
        importParameterWorkbook: (projectId, kind) => call('importParameterWorkbook', projectId, kind),
        saveParameterDraft: (projectId, kind, input) => call('saveParameterDraft', projectId, kind, input),
        discardParameterDraft: (projectId, kind) => call('discardParameterDraft', projectId, kind),
        publishParameterForm: (projectId, kind, input) => call('publishParameterForm', projectId, kind, input),
        openFile: (input) => call('openFile', input),
    };
}
