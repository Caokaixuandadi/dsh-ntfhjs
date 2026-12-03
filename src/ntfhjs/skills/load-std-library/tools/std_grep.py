#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""规范库检索：先查已核索引，索引没有时全文扫 PDF，扫描件用 PDF 目录兜底。

用法：
    python std_grep.py 窗墙 传热系数 [--all] [--gb <PDF目录>] [--index <索引文件>]
                                      [--max N] [--json <输出文件>]

退出码：0 有命中 / 1 无命中 / 2 环境问题。
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable


# 延迟导入，--help 不依赖 pymupdf；真正检索时由 main 检查并赋值。
pymupdf: Any = None


# 规范简称、显示名、正文页偏移（书内页 = PDF 页 - 偏移）
STD_INFO: dict[str, tuple[str, int | None]] = {
    "GB50736": ("GB50736-2012", 12),
    "GB50189": ("GB50189-2015", 11),
    "GB55015": ("GB55015-2021", 4),
    "GBT50034": ("GB/T 50034-2024", 6),
    "GB55016": ("GB55016-2021", None),
    "GB51251": ("GB51251-2017", None),
    "JSCS2007": ("JSCS2007", None),
    "JSCS2009": ("JSCS2009", None),
    "SHOUCE20": ("SHOUCE20", None),
}

# 文件名里能认出的规范号（先认 GB/T 50034，避免被通用 GB 规则截成 GB50034）
FILENAME_STDS: tuple[tuple[str, str], ...] = (
    ("50034", "GBT50034"),
    ("50736", "GB50736"),
    ("50189", "GB50189"),
    ("55015", "GB55015"),
    ("55016", "GB55016"),
    ("51251", "GB51251"),
    ("JSCS2007", "JSCS2007"),
    ("JSCS2009", "JSCS2009"),
    ("SHOUCE20", "SHOUCE20"),
)


