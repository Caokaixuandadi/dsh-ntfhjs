---
name: cad-batch-edit
description: "【九步主流程·第 2 步（房间框选）之后的改图环节】当要在 DWG 上批量改图——换图层/改颜色、删旧编号、写文字标注面积、按规则重编号、改线宽——并要交回 DWG 时使用：直接在 DWG 上跑 LISP，不经过 DXF 往返，不碰天正代理对象，跑完必核对实体数。"
whenToUse: "用户说「把这些框换到一个图层」「重新编号并标注面积」「批量删/改 CAD 里的文字和线」且要 DWG 交付时；纯格式转换（DXF↔DWG）不用本 skill，用 ODA File Converter。"
---

# 在 DWG 上批量改图（不翻车版）

本 skill 负责「**改**」：把框搬到一个图层、删掉旧编号与面积、按规则重新编号并标注面积。
「**读**」（取文字、量面积、拆房间）交给 `read-cad-drawing` 与 `extract-ac-rooms`，别在一个脚本里全干。

> 代码段里的 Python 路径与技能目录写成占位符，插件同步时会替换成本机实际路径；
> 手工照着敲时，把 `{PY}` 换成插件探测到的 python，把 `{SKILLS}` 换成技能安装目录（默认 `%USERPROFILE%\.dsh\skills`）。

## 先分清两件事

| 要做的事 | 用什么 |
|---|---|
| **改图**（换层、删对象、写文字、重编号） | 本 skill：在 DWG 上直接跑 LISP |
| **只转格式**（DXF↔DWG、批量转旧版本） | ODA File Converter，一条命令 1 秒 |

只转格式却去开 AutoCAD，是最常见的浪费。

## 八条铁律（全部是实测踩出来的，别改）

1. **`(setvar "SECURELOAD" 0)` 必须放在 `(load ...)` 之前。**
   否则 accoreconsole 只回一句「文件加载已取消」，不告诉你为什么。
2. **`.lsp` 一定用 GBK 写盘，中文直接写字面量。**
   AutoCAD 2018 的 LISP 字符串是 MBCS 不是 Unicode：`(chr 31354)` 会被截成
   `31354 mod 256 = 122` ＝ 字母 `z`，「空调房间框」直接变乱码，CAD 报「图层名无效」。
3. **图纸和脚本路径一律 ASCII。**
   中文目录交给 accoreconsole 会变成 `??aiwork`。工具已自动复制到 `%TEMP%\cadbatch_*`。
4. **绝不碰 `PROXYGRAPHICS`。**
   置 0 会剥掉天正代理图形：3.7 MB 的图存完变 2.5 MB，再打开图面就是错的。
5. **不要指望 `QUIT` 能退出。**
   SAVEAS 后常挂在提示上，白等 400 s。靠「输出文件出现且大小稳定」判定成功，然后杀进程。
   `cad_env.run_accore` 已在末尾补 quit，但工具仍以文件为准。
6. **改完必须核对实体数。**
   `--verify` 会打 `before/after/delta`，delta 必须等于「删除数 − 新增数」，逐层差值也要对得上。
7. **改层/改色用 `entmod`，写文字用 `entmake`。**
   `(command "CHPROP" ...)` 这类交互命令在批处理里容易卡在提示上。
8. **FILEDIA/CMDDIA 一定要还原**（用户的硬规矩）。
   accoreconsole 与桌面 AutoCAD 共用用户配置，退出会把 `FILEDIA=0` 写回注册表，
   用户下次打开图纸就没有文件对话框。`cad_env.run_accore` 已做「置 0 → 跑 → 还原 + 注册表快照回滚」，
   自己手写 .scr 时也必须补这两句。

## 一键用法

```powershell
$py = "{PY}"
$tool = "{SKILLS}\cad-batch-edit\tools\cad_batch.py"

# 1) 只看图：各图层实体数
& $py $tool --dwg 原图.dwg --stats

# 2) 改图：跑一个 .lsp，另存新 DWG（原图不动）
& $py $tool --dwg 原图.dwg --out 新图.dwg --lisp 修改.lsp

# 3) 改图 + 自动核对实体数
& $py $tool --dwg 原图.dwg --out 新图.dwg --lisp 修改.lsp --verify
```

返回 JSON：`ok / returncode / seconds / out / out_bytes / work / log_tail`。
`ok:false` 时先看 `log_tail`，再从下面的对照表查。

