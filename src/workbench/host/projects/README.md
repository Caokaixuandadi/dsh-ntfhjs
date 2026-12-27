# 02 项目库（独占）

本目录归任务 02 所有：多项目登记、宿主目录绑定与持久化、`ProjectRecord` 读写等。
对外入口为本目录 `index.ts`，由 09 合成到 `WorkbenchDataBackend`。
不要修改 `contracts/`、`client/`、`mock/` 或 01 的 Host 桥；完整边界见 `docs/workbench/AGENT_CONTRACT.md`。

## 用法（供 09 集成）

```ts
import { createProjectLibrary, type ProjectLibraryOptions } from './projects/index.js'

const library = createProjectLibrary({
  // 可选：默认按 DSH_HOME（或 ~/.dsh）/<ntfhjs>/workbench 推导；index.js 的 config.dataDir 可这样传入：
  pluginDataDir: config?.dataDir, // 工作台数据落在 <pluginDataDir>/workbench
  logger: ctx.logger,             // 可选，仅用于备份写入失败等非致命告警
})
// backend.listProjects / backend.createProject / backend.getProject 直接委托给 library 的同名方法
const scope = await library.projectScope(project.id) // 02 提供的项目级状态作用域，供 03 进度等使用
```

- `library` 是纯服务对象：不依赖 Electron、不访问 `window/document`、不注册路由或插件入口。
- 方法：`listProjects(): Promise<ProjectRecord[]>`、`getProject(projectId): Promise<ProjectRecord>`、
  `createProject(input: CreateProjectInput): Promise<ProjectRecord>`；都与 `WorkbenchDataBackend` 签名一致。
- 额外能力：`projectScope(projectId)`（项目状态作用域）、`diagnoseCatalog()`（项目库健康诊断）、
  `restoreCatalogFromBackup()`（显式从备份恢复损坏项目库）。

## 数据区与文件布局

工作台数据根由 `resolveWorkbenchDataDir(options)` 推导，**不写死任何开发机路径**，优先级：

1. `options.dataDir`（直接指定工作台数据根；测试用）；
2. `options.pluginDataDir`（插件配置的数据根，等同 `index.js` 的 `config.dataDir`）→ `<pluginDataDir>/workbench`；
3. `options.dshHome` → `<dshHome>/ntfhjs/workbench`；
4. 环境变量 `DSH_HOME` → `$DSH_HOME/ntfhjs/workbench`；
5. 默认 → `~/.dsh/ntfhjs/workbench`（与 `index.js` 默认 `dataDir: ~/.dsh/ntfhjs` 一致）。

```
<dataDir>/
  projects.json             # 项目库目录（唯一记录工程元数据的地方）
  projects.json.bak         # 最近一次成功提交的项目库副本（用于损坏后恢复）
  state/<projectId>/        # 每个项目独立的工作台状态作用域（03 进度等）
  backups/                  # 恢复时隔离保存的损坏主文件副本
```

- 元数据只写在工作台数据区，**绝不写进用户工程目录或原始资料目录**。
- 工程目录处理：已存在 → 只绑定，不清理/覆盖/移动任何文件；不存在 → `mkdir(recursive)` 后绑定；
  存在但是文件、无权限、非法路径 → `INVALID_INPUT`。工作台数据目录自身或其子目录不能当工程目录。
- `projects.json` 形态：`{ "version": 1, "projects": ProjectRecord[] }`，2 空格缩进 + 末尾换行。

## 校验与冲突规则

| 场景 | 行为 |
| --- | --- |
| 名称非文本 / trim 后为空 / 含控制字符 / 超过 100 字符 | `INVALID_INPUT` |
| 同名工程（trim 相等、Unicode NFC、不区分大小写） | `PROJECT_NAME_CONFLICT`（绝不静默复用旧工程） |
| 同一目录已绑定（尾斜杠、大小写、`.\\a\\..`、`/` 与 `\\`、realpath 别名统一） | `DIRECTORY_ALREADY_BOUND` |
| 目录为相对路径 / 非法字符 / 磁盘根目录 / 是已存在的文件 / 不可访问 | `INVALID_INPUT` |
| `projectId` 为空或非文本 | `INVALID_INPUT` |
| `projectId` 不存在 | `PROJECT_NOT_FOUND` |

