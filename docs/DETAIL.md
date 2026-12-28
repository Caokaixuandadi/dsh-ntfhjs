# 暖通负荷计算（dsh-ntfhjs）

把「从建筑平面图到空调负荷计算书」这一整条链路装进 DSH：读图 → 框房间 → 染围护 → 算逐时 → 出明细 → 出计算书。

## 当前口径（v2.0.0，全文档以此为准）

下面的版本小节是各个版本当时的记录，凡是「依赖项数 / 技能数 / 模板版本 / 数据包名」跟这一节对不上的，**一律按这一节**：

| 项 | v2.0.0 现状 |
|---|---|
| 技能 | **8 个**（含 `cad-batch-edit`，第 2 步框选之后横插改图） |
| 依赖数据 | **10 项** = 国标 3 + 模板 4 + `_data` 3 |
| 模板 4 项 | `围护结构参数录入表_v7.xlsx`、`室内热源参数表_v18.xlsx`、`工程计算书_模板_v3.xlsx`、`房间负荷计算明细_模板v7.xlsx` |
| 明细模板 | **v7，必须进依赖包**（`DATA_ITEMS` 检查），技能 `room-load-detail\assets\` 另存同一份 |
| 数据包 | 随发行版提供的依赖数据；必须含上面四份现行模板（旧 v6/v17 等列为过期项，不再作为输入） |
| 参数录入方式 | **负荷计算工作台 → 参数录入**：围护识别后导入/预填 v7「围护参数」首表；围护/负荷阶段后处理 v18「参数录入」首表；用户在工作台校验、保存草稿并发布，Agent 只读 `<工程目录>\工作台记录\输入\` 的固定正式交接文件。不再通过 Excel 回收已填表 |


## 装好之后有什么

插件启动时会把 8 个技能同步到 `~/.dsh/skills/`，直接对 agent 说人话就能用：

| 技能 | 什么时候用 |
|---|---|
| `read-cad-drawing` | 拿到 DWG 施工图，要先看清图上有什么 |
| `extract-ac-rooms` | 把平面图里的空调房间框出来、算面积、回写 DWG 并三色染围护 |
| `load-calc-envelope` | 按 GB50736 算围护结构冷/热负荷，第 5 步做 GB50189 节能合规校验 |
| `load-std-library` | 查规范原文与页码（条文 → 书内页 → PDF 页） |
| `load-book-format` | 出整本《负荷计算书》（鸿业格式，15 列逐时） |
| `room-load-detail` | 按 v7 模板填单间明细并复核（24 列逐时，含每个输入格行号与验收基准） |
| `load-input-tables` | 在工作台参数录入阶段提供 v7/v18 预填工具：`fill_enclosure.py`、`fill_heat.py` 只创建尚不存在的交接文件，不覆盖已有文件；用户在工作台补齐并发布 |
| `cad-batch-edit` | 在 DWG 上批量改图（换层/改色/删旧编号/写面积/重编号），要交回 DWG 时 |

## 技能自带的脚本

| 技能 | 脚本 | 作用 | 退出码约定 |
|---|---|---|---|
| `read-cad-drawing` | `tools/dwg_dump.py` | DWG 文字导出（`type/handle/layer/layer_handle/x/y/text`） | 0 成功 / 2 缺解析服务 |
|  | `tools/ocr_img.py` | 图片 OCR（rapidocr，离线中文） | 0 / 2 缺依赖 |
| `extract-ac-rooms` | `tools/ac_rooms.py` | 栅格封洞框房间，出 `ac_rooms.json` + `rooms_final.json` + 预览图 + DWG | 0 / 2 参数错 |
|  | `tools/envelope_lines.py` | 围护边分色（外墙/内墙1/内墙2）并回写 DWG | 0 / 2 |
|  | `tools/draw_boxes.py` | 只画框回写 DWG（不跑栅格的快速通道） | 0 / 2 |
| `load-calc-envelope` | `tools/check_compliance.py` | GB50189 节能合规校验（体形系数、WWR 八档 K/SHGC、屋顶透明部分） | **0 通过 / 1 超限 / 2 参数不全 / 3 有缺项** |
| `load-std-library` | `tools/std_grep.py` | 全规范 PDF 全文检索 + 索引命中 | 0 命中 / 1 无命中 / 2 环境问题 |
| `room-load-detail` | `tools/fill_room_detail.py` | 按 v7 模板填数并写 `.verify.json` 侧车 | 0 / 2 |
|  | `tools/verify_detail.py` | 结构与算术双检（公式、行号、指标、新风、内围护恒定） | 0 全过 / 1 有偏差 / 2 侧车不全 |
| `load-input-tables` | `tools/classify_rooms.py` | 房间名 → 功能关键词判定，三档置信度 | 恒 0（待确认清单单独打印） |
|  | `tools/fill_enclosure.py` | 从 v7 模板生成围护预填版：只填 A 房名/C 面积及图纸明确的 B 楼层/D 净高/L SHGC；保留公式列、只读列、样式和验证 | 0 成功 / 非 0 失败（不覆盖已有输出） |
|  | `tools/fill_heat.py` | 从 v18 模板生成热源预填版：A 房名、D 功能候选；其余字段须用户在工作台确认 | 0 成功 / 非 0 失败（不覆盖已有输出） |
| `cad-batch-edit` | `tools/cad_batch.py` | 在 DWG 上跑 LISP 改图并另存：`--stats` 数实体 / `--lisp` 改图 / `--verify` 核对实体数 | 0 成功 / 1 改图失败 / 2 环境缺失（缺 ezdxf 或 accoreconsole） |

## 依赖数据要另外装

插件本身不含 PDF 和 Excel（几十到几百 MB），另外发布一个 **`ntfhjs插件依赖.zip`**，解压到：

```
%USERPROFILE%\.dsh\ntfhjs\
├─ 国标\        9 份：GB50736、GB50189、GB55015、GB55016、GB/T50034、GB51251、技术措施节能专篇、技术措施2009、陆耀庆手册
├─ 模板\        围护结构参数录入表_v7（首表「围护参数」A5:AF44，50 列）/ 室内热源参数表_v18（首表「参数录入」A6:AH50，C=建筑类型、D=功能、E=时段、F=使用时段备注、G=人数/公式；AG 食物散热量 / AH 食物散湿量）/ 工程计算书_模板_v3（每块 20 行：10 个负荷源 + 19/20 行小计）/ 房间负荷计算明细_模板v7 —— 只放这四个最新版（明细 v7 与技能 assets 同源）
└─ _data\       城市气象库.json（576 KB，含热工分区与冬夏参数）、规范参数库.json（逐时表/CLQ/水蒸气表）、规范索引.json（61 条已核条文）
```

解压后重开一次 DSH，插件启动日志会打印「依赖数据已就位」（围护 v7、热源 v18、计算书 v3、明细 v7 共四份模板）。工作台参数录入只读取 `dataDir\模板\` 中的真实 v7/v18；也不以旧的启动诊断缓存代替实际文件存在性检查。

没解压也能用——只是查规范、读气象参数时 agent 会让你先补文件。

## 配置项

在插件设置里可改（都有默认值）：

| 键 | 默认 | 说明 |
|---|---|---|
| `skillsDir` | `~/.dsh/skills` | 技能同步到哪 |
| `dataDir` | `~/.dsh/ntfhjs` | 依赖数据根目录 |
| `overwriteSkills` | `true` | 升级插件时是否覆盖同名技能 |

## v1.1.0 修了什么

- 技能同步引擎：删陈旧文件、别把 `__pycache__` 带进去、覆盖前备份被手改过的技能（详见 README「装完怎么确认它好了」）。
- 技能快照与已装副本对齐（此前包内是「八步」旧版，会被回灌覆盖掉「九步」改进）。
- `load-calc-envelope` 补上缺失的 `check_compliance.py`（原本 SKILL.md 引用了不存在的脚本）。
- `room-load-detail` 的两个脚本从「练习2 一次性 demo」改成通用工具（模块顶层不再 `makedirs`/`json.load`，参数化城市与房间）。
- `read-cad-drawing`、`extract-ac-rooms`、`load-std-library`、`load-input-tables` 的脚本 bug 与文档不一致逐条修掉（详见各 SKILL.md 的坑表）。

## 已知限制

- 插件只带技能和脚本，**不带 CAD 引擎**：DWG 转 DXF 用 `accoreconsole`（AutoCAD 2018，路径可用 `NTFHJS_ACAD` 覆盖）或 ODA File Converter；没有 CAD 时框选只交 DXF。
- `dwg_dump.py` 要本机有 `dwg-mcp-server.exe`；DXF 走 libredwg 会掉中文，读文字一律用 DWG。
- `check_compliance.py` 甲类查 GB50189 表 3.3.1-1~-6（体形系数 + D 值 + WWR 档），乙类查第 3.3.2 条表 3.3.2-1（屋面/外墙/架空楼板/车库顶板）与表 3.3.2-2（外窗/屋顶透光，K 单值、SHGC 分热区不分朝向）；温和地区乙类规范未给限值 → 退出码 2。
- 冬季热负荷脚本只算到**基本耗热**（式 5.2.4）；附加耗热与附录 F 渗透按现场在表内 28–52 行补。
- 国标 PDF 受版权保护，随依赖包提供仅用于本地计算查表。

## v1.2.0：空目录自己长出来，缺什么一问就知道

- 插件启动时把 `国标\`、`模板\`、`_data\`、`_install\` 四个空目录建好（已存在就不动），并在数据目录写一份 `README.txt` 说明每个目录该放什么、当前的绝对路径是什么。用户装完插件就能看到「该往哪拖」。
- 新增工具 **`ntfhjs_status`**：只读，返回数据目录、10 项依赖的到位情况、Python 解释器与 6 个 Python 库（openpyxl / pymupdf / ezdxf / shapely / cv2 / rapidocr_onnxruntime）缺哪个，以及对应的 `pip install` 命令。新机器、脚本报缺文件、开新会话前都可以先问它。
- 8 个技能开头都加了同一条硬规矩：依赖目录不存在就停手，不许猜路径或现造文件，直接用 `ntfhjs_status` 的话术告诉用户缺什么、放哪里。
- 启动自检的 `last-sync.json` 增加 `skeleton`、`python.libsChecked`、`python.missingLibs`、`python.pip` 字段。

## v1.3.0：任何城市的逐时参数、非使用时段折叠、附录 H 时序纠错

**新增 `load-calc-envelope\tools\city_params.py`**（纯标准库，不联网、不读 PDF）
- `python city_params.py 北京 [--json] [--mass 轻质|重质] [--order 8-7|1-24]`：一次给齐设计参数、地面温度、
  `t_wlc` 24 值、`C_clc` 东南西北、`D_jmax`，每项带来源与置信度 A/B/C。
- 城市名容错（`北京` / `北京市` / `北京市|北京`）；重名城市列候选，不猜。
- 缺行时按表H.0.3 注的适用范围借 上海/北京/广州/西安 行、`t_wlc` 借长沙行、`D_jmax` 借长沙列，并打印警告。
- `t_wlq` 的近似改成「用长沙自己标定 t_wlc≈a+b·t_sh，再套到目标城市」（B 级），比直接代长沙行靠谱。

**修掉的错误（比原 bug 严重）**
- **附录 H 的表是 1:00—24:00，明细模板是 8:00—次日 7:00**：旧版原序写入，所有 t_wlq / t_wlc / C_clc
  被整体前移 7 小时（外墙温度峰跑到 21:00）。现在统一 `table_to_8507()` 旋转 7 位；
  房间 JSON 里给的 `t_wlq` 一律按 8:00 起写（别再手工转）。
- **地面**：给了负温（冬季 twn）时夏季会算成 −6 kW；现在按室外日平均温度比，并告警提示把邻空调房间写进 `slab`。
- `B16/B17/B18` 的「来源」文案不再写死「表H.0.2 本城市行」，改成真实借用了哪一行。

**新增非使用时段折叠（bug 3）**
- 房间 JSON 写 `"use_hours": "8:00-18:00"`（或 `--use-hours 8-18`），脚本照算满 24 列，
  只把非使用时段列隐藏，并在 184 行写注 7；侧车 JSON 仍全 24 列，复核不受影响。
- 计算书（`load-book-format`）15 列结构不动，非使用时段填 0 并加注。

**其他**
- 控制台与汇总表增加「峰值时刻」列；`--mass` 选表H.0.3 的房间类型（默认轻质）。
- 表头时刻对照、折叠规则、时刻口径都写进了三个 SKILL.md。

## v1.4.0：使用时段备注列、时段起点平移、附录 H 逐时表摘录

**新品模板 `室内热源参数表_v17.xlsx`（模板目录）**
- 在 E「房间使用时段」后面插了一列 **F「使用时段备注」**：E 列只能选「N 小时（8:00 起算）」的默认窗口，
  真实时段不是 8:00 开始时（12:00-16:00、14:00-19:00……）在 F 列写具体起止时间；不写就按 E 的默认窗口算。
- 列位后移一格：G 人员密度/人数、H 劳动强度、I 显热、J 潜热、K 散湿、L φ、M 最小新风量，N 以后照明/设备，共 34 列（A–AH）、数据行 6–50。
- v16 的 E6:F50 下拉被插列拉宽的问题已用 COM 重建 `E6:E50`（列表里第一项是「5 小时（8:00-13:00）」）。

**修掉的真错：使用时段起点不是 8:00 时，逐时系数没平移**
- C_LQ（人体）、照明 X、设备 X、食物 X 都是「从开机/开灯/进人起算的持续时间 τ−T」的函数，
  起点一变整条曲线必须跟着移。以前不管几点开始都用 8:00 起算的曲线 → 5 小时房间（12:00-16:00）的峰值时刻全错。
- 现在 `compute_room()` 算 `offset = (起始小时 − 8) mod 24`，把四条曲线整体 `shift_profile()` 平移，
  侧车 `meta.offset_h` 留痕、控制台提示「使用时段从 12:00 开始，逐时系数已整体平移 4 h」。
  **用户照 8:00 起算的表填参数，别自己挪数组。**
- `parse_use_hours()` 末端小时不含：`12:00-16:00` = 12/13/14/15 四点（与 E 列「5 小时（8:00-13:00）」的写法一致）。
- `hours_text()` 改成按 8:00 起算的日序合并连续时段，跨零点的折叠说明会写成 `16:00—08:00` 而不是两段。

**附录 H 逐时表（表H.0.2 / 表H.0.3 / 表H.0.4）摘录进度**
- 这些页在 GB50736 PDF 里是纯扫描页（pymupdf 取不到文字），必须 OCR 或人工读图；
  已装 `rapidocr_onnxruntime` 到 DSH 自带 Python 3.12 运行时，逐格转录后用印刷值校对。
- **已完成（2026-12-04）**：表 H.0.2 `t_wlc` 36 城 × 24 时刻全表、表 H.0.4 `D_jmax` 35 城 × 四向全表，
  写进 `_data/规范参数库.json` 的 `hourlyTables.window_heat_transfer_twc` / `hourlyTables.djmax`
  （扁平城市键 + `time_basis:"1:00-24:00（表内原时序）"` + `confidence:"A"` + `usage`）。
  校对锚点：长沙行与库内旧值逐格一致，长沙/北京 D_jmax 与表 H.0.4 印值一致。
  页号：**表 H.0.2 = PDF p259–260（书内 247–248）；表 H.0.4 = PDF p264（书内 252）**。
- **已完成（v1.5.0）**：表 H.0.3 `C_clc` 全表 32 行已按印刷值录入（见下节 v1.5.0），
  北京/西安/上海/广州 四组 × 轻/重质均可直接用，日射精度升到 **A 级**。
- 转录脚本：`merge_h_tables.py`（表H.0.2/H.0.4）与 `merge_cclc.py`（表H.0.3），
  都内置「24 值 / 相邻差 / 峰值时刻」断言；读图辅助 `h_web_extract*.py`、`h_cells*.py` 系列在 `.tmp/` 里，
  只作草稿，最终以人工读 2~3 倍放大图为准（扫描页 OCR 逐格准确率不足五成，别依赖）。

## v1.6.0：新增技能 `cad-batch-edit`（在 DWG 上批量改图）（2026-12-12）

- 新增第 8 个技能 `cad-batch-edit`，工具 `tools/cad_batch.py`（`--stats` / `--lisp` / `--script` / `--verify`）。
- 为什么要有它：`extract-ac-rooms` 能把房间框回写进 DWG，但「把框挪到一个图层、删掉旧编号与面积、按统一规则重编号并标面积」这一手以前只能现场敲 LISP，一晚上踩了四个坑（见下）。
- 固化下来的四条硬约束（写进 SKILL.md 铁律，别再重新踩）：
  1. `SECURELOAD` 必须在 `(load ...)` 之前置 0，否则 accoreconsole 只回一句「文件加载已取消」；
  2. `.lsp` 必须按 **GBK** 写盘、中文用字面量——AutoCAD 2018 的 LISP 字符串是 MBCS，`(chr 31354)` 会被截成 `31354 mod 256 = 122`（字母 z），图层名直接变乱码；
  3. `PROXYGRAPHICS` 绝不能动，置 0 会把天正代理图形剥掉（3.72 MB → 2.52 MB，图面就错了）；
  4. ezdxf 重建过的 DXF 再转 DWG 必然 `ErrorStatus=53`（ATTRIB 句柄与块定义对不上），DWG 交付链上不许做 ezdxf 重建。
- 调用链：图纸复制到 ASCII 临时目录 → `.scr` 只放 ASCII 行 → `(setvar "SECURELOAD" 0)` → `(load "edit.lsp")` → `SAVEAS 2018` → 判定输出文件稳定后结束进程（`_.QUIT` 会挂在提示上，实测白等 422 s）。
- `FILEDIA / CMDDIA` 一律由 `cad_env.run_accore` 收尾还原（含注册表快照回滚），手写 `.scr` 也必须补这两句。
- 验收：`--verify` 打印 `before / after / delta` 与逐层差值。实测本机天正图 14 274 实体，改一次 1.3 s，删 4 个实体后 `delta=-4`、`ROOM_01 4 -> 0`。
- 退出码：`0` 成功（核对差值只打印，改多改少由人判定）/ `1` 改图失败 / `2` 环境缺失（缺 `ezdxf`、`cad_env.py` 或 `accoreconsole.exe`）。
- 发布前一致性体检（v1.6.0 一并修掉，都是「代码已前进、文档没跟上」）：
  1. `DATA_ITEMS` 里明细模板仍是 `_模板v6`，而磁盘/数据包早已是 v7 —— 任何机器上 `ntfhjs_status` 都到不了 10/10；改回 v7，`STALE_TEMPLATES` 补 v6。
  2. 依赖项数在三处写成 9（`index.js` 头注释、`buildStatus` 注释、README「国标 3 / 模板 3 / _data 3」），实际是 10（模板 4）。
  3. `locale/zh.json`、`locale/en.json` 仍写「7 个技能」，并发不出 `cad-batch-edit`；改 8。
  4. 依赖包名有 4 种写法（`ntfhsjv1.4.0.zip`、`ntfhjs-deps-1.5.6.zip`、`ntfhsj 依赖`、`ntfhjs插件依赖`）；统一成 **`ntfhjs-deps-<版本>.zip`**，当前数据包 `ntfhjs-deps-1.5.6.zip`（1.6.0 只换插件，数据未变）。
  5. `scripts/build-data-zip.ps1` 的必需清单还是 计算书 v2 / 明细 v5（与 `DATA_ITEMS` 的 v3 / v6 又对不上），已改 v3 / v7，旧版进 `$forbidden`。
  6. README 说 `load-book-format` 不带生成脚本，实际早就带 `tools/fill_book.py`；说 `\模板\` 是 v4、技能用 v5，实际都是 v7；`REBUILD.md` 从未随包发布。
  7. 包内 7 个技能目录残留 `.ntfhjs-installed.json`（写着 1.5.6）会随 npm 包发出去，已删并加进 `.npmignore`；`__pycache__` 也清了。

## v1.5.6：明细「总冷负荷」显式含湿负荷潜热（2026-12-11）

- 「五、逐时负荷汇总」重排：显热分项（含人体显热、食物显热、新风显热）单列，**新增 251 行「湿负荷潜热（人体+食物+新风）」**，253 行合计 = `SUM(239:252)`；数值与 v7 初版完全一致（原来潜热藏在“人体/食物/新风”三行里，现在显式相加）。
- 3.5 湿负荷汇总、254/255 行标注改为“潜热已计入 251”，不再写“不计入冷负荷合计”。
- 计算书 v3 不受影响（其详表本来就分显热/潜热两行）。

## v1.5.5：明细模板 v7（食物拆显热/潜热、湿负荷汇总独立成表）（2026-12-11）

- **明细模板 v7**（`房间负荷计算明细_模板v7.xlsx`，冷负荷计算 262 行）相对 v6：
  - **3.4 食物**拆成 n / 显热 q_s / 潜热 q_q / X 四行（201–204），显热、潜热分别出逐时冷负荷（205/206）；
  - **3.1 人员**新增 **149 人体散湿 D_s**（模板公式 `=B142*B143*B146/700`，20.12.4）；
  - 新增 **3.5 湿负荷汇总**（207–212：人员 / 食物 / 新风 / 合计，kg/h）；**湿负荷不计入冷负荷合计**；
  - **四、新风** 220–236（湿负荷行 236）；**五、汇总** 237–256，新增“新风湿负荷 / 总湿负荷”两行，面积/峰值移到 **M256 / B256 / J256**；
  - 食物散湿仍写 210 行（C..Y）；211 行为公式 `=$F$236`；注 5 更新。
- **`fill_room_detail.py`**：食物按 `q_s`（默认 9）、`q_q`（默认 8.4）、`per_person_m`（默认 12）分算冷、湿负荷；湿负荷写侧车 `results.moisture`（people/food/fresh/total）；默认模板与全部行号切到 v7。
- **`verify_detail.py`**：结构检查坐标改为 239–252 / B253 / B256 / J256。
- **`load-book-format` 计算书不用动**：v3 模板的行号与 38 列不变。
- 数据包 `ntfhjs-deps-1.5.5.zip`；依赖目录与技能 assets 里的 **v6 明细模板删除**（v6 停用）。
- 回归：27 间办公全链重出明细（v7）+ 计算书（v3），`verify_detail.py` 除“工程名占位符”外无偏差；食物 fixture（餐厅，n=20/10）冷、湿负荷与 Excel COM 重算一致。

## v1.5.4：模板行文统一（详表小计标签换行、单位与病句、汇总表空行）（2026-12-09）

- **工程计算书 v3 五个详表**：房间小计 12 个标签原为字面量 `` `n ``（backtick+n，1100 格），一律改真换行并开 WrapText；
  标题分隔符 `_` → `——`（工程信息页/五张详表/简略表/汇总表 A1）。
