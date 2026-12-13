---
name: read-cad-drawing
description: "【九步主流程·第 0 步：图纸接入】当用户要给 DWG/DXF 施工图、图纸截图或扫描版 PDF 让我识读时使用：先读矢量文字，再渲染看构造，OCR 只兜底。"
whenToUse: "用户发来图纸文件或问「这图里有什么」「数一下机房/门窗」时"
---

> **依赖数据不在插件包里**：`{GB}`、`{TPL}`、`{DATA}` 要用户自己放（插件启动时已把空目录建好）。
> 动手前先看一眼：目录不存在或为空 → **停手**，不要猜路径、不要现造文件；改调 `ntfhjs_status` 工具（拿不到该工具就读 `{WORK}` 下的 `_install/last-sync.json` 里的 `data.missing`），把「缺哪项、该放到哪条路径」原样告诉用户，等补完再继续。

# 读 CAD 图纸（DWG/DXF/PDF/截图）

## 什么时候用
用户给的是施工图、平面图、图纸截图、扫描版 PDF，或者要「看看这张图里有什么」「数一下机房/门窗」「图纸文字能不能读」。

## 三条通道，按顺序试

1. **矢量文字（首选，最准）** —— 直接读 DWG 实体，不要靠看图：
   ```powershell
   $py = "{PY}"
   & $py "{SKILLS}\read-cad-drawing\tools\dwg_dump.py" D:\图纸\平面.dwg
   # → 同目录 <图纸名>_texts.tsv / .json
   #   TSV 列：type / handle / layer / layer_handle / x / y / text

   # 先体检（只读，不碰图纸；找不到 CAD 会告诉你试过哪些地方）
   & $py "{SKILLS}\read-cad-drawing\tools\dwg_dump.py" --diagnose
   ```

   **脚本自己选通道，两条都行就不用管**：

   | 通道 | 靠什么 | 什么时候用 |
   |---|---|---|
   | `dxf`（默认优先） | AutoCAD 的 `accoreconsole.exe` 把 DWG 转 DXF，再用 `ezdxf` 读 | 机器上有 AutoCAD 2018+（`--via dxf` 强制） |
   | `mcp` | `dwg-mcp-server.exe` + `dwg-worker.exe` + `libiconv-2.dll` 三件套 | 没 CAD、但有解析服务（`--via mcp` 强制） |

   - CAD 路径**不用手配**：插件配置 `acad` → 环境变量 `NTFHJS_ACAD` → Windows 注册表 → 常见安装目录（含 D 盘/E 盘自定义位置）→ PATH，找到后先空跑一次确认能用。实测本机从注册表找到 `D:\yingyong\cad\AutoCAD 2018\accoreconsole.exe`。
   - LT、中望、浩辰**没有** `accoreconsole.exe`，这条走不通；让对方导 DXF 给你。
   - 中文目录/中文文件名不用管：脚本自动复制到 `%TEMP%` 的 ASCII 路径再喂给 CAD（`--keep-ascii-copy` 留着排查）。
   - 老图（AC1015/AC1018）用 `--via mcp` 时中文可能变 `�`，`dxf` 通道没这个问题（AC1032 不走码表）。
   有 `_texts.json` 之后，房间名、标高、防火分区面积、门窗编号都能按图层和坐标统计出来。
   `layer` 是**图层名**（脚本用 `AcDbLayerTableRecord` 把句柄换成名字，实测 `w文字`/`WALL`）；只有 `layer_handle` 是数字时说明图层表没读到，按层统计会失真。
   路径写绝对路径——cwd 不一定是图纸目录。

2. **渲染看图（要构造、要关系时）** —— dwg MCP：
   - `dwg.render_view` 先出 1400×1000 全图定布局；
   - 再用 `region:[x0,y0,x1,y1]`（模型坐标，mm）框局部放大，900px 覆盖 ~7500 单位时图名/尺寸清晰可读。
   - 坐标换算：`model_x = minx + px/W*(maxx-minx)`，`model_y = maxy - py/H*(maxy-miny)`；`dwg.list_render_views` 给 bounds。

3. **OCR（只有图片时）**：
   ```powershell
   & $py "{SKILLS}\read-cad-drawing\tools\ocr_img.py" D:\截图\shot.png --json
   & $py "{SKILLS}\read-cad-drawing\tools\ocr_img.py" D:\截图\ --pos    # --pos：严格按坐标排序，不做行归并
   ```
   对截图/扫描件 0.9+；对 CAD 渲染图无效（字只有几像素），那种图要么先放大渲染，要么走通道 1。

### 副作用：FILEDIA / CMDDIA 会自动还原

