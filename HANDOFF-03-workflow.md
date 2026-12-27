# 03｜流程、提示词与进度 — 交接单

## 1. 分支与提交

- 工作树：`E:\dshgongzuo\creativework\ntfhjs-workbench-03-workflow`
- 分支：`feat/workbench-03-workflow`
- 基线/父提交：`c50d071`（01 正式基线；没有从旧的 `2b21386` 或 UI 分支开工）
- 核心实现提交：`ff43902f0224c61655ee5fec593066822b0cfa6e`（`ff43902 feat: add workbench workflow prompts and reported progress`）
- 本交接单和工程组总目录中的副本随后单独提交/落盘，不改变父提交。
- 未修改 01 的公共契约、bridge、host、mock、根 `index.js`、包描述，未动原基线或主工作树。

## 2. 修改/新增了哪些文件

核心提交只新增文件，共 22 个：

- 源码：`src/workbench/core/workflow/{catalog,index,names,progress-store,prompts,report-tool,workflow-service}.ts`
- 测试：`tests/workbench/03-workflow.test.mjs`
- 构建产物：`dist/workbench/esm/core/workflow/*.js` 与 `*.d.ts`（7 个模块共 14 个文件；由 `scripts/build-workbench.mjs` 重建，随仓库交付给 09 直接引用）。
- 本交接单：`HANDOFF-03-workflow.md`；工程组总目录 `E:\dshgongzuo\creativework\HANDOFF-03-workflow.md` 放一份副本。

对外入口是 `dist/workbench/esm/core/workflow/index.js`，对应源码 `src/workbench/core/workflow/index.ts`。没有添加任何第三方依赖。

## 3. 八阶段映射与文案位置

**单一数据源**：`src/workbench/core/workflow/catalog.ts` 的 `WORKFLOW_STAGES`（编译后 `dist/workbench/esm/core/workflow/catalog.js`）。固定中文文案保存在各阶段的 `promptTemplate`；完成条件、卡住口径、技能映射也在同一对象。`title`、`summary`、`completionCondition`、`stuckGuidance`、`selectionBasis` 可直接给 UI/09 用。提示词不从模型实时生成，也不在请求时读 Excel/PDF。

| 顺序 | stageId | 中文名 | 真实技能（skillIds） |
|---:|---|---|---|
| 1 | `project_prep` | 开工准备与资料确认 | 无技能；提示词中使用插件内置 `ntfhjs_status`（可用时），不杜撰状态工具 |
| 2 | `drawing_basics` | 图纸识读与基础条件 | `read-cad-drawing` |
| 3 | `room_selection` | 空调房间框选与确认 | `extract-ac-rooms` |
| 4 | `envelope_params` | 围护分类与参数回填 | `extract-ac-rooms`, `load-input-tables` |
| 5 | `envelope_compliance` | 围护负荷与节能合规 | `load-calc-envelope`, `load-std-library` |
| 6 | `internal_gains` | 室内热源与使用条件确认 | `load-input-tables`, `load-calc-envelope` |
| 7 | `room_loads` | 逐间房间负荷明细 | `room-load-detail` |
| 8 | `summary_books` | 汇总交付与工程计算书 | `load-book-format` |

提示词代入在 `src/workbench/core/workflow/prompts.ts`：`renderWorkflowPrompt(project, progressView, stageId)` 拼入真实项目名、目录、项目 ID、当前阶段高亮、上游登记产物、等待/阻塞阶段原因，并附统一的回报约束和回报工具名。外层 `WORKFLOW_PROMPT_TEMPLATE` 只保留受控占位符；返回文本保证没有残留 `{{...}}`。

**已按当前机器实际安装的技能/模板复核文案**（不是照抄基线旧技能副本）：工作区现行材料为围护结构参数录入表 v7、室内热源参数表 v18、房间负荷计算明细模板 v7、工程计算书模板 v3。重点口径已写进对应阶段并在自动化测试中锁定：

- 阶段 4：先 `envelope_lines.py` 生成三类围护并复核 → 用户按脚本准备的图层补门窗线 → 回收落位核对 → 才发 v7 参数表；不拿预览图当编辑图、不猜门窗/不代填用户参数。
- 阶段 5：`check_compliance.py` 按实际的 `--zone`、`--class 甲/乙` 和体形/热惰性/D/K/WWR/SHGC/朝向等参数调用；城市不传给该工具；退出码、超限和待确认不能被口头放行。
- 阶段 6：v18 的 A 列房名程序预填、B 列备注用户写；人体五档由表内劳动强度表按 H 列 VLOOKUP，不称“规范表查得”，按技能要求作为“无规范明确值”红字并注明来源；照明/设备按功率密度 W/m²。
- 阶段 7：`use_hours` 为单一连续区间，按每日工作小时数和窗口起点对齐 GB 50736-2012 表 H.0.5-1～3，非使用时段系数 0 且列隐藏；不是把固定曲线整体平移，旧 `people.clq/light.X/equip.X` 不参与。
- 阶段 8：现行模板 v3 即技能规定的鸿业《负荷计算书》格式，优先并复核 `fill_book.py`；不存在的生成器只作为禁止声称的警告。交付复核后的最终回复才附且只附一次问卷链接 `https://wj.qq.com/s2/29113098/9pcb/`。