- **工程信息页**：单位统一 `m2/KW/w/m2` → `m²/kW/W/m²`（B9/B10/B11、E23–H23）；J1 病句改
  「注：本计算书的行文方式部分参考了天正计算书，但不完全一致」；D57 去掉重复的符号 `F　`。
- **室内热源 v17**：`依据5-食物与散湿` B3 的 `（书内 p1558）  20.11` 双空格改 `；`。
- **`fill_book.py`**：房间参数汇总表写入 N 间后，把模板自带的示例行（只有序号的空行）整行清掉。
- 数据包 `ntfhjs-deps-1.5.4.zip`。

## v1.5.3：工程计算书模板 v3（食物拆两行、设备三种做法、汇总表瘦身）（2026-12-09）

- **工程计算书模板 v3**（`模板\工程计算书_模板_v3.xlsx`，由 v2 改造，8 个 sheet / 页面数不变，水印与 7 个 VML 保留）：
  - 五张「N 层负荷计算详尽表」由「一行一负荷源 + 小计占 14/15 行」改为**每间房 20 行**：
    第 5–14 行 10 个负荷源（围护结构 / 照明 / 人体·显热 / 人体·潜热 / 设备·电热 / 设备·电动 / 设备·单位面积 / 食物·显热 / 食物·潜热 / 新风），
    第 19 行「房间小计」标签、第 20 行值（不再覆盖第 14 行标签）；A5:A14、A19:B20 已重并，行高 43.95/22.05 对齐。
  - **食物拆两行**：显热 `n·9.0·X`、潜热 `n·8.4`（=2500·W_f/3.6，W_f 由 12 g/(h·人) 折潜热），
    `C_food_h` 写单位散热量、`C_food_mq` 写单位散湿量；依据表 8 的 C109–C111/D112–D113 已改成 9.0/8.4/12 口径（手册 20.11/20.12.3）。
  - **设备三种做法都写进模板**：电热设备 / 电动设备 / 单位面积功率各一行，出书时只填所选做法，另外两种填 0（由 `fill_book` 判定）。
  - **房间参数汇总表删掉 V（窗墙比南）、W（窗墙比北）、AA（使用时段备注）**，重排为 38 列（… Z 人数 / AA 劳动强度 / AB 显热 / AC 潜热 / AD 散湿 / AE 群集系数 / AF 最小新风量 / AG 照明型式 / AH 灯具功率 / AI 照明功率密度 / AJ 设备型式 / AK 设备功率 / AL 设备单位面积功率）；表尾注改「窗墙比按第 1 页核对，本表不再单列…未采用的两种设备做法负荷填 0」。
