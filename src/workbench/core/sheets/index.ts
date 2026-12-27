/**
 * 05 按房间出计算书 —— 对外入口。
 *
 * 由 09 装配：`createRoomSheetsService({ getProject, getSummary, registerFile })` 得到
 * `RoomSheetService`（自身可枚举的普通对象），把其中四个 RPC 方法挂到后端即可，
 * `dispose`/`waitForIdle` 仅供宿主卸载与测试使用。完整接线示例见同目录 README.md。
 */
export { createRoomSheetsService } from './service.js'
export { resolveRoomSheetToolchain, runToolProcess, childEnvironment } from './toolchain.js'
export type { RoomSheetToolchainOptions } from './toolchain.js'
export { buildRoomCatalog, roomCodeProblem, parseRoomFile } from './rooms.js'
export {
  ROOM_SHEET_WARNING_CODES,
  classifyGeneratorWarning,
  collectRoomSheetWarnings,
  lookupCityWinterTemps,
  mergeGeneratorWarnings,
  parseGeneratorWarningLines,
  precheckRoomInput,
  reviewInfoFromRecord,
  reviewInfoFromWarnings,
} from './warnings.js'
export type { CityWinterTemps, RoomSheetPrecheckOptions } from './warnings.js'
export {
  WORKBENCH_STATE_DIRECTORY,
  ROOM_SHEET_RECORD_SCHEMA,
  recordShapeProblem,
  readRecord,
  verifyRecordIntegrity,
  resolveRecordPaths,
  sheetsRoot,
  recordsDirectory,
  artifactsDirectory,
  stagingDirectory,
  recordFile,
} from './store.js'
export type {
  RoomSheetFileRegistration,
  RoomSheetLogger,
  RoomSheetRecord,
  RoomSheetService,
  RoomSheetServiceDependencies,
  RoomSheetStateInfo,
  RoomSheetJobInfo,
  RoomSheetJobItemInfo,
  RoomSheetExportedFileInfo,
  RoomSheetExportResultInfo,
  RoomSheetReviewInfo,
  RoomSheetWarning,
  RoomSheetToolInvocation,
  RoomSheetToolResult,
  RoomSheetToolRunner,
  RoomSheetToolchain,
  RoomSheetToolchainResolution,
  RoomCatalog,
  RoomInputCandidate,
} from './types.js'
