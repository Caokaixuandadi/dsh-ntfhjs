# 暖通负荷计算工作台 · Agent 契约（01 底座）

> 面向 02–09。先读本文件，再读任务包里的 `00_共享接口约定.md`。
> 逻辑语义以 00 为准；**可编译的类型、方法名、错误码、路由和装配入口以本文件及 `src/workbench/contracts/` 为准**。这里的路径都相对插件仓库根目录。
>
> **当前交付状态（v2.0.0）**：本文第 1 节和末尾 01 验证记录保留为底座阶段的历史记录。内部验收候选 2.1.0–2.2.0 已接通真实后端、原生文件夹选择器并新增真实围护 v7 / 室内热源 v18 参数录入工作台（本文件第 11 节）；对外发布统一命名 `dsh-ntfhjs@2.0.0`，内容与 2.2.0 验收版一致。完整验收、修复证据、未验证项与发布边界见 [`ACCEPTANCE-09.md`](./ACCEPTANCE-09.md)。

## 1. 这座底座现在是什么

- 01 交付时（`dsh-ntfhjs@2.0.0`）是 Web 客户端插件骨架；v2.1.0 已把 02–08 的真实业务装进同一个原生入口与 `main` 页面容器。
- 页面现在提供真实项目库、阶段进度/提示词/确认、简略表结果、按房间生成和导出；当前状态见验收记录，不再以 01 的占位页为准。
- 原有 8 个技能、`ntfhjs_status` 工具、bundle/皮肤/i18n 保持原样。工作台是可选增量：只有宿主提供可注册路由的 `webServer` 时才安装。
- 生产路径是 浏览器 → 同源 HTTP JSON RPC → Host 桥 → 02–05 的 `WorkbenchDataBackend`；v2.1.0 的 `integrateWorkbenchBackend` 已聚合真实服务。真实客户端从不回退到 mock。
- 模拟适配器是单独的显式依赖，生产客户端和 Host 桥都不 import 它。

## 2. 目录归属（开工前先看）

| 任务 | 独占源码目录（其他人不改） | 可独占使用的测试文件 |
|---|---|---|
| 01 底座 | `src/workbench/contracts/`、`src/workbench/client/`、`src/workbench/host/{index,bridge,registry}.ts`、`src/workbench/mock/`、`scripts/build-workbench.mjs`、`tsconfig.workbench.json`、本文件 | `tests/workbench/contracts.test.mjs`、`mock.test.mjs`、`host.test.mjs`、`transport.test.mjs`、`client-bundle.test.mjs` |
| 02 项目库 | `src/workbench/host/projects/` | `tests/workbench/02-*.test.mjs` |
| 03 流程提示 | `src/workbench/core/workflow/` | `tests/workbench/03-*.test.mjs` |
| 04 简略表 | `src/workbench/core/summary/` | `tests/workbench/04-*.test.mjs` |
| 05 计算书 | `src/workbench/core/sheets/` | `tests/workbench/05-*.test.mjs` |
| 06 项目列表 UI | `src/workbench/ui/project-library/` | `tests/workbench/06-*.test.mjs` |
| 07 阶段指引 UI | `src/workbench/ui/workflow/` | `tests/workbench/07-*.test.mjs` |
| 08 结果 UI | `src/workbench/ui/results/` | `tests/workbench/08-*.test.mjs` |

- 上述 02–08 目录已经建立并放了归属说明。每个目录的公开入口用该目录的 `index.ts`；模块内部实现可自由拆分。UI 组件必须是浏览器可打包的代码（不要 `node:fs`、`node:child_process`、Electron/`require`）。
- **01 的公共契约、传输、底座 UI、模拟器默认禁止后续任务修改。** 02–08 需要新增共享字段时，在自己的模块里定义扩展类型或返回普通可序列化对象，不要改 `contracts/`；需要改公共层时交给 09 收尾。
- `src/workbench/host/integration.ts` 是留给 **09** 的唯一后端装配点；09 也可以新增 `src/workbench/integration/` 放装配代码，并可改动公共层解决真实集成问题。
- 在源码内请用相对路径引用契约，例如从 `ui/*` 用 `../../contracts/index.js`，从 `host/*` 用 `../contracts/index.js`。不要把 `dsh-ntfhjs/client` 当普通 Node 模块 import：它是给 DSH 浏览器加载器的包装产物。
- `tests/workbench/01` 的公共测试验证底座；02–08 的新测试请用上表前缀，`npm run test:workbench` 会一起跑。

## 3. 唯一数据门面 `WorkbenchApi`

定义在 `src/workbench/contracts/api.ts`，导出从 `src/workbench/contracts/index.ts`（包导出 `dsh-ntfhjs/workbench`）。

```ts
interface WorkbenchApi {
  readonly mode: 'live' | 'mock'

  listProjects(): Promise<ProjectRecord[]>
  createProject(input: CreateProjectInput): Promise<ProjectRecord>
  getProject(projectId: string): Promise<ProjectRecord>

  getProgress(projectId: string): Promise<ProgressView>
  getPrompt(projectId: string, stageId: StageId): Promise<PromptView>
  reportStage(input: ReportStageInput): Promise<ProgressView>

  getSummary(projectId: string): Promise<SummaryView>

  getRoomSheetStates(
    projectId: string,
    roomIds: string[],
    summaryFingerprint: string,
  ): Promise<RoomSheetState[]>
  startRoomSheets(input: StartRoomSheetsInput): Promise<SheetJobRef>
  getRoomSheetJob(jobId: string): Promise<SheetJob>

  exportRoomSheets(input: ExportRoomSheetsInput): Promise<ExportResult>
  openFile(input: OpenFileInput): Promise<OpenFileResult>
}
```

`src/workbench/contracts/types.ts` 是全部字段的可执行定义。下面这些是每个落地者必须记住的语义：