- **`fill_book.py`**：双版式——`_block_layout()` 按 B6 是否「人体·显热」认 v3（写 5..14 行、小计 19/20 行），否则按 v2 老逻辑；
  新增 `V3_SOURCES`、把人体系列同时挂「人体·显热/潜热」、食物拆 显热/潜热（有侧车逐时食物时按「潜热=min(n·g·2500/3600, 食物负荷)」拆，营业外为 0）、
  设备按 `equip_total`/`equip_n`+`equip_type`/`equip_area` 三选一自动选行；汇总表写 38 列（删窗墙比/时段备注）。
- **`fill_room_detail.py` + 明细模板**：3.4 食物新增 **A205「食物散湿 D（kg/h，D = n·g/1000）」** 行（逐时 C205–Z205，2 位小数），
  数值取 `results.moisture.food_kg_h`；技能 assets 里的明细模板（现为 v7）也补了 A205 标签。
- 回归：2 间餐饮示例书（T-01 餐厅 200 m²/72 人/20 就餐/g=12）小计 33.6 kW 冷 / 47.5 含新风 / 24.1 kg/h 总湿；
  27 间办公全链重出明细+计算书，`verify_detail.py` 除「工程名占位符」外无偏差，汇总表 38 列正确。
- 数据包随插件升到 `ntfhjs-deps-1.5.3.zip`（含计算书 v3，删除 v2）。

## v1.5.2：食物拆「散热量/散湿量」+ 湿球含湿量修正（2026-12-09）

- **室内热源参数表 v17**：食物从单列拆成 **AG 单位散热量（W/人，17.4）/ AH 单位散湿量（g/(h·人)，12）**，
  AG4:AH4 合并表头、AH5 表头两行、AH6–AH50 预填 12，列宽/格式照 AG；`依据5-食物与散湿` 补手册 20.12.3
  （`Dτ=0.012·nτ` → 12 g/(h·人)、`Qτ=700·Dτ` → 潜热 8.4 W/人，与 17.4 自洽）；13 张水印图片保留（用 Excel COM 改，openpyxl 会丢 drawing）。
  数据包需随插件一起更新为 `ntfhjs-deps-1.5.2.zip`。
- **`fill_room_detail.py`**：食物散湿 `D=n·per_person_m/1000`（kg/h，别名 mq_per_person/g_per_person；
  只给散热量时按 12 兜底并告警）；侧车 `results.moisture` 记 人体/食物/新风/合计 湿负荷（kg/h）；
  **修 `d_from_wb` 漏掉干空气显热项 −1.006·(t_db−t_wb)**：北京 33.5/26.4 ℃ 旧算 21.8 g/kg（应 19.1），
  新风湿负荷曾偏大 ~30%，与 `fill_book` 的含湿量口径不一致。
- **`fill_book.py`**：食物湿负荷改读 `room.food.per_person_m`（缺省 12，不再硬编码 12.3），
  缺值时回退到侧车 `results.moisture.food_per_person_m`；新风湿负荷在侧车有 `results.moisture` 且新风量一致时
  直接用侧车值，保证「明细 F229 新风湿负荷」与计算书「新风湿负荷列」逐间一致（总湿 = 人体 + 食物散湿 + 新风散湿）。
- 文档：`room-load-detail` / `load-calc-envelope` / `load-input-tables` 的 SKILL.md 同步食物两列与 g=12。

## v1.5.1：按《插件缺陷清单_2026-12-09》修复（2026-12-09）

插件把「缺陷清单 2026-12-09」里 30 项逐条修掉；数据包不变（沿用 v1.5.0 的 `ntfhjs-deps-1.5.0.zip`），升级只换插件目录。

- **计算书 `fill_book.py`**：小计 24 个值（含时刻 HH:MM）改写到第 15 行的子单元格，不再覆盖第 14 行中文标签；
  同一房间重复以最后一次为准并告警；房间按楼层顺序写入、写位溢出直接报错；人体显热/潜热/总三行 + 饮食分行；
  参数区（AA/AC 系列）回填、楼层/建筑类型/时段/人员密度、体积与体积指标；简略表列定位按表头名解析；
  新风/湿负荷缺失时重算补系列；缺侧车明细时告警；侧车 `detail[].blocks` 改用中文名。
