# 04 简略表（独占）

本目录归任务 04 所有：只读读取简略表、生成 `SummaryView`/指纹，以及登记真实产物供 `openFile` 使用。
对外入口为本目录 `index.ts`，由 09 装配；不要改 01 的公共契约、传输或页面，完整边界见 `docs/workbench/AGENT_CONTRACT.md`。

本模块**只读适配，不计算、不修复、不写回**。它把工程里已有的负荷汇总工作簿变成 `SummaryView`，绝不生成替代数据，也不改原 Excel。

## 公开入口

```ts
import {
  createSummaryService,
  readSummaryView,
  SUMMARY_WORKBOOK_RELATIVE_PATH,
  SUMMARY_OVERVIEW_SHEET_NAME,
  SUMMARY_HOURLY_SHEET_NAME,
} from './core/summary/index.js'

const summary = createSummaryService({
  getProject: async (projectId) => projectStore.get(projectId), // 02 的记录或 null
  registerFile: (input) => getInstalledWorkbenchHost(ctx)?.registerFile(input), // 可信宿主侧可选回调
  onRegisterError: (error) => logger.warn(error),               // 可选诊断
})

const view = await summary.getSummary(projectId) // SummaryView
const view2 = await readSummaryView(projectId, sameOptions) // 一次性便捷入口，等价于 createSummaryService(options).getSummary(projectId)
```

- 默认相对路径 `04_交付/负荷汇总.xlsx`、默认工作表 `逐间汇总`，集中在 `summary-table.ts` 的常量与 `SummaryServiceOptions`；可用 `summaryRelativePath` / `overviewSheetName` 覆盖，不在代码里写死工程绝对路径。
- 同时导出纯函数 `parseSummaryWorkbook(bytes, source, options?)`、`fingerprintSummaryWorkbook(bytes)`，以及类型 `SummaryService`、`SummaryServiceOptions`、`ParseSummaryOptions`、`SummaryColumnSpec` 等。
- 自动测试与真实样本见 `tests/workbench/04-summary.test.mjs` 和 `tests/workbench/fixtures/04/`；本模块不引入第三方依赖（自行解析 ZIP/XML/xlsx 的最小只读子集）。

## 状态与错误

| `SummaryView.status` | 何时 | 带什么 |
| --- | --- | --- |
| `ready` | 汇总文件是有效 xlsx、`逐间汇总` 结构/表头/数据全部通过 | `columns`、`rows`、`totals`、`fingerprint`、`source` |
| `missing` | 工程目录或汇总文件不存在（含 `04_交付` 尚不存在） | `reason`（可读中文，不泄露引擎堆栈） |
| `invalid` | 文件存在但不是可读 xlsx、不是普通文件、结构/单位/表头/数据不合法、路径逃出工程目录等 | `reason` + `source`，**绝不返回空表或部分表** |

- `missing`/`invalid` 不会调用 `registerFile`；`ready` 才登记。
- 服务入口仅在调用方配置无效时同步抛错（`INVALID_INPUT`）；`getSummary('')` 等无效工程 id 也拒绝为 `INVALID_INPUT`；未知工程 `PROJECT_NOT_FOUND`；工程记录缺可用绝对目录为 `STORAGE_CORRUPT`。这些沿用 `contracts` 的 `WorkbenchError`，不吞掉 02 的 `PROJECT_NOT_FOUND`。
- 文件读取/解析失败一律转为 `invalid`（带原因与 `source`），不抛到 RPC，也不会变成空表。

## 列口径（来自真实 `逐间汇总` 表头）

| 顺序 | 稳定 key | 中文显示名 | 单位 | kind | 小数位 | `totals` 合计列 | 源表依据 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `roomCode` | 编号 | — | text | — | 否 | A 列「编号」；同时用作唯一 `roomId` |
| 2 | `roomName` | 房间 | — | text | — | 否 | B 列「房间」 |
| 3 | `area` | 面积 | m² | number | 1 | **是** | C 列「面积 m²」 |
| 4 | `summerPeakLoad` | 夏季峰值 | W | number | 0 | **是** | D 列「夏季峰值 W」 |
| 5 | `coolingIndex` | 冷指标 | W/m² | number | 1 | 否 | E 列「冷指标 W/m²」 |
| 6 | `winterHeatingLoad` | 冬季热负荷 | W | number | 0 | **是** | F 列「冬季热负荷 W」 |
| 7 | `heatingIndex` | 热指标 | W/m² | number | 1 | 否 | G 列「热指标 W/m²」 |
| 8 | `remark` | 备注 | — | text | — | 否 | H 列「备注」 |