- **固定阶段 ID 与顺序**：`project_prep` 工程准备 → `drawing_basics` 图纸基础 → `room_selection` 房间框选 → `envelope_params` 围护参数 → `envelope_compliance` 围护合规 → `internal_gains` 室内热源 → `room_loads` 房间负荷 → `summary_books` 简略表与计算书。阶段状态固定为 `not_started | in_progress | waiting_user | completed | blocked`。`ProgressView.currentStageId` 是第一个未完成阶段（空为 `null`），`updatedAt` 是整体进度时间。
- 未登记过的 `StageProgress` 允许 `source: null`、`updatedAt: null`、空 `note`/`artifacts`；已有值时来源只能是 `agent | user`。`verified` 为真的产物只能由宿主在核实真实文件后写入；浏览器提交的用户确认必须把 `verified` 当作未核实（`false`）。
- **门面的变更能力**：`createProject` 绑定目录；`reportStage` 更新阶段；`startRoomSheets` 发起任务；`exportRoomSheets` 导出。其余都是读取。项目名字/目录冲突、未知 id 等用稳定错误码拒绝，不静默成功。
- `listProjects()` 只返回原始 `ProjectRecord[]`（`id` 是宿主生成的不透明串，`directory` 是绝对路径）。它**不**带阶段摘要；06 需要阶段时对每个项目调用 `getProgress`。
- `getProgress` 是 03 的真实数据；`getPrompt` 返回该阶段给用户/Agent 的阶段说明，`isCurrent` 对应进度当前阶段。提示词所有权属于 03，01 的模拟器里只是联调用语料。
- 简略表：`SummaryView = {status:'missing',reason?} | {status:'invalid',reason,source?} | {status:'ready',table}`。`SummaryTable.columns/rows/totals/fingerprint/source` 全部必填；`totals` 只在源表给出时非 `null`，**前端不得自行求和冒充源表合计**。`SummaryCell = string | number | null`，`null` 是空/未给出，**与数值 0 不同**。`fingerprint` 是宿主维护的不透明串，源表内容改变必须变。
- 计算书：`getRoomSheetStates(projectId, roomIds, summaryFingerprint)` 返回的数组与去重后的 `roomIds` 一一对应；状态 `current | needs_generation | stale | unavailable`，可选 `filePath`/`reason`。`startRoomSheets` 使用当前有效的 `summaryFingerprint`，否则应报 `SUMMARY_CHANGED` 等稳定错误。任务状态 `running | completed | completed_with_errors | failed`，每个 item 为 `queued | running | succeeded | failed`（成功带 `filePath`，失败带 `message`）。轮询 `getRoomSheetJob`。
- **口径警告（v2.1.1 契约补充）**：`RoomSheetWarning = { code, source: 'input' | 'generator' | 'record', message, evidence? }` 与 `RoomSheetReviewFields = { warnings?: RoomSheetWarning[]; needsReview?: boolean }` 只在 `src/workbench/contracts/types.ts` 定义并从那里再导出；`RoomSheetState`、`SheetJobItem`、`ExportedSheetFile` 都扩展它，05 的 `RoomSheetReviewInfo` 复用同一套类型。`needsReview: true` 表示输入假设仍需设计人确认，不是公式失败/任务失败；UI 与导出不得把待核对结果展示成绿色可复用或「全部成功」，只有本次新结果 `warnings: []` 且 `needsReview: false` 才转绿。警告只能如实透传，不得减少、忽略或永久消解。
- **重新生成（v2.1.1 契约补充）**：`StartRoomSheetsInput.regenerate?: boolean`，默认 `false`（缺省保持原复用行为）；非布尔值返回 `INVALID_INPUT`。为 `true` 时即使 `current` 且文件存在也跳过复用捷径，仍走原有 fill/verify、串行队列、进度轮询与原子写入；新 `warnings`/`needsReview` 由新结果重新得出，生成/校验失败如实 `failed` 且保留旧记录与旧文件。界面单间与批量「重新生成并复核」入口都必须以 `regenerate: true` 调 `startRoomSheets`。
- **文件夹选择（v2.1.2 契约补充）**：`WorkbenchApi` 的 JSON 契约不变（`directory`/`destinationDirectory` 仍是绝对路径字符串）。`src/workbench/ui/directory-choice.ts` 导出 `DirectoryPicker = () => Promise<string | null>`；`WorkbenchPage`、`ProjectLibrary`、`NewProjectDialog`、`ResultsPanel` 可选接收 `pickDirectory`：未传（`undefined`）时用 `src/workbench/client/directory-picker.ts` 注入的默认选择器，显式 `null` 隐藏选择按钮。默认选择器优先桌面 preload `globalThis.__DSH_DIRECTORY_PICKER__`，其次仅在 `directoryPicker.kind === 'browse'` 能力声明成立时用 `uiWorkspace.pickDirectory()`；不可用返回 `undefined`，取消归一化为 `null`，错误原样抛给 UI 显示但不阻塞手填。选中结果只作为路径文本回填/提交，不自动创建项目、不自动导出；选择中锁定相关控件，取消保留原值。缺选择器能力时仍保留绝对路径手填与校验。
- `exportRoomSheets` 必须明确传 `destinationDirectory`（**契约补充**，00 的导出签名没有目标目录字段）；省略 `roomIds` 导出任务所有成功房间，给出时只导出其中成功房间。不可覆盖同名文件，冲突报 `EXPORT_CONFLICT`；`result.files` 只列本次真实写出的文件，且每个文件携带可选 `warnings`/`needsReview`，导出结果清单须逐个文件展示其待核对状态与逐条警告（导出不改变警告）。导出成功/生成成功的新文件要通过宿主登记才能由 `openFile` 打开（见第 5 节）。
- `getProject`（按 id 读单项目记录）与 `openFile` 是 01 加的辅助能力，不改变 00 的其他语义。
- 所有异步失败都 `reject` 为 `WorkbenchError`（具 `code`、`message`、可选 `details`）。不要用返回 `null` 表示失败，不要把错误吞掉。`WorkbenchError` 的构造签名：`new WorkbenchError(code, message?, details?, options?)`。

## 4. 错误形态

`src/workbench/contracts/errors.ts`：

```ts
new WorkbenchError(code: WorkbenchErrorCode, message?: string, details?: JsonValue, options?: ErrorOptions)
// wire: { code, message, details? }
```

固定 16 个错误码（默认中文文案也在源文件）：