- **房间明细 `fill_room_detail.py`**：不再覆盖 A 列房间编号与 D 列墙名（C 列写块小计，`w_add_rows` 在第 30–33 行的固定位置）；
  汇总第 56–61 行与 `verify_detail.py` 统一为「基本 C56 / 含修正 C57 / 附加 C58 / 渗透 C59 / 合计 C60 / 指标 C61」，
  C57 写明「含朝向修正」且等于 fill_book 用的 `fixed_heating`；外门附加并入附加区后从冬渗里扣除；按内门写面积；
  设备功率含电机效率 n4；夏季计算压力缺失时告警；缺净高时明确告警。
- **图纸链路**：`ac_rooms.py` 加 `--plain-text`、MTEXT 全角空格、最小像素可配、临时目录自动清理，并识别「待确认」；
  `envelope_lines.py` / `draw_boxes.py` 支持不依赖 CAD 的降级渲染；`dwg_dump.py` 的 auto 模式加超时；`classify_rooms` 未匹配返回 1。
- **规范查询**：`twl_lookup` 的 `per_page=16`、H.0.2 用 `to_day8`/`daily_range`、未知城市明确告警、未支持屋面不静默回退；
  `check_compliance` 的 WWR 缺失只告警（非甲类强制）、输出甲/乙类与结论、不因单项直接退出；
  `city_params` 支持直辖市/北京同义；`encl_lookup` 未知 code 拒绝并给候选。
- **插件壳 `index.js`**：`STALE_TEMPLATES` 过期模板列表、数据目录 v5→v6 提示；技能同步补 `.ntfhjs-installed.json` 标记后覆盖。

## v1.5.0：表 H.0.3 `C_clc` 全表录入

- 按 GB50736 附录 H 表 H.0.3（**PDF p260–262 / 书内 p249–251**，共 3 页，第 251 页下方
  还带「其他城市可按下表采用」的代表城市对照表）人工逐行转录 **32 行 × 24 时刻**：
  北京/西安/上海/广州 × 轻质/重质 × 东/南/西/北。
- 写进 `_data/规范参数库.json` → `hourlyTables.solar_clc.tables`（8 张表，每张 `{E,S,W,N}`），
  并把 `适用城市规则` 换成印刷表原文，`confidence` 由 C 升 **A**。
  旧的一组来源不明的 `上海_轻质` 四行已整体替换（`_deprecated` 里留了旧值备查）。
- `city_params.py` / `fill_room_detail.py` 都改成先读 `solar_clc.tables`，读不到才退回扁平键，
  因此**未转录城市仍能跑**，只是降为 C 级并打警告。
- 房间轻重质：房间 JSON 的 `mass`（或命令行 `--mass 重质`）决定取哪张表，默认轻质。
- 校对：北京轻质东向峰 0.58@10 时、南向峰 0.65@14 时、西向峰 0.60@18 时，
  与「东早、南午、西晚」规律一致；27 间回归全部通过 `verify_detail.py`（0 偏差）。

## 发布版 v1.3（2026-12-04）

这一版把今天所有改动收口成对外发布版本，`package.json` / `index.js` 的版本号统一为 **1.3.0**，
依赖包命名为 `ntfhsjv1.3.zip`（约 286 MB，解压出 `国标\ 模板\ _data\` + `README.txt`）。
注意：GitHub 会把附件名里的中文（如「依赖」）去掉，所以 Release 上的实际文件名是 `ntfhsjv1.3.3.zip`，本地打包名可以带中文。

包含：

- **室内热源参数表 v17**（`模板\室内热源参数表_v17.xlsx`）：A 房间名称 / B 备注 / C 建筑类型 /
  D 房间功能 / E 使用时段 / **F 使用时段备注** / G 人员密度（人数）/ H 劳动强度 / I 显热 / J 潜热 /
  K 散湿 / L 群集系数 φ / M 最小新风量 / **AG 食物单位散热量（W/人，17.4）/ AH 食物单位散湿量
  （g/(h·人)，12）**，数据行 6–50；13 张水印保留；依据5 补「20.12.3 食物散湿潜热在手册 PDF p1609 /
  书内 p1559」。v1.5.2 起食物拆成「散热量 + 散湿量」两列，湿负荷 = 人体 + 食物散湿 + 新风散湿。
- **附录 H 逐时表全部入库**（`_data\规范参数库.json` → `hourlyTables`）：表 H.0.2 `t_wlc` 36 城 × 24、
  表 H.0.3 `C_clc` 32 行（四城 × 轻/重 × 四向）、表 H.0.4 `D_jmax` 35 城 × 四向，均 A 级；
  列头是 1:00–24:00，脚本 `table_to_8507()` 旋转成 8:00→次日 7:00。
- **`city_params.py`**：任意城市查参数（458 城 + 表外城市四级回退：本城市 → 同省代表 → 同热工分区 →
  同纬度），带置信度 A/B/C 与警告；`--json / --mass / --order / --data-dir`。
- **7 小时时序纠错 + 地面负温**：明细/计算书不再整体错位；地面 `t_邻 < 5 ℃` 视为冬季误填，改按室外日平均。
- **非使用时段折叠与起点平移**：`--use-hours` / 热源表 F 列 → 隐藏非使用时段列、`offset_h` 平移
  C_LQ/照明/设备/食物系数曲线（用户照 8:00 起算的表填参数，脚本自己挪）。
- **工程计算书模板 v2**（`模板\工程计算书_模板_v2.xlsx`，8 sheet / 110 页）：计算依据按「2.外窗」三层版式
  统一、简略表带单位与面积、每层详尽表 20 块、房间参数表、房间参数汇总表。
- **`fill_book.py`**（`load-book-format/tools/`）：把 `rooms.json` + `*.verify.json` 侧车灌进模板 v2，
  自动填逐时 6 类负荷、房间小计 12 项、参数表、简略表、汇总表，并清掉未用的占位块。
- **打包脚本**：`scripts/build-data-zip.ps1` 改用 .NET ZipArchive 写**正斜杠**条目名
  （PowerShell 5.1 的 `Compress-Archive` 会写成 `国标\a.pdf`，别的解压工具会认成怪文件名），
  支持 `-Version` / `-ZipName` / `-OutDir`；必需项检查改成前缀匹配。

## v1.3.1：交付件不再带灰色示例字（bug 修复）

问题：`fill_book.py` 只写 `cell.value`，模板里示例值的**灰色斜体**字体随之保留，交付出去的
《工程计算书》里满是灰字；另外参数表有 9 类标签没被 `LABEL_KEYS` 命中（`群集系数 φ`、
`玻璃修正系数 C_s`、`内墙 (邻空调)`、`板 (邻空调)`、`内窗 / 内门`、`外遮阳修正 C_w`、
`内遮阳修正 C_n`、`综合修正系数 C_z`、`α_w (W/m²·K)`），这些格子连值都没写，灰示例数字原样留着。

修法三条：
1. 新增 `ink(cell)` / `setv(cell, value)`：写值的同时把字体刷成黑色（`Color(rgb='FF000000')`）、
   取消斜体，保留原字号与加粗；所有写值入口（逐时、小计、参数表、简略表、汇总表、清占位）都走它。
2. 新增 `label_lookup()` 三级匹配（原样 → 去掉括号/下划线/斜杠的宽松匹配 → 宽松后缀），
   把上面 9 类标签全部命中；`LABEL_KEYS` 不必再为写法差异挨个加别名。
3. 参数表写入前先把整片示例值清空并刷黑，本层没用到的块也连参数表一起清——交付件里
   既没有灰字，也不会残留 `0.45`、`0.9` 这种模板假数字。

验收：用北京5层办公 27 间重跑后，全工作簿「非空且灰色或斜体」的单元格 **0 个**（openpyxl 逐格扫
4 个工作表）；数值与侧车 JSON 对照一致。

## v1.3.2：依赖包只留最新版模板，路径全部改成可移植

问题：依赖包里同时躺着 `室内热源参数表_v15/v16/v17`、`工程计算书模板.xlsx` 与 `_v2`、
`房间负荷计算明细_模板_v4`，新用户不知道该用哪个；更糟的是 `load-book-format/SKILL.md`
把计算书模板写成 `{WORK}\工程计算书_模板_v2.xlsx`，而 `{WORK}` 解析成数据根目录
（`~/.dsh/ntfhjs`），模板实际在它的 `模板\` 子目录里 —— 别人的电脑上按文档走会找不到文件。

改法：
1. **模板只发最新版**：`模板\` 只保留 `围护结构参数录入表_v6.xlsx`、
   `室内热源参数表_v17.xlsx`、`工程计算书_模板_v2.xlsx`。v15/v16、旧 `工程计算书模板.xlsx`、
   `房间负荷计算明细_模板_v4.xlsx` 从依赖包与数据目录移除（明细模板到 v1.3.3 改为同时进依赖包，现行 v7）。
2. `DATA_ITEMS` 由 10 项降为 9 项（v1.3.2 当时；**现为 10 项：国标 3 / 模板 4 / `_data` 3**）；`dataReadmeText()` 同步，
   并写明「旧版可直接删，插件只认最新版」。
3. `STALE_TEMPLATES` 保留 v15/v16/明细 v4 的提示，并新增旧 `工程计算书模板.xlsx`，
   老用户升级后若还留着旧文件，`ntfhjs_status` 会提醒别用。
4. 技能文档里的模板路径全部改成 `{TPL}\…`；`fill_book.py` 的命令示例改成
   `%USERPROFILE%\.dsh\ntfhjs\模板\工程计算书_模板_v2.xlsx`（`{WORK}` 只用于
   `_install/last-sync.json` 这类数据根目录下的东西）。

可移植性验证（模拟「别人的电脑」）：新建一个只含当时 9 项依赖的干净目录，
只设 `NTFHJS_DATA` 指向它的 `_data`，然后跑：
`city_params.py 北京 --json` → 正常出参数；`fill_room_detail.py`（模板走技能 assets v7）
→ 出明细 + 侧车，`verify_detail.py` 复核通过；`fill_book.py --book <干净目录>\模板\工程计算书_模板_v3.xlsx`
→ 27 间全部写入。三处都没有依赖本机绝对路径。

## v1.3.3：明细模板 v5 也放进依赖模板目录（现行 v7，同一机制）

问题：`模板\` 里只剩围护 v4、热源 v17、计算书 v2 三份，用户打开数据目录找不到房间负荷计算明细的模板，
只能翻技能目录 `skills/room-load-detail/assets/`；而 `DATA_ITEMS` 也不检查它，缺了不会提示。

改动：
1. `模板\房间负荷计算明细_模板v7.xlsx` 与技能 `assets/房间负荷计算明细_模板v7.xlsx` **同一文件**（打包后 sha256 一致），
   两处都留：一处给用户直接打开/改写约束，一处给脚本默认读取。
2. `index.js` `DATA_ITEMS` 由 9 项增为 **10 项**（国标 3 / 模板 4 / `_data` 3，现行口径），`ntfhjs_status` 会一起检查；
   `dataReadmeText()` 改为「只放这四个最新版」，并写明明细 v7 与技能 assets 同源。
3. `scripts/build-data-zip.ps1` 的 `$required` 增加 `模板\房间负荷计算明细_模板v7`，旧版 `_v4` 仍在 `$forbidden` 里拦。
4. 版本号 1.3.3；依赖包改名 `ntfhsjv1.3.3依赖.zip`（模板 4 项，总条目 21）。GitHub Release 上实际保存为 `ntfhsjv1.3.3.zip`（附件名里的中文被去掉），直链 https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/download/v1.3.3/ntfhsjv1.3.3.zip

验证：解包后 `模板/` 4 项齐全；`房间负荷计算明细_模板v7.xlsx` 与技能 assets sha256 相同；
`fill_room_detail.py` 默认仍读技能 assets（技能目录永远随插件走），数据目录那份只是给人看/备查。

## v1.3.3 正式发布到 GitHub

- 仓库：https://github.com/Caokaixuandadi/dsh-ntfhjs（34 个文件，main，6 个标签 v1.2.0 / v1.3.0 / v1.3.0-release / v1.3.1 / v1.3.2 / v1.3.3）
- Release：https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/tag/v1.3.3，附件 `ntfhsjv1.3.3.zip` 286 MB
- 提交身份已重写为 `Caokaixuandadi <364142192+Caokaixuandadi@users.noreply.github.com>`，全部 10 个提交（SHA 因此全变，旧历史备份在 `.tmp\ntfhjs-before-identity.bundle`）
- 本机 git 走 FlClash 的本地代理（`http.proxy = http://127.0.0.1:7890`）才能连 github.com；`api.github.com` 与 `ssh.github.com:443` 直连可通

