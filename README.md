# dsh-ntfhjs

[![npm](https://img.shields.io/npm/v/dsh-ntfhjs.svg)](https://www.npmjs.com/package/dsh-ntfhjs)

暖通负荷计算插件。给 DeepSeek Harness 用，装完直接多出 8 个技能（v1.1.0 起自带启动自检）。

> **本包是 1.1.1「重建版」的延续**：2026-12-03 磁盘事故后按 12-02 的体检报告 + 已恢复的文件 + 规范原文重建，之后逐版迭代到 1.7.0。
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
| `load-input-tables` | 参数录入表什么时候发、哪些格子预填、房间功能自动判定 | `classify_rooms.py` |
| `cad-batch-edit` | **在 DWG 上批量改图**：换层/改色、删旧编号、写面积、重编号、改线宽 | `cad_batch.py`（`--stats` / `--lisp` / `--verify`） |

前七个技能串成九步主流程：读图 → 城市参数 → 房间框选 → 围护染色 → 门窗标注 → 发围护录入表 → 节能合规校验 → 围护负荷 → 发室内热源表 → 室内热源 → 房间明细 → 工程计算书；
`cad-batch-edit` 是横插在「房间框选」之后的那一步：框画完了要交回一张干净、编号统一的 DWG 时用它。

九步流程的最后一步（工程计算书）交付完成并复核通过后，`load-book-format` 要求在给用户的最终回复中附一次问卷链接：https://wj.qq.com/s2/29113098/9pcb/ 。中途确认参数、发模板时不发送。

## 安装

在 DSH 里 **Plugins → Add plugin**，选这个包所在目录；或者把 `dsh-ntfhjs` 目录整个复制到

```
%USERPROFILE%\.dsh\profiles\<你的 profile>\node_modules\
```

再在 profile 的 `package.json` 的 `dsh.profile.bundles` 数组末尾加上 `"dsh-ntfhjs"`，重启 DSH。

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

技能里的国标、手册、模板不随插件走，另有一个数据包 **ntfhjs-deps-1.7.0.zip**（约 290 MB；模板更新为围护 v7、热源 v18，其余数据不变）。
把它解压到：

```
%USERPROFILE%\.dsh\ntfhjs\
```

解压后应该是 `%USERPROFILE%\.dsh\ntfhjs\国标\`、`\模板\`、`\_data\` 三个目录。
没解压时插件能加载、技能能读到，但脚本找不到 PDF 和模板。

注意 `\模板\` 里的《房间负荷计算明细》是 **v7**，**它属于依赖包，必须跟着依赖包一起发**（`DATA_ITEMS` 会检查这一项，缺了依赖数据就只有 9/10）；技能 `room-load-detail\assets\房间负荷计算明细_模板v7.xlsx` 是同一份文件的副本（sha256 一致），两处都留：一处给用户直接打开，一处给脚本默认读。v4/v5/v6 已停用，老电脑上留着会主动提示你删。

《围护结构参数录入表》现行 **v7**：**幕墙列改写 SHGC（SHGC＝0.87×SC）**、删除邻室（非空调）温度 J 列，并新增「围护结构详细」页（各朝向外墙/外窗/外门/玻璃幕墙、内墙与内窗分邻空调/非邻空调面积及邻室夏/冬温度）。和 v6 一样必须在第 3 步围护识别做完后发；`fill_enclosure.py` 按 v7 的 32 列写，并支持 `--env` 回填详细页。

《室内热源参数表》现行 **v18**：照明与设备改为按功率密度（W/m²）填写，`N(W)=功率密度×面积`，其余列位与 v17 相同。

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

## v1.7.0：模板 v7（围护 SHGC/详细页）+ 热源 v18（功率密度）适配

- 围护结构参数录入表 v7：删 J 列、幕墙列改 SHGC、补齐「围护结构详细」页；`fill_enclosure.py` 改写适配 v7 并新增 `--env` 写详细页。
- 室内热源参数表 v18：照明/设备按功率密度填写；`fill_book.py`、`fill_room_detail.py` 同时识别 SHGC 与功率密度字段（兼容旧的 SC / N）。
- 室内热源参数表 v18 新增「规范密度取值」参考页：汇总 2022 措施表 1.7.9、GB 50189 附录 B 与条文说明表 11/12、GB/T 50034-2024 的密度/散热散湿/LPD 取值，A3 横向一页，仅作取值参考，不参与输入与公式。
- 依赖清单、STALE 列表、打包脚本同步到 v7/v18，版本号 1.7.0。
- 2026-12-18 按《负荷计算踩坑总结》修复：照明暗装灯罩效率 `n0` 默认 0.35；设备按「电热/电动 + 单位面积功率」三类叠加；食物潜热按 `700 W/(kg·h)` 取 8.4 W/人并可按侧车比例拆分；人体散湿统一为 `qq·3600/2450`；计算书总负荷与峰值改由已写入分项重建，明细与计算书口径一致。

## v1.6.0：新增 `cad-batch-edit`（在 DWG 上批量改图）

房间框选完之后，通常还要交回一张干净的图：框挪到一个图层、旧编号和面积删掉、按统一规则重编号并在框里标面积。
这一步以前是现场敲 LISP，v1.6.0 把它固化成第 8 个技能。

- 工具 `cad_batch.py` 三种用法：`--stats`（数各层实体）、`--lisp 修改.lsp`（改图另存）、`--verify`（改完自动核对实体数）。
- 内置 accoreconsole 调用链：图纸复制到 ASCII 临时目录 → `.lsp` 按 **GBK** 写 → 先 `SECURELOAD 0` → `(load)` → `SAVEAS` 2018 → 复制回中文目录。
- 改完打印 `before / after / delta` 与逐层差值，改了什么一目了然。
- `FILEDIA / CMDDIA` 由 `cad_env.run_accore` 收尾还原，不会把你的 CAD 配置写坏。

实测：本机 14 274 个实体的天正图，改一次 **1.3 秒**；删 4 个实体后 `delta=-4`，逐层对得上。

## 从 GitHub 安装（分享给别人时照这段抄）

1. 打开仓库的 **Releases**，下载 `ntfhjs-deps-1.7.0.zip`（数据包，约 290 MB，不要下源码包那个）。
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