## 4. Agent 回报入口（真实名称、参数、可用性）

### 名称与导出

- 真实名称：`ntfhjs_workbench_report_stage`（常量 `WORKBENCH_REPORT_TOOL_NAME`）。
- 真正可注册的 DSH `ToolDefinition`：`createWorkflowReportToolDefinition(service)`，返回 `{ name, description, parameters, output:{schema,render}, execute }`。
- 宿主注册函数：`registerWorkflowReportTool(ctx, service, options?)`，位于 `src/workbench/core/workflow/report-tool.ts`，也从公开 `index.js` 导出。`options` 可给 `logger`、`onError`、已取得的 `tools` 注册表。
- **可用性边界**：模块已编译、导出，并用假 Context / 假工具注册表验证了注册和清理；本分支没有改生产根 `index.js`，所以尚未挂进正在运行的 DSH 会话，也没有做过真实插件级别的工具发现/调用。提示词写的名字就是这个模块导出的正式名字；09 必须在生产入口接入后才对 Agent 可见。

### 09 的推荐接法

1. 在根插件 `apply` 内、与现有 `installWorkbenchHost(ctx, ...)` 同一宿主生命周期，创建并保留**一个共享的** `WorkflowService`（见下节）。
2. 在合适时机调用 `registerWorkflowReportTool(ctx, workflowService, { logger: ctx.logger, onError: ... })`。函数优先执行 `ctx.inject(['tools'], scope => scope.effect(() => scope.tools.register(definition)))`，使用真实 `tools.register` 返回的取消注册函数做作用域清理。若宿主直接给 `tools` 或只需 `ctx.get('tools')` 也能解析。
3. 若 09 已有统一的 `ctx.inject(['tools'], ...)`/`effect` 装配，也可仅取本模块导出的 `WorkflowReportToolDefinition`，在现成作用域里 `scope.tools.register(definition)`，确保由现有 disposer 清理。不要重复注册同一名字。
4. 01 的浏览器桥仍然只能提交 `source:'user'`。09 的组合 `WorkbenchDataBackend.reportStage` 必须委托给同一个 `workflowService.reportStage`（以及把进度/提示词读取接到对应服务），不能另外写第二套状态。Agent 工具自己经 `service.reportStage({ ... , source:'agent' })` 写入；两者共享同一个队列/状态。
5. 本模块的 `registerWorkflowReportTool` 在 `tools` 尚不可用时会走 `onError`/`logger.warn` 而不拖垮工作台；若 09 选择延迟到 `tools` 就绪后再调用，也可以直接传 `options.tools` 并自己纳入 `ctx.effect`。生产接线后请补一次真实工具注册/调用冒烟。

### 参数（JSON Schema `additionalProperties:false`）

```json
{
  "projectId": "string，必填；当前工程 ID",
  "stageId": "enum，必填；上述 8 个 stageId 之一",
  "status": "enum，必填；not_started|in_progress|waiting_user|completed|blocked",
  "note": "string，可选；完成说明/等待原因/阻塞原因",
  "artifacts": "可选数组；每项 { path: string(必填，相对工程目录优先或目录内绝对路径), label?: string }"
}
```

- `source` 与 `verified` 不暴露给工具调用者；工具强制 `source:'agent'`。直接业务入参也把 `verified` 排除在类型外，忽略调用者伪造的附加字段。
- Agent 报 `completed` 必须至少一个真实产物；`waiting_user`/`blocked` 必须非空 `note`；不合格输入整次拒绝，不改状态。
- 成功输出是 lossless 对象：`ok:true`、`text`、`projectId`、`stageId`、`status`、`source:'agent'`、`note`、`artifacts[{path,label?,verified}]`、`updatedAt`、`currentStageId`、`allCompleted`；`output.render` 返回 `[{type:'text', text}]`。`allCompleted` 由 `currentStageId===null` 得到。工具成功文本会说明宿主只核验存在/位置，不代替公式数值复核，也不等于用户确认。JSON 输出 schema 中无当前阶段时用 `currentStageId:''`（契约视图 `ProgressView.currentStageId` 仍按契约为 `null`）。
- 注意：JS 运行时 `execute` 会忽略 `artifacts` 内多余字段以让内部单测能模拟伪造；JSON Schema 对外仍拒绝额外字段。不要绕过工具把浏览器输入直接传成 `source:'agent'`。