## 许可与分发边界（v1.3.3+）

- 仓库根目录 `LICENSE` 是**专有许可**：允许下载/安装/自用，禁止修改后再提供、禁止再分发、禁止商用。
- `package.json` 的 `license` 字段写 `SEE LICENSE IN LICENSE`（npm 约定的自定义许可写法），`files` 里加 `LICENSE` 保证打出来的包带协议。
- 技术事实：插件是明文 JS + Markdown 技能，**任何拿到安装包的人都能在本地改动**，代码层面无法阻止；能约束的是「对外提供/发布」这一行为，靠许可协议。

## npm 发布记录

- 包名：**`dsh-ntfhjs`**（public，无 scope），npm 页面 https://www.npmjs.com/package/dsh-ntfhjs
- 首个正式版本：**1.3.3**，发布于 2026-12-04 04:26（UTC 2026-12-03T20:26）
- 发布产物：tarball `https://registry.npmjs.org/dsh-ntfhjs/-/dsh-ntfhjs-1.3.3.tgz`（1.6 MB，32 个文件，解包 1.9 MB）
- 许可证：专有（`SEE LICENSE IN LICENSE`），仓库根目录 `LICENSE` 随包发布
- 维护者：`caokaixuan`；仓库 `github.com/Caokaixuandadi/dsh-ntfhjs`
- 线上还有一个 **`0.0.0-stage`** —— 这是 npm 新版「暂存发布（staged publishing）」留下的占位版本（2 个文件 332 字节，描述 "Temporary package placeholder for staged publishing"）。`dist-tags.latest` 已指向 1.3.3，正常安装不会拿到它；如需彻底标记为废弃，在有终端的窗口里执行
  `npm deprecate dsh-ntfhjs@0.0.0-stage "占位版本，请装 1.3.3+"`（该操作同样需要 2FA 网页授权）。
- 发布动作的 2FA 事实：账号 2FA 模式 `auth-and-writes`，用的是**通行密钥（passkey / Windows Hello）**，没有 6 位验证码；`npm publish` 必须在**有终端的窗口**里跑，CLI 会打印 `https://www.npmjs.com/auth/cli/...` 让你在浏览器授权。在无 TTY 的进程里调用会直接 `EOTP` 退出。

## v1.4.1：计算书灌数四处口径纠错（A 组）

`fill_book.py` 修复四个会直接影响交付件的问题（都是「值没算错、但写错位置或取错口径」）：

1. **逐时列整体错 8 小时**（最严重）。模板 `N层负荷计算详尽表` 第 4 行是 `0:00…23:00`（C..Z，`datetime.time`），
   而侧车 `results.series` 是 **8:00 起**的 24 个值。旧代码 `str(cell).column = 3 + i` 直接从 C 列开始写，
   等于把 8:00 的负荷印在 0:00 那列 → 整张逐时表左移 8 小时（表头对、数值对、位置错）。
   现在 `hour_columns(ws, base+3)` 先读表头建 `{小时: 列}`，写第 i 个值用 `hcol[(8+i) % 24]`。
   实测 27 间 × 24 小时 = **648 个格子与侧车逐个一致，0 处错位**。
2. **楼层只按编号前缀认**。旧代码 `re.match(r'^(\d+)\s*[Ff]', code)`，`AC-01` 这类编号全部落进一层。
   现在 `floor_of(room)`：显式字段 `floor/floor_no/storey/level/楼层`（`3`、`"3"`、`"三层"` 都认）→ 编号前缀
   `3F-01` / `3层` / `F3` → 中文数字前缀；都认不出时打印清单并放进一层，提示「加 "floor": 3」。
   实测：`AC-01(floor=3)`→三层、`AC-02(floor="四层")`→四层、`5F-05`→五层、`XX-01`→提示后进一层。
3. **非使用时段口径写清楚**（按用户要求：**照算、不置 0**）。真正要盯的是「室内热源的冷负荷系数」：
   `C_LQ` / 照明 `X` / 设备 `X` / 食物 `X` 是「从开机/开灯/进人起算的持续时间 τ−T」的函数，窗口一平移整条曲线就得跟着移。
   现在参数表「使用时段备注」由脚本生成，写明窗口（`8 小时（10:00—18:00）`）、起点与平移量
   （`起点 10:00，逐时系数整体平移 2 h`）、以及 X 是数组时「按峰值 17:00 取 0.18」；同时用侧车
   `meta.use_hours` / `meta.offset_h` 与 rooms.json 交叉核对，不一致就告警。
4. **`light.X` 给数组就崩**。旧代码只挡了字符串，`X: [0.0, …, 0.58]` 会 `float(list)` → `TypeError`。
   现在 `scalar24(value, idx, default)` 统一处理「`"24h"` / 标量 / 24 元素数组」，照明与设备 X 都取峰值时刻的取值。

版本 1.4.1 已重新生成 `工程计算书_已填_北京5层办公.xlsx`（110 页），并复核：1F-01 的逐时表 17:00 列与「房间小计 冷负荷最大时刻 17:00」对得上。

## v1.4.0：读图不再手配 CAD、不挑路径、有自检

对应「别人电脑上读 DWG 读不出来」的四类现场问题（缺组件、中文路径、老图编码、天正代理对象）。

### 新增 `read-cad-drawing/tools/cad_env.py`（探测层，纯标准库）
- `find_acad()`：插件配置 `acad` → `NTFHJS_ACAD` → **Windows 注册表**（`HKLM/HKCU\SOFTWARE\Autodesk\AutoCAD\<R版本>\<ACAD-*:语言>\AcadLocation`，含 `WOW6432Node`）→ 常见安装目录（`AutoCAD*` 及 Architecture/MEP/Electrical/Mechanical/Map 3D，C/D/E 盘）→ PATH。找到后 `acad_smoke()` 真跑一次（LISP 把 `ACADVER` 写进文件才算通过，不看 stdout）。
- `AsciiWork`：图纸路径含非 ASCII 就复制到 `%TEMP%\dwgread_*` 再用，退出自动清（中文目录/中文文件名不再报 `DWG_ERR_IOERROR (4096)`）。
- `run_accore()`：`FILEDIA/CMDDIA 0`、`.scr` 用 ASCII 写、超时给中文说明；`classify_acad_failure()` 把 `ErrorStatus=53`（代理对象）、缺字体、xref 丢失、版本过新翻成人话。
- `find_server/find_worker/ensure_worker`：缺 `dwg-worker.exe` 直接说「只装 dwg-mcp-server.exe 是跑不起来的」，缺 `libiconv-2.dll` 时自动从 Git/MSYS2 目录找一份放过去（可用 `NTFHJS_LIBICONV` 指定，不给就明说）。
- `diagnose_text()`：一次列 Python、ezdxf/openpyxl/pymupdf/cv2、AutoCAD（来源 + 试跑）、解析服务、worker、libiconv。

