# 05 按房间出计算书（独占）

本目录归任务 05 所有：**房间计算书生成任务、逐房状态判定、导出与成功文件登记**的宿主侧实现。
对外入口是本目录 [`index.ts`](./index.ts)，由 09 装配；本模块不写前端、不重算负荷、不改模板和技能口径、不读汇总读取与工程库的内部实现（只通过注入的 `getProject` / `getSummary` 取数据）。口径评估（`warnings[]` / `needsReview`）只把实际生效的假设与生成器告警透出给调用方，**不改输入、不补默认值、不改变 verify 结论**。

- 职责边界与契约：`docs/workbench/AGENT_CONTRACT.md`、`src/workbench/contracts/types.ts` 的 `getRoomSheetStates` / `startRoomSheets` / `getRoomSheetJob` / `exportRoomSheets` 相关类型。
- 不自带任何“内置样本”：所有 `current` 都必须来自磁盘上真实产物 + 校验通过来源记录，再逐次核对大小与 sha256。

## 对外 API

`createRoomSheetsService(deps)` 返回一个自身可枚举的普通对象 `RoomSheetService`：

| 方法 | 说明 |
| --- | --- |
| `getRoomSheetStates(projectId, roomIds, summaryFingerprint)` | 只读；返回顺序与去重后的 `roomIds` 一一对应，每项 `{ roomId, state, filePath?, reason? }`；`state === 'current'` 的项另带追加字段 `{ warnings[], needsReview }`（见「口径告警与 needsReview」），其余状态不带。不调用生成器。 |
| `startRoomSheets({ projectId, roomIds, summaryFingerprint })` | 校验后立即返回 `{ jobId }` 并把任务入队后台执行；入队前完成工程/指纹/房间归属校验，非法输入直接拒绝。 |
| `getRoomSheetJob(jobId)` | 返回 `SheetJob`：`status` 为 `running / completed / completed_with_errors / failed`，`items[]` 逐间 `queued / running / succeeded / failed`（成功带 `filePath` 与口径评估 `warnings[]` / `needsReview`，失败带 `message`）。任务表仅在内存中。 |
| `exportRoomSheets({ jobId, roomIds?, destinationDirectory })` | 导出该任务里“仍为 current”的成功房间的实际产物到绝对路径目录；`roomIds` 省略=全部成功房间，给出=取交集（保持任务内顺序）。返回 `{ jobId, directory, files:[{roomId,roomLabel,filePath,warnings,needsReview}] }`，只列本次真实写出的文件；每个文件都带口径评估。 |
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

## 口径告警与 needsReview（追加字段，向后兼容）

`verify_detail.py` 通过（`verification.passed === true`、`totalFails === 0`）只说明**公式、表结构和内部一致性**通过，**不说明房间输入的计算口径在业务上已经确认**。05 在生成每间房时额外做一份口径评估，结果以追加字段 `warnings[]` 与 `needsReview` 暴露：

| 出口 | 带口径评估的时机 |
| --- | --- |
| `getRoomSheetJob(jobId).items[]` | `status === 'succeeded'` 的项（本次生成或复用 current 记录）；`queued / running / failed` 不带 |
| `getRoomSheetStates(...)` | 仅 `state === 'current'` 的项；`stale / needs_generation / unavailable` 不带 |
| `exportRoomSheets(...).files[]` | 每个真实导出的文件都带 |
| 来源记录 `records/<roomKey>.json` | 新记录落盘 `warnings[]` + `needsReview`；旧记录没有这两个字段，仍按原样可读、不改写 |

- 形状：`RoomSheetWarning = { code: string, source: 'input' | 'generator' | 'record', message: string, evidence?: string }`；`needsReview === warnings.length > 0`（由 warnings 派生，生成记录里同理）。`message` 写清「实际采用什么值、当前结果受什么影响、请谁确认」；`evidence` 保留输入位置或生成器原文。
- 口径评估**不是公式失败**：不写入 `verification`、不计入 `totalFails`、不改变任务成败（`succeeded` 与 `completed` 照旧）与房间 `current` 判定；`checks` 仍是 verify 的检查项数。`warnings: []` 且 `needsReview: false` 才表示 05 前置检查与生成器 stdout 都没有提出需要确认的口径事项；`needsReview: true` 的结果不能对外称「无保留通过」。
- **旧记录兼容**：`warnings` 字段缺失的旧记录仍判 `current`；读取时临时派生一条 `record.legacy_unassessed`（`source: 'record'`）并置 `needsReview: true`，消息说明旧版 05 没有保存口径评估、verify 通过不等于口径确认、建议重新生成（不改输入）。不会回写旧记录；旧记录在 job 复用、状态读取、导出里同样带这条派生告警。
- 05 只读 `raw` 做检查并透传生成器告警：**不修改房间 JSON、不补默认值、不自动把 n0=0.8 改成 0.35、不自动把 twn 改成 ac_temp_C、不编造净高或朝向**；生成仍原样调用已安装技能。

