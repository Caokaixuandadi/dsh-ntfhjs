/**
 * 02 · 项目库与存储（公开入口）。
 *
 * 纯服务模块：不依赖 Electron、不直接访问 window/document、不注册自己的路由或插件入口。
 * 09 集成时把它装配进 WorkbenchDataBackend（listProjects / createProject / getProject），
 * 需要项目级状态时调用 `library.projectScope(projectId)`。
 */
export { createProjectLibrary, ProjectLibrary } from './library.js'
export type {
  ProjectCatalogDiagnostics,
  ProjectLibraryLogger,
  ProjectLibraryOptions,
  ProjectStorageScope,
  RestoreProjectCatalogResult,
} from './library.js'
export {
  DSH_PLUGIN_DIR_NAME,
  PROJECT_CATALOG_BACKUP_FILE_NAME,
  PROJECT_CATALOG_FILE_NAME,
  PROJECT_CATALOG_SCHEMA_VERSION,
  PROJECT_ID_PATTERN,
  PROJECT_ID_PREFIX,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_QUARANTINE_DIR_NAME,
  PROJECT_STATE_DIR_NAME,
  WORKBENCH_DATA_DIR_NAME,
  resolveWorkbenchDataDir,
} from './paths.js'
export type { WorkbenchDataDirOptions } from './paths.js'
