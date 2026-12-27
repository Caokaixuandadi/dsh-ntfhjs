import type { WorkbenchDataBackend } from '../../contracts/api.js';
import type { CreateProjectInput, ProjectRecord } from '../../contracts/types.js';
import { type AtomicWriteHooks } from './atomic.js';
import { type WorkbenchDataDirOptions } from './paths.js';
export interface ProjectLibraryLogger {
    warn?(message: string, ...args: unknown[]): void;
}
export interface ProjectLibraryOptions extends WorkbenchDataDirOptions {
    /** 时钟注入（测试/可复现）；默认系统时间。 */
    now?: () => Date;
    /** 可选日志口（例如宿主传入的 ctx.logger）；只用于备份写入失败等非致命告警。 */
    logger?: ProjectLibraryLogger;
    /** 测试用故障注入：在原子替换正式文件之前调用（只作用于项目库主文件与项目状态写入）。 */
    beforeReplace?: AtomicWriteHooks['beforeReplace'];
}
/** 项目库主文件与备份的健康度快照（只读，不抛错）。 */
export interface ProjectCatalogDiagnostics {
    dataDir: string;
    catalogFile: string;
    status: 'ok' | 'missing' | 'corrupt';
    projectCount: number | null;
    reason?: string;
    backup: {
        file: string;
        status: 'ok' | 'missing' | 'corrupt';
        projectCount: number | null;
        reason?: string;
    };
}
export interface RestoreProjectCatalogResult {
    restored: boolean;
    reason: 'catalog-healthy' | 'catalog-missing' | 'restored-from-backup';
    projectCount: number;
    /** 恢复成功时，损坏主文件被隔离保存到数据区的相对位置（backups/ 下），便于排查。 */
    quarantinedFile?: string;
}
/**
 * 每个项目独立的工作台状态作用域（位于工作台数据区的 state/<projectId>/ 内）。
 * 供 03 进度、后续步骤与结果登记使用：文件永远落在这里，绝不写进用户工程目录或原始资料目录。
 */
export interface ProjectStorageScope {
    readonly projectId: string;
    /** 该项目的状态目录绝对路径（由数据区 + 已校验的 projectId 拼成）。 */
    readonly directory: string;
    /** 解析作用域内的单层文件名（校验名称并返回绝对路径，不触碰磁盘）。 */
    filePath(name: string): string;
    /** 创建并返回该项目的状态目录。 */
    ensureDirectory(): Promise<string>;
    /** 读取 JSON；文件不存在返回 undefined，内容损坏抛 STORAGE_CORRUPT。 */
    readJson<T = unknown>(name: string): Promise<T | undefined>;
    /** 原子写入 JSON（覆盖旧文件）；失败不破坏旧内容。 */
    writeJson<T = unknown>(name: string, value: T): Promise<void>;
    /** 在作用域内串行执行“读当前值 → 计算 → 原子写回”，返回新值；防止并发更新丢失。 */
    updateJson<T = unknown>(name: string, updater: (current: T | undefined) => T | Promise<T>): Promise<T>;
    /** 删除 JSON；文件本不存在返回 false。 */
    deleteJson(name: string): Promise<boolean>;
}
export declare class ProjectLibrary implements Pick<WorkbenchDataBackend, 'listProjects' | 'createProject' | 'getProject'> {
    /** 本插件工作台数据根目录（仅此目录会被写入元数据/状态）。 */
    readonly dataDir: string;
    readonly catalogFile: string;
    readonly backupFile: string;
    readonly stateRoot: string;
    private readonly now;
    private readonly logger;
    private readonly hooks;
    private readonly catalogLockKey;
    constructor(options?: ProjectLibraryOptions);
    listProjects(): Promise<ProjectRecord[]>;
    getProject(projectId: string): Promise<ProjectRecord>;
    createProject(input: CreateProjectInput): Promise<ProjectRecord>;
    /**
     * 取得某项目的工作台状态作用域；未知 projectId 抛 PROJECT_NOT_FOUND。
     * 作用域内的数据落于 `<dataDir>/state/<projectId>/`，与工程目录、源文件目录完全隔离。
     */
    projectScope(projectId: string): Promise<ProjectStorageScope>;
    /** 只读诊断：给出主文件与备份的健康度（不抛错，不修改文件）。 */
    diagnoseCatalog(): Promise<ProjectCatalogDiagnostics>;
    /**
     * 显式从 .bak 备份恢复损坏的项目库：
     *   1. 主文件健康或缺失时不动作（缺失不能凭空造数据，恢复备份另有语义）；
     *   2. 先把损坏主文件复制隔离到 backups/ 下（保留现场，供人工排查）；
     *   3. 再用已校验的备份内容原子替换主文件。
     * 备份缺失或同样损坏时抛 STORAGE_CORRUPT，且主文件保持不变。
     */
    restoreCatalogFromBackup(): Promise<RestoreProjectCatalogResult>;
    private realPathKeyOf;
    private loadCatalogOrThrow;
    /**
     * 提交项目库：临时文件 + fsync + rename 原子替换主文件；主文件成功后同步刷新 .bak。
     * 备份只是主文件的副本，备份写入失败不影响已提交的结果（只记告警）。
     */
    private commitCatalog;
    private createScope;
}
/** 创建项目库服务（纯服务对象；由 09 装配进 host bridge，本身不注册任何 HTTP/插件入口）。 */
export declare function createProjectLibrary(options?: ProjectLibraryOptions): ProjectLibrary;
