# 05 按房间出计算书（独占）

本目录归任务 05 所有：**房间计算书生成任务、逐房状态判定、导出与成功文件登记**的宿主侧实现。
对外入口是本目录 [`index.ts`](./index.ts)，由 09 装配；本模块不写前端、不重算负荷、不改模板和技能口径、不读汇总读取与工程库的内部实现（只通过注入的 `getProject` / `getSummary` 取数据）。

- 职责边界与契约：`docs/workbench/AGENT_CONTRACT.md`、`src/workbench/contracts/types.ts` 的 `getRoomSheetStates` / `startRoomSheets` / `getRoomSheetJob` / `exportRoomSheets` 相关类型。
- 不自带任何“内置样本”：所有 `current` 都必须来自磁盘上真实产物 + 校验通过来源记录，再逐次核对大小与 sha256。

## 对外 API

`createRoomSheetsService(deps)` 返回一个自身可枚举的普通对象 `RoomSheetService`：

| 方法 | 说明 |
| --- | --- |
| `getRoomSheetStates(projectId, roomIds, summaryFingerprint)` | 只读；返回顺序与去重后的 `roomIds` 一一对应，每项 `{ roomId, state, filePath?, reason? }`。不调用生成器。 |
| `startRoomSheets({ projectId, roomIds, summaryFingerprint })` | 校验后立即返回 `{ jobId }` 并把任务入队后台执行；入队前完成工程/指纹/房间归属校验，非法输入直接拒绝。 |
| `getRoomSheetJob(jobId)` | 返回 `SheetJob`：`status` 为 `running / completed / completed_with_errors / failed`，`items[]` 逐间 `queued / running / succeeded / failed`（成功带 `filePath`，失败带 `message`）。任务表仅在内存中。 |
| `exportRoomSheets({ jobId, roomIds?, destinationDirectory })` | 导出该任务里“仍为 current”的成功房间的实际产物到绝对路径目录；`roomIds` 省略=全部成功房间，给出=取交集（保持任务内顺序）。返回 `{ jobId, directory, files:[{roomId,roomLabel,filePath}] }`，只列本次真实写出的文件。 |
| `dispose()` | 宿主卸载时调用：中止在跑子进程，排队项标记失败，之后拒绝新任务。 |
| `waitForIdle()` | 等待当前队列全部落定（测试/优雅退出用）。 |

错误统一是 `WorkbenchError`（`code` / `message` / `details`），文案与 `src/workbench/mock/api.ts` 的 room-sheet 实现一致；`getProject`/`getSummary` 抛出的错误（如 `PROJECT_NOT_FOUND`）原样上抛。新增错误码只使用契约里已有的：`SHEET_GENERATION_FAILED`、`SHEET_GENERATOR_UNAVAILABLE`、`EXPORT_CONFLICT`、`SUMMARY_MISSING`、`SUMMARY_INVALID`、`SUMMARY_CHANGED`、`INVALID_INPUT`、`JOB_NOT_FOUND`、`PROJECT_NOT_FOUND`。

### 09 装配示例

```ts
import { createRoomSheetsService } from './workbench/core/sheets/index.js'

const sheets = createRoomSheetsService({
  // 02 的工程读取；找不到时按其约定抛错即可
  getProject: (projectId) => projectStore.getProject(projectId),
  // 04 的只读简略表视图（missing / invalid / ready 三种状态都会透传原因）
  getSummary: (projectId) => summaryService.getSummary(projectId),
  // 可选：登记给宿主文件簿，openFile 只认已登记的路径
  registerFile: (entry) => getInstalledWorkbenchHost(ctx)?.registerFile(entry),
  // 可选：把工具链/映射告警接去宿主日志
  logger: { warn: (message, details) => ctx.logger?.warn?.(message, details) },
})

// 四个 RPC 即 WorkbenchDataBackend 中的同名方法
Object.assign(backend, {
  getRoomSheetStates: sheets.getRoomSheetStates,
  startRoomSheets: sheets.startRoomSheets,
  getRoomSheetJob: sheets.getRoomSheetJob,
  exportRoomSheets: sheets.exportRoomSheets,
})

// 宿主卸载/重载时
sheets.dispose()
```

