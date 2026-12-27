import type { WorkbenchApi } from '../../contracts/index.js';
import type { DirectoryPicker } from '../directory-choice.js';
export interface ResultsPanelProps {
    /** 只能使用 05 工作台门面的实例；真实/模拟均由 api.mode 决定。 */
    api: WorkbenchApi;
    /** 当前工程标识；变化时清空上一工程的全部结果。 */
    projectId: string;
    /** getRoomSheetJob 的轮询间隔（毫秒），默认 1500。 */
    pollIntervalMs?: number;
    /** 简略表每页显示行数，默认 50。 */
    pageSize?: number;
    /** 可选文件夹选择器；不传/为 null 时导出目录只保留手动绝对路径输入。 */
    pickDirectory?: DirectoryPicker | null;
}
/**
 * 08 结果与出书总成：简略表 + 房间计算书 + 生成任务 + 导出。
 *
 * 只通过 WorkbenchApi 工作（不直接读写文件、不重新计算负荷、不伪造任务）；
 * 所有异步结果在落地前都校验当前工程/简略表版本/请求序号，防止旧响应污染新状态。
 */
export declare function ResultsPanel({ api, projectId, pollIntervalMs, pageSize, pickDirectory }: ResultsPanelProps): import("react").JSX.Element;
export default ResultsPanel;
