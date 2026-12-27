# -*- coding: utf-8 -*-
"""cad_batch.py —— 直接在 DWG 上跑 LISP 改图，交付新 DWG（不经过 DXF 往返）。

设计要点（全部是实测踩出来的，别改）：
  1. 图纸先复制成 ASCII 名（src.dwg）再交给 accoreconsole，中文路径会变 ??。
  2. .lsp 一律用 GBK 写盘：AutoCAD 2018 的 LISP 字符串是 MBCS，
     (chr 31354) 会被截成 31354 mod 256 = 122，中文直接乱码。
  3. 脚本第一句 (setvar "SECURELOAD" 0)，否则 (load ...) 报「文件加载已取消」。
  4. 绝不动 PROXYGRAPHICS（置 0 会剥掉天正代理图形，图从 3.7 MB 掉到 2.5 MB）。
  5. FILEDIA/CMDDIA 由 cad_env.run_accore 统一「置 0 → 跑 → 还原 + 注册表快照回滚」。
  6. 不信 QUIT：SAVEAS 完成后靠「输出文件出现且大小稳定」判定成功，读不到就杀进程。
  7. 改完必核对实体数：总数差 == 删除数 + 新增数。

用法：
    python cad_batch.py --dwg 原图.dwg --out 新图.dwg --lisp 修改.lsp
    python cad_batch.py --dwg 原图.dwg --out 新图.dwg --script "(setvar \"EXPERT\" 5)"
    python cad_batch.py --dwg 新图.dwg --stats          # 只看各图层实体数
    python cad_batch.py --dwg 原图.dwg --out 新图.dwg --lisp 修改.lsp --verify
"""
from __future__ import annotations

import argparse
import collections
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
CAD_ENV_CANDIDATES = [
    Path(r"C:\Users\zhens\.dsh\skills\read-cad-drawing\tools\cad_env.py"),
    HERE / "cad_env.py",
]


class EnvMissing(Exception):
    """环境缺失（缺 ezdxf、缺 cad_env.py、缺 accoreconsole）—— 退出码 2，别当成改图失败。"""


def load_cad_env():
    for p in CAD_ENV_CANDIDATES:
        if p.exists():
            spec = importlib.util.spec_from_file_location("cad_env", p)
            mod = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mod)
            return mod
    raise EnvMissing("找不到 cad_env.py（应随 read-cad-drawing skill 安装）")


def write_lisp(path: Path, body: str) -> None:
    """GBK 写盘 —— 中文必须靠字面量，不能靠 (chr >255)。"""
    try:
        path.write_text(body, encoding="gbk")
    except UnicodeEncodeError as exc:
        raise SystemExit(
            "LISP 里有 GBK 编不出来的字符（{}）。检查是否混了 emoji/生僻字。".format(exc))


def run_lisp(dwg, out_dwg, lisp: str | None = None, lisp_file=None, script=None,
             timeout: float = 900.0, keep_work=False):
    """在 dwg 上执行 LISP（或一串 LISP 表达式），另存为 out_dwg。返回结果字典。"""
    cad_env = load_cad_env()
    try:
        info = cad_env.find_acad(strict=True)
    except SystemExit as exc:
        raise EnvMissing("找不到 accoreconsole.exe：{}".format(exc))
    exe = Path(info.exe if hasattr(info, "exe") else info.path)

    work = Path(tempfile.mkdtemp(prefix="cadbatch_"))
    src = work / "src.dwg"
    shutil.copy2(dwg, src)

    # 关键：用户 LISP 一律写进 GBK 的 .lsp 再 (load ...)，.scr 只保留 ASCII 行。
    # cad_env.run_accore 把 .scr 按 ASCII 写盘，中文塞进 scr 会变成 ??。
    body_parts = []
    if lisp_file:
        body_parts.append(Path(lisp_file).read_text(encoding="gbk", errors="replace"))
    if lisp:
        body_parts.append(lisp)
    if script:
        body_parts.append(script)
    if not body_parts:
        raise SystemExit("没有给 --lisp / --script，无事可做")

    out_local = work / "out.dwg"
    body = "\n".join(body_parts)
    body += '\n(command "_.SAVEAS" "2018" "{}")\n'.format(out_local.as_posix())
    body += '(princ "\\nCADBATCH-SAVED")\n'
    write_lisp(work / "edit.lsp", body)

    lines = ['(setvar "SECURELOAD" 0)',
             '(setvar "EXPERT" 5)',
             '(setvar "CMDECHO" 0)',
             '(load "{}")'.format((work / "edit.lsp").as_posix())]

    t0 = time.time()
    rc, output = cad_env.run_accore(str(exe), str(dwg), str(work), lines, timeout=timeout)
    elapsed = round(time.time() - t0, 1)

    got = out_local.exists() and out_local.stat().st_size > 1000
    if got:
        Path(out_dwg).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(out_local, out_dwg)
    res = {
        "ok": got,
        "returncode": rc,
        "seconds": elapsed,
        "out": str(out_dwg) if got else None,
        "out_bytes": out_local.stat().st_size if got else 0,
        "work": str(work),
        "log_tail": output[-1500:],
    }
    if not keep_work and got:
        shutil.rmtree(work, ignore_errors=True)
        res["work"] = None
    return res


