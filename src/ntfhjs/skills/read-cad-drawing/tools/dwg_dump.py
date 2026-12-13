"""直接读 DWG：把图纸里的文字（TEXT/MTEXT/块属性）连同图层、坐标全量导出来。

两条通道，自动选：

* ``mcp`` —— 自己起一个 dwg-mcp-server 进程、走 MCP stdio 协议翻页拉全量；
  需要 ``dwg-mcp-server.exe`` + ``dwg-worker.exe`` + ``libiconv-2.dll`` 三件都在。
* ``dxf`` —— 借 AutoCAD 的 ``accoreconsole.exe`` 把 DWG 转成 DXF，再用 ``ezdxf`` 直接读；
  只要机器上有 AutoCAD 就能跑，不依赖上面那三个文件，中文也更稳（AC1032 不走码表）。

用法：
    python tools/dwg_dump.py 建筑底图.dwg               # 自动选通道
    python tools/dwg_dump.py 建筑底图.dwg --via dxf      # 强制走 CAD 转 DXF
    python tools/dwg_dump.py --diagnose                  # 只看环境体检，不读图
    python tools/dwg_dump.py 建筑底图.dwg --limit 30     # 只看前 30 条

TSV 列：type  handle  layer  layer_handle  x  y  text
"""
from __future__ import annotations

import argparse
import json
import os
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

# 控制台编码兜底：cp936 下 print 中文/² 之类字符会抛 UnicodeEncodeError 把脚本打崩，
# 这里只放宽 errors，不改编码本身（保持与终端一致）。
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

_HERE = Path(__file__).resolve().parent
if str(_HERE) not in sys.path:
    sys.path.insert(0, str(_HERE))

import cad_env  # noqa: E402  （同目录的探测层）

TEXT_TYPES = ["AcDbText", "AcDbMText", "AcDbAttributeDefinition", "AcDbAttribute"]


class McpStdio:
    """极简 MCP stdio 客户端：够用就好。"""

    def __init__(self, server: Path, roots: list[Path], timeout: float | None = None):
        # MCP 通道以前 readline() 无限挂起：CAD 卡住时整条识图流程永远不返回。
        # 现在由后台线程泵 stdout，取结果带超时（--timeout 同时管两条通道）。
        self.timeout = float(timeout if timeout else os.environ.get("NTFHJS_MCP_TIMEOUT") or 120)
        args = [str(server)]
        for root in roots:
            args += ["--allowed-root", str(root)]
        self.proc = subprocess.Popen(
            args,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        self._id = 0
        self._lock = threading.Lock()
        self._q: "queue.Queue[str | None]" = queue.Queue()
        threading.Thread(target=self._pump, daemon=True).start()
        self._call("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "dsh-dwg-dump", "version": "1.1"},
        })
        self._notify("notifications/initialized", {})

    def _send(self, payload: dict) -> None:
        assert self.proc.stdin
        self.proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()

    def _notify(self, method: str, params: dict) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def _pump(self) -> None:
        assert self.proc.stdout
        try:
            for line in self.proc.stdout:
                self._q.put(line)
        except Exception:
            pass
        finally:
            self._q.put(None)          # 进程退出标记

    def _read_result(self, want_id: int) -> dict:
        while True:
            try:
                line = self._q.get(timeout=self.timeout)
            except queue.Empty:
                raise RuntimeError(
                    "dwg-mcp-server 超过 {:g}s 没有返回（CAD/MCP 卡住）；"
                    "确认 dwg-worker 正常，或用 --via dxf".format(self.timeout))
            if line is None:
                raise RuntimeError("dwg-mcp-server exited early")
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("id") != want_id:
                continue
            if "error" in msg:
                raise RuntimeError(f"MCP error: {msg['error']}")
            return msg["result"]

    def _call(self, method: str, params: dict) -> dict:
        with self._lock:
            self._id += 1
            rid = self._id
            self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
            return self._read_result(rid)

    def tool(self, name: str, **arguments) -> dict:
        result = self._call("tools/call", {"name": name, "arguments": arguments})
        content = result.get("content") or []
        if content and content[0].get("type") == "text":
            text = content[0]["text"]
            try:
                return json.loads(text)
            except json.JSONDecodeError:
                return {"_raw": text}
        return result

    def close(self) -> None:
        try:
            if self.proc.stdin:
                self.proc.stdin.close()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


