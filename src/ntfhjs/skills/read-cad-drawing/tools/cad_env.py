"""CAD 与 DWG 解析环境的统一探测层（只用标准库）。

这个模块回答四个问题，全部按「先配置、再环境变量、再系统信息、最后问用户」的顺序：

1. 这台机器上的 AutoCAD 在哪（accoreconsole.exe）——查环境变量和**注册表**，
   所以装在 D 盘、非默认目录也能找到；
2. DWG 解析服务（dwg-mcp-server.exe）和它的 worker（dwg-worker.exe）在哪；
3. worker 依赖的 libiconv-2.dll 有没有、能不能自动补齐；
4. 当前环境到底哪里不通（--diagnose 用）。

设计约定：
* 明确配置错（环境变量指了不存在的文件）→ 抛 EnvError，不静默降级；
* 只是「没配」→ 返回 None，由调用方决定是提示还是报错；
* 任何探测都不写系统状态：不打注册表、不改 PATH、不装服务；
  唯一会写文件的地方是给 worker 目录补 libiconv-2.dll（有快照 + 幂等）。
"""
from __future__ import annotations

import glob
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ACAD_ENV = "NTFHJS_ACAD"
LIBICONV_ENV = "NTFHJS_LIBICONV"
SERVER_ENV = "NTFHJS_DWG_SERVER"
WORKER_ENV = "NTFHJS_DWG_WORKER"
DEBUG_ENV = "NTFHJS_DEBUG"

#: 带 accoreconsole.exe 的 Autodesk 产品（LT / 中望 / 浩辰 没有）
ACAD_PRODUCTS = (
    "AutoCAD",
    "AutoCAD Architecture",
    "AutoCAD MEP",
    "AutoCAD Electrical",
    "AutoCAD Mechanical",
    "AutoCAD Map 3D",
    "AutoCAD Plant 3D",
    "AutoCAD Civil 3D",
)

STATUS_DLL_NOT_FOUND = -1073741515  # 0xC0000135


class EnvError(RuntimeError):
    """环境不满足（缺组件、路径错）。调用方一般转成「一行中文 + 退出码」。"""


# ══════════════════════════ 通用小工具 ══════════════════════════
def _is_file(path) -> bool:
    try:
        return bool(path) and Path(path).is_file()
    except OSError:
        return False


