/**
 * 工作台共享类型（任务包 00《共享接口约定》的可执行版本）。
 *
 * 本文件只描述边界数据，不包含任何业务计算、读写实现或界面状态。
 * 02–08 只能通过这里导出的类型以及 WorkbenchApi 交互。
 */
export const WORKBENCH_STAGE_IDS = [
    'project_prep',
    'drawing_basics',
    'room_selection',
    'envelope_params',
    'envelope_compliance',
    'internal_gains',
    'room_loads',
    'summary_books',
];
export const WORKBENCH_STAGE_STATUSES = [
    'not_started',
    'in_progress',
    'waiting_user',
    'completed',
    'blocked',
];
