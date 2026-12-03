# 暖通负荷计算（dsh-ntfhjs）

把「从建筑平面图到空调负荷计算书」这一整条链路装进 DSH：读图 → 框房间 → 染围护 → 算逐时 → 出明细 → 出计算书。

## 装好之后有什么

插件启动时会把 7 个技能同步到 `~/.dsh/skills/`，直接对 agent 说人话就能用：

| 技能 | 什么时候用 |
|---|---|
| `read-cad-drawing` | 拿到 DWG 施工图，要先看清图上有什么 |
| `extract-ac-rooms` | 把平面图里的空调房间框出来、算面积、回写 DWG 并三色染围护 |
| `load-calc-envelope` | 按 GB50736 算围护结构冷/热负荷，第 5 步做 GB50189 节能合规校验 |
| `load-std-library` | 查规范原文与页码（条文 → 书内页 → PDF 页） |
| `load-book-format` | 出整本《负荷计算书》（鸿业格式，15 列逐时） |
| `room-load-detail` | 按 v5 模板填单间明细并复核（24 列逐时，含每个输入格行号与验收基准） |
| `load-input-tables` | 判断该发哪张参数录入表、什么时候发、哪些格子程序预填 |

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
| `room-load-detail` | `tools/fill_room_detail.py` | 按 v5 模板填数并写 `.verify.json` 侧车 | 0 / 2 |
|  | `tools/verify_detail.py` | 结构与算术双检（公式、行号、指标、新风、内围护恒定） | 0 全过 / 1 有偏差 / 2 侧车不全 |
| `load-input-tables` | `tools/classify_rooms.py` | 房间名 → 功能关键词判定，三档置信度 | 恒 0（待确认清单单独打印） |

## 依赖数据要另外装

插件本身不含 PDF 和 Excel（几十到几百 MB），另外发布一个 **`ntfhjs插件依赖.zip`**，解压到：

```
%USERPROFILE%\.dsh\ntfhjs\
├─ 国标\        9 份：GB50736、GB50189、GB55015、GB55016、GB/T50034、GB51251、技术措施节能专篇、技术措施2009、陆耀庆手册
├─ 模板\        工程计算书模板 / 围护结构参数录入表_v4 / 室内热源参数表_v15 / 房间负荷计算明细_模板v4（旧版，v5 随技能走）
└─ _data\       城市气象库.json（576 KB，含热工分区与冬夏参数）、规范参数库.json（逐时表/CLQ/水蒸气表）、规范索引.json（61 条已核条文）
```

解压后重开一次 DSH，插件启动日志会打印「依赖数据已就位：国标 9/9、模板 3/3、_data 3/3」。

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
- 新增工具 **`ntfhjs_status`**：只读，返回数据目录、9 项依赖的到位情况、Python 解释器与 6 个 Python 库（openpyxl / pymupdf / ezdxf / shapely / cv2 / rapidocr_onnxruntime）缺哪个，以及对应的 `pip install` 命令。新机器、脚本报缺文件、开新会话前都可以先问它。
- 7 个技能开头都加了同一条硬规矩：依赖目录不存在就停手，不许猜路径或现造文件，直接用 `ntfhjs_status` 的话术告诉用户缺什么、放哪里。
- 启动自检的 `last-sync.json` 增加 `skeleton`、`python.libsChecked`、`python.missingLibs`、`python.pip` 字段。