# ══════════════════════════ 通道一：DWG 解析服务（MCP） ══════════════════════════
def layer_names(client, doc: str, handles: set[str]) -> dict[str, str]:
    """图层句柄 → 图层名。select ["layer"] 拿回来的是句柄，不是名字。"""
    out: dict[str, str] = {}
    if not handles:
        return out
    try:
        page = client.tool("dwg.query_objects", documentId=doc,
                           typeName="AcDbLayerTableRecord", mode="summary",
                           limit=500, select=["name"])
        for it in page.get("items", []):
            props = it.get("properties") or {}
            nm = props.get("name") or props.get("layer_name")
            h = it.get("handle")
            if h is not None and nm:
                out[str(h)] = str(nm)
    except Exception as exc:  # 老后端可能没有这个类型
        print(f"[w] 图层表读取失败（{exc}），layer 只能给句柄", file=sys.stderr)
    missing = [h for h in handles if h not in out]
    if missing:
        try:
            got = client.tool("dwg.get_objects", documentId=doc,
                              handles=missing, select=["name"])
            for it in got.get("items", []) or got.get("objects", []):
                props = it.get("properties") or {}
                nm = props.get("name") or props.get("layer_name")
                h = it.get("handle")
                if h is not None and nm:
                    out[str(h)] = str(nm)
        except Exception as exc:
            print(f"[w] 逐层取名失败（{exc}）", file=sys.stderr)
    return out


def dump_via_mcp(src: Path, args, work: cad_env.AsciiWork) -> list[dict]:
    """走 dwg-mcp-server + dwg-worker 取文字。"""
    try:
        server = cad_env.find_server(args.server)
    except cad_env.EnvError as exc:
        raise cad_env.EnvError(str(exc))
    print(f"[i] 服务: {server}", file=sys.stderr)

    runtime = cad_env.ensure_worker(args.worker, copy_iconv=not args.no_iconv_fix)
    if not runtime["ok"]:
        raise cad_env.EnvError(
            "{}\n      {}".format(runtime["message"], runtime["hint"]).rstrip())
    print("[i] " + str(runtime["message"]), file=sys.stderr)

    rows: list[dict] = []
    client = McpStdio(server, [work.root], timeout=args.timeout)
    try:
        roots = client.tool("dwg.list_roots")
        root_uri = roots["roots"][0]["uri"]
        opened = client.tool("dwg.open_file", rootUri=root_uri,
                             relativePath=work.path.name)
        doc = opened["documentId"]
        print(f"[i] opened, backend={opened.get('backend')}", file=sys.stderr)

        for type_name in TEXT_TYPES:
            cursor = None
            while True:
                kwargs = {
                    "documentId": doc,
                    "typeName": type_name,
                    "mode": "summary",
                    "limit": 200,
                    "select": ["text_value", "text", "layer", "ins_pt"],
                    "scope": {"space": "modelSpace"},
                }
                if cursor:
                    kwargs["cursor"] = cursor
                try:
                    page = client.tool("dwg.query_objects", **kwargs)
                except RuntimeError as exc:
                    if type_name == "AcDbAttribute":
                        print("[w] 该后端不索引块属性（ATTRIB），这类文字请用 --via dxf",
                              file=sys.stderr)
                        break
                    raise
                for item in page.get("items", []):
                    props = item.get("properties") or {}
                    raw = props.get("text_value") or props.get("text")
                    if not raw:
                        continue
                    pt = props.get("ins_pt") or [None, None]
                    rows.append({
                        "type": type_name,
                        "handle": item.get("handle"),
                        "layer_handle": props.get("layer"),
                        "layer": None,          # 下面用图层表回填真名
                        "x": pt[0],
                        "y": pt[1] if len(pt) > 1 else None,
                        "text": str(raw),
                    })
                cursor = page.get("nextCursor")
                if not cursor:
                    break
                if args.limit and len(rows) >= args.limit:
                    break
            if args.limit and len(rows) >= args.limit:
                break

        lmap = layer_names(client, doc, {str(r["layer_handle"]) for r in rows
                                        if r["layer_handle"] is not None})
        for r in rows:
            r["layer"] = lmap.get(str(r["layer_handle"]), r["layer_handle"])
        if rows and all(r["layer"] == r["layer_handle"] for r in rows):
            print("[w] 只拿到图层句柄、没换到图层名：图层表读取失败，按层统计不可用",
                  file=sys.stderr)
    finally:
        client.close()
    return rows