### `dwg_dump.py` 改成双通道
- `--via {auto,mcp,dxf}`：`auto` 先试解析服务，不行自动落回「CAD 转 DXF + ezdxf」。
- 只有 CAD 也能读图（实测：2.83 MB 天正图 → DXF 16.9 MB、10.2 s、AC1032、1214 条文字、0 乱码、83 图层）。
- 直接喂 `.dxf` 时不需要 CAD、不需要服务。
- `--diagnose` 只体检不读图；`--keep-ascii-copy` 保留临时副本排查。

### `ac_rooms.py` / `envelope_lines.py` 统一走 `cad_env`
- `acad_exe()/dwg_to_dxf()/dxf_to_dwg()` 签名不变（`envelope_lines.py` 的 import 不受影响），内部改成配置→环境变量→注册表→目录→PATH 探测；配错仍是硬报错，找不到仍是「只交 DXF」。
- `dxf_to_dwg()` 走 `run_accore`，`SAVEAS` 从 DXF 起也能用（临时副本保留原后缀）。

### 插件本体（`index.js`）
- `ntfhjs_status` 改用 `ctx.inject(['tools'], …)` 等 tools 就位再注册——此前 `ctx.get('tools')` 取不到就永久跳过，导致工具列表里看不到它。
- 首次启动在 `_install\welcome.txt` 写三步引导（放数据 → 装库 → 跑自检）；`README.txt` 增「读 DWG 图纸（可选）」一节。
- `ntfhjs_status` 输出末行提示 `dwg_dump.py --diagnose`。

### 验收（本机真实数据）
| 项 | 结果 |
|---|---|
| 注册表探测 | 找到 `D:\yingyong\cad\AutoCAD 2018\accoreconsole.exe`（装在 D 盘也能找到） |
| CAD 试跑 | 0.8 s 通过，`AutoCAD 内部版本 22.0s (LMS Tech)` |
| DWG→DXF | 2.83 MB → 16.9 MB，10.2 s，AC1032 |
| 文字提取 | 1214 条、0 乱码、83 图层（天正图，已导出 T3） |
| `ac_rooms.dwg_to_dxf()` | 7.2 s 产出 16.9 MB DXF（`envelope_lines` 同源） |
| 回归 | 27 间计算书、佛山演练数值口径未变（本版不动任何计算逻辑） |

> 计算口径零改动：`city_params.py`、`fill_room_detail.py`、`fill_book.py`、`check_compliance.py` 一行未改。

## v1.4.2：框选图 / 围护图必须交 DWG（不再"只交 DXF"）

**起因**：用户明确要求「给房间框选图、围护结构辨认图的环节必须交给用户 DWG 格式文件」。
旧实现里 `dxf_to_dwg()` 失败只会 `return None`、回写段写着「DWG 是可选产出：没有 CAD 就只交 DXF」，
于是没装 CAD 或另存失败时用户拿到的是 DXF，甚至拿到一个"写出来了但打不开"的坏 DWG。

**改法**

| 位置 | 改动 |
|---|---|
| `read-cad-drawing/tools/cad_env.py` | 新增 `dwg_header()`（读 6 字节版本号：AC1032=2018 / AC1027=2013）、`count_entities()`（让 accoreconsole 重新打开 DWG，用 LISP 把 `(sslength (ssget "_X"))` 写进 marker 文件回读；打不开返回 None，大图自动放宽超时重试一次） |
| `extract-ac-rooms/tools/ac_rooms.py` | ① 新增 `strip_proxy_entities()`：删 modelspace / 块定义里的 `ACAD_PROXY_ENTITY` 与 objects 里的 `ACAD_PROXY_OBJECT`（这是天正/鸿业图另存失败的根因）；② `dxf_to_dwg()` 改成**失败抛 EnvError**，并做三步复验：文件存在且非空 → 文件头以 `AC10` 开头 → AutoCAD 重新打开数实体且 ≥ 期望值的 80%；③ 回写段「DWG 必须产出」，没 CAD 直接退出码 2（`--allow-dxf` 才降级）；④ 新增 `box_only_dxf()`：整图另存失败时生成**只含框线+编号的干净 DXF** 再另存 |
| `extract-ac-rooms/tools/envelope_lines.py` | 同构：`lines_only_dxf()` 兜底、DWG 必须产出、`--allow-dxf` / `--keep-proxy` |

**踩到并修掉的两个真坑**

1. **文字样式悬空引用** → `ErrorStatus=53`。原图的文字样式常是天正的 `_TCH_DIM`，复制到新图里 `dxfattribs={"style": "_TCH_DIM"}` 就成了悬空引用，AutoCAD 打开/另存直接报 `ErrorStatus=53`。修法：`box_only_dxf()` 里 `if style not in d.styles: style = "Standard"`。
2. **整图另存本来就容易失败**：真实天正图（`湖南晟邦…_t3.dwg`，2.83 MB）转出的 15.7 MB DXF 即使清掉 82 个代理实体 + 341 个代理对象，`SAVEAS` 出的 2.77 MB DWG 仍然打不开（复验 rc=53）。所以交付策略定为：先试整图，失败就交独立 DWG，并在输出里写明「只含框线与编号，参照/叠进原图即可」。

**实测证据（本机 AutoCAD 2018 = `D:\yingyong\cad\AutoCAD 2018ccoreconsole.exe`）**

| 场景 | 结果 |
|---|---|
| 合成小 DXF（1 框 + 1 编号） | DWG 20 105 B、`AC1032`、复验实体 2 个 ✅ |
| 同上但 `--keep-proxy`（图里塞了 1 个 `ACAD_PROXY_ENTITY`） | `SAVEAS` 失败、抛 `DWG 生成失败（2018 版）：AutoCAD 退出码 1` ✅（证明清理是必需的） |
| 真实 T3 图：清代理对象 | 实体 82 个 + 对象 341 个、耗时 4.8 s、DXF 17 287 KB → 15 754 KB ✅ |
| 真实 T3 图：整图另存 | 2 769 KB DWG 打不开（rc=53）→ 自动切独立 DWG ✅ |
| `ac_rooms.py 图_t3.dwg --out …` 端到端 | exit 0，交付 `空调房间框.dwg` 20 199 B + `_2013.dwg` 21 160 B（均复验通过）✅ |
| `envelope_lines.py …` 端到端 | exit 0，交付 `围护分类.dwg` 20 295 B + `_2013.dwg` 21 287 B，外墙 4 条 270.03 m ✅ |

**已知遗留**：真实 `_t3.dwg` 里墙线/房间名落在天正自定义图层，`ac_rooms.py` 只拆出 1 间（3661 m² 的假房间）——B6「大样图拆房」按用户要求暂缓；现在这种情况会明确报「没识别到任何空调房间」或给出可疑提示，不再静默产出空图。

## v1.4.3：补齐夏热冬暖 / 温和的合规限值

- 数据：`assets/gb50189_limits.json` 新增 `quick_lookup` 三组 —— `夏热冬暖_甲类`（表 3.3.1-5，屋面 0.50/0.80、外墙 0.80/1.5、架空楼板 1.5、外窗 8 档 5.2→2.0、屋顶透光 3.0/0.30；PDF p22–23）、`夏热冬暖_乙类`（表 3.3.2-1/-2：屋面 0.90、外墙 1.5、架空楼板/车库楼板「—」、窗 K 4.0、SHGC 0.48、屋顶透光 4.0/0.30；PDF p24）、`温和_甲类`（表 3.3.1-6；PDF p23）。
- 来源：全部从已录入的 `zones`/`乙类` 结构化数据扁平化生成（脚本 `add_cold_warm_limits.py`，带 9 条自检：8 档齐全、K 单调不增、首末档数值、乙类超限对照），**不重新手抄表格**。
- 校验：`check_compliance.py --zone 夏热冬暖 --class 甲类` 由 exit 2「拒答」变为正常判定（实测屋面 0.45 过、外墙 0.90 超 0.10、窗 K 3.0 超 1.0、SHGC 0.35 超 0.17）；乙类 4 项全过；`--zone 温和 --class 甲类` 同样可用。
- 仍不支持：严寒 A/B、严寒 C、寒冷地区三张甲类表**按体形系数 S 分档**（`band_axes=['S','WWR']`），`check_jia()` 只写了 D 分档分支，这三区继续 exit 2（拒答，不硬凑）。

## v1.4.4：冬季热负荷改按手册 5.1.1 计算（含附加、渗透、外门）

`fill_room_detail.py` 的 `winter_calc()` 重写，口径从「αK F Δt + 手工附加 + 手工渗透」升级为
《实用供热空调设计手册》（第二版）**5.1.1 民用建筑供暖设计热负荷计算**（书内 303–314 / PDF 352–364）：

| 项目 | 公式 | 依据 |
|---|---|---|
| 基本耗热 | `Q_b = α·K·F·(t_n − t_w)` | 手册式(5.1-1) |
| 附加耗热 | `Q = Q_b·(1+βh+βf+βlang+βm)(1+βig)(1+βan)` | 手册式(5.1-3)、表5.1-4 |
| 冷风渗透 | `Q2 = 0.278·V·ρ_w·c_p·Δt`；`V=Σ(l·L·n)` 或 `V=K·V_f` | 手册式(5.1-5)(5.1-11)(5.1-12)、表5.1-7/5.1-8/5.1-13 |
| 外门开启 | `Q3 = 0.278·V_d·ρ_w·c_p·Δt` | 同手册 5.1.1（门洞流量） |

- 朝向修正取表5.1-4 区间中值（北/东北/西北 +5%、东/西 −5%、东南/西南 −12.5%、南 −22.5%），屋面不修正；
  两面外墙 5%、窗墙比>1 时外窗 +10%、房高 `2(H−4)%≤15%`、间歇 `winter.beta_intermittent`。