### 05 自己的前置检查（只警告，不改数）

`ROOM_SHEET_WARNING_CODES` 从入口导出稳定码表（改字面量视为接口变更）：

| code | 触发条件（只读 raw） | 实际生效口径 / 影响 / 请谁确认 |
| --- | --- | --- |
| `input.use_hours.missing` | 未写 `use_hours`（缺失 / null / 空白） | 实际按 **24 小时全开**：人员/照明/设备逐时冷负荷系数取 GB 50736 表 H.0.5 第 24 行（各 1.00），不折叠列；峰值与冷指标是全天连续使用的结果，不是真实使用时段的结果。请设计人补 `use_hours`（单一连续区间，如 `"8:00-18:00"`）。 |
| `input.legacy_hourly_fields.ignored` | `people.clq`、`light.X`、`equip.X` 任一存在且非空 | 已安装 room-load-detail 1.7.1 不再读取这些旧逐时字段；实际系数改由 `use_hours` 与表 H.0.5 决定（无 `use_hours` 时按 24h 全开）。若旧字段承载设计人期望的作息或逐时曲线，当前结果的逐时分布不会体现。请设计人确认并改用 `use_hours` 或删旧字段后重新生成。`evidence` 列出出现的字段。 |
| `input.lighting.n0_mismatch` | `light.scheme === 3` 且 `light.n0` 与当前技能推荐值 0.35 相差 > 1e-9 | 生成器仍按输入 n0（例如 0.8）计算，照明散热与照明冷负荷与 n0 成正比（消息给出倍数 n0/0.35），会抬高夏季峰值与冷指标。请设计人确认灯罩做法并给与做法一致的 n0（当前技能 SKILL.md 写明默认 0.35、不要写 0.8）。 |
| `input.room_height.missing` | `room.height` 与 `winter.height` 都不存在正数 | 冬季房高附加按 0 计；换气体积按 `房间面积 × 3.3 m` 估算（消息带面积算式）。净高 > 4 m 时本应计 2(H−4)% 房高附加，当前未计；冬季渗透/换气量也随估算值偏差。请设计人补设计净高（m）。 |
| `input.wall_orientation.inferred` | `envelope.wall[]` 中 `F > 0` 且未写 `orient` 的项 | 生成器按「窗在哪面墙、墙就是那个朝向」用各朝向窗面积占比分配外墙（实际分配的朝向与面积可在同码告警的 `evidence` 里看「生成器原文」）。朝向影响外墙逐时传热/日射与冬季朝向修正；请设计人核对窗墙对应关系并为每项 `wall` 写 `orient`。 |
| `input.winter.twn_caliber` | 城市气象库该城市 `winter.ac_temp_C` 存在、raw `winter.twn` 为数值且与 `ac_temp_C` 相差 > 1e-9 | 生成器仍按输入 twn 计算；技能口径要求冬季 t_w 用**冬季空调室外计算温度**（`ac_temp_C`）。若 twn 恰等于 `heating_temp_C`，消息会点明它与供暖室外计算温度相同，并说明相对空调口径偏高/偏低。请设计人确认室外温度口径并修 JSON；05 不会自动改成 `ac_temp_C`。 |

`lookupCityWinterTemps(cityDatabaseFile, city)` 从真实城市气象库只读查询（城市名去首尾空白与末尾「市」，读 `cities[].name` → `winter.ac_temp_C`、`winter.heating_temp_C`）；文件不可读、JSON 损坏、城市查不到时返回 `null` 并**静默跳过** twn 比对（不阻断生成，只是少一条提示）。

### 生成器告警的采集

`precheckRoomInput(raw, { cityTemps })`、`collectRoomSheetWarnings({ raw, stdout, cityTemps })`、`parseGeneratorWarningLines(stdout)`、`classifyGeneratorWarning(text)`、`mergeGeneratorWarnings(warnings, stdout)`、`reviewInfoFromWarnings(warnings)`、`reviewInfoFromRecord(record)` 均由 `index.ts` 导出，供 09 诊断/单测复用。