def _safe_console() -> None:
    """终端是 GBK 时，遇到 ² / ± / 生僻字只替换，不让脚本崩。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except (AttributeError, ValueError):
            pass


def _eprint(*args: Any, **kwargs: Any) -> None:
    print(*args, file=sys.stderr, **kwargs)


def _positive_int(text: str) -> int:
    try:
        value = int(text)
    except ValueError:
        raise argparse.ArgumentTypeError("必须是正整数") from None
    if value <= 0:
        raise argparse.ArgumentTypeError("必须是正整数")
    return value


def _display_name(std: str) -> str:
    if std in STD_INFO:
        return STD_INFO[std][0]
    return std or "未知规范"


def _offset_of(std: str) -> int | None:
    if std in STD_INFO:
        return STD_INFO[std][1]
    return None


def _detect_std(filename: str) -> str:
    """从 PDF 文件名认规范号，认不出就把文件名主干当标识。"""
    upper = filename.upper().replace(" ", "")
    for needle, std in FILENAME_STDS:
        if needle in upper:
            return std
    match = re.search(r"GB/?T?(\d{4,5})", upper)
    if match:
        digits = match.group(1)
        return ("GBT" + digits) if "50034" in digits else ("GB" + digits)
    return Path(filename).stem


def _dedupe_paths(paths: Iterable[Path]) -> list[Path]:
    result: list[Path] = []
    seen: set[str] = set()
    for path in paths:
        key = str(path.resolve()) if path.exists() else str(path)
        if key not in seen:
            seen.add(key)
            result.append(path)
    return result


def _dsh_ntfhjs() -> Path | None:
    """DSH 的依赖数据根：$DSH_HOME/ntfhjs，其次 ~/.dsh/ntfhjs。"""
    cands = []
    env = os.environ.get("DSH_HOME")
    if env:
        cands.append(Path(env).expanduser() / "ntfhjs")
    cands.append(Path.home() / ".dsh" / "ntfhjs")
    for c in cands:
        if c.is_dir():
            return c
    return None


def _data_roots() -> list[Path]:
    """从 DSH 数据根、脚本位置和当前目录推导 _data，不写死开发机路径。"""
    script = Path(__file__).resolve()
    roots: list[Path] = []
    dsh = _dsh_ntfhjs()
    if dsh is not None:
        roots.append(dsh / "_data")
    for ancestor in (script.parent, *script.parents):
        roots.append(ancestor / "_data")
    roots.extend((Path.cwd() / "_data", Path.cwd()))
    if len(script.parents) > 6:
        roots.insert(0, script.parents[6] / "_data")
    return _dedupe_paths(roots)


def _resolve_index(explicit: str | None) -> tuple[Path | None, list[Path]]:
    if explicit:
        path = Path(explicit).expanduser()
        if not path.is_absolute():
            path = Path.cwd() / path
        return (path if path.is_file() else None), [path]

    tried: list[Path] = []
    for root in _data_roots():
        path = root / "规范索引.json"
        tried.append(path)
        if path.is_file():
            return path, tried
    # _data_roots 也会把 cwd 本身当 root，补一个直接位于当前目录的候选
    direct = Path.cwd() / "规范索引.json"
    tried.append(direct)
    if direct.is_file():
        return direct, tried
    return None, _dedupe_paths(tried)


def _resolve_gb_dir(explicit: str | None) -> tuple[Path | None, list[Path]]:
    if explicit:
        path = Path(explicit).expanduser()
        if not path.is_absolute():
            path = Path.cwd() / path
        return (path if path.is_dir() else None), [path]

    tried: list[Path] = []
    dsh = _dsh_ntfhjs()
    if dsh is not None:
        first = dsh / "国标"
        tried.append(first)
        if first.is_dir():
            return first, tried
    for root in _data_roots():
        path = root / "国标"
        tried.append(path)
        if path.is_dir():
            return path, tried
    direct = Path.cwd() / "国标"
    tried.append(direct)
    if direct.is_dir():
        return direct, tried
    return None, _dedupe_paths(tried)


def _load_index(path: Path) -> list[dict[str, Any]]:
    try:
        with path.open("r", encoding="utf-8-sig") as handle:
            data = json.load(handle)
    except OSError as exc:
        raise RuntimeError(f"索引文件读不了：{exc}") from exc
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"索引 JSON 格式错误（第 {exc.lineno} 行）：{exc.msg}") from exc

    clauses = data.get("clauses") if isinstance(data, dict) else None
    if not isinstance(clauses, list):
        raise RuntimeError("索引里没有 clauses 数组，无法按已核条文检索")
    return [item for item in clauses if isinstance(item, dict)]


def _search_index(clauses: list[dict[str, Any]], query: str) -> list[dict[str, Any]]:
    needle = query.casefold()
    found: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()
    for clause in clauses:
        std = str(clause.get("std") or "")
        number = str(clause.get("clause") or "")
        content = str(clause.get("content") or "")
        if needle not in content.casefold() and needle not in number.casefold():
            continue
        key = (std, number, content)
        if key in seen:
            continue
        seen.add(key)
        found.append(clause)
    return found


def _one_line(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _shorten(text: str, limit: int) -> str:
    text = _one_line(text)
    if len(text) <= limit:
        return text
    return text[: max(1, limit - 1)].rstrip() + "…"


def _snippet(text: str, query: str, width: int = 76) -> str:
    """截 60~80 字，尽量让命中词居中，并压掉 PDF 换行。"""
    clean = _one_line(text)
    needle = _one_line(query)
    if not clean:
        return ""
    if not needle:
        return _shorten(clean, width)
    pos = clean.casefold().find(needle.casefold())
    if pos < 0:
        return _shorten(clean, width)

    before = min(28, pos)
    start = pos - before
    end = min(len(clean), start + width)
    if end - start < 60:
        start = max(0, end - 60)
    # 命中词若被切掉，向后再让一点
    if end < pos + len(needle):
        end = min(len(clean), pos + len(needle) + 12)
    piece = clean[start:end].strip()
    if start > 0:
        piece = "…" + piece
    if end < len(clean):
        piece = piece + "…"
    return piece


def _clause_label(clause: str) -> str:
    clause = clause.strip()
    if not clause:
        return "（无条号）"
    if re.fullmatch(r"\d+(?:\.\d+)*", clause):
        return f"第{clause}条"
    if clause.startswith(("表", "附录", "式", "条文说明")):
        return clause
    return f"第{clause}条"


def _page_value(value: Any) -> int | str | None:
    """JSON 里页码尽量给数字，区间/待核保持字符串。"""
    if value is None:
        return None
    if isinstance(value, int):
        return value
    text = str(value).strip()
    if not text or text in {"待核", "未核", "None", "null"}:
        return None
    if re.fullmatch(r"\d+", text):
        return int(text)
    return text


def _index_book_text(value: Any) -> str:
    text = str(value).strip() if value is not None else ""
    if not text or text in {"待核", "未核", "None", "null"}:
        return "书内页待核"
    return f"书内 {text}"


def _index_pdf_text(value: Any) -> str:
    text = str(value).strip() if value is not None else ""
    if not text or text in {"待核", "未核", "None", "null"}:
        return "PDF 页待核"
    return f"PDF {text}"


def _book_page_number(pdf_page: int | None, offset: int | None) -> int | None:
    if pdf_page is None or offset is None:
        return None
    book = pdf_page - offset
    return book if book > 0 else None


def _book_text(book: int | None) -> str:
    return "书内页未核" if book is None else f"书内约 {book}"


@dataclass
class PdfFile:
    path: Path
    std: str
    offset: int | None
    doc: Any
    texts: list[str]
    toc: list[list[Any]]
    no_text_layer: bool

    @property
    def display(self) -> str:
        return _display_name(self.std)

    @property
    def page_count(self) -> int:
        return len(self.texts)


def _open_pdfs(gb_dir: Path) -> list[PdfFile]:
    files = sorted(p for p in gb_dir.glob("*.pdf") if not p.name.startswith("~$"))
    if not files:
        raise RuntimeError(f"目录里没有 PDF：{gb_dir}")

    pdfs: list[PdfFile] = []
    for path in files:
        try:
            doc = pymupdf.open(path)
        except Exception as exc:  # pymupdf 的异常类型随版本变化
            _eprint(f"[警告] 打不开 PDF，已跳过：{path.name}（{exc}）")
            continue
        try:
            texts = [doc[i].get_text("text") or "" for i in range(doc.page_count)]
            try:
                toc = [list(row) for row in doc.get_toc(simple=True)]
            except Exception:
                toc = []
        except Exception as exc:
            _eprint(f"[警告] 读 PDF 失败，已跳过：{path.name}（{exc}）")
            try:
                doc.close()
            except Exception:
                pass
            continue
        std = _detect_std(path.name)
        nonempty_pages = sum(1 for text in texts if len(text.strip()) >= 10)
        text_chars = sum(len(text.strip()) for text in texts)
        no_text = text_chars < 200 or nonempty_pages < max(3, doc.page_count * 0.05)
        pdfs.append(
            PdfFile(
                path=path,
                std=std,
                offset=_offset_of(std),
                doc=doc,
                texts=texts,
                toc=toc,
                no_text_layer=no_text,
            )
        )
    if not pdfs:
        raise RuntimeError(f"目录里的 PDF 全部打不开：{gb_dir}")
    return pdfs


def _close_pdfs(pdfs: list[PdfFile]) -> None:
    for pdf in pdfs:
        try:
            pdf.doc.close()
        except Exception:
            pass


def _toc_matches(pdf: PdfFile, query: str) -> list[list[Any]]:
    needle = query.casefold()
    found: list[list[Any]] = []
    for row in pdf.toc:
        if len(row) < 3:
            continue
        level, title, page = row[0], str(row[1]), row[2]
        if needle in title.casefold():
            found.append([level, title, page])
    return found


def _print_index_hit(clause: dict[str, Any]) -> None:
    std = str(clause.get("std") or "")
    number = str(clause.get("clause") or "")
    content = str(clause.get("content") or "")
    display = _display_name(std)
    label = _clause_label(number)
    book = _index_book_text(clause.get("book_page"))
    pdf = _index_pdf_text(clause.get("pdf_page"))
    snippet = _shorten(content, 120) or "（索引未给内容）"
    print(f"[命中] {display} {label}（{book} / {pdf}）：{snippet}")


def _make_index_hit(clause: dict[str, Any]) -> dict[str, Any]:
    return {
        "std": str(clause.get("std") or ""),
        "clause": str(clause.get("clause") or ""),
        "book_page": _page_value(clause.get("book_page")),
        "pdf_page": _page_value(clause.get("pdf_page")),
        "snippet": _shorten(str(clause.get("content") or ""), 160),
        "source": "index",
    }


def _scan_pdf(
    pdf: PdfFile,
    query: str,
    max_pages: int | None,
    want_all: bool,
) -> tuple[list[dict[str, Any]], int]:
    """返回本 PDF 的文本命中与实扫页数。扫描件不逐页翻空白文字层。"""
    if pdf.no_text_layer:
        return [], 0

    limit = pdf.page_count if max_pages is None else min(pdf.page_count, max_pages)
    hits: list[dict[str, Any]] = []
    needle = query.casefold()
    for index in range(limit):
        text = pdf.texts[index]
        if needle not in text.casefold():
            continue
        page_no = index + 1
        book = _book_page_number(page_no, pdf.offset)
        hits.append(
            {
                "std": pdf.std,
                "clause": "",
                "book_page": book,
                "pdf_page": page_no,
                "snippet": _snippet(text, query),
                "source": "pdf",
            }
        )
        if not want_all and len(hits) >= 3:
            break
    return hits, limit


def _print_pdf_hit(hit: dict[str, Any], display: str) -> None:
    print(
        f"[命中] {hit['std']} PDF p{hit['pdf_page']}"
        f"（{_book_text(hit['book_page'])}）：{hit['snippet']}"
    )


def _print_toc_hit(pdf: PdfFile, row: list[Any]) -> None:
    page = int(row[2])
    book = _book_page_number(page, pdf.offset)
    print(f"[目录] {pdf.display}「{row[1]}」→ PDF p{page}（{_book_text(book)}）")


def _make_toc_hit(pdf: PdfFile, row: list[Any]) -> dict[str, Any]:
    page = int(row[2])
    book = _book_page_number(page, pdf.offset)
    return {
        "std": pdf.std,
        "clause": str(row[1]),
        "book_page": book,
        "pdf_page": page,
        "snippet": str(row[1]),
        "source": "toc",
    }


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path = path.expanduser()
    if not path.is_absolute():
        path = Path.cwd() / path
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with path.open("w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
    except OSError as exc:
        raise RuntimeError(f"JSON 写不进去：{exc}") from exc
    _eprint(f"[输出] 结构化结果已写入：{path}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="std_grep.py",
        description="规范库检索：先查已核索引，索引没有时全文扫 PDF；扫描件用 PDF 目录兜底。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "示例：\n"
            "  python std_grep.py 窗墙 传热系数 --all\n"
            "  python std_grep.py 保温 --gb _data/国标 --json 结果.json\n"
            "\n"
            "退出码：0 有命中 / 1 无命中 / 2 环境问题。"
        ),
    )
    parser.add_argument("queries", nargs="+", metavar="查询词", help="要查的关键词，可以给多个")
    parser.add_argument(
        "--all",
        action="store_true",
        help="列出全部命中（默认索引只报第一条、每个 PDF 最多 3 条）",
    )
    parser.add_argument(
        "--gb",
        metavar="PDF目录",
        help="规范 PDF 目录（默认从脚本位置推导 ../../../../../../_data/国标）",
    )
    parser.add_argument(
        "--index",
        metavar="索引文件",
        help="规范索引 JSON（默认从脚本位置推导 ../../../../../../_data/规范索引.json）",
    )
    parser.add_argument(
        "--max",
        type=_positive_int,
        metavar="N",
        help="全文搜索每个 PDF 最多扫描 N 页（默认全部）",
    )
    parser.add_argument(
        "--json",
        dest="json_out",
        metavar="输出文件",
        help="把结构化结果写入指定 JSON 文件",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    global pymupdf

    _safe_console()
    parser = build_parser()
    args = parser.parse_args(argv)

    queries = [query.strip() for query in args.queries if query and query.strip()]
    if not queries:
        _eprint("[错误] 查询词不能为空")
        return 2

    try:
        import pymupdf as _pymupdf  # type: ignore[import-not-found]
    except ImportError:
        _eprint("[错误] 缺少 pymupdf。请先安装：python -m pip install pymupdf")
        return 2
    pymupdf = _pymupdf

    index_path, index_tried = _resolve_index(args.index)
    if index_path is None:
        _eprint("[错误] 找不到规范索引 JSON。已尝试：")
        for path in index_tried:
            _eprint(f"  - {path}")
        return 2

    gb_dir, gb_tried = _resolve_gb_dir(args.gb)
    if gb_dir is None:
        _eprint("[错误] 找不到规范 PDF 目录。已尝试：")
        for path in gb_tried:
            _eprint(f"  - {path}")
        return 2

    try:
        clauses = _load_index(index_path)
    except RuntimeError as exc:
        _eprint(f"[错误] {exc}")
        _eprint(f"  索引：{index_path}")
        return 2

    hits: list[dict[str, Any]] = []
    scanned: dict[str, dict[str, Any]] = {}
    pdfs: list[PdfFile] = []
    warned_scans: set[str] = set()

    try:
        for query in queries:
            index_hits = _search_index(clauses, query)
            if index_hits:
                selected = index_hits if args.all else index_hits[:1]
                for clause in selected:
                    _print_index_hit(clause)
                    hits.append(_make_index_hit(clause))
                continue

            # 索引没有才打开 PDF，避免每次查已核条文都翻一遍全书
            if not pdfs:
                try:
                    pdfs = _open_pdfs(gb_dir)
                except RuntimeError as exc:
                    _eprint(f"[错误] {exc}")
                    return 2

            for pdf in pdfs:
                if pdf.no_text_layer and pdf.std not in warned_scans:
                    print(f"[扫描件] {pdf.display}：无文字层，需渲染后读")
                    warned_scans.add(pdf.std)

                pdf_hits, scanned_pages = _scan_pdf(pdf, query, args.max, args.all)
                entry = scanned.setdefault(
                    pdf.std,
                    {
                        "file": pdf.path.name,
                        "pages": pdf.page_count,
                        "scanned_pages": 0,
                        "text_layer": not pdf.no_text_layer,
                    },
                )
                entry["scanned_pages"] = max(int(entry["scanned_pages"]), scanned_pages)

                if pdf_hits:
                    selected = pdf_hits if args.all else pdf_hits[:3]
                    for hit in selected:
                        _print_pdf_hit(hit, pdf.display)
                        hits.append(hit)
                    continue

                # 全文没命中：再用 PDF 自带目录碰标题；扫描件尤其需要这一步
                toc_rows = _toc_matches(pdf, query)
                if toc_rows:
                    selected_rows = toc_rows if args.all else toc_rows[:1]
                    for row in selected_rows:
                        _print_toc_hit(pdf, row)
                        hits.append(_make_toc_hit(pdf, row))
    finally:
        _close_pdfs(pdfs)

    if args.json_out:
        payload = {"queries": queries, "hits": hits, "scanned": scanned}
        try:
            _write_json(Path(args.json_out), payload)
        except RuntimeError as exc:
            _eprint(f"[错误] {exc}")
            return 2

    if not hits:
        print(f"[未命中] 未找到：{'、'.join(queries)}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
