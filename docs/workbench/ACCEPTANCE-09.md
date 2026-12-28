# 暖通空调负荷计算工作台 · 09 集成验收与发布记录

> 当前版本：`dsh-ntfhjs@2.0.0`（对外版本号，改号自内部验收候选 2.2.0；GitHub Release 与离线安装包已发布，npm 发布未完成）
>
> 验收日期：2026-12-28（v2.0.0、v2.1.2）、2026-12-27（v2.1.1）　环境：Windows、DeepSeek Harness 桌面端 Web GUI、随 DSH 的 Node.js 24
> 范围：在既有项目库、阶段指引、简略表、房间计算书与结果组件上，接入真实围护 v7 / 热源 v18 的参数录入工作台；不修改技能的计算公式、05 的 `warnings` / `needsReview` 口径判断、模板源文件或简略表源文件。

## v2.0.0（当前）：负荷计算工作台与参数录入

> 改号说明：本节实测证据产生时 package 版本为内部候选 `2.2.0`；对外发布时当前交付统一命名为 `2.0.0`，代码与功能内容未变。历史候选号及旧标签不移动。

### 结论

- **用户在真实 DSH 页面里完成了两张现行模板的导入、逐字段编辑、自动保存草稿与发布，不是在页面里预览示例数据。** 围护 v7 首表 `围护参数!A5:AF44`、热源 v18 首表 `参数录入!A6:AH50` 均由工作台维护；只允许提交适配器签发的 `roomId` / `fieldKey`，前端不自行判定硬错误、警告或可发布状态。
- **草稿与正式交接分开。** 改动先写工程隔离的草稿副本并自动保存，不写固定交接路径；发布才以通过校验的草稿覆盖正式交接文件。草稿含乐观锁与外部修改/基线哈希检查；放弃草稿回到上次发布版（从未发布则回到导入底稿），不推进阶段进度。
- **发布保真并明确重算边界。** 发布用不新增依赖的 OOXML/ZIP 补丁只写允许的输入格，保留模板其余表和公式；清除旧公式缓存并设置打开时全表重算。真实浏览器实测后，独立 Python/openpyxl 读回确认只有预期字段变化、公式与旧缓存清理符合预期。界面明确提示须用 Excel/WPS 打开重算；本轮没有执行 Excel/WPS 桌面重算，也不把公式缓存为空当作已算出的新结果。

### 实现与文件

- 核心在 `src/workbench/core/parameters/`：`schema.ts` 是真实 v7 / v18 模板适配器（列位、选项、必填/范围/成组提醒与模板真实公式格白名单）；`zip.ts`、`ooxml.ts` 负责 ZIP 安全与 OOXML 定点补丁/缓存清理；`service.ts` 负责项目隔离的导入、草稿、放弃、发布回滚与外部修改冲突，不使用 mock 数据冒充生产结果。
- 公共 `WorkbenchApi` / host RPC / bridge / client / mock 都增加参数工作台方法；生产 host 与 mock 分离。`WorkbenchPage` 增加“参数录入”页，组件位于 `src/workbench/ui/parameters/`，展示两表状态、房间、只读字段、可编辑输入、模板错误/提醒与发布重算提示。
- 预填技能与脚本同步到现行模板：`fill_enclosure.py` 只从图纸可确定项生成 v7 首表交接（不猜 K、温湿度、外门等用户字段，SHGC 不自动乘换算），`fill_heat.py` 只预填 v18 的 A 与 D 候选且保留确认标记，`classify_rooms.py` 仅输出 v18 合法功能建议。三个输入相关 SKILL、阶段提示词与 `docs/workbench/AGENT_CONTRACT.md` 同步固定交接路径和“草稿 ≠ 已发布输入”；未改计算公式或实际安装模板。
- 新增自动测试 `tests/workbench/parameters.test.mjs`、`parameters-ui.test.mjs` 与 `tests/python/test_parameter_helpers.py`；既有工作台测试同步新的契约/提示词而不放宽原行为。完整 API/字段/冲突/回滚规则见 `docs/workbench/PARAMETERS.md` 与 `docs/workbench/AGENT_CONTRACT.md` 第 11 节。

### 自动验证（2026-12-28）

- `pnpm run check:workbench` 重建通过、`tsc -p tsconfig.workbench.json --noEmit` 通过、`node --test tests/workbench/*.test.mjs` **206 / 206 通过，0 失败，0 跳过，0 待办**。参数相关测试用真实安装模板验证两表字段、选项、只读/公式格保护、草稿隔离与并发版本、外部修改/丢失、发布保真和失败保留旧版；UI 测试用真实 React 事件验证编辑、硬错误阻止发布、提醒不阻止、保存/发布/放弃与重算提示。
- `python -X utf8 -m unittest discover -s tests/python -p 'test_parameter_helpers.py' -v`：**9 / 9 通过**，覆盖 v7/v18 列位、预填只写允许项、保留公式/样式/校验/参考表、拒绝覆盖、热源功能与劳动值及低置信候选标记。
- 本轮对外发布包见下方“发布包”；校验值以发布目录的 `SHA256SUMS.txt` 为准，实际发布状态以发布记录为准。

### 隔离真实 DSH 证据与独立读回