`registerFile` 的 `entry` 与 01 的 `WorkbenchFileRegistration` 同形：`{ projectId, path, label? }`（label 为 `「房间名 计算书」`）。
登记时机（都只在路径真实存在且校验通过时）：**生成成功落库后**、**每次读取状态发现 current 时**（所以重启/刷新后再查状态会自动重新登记）、**导出真实写出每个文件后**。
实现里登记失败只记 `logger.warn`，不影响状态与导出结果。

## 状态判定

`getRoomSheetStates` 的顺序如下（`roomIds` 先去重）：

1. 工程/指纹/房间校验：指纹不等于当前有效简略表 → `SUMMARY_CHANGED`；简略表不是 `ready` → `SUMMARY_MISSING` / `SUMMARY_INVALID`（原因取自视图的 `reason`）；`roomId` 不在简略表房间行里 → `INVALID_INPUT`。
2. 先解析工具链（不依赖房间）并扫描工程内的房间参数 JSON。同一次顶层调用内这些结果只取一次并共享；每次调用都重新读磁盘，没有跨调用的缓存。
3. 每间房：
   - 解析 `roomCode`（默认 `roomId`，可由 `resolveRoomCode` 注入映射）；非法编号（路径分隔符、Windows 保留名、过长等）→ `unavailable`。
   - 读来源记录 `records/room-<sha24(roomId)>.json`：缺失 → 继续；JSON 损坏/形状不符 → 记 stale 原因。
   - 依次比较并记录第一个失效原因：记录 `projectId/roomId/roomCode` 不一致 → 指纹不一致（简略表已更新）→ 输入文件候选消失/输入散列变化 → 完整性失败（文件不存在/大小变化/侧车不存在/xlsx 或侧车散列变化）→ 记录路径不在本工程 `…/room-sheets/artifacts` 内。
   - 若记录存在且大小/散列/指纹全部通过 → `current`（带 `filePath`）。但若上面的“输入”比较先行失败（输入改了）则 stale 但仍带旧 `filePath` 供用户查看。
   - 没有可用记录时依次检查：编号映射失败/为空、编号不能作文件名（含 Windows 保留名/非法字符/过长）、房间参数 JSON 读取失败或目录里没有该 `code`、工具链不可用 —— 任一命中都是 `unavailable`（`reason` 说明具体原因）；全部通过才是 `needs_generation`。
   - 有记录但已失效 → `stale`（带 `reason`；路径可信且旧文件仍在时仍返回旧 `filePath`，记录损坏/越界时不给 `filePath`）。

简表指纹变化是把旧结果判断为 `stale` 的入口；生成/写入/导出失败不会把已有有效记录替换为坏记录。

## 真实工具链（不重算负荷，直接调已装技能）

默认从 DSH home 定位（`DSH_HOME` 或 `<os.homedir()>/.dsh`）：

| 项 | 默认位置 | 覆盖方式 |
| --- | --- | --- |
| Python | 显式 `deps.python` → `NTFHJS_PY` → `<home>/dsh-runtimes/dsh-primary-runtime/dependencies/python/python.exe` → `PATH` 里的 `python.exe/python3.exe/python`（首个存在且非空） | `deps.python` / `NTFHJS_PY` |
| 生成器 | `<home>/skills/room-load-detail/tools/fill_room_detail.py` | `deps.skillsDirectory` |
| 复核器 | `<home>/skills/room-load-detail/tools/verify_detail.py` | 同上 |
| 模板 | `<home>/skills/room-load-detail/assets/房间负荷计算明细_模板v7.xlsx` | `deps.templateFile` |
| 城市气象库 | `<home>/ntfhjs/_data/城市气象库.json` | `deps.dataDirectory` 或 `deps.cityDatabaseFile` |
| 规范参数库 | `<home>/ntfhjs/_data/规范参数库.json` | `deps.dataDirectory` 或 `deps.parameterDatabaseFile` |

任一缺失时工具链解析返回 `{ ok:false, reason, problems }`，对应房间状态 `unavailable`、状态原因以 `没有可用的计算书生成器：` 开头；`startRoomSheets` 仍会建任务，但每间会以失败消息给出同一原因（前端据此展示）。

调用入参（每间房各起一次角色，互不共享暂存）：

```
<PY> fill_room_detail.py --rooms <暂存>/rooms.json --out <暂存>/out --project <工程名>
                          --city-db <城市气象库.json> --param-db <规范参数库.json> --template <模板.xlsx>
<PY> verify_detail.py --dir <暂存>/out --json <暂存>/verify-report.json --quiet
```