# ══════════════════════════ 通道二：CAD 转 DXF 后直读（ezdxf） ══════════════════════════
def dump_via_dxf(src: Path, args, work: cad_env.AsciiWork) -> list[dict]:
    """借 AutoCAD 把 DWG 转 DXF，再用 ezdxf 读文字（不依赖解析服务）。"""
    try:
        import ezdxf  # noqa: WPS433
    except ImportError:
        raise cad_env.EnvError(
            "走 DXF 通道需要 ezdxf（Python 库），当前解释器里没有。\n"
            "      装法：<python> -m pip install ezdxf\n"
            "      或者改用 DWG 解析服务：装 dwg-mcp-server 后用 --via mcp")
    info = cad_env.find_acad(config=args.config, strict=True)
    if not info.found:
        raise cad_env.EnvError(cad_env.acad_help_text(info))
    print(f"[i] CAD: {info.path}（来源：{info.source}）", file=sys.stderr)

    outdir = Path(tempfile.mkdtemp(prefix="dxfout_"))
    try:
        dxf = outdir / "base.dxf"
        rc, output = cad_env.run_accore(
            info.path, work.path, outdir,
            ['_.DXFOUT', '"{}"'.format(dxf.as_posix()), '16'],
            timeout=args.timeout)
        if not dxf.is_file():
            raise cad_env.EnvError("DWG 转 DXF 失败：" + cad_env.classify_acad_failure(output, rc))
        print(f"[i] DXF: {dxf.stat().st_size / 1048576:.1f} MB", file=sys.stderr)
        try:
            doc = ezdxf.readfile(str(dxf))
        except Exception as exc:  # noqa: BLE001
            raise cad_env.EnvError("DXF 解析失败：{}".format(exc))

        rows: list[dict] = []
        for e in doc.modelspace():
            kind = e.dxftype()
            if kind == "TEXT":
                raw = e.dxf.text
            elif kind == "MTEXT":
                raw = e.plain_text()
            elif kind == "INSERT":
                for att in getattr(e, "attribs", []) or []:
                    rows.append({
                        "type": "AcDbAttribute",
                        "handle": att.dxf.handle,
                        "layer_handle": None,
                        "layer": att.dxf.layer,
                        "x": attr_pt(att),
                        "y": attr_pt(att, index=1),
                        "text": str(att.dxf.text),
                    })
                continue
            else:
                continue
            if not raw:
                continue
            pt = e.dxf.insert if e.dxf.hasattr("insert") else None
            rows.append({
                "type": "AcDbText" if kind == "TEXT" else "AcDbMText",
                "handle": e.dxf.handle,
                "layer_handle": None,
                "layer": e.dxf.layer,
                "x": getattr(pt, "x", None),
                "y": getattr(pt, "y", None),
                "text": str(raw),
            })
        bad = sum(1 for r in rows if "\ufffd" in r["text"])
        if bad:
            print(f"[w] {bad} 条文字含乱码（U+FFFD）：这张图的版本可能比 CAD 新", file=sys.stderr)
        return rows
    finally:
        shutil.rmtree(outdir, ignore_errors=True)


def attr_pt(entity, index: int = 0):
    try:
        pt = entity.dxf.insert
        return (pt.x, pt.y)[index]
    except Exception:
        return None