`INVALID_INPUT`、`DIRECTORY_ALREADY_BOUND`、`PROJECT_NOT_FOUND`、`PROJECT_NAME_CONFLICT`、`SUMMARY_MISSING`、`SUMMARY_INVALID`、`SUMMARY_CHANGED`、`SHEET_GENERATION_FAILED`、`SHEET_GENERATOR_UNAVAILABLE`、`JOB_NOT_FOUND`、`EXPORT_CONFLICT`、`FILE_NOT_REGISTERED`、`FILE_OPEN_UNAVAILABLE`、`BACKEND_UNAVAILABLE`、`STORAGE_CORRUPT`、`INTERNAL_ERROR`。

- 业务失败保留稳定 `code`；`details` 放可诊断的数据（如缺失列名、冲突文件名），不要靠解析中文 `message` 判断类型。
- Host 桥只把带上述稳定 code 的 `WorkbenchError` 原样交给浏览器；未知异常统一 `INTERNAL_ERROR` + 固定文案，**不返回堆栈或宿主路径**。
- 浏览器传输把无网络、超时（默认 30s）、非 JSON、格式不正常的响应映射为 `BACKEND_UNAVAILABLE`；**绝不会回退到 mock**。响应中的合法业务错误还原为 `WorkbenchError`。`errorFromWire`/`toWireError`/`isWorkbenchError` 是同构工具。

## 5. Host 注册、RPC 与本地文件打开

### 5.1 安装位置

`index.js` 原有导出 `apply(ctx)` 在注册完 8 个技能和 `ntfhjs_status` 后，用 `ctx.inject(['webServer'], webCtx => ...)` 声明服务依赖。**Cordis 根插件 Context 不能直接读取未声明注入的服务**（直接 `ctx.webServer` 会抛 `cannot get property "webServer" without inject`）；真实宿主已按此方式验证。注入就绪后动态 `import('./dist/workbench/esm/host/index.js')`，调用 `installWorkbenchHost(ctx, { webServer: webCtx.webServer, getDesktopFiles: () => webCtx.get('desktopFiles') })`。注册簿仍以原插件 `ctx` 为键，所以 09 在根插件里用同一个 `getInstalledWorkbenchHost(ctx)` 能取回安装实例。没有 `webServer` 的宿主不会加载路由，原有功能不受影响。**未改原有技能/工具实现。**

`src/workbench/host/index.ts` 导出（包入口 `dsh-ntfhjs/workbench/host`）：

```ts
installWorkbenchHost(ctx, options?): WorkbenchHostInstallation
getInstalledWorkbenchHost(ctx): WorkbenchHostInstallation | null
interface InstallWorkbenchHostOptions {
  backend?: WorkbenchDataBackend | null
  onError?: (error: unknown) => void
  webServer?: HostWebServerLike
  getDesktopFiles?: () => DesktopFilesLike | undefined
}
interface WorkbenchHostInstallation {
  readonly rpcPath: string
  readonly registry: WorkbenchFileRegistry
  registerFile(input: { projectId: string; path: string; label?: string }): () => void
  setBackend(backend: WorkbenchDataBackend | null): void
  getBackend(): WorkbenchDataBackend | null
  dispose(): void
}
```

- `options.webServer` 是插件入口经 `ctx.inject(['webServer'], ...)` 解析后传入的真实服务；`options.getDesktopFiles` 在请求到来时按次从注入作用域读取官方桌面能力。测试/自定义装配也可以直接给自定义 `ctx.webServer`；缺少两者时 `installWorkbenchHost` 抛出可诊断错误。直接读取根 Context 上未注入的服务不会被当作正常能力探测。
- `registerFile` 返回注销函数；它是**可信宿主模块**（04/05/09）用的 API，浏览器没有任何登记/写删的 RPC。登记只在进程内存，刷新/重装后要重新登记。同一 ctx 重复安装返回同一个实例；插件入口在注入生命周期结束时调用 `dispose()`，同时 `ctx.on('dispose')` 也会清理路由。
- `options.backend` 存在就用它（可为 `null`）；未传则调用 `integrateWorkbenchBackend(ctx)`。`getInstalledWorkbenchHost(ctx)` 在安装期间即可用，所以 09 可在 `integrate` 里取安装实例登记文件。
- `WorkbenchFileRegistry` 的 `register` 只接受非空 `projectId`、绝对路径、真实存在的普通文件；按工程隔离，Windows 下大小写归一。`openWith(desktopFiles, input)` 再校验归属与存在后调用官方桌面文件能力。
- **官方打开机制（已核对现场 DSH 安装源码）**：`@deepseek-ai/dsh-api-workspace-files` 的 `DesktopFiles` 是宿主服务 `desktopFiles`，暴露 `canOpen(): boolean` 与 `open({ path, action?, application? }, AbortSignal)`，返回 `{opened: boolean}`。插件入口经注入作用域用 `webCtx.get('desktopFiles')` 按次取得它并交给 `installWorkbenchHost` 的 `getDesktopFiles` 选项；`WorkbenchFileRegistry.openWith` 只调用 `desktopFiles.open({ path }, AbortSignal.timeout(30_000))`，不自行 spawn，也不接受任意路径。`openFile` 由桥直接处理，不经业务 backend：未登记→`FILE_NOT_REGISTERED`；宿主没有能力/不能打开/超时/`opened:false`→`FILE_OPEN_UNAVAILABLE`。只读打开，不提供任意写删。

### 5.2 RPC 传输（01 已实现）

