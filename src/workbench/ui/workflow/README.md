# 07 · 流程进度与推荐提示词界面

项目详情页上半部分的原生 React 组件：项目进度抬头、八阶段进度、当前阶段推荐提示词、其他阶段说明与提示词、复制提示词、当前阶段人工确认。

本目录是任务 07 的独占源码目录，只通过 `WorkbenchApi` 读取或回报数据；不读文件、不调 Host、不解析聊天记录、不写浏览器本地存储，也不导入 mock 作为回退。由任务 09 接入工作台主页面。

## 给 09 的接入方式

公开入口是包导出 `dsh-ntfhjs/workbench/ui/workflow`（源码入口 `src/workbench/ui/workflow/index.ts`，TS 类型与 ESM 构建产物在 `dist/workbench/esm/ui/workflow/`）。

```tsx
import { WorkflowGuide } from 'dsh-ntfhjs/workbench/ui/workflow'

<WorkflowGuide api={api} projectId={selectedProjectId} />
```

| prop | 类型 | 说明 |
| --- | --- | --- |
| `api` | `WorkbenchApi` | 必填。传入宿主已有的公共门面，不要传 03 内部状态机；生产环境传 live 门面。 |
| `projectId` | `string` | 必填。当前项目的 id；父组件换项目时直接更新该值。 |
| `copyText` | `(text: string) => Promise<void>` | 可选。宿主可注入剪贴板实现；不传时用 `navigator.clipboard.writeText`，权限拒绝或非安全上下文时尝试旧式选区复制，失败则明确报错。 |

- 组件自带 `WORKFLOW_STYLES`（选择器统一 `ntf-wf-` 前缀），宿主无需另引 CSS；请把组件放在详情页顶部、给它可用宽度，并保留宿主亮/暗主题的 `--dsw-alias-*` 变量（无变量时有 CSS 回退）。支持桌面双列阶段卡与窄容器单列，不裁掉阶段、不产生横向溢出。
- `api.mode === 'mock'` 时，组件自行显示醒目的“模拟数据（非真实工程）”横幅；live 模式不显示。09 不需要、也不应通过样式隐藏该横幅。
- 组件读取后自行管理加载、错误、提示词与确认后的界面刷新。父页面只需要提供正确的 `projectId` 与门面；不需要传进度、提示词或回调。父页面若另有基线信息，仍以它自己读取的进度为准。
- 不要改 `src/workbench/client/` 来接入本组件。09 负责项目页骨架、项目库切换、真实后端的端到端验证与最终打包。

## 组件调用的门面操作

| 时机 | 门面调用 | 界面行为 |
| --- | --- | --- |
| 挂载或 `projectId` 变化 | `getProject(projectId)` 与 `getProgress(projectId)`（并行） | 先显示加载占位；两项都成功、且返回的项目 id 与当前 prop 一致，才展示真实项目名、顺序、状态、产物与当前阶段。失败或项目不存在给可读空态与重试。旧项目的迟到结果会被丢弃。 |
| 项目与进度成功 | `getPrompt(projectId, stageId)`（为进度中的所有阶段预取） | 只把当前阶段的返回正文作为默认推荐；其它阶段的提示词缓存供展开查看。读取中、无正文、失败分别显示，空正文不显示复制按钮；失败可在对应卡片重试。 |
| 展开非当前阶段 | 读取已预取的结果；必要时重试该阶段的 `getPrompt` | 在阶段列表中展开该阶段的进度、产物、说明与提示词；复制只写该阶段的纯文本，不改变当前阶段。旧请求迟到不会覆盖新选择。 |
| 点击「复制提示词」 | 不调用门面 | 只把原始纯文本写入剪贴板，成功或失败都可见；不会自动发送给 Agent、不执行提示词、不提交进度。 |
| 对话框点「确认已完成」 | `reportStage({ projectId, stageId, status: 'completed', note?, source: 'user' })` | 仅当前阶段且用户勾选确认后可提交；成功后以返回的 `ProgressView` 为准更新抬头、进度与人工依据，当前阶段卡片跟随切换（预取中没有可用提示词时再读取）；失败保留对话框与输入，可重试。 |

