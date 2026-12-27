import type { SummaryTable as SummaryTableData, WorkbenchApi } from '../../contracts/index.js';
import type { JobState, OpenFeedback, SheetStatesPhase } from './types.js';
export interface RoomSheetsPanelProps {
    api: WorkbenchApi;
    projectId: string;
    table: SummaryTableData;
    states: SheetStatesPhase;
    /** 已勾选的房间标识（只保留当前简略表中的房间）；勾选控件渲染在上方的 SummaryTable 中。 */
    selection: ReadonlySet<string>;
    /** 当前筛选隐藏、但仍保留在已选中的房间数量（只用于提示）。 */
    hiddenSelectedCount?: number;
    /** 是否有生成任务正在启动/运行（含任务状态暂不可查）。 */
    generating: boolean;
    job: JobState | null;
    onRefreshStates: (quiet?: boolean) => void;
    onSetSelection: (roomIds: string[]) => void;
    onGenerate: () => void;
    /** 以 regenerate=true 强制重新生成并校验指定房间的计算书（当前结果是否转绿取决于本次真实结果）。 */
    onRegenerate: (roomIds: string[]) => void;
    onRetryPoll: () => void;
    onFeedback: (feedback: OpenFeedback | null) => void;
}
/**
 * 07 房间计算书：展示每间房的计算书现状，勾选房间发起生成任务，展示真实任务状态/失败原因，
 * 并允许打开已登记的计算书文件。
 *
 * 本组件不持有任务状态与轮询（由 ResultsPanel 统一调度），只通过回调发出意图；
 * 勾选集合始终由 ResultsPanel 按当前简略表房间收窄后再传进来。
 * 未勾选的房间绝不发送给后端；命令处于启动/运行/查询失败状态时锁定勾选。
 */
export declare function RoomSheetsPanel(props: RoomSheetsPanelProps): import("react").JSX.Element;
export default RoomSheetsPanel;
