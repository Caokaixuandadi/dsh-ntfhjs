import type { WorkbenchApi } from '../../contracts/api.js';
import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js';
import { type ProgressSummary } from './model.js';
export type ProjectListState = {
    status: 'loading';
} | {
    status: 'error';
    message: string;
    code: string | null;
} | {
    status: 'ready';
    projects: ProjectRecord[];
};
export type ProjectProgressState = {
    status: 'loading';
} | {
    status: 'ready';
    summary: ProgressSummary;
    updatedAt: string;
} | {
    status: 'error';
    message: string;
    code: string | null;
};
export interface UseProjectLibraryResult {
    list: ProjectListState;
    progress: Readonly<Record<string, ProjectProgressState | undefined>>;
    reloadList: () => void;
    retryProgress: (projectId: string) => void;
    createProject: (input: CreateProjectInput) => Promise<ProjectRecord>;
}
export declare function useProjectLibrary(api: WorkbenchApi): UseProjectLibraryResult;