- 内围护按 GB50736 5.2.5 过滤：`|Δt|<5 ℃` 且 `<外区基本耗热 10%` 时不计。
- 渗透法：给了缝隙长度用缝隙法，没给自动退换气次数法（K 取表5.1-13 中值）。
- 侧车 `winter.detail` 新增 `q1_basic / q1_add / q1 / q2 / q3 / total / betas / wwr / n_ext_walls / infil_method / infil_V / rho_w / inner_dropped`。
- 北京 5 层办公 27 间复算：冬季合计 137.8 kW（其中新风仍不计），`verify_detail.py` 27/27 通过。

## v1.5.0：明细模板 v6 + 热工分区/取数口径修正

按用户 2026-12-07 的要求改了三处，随本版发布。

**1. 附加修正改成「模板预设 + 可覆盖」**
`模板\围护结构参数录入表_v6.xlsx`（新文件，v4 保留）把「五、冬季附加耗热量」从 8 项扩到 12 项，并按 GB50736 5.2.6~5.2.8 预设数值：

| 项 | 预设 | 依据 |
|---|---|---|
| 朝向 北/东北/西北 | +5 % | 5.2.6-1：0~10 %（区间中值） |
| 朝向 东/西 | −5 % | 5.2.6-1 |
| 朝向 东南/西南 | −10 % | 5.2.6-1：−10~−15 % |
| 朝向 南 | −20 % | 5.2.6-1：−15~−30 %（注 2：日照率<35 % 取 −10~0） |
| 风力 | 0 % | 5.2.6-2：不避风处 5~10 % |
| 外门 | 留空 | 由「七」自动算 |
| 高度 | 留空 | 5.2.7：2 %/m、≤15 % |
| 间歇 | 留空 | 5.2.8：仅白天 20 %、不经常 30 % |

代码：`winter_calc` 读 `winter.beta`（8 个朝向，单位 %，`5` 与 `0.05` 都认），没写的朝向退回表 5.1-4 中值。

**2. 冷风渗透默认换气次数法**
`method` 默认从「有窗就缝隙法」改成 **`ach`**；K 从 `winter.infil.ach` 取，缺省按外露面数查表 5.1-13（1 面 0.46 / 2 面 0.75 / 3 面 1.25 / 门厅 2），体积 = 面积 × 净高。要用缝隙法显式写 `winter.infil.method="gap"`。

**3. 外门开启按「门型 + 楼层数」算**
模板新增「七、外门开启」：门型下拉（无外门／一道门／两道门(门斗)／三道门(两门斗)／公建主要出入口）+ 楼层数 n + 单扇门面积 F_d；
`Q3 = 附加率 × α·K·F_d·(t_n − t_w)`，附加率 = 65 %n / 80 %n / 60 %n / 500 %（GB50736 5.2.6-3）；也可直接给 `winter.beta_door`（%）覆盖。

**验证**：造 `D-01`（K=0.6 ach、两道门 n=5、F_d=4.2、K_d=2.5）→ Q1 基本 15 054 W、附加 289 W、Q2 7 347 W（L=712.8 m³/h）、Q3 1 159 W、合计 23 849 W；北京 27 间重跑 + `verify_detail.py` **27/27 通过**。

### v1.5.0 其他修复

| 项 | 改动 | 实测 |
|---|---|---|
| 城市名归一 | `city_params.py` / `fill_room_detail.py` 的 `find_city()` 支持行政后缀归一（`拉萨市`→`拉萨`）、`省\|市`、裸市名；`CITY_ALIASES` 收 `亳州`→`亳县`；重名并列报错 | `拉萨市` 明细由 27 407.9 W 降到 24 451.3 W（-12.1%，此前用 `拉萨市` 查不到表 H.0.2 行、错借上海行） |
| 规范名贯通 | `fill_room_detail` 的表头与逐时表统一用库内规范名（`拉萨`），不再把 `拉萨市` 带进查表 | 同一房间写 `拉萨`/`拉萨市` 结果完全一致 |
| 缺测不再静默 | 城市库 `missing` 逐项告警；`daily_range` 缺测按 8 K 估并标 C 级；`t_wp` 缺测、港澳台不在附录 A、地面三项为北京值、码 8 与省份不符，均显式提示 | 漠河/香港/厦门/亳县 的告警如期出现 |
| 热工分区 | 库内 `thermal_zone` 1–11 映射为「严寒A…温和B」；亳县（原码 8）按最近城市阜阳改 6，商丘、菏泽（原码 8）按开封改 5，并在 `thermal_zone_note` 写明依据 | 三城不再误归夏热冬暖，`build()` 打印分区说明 |
| t_wlc 口径统一 | 表外城市直接用同组代表城市行（B 级），删除「按 t_sh 逐时重标定」分支；`city_params` 与 `fill_room_detail` 同一口径 | 香港=广州、亳县=上海、商丘/菏泽=西安，24 值逐一核对 |
| 附录 A 核对 | 拉萨/三亚/贵阳/吐鲁番/漠河/厦门 六城逐格比对，56/58 格与印刷值一致；三亚、漠河「冬季空调相对湿度」由 72 修为 73（p163/p131） | 三亚、漠河输出 73.0 %，其余参数不变 |
| 节能合规 | `check_compliance.py` 支持严寒 A/B、严寒 C、寒冷三张甲类表的 **S 分档**，乙类覆盖 5 个气候区；`--S` 真正参与判定 | 寒冷甲 S=0.30 四项 exit 0；严寒 A/B、严寒 C、寒冷乙、严寒 C 乙、夏热冬暖乙 均实测通过；温和乙类仍 exit 2（限值表缺） |
| 附录 H 工具 | 新增 `twl_lookup.py`（墙/屋面逐时冷负荷温度，表 H.0.1-1~4）、`encl_lookup.py`（外墙/屋面构造，表 H.0.1-5/-6），按需读 PDF 并缓存；缓存为空时明确提示先查表 | 北京 3 号墙 E 向 24 值已入缓存；构造库默认 stub，查表后逐条入库 |
| 围护录入表 | `fill_enclosure.py` 按 v6 表把 rooms.json 灌进围护参数表，J 列写邻室温度（`t_neighbor`） | 拉萨样例 J=28，ΔT 正确 |
| 文档 | 明细模板口径统一到 **v7**；`load-input-tables`、`load-calc-envelope`、`room-load-detail` 的 v5 文案与旧模板提示同步更新 | — |

**已知限制（未在本版改数据）**：城市库有 57 座城的 `ground` 三项等于北京值（13.7/29.4/−5.4，源库对无土壤资料城市统一填写），只影响地面温度显示与地埋管类计算，房间负荷用的是 `summer_daily_mean`；亳县/商丘/菏泽 的分区码是按最近城市推断，`thermal_zone_note` 已标；港澳台不在 GB50736 附录 A 台站表内。

### 关于冬季新风热负荷（口径声明，v1.4.4 起）

房间热负荷只含 **围护结构 + 冷风渗透 + 外门开启** 三项，对应 GB50736-2012 5.2.2 第 1~3 项。
**新风热负荷另计**（GB50736 5.2.2 第 4 项「通风耗热量」；《技术措施·节能专篇》5.6.7 明确 Qr 含新风热负荷）：

- 计算公式：`Q = 1.2·L·c_p·(t_n − t_w)/3.6 = 0.337·L·ΔT`（W）；
- 若按 5.6.6 预热到 12 ℃，只把 (12 − t_w) 那段算进预热盘管，其余由新风机组承担；
- 例：L=1440 m³/h、t_n=20 ℃、北京 t_w=−9.9 ℃ → 14.5 kW（预热到 12 ℃ 时 3.9 kW）；
- **本版不写入房间热负荷表**，只在计算书正文注明「新风热负荷另计」，系统/热源选型时另行叠加。

> 下一版计划：热负荷表底加「其中：新风热负荷（系统级）」与「房间+新风合计」两行，不并入房间合计。

## v2.1.0：内嵌负荷计算工作台（真实后端集成，原候选已拒收，由 v2.1.1 替代）

- 左侧栏「负荷计算工作台」由底座占位页升级为真实项目库、八阶段进度/提示词、人工确认、简略表及按房间计算书结果页；DSH 原生入口与主插槽仍由客户端 bundle 提供，不另起服务器。
- 浏览器经同源 Host RPC 连 02 项目库、03 流程、04 简略表、05 房间计算书真实服务。根入口只在宿主有 `webServer` 时挂载路由；Cordis `ctx.inject` 依赖原样保留；真实 backend 不回退 mock。Agent 入口 `ntfhjs_workbench_report_stage` 与浏览器共用同一业务层，`source` 与产物 `verified` 按宿主规则强制，真实文件再核验。
- 修复真实安装的数据库定位：工作台对外数据根是插件 `dataDir`，生成器内部数据库目录是 `<dataDir>\_data`，集成层默认补这一层；`dataDir` 仍同时供原技能同步/自检使用。
- 修复第一阶段人工确认对话框显示 02 的序号问题；重建浏览器包并补 UI 回归。
- 验收：自动回归 **181/181** 通过；隔离 DSH_HOME/真实页面完成新建三项目与持久化、复制提示词、人工确认推进、读取真实 27 间汇总表、真实生成两间房间明细并导出（同名再导出拒绝）。离线 tgz 还实际装进隔离 profile 并重启 DSH，读到原三项目与进度。完整矩阵、证据、未验证项及安装/回滚边界见 `docs/workbench/ACCEPTANCE-09.md`。
- 已知兼容注意：Edge 对 DSH Web 开启自动翻译会改写 React DOM，动态更新可能报 `insertBefore`；请对站点关闭自动翻译并刷新。项目库卡片使用阶段简称、详情页用阶段全称，属非阻断文案差异。
- 本版为本地发布候选，`pnpm pack` 供离线安装验证，未自动发布 npm；依赖包/原技能计算口径未变，不新增运行时依赖。

