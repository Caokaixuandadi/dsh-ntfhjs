import type { ParameterWorkbookKind } from '../../contracts/types.js';
import type { WorkbenchDataBackend } from '../../contracts/api.js';
export declare const PARAMETER_HANDOFF_SEGMENTS: readonly ["工作台记录", "输入"];
export declare const PARAMETER_STATE_SCHEMA_VERSION = 1;
export declare const PARAMETER_KINDS: readonly ParameterWorkbookKind[];
export interface ParameterServiceDependencies {
    getProject(projectId: string): Promise<{
        id: string;
        directory: string;
    }>;
    getScope?(projectId: string): Promise<{
        directory: string;
        filePath(name: string): string;
        readJson<T>(name: string): Promise<T | undefined>;
        writeJson<T>(name: string, value: T): Promise<void>;
    }>;
    now?: () => Date;
    /** 测试并发发布冲突：在最后一次源文件哈希复核之前调用。 */
    beforeHandoffReplace?: () => void | Promise<void>;
}
export interface ParameterService extends Pick<WorkbenchDataBackend, 'getParameterForms' | 'getParameterForm' | 'importParameterWorkbook' | 'saveParameterDraft' | 'discardParameterDraft' | 'publishParameterForm'> {
}
export declare function createParameterService(deps: ParameterServiceDependencies): ParameterService;
