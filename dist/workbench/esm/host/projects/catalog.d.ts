import type { ProjectRecord } from '../../contracts/types.js';
import { PROJECT_CATALOG_SCHEMA_VERSION } from './paths.js';
export interface ProjectCatalogFile {
    version: typeof PROJECT_CATALOG_SCHEMA_VERSION;
    projects: ProjectRecord[];
}
export type ParseProjectCatalogResult = {
    ok: true;
    catalog: ProjectCatalogFile;
} | {
    ok: false;
    reason: string;
};
export type ProjectCatalogSnapshot = {
    status: 'ok';
    projects: ProjectRecord[];
} | {
    status: 'missing';
    projects: ProjectRecord[];
} | {
    status: 'corrupt';
    projects: [];
    reason: string;
};
export interface ProjectCatalogBackupStatus {
    status: 'ok' | 'missing' | 'corrupt';
    projectCount: number | null;
    reason?: string;
}
/**
 * 解析并严格校验 projects.json 文本。任何结构、类型、唯一性或规范化问题都返回失败原因，
 * 不做“尽量修复”或“跳过坏记录”——项目库只有全部可信时才算可读。
 */
export declare function parseProjectCatalog(raw: string): ParseProjectCatalogResult;
export declare function serializeProjectCatalog(projects: readonly ProjectRecord[]): string;
/** 读取并校验项目库主文件。缺失视为全新安装；任何读取/解析失败都归为 corrupt 且绝不修改文件。 */
export declare function readProjectCatalog(catalogFile: string): Promise<ProjectCatalogSnapshot>;
/** 只读检查 .bak 备份的健康度（用于诊断与损坏错误详情），不修改任何文件。 */
export declare function inspectProjectCatalogBackup(backupFile: string): Promise<ProjectCatalogBackupStatus>;
