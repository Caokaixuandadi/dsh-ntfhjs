/**
 * 06 项目库界面公开入口。09 从这里取组件并挂进工作台主页面：
 *
 *   import { ProjectLibrary } from '../ui/project-library/index.js'
 *   <ProjectLibrary api={api} onOpenProject={(id) => 进入项目详情(id)} />
 *
 * 只依赖 01 的 WorkbenchApi 门面；不读写文件、不 import mock、不内置路由。
 */
export { ProjectLibrary, default } from './ProjectLibrary.js'
export type { ProjectLibraryProps } from './ProjectLibrary.js'
export type { DirectoryPicker } from '../directory-choice.js'
export { NewProjectDialog } from './NewProjectDialog.js'
export type { NewProjectDialogProps } from './NewProjectDialog.js'
export { ProjectCard } from './ProjectCard.js'
export type { ProjectCardProps } from './ProjectCard.js'
export {
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  MOCK_BADGE_TEXT,
  stageLabel,
  stageStatusLabel,
  summarizeProgress,
  describeError,
  mapCreateError,
  isAbsoluteDirectory,
  validateNewProjectForm,
  formatDateTime,
  mockNoticeDetail,
} from './model.js'
export type { ProgressSummary, DescribedError, NewProjectFieldErrors, NewProjectValidation } from './model.js'
export type { ProjectListState, ProjectProgressState } from './useProjectLibrary.js'
export { PROJECT_LIBRARY_CSS } from './styles.js'
