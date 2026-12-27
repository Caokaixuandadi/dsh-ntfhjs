import type { WorkbenchApi } from '../contracts/api.js';
type ParameterMethods = Pick<WorkbenchApi, 'getParameterForms' | 'getParameterForm' | 'importParameterWorkbook' | 'saveParameterDraft' | 'discardParameterDraft' | 'publishParameterForm'>;
/**
 * 仅用于界面/协议演示的纯内存参数表。它不读写任何 Excel，也不作为生产回退。
 * 真实模板、公式、校验与文件写回只在 Host 的 createParameterService 中实现。
 */
export declare function createMockParameterApi(assertProject: (projectId: string) => void): ParameterMethods;
export {};
