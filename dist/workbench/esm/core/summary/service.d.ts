import { type SummaryView } from '../../contracts/index.js';
import type { SummaryService, SummaryServiceOptions } from './types.js';
/** 创建简略表服务；配置有问题在创建时立即以 INVALID_INPUT 抛出。 */
export declare function createSummaryService(options: SummaryServiceOptions): SummaryService;
/** 一次性便捷入口；与 createSummaryService(options).getSummary(projectId) 行为相同。 */
export declare function readSummaryView(projectId: string, options: SummaryServiceOptions): Promise<SummaryView>;