- 环境：隔离 `DSH_HOME`（本仓库 `.scratch/e2e/dsh-home`，未使用或改写用户真实 `C:\Users\zhens\.dsh`）、真实 DeepSeek Harness Web GUI/桌面进程、隔离工程 `prj_2e5ed35124b16fc1049c3f77`（`.scratch/e2e/project-demo`）、隔离 dataDir/skillsDir。安装内部候选 2.2.0 本地 tgz（对外命名 2.0.0 前）后在真实页面操作；截图从实际窗口取得，正式归档为 `docs/workbench/acceptance-09/09-29`～`09-32`。
- **围护 v7**：真实导入模板工作副本，工作台显示活动房间 3 间、共 40 个模板行。浏览器里修改 `围护参数!S5`（换气次数 `0.5 → 0.6`），并把 `AA5`、`AA6`、`AA7` 外门类型设为 `无外门`；其余预填和模板公式保持。自动保存草稿后发布成功：状态修订 5、`publishedAt=2026-12-27T17:53:43.043Z`，正式交接路径 `<工程>\工作台记录\输入\围护结构参数录入表_v7.xlsx`。见 [09-29 围护草稿待发布](./acceptance-09/09-29-parameters-enclosure-draft.png)、[09-30 围护发布成功](./acceptance-09/09-30-parameters-enclosure-published.png)。
- **热源 v18**：真实导入后工作台显示活动房间 3 间、共 45 个模板行；初始 10 个必填错误，在界面逐间确认或补充后为 0 错误、0 提醒。实际编辑：第 6 行 1F-01 办公室 `C/E/H` 为公共建筑 / 10 小时（8:00-18:00）/ 极轻；第 7 行 1F-02 会议室为高密度人群建筑 / 8 小时（8:00-16:00）/ 极轻；第 8 行 2F-05 客房为公共建筑 / 16 小时（8:00-24:00）/ 极轻，并在允许的 `G8` 填 `2`。普通房间的 `G6/G7` 仍为 VLOOKUP 公式；D 功能名随建筑类型级联并由模板实际选项确认。保存并发布成功后修订 7、`publishedAt=2026-12-27T17:55:44.890Z`，正式生成 `<工程>\工作台记录\输入\室内热源参数表_v18.xlsx`。见 [09-31 热源草稿待发布](./acceptance-09/09-31-parameters-heat-draft.png)、[09-32 两表均已发布](./acceptance-09/09-32-parameters-both-published.png)。
- **独立读回（不复用 TypeScript OOXML 补丁代码）**：用独立 Python/openpyxl 读取交接工作簿并与归档工作副本逐格比较，同时直接检查 ZIP 内公式。围护仅 `S5`、`AA5/AA6/AA7` 四处恰如预期变化，其他表/预填保持；交接文件 SHA-256 为 `b2280caf62220b414dc12e4b8defe94f8ab78e4c5aec2c93bcd583b8b46a0d2a`。热源仅 `C6/E6/H6`、`C7/E7/H7`、`C8/E8/G8/H8` 恰如预期变化；交接文件 SHA-256 为 `44bff1502150e20a1d794daca740bc10c9bd174e1eb592a5790902fc22ef78ed`。两份初始工作副本的哈希在发布前后均未变，证明正式写入没有改草稿底稿。
- **公式与缓存审计**：围护首表 80 个公式、第二表 40 个公式，热源首表 269 个公式、其余 11 张表 0 个公式；所有公式均保留，非空旧缓存为 0；两个交接文件 `calcPr` 均含 `fullCalcOnLoad="1"`。发布界面的重算提醒、0 错误/0 提醒及“已发布到交接工作簿”状态均已截图留证；页面仍显示阶段 0 / 8 未完成，未自动确认任何阶段。

### 未验证与边界

- **未做真实 Excel/WPS 打开重算与下游计算**：发布后的缓存为空且设置重算标志；实际重算结果、依赖公式的警告转绿与后续负荷计算未在本轮实测，不把“保留公式 + 清缓存”表述为“已经重算通过”。草稿/发布也不会自动推进项目阶段或确认全部工程假设。
- 本轮真实 GUI 覆盖同一台 Windows 上隔离安装的桌面 DSH；未做另一台干净机器、macOS/Linux 实机。既有 v2.1.x 的未验证项（真实模型会话触发阶段工具、Windows 文件关联程序实开计算书等）不由本轮参数功能实测替代，仍按下方历史证据的边界保留。
- **GitHub 已发布，npm 尚未发布。** 分支 `feat/workbench-parameter-forms` 的发布提交 `258a30a00088a3a3a11d133666577a284ec24644` 与附注标签 `v2.0.0-workbench` 已推送并核对远端。公开 Release：`https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/tag/v2.0.0-workbench`，附 `dsh-ntfhjs-2.0.0.tgz` 与 `SHA256SUMS.txt`；资产 digest 与交付校验文件一致（具体值以 Release 附件、`release\12-ntfhjs-2.0.0\SHA256SUMS.txt` 为准）。npm registry 仍为本轮所见的 `latest=1.7.0`、无 `2.0.0`；本机 `pnpm whoami` 仍返回 HTTP 401，历史 publish PUT 返回 HTTP 404，需更新凭据并在可交互终端完成 2FA 后另行发布。未发布到插件商店；未覆盖旧标签/旧候选包，未改用户真实工程或模板源。

### 打包与发布状态