- `--rooms` 里只放**这一间房**的原始参数对象（单元素数组），即一次只为所选那一间产出，不会“全项目生成后挑一份冒充”。
- `--project` 取工程记录 `name`（生成器用于标题文字，不参与寻址）。
- 子进程 `cwd` 为工程目录，`env` 继承并强制 `PYTHONIOENCODING=utf-8`、`PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1`；直接 `spawn`（不经 shell，Windows `windowsHide:true`），stdout/stderr 各只保留末尾 64 KiB。fill 与 verify 各自单次超时 `timeoutMs`（默认 180000ms）；超时或中止用 `child.kill('SIGKILL')` 结束直接子进程，**不会**枚举并结束它可能派生的孙进程（未用 `taskkill /T /F`，这是已知边界）。
- 成功判定：fill 退出码 0、暂存 `out` 里**恰好一个** `*.xlsx`（忽略 `~$` 锁文件）且非空、存在同名 `*.verify.json` 侧车且非空 → 再跑 verify_detail：退出码 0、报告 JSON 的 `total_fails === 0`、`files.length === 1`、`files[0].code === 房间编号`、`fails` 为空、`checks` 为正整数 → 才标成功。
- `verify_detail.py` 报告字段形状：`{ "files": [{ "code": "1F-01", "checks": 43, "fails": [] }], "total_fails": 0 }`（生成器侧车 `房间负荷计算明细_<code>.verify.json` 是另一份 `{room, results, winter, meta}`，本模块只把它当需要核对散列的文件，不解析）。

## 产物位置与来源记录

所有工作台生成物都在**工程目录**内的工作台状态目录下，绝不覆盖用户 `04_交付` 的旧交付或手工文件：

```
<工程目录>/.ntfhjs-workbench/room-sheets/
  artifacts/room-<sha256(roomId) 前 24 位>/
      <简表指纹 sha256 前 8 位>-<xlsx sha256 前 12 位>[-2|-3…]/
          房间负荷计算明细_<code>.xlsx
          房间负荷计算明细_<code>.verify.json      ← 生成器侧车（随 xlsx 一起）
  records/room-<sha256(roomId) 前 24 位>.json       ← 来源记录
  staging/job-<mkdtemp 随机后缀>/                    ← 本次调用暂存：rooms.json / out/ / verify-report.json
```

- 生成先写 `staging/` 并在那里通过 fill + verify；成功后才在自己的 artifacts 构建目录内部署并原子落记录（先写临时记录再 rename），最后清理 `staging/` 旧构建；失败则只清本次暂存，旧记录、旧产物都不动。
- 构建目录名含指纹与产物散列前若干位；同输入重复生成得到相同名字时自动追加 `-2`/`-3`，成功后旧构建目录被移除（非原地覆盖），所以并发读到旧文件的瞬间不会看到被覆盖的写。
- 失败、超时、中止、输出异常、复核不过都**不写记录、不建记录**，房间保持原状态。
- 来源记录（`RoomSheetRecord`，`schema: "ntfhjs-workbench.room-sheet-record/1"`）字段：`projectId, roomId, roomLabel, roomCode, summaryFingerprint, inputRelPath（相对工程目录的 POSIX 路径）, inputSha256（键排序规范化后的单房输入 JSON 的 sha256）, artifactRelPath, sidecarRelPath（均相对工程目录）, artifactBytes, artifactSha256, sidecarSha256, generator{tool:'fill_room_detail.py', sha256（脚本内容 sha256）}, verification{tool:'verify_detail.py', passed:true, exitCode:0, totalFails:0, checks（非负整数）}, createdAt`。`getRoomSheetStates` 每次都会重读记录并对两文件做 `lstat`（须为普通文件，符号链接不算）+ 大小 + 散列核对，不靠文件名相同就认；构建目录名里带的指纹/产物散列前缀只是防撞命名，不作为信任依据。
- 记录与路径解析只认 `room-sheets/artifacts/` 之内的相对路径（`resolveRecordPaths` 会挡住 `../`、绝对路径、逃逸符号链接）。

## 房间参数输入（口径）

不依赖 02/04 内部实现，只在工程目录内找“房间参数 JSON”（默认自动发现，可用 `deps.roomInputFile` 显式指定相对工程目录的路径，或传函数按工程决定）：