- 05 解析 fill 的 stdout：去掉可选 BOM 后逐行匹配 `^\s*!\s+…\s*$`（生成器 `warn()` 打的前缀 `!`）。stderr 不解析为告警。
- 与前置检查**同码**的两类生成器告警（`未给净高…` → `input.room_height.missing`；`外墙没有写朝向…` → `input.wall_orientation.inferred`）不重复追加条目，只把原文以 `生成器原文：<原文>` 追加进该条的 `evidence`（用 `｜` 分隔）；若前置检查没有产出同码条（防御），则按 `source: 'generator'` 追加。
- 其余可识别的原文各自成 `source: 'generator'` 的告警（同一原文只收一次）：
  - `generator.fresh_enthalpy.recomputed`：`h_w 用 JSON 给的…重算` —— JSON 自带的新风焓值与引擎按温湿度重算的不同，实际按重算值，输入焓值被忽略；请设计人确认室外温湿度与 h_w 取值口径。
  - `generator.infiltration_params_merged`：冬季冷风渗透的呈现口径 —— 多窗合并时合计 Q 写入参数表 D52(Q)/C59，逐项参数格 `l1/a1/b/ΔCf` 等留空；公式与数值已过 verify，仅提示审阅人不要误读为漏填。
  - `generator.unclassified`：不认识的 `!` 行一律保留（原文在 `evidence`），提示尚待核对。生成器日后针对其它输入打印新的告警种类，也会出现在 `warnings` 中，不会被静默丢掉。

### 真实带警告记录示例（1F-01 大堂，原始输入 + 已装 1.7.1）

实际调用已装技能生成 `tests/workbench/fixtures/05/rooms-real.json` 的 `1F-01`（临时工程副本）所得：`job.status === "completed"`，该 job item 为 `roomId:"1F-01", roomLabel:"大堂", status:"succeeded", needsReview:true, warnings.length === 8`；记录的 `verification` 为 `{ tool:"verify_detail.py", passed:true, exitCode:0, totalFails:0, checks:43 }`。即**公式检查通过**与**口径待确认**同时成立。8 条警告按序为：

| # | code | source | 要点 |
| --- | --- | --- | --- |
| 0 | `input.use_hours.missing` | input | 实际 24h 全开，H.0.5 第 24 行系数全为 1.00，不折叠列；请设计人补 `use_hours` |
| 1 | `input.legacy_hourly_fields.ignored` | input | `people.clq, light.X, equip.X` 存在但 1.7.1 已不读取；实际口径同上条 |
| 2 | `input.lighting.n0_mismatch` | input | scheme=3 且 n0=0.8，偏离推荐 0.35；仍按 0.8 算，照明冷负荷约为推荐口径的 2.286 倍 |
| 3 | `input.room_height.missing` | input | 冬季房高附加按 0、换气体积按 `360 m² × 3.3 m = 1188 m³` 估算（evidence 含生成器原文） |
| 4 | `input.wall_orientation.inferred` | input | 1 项 `wall`（F=116 m²）缺 orient；生成器原文：东 18.0 m²、南 80.0 m²、西 18.0 m² |
| 5 | `input.winter.twn_caliber` | input | 输入 `winter.twn=-7.6` 等于 `heating_temp_C`；技能口径要求用空调室外计算温度 `ac_temp_C=-9.9`；仍按输入算 |
| 6 | `generator.fresh_enthalpy.recomputed` | generator | JSON 的 h_w=89.0 kJ/kg 与按 33.5℃、18.91 g/kg 重算的 82.2 差 6.8，实际用重算值，输入焓值被忽略 |
| 7 | `generator.infiltration_params_merged` | generator | 冷风渗透 1 项合计 5633 W 写参数表 D52(Q)/C59，逐项参数格留空；verify 已通过，非漏填 |

记录中的两条示例（其余 6 条结构相同，`message` 全文见 `warnings.ts`）：

```json
{
  "code": "input.lighting.n0_mismatch",
  "source": "input",
  "message": "照明 light.scheme=3（暗装吊顶玻璃罩）且 light.n0=0.8，偏离已安装 room-load-detail 1.7.1 的推荐值 0.35（其 SKILL.md 写明 n0 默认 0.35、不要写 0.8）。生成器仍按输入 n0=0.8 计算；……请设计人确认灯罩做法并给出与做法一致的 n0（若为玻璃罩默认做法应为 0.35）；05 不会自动把 0.8 改成 0.35。",
  "evidence": "room.light.scheme=3, room.light.n0=0.8"
}
```