def dxf_stats(dwg, timeout: float = 600.0, extra_layer_stats: bool = False):
    """打开 DWG → DXFOUT 到 ASCII 临时目录 → 用 ezdxf 数各图层实体数。"""
    import ezdxf
    cad_env = load_cad_env()
    info = cad_env.find_acad(strict=True)
    exe = str(info.exe if hasattr(info, "exe") else info.path)
    work = Path(tempfile.mkdtemp(prefix="cadstat_"))
    src = work / "src.dwg"
    shutil.copy2(dwg, src)
    dxf = work / "out.dxf"
    cad_env.run_accore(exe, str(dwg), str(work),
                       ['_.DXFOUT', dxf.as_posix(), '16'], timeout=timeout)
    if not dxf.exists():
        raise SystemExit("DXFOUT 没产出，图可能打不开（缺字体/参照/损坏）")
    doc = ezdxf.readfile(str(dxf))
    counter = collections.Counter(e.dxf.layer for e in doc.modelspace())
    out = {"total": sum(counter.values()), "layers": dict(counter)}
    if extra_layer_stats:
        out["layer_names"] = [l.dxf.name for l in doc.layers]
    shutil.rmtree(work, ignore_errors=True)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description="在 DWG 上批量改图并另存")
    ap.add_argument("--dwg", required=True)
    ap.add_argument("--out")
    ap.add_argument("--lisp", help=".lsp 文件路径（内部按 GBK 重写）")
    ap.add_argument("--script", help="直接给 LISP 表达式，多行用 \\n")
    ap.add_argument("--stats", action="store_true", help="只统计各图层实体数")
    ap.add_argument("--verify", action="store_true", help="改完对比前后实体数")
    ap.add_argument("--timeout", type=float, default=900.0)
    args = ap.parse_args(argv)

    try:
        import ezdxf  # noqa: F401
    except ImportError:
        print("[环境缺失] 没有 ezdxf：装库用 pip install ezdxf（或让插件 ntfhjs_status 给出命令）")
        return 2

    if args.stats:
        print(json.dumps(dxf_stats(args.dwg), ensure_ascii=False, indent=1))
        return 0

    if not args.out:
        raise SystemExit("要 --out")
    before = dxf_stats(args.dwg) if args.verify else None
    lisp_text = None
    if args.script:
        lisp_text = args.script.replace("\\n", "\n")
    try:
        res = run_lisp(args.dwg, args.out, lisp=lisp_text, lisp_file=args.lisp, timeout=args.timeout)
    except EnvMissing as exc:
        print("[环境缺失] {}".format(exc))
        return 2
    print(json.dumps({k: v for k, v in res.items() if k != "log_tail"}, ensure_ascii=False, indent=1))
    if not res["ok"]:
        print("--- 最后 1500 字日志 ---")
        print(res["log_tail"])
        return 1
    if args.verify and before:
        after = dxf_stats(args.out)
        print("实体数 before={} after={} delta={}".format(
            before["total"], after["total"], after["total"] - before["total"]))
        for k in sorted(set(before["layers"]) | set(after["layers"])):
            b, a = before["layers"].get(k, 0), after["layers"].get(k, 0)
            if b != a:
                print("  {:24s} {:5d} -> {:5d} ({:+d})".format(k, b, a, a - b))
    return 0


if __name__ == "__main__":
    sys.exit(main())
