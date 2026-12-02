#!/usr/bin/env python3
"""Generate the embedded fonts for the in-browser PDF generator.

Subsets DejaVu Serif / Serif Bold / Sans to the glyph set ARGumentum needs
(Latin, polytonic Greek, punctuation), embeds each subset as base64 in
assets/pdf-fonts.js together with a per-codepoint advance-width table so
the generator can measure text deterministically without canvas.

Requires: fonttools (pip install fonttools), and the DejaVu TTFs from a
matplotlib install (pip install matplotlib) or --serif/--bold/--sans paths.
"""
import argparse
import re
import base64
import io
import json
import os

from fontTools.subset import Subsetter, Options
from fontTools.ttLib import TTFont

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

UNICODES = (
    "U+0020-007E,U+00A0-00FF,U+0131,U+02BC,U+0374-03FF,U+1F00-1FFE,"
    "U+2010-2027,U+2032-203A,U+20AC,U+2126"
)


def unicode_points(spec):
    pts = set()
    for tok in spec.split(","):
        tok = tok.strip()
        m = re.match(r"U\+([0-9A-Fa-f]{4})-([0-9A-Fa-f]{4})$", tok)
        if m:
            pts.update(range(int(m.group(1), 16), int(m.group(2), 16) + 1))
        else:
            m = re.match(r"U\+([0-9A-Fa-f]{4})$", tok)
            if m:
                pts.add(int(m.group(1), 16))
    return sorted(pts)


def subset_and_table(font_path):
    font = TTFont(font_path)
    opts = Options()
    opts.layout_features = []
    opts.hinting = True
    subsetter = Subsetter(options=opts)
    subsetter.populate(unicodes=unicode_points(UNICODES))
    subsetter.subset(font)
    buf = io.BytesIO()
    font.save(buf)
    data = buf.getvalue()

    # width table: codepoint -> advance in em units
    upem = font["head"].unitsPerEm
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    widths = {}
    for cp, glyph in cmap.items():
        widths[cp] = round(hmtx[glyph][0] / upem, 6)
    return data, widths


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--serif")
    ap.add_argument("--bold")
    ap.add_argument("--italic")
    ap.add_argument("--sans")
    args = ap.parse_args()

    def find(explicit, mpl_name):
        if explicit:
            return explicit
        import matplotlib
        return os.path.join(os.path.dirname(matplotlib.__file__),
                            "mpl-data", "fonts", "ttf", mpl_name)

    faces = {
        "serif": find(args.serif, "DejaVuSerif.ttf"),
        "serifBold": find(args.bold, "DejaVuSerif-Bold.ttf"),
        "serifItalic": find(args.italic, "DejaVuSerif-Italic.ttf"),
        "sans": find(args.sans, "DejaVuSans.ttf"),
    }
    out = {}
    for name, path in faces.items():
        data, widths = subset_and_table(path)
        out[name] = {
            "b64": base64.b64encode(data).decode(),
            "widths": widths,
        }
        print(f"{name}: subset {len(data)} bytes, {len(widths)} codepoints")

    dest = os.path.join(REPO_ROOT, "assets", "pdf-fonts.js")
    with open(dest, "w", encoding="utf-8") as f:
        f.write("/* ARGumentum embedded PDF fonts - DejaVu (Bitstream Vera-derived,")
        f.write("\n   free license). Regenerate with tools/make_pdf_assets.py. */\n")
        f.write('"use strict";\n')
        f.write("const PDF_FONTS = ")
        f.write(json.dumps(out, separators=(",", ":")))
        f.write(";\n")
    print("wrote", dest, os.path.getsize(dest), "bytes")


if __name__ == "__main__":
    main()
