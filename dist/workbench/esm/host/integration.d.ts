import type { WorkbenchDataBackend } from '../contracts/api.js';
import type { HostContextLike } from './index.js';
import { type ProjectLibrary } from './projects/index.js';
import { type WorkflowService } from '../core/workflow/index.js';
import { type SummaryService } from '../core/summary/index.js';
import { type ParameterService } from '../core/parameters/service.js';
import { type RoomSheetService, type RoomSheetServiceDependencies } from '../core/sheets/index.js';
import type { WorkbenchFileRegistration } from './registry.js';
/** 与根插件 makeLogger / ctx.logger 兼容的最小日志形状（只使用告警）。 */
export interface WorkbenchIntegrationLogger {
    warn?(message: string, ...args: unknown[]): void;
}
/** 可由 09 透传给 05 的安全覆盖项；工程/简略表/登记回调始终由装配层注入，不能被覆盖。 */
export type WorkbenchSheetOverrides = Partial<Pick<RoomSheetServiceDependencies, 'python' | 'skillsDirectory' | 'dataDirectory' | 'templateFile' | 'cityDatabaseFile' | 'parameterDatabaseFile' | 'roomInputFile' | 'resolveRoomCode' | 'timeoutMs' | 'logger' | 'now' | 'toolRunner' | 'platform' | 'env' | 'homeDirectory'>>;
export interface WorkbenchIntegrationOptions {
    /** 等同于 index.js 的 config.dataDir：插件数据根，工作台数据落 `<pluginDataDir>/workbench`。 */
    pluginDataDir?: string;
    /** 直接覆盖工作台数据根（测试/自定义部署），优先级高于 pluginDataDir。 */
    dataDir?: string;
    dshHome?: string;
    env?: Readonly<Record<string, string | undefined>>;
    /** 等同于 config.skillsDir；默认 DSH 主目录下 skills。 */
    skillsDirectory?: string;
    /** ntfhjs 用户数据根（数据库在 `<dataDirectory>/_data`）；默认 pluginDataDir 或 DSH 主目录下 ntfhjs。 */
    dataDirectory?: string;
    /** 等同于 config.python。 */
    python?: string;
    now?: () => Date;
    logger?: WorkbenchIntegrationLogger;
    /** 初始登记回调；安装宿主后会改为安装实例的 registerFile（同一个内存登记簿）。 */
    registerFile?: (input: WorkbenchFileRegistration) => unknown;
    /** 测试/专家入口：覆盖 05 的非结构依赖（工具执行器、模板、超时等）。 */
    sheets?: WorkbenchSheetOverrides;
    onError?: (error: unknown) => void;
}
/**
 * 02–05 的同一个已装配业务层。浏览器 RPC 与 Agent 阶段回报工具都引用这里的
 * workflow / summary / sheets 实例，不存在两份状态或第二套数据来源。
 */
export interface IntegratedWorkbench {
    readonly backend: WorkbenchDataBackend;
    readonly library: ProjectLibrary;
    readonly workflow: WorkflowService;
    readonly summary: SummaryService;
    readonly parameters: ParameterService;
    readonly sheets: RoomSheetService;
    /** 安装完成后由宿主注入真实登记簿；之后每次摘要读取/出书都会重新登记可打开产物。 */
    setRegisterFile(register: ((input: WorkbenchFileRegistration) => unknown) | undefined): void;
    dispose(): void;
}
/**
 * 创建真实的 02–05 业务服务，不绑定任何具体宿主实例，也不读取或写入模拟数据。
 * 生产入口由 ensureIntegratedWorkbench / integrateWorkbenchBackend 调用。
 */
export declare function createIntegratedWorkbench(options?: WorkbenchIntegrationOptions): IntegratedWorkbench;
/** 安装期间供 01 文件登记、03 工具注册与 05 出书共享同一业务层。 */
export declare function ensureIntegratedWorkbench(ctx: HostContextLike, options?: WorkbenchIntegrationOptions): IntegratedWorkbench;
/** 按宿主 ctx 取回已装配业务层（未装配返回 null）。 */
export declare function getIntegratedWorkbench(ctx: object): IntegratedWorkbench | null;
/**
 * 09 的唯一后端装配点：真实 02–05 服务聚合为一个 WorkbenchDataBackend。
 * 同一 ctx 重复调用返回同一个 bundle / backend；配置以首次装配为准（index.js 两处入口传同一份）。
 */
export declare function integrateWorkbenchBackend(ctx: HostContextLike, options?: WorkbenchIntegrationOptions): WorkbenchDataBackend;
/** 宿主安装卸载时释放 05 子进程；报告工具持有的 workflow 仍可安全处理纯阶段记录。 */
export declare function disposeIntegratedWorkbench(ctx: object): void;
/**
 * 把 03 的阶段回报工具注册进 DSH 宿主工具表。工具直接使用与浏览器后端相同的
 * workflow 服务；source:'agent' 由工具定义强制，成功产物由 workflow 按工程目录核验。
 */
export declare function registerWorkbenchReportTool(ctx: HostContextLike, options?: WorkbenchIntegrationOptions): void;