- 精确路由：`POST /__ntfhjs/workbench/rpc`（`WORKBENCH_RPC_PATH`）。只处理 POST；不支持的方法/形状错误给 `INVALID_INPUT`。
- 请求：`{ "method": "<WorkbenchApi 方法名>", "params": [ ...按位置参数 ] }`。响应体统一为 JSON 信封 `{ok:true,value} | {ok:false,error:{code,message,details?}}`。**错误状态口径（已冻结）**：成功 RPC 为 HTTP 200 + `{ok:true,value}`；已知错误（`WorkbenchError`，包括业务错误、桥校验错误与 `BACKEND_UNAVAILABLE`）为 HTTP 400 + `{ok:false,error}`；未知异常为 HTTP 500 + `{ok:false,error}`（只含 `INTERNAL_ERROR` 与通用文案，不回传原始异常）；非 POST 为 HTTP 405 + 同一错误信封并带 `Allow: POST`。浏览器传输只读取统一信封，不依赖 HTTP 状态码做分支。
- 请求体上限 256 KiB；`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。路由**不传 `auth`**，沿用宿主 WebServer 默认的 `required`（同源浏览器会话已认证）；不新开 CORS，也不做另一套 token。
- 可远程调用的方法白名单是 `WORKBENCH_API_METHODS` 的 12 个（不含只读属性 `mode`，也不含登记能力）。桥逐个校验参数个数与基本形状。`reportStage` 的 RPC **强制 `source === 'user'`**，否则 `INVALID_INPUT`（界面不能伪造 Agent 来源）；03 的 Agent 结果在宿主内直接调同一业务层并写 `source:'agent'`。**公共桥在调用 backend 前重建用户提交，不信任浏览器的核实声明**：仅按契约白名单转交 `projectId/stageId/status` 以及可选的 `note`、`artifacts`，强制 `source:'user'`；每个 artifact 只保留 `path` 与可选的 `label`，`verified` 一律重置为 `false`。因此浏览器伪造 `{verified:true}`、顶层 `verified` 或任何契约外字段都不会到达 backend。`artifacts` 不是数组或条目不是对象时，桥直接以 HTTP 400 + `INVALID_INPUT` 拒绝，不调用 backend。03 后端仍必须独立校验并按真实核实结果写 `verified`；公共桥的强制归一不是后端跳过校验的理由。
- 没装 backend 时除 `openFile` 外全部 `BACKEND_UNAVAILABLE`；装好后以 `backend[method](...params)`（this 绑定 backend）调用。方法抛出的已知 `WorkbenchError` 走 HTTP 400，原样传回其 `code/message/details`；未知异常走 HTTP 500 + `INTERNAL_ERROR`，日志只走宿主 logger/测试钩子，不回传页面。
- 浏览器入口 `src/workbench/client/transport.ts`：`createWorkbenchClient(options?)` 返回 `mode:'live'` 的完整 `WorkbenchApi`，默认同源 `fetch`、`credentials:'same-origin'`、JSON、30s 超时。`options.fetch` 仅供测试替换。

## 6. 02–09 怎么接

1. **02–05** 各自实现自己的业务（项目存储/进度指引/简略表/生成与导出），在宿主侧暴露普通服务对象或纯函数。最终由 09 合成一个实现了 `WorkbenchDataBackend = Omit<WorkbenchApi,'mode'|'openFile'>` 的对象：可以一个适配器把方法名对应到各服务，读取时不要伪造未实现的字段。
2. **09** 在 `src/workbench/host/integration.ts` 的 `integrateWorkbenchBackend(ctx)` 返回这个组合对象（或先返回 `null`，之后 `getInstalledWorkbenchHost(ctx)?.setBackend(...)`；这里的 `ctx` 必须是根入口传给 `installWorkbenchHost` 的同一个原插件 `ctx`）。**不要把 `createMockWorkbenchApi()` 接到这里。** 需要用官方能力打开文件时，在产物真实生成/核实后调用 `getInstalledWorkbenchHost(ctx)?.registerFile({projectId,path})`，保存返回的注销函数。
3. **06–08** 的 React 组件只通过 props 接收 `api: WorkbenchApi`，不直接 `fetch`、不访问 `window` 私有存储、不 `require` Node。生产默认 `WorkbenchPage` 使用 `createWorkbenchClient()`；组件预览/单测才显式传 `createMockWorkbenchApi(...)`。`WorkbenchPage` 当前已提供 `api?: WorkbenchApi` props 和原生容器样式，09 把 06/07/08 的 `index.ts` 输出挂进页面并保留根 `data-workbench-shell="ntfhjs.workbench"`。`api.mode === 'mock'` 时界面必须显示 `MOCK_API_NOTICE` 语义的「模拟数据（非真实工程）」标识。
4. 页面/客户端修改后必须重建浏览器单文件包：`dist/workbench/client.js`。Host/契约/模拟器的 TS 编译产物在 `dist/workbench/esm/`。不要手工只改 dist 不改 src。

## 7. 模拟适配器与夹具（01 已实现，仅供联调）

入口：`src/workbench/mock/index.ts`（包导出 `dsh-ntfhjs/workbench/mock`）。`createMockWorkbenchApi(options?)` 接受 `{ scenario?: 'populated' | 'empty', jobOutcome?: 'all_success' | 'partial_failure' | 'failed' | 'running' }`（默认 populated/all_success）。每个实例克隆自己的内存状态，**不访问网络/文件系统、不引入 Host/React**。

- `api.mode === 'mock'`；`api.notice === MOCK_API_NOTICE`（`模拟数据（非真实工程）：以下内容仅用于界面联调，不会读取或写入本机文件。`）；`MOCK_ROOT = String.raw\`C:\ntfhjs-workbench-MOCK\``。显示的路径只作示例，`openFile` 永远拒绝 `FILE_OPEN_UNAVAILABLE`。
- 内置项目：`mock-project-ready`（进度含已完成/进行中/等待用户/阻塞；简略表 ready，四间房与合计）、`mock-project-missing`（简略表 missing）、`mock-project-invalid`（invalid 及原因）。`scenario:'empty'` 时列表为空，其余能力仍可新建内存项目。数据与名称带「（模拟）」。
- `mockRooms` 四行：大厅面积 128.5、冷负荷 18.6、热负荷 12.4、备注空；会议室 1 有值且热负荷为空、备注文本；办公室 1 冷负荷为空、备注「待复核（模拟）」；设备间面积 16 且冷热负荷为 0（与空值不同）。合计：面积 215.1、冷负荷 25.95、热负荷 `null`、备注 `null`；`fingerprint='mock-fp-ready-v1'`。列 key 为 `area / coolingLoad / heatingLoad / remark`。
- 计算书状态：大厅 `current`，会议室 1 `needs_generation`，办公室 1 `stale`（有旧文件与原因），设备间 `unavailable`（无生成器）。预置 job：`mock-job-all-success`（completed 全部成功）、`mock-job-partial-failure`（completed_with_errors，会议室失败、其余成功）、`mock-job-failed`（failed）、`mock-job-running`（第一间 running 其余 queued）。`startRoomSheets` 会按 `jobOutcome` 造新内存任务；`exportRoomSheets` 也只在内存里给结果，不写磁盘。模拟 prompt 明确标「模拟指引」不代表正式计算要求。
- 模拟实现与生产隔离：`createWorkbenchClient`、`host/` 均不 import mock；只有测试或组件预览显式调用。类型测试确认生产客户端返回 `mode:'live'`。`tests/workbench/mock.test.mjs` 覆盖关键状态与字段。