- 交付的打包目录 `E:\dshgongzuo\creativework\release\12-ntfhjs-2.0.0\`：`dsh-ntfhjs-2.0.0.tgz` + `SHA256SUMS.txt` + `交接说明.md`。包版本 2.0.0，已核验包内版本、入口/客户端构建产物及必需文件；校验值以该目录 `SHA256SUMS.txt` 及 GitHub Release 资产为准。GitHub Release 已上线该离线包；npm registry 尚未上线该版本。
- 回滚：npm registry 的上一公开版本为 `1.7.0`；此前内部验收候选 tgz 与旧标签原样保留，便于本机受控回退。旧本地标签 `v2.0.0`（历史 .ldb 直写）不动，本次新发布提交另用不冲突的发布标记。

## v2.1.2（历史）：原生文件夹选择器

### 结论

- **新建项目的项目目录和导出目录都能打开本机文件夹窗口选择位置，不再必须手填绝对路径。** 两处都保留绝对路径输入与原有校验：选择成功只回填路径文本（trim 后的绝对路径），由原提交逻辑创建项目/导出；选择取消不改原值；选择失败在字段旁显示可读提示，仍可修改手填路径提交。没有选择器能力的宿主隐藏「选择文件夹…」按钮且手填照常。选择中按钮显示「正在选择…」并锁定相关控件（导出时同时锁导出输入、导出按钮与取消）。
- **复用 DSH 官方目录选择能力，不新增依赖、不新增 API 参数、不改计算/导出规则。** 默认选择器优先桌面注入的 `globalThis.__DSH_DIRECTORY_PICKER__`，其次仅在 `directoryPicker.kind === 'browse'` 能力可用时调用 `uiWorkspace.pickDirectory()`；`undefined` 为未提供，`null` 为取消，错误原样交给界面显示。`WorkbenchApi` 的 JSON 契约保持 string 绝对路径，因此 host/bridge/mock 无需协议变更。
- **自动回归：198 / 198 通过，0 失败，0 跳过，0 取消，0 待办（48.10 秒）。** 原有 190 项全部继续通过，新增 8 项：`directory-picker.test.mjs` 4 项、`06-project-library.test.mjs` 3 项、`08-results-sheets.test.mjs` 1 项。`tsc -p tsconfig.workbench.json --noEmit` 通过；`dist/workbench` 重建通过（ESM 132 文件，`client.js` 285.0 KiB = 291,841 字节，SHA-256 `4ad19c312eb477d23d631e7106bf123246f1cbb5cd144843cb8724db6690d348`），隔离 profile 安装后的 `client.js` 与该哈希一致。
- **隔离真机验证已确认两个入口都会打开真实原生目录选择窗口。** 安装 2.1.2 后，在新项目对话框（09-25）与导出表单（09-26）都能看到「选择文件夹…」；点击后页面变为「正在选择…」并锁定（09-27、09-28），只读进程查询观察到 DeepSeek Harness 进程创建原生窗口 `Select Workspace Directory`。**未验证到的不写成通过：** 当前会话对 DSH 桌面窗口的 CUA 授权请求超时，未能在原生窗口内实际点选目录，因此「原生选择→回填→提交」真机链路没有走完；该链路以及两种触发（成功回填、取消保留、报错可改、无选择器回退）由 jsdom 真实 React 事件测试覆盖（断言回填值与提交的 `createProject` / `exportRoomSheets` 实参）。取消真机弹窗的方式是重载页面，确认窗口已关闭。未做其他平台实机验证。

### 改动与文件

- 新增 `src/workbench/client/directory-picker.ts`：解析桌面 preload 与官方 `uiWorkspace` 两个来源，默认注册/退订选择器并跟随 scope 生命周期；无 `ctx.inject` 时只读取已就绪的 `uiWorkspace` 并服从其 `disabled`/能力声明。
- 新增 `src/workbench/ui/directory-choice.ts`：共享 `DirectoryPicker = () => Promise<string | null>`，避免 client 与 UI 各复制一套类型。
- `src/workbench/client/index.ts` 声明可选 `directoryPicker` 上下文并调用安装函数；`client/page.tsx` 用 `useSyncExternalStore` 订阅可选注入后把 `pickDirectory` 传给 `ProjectLibrary` 与 `ResultsPanel`。`ui/project-library/ProjectLibrary.tsx`、`index.ts`、`NewProjectDialog.tsx` 和 `ui/results/ResultsPanel.tsx` 透传同一类型并提供按钮、`aria-busy`/禁用、可读错误与回填；`ui/results/styles.ts` 增加共用行与「正在选择…」样式。
- `package.json` 版本 2.1.1 → 2.1.2；`dist/workbench` 重建；新增测试并同步 06/08 测试文件的导入与夹具。未改 host/bridge/核心生成器/05 口径/模板/简略表。

### 新增测试名单

1. `目录选择器解析：desktop preload 优先于 uiWorkspace；browse 不回退；取消归一化为 null`
2. `目录选择器解析：选择器抛出的错误原样传给界面，不被吞掉或伪装成取消`
3. `安装目录选择器：可选注入 uiWorkspace，注册/退订/清理默认选择器跟随 scope 生命周期`
4. `安装目录选择器：宿主无 ctx.inject 时只读取已就绪的 uiWorkspace，并服从全局能力声明`
5. `06 新建项目：选择文件夹后回填绝对路径并原样提交；选择中锁定表单，改选后旧目录错误消失`
6. `06 新建项目：取消选择不改值；选择器失败有可读提示且仍能修改手填目录提交`
7. `06 新建项目：宿主未提供选择器时仍可手动输入绝对路径，不出现「选择文件夹…」按钮`
8. `08 导出目录选择：选择文件夹回填并真实提交所选路径；选择中锁定，取消保留，失败可读且能改手填`

### 隔离真机证据与限制（2026-12-28）

- 环境：`DSH_HOME=E:\dshgongzuo\creativework\_e2e09\dsh-home`，profile `wb09`，离线安装 `release\10-ntfhjs-2.1.2\dsh-ntfhjs-2.1.2.tgz`；DSH Web 监听 `http://127.0.0.1:50227`（一次性 token 不写入文档）；未使用真实用户 `C:\Users\zhens\.dsh`。
- **新建项目**：打开「新建项目」，项目目录输入旁出现「选择文件夹…」，说明文字明确可选择本机文件夹，原「可直接填写绝对路径」仍保留。点击后按钮变「正在选择…」，名称/目录/提交控件锁定；只读进程查询看到 DeepSeek Harness 进程原生窗口 `Select Workspace Directory`。见 [09-25](./acceptance-09/09-25-new-project-directory-picker.png)、[09-28](./acceptance-09/09-28-new-project-picker-selecting.png)。
- **导出目录**：在隔离工程 `09集成验收-真实项目` 中真机点单间「重新生成并复核「1F-01 大堂」的计算书」，真实 fill/verify 完成，任务概要为「生成完成，1 间待核对」，记录仍是 `warnings=8`、`needsReview=true`、verify passed、0 失败（1F-01 artifact 目录更新为 `f26f1ec0-4ee6167955c5`，createdAt 2026-12-27T16:17:21.252Z；2F-05 未重生成，保持上次状态）。任务结束后的导出区显示「本次成功 1 间可导出（其中 1 间待核对）」和黄色待核对提示，导出目录输入旁同样出现「选择文件夹…」；点击后变「正在选择…」且导出控件锁定，只读进程查询同样看到 `Select Workspace Directory`。见 [09-26](./acceptance-09/09-26-room-sheets-export-directory-picker.png)、[09-27](./acceptance-09/09-27-room-sheets-export-picker-selecting.png)。未在该次真机测试中改写导出文件，也没有在原生窗口内实际选目录。
- **为什么回填/提交真机未验证**：`cua.getApp("DeepSeek Harness ...exe")` 的授权请求超时（未获准），按工具规则没有重试，因此无法操作该原生窗口。已用 F5 重载页面关闭两次选择窗口并用 `Get-Process` 确认没有遗留 `Select Workspace Directory` 窗口。自动测试用与生产相同的组件/API 覆盖了回调返回后的回填与提交参数，但不把它称为真机已验证。
- 其他仍未验证项：macOS/Linux/纯浏览器没有目录选择能力时的真实表现（自动测试覆盖隐藏按钮与手填回退）；v2.1.1 文档列出的真实模型触发阶段回报、真实 Windows 原生打开计算书、另一台干净机器从 tgz 安装；真实项目输入未改，故未出现“警告清零转绿”的真机画面（该转换仍由 2.1.1 的自动测试覆盖，v2.1.2 未改该逻辑）。