- 列顺序严格等于源表 A:H；每行 `values` 的 key 与 `columns` 一一对应，文本列为 `string | null`，数值列为 `number | null`。
- 单位与小数位**只做标注，不做换算或舍入**：`W` 不会偷偷当 `kW`，`m²` 不换算；源单元格的数值原样保留。
- 冷指标（`coolingIndex`）与热指标（`heatingIndex`）按源表是强度值（W/m²），不是可加的合计列，`totals:false`。
- `roomId = roomCode.trim()`（编号在整表内必须唯一，否则 `invalid` 并指出重复编号与行号）；`label = "${roomCode} ${roomName}"`（两者都先 trim 并归一内部空白）。房间名称为空是 `invalid`（缺少必要字段），不会编造名称。
- `null` 与 `0` 严格区分：源单元格为空/缺失保留 `null`，只有明确的数值 0 才是 0。字符串首尾空白归一，内部空白保留。

### 表头、合计行与边界

- 在 `逐间汇总` 工作表中，从第 1 行起最多 20 行内寻找表头；标题行/空行允许在前。表头必须**恰好**匹配全部 8 个列标签（含单位后缀），缺列、多出未识别列、单位改名（例如「夏季峰值 kW」）都是 `invalid` 并给出可读原因。表头与数据按实际单元格值匹配，不依赖列字母。
- 完全空白的行跳过。数据行按列逐格校验：数值列允许空单元格（`null`）或数值；文本/错误值（如 `#N/A`）即 `invalid`；编号或房间名缺失即 `invalid`；错误信息带源表实际行号。
- 合计行：`编号` 或 `房间` 的归一文本为 `合计` 或 `总计` 的行不从普通 `rows` 返回，而作为唯一的 `totals`（列字段形状与行 `values` 相同）。没有合计行时 `totals = null`；出现多个合计行是 `invalid`（不猜用哪个）。
- **`rows` 不包含合计行**，客户端无需也不能自行把行相加；没有合计就不编造。
- 公式单元格只读工作簿保存的缓存值（`<v>`），不执行公式；不处理 `.xls`、加密/密码工作簿，也不读取 `全楼逐时` 等其它工作表（它们不进入 `SummaryView`）。

## 指纹与刷新

- `fingerprint = "sha256:" + SHA-256(汇总工作簿原始字节的十六进制小写)`，是不透明版本摘要。它只覆盖**汇总 xlsx 文件内容字节**；`mtime`、文件名、工程目录不参与（同字节仅改 `mtime` 指纹不变）。重新生成汇总后字节必变，指纹随之变；新指纹不依赖自增计数或 `mtime` 精度。
- 每次 `getSummary` 都重新打开并读取当前文件（**没有旧成功缓存**）；源文件改变后下一次读取得到新 `rows`/`totals`/`fingerprint`，文件被删则变 `missing`。调用方若需缓存，必须把 `fingerprint` 当失效键。
- `source = { file: 汇总文件绝对路径, modifiedAt: 文件 mtime 的 ISO-8601 UTC 字符串 }`；`ready` 与 `invalid` 都会带上它，便于界面标明读的是哪个文件、何时改写。

## 与 `openFile` 的衔接（09/05 接线）

- 读取到 `ready` 后，模块通过可信宿主侧传入的 `registerFile({ projectId, path, label })` 登记源工作簿：`path` 是解析后的真实绝对路径，`label` 默认 `负荷汇总.xlsx`（配置路径的 basename）。这正对应 01 `WorkbenchFileRegistry.register` 的输入；`registerFile` 回调**只能由 09 在 Host 侧装配**，浏览器不能调用、也拿不到它。
- 登记失败（同步抛错、Promise 拒绝、登记簿已 dispose 等）只交 `onRegisterError`（该诊断回调自身抛错也会被吞掉），**不把已成功读取的 `ready` 变 `invalid`**。未知工程/缺文件/非法文件不登记。
- 默认不提供 `registerFile` 时纯读取照常工作；09 若暂不接登记，应保证 `getSummary` 的 ready 结果与后续 `openFile` 的 `FILE_NOT_REGISTERED` 按各自状态处理（本模块不改变登记簿，不绕过 `openFile` 路径校验）。05 等其它读取路径同样应在确认产物仍 `current` 且校验通过后重新登记；该策略由 09/05 的读取路径决定。

## 安全与路径

