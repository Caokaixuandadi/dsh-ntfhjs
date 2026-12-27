import type { SummaryView } from '../../contracts/index.js';
/** 02 项目记录里本模块真正需要的字段（兼容完整 ProjectRecord）。 */
export interface SummaryProjectRecord {
    id?: string;
    directory: string;
}
/**
 * 从 02 项目库取工程记录：返回记录；不存在时返回 null/undefined；
 * 或按 02 自己的契约抛出 WorkbenchError('PROJECT_NOT_FOUND')（原样向上传递）。
 */
export type SummaryProjectResolver = (projectId: string) => SummaryProjectRecord | null | undefined | Promise<SummaryProjectRecord | null | undefined>;
/** 与 01 宿主 WorkbenchFileRegistration 结构一致。 */
export interface SummaryFileRegistration {
    projectId: string;
    path: string;
    label?: string;
}
/**
 * 可信宿主侧的文件登记回调，典型接法：
 *   registerFile: (input) => getInstalledWorkbenchHost(ctx)?.registerFile(input)
 * 浏览器永远拿不到这个回调；登记失败不会把已读到的好表变成 invalid。
 */
export type SummaryRegisterFile = (input: SummaryFileRegistration) => unknown;
export interface SummaryServiceOptions {
    /** 项目路径只从 02 的项目记录取得，本模块不拼工程根目录，也不扫描磁盘找项目。 */
    getProject: SummaryProjectResolver;
    /** 可选：读取到 ready 简略表后重新登记源工作簿，让 openFile 能打开它。 */
    registerFile?: SummaryRegisterFile;
    /** 汇总工作簿相对工程目录的位置；默认 '04_交付/负荷汇总.xlsx'。必须在工程目录内。 */
    summaryRelativePath?: string;
    /** 逐间汇总工作表名；默认 '逐间汇总'。 */
    overviewSheetName?: string;
    /** 登记回调抛错时的诊断出口（登记失败不影响 ready 读取结果）。 */
    onRegisterError?: (error: unknown) => void;
}
export interface SummaryService {
    getSummary(projectId: string): Promise<SummaryView>;
}