```json
{
  "code": "generator.fresh_enthalpy.recomputed",
  "source": "generator",
  "message": "生成器复核新风焓：房间 JSON 自带的 h_w 与按温度、含湿量重算的值不同，实际新风负荷按重算值计算，JSON 给出的焓值被忽略（原文：h_w 用 JSON 给的 89.0 kJ/kg 与按「33.5℃、含湿量 18.91 g/kg」重算的 82.2 差 6.8，已按温度+湿度重算（湿度变了它会跟着变））。焓差直接改变新风显热/潜热或冬季新风热负荷；请设计人确认室外温湿度与所填 h_w 的取值口径。",
  "evidence": "h_w 用 JSON 给的 89.0 kJ/kg 与按「33.5℃、含湿量 18.91 g/kg」重算的 82.2 差 6.8，已按温度+湿度重算（湿度变了它会跟着变）"
}
```

（上段 `message` 的「……」仅为 README 节选缩写；记录里的 `message` 是完整一句。）`needsReview:true` 时前端/09 不能把它展示成「无保留通过」：应同时展示 verify 通过（公式与结构）与口径待确认（`warnings[]`），由设计人确认参数后改 JSON 再重新生成。`2F-05` 的同类真实记录同样含这 8 类警告（同序、同文案；twn 也是 `-7.6℃`，与 `heating_temp_C` 相同、与 `ac_temp_C=-9.9℃` 不同，生成器仍按输入算）。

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

### 仓库内技能副本与已安装版本（1.7.1）

05 运行时默认读 `<home>/skills/room-load-detail`（本机安装的插件技能，`.ntfhjs-installed.json` 记 `plugin: dsh-ntfhjs, version: 1.7.1`），**不读**仓库里 `src/ntfhjs/skills/room-load-detail`；后者是随插件发布打包的源副本，供离线安装/审阅。本分支原带的该副本停留在 v1.5.x（`fill_room_detail.py` 89838 B、模板 44470 B，且没有 `h05_coeff_tables.json`），与已装 1.7.1 的算法口径已有实质差异，本次已与已装 1.7.1 的源同步（只改仓库副本，未改已安装技能）：

| 文件 | 仓库副本 = 已装技能（SHA-256 前 16 位） | 口径要点 |
| --- | --- | --- |
| `assets/房间负荷计算明细_模板v7.xlsx` | `0400276E2CE6D083`（45497 B） | 1.7.1 新版模板 |
| `tools/fill_room_detail.py` | `B4C9B823207803A4`（94399 B） | 室内热源逐时系数改由 GB 50736 表 H.0.5-1/-2/-3 给出（`use_hours` 小时数选行；未写/24h 取第 24 行），`people.clq` / `light.X` / `equip.X` 不再参与计算；`food.X` 仍可写；`use_hours` 须为单一连续区间（可跨夜）；新风 `h_w` 被按温湿度重算；写出告警到 stdout `!` 行；侧车 `results.interior_coefficients`、`meta.interior_coeff_source/working_hours` |
| `tools/verify_detail.py` | `4635CFEB63DF4757`（9985 B） | 1.7.1 版（与已装一致） |
| `tools/h05_coeff_tables.json` | `B26829F171AB3C6C`（22660 B） | **新增依赖**：H.0.5-1/-2/-3 系数表，fill 启动时读取 |
| `SKILL.md` | 与插件源一致 `247946B39B80C9B9`（21334 B）；与**已装**版字节不同 | 仓库/插件源保留 `{GB}` `{TPL}` `{DATA}` `{WORK}` `{PY}` `{SKILLS}` 占位符，安装时展开为实际路径（已装版 21652 B）；逐行核对仅占位符差异，无口径差异 |
| `examples/room-ac01.json` | `17F310B884971CD8`（1019 B） | 未变 |

