import { type WorkbenchWireError } from '../contracts/errors.js';
import type { WorkbenchApi } from '../contracts/api.js';
import { MOCK_API_NOTICE, MOCK_JOB_IDS, MOCK_ROOT } from './fixtures.js';
export type MockScenario = 'populated' | 'empty';
/** startRoomSheets 创建的任务初始结局；静态 MOCK_JOB_IDS 也可以直接 getRoomSheetJob 查看。 */
export type MockJobOutcome = 'all_success' | 'partial_failure' | 'failed' | 'running';
export interface MockWorkbenchOptions {
    scenario?: MockScenario;
    jobOutcome?: MockJobOutcome;
}
export interface MockWorkbenchApi extends WorkbenchApi {
    readonly mode: 'mock';
    /** 界面只要处于模拟模式，就必须显眼展示这条说明。 */
    readonly notice: string;
    readonly scenario: MockScenario;
    readonly jobOutcome: MockJobOutcome;
    readonly fixtureJobIds: typeof MOCK_JOB_IDS;
}
/**
 * 模拟适配器：实现完整的 WorkbenchApi 形状供界面联调，所有记录都在内存里。
 * 它不读写本机文件，不调用宿主桥，也永远不会被 createWorkbenchClient 回退使用。
 * mode:'mock' 与 notice 是给最终展示层的明确模拟标识。
 */
export declare function createMockWorkbenchApi(options?: MockWorkbenchOptions): MockWorkbenchApi;
export { MOCK_API_NOTICE };
export type { WorkbenchWireError };
export { MOCK_ROOT };