> 2026-12-27 复核（v2.1.0 拒收）：上述 181/181、真实生成两间明细与导出是历史功能记录，但 v2.1.0 的验收结论因两项阻断更正为拒收——① 05 记录实际为 `needsReview:true`、`warnings:8`，09 却未把字段接入公共契约/界面/导出，页面错误显示绿色「已有计算书，可复用」「全部成功」；② 05 对 current 结果总走复用捷径，09 也没有 `regenerate` 输入或界面入口。原 `v2.1.0` 标签、`release\09-ntfhjs-2.1.0\` 旧包与旧截图原样保留，不再作为修复后的候选。

## v2.1.1：口径警告贯通与重新生成并复核

- 公共契约新增并导出 `RoomSheetWarning`（`code`/`source: input|generator|record`/`message`/可选 `evidence`）与可选口径字段 `warnings`/`needsReview`，由 `RoomSheetState`、`SheetJobItem`、`ExportedSheetFile` 共用；05 的 `core/sheets/types.ts` 改为复用契约类型，不再复制版本。host/RPC/client 透传，mock 与最终 `dist/workbench/client.js` 同步重建。
- 界面新增 `SheetReviewNotice`：房间 current 有警告时显示黄色「已生成，待核对（N 项）」并逐条列 message、来源与 `<details>` 技术 code/evidence；succeeded 生成任务的待核对项显示「待核对（N 项）」；completed 任务含待核对项时汇总为「生成完成，N 间待核对」，不再显示纯绿「全部成功」；导出结果逐个文件显示 warnings/needsReview。`current` 无警告时保持绿色「已有计算书，可复用」。没有忽略全部警告或新增审批状态的入口。
- `StartRoomSheetsInput.regenerate?: boolean` 默认 `false`，非布尔值 `INVALID_INPUT`。仅 `regenerate:true` 跳过 `current && 文件存在` 复用捷径，仍走原有 fill/verify 工具链、串行队列、进度轮询、staging、文件登记与 verify 后原子替换记录；fill/verify 失败如实失败并保留旧记录。新结果仍有警告则继续待核对，只有 `warnings:[]` 且 `needsReview:false` 才转绿。房间旁提供单间「重新生成并复核」，已选待核对房间可批量发起，两者都传 `regenerate:true`。
- 自动回归 **190/190** 通过（既有 181 项全部保留 + 新增 9 项：服务层 4、UI/格式化 3、宿主 RPC 1、mock 1）；`tsc -p tsconfig.workbench.json --noEmit` 通过；`dist/workbench` 重建为 ESM 128 文件、client.js 276.3 KiB。
- 隔离真机复验（DSH_HOME `_e2e09\dsh-home`，profile wb09 安装 `release\09-ntfhjs-2.1.1\dsh-ntfhjs-2.1.1.tgz`）：1F-01 与 2F-05 均黄色「已生成，待核对（8 项）」并逐条显示 8 条消息；批量真实重新生成任务 `40017b5d-5bb5-41cc-b37c-2b15b398f5b4`（23:29:27–23:29:30）完成态为黄色「生成完成，2 间待核对」，两项均「待核对（8 项）」；两记录 `createdAt` 与 artifact 目录/哈希更新，verify `passed:true`、43 检查、0 失败，新记录仍 `warnings:8`、`needsReview:true`。导出 2 文件汇总「其中 2 个文件待核对（共 16 项警告）」，每个导出文件仍逐条告警且 SHA-256 与新 artifacts 一致。真实输入未改，真机未观察到无警告转绿，该状态转换由服务/格式/UI/mock 测试覆盖。
- 本地发布候选改为 `release\09-ntfhjs-2.1.1\`（`dsh-ntfhjs-2.1.1.tgz` + 重算 `SHA256SUMS.txt` + 交接说明），tag `v2.1.1` 指向修复 commit；未移动 v2.1.0 tag、未覆盖旧包、未发布 npm/远端、未改用户真实 `.dsh`。未验证项仍包括真实 Windows 原生打开、真实模型会话触发 `ntfhjs_workbench_report_stage`、另一台干净机器安装。完整证据与更正见 `docs/workbench/ACCEPTANCE-09.md`。

## v2.1.2：原生文件夹选择器（目录不再只能手输）

- 新增轻量目录选择器接入 `src/workbench/client/directory-picker.ts` 与共享 UI 类型 `src/workbench/ui/directory-choice.ts`：优先使用桌面 preload（`globalThis.__DSH_DIRECTORY_PICKER__`）注入的原生目录选择器，其次在官方能力声明允许（`directoryPicker.kind === 'browse'`）时调用 `uiWorkspace.pickDirectory()`；均不可用则隐藏按钮，保留原绝对路径手填与校验。官方宿主返回 `undefined` 视为未提供，空/非法返回值归一化为取消（`null`）；选择器抛错不吞，交给界面可读提示并仍允许手填。
- `WorkbenchPage` 通过 `useSyncExternalStore` 订阅可选注入；`ProjectLibrary` / `NewProjectDialog` / `ResultsPanel` 透传同一类型。新建项目对话框与导出表单的目录输入旁都出现「选择文件夹…」按钮；选择中显示「正在选择…」、相关按钮/输入禁用，成功 trim 后回填绝对路径，取消保留原值，失败在字段旁用 `role="alert"` 提示并保持可手改提交。公共 `WorkbenchApi` 的 JSON 契约不变（`directory` 仍是绝对路径字符串），没有新增依赖，也未改项目创建/导出与计算口径。
- 自动回归：新增 `tests/workbench/directory-picker.test.mjs` 4 项、`06-project-library.test.mjs` 3 项、`08-results-sheets.test.mjs` 1 项，共 **198/198 通过**（0 失败、0 跳过、0 取消，48.10 秒；既有 190 项全部通过）；typecheck 通过；`dist/workbench` 重建 ESM 132 文件、`client.js` 285.0 KiB（291,841 字节，SHA-256 `4ad19c312eb477d23d631e7106bf123246f1cbb5cd144843cb8724db6690d348`），安装到隔离 profile 的 `client.js` 哈希与重建产物一致。
- 隔离真机（`DSH_HOME=_e2e09\dsh-home`，profile wb09，安装 2.1.2 tgz 后监听 50227）：新建项目对话框与导出表单都出现「选择文件夹…」；点击后页面显示「正在选择…」并锁定，只读进程查询看到 DeepSeek Harness 进程创建的原生窗口 `Select Workspace Directory`，随后重载页面关闭窗口。**未完成项（不冒充通过）**：CUA 对 DSH 桌面窗口的访问请求超时，未能在原生对话框中实际点选目录，因此「原生选择→回填→提交」真机链路未走完；该链路由 jsdom 中真实 React 事件 + 实际回调参数/API 参数测试覆盖。也没有跨平台实机验证。截图见 `docs/workbench/acceptance-09/09-25`～`09-28`。
- 本地发布候选为 `release\10-ntfhjs-2.1.2\`（`dsh-ntfhjs-2.1.2.tgz` + 重算 `SHA256SUMS.txt` + 交接说明），tag `v2.1.2`；未移动 v2.1.0/v2.1.1 tag、未覆盖旧包、未发布 npm/远端、未改用户真实 `.dsh`。完整证据与限制见 `docs/workbench/ACCEPTANCE-09.md`。

## v2.0.0：负荷计算工作台与参数录入（真实 v7 / v18 首表）

- 新增真实模板适配的“参数录入”页：围护 `围护参数!A5:AF44`、热源 `参数录入!A6:AH50` 可按真实字段/下拉/公式格编辑；硬错误阻止发布，提醒不阻止；保存草稿只写工程隔离工作副本，放弃回到上次发布/导入基线，切换工程不串数据。正式发布写入 `<工程>\工作台记录\输入\围护结构参数录入表_v7.xlsx` / `室内热源参数表_v18.xlsx`，以 OOXML/ZIP 定点补丁保留公式与其余工作表，处理外部修改/并发/写失败，清旧公式缓存并设置 Excel/WPS 打开时重算；发布≠确认全部假设、不自动完成阶段。
- 核心 `src/workbench/core/parameters/`（schema/ooxml/zip/service）、UI `src/workbench/ui/parameters/`、公共契约/host/RPC/client/mock 接线、测试与构建产物同步；三个输入相关技能说明、`fill_enclosure.py` / `fill_heat.py` / `classify_rooms.py` 同步现行 v7/v18 预填与确认边界，计算公式不变。
- 自动验证：build/tsc 通过，工作台 **206/206** 测试通过，Python 预填/保真 **9/9** 通过。隔离真实 DSH 中完成两表导入、逐字段修改草稿、自动保存、发布；独立 openpyxl 读回仅预期格变化、公式保留、缓存清空/打开重算标志为真。真实照片归档 `docs/workbench/acceptance-09/09-29`～`09-32`。**未验证**：真实 Excel/WPS 重算、重算后的下游计算及其他平台实机。
- 本版对外版本号为 `dsh-ntfhjs@2.0.0`（此前用内部候选号 2.2.0 完成验收；对外版号回归为 2.0 系）。发布包 `release\12-ntfhjs-2.0.0\`（tgz + `SHA256SUMS.txt` + 交接说明）已打包并校验。GitHub 已推送分支 `feat/workbench-parameter-forms` 与标签 `v2.0.0-workbench`，公开 [Release](https://github.com/Caokaixuandadi/dsh-ntfhjs/releases/tag/v2.0.0-workbench) 已附离线安装包及校验文件；npm registry 发布未成功，不能视作已上线 npm：本机 `whoami` 仍返回 HTTP 401，历史 `pnpm publish` 的 PUT 返回 HTTP 404，registry 仍无 2.0.0。旧标签与旧候选包保留，不改用户真实 `.dsh`。详见 `docs/workbench/PARAMETERS.md`、`docs/workbench/AGENT_CONTRACT.md` 第 11 节与 `docs/workbench/ACCEPTANCE-09.md` 顶部当前章。
