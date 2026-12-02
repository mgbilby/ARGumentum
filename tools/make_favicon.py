#!/usr/bin/env python3
"""Generate ARGumentum's text-set favicon: "ARG" in the banner red
(--perseus-red, #b45141) on white, in a serif face.

Not AI art — the glyph shapes come from a real typeface (DejaVu Serif Bold,
as shipped with matplotlib) and are rasterized with Pillow.

Outputs:
  assets/favicon.ico   (16/32/48 px PNG-in-ICO)
  assets/favicon.svg   (vector, serif font per the platform)
  favicon.ico          (copy at the site root for default /favicon.ico requests)

Requires: Pillow (pip install pillow) and, for the TTF, either matplotlib
(pip install matplotlib) or --font /path/to/serif-bold.ttf
"""
import argparse
import os
import shutil

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RED = (180, 81, 65, 255)        # var(--perseus-red) #b45141
BG = (255, 255, 255, 0)         # transparent background
WHITE_PAD = (255, 255, 255, 255)


def find_font(explicit):
    if explicit:
        return explicit
    try:
        import matplotlib
        p = os.path.join(os.path.dirname(matplotlib.__file__),
                          "mpl-data", "fonts", "ttf", "DejaVuSerif-Bold.ttf")
        if os.path.exists(p):
            return p
    except ImportError:
        pass
    raise SystemExit("no serif TTF found - pip install matplotlib "
                     "or pass --font /path/to/serif-bold.ttf")


def render(size, font_path):
    from PIL import Image, ImageDraw, ImageFont
    img = Image.new("RGBA", (size, size), BG)
    draw = ImageDraw.Draw(img)
    text = "ARG"
    px = max(8, size)                       # start large, shrink to fit
    while px >= 6:
        font = ImageFont.truetype(font_path, px)
        x0, y0, x1, y1 = draw.textbbox((0, 0), text, font=font)
        if x1 - x0 <= size - 1 and y1 - y0 <= size - 1:
            break
        px -= 1
    w, h = x1 - x0, y1 - y0
    draw.text(((size - w) / 2 - x0, (size - h) / 2 - y0), text,
              font=font, fill=RED)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--font", help="path to a bold serif TTF")
    args = ap.parse_args()
    font_path = find_font(args.font)

    from PIL import Image
    imgs = [render(s, font_path) for s in (16, 32, 48)]
    ico = os.path.join(REPO_ROOT, "assets", "favicon.ico")
    imgs[-1].save(ico, format="ICO",
                  append_images=imgs[:-1], sizes=[(s, s) for s in (16, 32, 48)])
    shutil.copy(ico, os.path.join(REPO_ROOT, "favicon.ico"))

    svg = os.path.join(REPO_ROOT, "assets", "favicon.svg")
    with open(svg, "w", encoding="utf-8") as f:
        f.write(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">\n'
            '  <rect width="64" height="64" fill="#ffffff"/>\n'
            '  <text x="32" y="32" text-anchor="middle" dominant-baseline="central"\n'
            '        font-family="DejaVu Serif, Noto Serif, Georgia, serif"\n'
            '        font-weight="bold" font-size="30" fill="#b45141">ARG</text>\n'
            '</svg>\n')
    print(f"wrote {ico}, {os.path.join(REPO_ROOT, 'favicon.ico')}, {svg}")


if __name__ == "__main__":
    main()