- 递归扫描工程目录（最多 6 层、6000 个文件，单个 JSON 上限 8 MiB、空文件跳过），跳过 `.` 开头的目录、`node_modules`、`__pycache__`、`dist`、`build`、`venv`/`.venv`，不跟随符号链接；忽略 `*.verify.json`。候选是 `.json` 且「数组，或 `{rooms:[…]}`」且首个元素是带非空文本 `code` 的对象；坏 JSON、普通配置 JSON、首元素没有 `code` 的数组静默跳过（不影响其他房间）；文件内后续条目缺编号或出现重复编号时整份文件不用并记入问题列表（最多保留 12 条）。这些具体原因会拼进 `unavailable` 的 `reason`。
- 同一 `code` 出现在多份文件时取 **mtime 最新**的一份；mtime 相同优先相对路径位于 `03_负荷/` 目录内的，其次较短，再其次字典序较大。
- 编号由参数字段 `code` 给出；简略表里的 `roomId` 默认就是 `code`。若 04 的 roomId 另起一套（例如内部 id/uuid），由 09 注入 `resolveRoomCode({roomId,label,project}) => code`；`roomInputFile`、`resolveRoomCode` 都是**可选**依赖，不注入时按上面的默认口径。`roomInputFile` 可以是相对工程目录的路径，或 `(project) => path` 函数；指向的文件也必须位于工程目录内。
- `roomKeyOf(roomId)` 是 `room-<sha256(roomId) 前 24 位>`（对任意 roomId 都得到稳定的文件名安全键），记录文件是 `records/<roomKey>.json`，产物目录是 `artifacts/<roomKey>/…`。
- `buildRoomCatalog(projectDir, roomInputFile?)`、`parseRoomFile`、`roomCodeProblem`、`recordShapeProblem`、`resolveRecordPaths`、`verifyRecordIntegrity`、`readRecord` 也由入口导出供 09 的单测或诊断脚本复用。

## 任务与失败语义

- `startRoomSheets` 只做前置校验并入队，立即返回；同进程用**单个 Promise 链串行**执行（外部 Python/Office 并发不友好），每次任务开始后逐间评估：已经是 current 的项直接标 succeeded（复用，不调生成器），其余再生成；因此**同指纹同房间连续入队两个任务不会重复生成**。
- 逐间错误隔离：某间失败只把该项标 `failed`+`message`，后面继续；任务结束 `status`：全成功 `completed`；部分失败 `completed_with_errors`；全部失败 `failed`。
- 失败消息示例（与测试、mock 对齐）：`计算书生成超时（180 秒）。`、`无法启动计算书生成程序：<spawn error>`、`计算书生成失败（退出码 N）：<stderr/stdout 尾部>`、`生成器输出异常：应恰好产生一个计算书 xlsx，实际 N 个。`、`生成器未产生计算书校验侧车文件（.verify.json）。`、`生成的计算书未通过复核（退出码 N）：<首个不合格项>`、`计算书生成已中止。`
- 任务只存在内存：**`jobId` 在服务重启后失效**（`getRoomSheetJob` → `JOB_NOT_FOUND`，导出同理），但磁盘记录仍能把房间读回 `current`（或 `stale`），重启未完成的任务不会假成功。
- `dispose()` 后：在跑子进程被 kill，该项与剩余排队项标 `failed`（`计算书生成已中止。`），`startRoomSheets` 抛 `SHEET_GENERATION_FAILED`（`计算书服务已停止，无法开始新的生成。`）。

## 导出语义