## 8. 怎么构建、测试、加载

构建/测试从插件仓库根运行（Node 24 已在本机验证；仅需 devDependencies 四个包）：

```powershell
node scripts/build-workbench.mjs                    # 先清 dist/workbench 再 tsc + 打包 client
node node_modules/typescript/bin/tsc -p tsconfig.workbench.json --noEmit
node --test tests/workbench/contracts.test.mjs tests/workbench/mock.test.mjs tests/workbench/host.test.mjs tests/workbench/transport.test.mjs tests/workbench/client-bundle.test.mjs
# 或包脚本：npm run build:workbench / typecheck:workbench / test:workbench / check:workbench
```

- 产物：`dist/workbench/client.js`（浏览器入口，包装为 `window.__ModuleLoader__.load({ id:'dsh-ntfhjs', factory(require){...} })`，JSX 已编译，React 由宿主提供）与 `dist/workbench/esm/`（Node 可 import 的契约/mock/host/client 编译 JS + `.d.ts`）。`dist/workbench` 必须在最终 npm 包内，`package.json#files` 和 `.npmignore` 已纳入；不要运行会清掉它的无关脚本。
- `package.json#dsh.client` 声明 `platform:'web'`、`immediately:true`、依赖 `@deepseek-ai/dsh-client-ui-layout` 与 `@deepseek-ai/dsh-client-ui-sidebar`；`dsh.bundle.patch` 指向原 `cordis.patch.yml`，沿用插件名/加载路径。
- 单元测试包括：契约/错误归一；mock 全场景；真实 HTTP server 上挂 Host 桥（路由、认证默认、错误边界、登记隔离/打开失败、来源限制）；浏览器传输（自定义 fetch）；用假 `window.__ModuleLoader__` + mock React 对 `dist/workbench/client.js` 做加载冒烟并核对两次 slots 注册。这些不等同于「人已在 GUI 看见页面」。真实插件加载检查见本文件末尾的验证记录。
- **预览**：本仓库没有额外 Vite/Storybook 开发服务器，也不允许另起服务器冒充本 GUI。组件预览可用显式 mock props 做 bundler/组件测试，或在隔离的 DSH_HOME/profile 中装本 worktree 后打开工作台。正式页面入口是 DSH 现有 Web GUI。

## 9. 与 00 的差异 / 补充（均为可执行落地，不改业务语义）

1. 类型名采用 `SummaryColumn/SummaryRow/SummaryCell/SummaryTable`、`ExportedSheetFile` 等，字段对应 00；`StageProgress.source/updatedAt` 允许 `null`。
2. `exportRoomSheets` 入参明确为 `{jobId, roomIds?, destinationDirectory}`，结果为 `{jobId,directory,files}`；因为 00 没写目标目录，01 把缺口补成必填（实现方仍须遵守不覆盖/只报真实写出文件）。
3. 增加 `getProject` 与 `openFile` 辅助方法；`ProjectRecord[]` 不带派生阶段字段。
4. 错误用 `WorkbenchError.code` 的 16 个固定字面量；未知异常用 `INTERNAL_ERROR`，不泄漏细节。
5. 新窗口刷新后窗口内登记簿为空是刻意的安全默认；不是持久化文件注册表。需要跨刷新打开时由 04/05 在下次读取时重新登记仍有效的产物。
6. 01 交付时业务 backend 为 `null` 属当时的未装配状态；v2.1.0 已由 09 接好。本节及下方 01 验证记录是历史边界，最终状态以 `ACCEPTANCE-09.md` 为准。
7. HTTP 错误状态以 5.2 的冻结口径为准：**已知错误一律 HTTP 400，未知异常 HTTP 500，非 POST HTTP 405，响应体均为统一 JSON 错误信封**。不要按早期注释中的「业务错误 HTTP 200」写测试或适配器。

## 10. 真实加载验证记录（01 交付时填写）

见本文件末尾「验证记录」。不要把构建冒烟说成看过真实页面；若临时 profile 成功加载，会在这里记录实际 URL/截图/测试路径。

### 验证记录（2026-12-27，任务 01）

- **环境与隔离**：在本 worktree 下临时建立隔离的 `DSH_HOME`，将本 worktree 用本地 `link:` 装到临时 profile 的 `bundles`，以该 `DSH_HOME` 启动 DSH Web。未改动用户真实 profile/会话；该临时目录在交付前移除。
- **插件真实加载**：隔离 home 下同步出 8 个原有技能目录（`cad-batch-edit`、`extract-ac-rooms`、`load-book-format`、`load-calc-envelope`、`load-input-tables`、`load-std-library`、`read-cad-drawing`、`room-load-detail`）。真实 DSH Web 左侧栏出现「负荷计算工作台」入口，点击后服务端下发的 `dist/workbench/client.js` 成功加载 React 页面。
- **页面结果**：`data-workbench-shell="ntfhjs.workbench"` 存在；卡片标题「基础底座 · 占位页」，状态徽标「界面已加载 · 业务后端待接入」，提示「工作台后端服务尚未接入或暂时不可用。」；三个后续模块卡片和底部边界说明正常显示。临时页面 `http://127.0.0.1:55868/`（启动时的一次性 token 不保留在记录里）。详见 [`verification-workbench.png`](./verification-workbench.png)。
- **通路的实际结果**：页面同源 `POST /__ntfhjs/workbench/rpc`（`{"method":"listProjects","params":[]}`）在真实 DSH WebServer 上得到 HTTP 400 + JSON `{ok:false,error:{code:"BACKEND_UNAVAILABLE",message:"工作台后端服务尚未接入或暂时不可用。"}}`。这是 01 尚未装配 backend 时的预期业务应答，不是 405/404 或 SPA 回退。同源用未登记的 `C:\Windows\win.ini` 探测 `openFile` 得到 HTTP 400 + `FILE_NOT_REGISTERED`（登记簿先拒绝，没有调用桌面打开）；不带浏览器凭据直接 POST 同一路由得到 HTTP 401 `unauthorized`，确认没有放开匿名访问。
- **真实验证中发现并修复**：首次实际加载时 `apply(ctx)` 直接探测 `ctx.webServer` 被 Cordis 的注入规则挡下，路由未挂载，浏览器得到 HTTP 405。改为官方 `ctx.inject(['webServer'], ...)` 注入后重建重启，路由与页面均通过上述验证。此问题用仅看单测/构建无法发现，因此本记录只把修复后的真实加载作为有效结论。
- **构建与测试**：`node scripts/build-workbench.mjs` 输出 `dist/workbench/esm` 30 个文件与 17.8 KiB 的 `client.js`；`tsc -p tsconfig.workbench.json --noEmit` 通过；`node --test tests/workbench/*.test.mjs` 共 23 项全部通过。新增的注入装配测试用会拒绝直读服务的假 Context 验证 `options.webServer`/`getDesktopFiles` 路径，以及已登记文件经真实 HTTP 调用官方打开能力。
- **未在真实页面验证的部分**：01 没有业务 backend，因此真实 GUI 里不会产生工程或登记产物；真正的 Windows 原生文件打开只由单元测试中的假 `DesktopFiles` 断言调用参数，未在隔离验证中启动本机关联应用。09 接入真实 backend 后应再用真实产物补一次端到端验收。