### 候选包

- 最终本地候选目录 `E:\dshgongzuo\creativework\release\10-ntfhjs-2.1.2\`（`dsh-ntfhjs-2.1.2.tgz` + 重算的 `SHA256SUMS.txt` + `交接说明.md`）；校验值以该目录 `SHA256SUMS.txt` 为准。新 tag `v2.1.2`；v2.1.1 / v2.1.0 的 tag 与旧包原样保留。没有发布到 npm/远端。
- 回滚：停用/卸载 2.1.2 后恢复此前候选与隔离 profile 配置。2.1.0 仍因原两项阻断不建议作为回退目标；2.1.1 是上一个已知修复候选。真实 `.dsh` 未改。

## 0. 版本状态与 v2.1.0 记录更正

> 以下 §0–§6 保留 v2.1.1 的验收证据、边界与发布记录作为历史；v2.1.2 及后续内部候选章节的结论仅代表各自版本。当前发布版及本轮参数录入工作台的结论、测试和真机证据以本页顶部「v2.0.0（当前）」章节为准。

- **v2.1.0 因两项阻断被拒收，不是可发布的通过候选。** 原 `v2.1.0` 标签、`release\09-ntfhjs-2.1.0\` 旧包和旧截图全部原样保留，没有移动/强推标签、没有覆盖旧包。
- **更正：v2.1.0 生成后页面显示的「全部成功」「已有计算书，可复用」是错误的验收表述。** 原任务 `3c53f4f9-e0d5-4fdd-87ce-a959da7baec` 的两份记录实际都是 `needsReview: true`、`warnings.length === 8`（另有 verify 通过、43 项检查、0 项校验失败）。错误不在公式或生成器，而在 09：`RoomSheetState` / `SheetJobItem` / `ExportedSheetFile` 公共契约没有携带 05 已经算好的 `warnings` / `needsReview`，界面和导出只按成功状态画成绿色。[旧截图 09-14](./acceptance-09/09-14-room-sheets-generated.png) 现在只作为缺陷现场保留，不能作为“口径通过”的证据。
- **更正：v2.1.0 没有真正的重新生成入口。** 对 `current` 且存在可读记录的房间，05 的 `produceItem` 总是走复用捷径，界面也没有跳过复用的操作。v2.1.1 已增加 `regenerate?: boolean`（默认 `false`，非布尔值 `INVALID_INPUT`）并贯通到界面按钮；只有 `regenerate: true` 才绕过复用、实际重新执行 fill + verify。
- v2.1.1 修复后，带 8 条警告的真实房间仍显示黄色「已生成，待核对（8 项）」；重新生成后仍是 8 条警告、`needsReview: true`。**生成校验通过 ≠ 输入假设无需设计人确认**；没有“忽略全部警告”的假确认，也没有新增审批状态。

## 1. 结论（v2.1.1）

- **两项阻断关闭。** 05 的 `warnings` / `needsReview` 已从 05 的统一类型贯通到公共契约、host / RPC / client、mock、最终浏览器包、任务项、导出文件和真机页面；用户能看到每条警告的 message、来源（输入口径 / 生成器 / 旧记录未评估），并可展开依据与 `code` / `evidence`。
- **真实重新生成可用。** 隔离 DSH_HOME 的 wb09 profile 已实装 2.1.1 tgz；真实页面中 1F-01、2F-05 两间待核对房间均以黄色「已生成，待核对（8 项）」出现。点「重新生成并复核所选待核对房间（2 间）」后，任务 `40017b5d-5bb5-41cc-b37c-2b15b398f5b4` 从 23:29:27 运行到 23:29:30，汇总为黄色「生成完成，2 间待核对」，两间任务项均为「待核对（8 项）」。两条记录与产物目录确实被新结果替换（见 §4）。
- **自动回归：190 / 190 通过，0 失败，0 跳过，0 取消**（47.26 秒）；`tsc -p tsconfig.workbench.json --noEmit` 通过；`dist/workbench` 重建通过（ESM 128 个文件，浏览器 `client.js` 276.3 KiB = 282,964 字节）。隔离 profile 安装的 `client.js` SHA-256 与最终重建产物一致（`d22ca41800719755df145ea77684d9fd8a1717df6449149f4827cab3459d2a98`）。
- **真实导出也逐个文件显示警告。** 对本次任务重新导出到独立目录后，页面显示「本次成功 2 间可导出（其中 2 间待核对）」「导出完成：本次实际写出 2 个文件，其中 2 个文件待核对（共 16 项警告）」，每个导出文件带黄色「待核对（8 项）」和逐条 message；导出文件 SHA-256 与新 artifacts 一致。
- **仍未验证（不冒充通过）：** ① 本机 Windows 文件关联程序真正打开计算书（只验证官方 `desktopFiles` 注册/调用链单测与页面入口）；② 在隔离 DSH Web 里由真实模型会话触发 `ntfhjs_workbench_report_stage`；③ 另一台干净机器从 tgz 安装；④ 真实项目输入未改动，因此真机没有出现“无警告转绿”，该状态转换由服务层、格式化、UI 与 mock 自动测试覆盖（断言 API 参数与状态转换，不只是字符串存在）。
- 验收只用隔离 `DSH_HOME=E:\dshgongzuo\creativework\_e2e09\dsh-home` 与独立工程目录；**没有改动用户真实 `C:\Users\zhens\.dsh` 的技能、插件、配置或数据**，也未发布/推送远端。

## 2. 本轮修复内容（v2.1.1）

### 2.1 公共契约与全链路字段

- `src/workbench/contracts/types.ts` 定义并导出 `RoomSheetWarning`（`code`、`source: 'input' | 'generator' | 'record'`、`message`、可选 `evidence`）和 `RoomSheetReviewFields`（可选 `warnings: RoomSheetWarning[]`、`needsReview: boolean`）。`RoomSheetState`、`SheetJobItem`、`ExportedSheetFile` 都扩展这一套字段。
- `src/workbench/core/sheets/types.ts` 改为从 `contracts` 导入并再导出同一套 `RoomSheetWarning` / `RoomSheetReviewInfo`，删除 05 内部重复定义；05 的 `evaluateRoom` / `generate` / `runJob` / `exportRoomSheets` 原样计算并传递，旧记录缺历史评估时 `record.legacy_unassessed` 等记录来源警告仍保留。
- `StartRoomSheetsInput` 新增 `regenerate?: boolean`；`host/bridge.ts`、`client/transport.ts`、`mock` 都透传并校验非布尔值 → `INVALID_INPUT`。`getRoomSheetStates` / `startRoomSheets` / `getRoomSheetJob` 的 JSON 字段原样保留；`dist/workbench/esm/contracts/types.d.ts` 与最终 `client.js` 已重建确认。
- 05 的 `produceItem` 仅在 `evaluation.kind === 'current' && !job.regenerate` 时复用；`regenerate: true` 跳过捷径，仍走原串行队列、进度轮询、staging 安全写入、文件登记与 verify，只有新计算书校验通过后 `writeRecordAtomic` 才替换记录。新 `warnings` / `needsReview` 由本次新结果重新得出；fill/verify 失败或超时时任务项如实 `failed`，旧记录与旧 artifact 保留。

### 2.2 界面与导出

- `format.ts`：`describeSheetState` 对 `current` 且无警告仍返回绿色「已有计算书，可复用」；`current` 且待核对（`needsReview === true` 或 `warnings.length > 0`）返回 warning 级「已生成，待核对（N 项）」并带「输入假设仍需设计人确认，确认前不要直接使用」。`describeJobItemStatus(item.status, item)` 对 succeeded + 待核对显示「待核对（N 项）」；`describeJobStatus(status, items)` 对 completed 且含待核对项显示「生成完成，N 间待核对」；`completed_with_errors` 仍「部分失败」、`failed` 仍「生成失败」。新增 `describeSheetReview` / `describeWarningSource` / `sheetReviewOf` / `pendingReviewItemCount`。
- 新组件 `src/workbench/ui/results/SheetReviewNotice.tsx`（打包为 `SheetReviewNotice.js/.d.ts`）在房间状态、任务项、导出文件处逐条渲染警告 message，标出来源含义，并在 `<details>` 中提供技术 `code` 与 `evidence`；不是 hover 占位。绿色可复用/纯绿色「全部成功」只在没有待核对项时出现；没有忽略或审批按钮。
- `RoomSheetsPanel.tsx`：带警告房间旁有单间「重新生成并复核」；顶部有「重新生成并复核所选待核对房间（N 间）」批处理入口（仅统计已选的待核对房间），两者都调用真实 API `startRoomSheets({ ..., regenerate: true })`。任务汇总、逐项计数与 warning 提示均按上述语义显示。
- `ResultsPanel.tsx`：导出处显示本次可导出中的待核对数量与警告，导出结果逐个文件标「待核对（N 项）」并逐条展示 warnings/needsReview；导出不改写任务/文件的警告状态。`shared.tsx` 的 `ToneBadge` 输出 `data-tone`，供测试断言真实的黄色/绿色状态而非只查文案。
- `mock/api.ts` 增加显式 `sheetReview: 'clean' | 'warn_persists' | 'warn_then_clean'` 夹具：有警告的已有记录、强制重生成仍警告、二次重生成无警告后转绿三种情形均可复现；`mock/fixtures.ts` 增加 8 条 `MOCK_SHEET_REVIEW_WARNINGS`（输入、生成器、旧记录三种来源齐全）。

## 3. 回归、构建与测试名单

在集成 worktree 根执行（`node` 为随 DSH 的 v24.22.3，不在系统 PATH；命令用 bundled node 运行脚本）：

```powershell
node scripts/build-workbench.mjs
node node_modules/typescript/bin/tsc -p tsconfig.workbench.json --noEmit
node --test tests/workbench/*.test.mjs
```

结果（日志存于 `E:\dshgongzuo\creativework\_e2e09\fix-final-build.log`、`fix-final-typecheck.log`、`fix-final-tests.log`）：build exit 0，ESM 128 文件、client.js 276.3 KiB；typecheck exit 0，无 `error TS`；tests 190 / pass 190 / fail 0 / cancelled 0 / skipped 0 / todo 0，耗时 47261.233 ms。既有 181 项全部保留通过，本轮新增 9 项（4 服务层 + 3 UI/格式化 + 1 宿主 RPC + 1 mock）：

1. `重新生成参数校验与向后兼容：regenerate 缺省/false 时 current 仍复用，非布尔值返回 INVALID_INPUT`（05-room-sheets.test.mjs）——断言不额外调用 fill/verify，并断言非布尔值错误码。
2. `强制重新生成会绕过 current 复用：实际调用 fill/verify、写入新记录并重新得出告警`（05-room-sheets.test.mjs）——8 条警告的 current 记录带 `regenerate:true` 后真实调用 fill/verify（调用次数、新文件、新侧车、记录哈希/产生时间变化），新结果有警告则仍 `needsReview:true`，无警告才 `false`；同时覆盖旧记录/原文件在失败时保留。
3. `重新生成仍警告则保持待核对，只有新结果无警告时才转绿（状态/任务/导出一致）`（05-room-sheets.test.mjs）——跨 `getRoomSheetStates` / `getRoomSheetJob` / `exportRoomSheets` 验证状态一致。
4. `重新生成失败如实失败且不损坏原记录：fill/verify 失败保留旧记录与原文件`（05-room-sheets.test.mjs）——分别注入 fill 失败、verify 校验失败等，断言任务项 failed、记录/旧文件仍可读。
5. `08 口径警告徽标：current 无警告仍绿色可复用，有待核对项则逐级显示黄色与数量`（08-results-format.test.mjs）——断言 tone、label、详情、8 条 message、未知/记录来源、返回独立副本不被外部修改。
6. `08 口径警告如实显示：current、成功任务项、整任务汇总与导出文件逐条展示警告且不再纯绿全部成功`（08-results-sheets.test.mjs）——真实 DOM 断言绿色/黄色 `data-tone`、badge 数量、8 条警告与来源/details，并断言整任务 completed 有 pending 时不再出现纯绿色「全部成功」。
7. `08 重新生成并复核：单间与批量按钮传 regenerate:true，新结果仍警告保持黄色，仅无警告返回后转绿`（08-results-sheets.test.mjs）——获取 mock API 实际收到的参数，断言 `regenerate === true` 及 roomIds；第一次返回 8 条警告保持黄色，第二次返回 `warnings: [], needsReview: false` 才转绿并显示可复用。
8. `宿主 RPC 透传 regenerate 与口径字段：真实 HTTP 保留 8 条警告，非布尔值返回 INVALID_INPUT`（host.test.mjs）——真实 HTTP RPC 验证 8 条警告逐字段、needsReview、regenerate 透传与拒绝非布尔值。
9. `模拟口径夹具：已有带警告记录、强制重生成仍警告、修复后无警告三种情况`（mock.test.mjs）——验证 mock 自身三种状态与 API 返回的 warnings/needsReview。

## 4. v2.1.1 真机验收证据（隔离环境）

环境：`DSH_HOME=E:\dshgongzuo\creativework\_e2e09\dsh-home`，profile `wb09`，由 bundled pnpm 离线安装 `release\09-ntfhjs-2.1.1\dsh-ntfhjs-2.1.1.tgz`；`node_modules\dsh-ntfhjs\package.json` 版本 2.1.1，安装后的 `client.js` 与最终重建产物 SHA-256 一致。DSH Web 监听 `http://127.0.0.1:50226`（本次运行的一次性 token 不写入本文）；真实工程 `09集成验收-真实项目`（`E:\dshgongzuo\creativework\_e2e09\projects\真实项目`），27 间简略表、其中 1F-01 / 2F-05 可生成。

1. **加载即如实显示待核对。** 打开项目详情后，房间计算书区：1F-01 大堂徽标为黄色 **「已生成，待核对（8 项）」**，旁边有「打开当前计算书」「重新生成并复核」；下方「本房间待核对：输入假设仍需设计人确认，确认前不要直接使用。」后逐条列出 8 条警告（输入口径：未写 use_hours、旧逐时字段忽略、照明 n0=0.8 偏离推荐 0.35、未给净高、外墙未写 orient、北京冬季 twn 口径；生成器：新风焓重算 89.0→82.2、冷风渗透参数表留空提示），每条带「依据 / 技术代码」。2F-05 办公B 同样为黄色 **「已生成，待核对（8 项）」**，8 条警告逐条可见（其生成器提示为 2F-05 冷风渗透 1408 W → 参数表 D52(Q)/C59）。记录读回确认两间均为 `warnings: 8`、`needsReview: true`。见 [09-19 1F-01 房间待核对](./acceptance-09/09-19-room-sheets-review-warnings.png)、[09-20 2F-05 房间待核对](./acceptance-09/09-20-room-sheets-review-warnings-2f05.png)。原 09-14 的绿色「已有计算书，可复用」/「全部成功」是错误现场，见 §0。
2. **真实重新生成并替换旧记录。** 勾选两间后点「重新生成并复核所选待核对房间（2 间）」，任务进入运行态（`成功 0 · 生成中 1 · 等待 1` → `待核对 1`），随后完成：任务 `40017b5d-5bb5-41cc-b37c-2b15b398f5b4`，2026-12-27 23:29:27 开始、23:29:30 结束；汇总徽标为黄色 **「生成完成，2 间待核对」**，计数「成功 0 · 生成中 0 · 等待 0 · 失败 0 · 待核对 2」，提示「生成任务已完成：2 间房间的计算书已生成，其中 2 间待核对。输入假设仍需设计人确认，确认前不要直接使用…」；两个任务项均为黄色 **「待核对（8 项）」**，各自逐条显示 8 条警告。见 [09-21 重新生成任务汇总与 1F-01 项](./acceptance-09/09-21-room-sheets-regenerated-warnings.png)、[09-22 2F-05 重生成任务项](./acceptance-09/09-22-room-sheets-regenerated-2f05.png)。
   - 磁盘证据：两记录 `createdAt` 从 2026-12-27T14:38:01.460Z / 14:38:02.862Z 更新为 **T15:29:29.253Z / T15:29:30.817Z**（本地 23:29:29 / 23:29:30）；`artifactRelPath` 从 `f26f1ec0-bc11a8174364` / `f26f1ec0-160629de4d2c` 变为 **`f26f1ec0-c03b228627b3` / `f26f1ec0-18a84f45f4b3`**；对应 xlsx 与 verify.json 的写入时间均为 23:29:28 / 23:29:30。说明不是原样复用旧文件。
   - 新记录仍 `warnings.length === 8`、`needsReview === true`；新 verify `passed: true`、`checks: 43`、`totalFails: 0`。xlsx SHA-256：1F-01 `c03b228627b316c82fb4dbc55a524defdc319fa2a9571bc17cf9fd1a47f21563`（46,772 字节）；2F-05 `18a84f45f4b302c18968ba4efafe5e03ebc5ca4b193fd0849475e6f73f7e0d03`（46,386 字节）；与旧 artifacts 的哈希（`bc11a817…` / `160629de…`）不同。输入没有改动，新结果仍警告，所以继续保持黄色，未用“点了重新生成”清洗警告。
3. **真实导出逐个文件告警。** 本次导出到新目录 `E:\dshgongzuo\creativework\_e2e09\exports\房间计算书-待核对`（没有碰旧导出目录）。页面显示「本次成功 2 间可导出（其中 2 间待核对）」「导出完成：本次实际写出 2 个文件，其中 2 个文件待核对（共 16 项警告）。输入假设仍需设计人确认，确认前不要直接使用；导出不会清除这些警告。」随后每个导出文件单独显示黄色「待核对（8 项）」及逐条 message/来源/details（1F-01 大堂可见）；导出两个 xlsx 的 SHA-256 与新 artifacts 逐一一致。见 [09-23 导出口径告警汇总](./acceptance-09/09-23-room-sheets-export-warning-summary.png)、[09-24 导出文件逐个告警](./acceptance-09/09-24-room-sheets-export-file-warnings.png)。

### 4.1 原 v2.1.0 其他验收项（未被本轮改动推翻）

项目库空态/新建/绝对路径校验/多项目独立持久（[空库](./acceptance-09/09-01-empty-library.png)、[三项目](./acceptance-09/09-17-three-projects.png)）、阶段提示词复制（[复制成功](./acceptance-09/09-04-copy-success.png)）、人工确认推进（[确认后](./acceptance-09/09-08-stage-evidence.png)）、简略表缺失/就绪与真实 Excel 读取（[缺失](./acceptance-09/09-09-result-summary-missing.png)、[就绪](./acceptance-09/09-12-rooms-ready.png)）、确认框序号修复（[缺陷](./acceptance-09/09-05-dialog-ordinal-defect.png)、[修复](./acceptance-09/09-06-dialog-ordinal-fixed.png)）、tgz 隔离安装后读到三项目（[安装后库](./acceptance-09/09-18-packed-install-library.png)）都是 v2.1.0 时的真机证据，本轮未重新逐项跑这些交互；本轮 190 项自动回归覆盖其逻辑。原 [09-15 导出成功](./acceptance-09/09-15-room-sheets-export-success.png) 是 v2.1.0 导出 UI 的历史截图，不再能单独证明警告展示；v2.1.1 的导出口径证据以 09-23/09-24 为准。
仍有两项历史未验证项：真实模型会话触发 `ntfhjs_workbench_report_stage`、真实 Windows 原生 `openFile` 打开计算书；本轮同样没有把它们写成通过。

## 5. 发布内容、升级与回滚

### 5.1 v2.1.1 候选包

- package.json 版本由 2.1.0 bump 到 2.1.1；修复后提交在 `fix/workbench-09-review-warnings` 分支，tag `v2.1.1` 指向该修复 commit；原 `v2.1.0` 标签未移动。
- 新的离线候选目录：`E:\dshgongzuo\creativework\release\09-ntfhjs-2.1.1\`，内含 `dsh-ntfhjs-2.1.1.tgz`、重算的 `SHA256SUMS.txt` 与 `交接说明.md`。校验值以该目录的 `SHA256SUMS.txt` 为准（本文也随包分发，不能自引包文件哈希）。旧 `release\09-ntfhjs-2.1.0\` 原样保留作历史证据。
- 包内容检查：解包冒烟目录 `_e2e09\pack-smoke-2.1.1` 中 `package.json` version 2.1.1；`dist/workbench/client.js` 含待核对 UI 文案与结构（含 `已生成，待核对`、`重新生成并复核` 等），`dist/workbench/esm/contracts/types.d.ts` 含 `regenerate?: boolean` 与 warnings/needsReview；完整 ESM 128 文件随包。
- 安装：在 DSH 插件界面选包目录，或按 DSH 当前支持的本地 tarball 方式安装，重启 DSH；本机真实 profile 未被替换，验收只在隔离 profile `wb09` 实际安装重启并加载。**不是已覆盖升级，也不是已发布 npm。**
- 回滚：保留旧包；停用/卸载 2.1.1 后恢复旧包与 profile 配置重启。v2.1.0 因上述告警展示与重生成阻断，不建议作为回退目标；如需回退，应同时接受其已知缺陷或只用于排查。工作台独立数据在 `<dataDir>\workbench`，项目产物在各自工程目录 `.ntfhjs-workbench` 与 `04_交付`；原技能代码/数据包没有格式迁移。

### 5.2 已知边界

- 项目级《工程计算书》的自动生成不在本次「结果与出书」范围；这里只调用真实房间负荷明细生成器并导出结果。完整工程计算书仍按 `load-book-format` 等原流程完成。
- 不可生成的房间保留真实原因；无数据/无模板/无工具链时不会用示例值伪装成功，也不回退 mock。`needsReview: true` 表示输入假设仍需设计人确认（不是公式失败、不是任务失败），不会由 UI 自行消解；只有新结果 `warnings` 为空且 `needsReview: false` 才显示绿色可复用。
- Edge 对该站点自动翻译会改写 React DOM 导致动态更新失败；应关闭站点自动翻译并刷新。
- 本轮没有修改真实用户 profile 数据、没有删除旧记录、没有改公式或 05 口径规则、没有改技能/模板/简略表源文件。

## 6. 证据索引

- 本文件同目录 `acceptance-09/`：v2.1.0 历史截图（01、03、04、05、06、08、09、12、14、15、17、18）、v2.1.1 截图（09-19 1F-01 待核对 8 项、09-20 2F-05 待核对 8 项、09-21 重新生成任务、09-22 重生成任务项 2F-05、09-23 导出汇总 16 项警告、09-24 导出文件逐个警告）与 **v2.1.2 新截图 09-25（新建项目对话框的选择文件夹按钮）、09-26（导出区的选择文件夹按钮与待核对提示）、09-27（导出选择中显示「正在选择…」）、09-28（新建项目选择中显示「正在选择…」）**。截图均从隔离真机窗口取得后转存 PNG；旧 09-14 只作缺陷证据。
- 可复现测试：`tests/workbench/05-room-sheets.test.mjs`（复用/强制重生成/无警告转绿/失败保留旧记录）、`08-results-format.test.mjs`、`08-results-sheets.test.mjs`（逐条警告、job/export、点击实际 API 参数；v2.1.2 导出目录选择）、`host.test.mjs`（RPC 透传与校验）、`mock.test.mjs`（三种夹具）、`client-bundle.test.mjs`（最终浏览器入口逻辑）、`09-integration.test.mjs`（真实装配）、`directory-picker.test.mjs`（v2.1.2 选择器解析与注入）、`06-project-library.test.mjs`（v2.1.2 新建项目目录选择）。
- 临时验收工程/导出/截图原始目录在 `E:\dshgongzuo\creativework\_e2e09`，仅用于本轮证据，不是发行内容；真实用户以后使用时其目录由用户在 GUI 中自行选择。

---

**验收建议（历史）**：`dsh-ntfhjs@2.1.1` 关闭了 v2.1.0 的两个阻断，可作为本地受控试用候选；正式公开前仍需补做另一台干净机器从 tgz 安装、真实 Windows 原生打开和真实模型会话触发 Agent 工具这三项未验证能力，并保留上述边界说明。

**当前验收建议（v2.1.2）**：两项目录选择入口、自动测试与打包已验证，可作为本地候选继续受控试用；原生文件夹窗口中的实际点选回填/提交尚未在真机走完（桌面窗口访问授权超时），公开前必须补做该真机链路与上列未验证项，不得写成已全部通过。
