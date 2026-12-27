/**
 * 单个项目卡片：名称、目录、创建/最近修改时间、阶段进度。
 * 整卡可点打开项目；卡片内的“重试”“打开项目”按钮各自 stopPropagation，避免误触发。
 */
import type { ProjectRecord } from '../../contracts/types.js';
import type { ProjectProgressState } from './useProjectLibrary.js';
export interface ProjectCardProps {
    project: ProjectRecord;
    /** 仅用于给图标块轮换配色，不参与逻辑。 */
    index: number;
    /** undefined 等同 loading（列表刚 ready、进度请求尚未落状态的一帧）。 */
    progress: ProjectProgressState | undefined;
    onOpen: (projectId: string) => void;
    onRetryProgress: (projectId: string) => void;
}
export declare function ProjectCard({ project, index, progress, onOpen, onRetryProgress }: ProjectCardProps): import("react").JSX.Element;
