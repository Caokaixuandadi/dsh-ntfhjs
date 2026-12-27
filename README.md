# dsh-ntfhjs

[![npm](https://img.shields.io/npm/v/dsh-ntfhjs.svg)](https://www.npmjs.com/package/dsh-ntfhjs)

暖通负荷计算插件。给 DeepSeek Harness 用，装完直接多出 8 个技能和左侧栏原生「负荷计算工作台」（v2.2.0 起内置围护 v7 / 室内热源 v18 参数录入，在页面内编辑草稿、校验、发布和核对重算提示；v2.1.2 起项目目录与导出目录都能用原生「选择文件夹…」；v2.1.1 起把 05 口径警告贯通到界面并提供真实重新生成；v2.1.0 起接入真实后端；v1.1.0 起自带启动自检）。

> **本包是 1.1.1「重建版」的延续**：2026-12-03 磁盘事故后按 12-02 的体检报告 + 已恢复的文件 + 规范原文重建，之后逐版迭代到 1.6.0。
> 每个版本改了什么，见 `docs/DETAIL.md` 的版本小节。
> `package.json` 里 `"files"` 已含 `src/ntfhjs/skills`（技能与 assets 随包走）。

## 装完能干什么

| 技能 | 干什么 | 自带工具 |
|---|---|---|
| `read-cad-drawing` | 读 DWG：先读矢量文字，再渲染看构造，OCR 兜底 | `dwg_dump.py`、`ocr_img.py` |
| `extract-ac-rooms` | 平面图里框出空调房间、算面积、回写 DWG、按围护类型染三色 | `ac_rooms.py`、`envelope_lines.py`、`draw_boxes.py` |
| `load-calc-envelope` | 冷/热负荷公式分流、逐时系数查表、K 值取法、**节能合规校验** | `check_compliance.py` |
| `load-std-library` | 查 GB50736 / GB50189 等条文，给书内页与 PDF 页 | `std_grep.py` |
| `load-book-format` | 工程计算书格式（15 列逐时） | — |
| `room-load-detail` | 单间房《房间负荷计算明细》填写与复核（v7 模板，24 列逐时） | `fill_room_detail.py`、`verify_detail.py` |
| `load-input-tables` | 围护 v7 / 热源 v18 什么时候录入、哪些格子预填、房间功能候选 | `fill_enclosure.py`、`fill_heat.py`、`classify_rooms.py` |
| `cad-batch-edit` | **在 DWG 上批量改图**：换层/改色、删旧编号、写面积、重编号、改线宽 | `cad_batch.py`（`--stats` / `--lisp` / `--verify`） |
> `edit-tianzheng-ldb` 已拆为独立技能，源码在 `E:\yingyong\dsh-work\edit-tianzheng-ldb\`，不在本插件中打包或注册。

前七个技能串成九步主流程：读图 → 城市参数 → 房间框选 → 围护染色 → 门窗标注 → 工作台围护参数录入 → 节能合规校验 → 围护负荷 → 工作台室内热源录入 → 室内热源 → 房间明细 → 工程计算书；
`cad-batch-edit` 是横插在「房间框选」之后的那一步：框画完了要交回一张干净、编号统一的 DWG 时用它。

## v2.2.0：参数录入工作台

「负荷计算工作台」新增“参数录入”页面，直接在 DSH 内填写并保存 **围护结构参数录入表 v7** 与 **室内热源参数表 v18**，不用再把 Excel 手工回传。真实模板仍从配置的 `dataDir\模板\` 读取；首表分别只处理「围护参数」A5:AF44 与「参数录入」A6:AH50，模板的只读公式列、样式、数据验证及其余工作表保留。

1. 在工程详情的“参数录入”点导入/重新读取，工作台读取固定交接文件（或从真实模板建立工作副本）并显示字段、只读列、选项、错误与警告。Agent 可用 `fill_enclosure.py` / `fill_heat.py` 为尚不存在的固定交接文件预填图纸可算项和功能候选；一旦工作台接管，不再允许脚本覆盖同一路径。
2. 点“保存草稿”：所有修改先写工程隔离的草稿副本，不写正式录入表；切换工程、重开页面、放弃草稿都不会串到其他工程或覆盖已发布版。放弃草稿必须二次确认，之后回到上次发布版（从未发布则为模板/初始交接版）。
3. 工作台按模板真实列位与选项做字段级校验：必填、数值/范围、模板下拉及热源 C→D 的功能匹配、房间唯一性、客房/病房 G 人数例外、照明/设备成组预警、幕墙 SHGC 提醒等分别显示为错误或警告。能力只覆盖两张录入表的首表，不进行最终暖通计算，也不把警告当成已通过下游核算。
4. 只有“发布”会把通过校验的草稿原子写入固定交接路径：`<工程目录>\工作台记录\输入\围护结构参数录入表_v7.xlsx` / `室内热源参数表_v18.xlsx`。发布保留模板其余内容和工作簿保真，写前检查基线哈希及文件占用/外部修改，失败不破坏旧已发布版。Agent 只读取这两个固定路径的最新已发布结果；草稿与初始预填文件不是正式成果。
5. 保存草稿不改正式交接表。发布只改允许的输入格、保留模板公式，并清掉旧公式缓存、设置 Excel/WPS 打开时重算，不把旧缓存当新计算结果；本轮没有实际执行桌面重算。后续计算前请用 Excel/WPS 打开已发布文件重算，并核对界面中的方向性警告与来源。实际工作台的数值/错误/警告以模板、服务返回为准，前端不自行计算负荷。

核心实现位于 `src/workbench/core/parameters/`（`schema.ts`、`ooxml.ts`、`zip.ts`、`service.ts`），界面在 `src/workbench/ui/parameters/`。设计边界见 [`docs/workbench/AGENT_CONTRACT.md`](docs/workbench/AGENT_CONTRACT.md)，测试证据见 [`docs/workbench/ACCEPTANCE-09.md`](docs/workbench/ACCEPTANCE-09.md) 的参数工作台章节。

## v2.1.0：内嵌负荷计算工作台

装好后，DSH 左侧栏会出现**负荷计算工作台**。它不是独立服务器，也不是模拟数据演示页：页面通过 DSH 同源 Host 路由连真实项目库/阶段指引/简略表/房间计算书服务，读写你选择的真实工程目录。

### 怎么用

1. 打开「负荷计算工作台」→「新建项目」，填写项目名和项目目录。目录可以点「选择文件夹…」在本机文件夹窗口里选（选择结果会回填为**绝对目录**），也可以继续直接手填绝对路径；不存在的目录会自动创建；已有目录只绑定，不删除或覆盖原有文件。已有同名/同目录工程会被拒绝。
2. 一个项目一份独立进度与目录。工程详情按八阶段展示当前阶段、完成数量、推荐提示词与产物；点「复制提示词」只写剪贴板，不会自动发送给 Agent 或自动改文件。
3. 实际完成后，有 `ntfhjs_workbench_report_stage` 工具能力的 Agent 可按提示词如实回报；没有该工具或你已亲自完成时，可点「手动确认此阶段」。人工确认只记 `source:'user'`，不会被当成已验证产物，也不会自动完成后续阶段。等待资料、阻塞、已完成等状态按真实情况记录与显示。
4. 「结果与出书」读取 `<工程目录>\04_交付\负荷汇总.xlsx`。目录/文件由你提供；缺失或不合法时页面会给出真实原因。表格可排序、筛选，均只影响显示，不改源表。
5. 简略表中能在 `<工程目录>\03_负荷\` 找到对应房间负荷参数 JSON、且运行环境工具链齐全的房间才能勾选生成；页面同时说明哪些房间「不可用」及原因。点「生成所选房间计算书」才启动真实任务。生成结果自带口径评估：无警告且 `needsReview:false` 时才是绿色「已有计算书，可复用」；有警告则黄色「已生成，待核对（N 项）」，逐条列 message、来源（输入口径/生成器/旧记录未评估）与依据/技术代码，文件仍可打开，但确认前不要直接使用。需要复核时点房间旁「重新生成并复核」或勾选待核对房间批量执行，会以 `regenerate:true` 真正重新调用 fill/verify；新结果仍警告则保持黄色，只有新结果无警告才转绿。过期后需重新生成。这里出的是**按房间的负荷计算明细**，不是自动生成项目级《工程计算书》。
6. 生成成功后可填一个绝对导出目录（同样可点旁边的「选择文件夹…」选取本机文件夹并回填），点「导出 N 间成功计算书」。只导出本次真正写出的成功文件；待核对文件会在导出汇总和每个文件上继续显示黄色待核对数量与逐条警告，导出不会清除警告；目标已有同名文件时停止该文件并提示，不会静默覆盖。若只改了房间参数、摘要文件没变，点结果区的「刷新状态」重新核对。
7. 重启 DSH 后工程库与阶段进度仍在（数据在工作台 `workbench` 目录，不在页面内存）。刷新页面后需要重新读取简略表/计算书状态；已登记可打开文件在重新读取有效产物后恢复。

### 数据路径与配置

工作台沿用原插件的数据根 `dataDir`（默认 `%USERPROFILE%\.dsh\ntfhjs`）：

- 工作台自己的项目索引/进度：`<dataDir>\workbench\`；
- 房间计算书生成器用的数据库：`<dataDir>\_data\城市气象库.json`、`规范参数库.json`、`规范索引.json`（v2.1.0 修正了装配时漏掉 `_data` 这一层的问题）；
- 国标、模板与技能仍在原来的位置，不复制、不移动；`skillsDir`、`python` 等原配置继续生效。

### 使用边界

- 真实生成依赖原技能的 Python/模板/数据依赖。缺依赖时页面显示缺哪项、哪个房间不可用，不会编造计算书或退回模拟数据。
- **Edge 请对这个站点关闭自动翻译。** 浏览器翻译会改写 React DOM，点击复制等动态更新可能报 `insertBefore` 错并使主内容空白；关闭「始终翻译」后刷新即可。这是浏览器兼容注意项，不是数据损坏。
- 原生「打开当前计算书」使用 DSH 官方桌面能力并只登记本次真实落盘的文件；桌面关联程序能否实开取决于你的 Windows 安装与 DSH 版本。自动化的注册/调用单元测试不等同于桌面实开验收。
- 2.2.0 为当前本地候选（在 2.1.2 上新增真实 v7 / v18 参数录入工作台）；2.1.2 是上一个已知候选（原生文件夹选择器）；2.1.1 是更早的修复候选；2.1.0 因待核对警告未贯通和缺少真实重新生成入口被拒收。旧包与旧标签均原样保留。安装验证、完整验收矩阵、未验证项与证据见 [`docs/workbench/ACCEPTANCE-09.md`](docs/workbench/ACCEPTANCE-09.md)。

### v2.1.2 文件夹选择摘要

- 项目目录与导出目录旁都提供「选择文件夹…」按钮。桌面 DSH 优先使用其注入的原生选择器；没有桌面能力时若官方 `uiWorkspace.pickDirectory` 可用则用它，返回取消（`null`）时保留原输入。没有选择器能力的宿主不会出现按钮，仍可直接手填绝对路径。
- 选择过程中锁定相关按钮与表单并显示「正在选择…」；选择成功后把返回的绝对路径去掉首尾空白回填到原输入框，由原有校验与提交逻辑处理；取消不改原值；选择失败在字段旁显示可读错误，同时仍可修改手填路径后继续提交。选择器只返回目录，不自动创建项目、不自动导出。
- 自动回归新增 `directory-picker` 解析/注入测试 4 项、项目对话框 3 项、导出目录 1 项，共 **198/198** 通过；构建与类型检查通过。隔离真机确认两种对话框都实际弹出了 Windows 原生文件夹选择窗口（`Select Workspace Directory`）；当前会话对 DSH 桌面窗口的自动操作授权未获准，所以原生窗口内点选后的回填与提交未在真机完成，由真实 React 事件的自动测试覆盖，详见验收文档。

### v2.1.1 修复摘要

- 公共契约 `RoomSheetWarning` / `RoomSheetReviewFields`（可选 `warnings`、`needsReview`）覆盖房间当前状态、任务项、任务汇总、导出文件；host/RPC/client、mock 与最终 `dist/workbench` 浏览器包同步重建。`warnings` / `needsReview` 的来源与判定仍由 05 计算，UI 不改公式、不消解警告。
- `StartRoomSheetsInput.regenerate?: boolean` 默认 `false`，非布尔值 `INVALID_INPUT`；仅 `regenerate:true` 跳过 current 复用，真实重新执行 fill/verify，只有新结果校验通过才原子替换记录，失败保留旧记录。新结果仍警告保持待核对，无警告才转绿；没有“忽略全部警告”的假确认。
- 真机隔离复验：1F-01、2F-05 原有记录都显示黄色「已生成，待核对（8 项）」并逐条展示 8 条警告；批量重新生成任务真实运行（任务 `40017b5d-5bb5-41cc-b37c-2b15b398f5b4`），完成后仍为「生成完成，2 间待核对」，两记录产物目录与哈希更新、`warnings` 仍为 8；导出 2 个文件逐个显示「待核对（8 项）」。自动回归 **190/190** 通过，类型检查与重建通过。

## 安装

在 DSH 里 **Plugins → Add plugin**，选这个包所在目录；或者把 `dsh-ntfhjs` 目录整个复制到

```
%USERPROFILE%\.dsh\profiles\<你的 profile>\node_modules\
```

再在 profile 的 `package.json` 的 `dsh.profile.bundles` 数组末尾加上 `"dsh-ntfhjs"`，重启 DSH。当前离线发布候选是仓库外的 `release\11-ntfhjs-2.2.0\dsh-ntfhjs-2.2.0.tgz`（`pnpm pack` 产物）；解包后选包目录，或按你所用包管理器的本地 tarball 方式安装。**本仓库没有自动发布到 npm。**

## 装完怎么确认它好了

插件启动时做一次自检，结果写进 `%USERPROFILE%\.dsh\ntfhjs\_install\last-sync.json`：

- 同步了哪几个技能、各写了几个文件、删掉了哪些陈旧文件
- 用的是哪个 Python（**优先选带 `ezdxf` 的那个**，Windows 商店的 0 字节 `python.exe` 会被跳过）
- 依赖数据 10 项是否齐（国标 3 / 模板 4 / `_data` 3，模板只认最新版）

技能同步的规矩：
- 只覆盖**带本插件标记**（`.ntfhjs-installed.json`）的技能，别人同名的技能不动；
- 覆盖前如果发现目标技能被手改过（mtime 晚于标记时间），先备份到 `<skills>\.ntfhjs-backup\<技能>-<时间>\`；
- 升级不会留下废弃文件：包中已删掉的脚本会被清掉，`__pycache__`、`.pyc` 不会被复制。

## 依赖数据（必须单独解压）

技能里的国标、手册、模板不随插件走，另有一个 **ntfhjs-deps-1.5.6.zip**（约 291 MB，数据自 v1.5.6 起没变，1.6.0 沿用）。
把它解压到：

```
%USERPROFILE%\.dsh\ntfhjs\
```

解压后应该是 `%USERPROFILE%\.dsh\ntfhjs\国标\`、`\模板\`、`\_data\` 三个目录。
没解压时插件能加载、技能能读到，但脚本找不到 PDF 和模板。

注意 `\模板\` 里的《房间负荷计算明细》是 **v7**，**它属于依赖包，必须跟着依赖包一起发**（`DATA_ITEMS` 会检查这一项，缺了依赖数据就只有 9/10）；技能 `room-load-detail\assets\房间负荷计算明细_模板v7.xlsx` 是同一份文件的副本（sha256 一致），两处都留：一处给用户直接打开，一处给脚本默认读。v4/v5/v6 已停用，老电脑上留着会主动提示你删。

《围护结构参数录入表》现行 **v7**（首表 `围护参数`、A–AF、40 间），须在房间/围护识别与门窗落位复核定稿后交给用户在工作台确认；`fill_enclosure.py` 按 v7 真实列位只预填图纸可确定的项目，不猜 K、温湿度、外门等用户字段。**旧 v6/v4 是旧档，别再发或按旧列位写。**《室内热源参数表》现行 **v18**（首表 `参数录入`、A–AH、45 间），在围护负荷与合规复核之后由用户在工作台确认/录入；旧 v17 不再作为输入。发放时序、字段分工与预填边界见 [`docs/workbench/PARAMETERS.md`](docs/workbench/PARAMETERS.md)。

## Python 与库

插件本体是纯 Node，不需要 Python。**但技能里的脚本要**：

| 脚本 | 需要的库 |
|---|---|
| `extract-ac-rooms/tools/*.py` | `ezdxf`、`shapely`、`opencv-python-headless` |
| `read-cad-drawing/tools/dwg_dump.py` | `ezdxf` |
| `read-cad-drawing/tools/ocr_img.py` | `rapidocr_onnxruntime`、`onnxruntime`（缺了脚本会告你 pip 命令，不抛栈） |
| `room-load-detail/tools/*.py` | `openpyxl` |
| `load-std-library/tools/std_grep.py` | `pymupdf` |
| `load-calc-envelope/tools/check_compliance.py` | 只用标准库 |

装库（国内用阿里云镜像快）：

```
pip install -i https://mirrors.aliyun.com/pypi/simple ^
    ezdxf shapely opencv-python-headless openpyxl pymupdf xlrd rapidocr_onnxruntime onnxruntime
```

插件启动时会在日志里打印它选中的 Python 路径与「CAD 库齐不齐」；找不到就提示你设 `NTFHJS_PY` 或插件配置里的 `python`。

## 外部依赖

读 DWG 图纸是**可选**能力，两条通道有一条能用就行：

| 通道 | 依赖 | 用途 | 缺了会怎样 |
|---|---|---|---|
| `dxf`（默认优先） | AutoCAD 2018+ 的 `accoreconsole.exe`；`ezdxf` | DWG → DXF → 读文字/几何；回写 DWG | 报「找不到 AutoCAD」并列出探测过的位置，退出 2 |
| `mcp` | `dwg-mcp-server.exe` + `dwg-worker.exe` + `libiconv-2.dll` | 不起 CAD 直接解析 DWG | 报「找不到 dwg-worker.exe（只有 server 跑不起来）」 |

- CAD 路径**不用手配**：插件配置 `acad` → 环境变量 `NTFHJS_ACAD` → Windows 注册表（含 WOW6432Node/HKCU）→ 常见安装目录 → PATH，找到后先空跑一次确认能用。实测本机从注册表找到 `D:\yingyong\cad\AutoCAD 2018\accoreconsole.exe`（装在 D 盘也能找到）。
- LT、中望、浩辰没有 `accoreconsole.exe`，只能让别人导 DXF。
- 一次看全：`python <技能目录>\read-cad-drawing\tools\dwg_dump.py --diagnose`。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `skillsDir` | `~/.dsh/skills` | 技能同步到哪 |
| `dataDir` | `~/.dsh/ntfhjs` | 国标/手册/模板在哪 |
| `overwriteSkills` | `true` | 插件升级时是否覆盖已有技能（只覆盖带本插件标记的） |
| `python` | 自动探测 | Python 解释器路径 |

## 已知限制

- 只覆盖矩形/正交房间；弧墙、斜墙要手工补。
- 幕墙按外窗式子算（GB50736 用词是"透明围护结构"），属 B 级换算。
- 夏季是否计渗透按"空调区维持正压"的惯例处理，属 C 级判断。
- `check_compliance.py` 两套表都录了：**甲类** GB50189 表 3.3.1-1~-6（按体形系数 + D 值 + 逐立面 WWR 档），**乙类** 第 3.3.2 条 + 表 3.3.2-1/3.3.2-2（单列 K，不按体形系数/D/WWR 分档，SHGC 只分热区不分朝向）。**温和地区乙类规范未给限值**，输入会退出码 2，别硬套甲类表。
- 读文字只有 DWG 一条稳路：DWG 先由 `accoreconsole` 转 DXF，再由 `ezdxf` 解析（`--via dxf`）；直接吃别人给的 DXF 时，天正/鸿业导出的图中文字段常被写成代理对象或乱码，读不到就先另存 DWG。
- `load-book-format` 自带 `tools/fill_book.py`：按 `rooms.json` + 侧车把数灌进工程计算书模板 v3，不再靠现场写脚本。

细节看 `docs/DETAIL.md`。

## 别人机器上装完不能用（按报错对号入座）

| 现场症状 | 真因 | 处置 |
|---|---|---|
| `FileNotFoundError: ...\.dsh\ntfhjs\规范参数库.json` | 老版本把 `{WORK}` 当数据根，实际在 `ntfhjs\_data\` | 1.1.0 已修；脚本会依次试 `<你给的>\`、`<你给的>\_data\`、`<上一级>\_data\`、`$DSH_HOME\ntfhjs\_data\`，全找不到会打印试过哪些路径 |
| `--template/--rooms/--city 给了没反应` | 1.0.0 是老脚本，没有 argparse | 1.1.0 全参数解析，`--help` 可见 |
| 明细只出冷负荷、热负荷空 | 1.0.0 没写热表 | 1.1.0 写热表 20–26 行 + C56–C61，并用 `--tn-winter` 等参数 |
| 依赖包 `模板\房间负荷计算明细_模板_v4.xlsx` 行号对不上 | 依赖包自 v1.3.2 起不再发 v4；v1.5.5 起技能按 v7 写死 | 用技能自带 `assets\房间负荷计算明细_模板v7.xlsx`；老电脑上留着的 v4/v5/v6 直接删掉 |
| `ERROR: No matching distribution found for ezdxf` | 解释器太新（如 3.15）没有轮子，或没网 | 在插件 config 里 `python` 指到 DSH 自带 3.12 运行时（启动日志里的「来自 bundled-runtime」那个路径）；或 `pip install --no-index --find-links <wheel目录>` |
| `[错] 找不到 DWG 解析服务` | 1.0.0 把作者机器路径写死 | 1.1.0 自动找 `%LOCALAPPDATA%\DWGMCPServer\current\`、`Program Files`、PATH；也可 `--server` 或环境变量 `NTFHJS_DWG_SERVER` |
| `spawn EPERM` | DSH 沙箱禁了子进程 | 语法自检会自动跳过（只记一条 warn），不影响同步；要跑脚本请给会话放开子进程权限 |
| 技能被覆盖回旧内容 | `overwriteSkills: true` 且包是旧快照 | 同步前会把被手改过的技能备份到 `.ntfhjs-backup\<技能>-<时间>`（每技能留最近 3 份） |

## v1.2.0：依赖数据不再靠用户猜路径

装完插件、第一次启动时，它会自己在数据目录里建好 `国标\ 模板\ _data\ _install\` 四个空目录，并写一份 `README.txt`，里面写清每个目录该放什么、当前绝对路径是哪条。用户把依赖包里的三个目录整个拖进去就完事。

另外多了一个只读工具 **`ntfhjs_status`**：

```
数据目录：C:\Users\<你>\.dsh\ntfhjs

依赖数据 0/10 项就位
缺：国标/GB50736、国标/GB50189、_data/城市气象库.json …
处置：把「ntfhjs 插件依赖」压缩包里的 国标/、模板/、_data/ 解压到 C:\Users\<你>\.dsh\ntfhjs

Python：D:\Python\Python315\python.exe（3.15.2，来自 PATH）
缺库：pymupdf、rapidocr_onnxruntime
处置："D:\Python\Python315\python.exe" -m pip install -i https://mirrors.aliyun.com/pypi/simple pymupdf rapidocr_onnxruntime
```

在会话里说「查一下 ntfhjs 依赖」即可。技能目录里的 Python 库探测用一次 `importlib.util.find_spec`，不执行脚本。

## v1.6.0：新增 `cad-batch-edit`（在 DWG 上批量改图）

房间框选完之后，通常还要交回一张干净的图：框挪到一个图层、旧编号和面积删掉、按统一规则重编号并在框里标面积。
这一步以前是现场敲 LISP，v1.6.0 把它固化成第 8 个技能。

- 工具 `cad_batch.py` 三种用法：`--stats`（数各层实体）、`--lisp 修改.lsp`（改图另存）、`--verify`（改完自动核对实体数）。
- 内置 accoreconsole 调用链：图纸复制到 ASCII 临时目录 → `.lsp` 按 **GBK** 写 → 先 `SECURELOAD 0` → `(load)` → `SAVEAS` 2018 → 复制回中文目录。
- 改完打印 `before / after / delta` 与逐层差值，改了什么一目了然。
- `FILEDIA / CMDDIA` 由 `cad_env.run_accore` 收尾还原，不会把你的 CAD 配置写坏。

实测：本机 14 274 个实体的天正图，改一次 **1.3 秒**；删 4 个实体后 `delta=-4`，逐层对得上。

## 从 GitHub 安装（分享给别人时照这段抄）

1. 打开仓库的 **Releases**，下载 `ntfhjs-deps-1.5.6.zip`（数据包，约 291 MB，不要下源码包那个）。
2. 克隆或下载本仓库，在 DSH 里 **Plugins → Add plugin**，选仓库目录（`package.json` 所在那一层）。
3. 把数据包里的 `国标\`、`模板\`、`_data\` 三个目录解压到 `%USERPROFILE%\.dsh\ntfhjs\`。
   插件第一次启动会把这个目录和三个子目录建好，里面的 `README.txt` 写着每个目录该放什么。
4. 重启 DSH。会话里说「查一下 ntfhjs 依赖」，或直接看插件启动日志里「依赖数据 10/10」那一行。

数据包固定地址（发布后替换成你的仓库）：

```
https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/latest
```

> 国标 PDF 和手册有版权，只在本机解压自用；仓库里不放 PDF，只放技能、脚本和模板。

## 许可 / License

本插件是**专有软件**（proprietary），不是开源软件，也不是 MIT。

- **允许**：下载、安装、在自己的电脑上运行；在你自己的工程项目里使用它算出的结果与表格；连同本许可原样转给你自己的同事。
- **禁止**：修改后对外提供、制作衍生版本对外发布、再分发（公开仓库 / 网盘 / 论坛 / npm 等任何包管理器）、销售或作为收费交付物的一部分、移除版权声明。

完整条款见仓库根目录 [LICENSE](LICENSE)。违反任一条款，许可自动终止。
计算结果须由具备相应资格的人员复核后方可用于正式设计。