## 常用 LISP 片段

**建层（红色、线宽 0.5）**
```lisp
(setq LAY "空调房间框")
(command "_.-LAYER" "_M" LAY "_C" "1" LAY "_LW" "0.5" LAY "")
```

**把某几层的多段线整体搬到新层（可按 y 范围只处理某一层平面的副本）**
```lisp
(setq ss (ssget "X" (list (cons 0 "LWPOLYLINE") (cons 8 "ROOM_*"))))
(if ss (progn (setq i 0)
  (while (< i (sslength ss))
    (setq ed (entget (ssname ss i)))
    (setq pts (mapcar 'cdr (vl-remove-if-not '(lambda (x) (= (car x) 10)) ed)))
    (setq cy (/ (apply '+ (mapcar 'cadr pts)) (float (length pts))))
    (if (< cy 500000.0) (entmod (subst (cons 8 LAY) (assoc 8 ed) ed)))
    (setq i (1+ i)))))
```

**删某层上的所有文字（旧编号/面积）**
```lisp
(setq ss (ssget "X" (list (cons 8 "ROOM_*"))))
(if ss (progn (setq i 0)
  (while (< i (sslength ss))
    (setq en (ssname ss i))
    (if (member (cdr (assoc 0 (entget en))) (list "TEXT" "MTEXT")) (entdel en))
    (setq i (1+ i)))))
```

**写居中文字（两行：编号+名称 / 面积）**
```lisp
(defun mktext (x y h s lay)
  (entmake (list (cons 0 "TEXT") (cons 100 "AcDbEntity") (cons 8 lay) (cons 62 1)
                 (cons 100 "AcDbText") (cons 10 (list x y 0.0)) (cons 11 (list x y 0.0))
                 (cons 40 h) (cons 1 s) (cons 7 "STANDARD") (cons 72 1) (cons 73 2))))
(mktext 460000.0 470000.0 600.0 "B103 健身房" LAY)
(mktext 460000.0 469000.0 450.0 "327.2 m2"   LAY)
```

**编号与面积在 Python 算，LISP 只负责写**
—— 编号规则、面积量算、排序都放 Python（ezdxf + shapely），LISP 只做「搬层 + 删旧字 + 写新字」，最省事也最不容易错。

## 验收（别只信 ok:true）

1. `--verify`：总数 delta 对得上，逐层差值只出现在预期的那几层。
2. 抽 3 间房核对：文字内容、面积数值、字号是否与图纸比例匹配。
3. 渲染一张 PNG 给用户看框是否落在墙上（PIL + ezdxf 读实体画线即可）。
4. 交付前确认**原图没被覆盖**——一律另存新文件名。

## 踩坑对照表

| 现象 | 原因 | 处理 |
|---|---|---|
| 「文件加载已取消」 | `SECURELOAD=1` | 先 `(setvar "SECURELOAD" 0)` |
| 「图层名无效」/中文变乱码 | LISP 里用了 Unicode 码点或 UTF-8 写盘 | 按 GBK 写 .lsp，中文用字面量 |
| 「输入中含有多余的闭括号」 | .lsp 被别的工具改写过引号/换行 | 用 `[IO.File]::WriteAllText` 或 Python 写盘，别用 PowerShell 双引号 here-string |
| DXF 转 DWG 报 `ErrorStatus=53` | 用 ezdxf 重建过 DXF，ATTRIB 句柄与块定义对不上 | 不要在 DWG 交付链上做 ezdxf 重建；直接改 DWG |
| 存完文件小了一圈 | `PROXYGRAPHICS=0` 剥掉了天正代理 | 恢复默认，重跑 |
| SAVEAS 后进程不退出 | QUIT 卡在提示 | 判定输出文件稳定后杀进程 |
| 中文路径写成 `??aiwork` | accoreconsole 非 Unicode 处理路径 | 复制到 ASCII 临时目录 |
| 用户下次打开图纸没有文件对话框 | `FILEDIA` 被写回 0 | 末尾 `(setvar "FILEDIA" 1)`；用 `cad_env.run_accore` 更稳 |

## 与其它 skill 的关系

- 读图取文字/实体：`read-cad-drawing`（`dwg_dump.py`）
- 拆房间、算面积：`extract-ac-rooms`
- 本 skill 只管「改」，测量与识图交给上面两个。