#### 2026-12-27 复核修复（用户提交边界与错误状态口径）

- **用户提交强制归一（公共桥）**：复核发现桥只校验 `source === 'user'`，随后原样转发浏览器对象，导致自定义后端可收到伪造的 `artifacts[].verified: true`。已在 `src/workbench/host/bridge.ts` 的 `reportStage` 分支重建提交对象：强制 `source:'user'`，按白名单转交字段，强制每个产物的 `verified:false`，并拒绝非数组产物/非对象条目。
- **新增伪造探针测试**：`tests/workbench/host.test.mjs` 用只记录入参的自定义 backend 经真实 HTTP 提交 `{source:'user', verified:true, artifacts:[{verified:true,...}]}`，断言 backend 实际收到的 `source` 为 `user`、所有 `artifacts[].verified` 为 `false`，且顶层/产物中契约外字段均未透传；同时验证畸形产物在桥处返回 HTTP 400 `INVALID_INPUT` 且不调用 backend。模拟器自身的归一化保留为纵深防御，不再是公共边界的唯一保证。
- **错误状态契约/注释/测试对齐并冻结**：`AGENT_CONTRACT.md` 5.2 与 `src/workbench/host/bridge.ts`、`src/workbench/client/transport.ts` 的注释统一为「成功 200；已知错误（含业务错误与桥校验错误）400；未知异常 500；非 POST 405；响应体统一 JSON 信封」。本次不改运行代码的 HTTP 映射（原测试和验证记录一直按 400 编写）；新增测试断言 backend 抛出 `PROJECT_NOT_FOUND` 时返回 HTTP 400 与 `{ok:false,error:{code,message}}`，既有测试继续断言未知异常 HTTP 500。
- **回归结果**：重建 `dist/workbench` 后 `tsc --noEmit` 通过；`node --test tests/workbench/*.test.mjs` 共 **25 项全部通过**（新增 2 项）。本轮为代码、契约与测试修复，未重复真实 GUI 加载验证；页面真实加载证据仍以上方 01 交付记录为准。

### 最终集成记录（2026-12-27，v2.1.0，任务 09）

- 已在隔离 DSH Web 真实加载项目库/工程进度/结果页，经真实 Host 与磁盘完成新建、确认、读取真实汇总表、真实生成两间明细并导出；不是 mock 渲染结论。
- 真正接线：`createIntegratedWorkbench` 共用同一 02 项目库、03 workflow、04 summary、05 sheets；根 `index.js` 传同一份配置给浏览器后端与 `ntfhjs_workbench_report_stage`。工作台数据根仍是插件 `dataDir`，其 `_data` 数据库路径由集成层补齐。
- 本轮修了对话框第一阶段序号与默认数据库目录两个真实集成问题，全量自动回归 **181/181** 通过；真正 Windows 原生打开及真实模型会话触发 Agent 工具未在本轮隔离 GUI 中实跑，明确保留为未验证。详情、证据、限制与发布方式见 [`ACCEPTANCE-09.md`](./ACCEPTANCE-09.md)。

### v2.1.1 复核修复记录（2026-12-27，任务 09）

