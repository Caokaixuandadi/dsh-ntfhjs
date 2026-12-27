/** 01 的宿主路由与同源浏览器传输共用的精确路径。 */
export const WORKBENCH_RPC_PATH = '/__ntfhjs/workbench/rpc';
export const WORKBENCH_API_METHODS = [
    'listProjects',
    'createProject',
    'getProject',
    'getProgress',
    'getPrompt',
    'reportStage',
    'getSummary',
    'getRoomSheetStates',
    'startRoomSheets',
    'getRoomSheetJob',
    'exportRoomSheets',
    'getParameterForms',
    'getParameterForm',
    'importParameterWorkbook',
    'saveParameterDraft',
    'discardParameterDraft',
    'publishParameterForm',
    'openFile',
];
export function isWorkbenchApiMethod(value) {
    return typeof value === 'string' && WORKBENCH_API_METHODS.includes(value);
}