## 5. 业务服务、状态规则与验证边界

`createWorkflowService({ getProject, store, now? })` 返回：

- `getProgress(projectId): Promise<ProgressView>`
- `getPrompt({projectId,stageId}): Promise<PromptView>`（注意是入参对象，不是两个位置参数）
- `reportStage(input): Promise<ProgressView>`；`input` 为 `{projectId,stageId,status,note?,artifacts?:[{path,label?}],source:'agent'|'user'}`。

规则：

- 唯一阶段来源是 01 契约 `WORKBENCH_STAGE_IDS/WORKBENCH_STAGE_STATUSES`；不新增 ID/状态。按顺序第一个不是 `completed` 的阶段即 `currentStageId`；全部完成后为 `null`。中文标签只在 03 的 `STAGE_STATUS_LABELS`。
- 初始从项目 `createdAt` 起记录时间，否则取当前时间；未登记阶段 `not_started`、空说明/空产物、`source:null`、`updatedAt:null`。`getProject` 可由 02 项目库适配，只依赖 `{id,name,directory,createdAt?}`。
- 所有读取/写入按**同一 service 实例内 projectId 队列**串行（避免并发读改写丢更新）。09 必须复用同一个 service 实例给浏览器和 Agent；如果会构建多个 service 实例并发写同一 store，需要外层保证或只保留单例，本模块不声称跨实例/跨进程互斥。
- 产物先按词法解析到工程目录内，再 `realpath` 核验最终目标仍在工程内；拒绝 `..`、目录外绝对路径、不存在的路径、目录、不可读普通文件及工程内指向外部的 junction/链接。存储/界面用最终真实目标的工程内 `/` 相对路径。
- `source:'agent'` 的产物只有核验成功后 `verified:true`；`source:'user'` 即使传 `verified:true` 写入后也一定 `false`，且不省略产物（若是用户附的路径仍会核验位置存在）。`user` 可无产物完成，来源仍是 `user`/人工确认。`agent` 无产物完成拒绝。
- 读取时会重新核验之前 `verified:true` 的产物；失效就改 `false`、更新时间、在说明追加一次失效原因。若因此代理完成阶段一个已核验产物都不剩，状态降为 `blocked`、当前阶段回退并追加一次说明；重复读取不重复堆叠。文件恢复不自动翻回，必须重新如实登记。用户确认从不升级为机器核验，不会因缺文件被误降级。
- 错误沿用 01 的 `WorkbenchError` 与错误码：输入/路径/越界等 `INVALID_INPUT`，业务找不到 `PROJECT_NOT_FOUND`，损坏存储 `STORAGE_CORRUPT`，装配/IO/未知 `INTERNAL_ERROR`。错误信息不泄露宿主堆栈。

## 6. 持久化与 02 接线

`WorkflowProgressStore` 接口为 `load(projectId): Promise<WorkflowProgressRecord|undefined>`、`save(record): Promise<void>`。记录结构 `{version:1, projectId, stages:[...], updatedAt}`；不保存项目名/目录等元数据。

**推荐 09 正式接线（已实现、只读对齐了 02 分支 API，没有复制其项目库逻辑）**：

- 从 02 的 `createProjectLibrary(...)` 取得项目库实例（02 已提交 `6e14250`，当前尚未并入 03 的基线）。
- 用 `createProjectScopeWorkflowProgressStore({ scopes: projectLibrary })` 建 store。它只依赖 02 `projectScope(projectId)` 返回的 `{projectId, readJson(name), writeJson(name,value)}` 结构子集，固定写该工程状态作用域里的单文件 `workflow.json`；会检查 scope.projectId 与请求一致，防串工程。坏记录 `STORAGE_CORRUPT` 上抛且不覆盖。
- `getProject` 可包项目库查询：找不到返回 `undefined` 或抛 `PROJECT_NOT_FOUND`。原子写/锁语义由 02 状态作用域负责；不能把进度文件写进用户工程目录。
- 该适配器已用结构测试替身验证，但**未在真实 02 实现/合并后的单例上联合运行**；09 合并后应做一次真实项目库往返。

**可用后备/测试实现**：

- `createFileWorkflowProgressStore({directory})`：03 自带独立宿主数据目录后备（目录必须是绝对路径）；按 projectId SHA-256 命名 `workflow-<sha256>.json`，临时文件 `wx` 写同目录后 rename 原子替换，坏 JSON 报 `STORAGE_CORRUPT` 不覆盖，无跨进程锁。若 09 不能用 02，请放宿主持久数据目录而非用户工程目录。
- `createMemoryWorkflowProgressStore()` 只用于测试/演示，重启丢失，不可当生产存储。
- 02 的 ProjectStorageScope 本身是 09 的唯一后端装配点；当前 `src/workbench/host/integration.ts` 的 `integrateWorkbenchBackend(ctx)` 返回 `null` 是 01 预留，09 在那里组合 02–05 时接入本服务即可。

