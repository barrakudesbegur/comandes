#!/usr/bin/env python3
"""Builds the Google Play store art for both Android apps: the 512 px icon and the 1024 x 500 feature graphic.

The feature graphic is the Pastel look with the sticker style: the comanda sticker (build.py) among a few catalog
stickers (../illustrations/), on the variant's ground, with the name in Bricolage Grotesque turned into paths, so the
SVG source needs no installed font.

    python3 design/app-icon/store.py       # SVG sources here, PNG and JPEG uploads in store/

Needs `rsvg-convert` (brew install librsvg), `sips` (macOS) and fontTools (pip install fonttools), and the fonts in
node_modules (npm workspaces install them for apps/member). See README.md.
"""
import importlib.util
import os
import re
import shutil
import subprocess
import sys

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
STORE = os.path.join(HERE, "store")
ILLUSTRATIONS = os.path.join(ROOT, "design", "illustrations")
FONTS = os.path.join(ROOT, "node_modules", "@expo-google-fonts")
DISPLAY = os.path.join(FONTS, "bricolage-grotesque", "800ExtraBold", "BricolageGrotesque_800ExtraBold.ttf")
BODY = os.path.join(FONTS, "nunito", "800ExtraBold", "Nunito_800ExtraBold.ttf")

_spec = importlib.util.spec_from_file_location("app_icon", os.path.join(HERE, "build.py"))
assert _spec is not None and _spec.loader is not None
icon = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(icon)
n = icon.n
LIGHT = icon.LIGHT

W, H = 1024, 500

# Each app's ground and accent, from the icon's variants: production is grape on the theme's lilac ground,
# «comandes prova» is orange on the peach of the food cards, so the two listings never look alike.
VARIANTS = {
    "production": {
        "name": "comandes",
        "ground": LIGHT["bg"],
        "accent": LIGHT["primary"],
        "title": LIGHT["primary"],
        "text": LIGHT["text"],
        "tagline": ("Comandes i cobraments", "als esdeveniments de Barrakudes"),
        "chip": None,
    },
    "preview": {
        "name": "comandes",
        "ground": LIGHT["cat-food"],
        "accent": n.ORANGE,
        "title": LIGHT["text"],
        "text": LIGHT["text"],
        "tagline": ("La versió de prova,", "per provar-ho tot abans"),
        "chip": "prova",
    },
}

# The catalog stickers around the comanda: (file, centre x, centre y, height, rotation).
FRIENDS = (
    ("product-cervesa", 672, 104, 124, -12),
    ("product-tall-de-pizza", 958, 108, 116, 14),
    ("product-refresc", 962, 394, 128, 9),
    ("product-crispetes", 668, 400, 120, -8),
)


# ---------------------------------------------------------------- text as paths
def text_path(font_path, text, size, x, y, tracking=0.0):
    """`text` at `size` px with its baseline at (x, y), as one SVG path, and its advance width."""
    font = TTFont(font_path)
    glyphs = font.getGlyphSet()
    cmap = font.getBestCmap()
    k = size / font["head"].unitsPerEm
    pen = SVGPathPen(glyphs)
    advance = 0.0
    for ch in text:
        name = cmap[ord(ch)]
        glyphs[name].draw(TransformPen(pen, (k, 0, 0, -k, x + advance, y)))
        advance += glyphs[name].width * k + tracking
    return pen.getCommands(), advance - tracking


# ---------------------------------------------------------------- stickers
def illustration(name):
    """A catalog sticker's drawing (240 x 240), without its <svg> wrapper."""
    svg = open(os.path.join(ILLUSTRATIONS, f"{name}.svg")).read()
    return re.sub(r"^<svg[^>]*>\n?|</svg>\s*$", "", svg.strip())


def at(inner, cx, cy, height, rotate, box=240):
    """A 240 x 240 drawing scaled to `height`, centred on (cx, cy) and turned by `rotate` degrees."""
    k = height / box
    return (
        f'<g filter="url(#lift)" transform="translate({cx} {cy}) rotate({rotate}) scale({k:.4f}) '
        f'translate({-box / 2} {-box / 2})">\n{inner}</g>\n'
    )