`accoreconsole` 和桌面 AutoCAD 共用同一份用户配置；脚本里的 `(setvar "FILEDIA" 0)`
退出时会被写进注册表
`HKCU\Software\Autodesk\AutoCAD\<版本>\<ACAD-…>\FixedProfile\General Configuration\FileDialog`，
用户下次打开图纸就没有文件对话框了（得手动敲 `FILEDIA 1`）。

`cad_env.run_accore()` 现在做了两件事：脚本末尾把 `FILEDIA`/`CMDDIA` 置回 1；
调用前记注册表快照、进程退出（含超时/异常）后写回快照值。跑完读图，用户那边的对话框设置不变。

> 注意：accoreconsole **一启动** `FILEDIA` 就是 0，所以「脚本里存旧值再还原」无效，只能靠注册表快照。

### 读图报错对照表（先对号，再改环境）

| 现象 | 真实原因 | 处理 |
|---|---|---|
| `找不到 dwg-worker.exe` | 只装了 `dwg-mcp-server.exe` | 装全 `@dmytro-prototypes/dwg-mcp-server`；或改用 `--via dxf`（有 CAD 就行） |
| `exit=-1073741515`（0xC0000135） | worker 缺 `libiconv-2.dll` | 脚本会先从 Git/MSYS2 目录找一份补齐；找不到就 `NTFHJS_LIBICONV` 指一个 |
| `DWG_ERR_IOERROR (4096)` | 路径含中文（老版本 bug） | 1.4.0 起自动绕；仍报错就 `--keep-ascii-copy` 看临时目录 |
| `读取 ACAD_PROXY_ENTITY ... ErrorStatus=53` | 图里有天正/鸿业代理对象 | 让用户在原软件里「图形导出 / 另存 T3 / 炸开」后重给 |
| 一条文字都没有 | 天正图，文字不是普通 TEXT | 同上；先在天正里炸开文字层 |
| `AutoCAD 命令行 600 秒没有响应` | 缺字体弹框 / xref 丢失 / 图太大 | 先用 CAD 打开一次把字体和参照补齐；`--timeout` 调大 |
| `图纸打不开：版本比本机 CAD 新` | CAD 2018 打不开 2025 存的图 | 让对方另存 2018，或装新版 CAD |

**自检一步到位**：`dwg_dump.py --diagnose` 会一次列出 Python、ezdxf、AutoCAD（含来源与试跑结果）、解析服务、libiconv 五项。
   **依赖**：`rapidocr_onnxruntime` + `onnxruntime`。没装时脚本打印 pip 命令并退出 2，不抛栈。

## 下一步：要框房间、要面积

读图只是第一步。如果用户要的是「把房间框出来」「按房间算面积」「出一张框选图的 DWG」，直接切到 **`extract-ac-rooms`** 技能——它封装了栅格封洞拆房、文字命名、面积回补、空调/非空调分类、矩形化和粗线回写 DWG，一条命令出结果，附 9 间房的实测验收基准。

## 必须知道的坑
- **中文文件名必挂**：libredwg 遇中文路径报 `DWG_ERR_IOERROR (4096)`。先复制成 ASCII 名再开（`dwg_dump.py` 已自动处理，用 `mkstemp` 取唯一名，两张中文图同时跑不会互相覆盖）。
- **要 DWG 解析服务**：`dwg_dump.py` 靠 `dwg-mcp-server.exe`（默认 `%LOCALAPPDATA%\DWGMCPServer\current\`）。缺了会明确报「找不到 DWG 解析服务」并退出 2。
- **别拿外来的 DXF 读文字**：本插件 `--via dxf` 是自己让 `accoreconsole` 转 DXF、再用 `ezdxf` 读，中文正常；但别人直接给的 DXF（尤其天正/鸿业导出）常把文字写成代理对象或掉字，早期 libredwg 的 DXF 通道还会读成 `O???[A`、图层归 0。**来路不明的 DXF 先另存 DWG 再走通道 1。**
- **PDF 用 pdf_scan / pdf_read_page / pdf_render_region**（dsh-pdf-reader），先 scan 看每页画像再决定提取文本还是切图。
- 控制台是 GBK：脚本里统一 `reconfigure(encoding="utf-8")`，否则 `m²` 之类直接崩。
- `%%p` = ±，`%%143`/`%%144` = 上标/下标转义，别当成乱码。

## 完成标志
能说出：图纸名称、包含哪些平面、关键房间/机房清单、防火分区与面积、标高范围、门窗与设备编号。数字必须来自实体统计（`mode=count` 或 dump），不能靠看图估。
