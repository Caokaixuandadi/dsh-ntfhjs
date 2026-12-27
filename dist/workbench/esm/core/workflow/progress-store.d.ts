import type { IsoDateTime, StageProgress } from '../../contracts/types.js';
/**
 * 03 自有进度文件的内容。它按 projectId 隔离，不缓存工程目录或项目名称；
 * 那些仍由 02 项目库维护，结合读取时使用当前项目记录。
 */
export interface WorkflowProgressRecord {
    version: 1;
    projectId: string;
    stages: StageProgress[];
    updatedAt: IsoDateTime;
}
/**
 * 09 装配时注入的持久化边界。load 返回 undefined 表示该工程尚无进度文件。
 * service 负责每工程的读-改-写串行化；同一存储被多个 service 并发写入不由本接口保证。
 */
export interface WorkflowProgressStore {
    load(projectId: string): Promise<WorkflowProgressRecord | undefined>;
    save(record: WorkflowProgressRecord): Promise<void>;
}
export interface FileWorkflowProgressStoreOptions {
    /** 建议由 09 放在宿主自己的持久数据目录内，不要再放进用户工程目录。 */
    directory: string;
}
export declare function createFileWorkflowProgressStore(options: FileWorkflowProgressStoreOptions): WorkflowProgressStore;
/** 02 项目库 ProjectStorageScope 中本适配器实际依赖的能力（不耦合其内部实现）。 */
export interface WorkflowProjectProgressScope {
    readonly projectId: string;
    readJson<T = unknown>(name: string): Promise<T | undefined>;
    writeJson<T = unknown>(name: string, value: T): Promise<void>;
}
/** 02 `ProjectLibrary` 的结构子集：通过 projectScope(projectId) 取得工程级状态作用域。 */
export interface WorkflowProjectScopeProvider {
    projectScope(projectId: string): Promise<WorkflowProjectProgressScope>;
}
export interface ProjectScopeWorkflowProgressStoreOptions {
    /** 由 09 传入 `createProjectLibrary(...)` 的实例。 */
    scopes: WorkflowProjectScopeProvider;
}
/**
 * 正式装配用适配器：把进度写进 02 的项目状态作用域（固定单层文件名 workflow.json），
 * 由 02 保证目录隔离、原子写、坏 JSON 诊断以及同进程跨实例的文件锁。
 * 本文件不导入 02 的实现，避免 03 分支依赖尚未合并的工程库；09 负责把两者接起来。
 */
export declare function createProjectScopeWorkflowProgressStore(options: ProjectScopeWorkflowProgressStoreOptions): WorkflowProgressStore;
/** 按工程隔离的内存实现；供集成测试和临时宿主使用，不提供跨进程持久化。 */
export declare function createMemoryWorkflowProgressStore(): WorkflowProgressStore;
/**
 * 检查磁盘/注入存储读出的内容。错误只说明损坏类型，不试图“修好”可疑记录，
 * 避免把损坏状态误当成某个用户确认或代理完成的结果。
 */
export declare function assertWorkflowProgressRecord(value: unknown, expectedProjectId?: string): asserts value is WorkflowProgressRecord;
