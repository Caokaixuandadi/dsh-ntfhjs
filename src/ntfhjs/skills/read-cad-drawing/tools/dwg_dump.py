"""直接读 DWG：把图纸里的文字（TEXT/MTEXT/属性定义）连同图层、坐标全量导出来。

自己起一个 dwg-mcp-server 进程、走 MCP stdio 协议翻页拉全量数据，一次跑完一张图，
不用逐个工具调用、也不怕几千条文字翻页翻到手软。

用法：
    python tools/dwg_dump.py 建筑底图.dwg              # 导出 <图纸名>_texts.tsv / .json
    python tools/dwg_dump.py 建筑底图.dwg --limit 30    # 只看前 30 条

TSV 列：type  handle  layer  x  y  text
"""
from __future__ import annotations

import argparse
import json
import os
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

def find_server() -> Path:
    """找 dwg-mcp-server.exe：环境变量 NTFHJS_DWG_SERVER → 常见安装位置 → PATH。"""
    cands = []
    env = os.environ.get("NTFHJS_DWG_SERVER")
    if env:
        cands.append(Path(env))
    local = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    cands += [
        local / "DWGMCPServer" / "current" / "dwg-mcp-server.exe",
        local / "Programs" / "DWGMCPServer" / "dwg-mcp-server.exe",
        Path("C:/Program Files/DWGMCPServer/dwg-mcp-server.exe"),
    ]
    found = shutil.which("dwg-mcp-server") or shutil.which("dwg-mcp-server.exe")
    if found:
        cands.append(Path(found))
    for c in cands:
        if c.exists():
            return c
    raise SystemExit(
        "[错] 找不到 DWG 解析服务 dwg-mcp-server.exe\n"
        "     找过这些位置：\n"
        + "\n".join(f"       - {c}" for c in cands)
        + "\n     三条路：\n"
        "       1) 装 DWG MCP Server（默认装到 %LOCALAPPDATA%\\DWGMCPServer\\current\\）\n"
        "       2) 设环境变量 NTFHJS_DWG_SERVER=<dwg-mcp-server.exe 的绝对路径>\n"
        "       3) 用 --server 直接指定\n"
        "     只是想读文字：把图纸另存为 DXF，再用本脚本（DXF 不需要这个服务）")


SERVER = None  # 惰性解析，--server / 环境变量 / 常见位置，见 find_server()
TEXT_TYPES = ["AcDbText", "AcDbMText", "AcDbAttributeDefinition"]

for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


class McpStdio:
    """极简 MCP stdio 客户端：够用就好。"""

    def __init__(self, server: Path, roots: list[Path]):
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
        self._call("initialize", {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": {"name": "dsh-dwg-dump", "version": "1.0"},
        })
        self._notify("notifications/initialized", {})

    def _send(self, payload: dict) -> None:
        assert self.proc.stdin
        self.proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()

    def _notify(self, method: str, params: dict) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def _read_result(self, want_id: int) -> dict:
        assert self.proc.stdout
        while True:
            line = self.proc.stdout.readline()
            if not line:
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("dwg")
    ap.add_argument("--limit", type=int, default=0, help="only keep first N items (0 = all)")
    ap.add_argument("--keep-ascii-copy", action="store_true")
    ap.add_argument("--server", default=None,
                    help="dwg-mcp-server.exe 路径（也可用环境变量 NTFHJS_DWG_SERVER）")
    args = ap.parse_args()

    global SERVER
    if args.server:
        SERVER = Path(args.server).expanduser()
    else:
        try:
            SERVER = find_server()
        except SystemExit as exc:  # find_server 用 SystemExit 携带中文指引
            print(str(exc), file=sys.stderr)
            return 2
    if not SERVER.exists():
        print(f"[错] 指定的 DWG 解析服务不存在：{SERVER}", file=sys.stderr)
        return 2

    src = Path(args.dwg).expanduser().resolve()
    if not src.exists():
        print(f"not found: {src}", file=sys.stderr)
        return 2

    # libredwg 打不开中文路径，先落一个 ASCII 名副本。
    work = src
    tmp = None
    if not src.stem.isascii():
        fd, tmp_name = tempfile.mkstemp(prefix="__dwg_read_", suffix=".dwg", dir=str(src.parent))
        os.close(fd)
        tmp = Path(tmp_name)
        shutil.copy2(src, tmp)
        work = tmp
        print(f"[i] non-ASCII path -> temp copy {tmp.name}", file=sys.stderr)

    client = McpStdio(SERVER, [src.parent])
    rows: list[dict] = []
    try:
        roots = client.tool("dwg.list_roots")
        root_uri = roots["roots"][0]["uri"]
        opened = client.tool("dwg.open_file", rootUri=root_uri, relativePath=work.name)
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
                page = client.tool("dwg.query_objects", **kwargs)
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
        lmap = layer_names(client, doc, {str(r["layer_handle"]) for r in rows if r["layer_handle"] is not None})
        for r in rows:
            r["layer"] = lmap.get(str(r["layer_handle"]), r["layer_handle"])
        if rows and all(r["layer"] == r["layer_handle"] for r in rows):
            print("[w] 只拿到图层句柄、没换到图层名：图层表读取失败，按层统计不可用", file=sys.stderr)
    finally:
        client.close()
        if tmp and tmp.exists() and not args.keep_ascii_copy:
            tmp.unlink(missing_ok=True)

    if args.limit:
        rows = rows[: args.limit]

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


if __name__ == "__main__":
    raise SystemExit(main())