def _sha256(path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _program_roots():
    """可能装 Autodesk 产品的根目录（Program Files 及其 32 位变体）。"""
    out = []
    for var in ("ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"):
        base = os.environ.get(var)
        if base:
            out.append(Path(base))
    out += [Path(r"C:\Program Files"), Path(r"C:\Program Files (x86)")]
    seen, uniq = set(), []
    for p in out:
        key = str(p).lower()
        if key not in seen and p.is_dir():
            seen.add(key)
            uniq.append(p)
    return uniq


def _version_key(text: str):
    """把 'R24.0' / 'AutoCAD 2018' 变成可排序的元组。"""
    nums, cur = [], ""
    for ch in str(text):
        if ch.isdigit():
            cur += ch
        elif cur:
            nums.append(int(cur))
            cur = ""
    if cur:
        nums.append(int(cur))
    return tuple(nums)


# ══════════════════════════ AutoCAD 探测 ══════════════════════════
def _acad_from_registry():
    """从注册表找 AcadLocation。

    AutoCAD 在每个语言/产品下都会写：
      HKLM\\SOFTWARE\\Autodesk\\AutoCAD\\<R版本>\\<ACAD-xxxx:语言>\\AcadLocation
    顺带看 WOW6432Node（32 位安装）和 HKCU（按用户安装）。
    返回 [(版本键, 路径)]，只保留 accoreconsole.exe 真实存在的。
    """
    try:
        import winreg  # noqa: WPS433 - 仅 Windows 有
    except ImportError:
        return []
    hits = []
    roots = [
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Autodesk\AutoCAD"),
        (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Autodesk\AutoCAD"),
        (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Autodesk\AutoCAD"),
    ]
    for hive, sub in roots:
        try:
            with winreg.OpenKey(hive, sub) as key:
                for i in range(winreg.QueryInfoKey(key)[0]):
                    try:
                        rname = winreg.EnumKey(key, i)
                    except OSError:
                        continue
                    try:
                        with winreg.OpenKey(key, rname) as rkey:
                            for j in range(winreg.QueryInfoKey(rkey)[0]):
                                try:
                                    pname = winreg.EnumKey(rkey, j)
                                except OSError:
                                    continue
                                loc = None
                                for value in ("AcadLocation",):
                                    try:
                                        with winreg.OpenKey(rkey, pname) as pkey:
                                            loc = winreg.QueryValueEx(pkey, value)[0]
                                    except OSError:
                                        loc = None
                                    if loc:
                                        break
                                if not loc:
                                    continue
                                exe = Path(str(loc)) / "accoreconsole.exe"
                                if _is_file(exe):
                                    hits.append((_version_key(rname), exe))
                    except OSError:
                        continue
        except OSError:
            continue
    return hits


def _acad_from_dirs():
    """扫常见安装目录（含非系统盘无法覆盖的情况：那部分靠注册表）。"""
    pats = []
    for root in _program_roots():
        for prod in ACAD_PRODUCTS:
            pats.append(str(root / "Autodesk" / (prod + "*") / "accoreconsole.exe"))
        pats.append(str(root / "Autodesk" / "*" / "accoreconsole.exe"))
    hits = []
    for pat in pats:
        for hit in glob.glob(pat):
            p = Path(hit)
            if _is_file(p):
                hits.append((_version_key(p.parent.name), p))
    return hits


def _acad_from_path():
    exe = shutil.which("accoreconsole") or shutil.which("accoreconsole.exe")
    return Path(exe) if exe else None


def normalize_acad_config(config) -> str | None:
    """从插件配置里取 CAD 路径（config 可能是 dict，也可能是 None）。"""
    if not isinstance(config, dict):
        return None
    for key in ("acad", "acad_path", "accoreconsole", "autocad"):
        val = config.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip().strip('"')
    return None


def find_acad(explicit=None, config=None, strict: bool = True):
    """定位 accoreconsole.exe。

    顺序：显式参数 → 插件配置 → 环境变量 → 注册表 → 常见目录 → PATH。
    ``strict=True`` 时，「显式/配置/环境变量」给了但文件不存在会抛 EnvError；
    全都没有则返回 ``AcadInfo``（found=False），由调用方决定提示还是报错。
    """
    said = []
    for label, raw in (
        ("--acad 参数", explicit),
        ("插件配置", normalize_acad_config(config)),
        ("环境变量 " + ACAD_ENV, os.environ.get(ACAD_ENV)),
    ):
        raw = (raw or "").strip().strip('"')
        if not raw:
            continue
        said.append("{}={}".format(label, raw))
        p = Path(raw).expanduser()
        if _is_file(p):
            return AcadInfo(p, label, "指定")
        if strict:
            raise EnvError(
                "{} 指向的 accoreconsole.exe 不存在：{}\n"
                "      改对，或删掉这个设置让程序自己找。".format(label, p))

    hits = _acad_from_registry()
    if hits:
        hits.sort(key=lambda kv: kv[0])
        return AcadInfo(hits[-1][1], "注册表", "自动")

    hits = _acad_from_dirs()
    if hits:
        hits.sort(key=lambda kv: kv[0])
        return AcadInfo(hits[-1][1], "常见安装目录", "自动")

    onpath = _acad_from_path()
    if onpath:
        return AcadInfo(onpath, "PATH", "自动")

    return AcadInfo(None, None, "未找到", searched=_acad_search_notes())


class AcadInfo:
    """CAD 探测结果。``found`` 为假时 ``notes`` 说明找过哪里、下一步怎么办。"""

    def __init__(self, path, source="未找到", kind="自动", searched=None):
        self.path = Path(path) if path else None
        self.source = source
        self.kind = kind          # 指定 / 自动 / 未找到
        self.searched = searched or []

    @property
    def found(self) -> bool:
        return self.path is not None

    def to_dict(self):
        return {
            "found": self.found,
            "path": str(self.path) if self.path else None,
            "source": self.source,
            "kind": self.kind,
            "searched": self.searched,
        }

    def __str__(self):
        return str(self.path) if self.path else ""


def _acad_search_notes():
    notes = []
    notes.append("注册表：HKLM/HKCU\\SOFTWARE\\[WOW6432Node\\]Autodesk\\AutoCAD\\<R版本>\\<产品:语言>\\AcadLocation")
    roots = "、".join(str(p) for p in _program_roots()) or "（没有 Program Files）"
    notes.append("安装目录：{}\\Autodesk\\AutoCAD*\\accoreconsole.exe".format(roots))
    notes.append("PATH")
    return notes


def acad_help_text(info: AcadInfo | None = None) -> str:
    """找不到 CAD 时给用户看的话（含找过的位置和三条出路）。"""
    notes = (info.searched if info else _acad_search_notes())
    lines = [
        "找不到 accoreconsole.exe（AutoCAD 的命令行版）。",
        "  找过这些地方：",
    ]
    lines += ["    - " + n for n in notes]
    lines += [
        "  说明：只有完整版 AutoCAD（2010 及以后）带这个命令；",
        "        AutoCAD LT、中望 CAD、浩辰 CAD 都没有，装插件不会让它出现。",
        "  三条出路：",
        "    1) 装了 AutoCAD 但装在非默认盘：把 accoreconsole.exe 的完整路径写进环境变量 "
        + ACAD_ENV,
        "    2) 在插件配置里填 acad=<路径>",
        "    3) 先用 CAD 把 DWG 另存为 DXF，再把 DXF 给插件（不需要这个命令）",
    ]
    return "\n".join(lines)


def acad_smoke(exe, timeout: float = 180) -> tuple[bool, str]:
    """在 accoreconsole 里跑一句 LISP，确认它真能用（文件在 ≠ 能用）。

    做法：写一个最小 DXF，让它 `(princ "SMOKE_OK:<ACADVER>")`。
    返回 (是否通过, 说明)。超时/崩溃都算不通过。
    """
    exe = Path(exe)
    work = Path(tempfile.mkdtemp(prefix="acadsmoke_"))
    try:
        dxf = work / "probe.dxf"
        dxf.write_text(_MIN_DXF, encoding="ascii")
        # 让 LISP 把版本号写进文件：比看 stdout 可靠（accoreconsole 的输出会被重定向丢掉）
        marker = work / "smoke.txt"
        scr = work / "probe.scr"
        scr.write_text(
            '(setq f (open "{}" "w"))\n'
            '(write-line (getvar "ACADVER") f)\n'
            '(close f)\n'
            'quit\n'.format(marker.as_posix().replace("/", "\\\\")),
            encoding="ascii", errors="replace")
        try:
            proc = subprocess.run(
                [str(exe), "/i", str(dxf), "/s", str(scr)],
                cwd=str(work), capture_output=True, timeout=timeout,
                errors="replace", text=True)
        except subprocess.TimeoutExpired:
            return False, "启动超时（{} 秒无响应，可能弹了对话框或缺字体）".format(int(timeout))
        except OSError as exc:
            return False, "无法启动：{}".format(exc)
        out = (proc.stdout or "") + (proc.stderr or "")
        if marker.is_file():
            ver = marker.read_text(encoding="ascii", errors="replace").strip()
            return True, "可用，AutoCAD 内部版本 {}".format(ver or "未知")
        low = out.lower()
        if "licens" in low:
            return False, "能启动但许可未就绪（先在 CAD 里登录/激活一次）"
        tail = (out.strip().splitlines() or ["无输出"])[-1][:200]
        return False, "启动失败（退出码 {}）：{}".format(proc.returncode, tail)
    finally:
        shutil.rmtree(work, ignore_errors=True)


# 最小可用的 ASCII DXF（R12 格式，只有空段）
_MIN_DXF = """0
SECTION
2
HEADER
9
$ACADVER
1
AC1009
0
ENDSEC
0
SECTION
2
ENTITIES
0
ENDSEC
0
EOF
"""


# accoreconsole 和桌面 AutoCAD 共用同一份用户配置，脚本里改过的系统变量
# 会在退出时被写回注册表 —— 以前每次都把 FILEDIA 留成 0，用户下次打开图纸
# 就没有文件对话框了（要手动敲 FILEDIA 1 才能恢复正常）。所以一律「先存后还原」。
_GUI_VARS = ("FILEDIA", "CMDDIA")


def _scr_with_restore(script_lines):
    """脚本头把对话框关掉、末尾再打开。

    注意：accoreconsole 一启动就把 FILEDIA 置 0（它没有界面），所以「存旧值再还原」
    在脚本里拿到的一定是 0，起不到作用；这里末尾显式置回 1，再由
    ``_restore_filedialog`` 在进程退出后按注册表快照精确还原。
    """
    head = ['(setvar "FILEDIA" 0)', '(setvar "CMDDIA" 0)']
    tail = ['(setvar "FILEDIA" 1)', '(setvar "CMDDIA" 1)']
    return head + list(script_lines) + tail


# accoreconsole 与桌面 AutoCAD 共用用户配置；退出时会把 FILEDIA 写回
# HKCU\Software\Autodesk\AutoCAD\<版本>\<ACAD-…>\FixedProfile\General Configuration\FileDialog。
# 不还原的话，用户下次打开图纸就没有文件对话框（要手动敲 FILEDIA 1）。所以：
# ① 脚本末尾显式把 FILEDIA/CMDDIA 置回 1（accoreconsole 启动时自己是 0，存旧值没用）；
# ② 跑之前记注册表快照、进程退出后按快照写回（快照才是用户真正的设置）。
_FILEDIALOG_ROOT = r"Software\Autodesk\AutoCAD"


def _filedialog_relpaths():
    r"""所有 <版本>\<ACAD-…>\FixedProfile\General Configuration 的相对路径。"""
    import winreg as _w
    out = []
    try:
        top = _w.OpenKey(_w.HKEY_CURRENT_USER, _FILEDIALOG_ROOT)
    except OSError:
        return out
    try:
        for i in range(_w.QueryInfoKey(top)[0]):
            try:
                ver = _w.EnumKey(top, i)
                vk = _w.OpenKey(top, ver)
            except OSError:
                continue
            try:
                for j in range(_w.QueryInfoKey(vk)[0]):
                    try:
                        acad = _w.EnumKey(vk, j)
                    except OSError:
                        break
                    rel = ver + "\\" + acad + r"\FixedProfile\General Configuration"
                    try:
                        k = _w.OpenKey(top, rel)
                    except OSError:
                        continue
                    k.Close()
                    out.append(rel)
            finally:
                vk.Close()
    finally:
        top.Close()
    return out


def _snapshot_filedialog():
    """{相对路径: FileDialog 当前值}；没有这个键的版本就不记。"""
    import winreg as _w
    snap = {}
    for rel in _filedialog_relpaths():
        full = _FILEDIALOG_ROOT + "\\" + rel
        try:
            k = _w.OpenKey(_w.HKEY_CURRENT_USER, full)
            try:
                snap[rel] = _w.QueryValueEx(k, "FileDialog")[0]
            finally:
                k.Close()
        except OSError:
            continue
    return snap


def _restore_filedialog(snap):
    """把 FileDialog 写回快照值。"""
    if not snap:
        return
    import winreg as _w
    for rel, value in snap.items():
        full = _FILEDIALOG_ROOT + "\\" + rel
        try:
            k = _w.OpenKey(_w.HKEY_CURRENT_USER, full, 0, _w.KEY_SET_VALUE)
            try:
                _w.SetValueEx(k, "FileDialog", 0, _w.REG_DWORD, int(value))
            finally:
                k.Close()
        except OSError:
            continue


def run_accore(exe, dwg, work, script_lines, timeout: float = 600):
    """在 accoreconsole 里跑脚本（图纸先复制成 ASCII 名，scr 用 ASCII 写）。

    返回 ``(returncode, 输出)``；超时抛 EnvError（带人话）。
    """
    exe = Path(exe)
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    suffix = Path(dwg).suffix.lower() or ".dwg"
    ascii_dwg = work / ("src" + suffix)          # 后缀要保留：SAVEAS 从 dxf 起也走这条路
    shutil.copy2(dwg, ascii_dwg)
    scr = work / "run.scr"
    body = "\n".join(_scr_with_restore(script_lines)) + "\nquit\n"
    scr.write_text(body, encoding="ascii", errors="replace")
    snap = _snapshot_filedialog()
    try:
        proc = subprocess.run(
            [str(exe), "/i", str(ascii_dwg), "/s", str(scr)],
            cwd=str(work), capture_output=True, timeout=timeout,
            errors="replace", text=True)
    except subprocess.TimeoutExpired:
        raise EnvError(
            "AutoCAD 命令行 {} 秒没有响应（可能是图纸太大、缺字体弹框或外部参照丢失）。\n"
            "      可以先用 CAD 打开一次这张图、把缺的字体/参照补齐，再跑。".format(int(timeout)))
    except OSError as exc:
        _restore_filedialog(snap)
        raise EnvError("无法启动 accoreconsole：{}".format(exc))
    finally:
        _restore_filedialog(snap)
    return proc.returncode, (proc.stdout or "") + (proc.stderr or "")


def dwg_header(path) -> str:
    """读 DWG 文件头 6 字节版本号：AC1032=2018、AC1027=2013、AC1024=2010…"""
    try:
        with open(path, "rb") as fh:
            return fh.read(6).decode("ascii", "replace")
    except OSError:
        return ""


def count_entities(exe: str, dwg, work=None, timeout: float = 180):
    """
    让 accoreconsole 重新打开 DWG，数全图实体数（LISP 写文件回读）。
    返回 None = 打不开（SAVEAS 半途失败 / 文件损坏 / 含代理对象）。
    """
    import shutil as _shutil
    import tempfile
    work = Path(work or tempfile.mkdtemp(prefix="dwgcount_"))
    work.mkdir(parents=True, exist_ok=True)
    src = work / ("count_src" + (Path(dwg).suffix or ".dwg"))
    marker = work / "count.txt"
    if marker.exists():
        try:
            marker.unlink()
        except OSError:
            pass
    try:
        _shutil.copy2(dwg, src)
    except OSError:
        return None
    scr = work / "count.scr"
    scr.write_text("\n".join([
        '(setq f (open "{}" "w"))'.format(marker.as_posix()),
        '(write-line (itoa (sslength (ssget "_X"))) f)',
        "(close f)",
        "quit",
    ]) + "\n", encoding="ascii", errors="replace")
    try:
        subprocess.run([exe, "/i", str(src), "/s", str(scr)],
                       capture_output=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        return None
    if not marker.is_file():
        return None
    try:
        return int(marker.read_text(encoding="utf-8", errors="replace").strip().splitlines()[0])
    except (OSError, ValueError, IndexError):
        return None


def classify_acad_failure(output: str, returncode: int) -> str:
    """把 accoreconsole 的一堆英文输出翻成一句人话（用于报错）。"""
    low = (output or "").lower()
    if "drawing file is not valid" in low or "invalid or incomplete dxf" in low:
        return "图纸打不开：文件损坏，或者它的版本比本机 AutoCAD 新（用新版 CAD 另存一次）"
    if "not found" in low and "font" in low:
        return "缺字体（CAD 弹了替换字体对话框）——先用 CAD 打开一次、替换字体后再跑"
    if "xref" in low and ("not found" in low or "unresolved" in low):
        return "外部参照（xref）缺失——把参照图一起拷过来或绑定后再跑"
    if "proxy" in low and "errorstatus" in low:
        return "图里有第三方（天正/鸿业）代理对象，CAD 命令行读不了——先用原软件导出 T3/炸开"
    if returncode != 0:
        return "AutoCAD 退出码 {}（详见上面的输出）".format(returncode)
    return "AutoCAD 没有产出文件（图纸可能被占用，或命令没有执行完）"


# ══════════════════════════ DWG 解析服务 / worker / iconv ══════════════════════════
def _local_appdata() -> Path:
    return Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))


def _cache_roots():
    roots = []
    env = os.environ.get("DWG_MCP_CACHE_DIR")
    if env:
        roots.append(Path(env))
    roots.append(Path(os.environ.get("USERPROFILE") or Path.home()) / ".cache" / "dwg-mcp-server")
    return [p for p in roots if p.is_dir()]


def find_server(explicit=None):
    """定位 dwg-mcp-server.exe。找不到抛 EnvError（附找过的位置）。"""
    cands = []
    if explicit:
        p = Path(str(explicit)).expanduser()
        if _is_file(p):
            return p
        raise EnvError("--server 指定的文件不存在：{}".format(p))
    env = os.environ.get(SERVER_ENV)
    if env:
        p = Path(env).expanduser()
        if _is_file(p):
            return p
        raise EnvError("环境变量 {} 指向的文件不存在：{}".format(SERVER_ENV, p))
    local = _local_appdata()
    cands += [
        local / "DWGMCPServer" / "current" / "dwg-mcp-server.exe",
        local / "Programs" / "DWGMCPServer" / "dwg-mcp-server.exe",
        Path("C:/Program Files/DWGMCPServer/dwg-mcp-server.exe"),
    ]
    for root in _cache_roots():
        cands += sorted(root.glob("*/*/dwg-mcp-server.exe"))
        cands += sorted(root.glob("**/dwg-mcp-server.exe"))[:8]
    exe = shutil.which("dwg-mcp-server") or shutil.which("dwg-mcp-server.exe")
    if exe:
        cands.append(Path(exe))
    for c in cands:
        if _is_file(c):
            return c
    raise EnvError(
        "找不到 DWG 解析服务 dwg-mcp-server.exe\n"
        "      找过这些位置：\n"
        + "\n".join("        - {}".format(c) for c in cands)
        + "\n      三条路：\n"
        "        1) 装一次 DWG 解析服务（默认装在 %LOCALAPPDATA%\\DWGMCPServer\\current\\）\n"
        "        2) 环境变量 " + SERVER_ENV + "=<dwg-mcp-server.exe 的绝对路径>\n"
        "        3) --server <路径>\n"
        "      只是想读文字：把图纸另存为 DXF，用 --via dxf（不需要这个服务）")


def find_worker(explicit=None):
    """定位 dwg-worker.exe：服务同目录、它的 _internal、npm 缓存、PATH。"""
    cands = []
    if explicit:
        cands.append(Path(str(explicit)))
    env = os.environ.get(WORKER_ENV)
    if env:
        p = Path(env).expanduser()
        if _is_file(p):
            return p
        raise EnvError("环境变量 {} 指向的文件不存在：{}".format(WORKER_ENV, p))
    local = _local_appdata()
    for base in (local / "DWGMCPServer" / "current",
                 local / "Programs" / "DWGMCPServer"):
        cands += [base / "dwg-worker.exe", base / "_internal" / "dwg-worker.exe"]
    for root in _cache_roots():
        cands += sorted(root.glob("**/dwg-worker.exe"))
    exe = shutil.which("dwg-worker") or shutil.which("dwg-worker.exe")
    if exe:
        cands.append(Path(exe))
    for c in cands:
        if _is_file(c):
            return c
    return None


def _iconv_candidates(worker: Path | None):
    cands = []
    if os.environ.get(LIBICONV_ENV):
        cands.append(Path(os.environ[LIBICONV_ENV]).expanduser())
    if worker:
        cands.append(worker.parent / "libiconv-2.dll")
    local = _local_appdata()
    cands += [
        local / "DWGMCPServer" / "current" / "libiconv-2.dll",
        local / "DWGMCPServer" / "current" / "_internal" / "libiconv-2.dll",
    ]
    # Git for Windows / MSYS2 自带（最常见的现成来源）
    git = shutil.which("git") or shutil.which("git.exe")
    if git:
        root = Path(git).resolve().parent.parent
        for rel in ("ucrt64/bin", "mingw64/bin", "usr/bin", "clang64/bin"):
            cands.append(root / rel / "libiconv-2.dll")
    pats = []
    for base in _program_roots() + [Path(r"C:\Git"), Path(r"D:\Git")]:
        pats += [
            base / "*" / "ucrt64" / "bin" / "libiconv-2.dll",
            base / "*" / "mingw64" / "bin" / "libiconv-2.dll",
            base / "*" / "usr" / "bin" / "libiconv-2.dll",
            base / "Git" / "ucrt64" / "bin" / "libiconv-2.dll",
            base / "Git" / "mingw64" / "bin" / "libiconv-2.dll",
            base / "Git" / "usr" / "bin" / "libiconv-2.dll",
        ]
    for pat in pats:
        for hit in glob.glob(str(pat)):
            cands.append(Path(hit))
    return cands


def find_iconv(worker=None):
    worker = Path(worker) if worker else find_worker()
    for c in _iconv_candidates(worker):
        if _is_file(c):
            return c
    return None


def worker_smoke(worker, timeout: float = 60) -> tuple[int, str]:
    """跑一次 worker --help，返回 (退出码, 输出)。0xC0000135 = 缺 DLL。"""
    try:
        proc = subprocess.run([str(worker), "--help"], capture_output=True,
                              timeout=timeout, errors="replace", text=True)
    except subprocess.TimeoutExpired:
        return -1, "worker --help 超时"
    except OSError as exc:
        return -1, "worker 无法启动：{}".format(exc)
    return proc.returncode, ((proc.stdout or "") + (proc.stderr or ""))[:400]


def ensure_worker(worker=None, copy_iconv: bool = True) -> dict:
    """自检并（可选）自动补 libiconv-2.dll。

    返回 dict：ok / worker / iconv / copied / message / hint。
    只在本机 worker 目录里写一个 DLL，幂等（SHA-256 相同就跳过）。
    """
    worker = Path(worker) if worker else find_worker()
    out = {"ok": False, "worker": str(worker) if worker else None,
           "iconv": None, "copied": False, "message": "", "hint": ""}
    if not worker:
        out["message"] = ("找不到 dwg-worker.exe（DWG 解析服务的解析进程）——"
                          "只有 dwg-mcp-server.exe 是跑不起来的")
        out["hint"] = ("请安装完整的 DWG 解析服务（npm i @dmytro-prototypes/dwg-mcp-server "
                       "会带 dwg-worker.exe），或设环境变量 " + WORKER_ENV + "=<路径>")
        return out

    code, text = worker_smoke(worker)
    if code == 0:
        out["ok"] = True
        out["message"] = "worker 可用"
        out["iconv"] = str(find_iconv(worker) or "") or None
        return out

    if code == STATUS_DLL_NOT_FOUND or "0xc0000135" in text.lower():
        src = find_iconv(worker)
        out["iconv"] = str(src) if src else None
        if not src:
            out["message"] = "worker 缺 libiconv-2.dll，且本机没找到可用的副本"
            out["hint"] = ("装一个 Git for Windows（自带该 DLL），或把 libiconv-2.dll 的路径写进 "
                           "环境变量 " + LIBICONV_ENV)
            return out
        if not copy_iconv:
            out["message"] = "worker 缺 libiconv-2.dll（已找到 {}，未复制）".format(src)
            return out
        target = worker.parent / "libiconv-2.dll"
        try:
            if _is_file(target) and _sha256(target) == _sha256(src):
                out["copied"] = False
            else:
                shutil.copy2(src, target)
                out["copied"] = True
        except OSError as exc:
            out["message"] = "复制 libiconv-2.dll 失败：{}".format(exc)
            out["hint"] = ("该目录可能不允许写。把 DLL 手动放到 {}，"
                           "或设 " + LIBICONV_ENV + " 指向它").format(worker.parent)
            return out
        code2, text2 = worker_smoke(worker)
        out["ok"] = code2 == 0
        out["message"] = ("已补 libiconv-2.dll（来自 {}），worker 可用".format(src)
                          if out["ok"] else
                          "已补 DLL 但 worker 仍起不来：{}".format(text2.strip()[-160:]))
        return out

    out["message"] = "worker 起不来（退出码 {}）：{}".format(code, text.strip()[-200:])
    out["hint"] = "把这段输出发给维护者，或重装一次 DWG 解析服务"
    return out


# ══════════════════════════ 路径卫生 ══════════════════════════
class AsciiWork:
    """给「只吃 ASCII 路径」的解析器准备一份工位。

    - 文件名或父目录含非 ASCII → 复制到 %TEMP% 下的纯 ASCII 目录；
    - 本来就是 ASCII → 直接用原文件（省一次拷贝）；
    - ``root`` 是交给解析器当允许根目录的那个目录。
    """

    def __init__(self, src, keep: bool = False):
        self.src = Path(src).resolve()
        self._keep = keep
        self._tmpdir = None
        self.path = self.src
        self.root = self.src.parent
        self.copied = False
        try:
            ok = str(self.src).isascii()
        except UnicodeDecodeError:
            ok = False
        if not ok:
            self._tmpdir = Path(tempfile.mkdtemp(prefix="dwgread_"))
            target = self._tmpdir / ("input" + (self.src.suffix or ".dwg"))
            shutil.copy2(self.src, target)
            self.path = target
            self.root = self._tmpdir
            self.copied = True

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.cleanup()
        return False

    def cleanup(self):
        if self._tmpdir and not self._keep:
            shutil.rmtree(self._tmpdir, ignore_errors=True)
            self._tmpdir = None


# ══════════════════════════ 体检 / 诊断 ══════════════════════════
def _module_version(name: str):
    try:
        mod = __import__(name)
    except Exception:
        return None
    for attr in ("__version__", "version"):
        val = getattr(mod, attr, None)
        if isinstance(val, str):
            return val
    return "已安装"


def collect_environment(config=None) -> dict:
    """把「这台机器上 CAD 链路的所有关键状态」收成一份可回传的字典。"""
    env = {
        "python": sys.version.split()[0],
        "python_exe": sys.executable,
        "platform": sys.platform,
        "modules": {m: _module_version(m) for m in ("ezdxf", "openpyxl", "pymupdf", "cv2", "rapidocr_onnxruntime")},
        "env_vars": {k: os.environ.get(k) for k in (ACAD_ENV, SERVER_ENV, WORKER_ENV, LIBICONV_ENV)},
    }
    acad = find_acad(config=config, strict=False)
    env["acad"] = acad.to_dict()
    if acad.found:
        ok, msg = acad_smoke(acad.path)
        env["acad"]["smoke"] = {"ok": ok, "message": msg}
    worker = find_worker()
    env["worker"] = {"path": str(worker) if worker else None}
    env["iconv"] = {"path": str(iconv) if (iconv := find_iconv(worker)) else None}
    if worker:
        code, text = worker_smoke(worker)
        env["worker"]["smoke"] = {"exit": code, "ok": code == 0,
                                  "message": (text.strip().splitlines() or [""])[0][:200]}
    try:
        env["server"] = {"path": str(find_server())}
    except EnvError as exc:
        env["server"] = {"path": None, "error": str(exc).splitlines()[0]}
    return env


def diagnose_text(config=None) -> str:
    """人读版诊断（命令行 --diagnose 用）。"""
    env = collect_environment(config)
    lines = ["== DWG 读图链路体检 ==",
             "Python      : {} ({})".format(env["python"], env["python_exe"]),
             "模块        : " + "、".join(
                 "{} {}".format(k, v or "缺") for k, v in env["modules"].items())]
    acad = env["acad"]
    if acad["found"]:
        smoke = acad.get("smoke") or {}
        lines.append("AutoCAD     : {}（来源：{}，{}）".format(
            acad["path"], acad["source"], "可用" if smoke.get("ok") else "不可用"))
        if not smoke.get("ok"):
            lines.append("               {}".format(smoke.get("message")))
    else:
        lines.append("AutoCAD     : 未找到（DWG→DXF、老图另存都用不了）")
        for note in acad.get("searched") or []:
            lines.append("               查过：" + note)
    server = env["server"]
    lines.append("解析服务    : " + (server.get("path") or "未找到（{}）".format(server.get("error"))))
    worker = env["worker"]
    if worker.get("path"):
        smoke = worker.get("smoke") or {}
        lines.append("worker      : {}（{}）".format(
            worker["path"], "可用" if smoke.get("ok") else "起不来：{}".format(smoke.get("message"))))
    else:
        lines.append("worker      : 未找到（只装 dwg-mcp-server.exe 是读不了图的）")
    lines.append("libiconv    : " + (env["iconv"]["path"] or "未找到"))
    lines.append("")
    lines.append("建议：把这份输出整段发回给维护者即可定位问题。")
    return "\n".join(lines)