## 7. 与 01 公共契约的差异

- 没有任何破坏性契约变更，没有改 `WORKBENCH_STAGE_IDS`、状态枚举、`ProgressView`、`PromptView`、RPC 路径、01 桥或 mock。
- 03 新增自己的 `WorkflowProgressStore`/`WorkflowProgressRecord`、服务选项和工具定义；`WorkflowStageDefinition.skillIds` 使用基线技能 ID 字符串。`WorkflowStageDefinition.selectionBasis` 和 `stuckGuidance` 是目录元数据，不代替公共契约字段。
- 01 的公共 `reportStage` 输入/桥仍是既有边界；本模块直接业务的 `WorkflowStageReportInput` 故意把 `verified` 排除在类型外。09 把 01 的 `WorkbenchDataBackend` 接到本 service 时按字段映射即可（浏览器路径必须保持 `source:'user'`）。
- 额外增补：`createProjectScopeWorkflowProgressStore` 可选适配器、`createFileWorkflowProgressStore` 后备、`createMemoryWorkflowProgressStore` 测试实现，均为 03 目录内导出。

## 8. 实际验证结果（已跑）

运行环境没有全局 `node` 在 PATH；用本机 DSH 自带 Node `C:\Users\zhens\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe` 直接执行，等价于 package scripts：

1. `node scripts/build-workbench.mjs`：**通过**；ESM 产物 44 个文件，客户端入口 17.8 KiB。
2. `node node_modules/typescript/bin/tsc -p tsconfig.workbench.json --noEmit`：**通过**（退出码 0，当前最终文案/实现）。
3. `node --test tests/workbench/03-workflow.test.mjs`：**11/11 通过**（624.8ms），覆盖阶段目录/技能/状态、现行提示词口径、提示词渲染、严格回报校验、真实文件核验/越界/junction、删除或替换后的降级与重新登记、文件存储跨实例/损坏、并发串行、工具定义/伪造字段、Cordis 风格注册与清理、02 作用域适配器。
4. `node --test tests/workbench/*.test.mjs`：**36/36 通过**（746.3ms，含 01 既有测试）；无失败/跳过。

## 9. 未验证项与未解决项（不要写成已通过）

- 未接入生产根 `index.js`，未实跑真实 DSH Agent 发现/调用 `ntfhjs_workbench_report_stage`；只验证了真实 ToolDefinition 形状和假 Context 的注册/清理。09 生产装配后需补真实工具冒烟。
- 未合并/未在真实 02 项目库上集成；`createProjectScopeWorkflowProgressStore` 只通过了结构替身（读/写固定 workflow.json、跨 service 读回、错误/损坏/错 scope 防护）。02 分支已存在但不在 03 父提交。
- 未修改或验证 UI 页面、前端 bundle、浏览器到后端完整端到端流程；09 还要把 `getPrompt/getProgress/reportStage` 接进 01 的 `WorkbenchDataBackend`，实际刷新后核对当前阶段高亮。03 的 client 入口仍只是基线，未声称界面已完成。
- 未启动或替换任何 DSH 服务，未运行真实计算技能/Excel/规范计算；本任务只写流程核心与提示词。文案按当前安装技能核对，但技能后续升级时维护者需同步 `catalog.ts` 的版本/工具口径并重跑固定提示词测试。
- 并发保证的范围是同一 service 实例；跨实例/跨进程同时写同一工程由 09 使用单例及 02 scope 的锁语义保证，03 不另行加锁。
- 若 09 需要在 UI 说明里展示“上游产物”，请用 03 的 `renderWorkflowPrompt`/视图并结合 01 契约字段；没有额外 RPC 路由被 03 注册。

## 10. 09 最短接线清单

1. 取 02 项目库（或项目查询 + 绝对宿主持久目录后备）建立 store。
2. `createWorkflowService({ getProject, store })`，保存为根插件单例。
3. 组合 `WorkbenchDataBackend`：进度读取/提示词/用户手工 `reportStage(source:'user')` 委托给该 service。
4. `registerWorkflowReportTool(ctx, service, { logger: ctx.logger })`（或取 `createWorkflowReportToolDefinition(service)` 放进现有 tools effect）。
5. 在真实宿主中调用 `getPrompt` 检查返回的工程名/目录/当前阶段/等待原因/上游产物，并试一次 Agent 返回真实产物和一次用户人工确认；再试删除文件后的读取降级。
6. 保持 01 公共桥冻结，不改浏览器 `verified` 白名单边界；所有 agent 写入只能经宿主侧工具/服务。

**Open objectives:** 按用户引用的 `03_流程提示词与进度.md` 完成 03 流程核心并交交接 —— 核心实现、测试、构建已提交；仅剩交接单落盘/提交、最终核对和向用户汇报。
