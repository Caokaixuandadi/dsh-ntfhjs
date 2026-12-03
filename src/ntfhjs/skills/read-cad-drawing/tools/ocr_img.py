"""离线中文 OCR：把图片（截图 / 扫描图 / CAD 渲染图）里的字读成文本。

用法：
    python tools/ocr_img.py <图片1> [图片2 ...] [--min-score 0.5] [--json] [--pos]

后端：rapidocr-onnxruntime（纯 onnxruntime，无需联网、无需 tesseract）。
输出：默认每行 "文本\t置信度\t[x0,y0,x1,y1]"；--json 输出结构化结果。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

# 控制台编码兜底：cp936 下 print 中文/² 之类字符会抛 UnicodeEncodeError 把脚本打崩，
# 这里只放宽 errors，不改编码本身（保持与终端一致）。
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

IMG_EXT = {".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff"}

# Windows 控制台默认 GBK，会把 m² 之类的字符打崩；统一走 UTF-8。
for stream in (sys.stdout, sys.stderr):
    try:
        stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def collect(paths: list[str]) -> list[Path]:
    out: list[Path] = []
    for p in paths:
        path = Path(p)
        if path.is_dir():
            out.extend(sorted(q for q in path.iterdir() if q.suffix.lower() in IMG_EXT))
        else:
            out.append(path)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("images", nargs="+")
    ap.add_argument("--min-score", type=float, default=0.5)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--pos", action="store_true",
                    help="严格按坐标排序（先 y 再 x），不做行归并")
    args = ap.parse_args()

    files = collect(args.images)
    if not files:
        print("没有找到图片文件", file=sys.stderr)
        return 2

    try:
        from rapidocr_onnxruntime import RapidOCR
    except ImportError:
        print("[错] 缺 OCR 依赖 rapidocr_onnxruntime（纯 onnx，不需要 tesseract）。\n"
              f'     装："{sys.executable}" -m pip install rapidocr_onnxruntime onnxruntime\n'
              "     没装之前，图片里的字只能靠人看，或让 CAD 侧导出带文字层的 DXF/DWG。",
              file=sys.stderr)
        return 2

    engine = RapidOCR()
    payload = {}
    for f in files:
        if not f.exists():
            payload[str(f)] = {"error": "file not found"}
            print(f"[缺失] {f}", file=sys.stderr)
            continue
        result, _elapse = engine(str(f))
        lines = []
        for box, text, score in result or []:
            if score < args.min_score:
                continue
            xs = [pt[0] for pt in box]
            ys = [pt[1] for pt in box]
            lines.append(
                {
                    "text": text,
                    "score": round(float(score), 3),
                    "box": [round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))],
                }
            )
        if args.pos:
            lines.sort(key=lambda item: (item["box"][1], item["box"][0]))
        else:
            lines.sort(key=lambda item: (item["box"][1] // 12, item["box"][0]))
        payload[str(f)] = {"lines": lines, "count": len(lines)}

        if not args.json:
            print(f"=== {f}")
            for item in lines:
                print(f"{item['text']}\t{item['score']}\t{item['box']}")

    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