def feature_graphic(variant):
    v = VARIANTS[variant]
    parts = [
        f'<rect width="{W}" height="{H}" fill="{v["ground"]}"/>',
        # The accent: a big soft blob behind the stickers, and two small dots, like the app's confetti.
        f'<path d="{n.dstr(n.blob(814, 252, 196, 188, rot=-8))}" fill="{v["accent"]}"/>',
        f'<circle cx="566" cy="64" r="13" fill="{v["accent"]}" opacity="0.35"/>',
        f'<circle cx="590" cy="452" r="9" fill="{v["accent"]}" opacity="0.35"/>',
    ]
    for name, cx, cy, height, rotate in FRIENDS:
        parts.append(at(illustration(name), cx, cy, height, rotate))
    pic = icon.ticket()
    parts.append(
        f'<g filter="url(#lift)" transform="rotate(-5 814 250)">\n{icon.placed(pic, 0, 296, cx=814, cy=250)}</g>'
    )

    left = 72
    title, width = text_path(DISPLAY, v["name"], 100, left, 208, tracking=-2)
    parts.append(f'<path d="{title}" fill="{v["title"]}"/>')
    if v["chip"] is not None:
        # «prova» on a white sticker label, tilted like the stickers.
        size = 40
        label, label_w = text_path(DISPLAY, v["chip"], size, 0, 0)
        pad_x, pad_y = 20, 12
        cw, ch = label_w + 2 * pad_x, size + 2 * pad_y
        x, y = left + width - cw + 6, 236
        parts.append(
            f'<g filter="url(#lift)" transform="rotate(-4 {x + cw / 2} {y + ch / 2})">'
            f'<rect x="{x}" y="{y}" width="{cw:.1f}" height="{ch}" rx="{ch / 2}" fill="#ffffff" '
            f'stroke="{n.INK}" stroke-width="5"/>'
            f'<path d="{label}" fill="{n.ORANGE}" stroke="{n.INK}" stroke-width="1.5" '
            f'transform="translate({x + pad_x:.1f} {y + pad_y + size * 0.78:.1f})"/></g>'
        )
    tag_top = 330 if v["chip"] is not None else 290
    for i, line in enumerate(v["tagline"]):
        d, _ = text_path(BODY, line, 31, left + 2, tag_top + i * 44)
        parts.append(f'<path d="{d}" fill="{v["text"]}"/>')

    shadow = '<feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#2a2140" flood-opacity="0.18"/>'
    body = "\n".join(parts)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" fill="none">\n'
        f'<defs><filter id="lift" x="-20%" y="-20%" width="140%" height="140%">{shadow}</filter></defs>\n'
        f"{body}\n</svg>\n"
    )


# ---------------------------------------------------------------- output
def jpeg(png, out):
    """Play wants the feature graphic without alpha: a JPEG."""
    subprocess.run(
        ["sips", "-s", "format", "jpeg", "-s", "formatOptions", "92", png, "--out", out],
        check=True,
        stdout=subprocess.DEVNULL,
    )


def main():
    for tool in ("rsvg-convert", "sips"):
        if shutil.which(tool) is None:
            sys.exit(f"{tool} is missing")
    os.makedirs(STORE, exist_ok=True)
    for variant in VARIANTS:
        # The store icon: the full square icon (Play rounds the corners itself).
        icon.render(os.path.join(HERE, f"icon-{variant}.svg"), os.path.join(STORE, f"icon-{variant}-512.png"), 512)
        source = os.path.join(HERE, f"feature-graphic-{variant}.svg")
        icon.write(source, feature_graphic(variant))
        png = os.path.join(STORE, f"feature-graphic-{variant}.png")
        subprocess.run(["rsvg-convert", "-w", str(W), "-h", str(H), source, "-o", png], check=True)
        jpeg(png, os.path.join(STORE, f"feature-graphic-{variant}.jpg"))
        os.remove(png)


if __name__ == "__main__":
    main()
