import type { RoomSheetService, RoomSheetServiceDependencies } from './types.js';
/**
 * 创建 05 房间计算书服务。不触碰 01 的传输层与页面，只依赖注入的工程/简略表读取
 * 与可选的宿主文件登记；四个方法与 `WorkbenchDataBackend` 中对应签名一致，由 09 装配。
 */
export declare function createRoomSheetsService(deps: RoomSheetServiceDependencies): RoomSheetService;