来源核实：DSH 桌面 profile 的 `dependencies.dsh-ntfhjs` 为 `link:C:/Users/zhens/.dsh/plugin-src/dsh-ntfhjs`（即正在运行的插件本体），其 `package.json` `version: 1.7.1`，`src/ntfhjs/skills/room-load-detail` 下模板/fill/verify/h05/example 与 `<home>/skills/room-load-detail` 的 SHA-256 全部一致。说明：这个被 link 的源码树 HEAD 是 `07fe2dd`（v1.7.0），1.7.1 的改动（模板/fill/SKILL 等，其中 room-load-detail 的算法与模板即上表内容）在该树里是**未提交工作树改动**；git 历史里没有 1.7.1 提交。本次以「运行中的 link 源 + 安装清单版本 + 算法文件散列一致」作为 1.7.1 基线，不自己改版本号或算法；若后续要出正式发行，需要维护者把 1.7.1 的改动提交/打 tag 后再以仓库为唯一发布源。其它技能的副本（book/input-tables 等）不在本任务范围，未改。

调用入参（每间房各起一次角色，互不共享暂存）：

```
<PY> fill_room_detail.py --rooms <暂存>/rooms.json --out <暂存>/out --project <工程名>
                          --city-db <城市气象库.json> --param-db <规范参数库.json> --template <模板.xlsx>
<PY> verify_detail.py --dir <暂存>/out --json <暂存>/verify-report.json --quiet
```