名称与目录都先 trim 后校验；目录存储为 `path.resolve` 后的规范化绝对路径（Windows 下仍为反斜杠原样）。
`createProject` 先校验名称与目录输入，再按「名称冲突 → 目录已绑定 → 目录可用性」顺序检查；记录到不了写入阶段就不会落盘。

## 持久化、并发与故障

- **原子写**：`临时文件（同目录）→ write → fsync → close → rename`；失败时清理临时文件，旧文件保持原样。
  Windows 下 rename 遇 `EPERM/EACCES/EBUSY` 会短暂退避重试。
- **串行化**：模块内按 key 排队的互斥队列（项目库按数据根、状态文件按文件路径），每次操作都从磁盘重新读取，
  不缓存目录；同一进程内多个 `ProjectLibrary` 实例指向同一数据区时也共享队列，并发创建不会丢记录或损坏文件。
  该锁只覆盖本进程（不提供跨进程文件锁）。
- **备份**：主文件提交成功后，尽力用同样方式刷新 `projects.json.bak`；备份写入失败只记告警，不影响已成功的结果。
- **错误包装**：写入主文件失败 → `INTERNAL_ERROR`（旧记录保持）；未预期的 IO 错误不会以原始异常抛给桥接层。

### 损坏诊断与恢复

- 读取到无法解析/结构非法的 `projects.json`、或读取主文件失败：**不返回空列表、不自动改文件**，抛
  `STORAGE_CORRUPT`，`details` 含 `{ store: 'projects.json', reason, backupFile: 'projects.json.bak', backupAvailable, backupReason? }`。
  `createProject` 同样先读项目库，损坏时拒绝写入，避免把坏文件覆盖成空库。
- `diagnoseCatalog()`（不抛错）：`{ dataDir, catalogFile, status: 'ok'|'missing'|'corrupt', projectCount, reason?, backup: { file, status, projectCount, reason? } }`。
- `restoreCatalogFromBackup()`：
  - 主文件健康 → `{ restored: false, reason: 'catalog-healthy', projectCount }`；
  - 主文件缺失 → `{ restored: false, reason: 'catalog-missing', projectCount: 0 }`（不凭空重建）；
  - 主文件损坏且备份有效 → 先把损坏主文件复制到 `backups/projects.corrupt-<时间>-<随机>.json` 隔离保留，
    再用备份原文原子替换主文件，返回 `{ restored: true, reason: 'restored-from-backup', projectCount, quarantinedFile }`；
  - 备份缺失或同样损坏 → 抛 `STORAGE_CORRUPT`（`recoveryFailure` 说明原因），主文件保持不变。
- 项目库文件缺失（全新安装）视为空库，`status: 'missing'`。

## 项目状态作用域（供 03 进度与后续步骤）

```ts
const scope = await library.projectScope(projectId) // projectId 不存在 → PROJECT_NOT_FOUND
scope.projectId        // string
scope.directory        // <dataDir>/state/<projectId>（绝对路径）
scope.filePath(name)   // 校验后的单层文件名 → 绝对路径
await scope.ensureDirectory()
await scope.writeJson('workflow.json', value)        // 原子写；value 必须可 JSON 序列化
const current = await scope.readJson<State>('workflow.json') // 不存在 → undefined；坏 JSON → STORAGE_CORRUPT
const next = await scope.updateJson<State>('workflow.json', (prev) => ({ ...prev, count: (prev?.count ?? 0) + 1 }))
const removed = await scope.deleteJson('workflow.json') // 不存在 → false
```

- 状态文件永远位于作用域目录内：文件名只允许单层文件名（禁止 `/`、`\`、`..`、控制字符、Windows 非法字符与保留设备名），
  拒绝路径穿越。
- 每个项目的状态目录互相隔离；`updateJson` 在同一把锁内完成「读→更新函数→原子写」，并发更新不丢增量。
  若更新函数抛错则不会写盘：`WorkbenchError` 原样上抛，其它异常包成 `INTERNAL_ERROR`（`details` 含 `store/projectId/file/reason`），旧状态不变且锁正常释放。
- 状态坏 JSON 抛 `STORAGE_CORRUPT`（`details` 含 `store: 'project-state'`、`projectId`、`file`、`reason`），
  不会静默清空；写入失败抛 `INTERNAL_ERROR` 且旧状态保持。
- 本模块不保存原始资料：不复制、不移动、不删除工程目录里的任何文件。