- `destinationDirectory` 必填、必须是非空字符串绝对路径（`path.resolve` 后返回 `directory`）；若同名路径已是文件、不是目录则 `INVALID_INPUT`。目录不存在时会递归创建。
- 导出前：任务必须不在 `running`（否则 `SHEET_GENERATION_FAILED`“计算书仍在生成中，请稍后再导出。”）；重新取工程、简略表（指纹按任务创建时的指纹核对，不等 → `SUMMARY_CHANGED`）并逐项重新评估，每间**必须仍是 current 且仍通过完整性核对**（否则 `SHEET_GENERATION_FAILED`，消息 `不能导出该计算书：<原因>`）；导出目录必须是非空字符串绝对路径，取 `trim` 后按 `path.resolve` 返回 `directory`；同名路径已是文件而非目录 → `INVALID_INPUT`。
- 导出内容：拷贝内部产物的字节，文件名 `房间负荷计算明细_<code>.xlsx`。**只导出 xlsx**，不导出侧车/记录；导出目录按“04 交付目录”语义可直接给用户打开。
- 冲突（目标目录已存在任一目标文件名，Windows 下大小写不敏感比较，同一批里同名也算）：`EXPORT_CONFLICT`，`details = { directory, conflicts:[同名文件名…] }`，消息 `导出目录中存在同名文件，已停止导出以免覆盖：…。`；在任何写之前整体检查，发生冲突时**零写入、零覆盖**。目录不存在时会递归创建（这一步发生在冲突预检之前）。
- 写入：每个文件用 `COPYFILE_EXCL` 拷贝（并发抢占同名时同样得到 `EXPORT_CONFLICT`），全部拷完后逐个复核目标文件的 sha256 与大小；**只有全部通过**才调用 `registerFile({ projectId, path, label: '<roomLabel> 计算书' })` 并返回成功清单。任何拷贝/复核失败会先删除**本次已写出**的文件再抛错，不留半成品、也不登记。
- `roomIds` 省略 = 该任务所有 succeeded 项；给了 = 取 `roomIds` 与任务项的交集（按任务顺序）；不属于该任务的房间 → `INVALID_INPUT`；给了空数组、或交集里没有任何 succeeded 项 → `SHEET_GENERATION_FAILED`。
- 内部产物在生成成功与每次状态读数 current 时也会登记，便于 `openFile`。

## 测试

```powershell
# 需要先用 build-workbench.mjs 生成 dist/workbench/esm（均为纯 Node，无 npm 依赖）
node scripts/build-workbench.mjs
node --test tests/workbench/05-room-sheets.test.mjs        # 13 个用例：替身工具链，永远运行
node --test tests/workbench/05-room-sheets-real.test.mjs   # 1 个用例：真实工具链端到端（约 4 秒）；缺 Python/技能时自动 skip
node --test tests/workbench/*.test.mjs                     # 全量（其他任务的测试按各自约定可能 skip，例如缺 Python 包）
```

- `tests/workbench/fixtures/05/`：`rooms-real.json`（两间真实房：`1F-01 大堂`、`2F-05 办公B`）与对它们**真实运行**已装 `fill_room_detail.py` / `verify_detail.py` 得到的 xlsx 与 `.verify.json` 快照。替身测试用它们做字节级“真实产物替身”；真实链路测试则现场调用技能。
- 真实链路测试实测（本机，已装 `room-load-detail` 1.7.1）：两间房依次 fill+verify 通过后状态为 `current`，导出后把导出件与内部侧车副本用真实 `verify_detail.py` 独立复核 `total_fails=0`，重启新实例后恢复 `current`。
- 真实生成数值（供与 04 已有汇总对照）：`1F-01` 夏季峰值 41912.6 W / 15:00 / 冷指标 116.4 W/m²、冬季热负荷 20801.7 W（热指标 57.8）；`2F-05` 夏季峰值 14295.6 W / 14:00 / 冷指标 158.8 W/m²、冬季热负荷 2951.5 W（热指标 32.8）。样例工程 `04_交付/负荷汇总.xlsx` 是旧版生成器产出的数字（如 `1F-01` 24931.5 W / 89.0），与现场重跑的已装技能版本不一致；工作台不负责改写 04 的汇总，是否由 04 重新汇总由 09 决定。

## 已知边界与留给 09 的接线点

- 本任务只交宿主侧服务与测试；**没有接入真实后端装配**（`src/workbench/host/integration.ts` 仍返回 `null`，由 09 装配），没有 GUI 端到端。
- 04 的 `SummaryView` 若 roomId 不是房间参数 `code`，需 09 注入 `resolveRoomCode`（默认假定 roomId 即 `code`）；若 04 的汇总口径认为“旧指纹”的判定还需比对别的字段，以 `summaryFingerprint` 原样透传为准。
- 导出目前只写 xlsx（校验侧车留在工作台内部目录）；如果 09 希望导出目录也带 `.verify.json`，属于契约扩展，需要另行确认。
- 任务表纯内存、单进程串行；同一工程被多个工作台进程同时写不是本模块的并发范围。
