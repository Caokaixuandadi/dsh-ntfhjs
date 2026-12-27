/**
 * 04 负荷简略表读取 —— 对外唯一入口（由 09 装配；05 用 getSummary 与简略表指纹联动）。
 *
 *   import { createSummaryService } from './core/summary/index.js'
 *   const summary = createSummaryService({
 *     getProject: (projectId) => projectStore.get(projectId),          // 02 的记录或 null
 *     registerFile: (input) => registry.register(input),             // 01 可信宿主登记簿
 *     onRegisterError: (error) => logger.warn(error),
 *   })
 *   const view = await summary.getSummary(projectId)                  // SummaryView
 */
export { createSummaryService, readSummaryView } from './service.js'
export {
  SUMMARY_COLUMN_LAYOUT,
  SUMMARY_HOURLY_SHEET_NAME,
  SUMMARY_OVERVIEW_SHEET_NAME,
  SUMMARY_WORKBOOK_RELATIVE_PATH,
  fingerprintSummaryWorkbook,
  parseSummaryWorkbook,
} from './summary-table.js'
export type { ParseSummaryOptions, SummaryColumnSpec } from './summary-table.js'
export type {
  SummaryFileRegistration,
  SummaryProjectRecord,
  SummaryProjectResolver,
  SummaryRegisterFile,
  SummaryService,
  SummaryServiceOptions,
} from './types.js'