- `--rooms` 里只放**这一间房**的原始参数对象（单元素数组），即一次只为所选那一间产出，不会“全项目生成后挑一份冒充”。
- `--project` 取工程记录 `name`（生成器用于标题文字，不参与寻址）。
- 子进程 `cwd` 为工程目录，`env` 继承并强制 `PYTHONIOENCODING=utf-8`、`PYTHONUTF8=1`、`PYTHONDONTWRITEBYTECODE=1`；直接 `spawn`（不经 shell，Windows `windowsHide:true`），stdout/stderr 各只保留末尾 64 KiB。fill 与 verify 各自单次超时 `timeoutMs`（默认 180000ms）；超时或中止用 `child.kill('SIGKILL')` 结束直接子进程，**不会**枚举并结束它可能派生的孙进程（未用 `taskkill /T /F`，这是已知边界）。
- 成功判定：fill 退出码 0、暂存 `out` 里**恰好一个** `*.xlsx`（忽略 `~$` 锁文件）且非空、存在同名 `*.verify.json` 侧车且非空 → 再跑 verify_detail：退出码 0、报告 JSON 的 `total_fails === 0`、`files.length === 1`、`files[0].code === 房间编号`、`fails` 为空、`checks` 为非负整数 → 才标成功。这判定只看 verify（公式/表结构/内部一致性）；输入口径是否仍需确认另由 `warnings[]` / `needsReview` 表达，不影响这里的成功判定与 `totalFails`。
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
- 来源记录（`RoomSheetRecord`，`schema: "ntfhjs-workbench.room-sheet-record/1"`）字段：`projectId, roomId, roomLabel, roomCode, summaryFingerprint, inputRelPath（相对工程目录的 POSIX 路径）, inputSha256（键排序规范化后的单房输入 JSON 的 sha256）, artifactRelPath, sidecarRelPath（均相对工程目录）, artifactBytes, artifactSha256, sidecarSha256, generator{tool:'fill_room_detail.py', sha256（脚本内容 sha256）}, verification{tool:'verify_detail.py', passed:true, exitCode:0, totalFails:0, checks（非负整数）}, createdAt`；追加字段 `warnings?: RoomSheetWarning[]`、`needsReview?: boolean`（新记录必写；旧记录缺失也合法，读取时按「旧记录未评估」派生一条 record 告警，见前文）。`getRoomSheetStates` 每次都会重读记录并对两文件做 `lstat`（须为普通文件，符号链接不算）+ 大小 + 散列核对，不靠文件名相同就认；构建目录名里带的指纹/产物散列前缀只是防撞命名，不作为信任依据。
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
node --test tests/workbench/05-room-sheets.test.mjs        # 20 个用例：替身工具链，永远运行
node --test tests/workbench/05-room-sheets-real.test.mjs   # 2 个用例：真实工具链两间房端到端 + 口径候选值防回归（约 9 秒）；缺 Python/技能时自动 skip
node --test tests/workbench/05-room-sheets-real-27.test.mjs # 1 个用例：真实已装技能复跑样例 27 间（约 42 秒）；缺工具链时自动 skip
node --test tests/workbench/*.test.mjs                     # 全量（其他任务的测试按各自约定可能 skip，例如缺 Python 包）
```

- `tests/workbench/fixtures/05/`：`rooms-real.json`（两间真实房：`1F-01 大堂`、`2F-05 办公B`）与对它们**真实运行**已装 `fill_room_detail.py` / `verify_detail.py` 得到的 xlsx 与 `.verify.json` 快照。替身测试用它们做字节级“真实产物替身”；真实链路测试则现场调用技能。
- `tests/workbench/fixtures/05/rooms-27.json` 是真实样例工程 `03_负荷/rooms2.json` 的 27 间**原始输入**快照（未补 use_hours、n0、净高、朝向、twn）。`05-room-sheets-real-27.test.mjs` 在临时工程副本里用已装 1.7.1 逐间 fill+verify，校验 27/27 生成成功、`passed=true`、`totalFails=0`、`checks>=43`，并断言 27 间都带 `needsReview=true` 与相应口径告警；不写用户工程原件。
- 真实链路测试实测（本机，已装 `room-load-detail` 1.7.1）：两间房依次 fill+verify 通过后状态为 `current`（`needsReview=true`），导出后把导出件与内部侧车副本用真实 `verify_detail.py` 独立复核 `total_fails=0`，重启新实例后恢复 `current` 且带同样的 warnings。
- **真实生成数值（原始 `rooms2.json` 在新版引擎下的复算值，不是已确认的设计结果）**：`1F-01` 夏季峰值 41912.6 W / 15:00 / 冷指标 116.4 W/m²、冬季热负荷 20801.7 W（热指标 57.8）；`2F-05` 夏季峰值 14295.6 W / 14:00 / 冷指标 158.8 W/m²、冬季热负荷 2951.5 W（热指标 32.8）。这两间原始输入都没有 `use_hours`、灯罩 n0 写的 0.8、缺净高与外墙朝向、冬季 twn=-7.6；上面数字只是「按当前已装 1.7.1 原样计算」的结果，**不能当作最终确认值**，需设计人确认口径后再定（见「口径告警与 needsReview」）。
- 旧/新差异事实（27 间样例）：`04_交付/负荷汇总.xlsx` 由旧版生成器产出，其中 `1F-01` 旧冷负荷 **24931 W**、旧冷指标 **69.3 W/m²**（旧 README 写的 24931.5 W / 89.0 是错的）；旧汇总 27 间夏季合计 **494939 W**，新引擎对同一原始输入合计 **507493 W**（**+2.54%**）；冬季合计旧 **90131 W** → 新 **142420 W**（**+58.0%**）。单间夏季变化 **−13.2%～+68.1%**、冬季 **+31.6%～+174.9%**。旧汇总来自旧生成器，**不是当前引擎的金标准**；新值也只是未确认口径下的复算值，**不宣称已获最终确认**。工作台不负责改写 04 的汇总，是否由 04 重新汇总由 09 决定。
- 口径防回归（真实测试 `05-room-sheets-real.test.mjs` 的第二个用例，只在临时副本改输入，不改夹具/样例）：原始输入 `1F-01` 41912.611 W / `2F-05` 14295.640 W，均 24h 全开、不折叠。① 只在临时副本补 `use_hours`（1F-01 `"8:00-20:00"`、2F-05 `"8:00-18:00"`）→ 41024.880 W（折叠 12 列）/ 14011.322 W（折叠 14 列），冬季不变（20801.713 / 2951.508）。② 再在临时副本把 `light.n0` 改为 0.35 → 38886.480 W / 108.0180 W/m²（比原始输入峰值降 7.22%）与 13628.192 W / 151.4240 W/m²（降 4.67%），冬季仍不变。这些候选值只用于回归，不是生产默认值，05 不会替设计人改数。

## 已知边界与留给 09 的接线点

- 本任务只交宿主侧服务与测试；**没有接入真实后端装配**（`src/workbench/host/integration.ts` 仍返回 `null`，由 09 装配），没有 GUI 端到端。
- 04 的 `SummaryView` 若 roomId 不是房间参数 `code`，需 09 注入 `resolveRoomCode`（默认假定 roomId 即 `code`）；若 04 的汇总口径认为“旧指纹”的判定还需比对别的字段，以 `summaryFingerprint` 原样透传为准。
- 导出目前只写 xlsx（校验侧车留在工作台内部目录）；如果 09 希望导出目录也带 `.verify.json`，属于契约扩展，需要另行确认。
- 任务表纯内存、单进程串行；同一工程被多个工作台进程同时写不是本模块的并发范围。