# ══════════════════════════ 入口 ══════════════════════════
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("dwg", nargs="?", help="图纸路径（.dwg 或 .dxf）")
    ap.add_argument("--limit", type=int, default=0, help="only keep first N items (0 = all)")
    ap.add_argument("--via", choices=["auto", "mcp", "dxf"], default="auto",
                    help="读图通道：mcp=解析服务，dxf=CAD 转 DXF（默认自动选）")
    ap.add_argument("--server", default=None, help="dwg-mcp-server.exe（或环境变量 " + cad_env.SERVER_ENV + "）")
    ap.add_argument("--worker", default=None, help="dwg-worker.exe（或环境变量 " + cad_env.WORKER_ENV + "）")
    ap.add_argument("--config", default=None, help="插件配置 JSON 文件（里面可以写 acad=<路径>）")
    ap.add_argument("--timeout", type=float, default=600, help="CAD 单次调用超时（秒）")
    ap.add_argument("--no-iconv-fix", action="store_true", help="不要自动补 libiconv-2.dll")
    ap.add_argument("--keep-ascii-copy", action="store_true", help="保留临时 ASCII 副本（排查用）")
    ap.add_argument("--diagnose", action="store_true", help="只输出环境体检，不读图")
    args = ap.parse_args()

    if isinstance(args.config, str):
        try:
            args.config = json.loads(Path(args.config).read_text(encoding="utf-8-sig"))
        except Exception:
            args.config = None

    if args.diagnose:
        print(cad_env.diagnose_text(args.config))
        return 0
    if not args.dwg:
        ap.error("需要图纸路径（或加 --diagnose）")

    src = Path(args.dwg).expanduser().resolve()
    if not src.exists():
        print(f"not found: {src}", file=sys.stderr)
        return 2

    # DXF 直接给进来：不需要任何 CAD / 服务
    if src.suffix.lower() == ".dxf":
        args.via = "dxf"
        args.limit = args.limit

    with cad_env.AsciiWork(src, keep=args.keep_ascii_copy) as work:
        if src.suffix.lower() == ".dxf":
            try:
                import ezdxf  # noqa: F401
            except ImportError:
                print("[错] 读 DXF 需要 ezdxf：<python> -m pip install ezdxf", file=sys.stderr)
                return 2
            rows = _read_dxf_directely(src, args)
        elif args.via == "dxf":
            try:
                rows = dump_via_dxf(src, args, work)
            except cad_env.EnvError as exc:
                print("[错] " + str(exc), file=sys.stderr)
                return 2
        elif args.via == "mcp":
            try:
                rows = dump_via_mcp(src, args, work)
            except cad_env.EnvError as exc:
                print("[错] " + str(exc), file=sys.stderr)
                return 2
        else:  # auto：先试服务，不行再试 CAD
            rows = None
            try:
                rows = dump_via_mcp(src, args, work)
            except cad_env.EnvError as exc:
                print("[i] 解析服务不可用：{}".format(str(exc).splitlines()[0]), file=sys.stderr)
            if rows is None:
                try:
                    print("[i] 改用 AutoCAD 转 DXF 通道…", file=sys.stderr)
                    rows = dump_via_dxf(src, args, work)
                except cad_env.EnvError as exc:
                    print("[错] 两条通道都用不了。\n" + str(exc), file=sys.stderr)
                    return 2

    if args.limit:
        rows = rows[: args.limit]

    if not rows:
        print("[w] 没读到任何文字：如果这张图是天正/鸿业画的，先在那套软件里"
              "「图形导出 / 另存 T3 / 炸开」，把自定义对象变成普通文字再读", file=sys.stderr)

    out_tsv = src.with_name(f"{src.stem}_texts.tsv")
    out_json = src.with_name(f"{src.stem}_texts.json")
    with out_tsv.open("w", encoding="utf-8", newline="") as fh:
        fh.write("type\thandle\tlayer\tlayer_handle\tx\ty\ttext\n")
        for r in rows:
            x = f"{r['x']:.1f}" if isinstance(r["x"], (int, float)) else ""
            y = f"{r['y']:.1f}" if isinstance(r["y"], (int, float)) else ""
            fh.write(f"{r['type']}\t{r['handle']}\t{r['layer']}\t{r['layer_handle']}\t{x}\t{y}\t{r['text']}\n")
    out_json.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")

    layers: dict[str, int] = {}
    for r in rows:
        layers[str(r["layer"])] = layers.get(str(r["layer"]), 0) + 1
    print(f"[OK] {len(rows)} texts -> {out_tsv.name}")
    print("[OK] layers: " + ", ".join(
        f"{k}x{v}" for k, v in sorted(layers.items(), key=lambda kv: -kv[1])[:10]))
    return 0


def _read_dxf_directely(src: Path, args) -> list[dict]:
    """输入本身就是 DXF：直接用 ezdxf 读（不需要副本、不需要 CAD）。"""
    import ezdxf  # noqa: WPS433
    doc = ezdxf.readfile(str(src))
    rows = []
    for e in doc.modelspace():
        kind = e.dxftype()
        if kind == "TEXT":
            raw, typ = e.dxf.text, "AcDbText"
        elif kind == "MTEXT":
            raw, typ = e.plain_text(), "AcDbMText"
        else:
            continue
        if not raw:
            continue
        pt = e.dxf.insert if e.dxf.hasattr("insert") else None
        rows.append({
            "type": typ, "handle": e.dxf.handle, "layer_handle": None,
            "layer": e.dxf.layer,
            "x": getattr(pt, "x", None), "y": getattr(pt, "y", None),
            "text": str(raw),
        })
    return rows


if __name__ == "__main__":
    raise SystemExit(main())
