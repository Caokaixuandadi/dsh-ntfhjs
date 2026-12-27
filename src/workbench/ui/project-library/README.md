# 06 项目库界面（独占）

本目录归任务 06 所有：项目列表/新建/选择等 React 组件。只依赖 `WorkbenchApi` 门面，不直接读写文件。
对外入口为本目录 `index.ts`，由 09 挂入工作台主页面；不要改 01 的 `client/` 或公共契约，完整边界见 `docs/workbench/AGENT_CONTRACT.md`。

## 给 09 的接线

```tsx
import { ProjectLibrary } from '../ui/project-library/index.js'

// api 由 09 创建并传入（createWorkbenchClient(...) 或 mock 适配器），本模块不建客户端、不切路由。
<ProjectLibrary api={api} onOpenProject={(projectId) => { /* 进入该项目的详情视图/路由 */ }} />
```

| prop | 类型 | 说明 |
| --- | --- | --- |
| `api` | `WorkbenchApi`（必填） | 只调用 `listProjects()`、`getProgress(id)`、`createProject(input)`。`api.mode === 'mock'` 时组件内会显著显示「模拟数据（非真实工程）」横幅并附 `api.notice`；生产组件本身不 import mock。 |
| `onOpenProject` | `(projectId: string) => void`（可选） | 点已有项目卡片/「打开项目」、或新建成功后调用；新建成功传 `created.id`。本模块不实现详情内容。 |
| `className` | `string`（可选） | 拼到根节点 `<section class="ntfhjs-pl …">` 上，便于 09 调整外层边距。 |

- 具名导出 `ProjectLibrary` 与默认导出相同；另有 `ProjectCard`、`NewProjectDialog` 及纯函数（`summarizeProgress`、`mapCreateError`、`validateNewProjectForm` 等）从 `index.ts` 导出，均无副作用。
- 本模块不读取路由参数，也不保存「当前项目」；每次挂载按 `api` 重新取列表。**切换当前项目**请由 09 以 `key={projectId}` 重挂载或换用新的 `api` 实例：hook 会丢弃旧请求的迟到响应，进度按 `projectId` 分桶存储。
- 样式随组件注入一个 `<style>`（`PROJECT_LIBRARY_CSS`），不需要再引 CSS 文件；所有类名以 `ntfhjs-pl` 前缀隔离。

## 行为约定

- **列表**：`loading` 显示骨架屏；`error` 显示真实 `message` 与 `code` 并提供「重试」；`ready` 且为空显示引导空态；否则渲染卡片（名称、目录、创建/最近修改时间）。
- **进度**：对列表中每个项目单独调用 `getProgress(id)`，由 `summarizeProgress(view)` 统计 8 个阶段的 `completed / total / percent / allCompleted`，并以 `currentStageId` 定位当前阶段（全部完成时 `currentStageId === null`）。单个项目读取失败只把该卡片标为「进度暂不可用」并可重试，不影响其它卡片和列表；若返回的进度 `projectId` 不匹配，该卡片按错误处理，不采信别的项目的数据。
- **新建**：名称去首尾空白后非空；目录须为绝对路径形式（盘符 + 分隔符、完整 UNC `\\server\share…`、或 `/…`）；两字段均有可见错误文本（`role="alert"`）。提交中按钮禁用、表单不可再提交（防连点）；后端 `PROJECT_DIRECTORY_BOUND`、`PROJECT_NAME_CONFLICT` 等错误经 `mapCreateError` 映射后显示在表单内，用户输入原样保留。成功后新项目加入本地列表、拉取其进度、关闭弹窗并调用 `onOpenProject(created.id)`。取消 / Esc / 点遮罩只关闭弹窗，不调 `api`、不改列表，焦点回到触发按钮。
- **模拟横幅**：仅当 `api.mode === 'mock'`；模拟数据不是真实工程，也不会写入本机文件。

## 主题变量

组件不写死浅色背景专用色。主用宿主 `--dsw-alias-*` 变量，缺失时回退到随 `CanvasText` 自适应的 `color-mix` 派生值：

`--dsw-alias-brand-primary`、`--dsw-alias-label-primary`、`--dsw-alias-label-secondary`、`--dsw-alias-label-tertiary`、`--dsw-alias-bg-base`、`--dsw-alias-bg-layer-1`、`--dsw-alias-bg-layer-2`、`--dsw-alias-border-tertiary`。

`styles.ts` 顶部把这些汇总为 `--pl-text / --pl-surface / --pl-border / --pl-accent` 等内部变量；字体继承宿主，不声明全局 reset。响应式断点：`640px`（窄屏单列、按钮换行）、`380px`（更紧凑的间距）；实测 320px 宽容器无横向溢出。

## 测试与自检

```powershell
# 仓库根目录；本机 Node 24（未装 npm 时可用 pnpm run 分别执行三步）
pnpm run build:workbench     # esbuild → dist/workbench/esm（含本目录），另输出 dist/workbench/client.js
pnpm run typecheck:workbench # tsc --noEmit
pnpm run test:workbench      # node --test tests/workbench/*.test.mjs，全仓 50 条
```

- `tests/workbench/06-model.test.mjs`：时间格式化、阶段标签、进度汇总、错误映射、目录/表单校验、mock 横幅文案。
- `tests/workbench/06-project-library.test.mjs`：jsdom + Testing Library（`06-test-setup.mjs`）覆盖空列表、已有项目渲染、逐项进度与单卡失败/重试、新建/取消/Esc/遮罩、字段校验、后端错误保留输入、成功只提交一次（连点）、点击打开正确项目、列表失败重试、迟到响应与切换 `api` 不串数据。
- 浏览器自检（不进仓库，不占用/不替代 DSH GUI）：用 esbuild 在仓库外临时打包 `dist/workbench/esm/ui/project-library` + `mock` 成独立预览页，再用无头 Edge 实测 320 / 360 / 390 / 768 / 1280 / 1440 宽度、键盘与真实输入、重复目录错误、失败重试、深色主题对比度。**组件尚未挂入真实 DSH 主页面；真实宿主集成由 09 完成并在 DSH 里复验。**

## 已知边界（交接给 09）

- 目录输入是绝对路径文本（首版约定），不调用系统目录选择器；不存在的目录由 Host / mock 的 `createProject` 负责创建，前端不访问文件系统。
- 提交过程中 Esc / 遮罩不关闭弹窗（等 `createProject` 落定，成功则关闭、失败则显示错误），避免提交未结束时状态不明。
- 防御逻辑只采信 `getProgress` 返回的 `projectId` 与请求一致的结果；`listProjects` 返回的畸形条目（缺 id）和重复 id 会被忽略，不渲染。
- `01` 的 `mock/api.ts` 对畸形 UNC（如 `\\` 开头但缺 server/share）比本模块的 `isAbsoluteDirectory` 宽松；为不改 01 公开文件，前端校验比 mock 更严，`\\server\share…` 正好是后端定义的有效绝对目录。