- **拒收与更正**：v2.1.0 的 181/181 与真实生成记录保留为历史，但当时两间记录实际 `needsReview:true`、`warnings:8`；09 公共契约漏传这两个字段、UI/导出以纯绿「已有计算书，可复用」「全部成功」掩盖警告；且 current 结果总走复用、无 `regenerate` 入口。v2.1.0 候选因此被拒收，旧标签与旧包未移动/未覆盖。
- **修复**：公共契约新增统一 `RoomSheetWarning` / `RoomSheetReviewFields`；`RoomSheetState`、`SheetJobItem`、`ExportedSheetFile` 扩展可选 `warnings` / `needsReview` 并由 host/RPC/client/mock 透传；05 `types.ts` 复用契约类型。UI 新增逐条 `SheetReviewNotice`、黄色待核对徽标、任务汇总「生成完成，N 间待核对」与导出逐文件警告；新增 `StartRoomSheetsInput.regenerate?: boolean`（默认 false，非布尔 `INVALID_INPUT`），true 时跳过复用真实 fill/verify，原子替换记录、失败保留旧记录，新结果仍警告保持待核对，无警告才转绿。界面有单间与批量「重新生成并复核」按钮并实际传 `regenerate:true`。
- **验证**：既有 181 项全部通过，新增 9 项（05 服务 4、08 UI/格式化 3、host RPC 1、mock 1）→ **190/190 通过**；`tsc -p tsconfig.workbench.json --noEmit` 通过；`dist/workbench` 重建 ESM 128 文件、client.js 276.3 KiB。隔离 DSH_HOME（profile wb09，安装 2.1.1 tgz）真实页面：1F-01、2F-05 均黄色「已生成，待核对（8 项）」并逐条 8 条警告；真实批量重生成任务 `40017b5d-5bb5-41cc-b37c-2b15b398f5b4` 完成态「生成完成，2 间待核对」，两记录 createdAt / artifact 目录 / 哈希更新且 verify passed、43 检查、0 失败，但 warnings 仍 8、needsReview 仍 true；导出 2 文件汇总 16 项警告并逐文件「待核对（8 项）」。未验证项仍为真实 Windows 原生打开、真实模型会话触发 `ntfhjs_workbench_report_stage`、另一台干净机器安装；真实输入未改故真机未出现转绿，该转换由自动测试覆盖。新候选 `release\09-ntfhjs-2.1.1\`，tag `v2.1.1`，未发布远端/npm。

### v2.1.2 文件夹选择器记录（2026-12-28）

- **需求**：项目目录与导出目录不再只允许手填绝对路径；两处都要能打开本机文件夹窗口选择位置，取消/失败/手填回退与旧流程都不能退化。
- **实现**：新增 `src/workbench/client/directory-picker.ts`（解析与默认选择器注入）和 `src/workbench/ui/directory-choice.ts`（共享 `DirectoryPicker` 类型）；`WorkbenchPage` 用 `useSyncExternalStore` 订阅可选注入并把 `pickDirectory` 传给 `ProjectLibrary` 与 `ResultsPanel`。默认选择器先取桌面 preload `globalThis.__DSH_DIRECTORY_PICKER__`，再在官方 `uiWorkspace` 能力声明 `directoryPicker.kind === 'browse'` 时用 `uiWorkspace.pickDirectory()`；`undefined` 表示不支持，`null` 表示取消。`NewProjectDialog` 与导出表单统一加「选择文件夹…」按钮、正在选择锁定、可读错误、取消保留旧值与 trim 回填；不支持选择器的宿主隐藏按钮且手填照常。公共 API/计算口径/依赖均未改。
- **自动验证**：新增 8 项（`directory-picker.test.mjs` 4、`06-project-library.test.mjs` 3、`08-results-sheets.test.mjs` 1），全量 **198/198 通过**；typecheck exit 0；build exit 0，ESM 132 文件、client.js 285.0 KiB（291,841 字节，SHA-256 `4ad19c312eb477d23d631e7106bf123246f1cbb5cd144843cb8724db6690d348`）。
- **真机与未验证边界**：DSH_HOME `_e2e09\dsh-home` / profile wb09 安装 `release\10-ntfhjs-2.1.2\dsh-ntfhjs-2.1.2.tgz`，监听 50227。新建项目对话框（09-25）与导出表单（09-26）都出现「选择文件夹…」，点击后（09-27/09-28）按钮变「正在选择…」、控件锁定；只读进程查询看到 DeepSeek Harness 进程的原生窗口 `Select Workspace Directory`，重载页面后关闭。CUA 访问 DSH 桌面窗口授权超时，未能在原生对话框内实际点选，因此回填/提交真机链路未走完，不冒充通过；由真实 React 事件+实际 API 参数自动测试覆盖。另：同次真机点单间「重新生成并复核」仍走真实 fill/verify，1F-01 新产物目录 `f26f1ec0-4ee6167955c5`，8 条 warnings/needsReview:true 保持不变，verify passed、0 失败。
- **发布**：package.json 2.1.2；新候选 `release\10-ntfhjs-2.1.2\`，附注 tag `v2.1.2`；v2.1.0/v2.1.1 标签与旧包未动，未发布 npm/远端，未改用户真实 `.dsh`。

## 11. v2.0.0 参数录入工作台契约

### 11.1 职责与唯一交接路径

- 工作台直接读写真实模板首表：围护 `围护结构参数录入表_v7.xlsx` → `围护参数!A5:AF44`；热源 `室内热源参数表_v18.xlsx` → `参数录入!A6:AH50`。其余工作表、只读/公式列、下拉、样式及公式单元格不被用作输入；G 列人数是热源模板明确允许的客房/病房例外。
- 模板源是集成配置的 `dataDir\模板\`。Project-scoped 状态、工作副本、草稿均在项目 `records` scope；唯一对 Agent 公布的最新正式交接路径是：
  - `<工程目录>\工作台记录\输入\围护结构参数录入表_v7.xlsx`
  - `<工程目录>\工作台记录\输入\室内热源参数表_v18.xlsx`
- 发布前该交接路径可以是外部既有预填表或初始登记的可导入文件；导入后是工作台草稿副本的发布底稿。界面草稿、初始预填文件、`records` 内部状态都不是正式交付。外部准备程序（`fill_enclosure.py` / `fill_heat.py`）只创建尚不存在的交接文件，不修改已有文件；工作台一经接管，不再允许预填脚本覆盖。

### 11.2 公共 API（Host 集成、RPC、client、mock 同形）

```ts
getParameterForms(projectId: string): Promise<ParameterFormsView>
getParameterForm(projectId: string, kind: 'enclosure' | 'heat'): Promise<ParameterFormDetail>
importParameterWorkbook(projectId: string, kind: 'enclosure' | 'heat'): Promise<ParameterFormDetail>
saveParameterDraft(projectId: string, kind: 'enclosure' | 'heat', input: { revision: number; changes: ParameterChange[] }): Promise<ParameterFormDetail>
discardParameterDraft(projectId: string, kind: 'enclosure' | 'heat'): Promise<ParameterFormDetail>
publishParameterForm(projectId: string, kind: 'enclosure' | 'heat', input: { revision: number }): Promise<ParameterFormDetail>
```

- `ParameterChange = { roomId, fieldKey, value: string | number | boolean | null }`（服务只接受文本、有限数字、`null`）；`roomId`/`fieldKey` 必须由当前模板适配器签发，浏览器不能提交任意行号/列坐标。一次最多 3000 处修改。每次保存/放弃/发布带 `revision` 乐观锁；并发窗口须刷新后重试，过期版本不得写入。详情里 `fields`、`rows[].readonlyFields/options/references/suggestions/issues` 是展示和校验依据；`issues` 的 `severity` 区分 `error`（阻止发布）和 `warning`（提示但允许发布）。`requiresExcelRecalculation` 在发布后为真。
- `ParameterFormState`：`waiting_source`、`ready_to_import`、`ready`、`draft`、`published`、`external_changed`、`missing_source`、`conflict`、`invalid_template`。`canImport/canEdit/canPublish` 由服务状态给出，前端不得自行放宽。外部改表、丢失、未知模板列位、损坏状态分别明确阻止覆盖/写入；导入副本后只可以在工作台内保存/放弃/发布，不静默重建丢失的交接文件。
- RPC 白名单扩至此 18 个方法（新增 6 个），沿用第 5.2 节信封与错误状态；错误仍只使用既有稳定 `WorkbenchError` 码，典型 `details.reason` 有 `REVISION_CONFLICT`、`CONFLICT`、`EXTERNAL_CHANGED`、`SOURCE_MISSING`、`INVALID_TEMPLATE`、`ALREADY_IMPORTED`、`NOT_IMPORTED`。业务细节不返回堆栈/任意宿主路径。

### 11.3 校验、草稿与发布保真

- 服务端负责校验而不是只靠 UI：真实模板下拉与列位（字段 key 由 schema 固定）、必填、数值有限且符合范围和整数规则、房间唯一/至少有一间房、热源 C 建筑类型与 D 功能兼容、客房/病房人数 G 正数例外、成组提醒/方向性 SHGC 仅警告。警告不是下游计算通过；新建议只是建议，保留 `requiresConfirmation: true`，不能写回为已确认值。
- 草稿在项目隔离的内部 records 中保存，不写固定交接文件；放弃草稿二次确认只恢复至上次发布/导入基线。草稿无独立发布版时回到已发布版；从未发布则回到导入版/等待初始源。切换工程不得串草稿。
- 发布只写入相对发布基线有变化的用户字段；对需要改写的 OOXML 使用安全 ZIP/XML 补丁保留其余部件和模板公式。清空公式缓存并设置 `workbookPr fullCalcOnLoad="1"`，不把旧缓存当新结果；发布后提醒用 Excel/WPS 打开正式文件重算，再让下游读取。发布经同工程串行、先写临时文件、基线/最终哈希检查、旧版备份回滚及原子替换；外部占用、源被替换或写入失败不得留下半写/损坏的旧发布版。
- Agent 流程：围护识别后先用 `fill_enclosure.py`（仅图纸可确定的 A 房名/C 面积与明确 B/D/L 等）建立预填交接；热源在围护/负荷阶段后由 `fill_heat.py` 仅建议 A/D 候选。随后请用户在“负荷计算工作台 → 参数录入”导入、逐字段确认/补充、保存草稿并发布；不要口头发“Excel 发回来”或让用户手改固定交接簿。下游 `load-calc-envelope` / `room-load-detail` / `load-book-format` 只读取已发布固定路径；发现字段缺失/需修订时请用户在工作台修改并重新发布，禁止 Agent 直接覆盖已发布工作簿。

### 11.4 实现与自动验证入口

- `src/workbench/core/parameters/`：`schema.ts`（两表模板适配器/真实字段、只读列、选项、校验）、`ooxml.ts`（不引入第三方依赖的保守 OOXML 单元格补丁与公式缓存清理）、`zip.ts`（ZIP 完整性/路径安全/CRC 等读取与重打包）、`service.ts`（项目隔离状态、草稿版本、导入/放弃/发布事务）。
- `src/workbench/ui/parameters/` 与 `WorkbenchPage` 的“参数录入”页负责展示只读/可编辑字段、来源、警告、草稿与发布状态；`src/workbench/mock/parameters.ts` 仅提供明确标注的 mock 联调数据，生产主机不 import mock。
- `tests/workbench/parameters.test.mjs` 用从依赖目录找到的真实 v7/v18 模板验证字段、草稿隔离/并发版本、外部修改/丢失、发布保真/缓存清理/失败不损旧版；`tests/workbench/parameters-ui.test.mjs` 用真实 React 事件验证警告/错误/发布交互。Python 预填工具按各自 `--help` 运行，并通过工作台读取其生成的交接副本做衔接验证；未在干净机器、真实 Excel/WPS 重算或原生多窗口界面中实跑的部分不冒充已验证。

### 11.5 v2.0.0 验证与交付记录（2026-12-28）

- **自动回归**：`pnpm run check:workbench` 的 build/typecheck 通过，`node --test tests/workbench/*.test.mjs` **206 / 206 通过**（0 失败、0 跳过、0 待办）；`tests/python/test_parameter_helpers.py` **9 / 9 通过**。
- **真实隔离 GUI**：在只属于本次验收的 DSH_HOME、真实 Harness Web 客户端/桌面进程和隔离工程内，从实际安装的内部候选 2.2.0 包导入两表、编辑、自动保存草稿并“保存并发布”。围护实际改 `S5` 与 `AA5:AA7` 后发布；热源对三间房补齐必填并对客房 `G8` 填人数后发布。界面截图归档为 `docs/workbench/acceptance-09/09-29`～`09-32`，发布状态与重算提示可见。
- **独立读回**：不使用 TypeScript OOXML 补丁代码，另用 openpyxl 读取固定交接文件并逐格比对：仅预期单元格变化、公式保留、非空公式缓存为 0、两文件 `calcPr` 含 `fullCalcOnLoad="1"`。交接文件 SHA-256 与修订号记录在 `ACCEPTANCE-09.md` 顶部 v2.0.0 章；**未执行真实 Excel/WPS 重算或下游负荷计算**，阶段也不会被自动推进。
- **打包与发布状态**：包 `release\12-ntfhjs-2.0.0\`（tgz、SHA256SUMS、交接说明）已生成并校验，包版本 2.0.0；旧标签与原内部候选包保留。GitHub 已推送 `feat/workbench-parameter-forms` 与附注标签 `v2.0.0-workbench`，公开 [Release](https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/tag/v2.0.0-workbench) 已附安装包与校验文件，资产 digest 与本地一致。npm registry 发布未成功：`whoami` HTTP 401、实际 publish 的 PUT HTTP 404，registry 尚无 2.0.0；该包已通过 GitHub 发布供离线安装，但尚未上线 npm，不能表述为已上线 npm。完整说明见 `README.md`、`PARAMETERS.md` 与 `ACCEPTANCE-09.md`。
