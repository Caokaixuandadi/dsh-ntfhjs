/**
 * 08 简略表与出书界面 —— 对外入口。
 *
 * 宿主/页面（09 集成、client/page.tsx）只需：
 *   import ResultsPanel from './ui/results/index.js'
 *   <ResultsPanel api={api} projectId={currentProjectId} />
 *
 * 所有数据都来自传入的 WorkbenchApi（05 门面），本目录不直接读写文件、不计算负荷。
 */
export { ResultsPanel, default } from './ResultsPanel.js'
export type { ResultsPanelProps } from './ResultsPanel.js'
export { RoomSheetsPanel } from './RoomSheetsPanel.js'
export type { RoomSheetsPanelProps } from './RoomSheetsPanel.js'
export { SheetReviewNotice } from './SheetReviewNotice.js'
export { SummaryTable } from './SummaryTable.js'
export type { SummarySelectionControl, SummaryTableProps } from './SummaryTable.js'
export {
  NULL_PLACEHOLDER,
  columnAccessibleName,
  compareSummaryValues,
  describeJobItemStatus,
  describeJobStatus,
  describeSheetReview,
  describeSheetState,
  describeWarningSource,
  errorMessageOf,
  filterSummaryRows,
  formatSummaryCell,
  formatTimestamp,
  isAbsoluteDirectoryPath,
  isNumericColumn,
  isTerminalJobStatus,
  pendingReviewItemCount,
  SHEET_REVIEW_CAUTION,
  sheetReviewOf,
  sortSummaryRows,
} from './format.js'
export type { SheetReviewSummary, SortDirection, SummarySort } from './format.js'
export { resultsCss, tokens, toneColor, toneSurface } from './theme.js'
export type {
  BadgeDisplay,
  ExportPhase,
  JobState,
  JobUiStatus,
  OpenFeedback,
  SheetStatesPhase,
  SummaryPhase,
  Tone,
  UiError,
} from './types.js'