- 工程目录只从 02 的 `getProject` 记录取得；不扫描磁盘、不按名称猜工程根目录。
- 配置的相对路径必须是普通相对路径：拒绝绝对路径、盘符、UNC、`..` 段、NUL、空路径；服务创建/选项解析时即报 `INVALID_INPUT`。
- 每次读取先解析工程目录与候选文件的 `realpath`，候选真实路径必须严格位于工程真实目录内；候选是目录、符号链接/目录联接逃出工程目录都返回 `invalid`，不读外部文件也不登记。
- 汇总文件超过 64 MiB 拒绝读取；ZIP 仅支持 stored/deflate，拒绝加密、分卷、ZIP64、重复条目，单条目解压上限 64 MiB 并校验大小与 CRC。XML 只按内建实体/数字字符引用解码文本，不加载外部实体、不联网、不执行宏/公式；这些限制只影响异常或恶意文件，正常汇总表远小于上限。

## 真实样本核对（只读，不修改原文件）

核对对象：`E:\yingyong\dsh-work\北京5层办公\04_交付\负荷汇总.xlsx`（实际只读检查；测试仅使用 `tests/workbench/fixtures/04/北京5层办公-负荷汇总.xlsx` 的自包含原样副本与临时目录，不写真实工程）。原表 SHA-256：`287899e0714a9ebde5e9ac3ff16a0a59264740e0265321e26a43cf30ce614db5`。

- `逐间汇总` 共 **27 个房间行**（`1F-01 大堂` 至 `5F-27 会议室`），A:H 与上表完全一致；面积、冷/热指标带 1 位小数，夏季/冬季负荷为 0 位小数。`备注` H 列 **27 行全部为空 → `remark: null`**；`热指标` G 列 **全为 0**（`heatingIndex: 0`）而冬季热负荷 F 列全部 > 0——这是源工作簿现状，本模块**不纠正**，界面/交接应留意该源列口径问题。
- 该 `逐间汇总` 表**没有合计行** → 适配器 `totals: null`，不为界面补算。源工作簿另有 `全楼逐时` 等表，其页脚含「各间峰值之和 494940 W」「全楼合成峰值 476745 W」「峰值时刻 22:00」「峰顶错开差 18195 W (3.7%)」等汇总指标（各间峰值取未舍入值相加，可能与按显示值相加相差约 1 W）。这些属于 `全楼逐时` 的统计，不是 `逐间汇总` 的列尾合计，本模块**不把它们塞进 `totals`**；若界面需要展示全楼统计，应由后续读取 `全楼逐时` 的任务/适配器按各自契约处理，不能由前端重算或混入口径。
- 源 `逐间汇总` 首行示例：`1F-01 大堂` → `{ roomCode:'1F-01', roomName:'大堂', area:360, summerPeakLoad:24931, coolingIndex:69.3, winterHeatingLoad:15806, heatingIndex:0, remark:null }`。指纹（原始字节 SHA-256）：`sha256:287899e0714a9ebde5e9ac3ff16a0a59264740e0265321e26a43cf30ce614db5`。
- **未获确认真实工程的部分**：除这个 5 层办公样本外，没有更多真实工程样本可核对；不同工程/旧版本若表名、8 列表头或单位不同，会按 `invalid` 报可读原因（不猜测、不换算）。`全楼逐时` 未纳入 `SummaryView`，属后续专项读取范围。未在完整 09 页面里做端到端联调；本目录只验证了模块 API、真实样本解析、登记簿可登记/可打开与临时目录边界测试。

## 开发与测试

- TypeScript strict，`tsconfig.workbench.json`；构建到 `dist/workbench/esm/core/summary/`（已随仓库 `dist/workbench` 一起提交）。
- 测试命令（本机 Node 22 路径按实际环境替换；不要用 `npm`，本项目用内置 node:test）：

  ```powershell
  node --test tests/workbench/04-summary.test.mjs
  ```

  测试当前 **40/40 通过**（真实样本正常读取、列/单位/小数位、null 与 0、源合计行/无合计、共享字符串/富文本/保留空白/stored ZIP/公式缓存、12 类结构坏数据、损坏/空/目录/非 xlsx、missing/未知工程/坏记录、选项校验与自定义路径表名、源变后新指纹不返回旧缓存、mtime 不影响指纹、登记同步/异步/登记簿失效失败不影响 ready、目录联接逃逸路径拒绝、便捷入口）。夹具全部位于 `tests/workbench/fixtures/04/` 与临时目录，绝不写用户工程。