人工确认不提交 `artifacts`、`verified`、Agent 内部字段或其它阶段；空白的可选说明不发送。公共桥仍应按 01 的安全边界强制 `source:'user'` 并清零 `verified`。若门面没有提供 `reportStage`，入口禁用并说明，不去写本地假进度。全部阶段完成后显示收尾面板，不渲染空提示词或人工确认入口。

## 状态与真实依据

- 阶段状态只映射契约的五个值：`not_started → 未开始`、`in_progress → 进行中`、`waiting_user → 等待用户补充`、`completed → 已完成`、`blocked → 有问题`。不以本地点击推断状态。
- 当前阶段使用文字标签 + 强调样式，不单靠颜色；等待/有问题时展示后端带来的具体 `note`（空原因也有说明）；进度数量与已完成的依据均来自 `ProgressView`。
- 已完成阶段的依据区分：`source:'user'` → 人工确认；`source:'agent'` 且登记产物全部已验证 → 产物已验证；部分验证、未验证、来源未注明各有独立文案。人工确认不冒充工具验证。
- 当前阶段由 `ProgressView.currentStageId` 决定；后端把下一阶段设为当前但状态仍为未开始时，界面如实显示“未开始”，不会自行改成“进行中”。

## 导出与文件

| 模块 | 导出 |
| --- | --- |
| `index.ts` | `WorkflowGuide`、`WorkflowGuideProps`、`copyPromptText`、`CopyPromptText`、状态/完成依据辅助函数与类型 |
| `workflow-guide.tsx` | React 组件、对话框、键盘焦点管理（列对话框的 Tab 不越出，Esc/取消关闭，提交中防重复提交）；只按纯文本渲染和复制提示词，不执行 HTML/Markdown |
| `clipboard.ts` | 只写剪贴板的 `copyPromptText(text, copyText?)`；不调用任何消息或 Agent 接口 |
| `styles.ts` | `WORKFLOW_STYLES`：组件局部样式、容器查询、窄屏重排与 reduced-motion 处理 |
| `view-model.ts` | `STAGE_STATUS_LABELS`、`stageStatusLabel`、`stageOrdinal`、`fallbackStageTitle`、`completionEvidence`、`attentionReason` 等纯展示函数 |
| `tests/workbench/07-workflow-ui.test.mjs` | 15 项真实 React + jsdom + 01 mock 的组件/交互测试 |

`package.json` 只新增本组件包导出及测试/构建所需的开发依赖（`jsdom`、`react`、`react-dom`、`@types/react-dom`）；未改动公共契约、mock、页面骨架、生产 `client.js` 或其它任务目录。`scripts/build-workbench.mjs` 会把本目录的 ESM 产物（含 `.d.ts`）放到 `dist/workbench/esm/ui/workflow/`。

## 验证

```powershell
pnpm run build:workbench
pnpm run typecheck:workbench
pnpm run test:workbench
```

2026-12-27 在任务分支实测：构建成功；TypeScript 无错；工作台测试 40/40 通过，其中本任务 15/15（八阶段与五种状态、等待/阻塞/空态、依据区分、当前提示词与展开其它阶段、复制成功/失败、全部完成边界、加载/失败重试、项目切换防陈旧响应、人工确认取消/勾选/单次提交/失败重试）。

另用 esbuild 把构建后的真实组件与 01 的 mock 打包到临时预览页，在 headless Edge 中检查了 1440px 与 390px 的初始视图、复制成功与失败反馈、展开非当前阶段、人工确认弹窗与确认后切换。检查中发现并修复两处纵向 flex 布局把桌面横向 `flex-basis` 当高度的窄屏空白问题，复测 390px 无横向溢出、弹窗完整落在视口内。**未做**：09 主页面内的真实后端联调、真实 DSH 原生主题下的最终视觉走查与端到端验收；需 09 接入后补做。
