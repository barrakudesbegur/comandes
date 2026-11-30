#!/usr/bin/env python3
"""Builds the comandes app icon, splash and web icons from one sticker: the "comanda" ticket nino.

It reuses the illustration helpers (../illustrations/build.py: the ninos eyes, the white sticker rim, the ink lines),
so the icon is drawn exactly like the catalog stickers. Colours come from ../theme/tokens.css and the sticker palette.

    python3 design/app-icon/build.py          # SVG sources here, PNGs and Icon Composer files in apps/member

Needs `rsvg-convert` (Homebrew: `brew install librsvg`). See README.md.
"""
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
MEMBER = os.path.join(ROOT, "apps", "member")
ASSETS = os.path.join(MEMBER, "assets", "app-icon")
PUBLIC = os.path.join(MEMBER, "public")
# The customer app draws its own colour icons (apps/customer/scripts/icons.ts); only its monochrome ones come from here.
CUSTOMER_PUBLIC = os.path.join(ROOT, "apps", "customer", "public")

_spec = importlib.util.spec_from_file_location("ninos", os.path.join(HERE, "..", "illustrations", "build.py"))
assert _spec is not None and _spec.loader is not None
n = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(n)


# ---------------------------------------------------------------- colours
def tokens():
    """The light and dark theme tokens, from tokens.css."""
    css = open(os.path.join(ROOT, "design", "theme", "tokens.css")).read()
    light_block = re.search(r"\.th \{(.*?)\}", css, re.S)
    dark_block = re.search(r'\.th\[data-theme="dark"\] \{(.*?)\}', css, re.S)
    assert light_block and dark_block

    def parse(block):
        return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})", block))

    return parse(light_block.group(1)), parse(dark_block.group(1))


LIGHT, DARK = tokens()

# Each variant has its own ground, so a member can tell the apps apart at a glance on the home screen:
# production is grape (the brand), preview ("prova") orange, development green. The dark grounds are the
# tokens' deep versions of the same hue.
VARIANTS = {
    "production": {"ground": LIGHT["primary"], "dark": DARK["primary-soft"]},
    "preview": {"ground": n.ORANGE, "dark": DARK["cat-food"]},
    "development": {"ground": n.GREEN, "dark": DARK["ok-bg"]},
}


# ---------------------------------------------------------------- the sticker
TEETH = 4


def ticket():
    """An order ticket ("comanda") with the ninos eyes: a gold header, two order lines and a torn bottom edge."""
    pic = n.Pic(n.R(-6, 120, 122))
    left, right, top, valley, tip = 54.0, 186.0, 30.0, 192.0, 208.0
    # The torn edge, right to left: valleys at the ends, rounded teeth between.
    step = (right - left) / TEETH
    edge = []
    for i in range(TEETH):
        x0 = right - i * step
        edge.append(f"C {x0 - step * 0.2} {valley + 6} {x0 - step * 0.35} {tip} {x0 - step * 0.5} {tip}")
        edge.append(f"C {x0 - step * 0.65} {tip} {x0 - step * 0.8} {valley + 6} {x0 - step} {valley}")
    body = (
        f"M {left + 14} {top + 1} C {left + 44} {top - 2} {right - 44} {top - 1} {right - 14} {top} "
        f"C {right - 4} {top} {right + 1} {top + 6} {right + 1} {top + 15} "
        f"C {right + 2} {top + 60} {right - 1} {valley - 60} {right} {valley} "
        + " ".join(edge)
        + f" C {left - 1} {valley - 60} {left + 1} {top + 60} {left} {top + 16} "
        f"C {left} {top + 7} {left + 5} {top + 1} {left + 14} {top + 1} Z"
    )
    band_y = top + 36
    band = (
        f"M {left + 14} {top + 1} C {left + 44} {top - 2} {right - 44} {top - 1} {right - 14} {top} "
        f"C {right - 4} {top} {right + 1} {top + 6} {right + 1} {top + 15} "
        f"L {right + 1.2} {band_y} "
        f"C {right - 30} {band_y + 7} {left + 70} {band_y - 6} {left + 0.3} {band_y + 2} "
        f"L {left} {top + 16} C {left} {top + 7} {left + 5} {top + 1} {left + 14} {top + 1} Z"
    )
    band_edge = f"M {right + 1.2} {band_y} C {right - 30} {band_y + 7} {left + 70} {band_y - 6} {left + 0.3} {band_y + 2}"

    pic.path(body, fill=n.SNOW, sw=n.MAIN)
    pic.shape(band, n.GOLD)
    pic.path(band_edge)
    pic.path(body, sw=n.MAIN)  # the outline again, over the band
    n.eyes(pic, 121, 104, s=1.55, rot=5)
    # Two order lines, each with a bullet, so they read as a list and not as a mouth.
    for y, end, colour in ((146, 160, n.PINK), (170, 144, n.CYAN)):
        pic.path(n.blob(82, y, 7.5, 7, rot=10), fill=colour, sw=6)
        pic.path(n.wline((100, y), (end, y - 1), bow=1.2))
    return pic


def sticker_parts(pic):
    """The sticker's rim group and ink group, as SVG text (no <svg> wrapper)."""
    svg = pic.svg()
    inner = svg.split("\n", 1)[1].rsplit("</svg>", 1)[0]
    return inner


def placed(pic, size, height, cx=None, cy=None):
    """The sticker scaled so its silhouette (rim included) is `height` tall, centred in a `size` square."""
    x0, y0, x1, y1 = pic.bbox
    x0, y0, x1, y1 = x0 - n.RIM, y0 - n.RIM, x1 + n.RIM, y1 + n.RIM
    k = height / (y1 - y0)
    cx = size / 2 if cx is None else cx
    cy = size / 2 if cy is None else cy
    tx = cx - k * (x0 + x1) / 2
    ty = cy - k * (y0 + y1) / 2
    return f'<g transform="translate({tx:.2f} {ty:.2f}) scale({k:.4f})">\n{sticker_parts(pic)}</g>\n'


def extent(pic):
    """Half the diagonal of the silhouette's box, over its height: how far it reaches from the centre."""
    x0, y0, x1, y1 = pic.bbox
    w, h = x1 - x0 + 2 * n.RIM, y1 - y0 + 2 * n.RIM
    return ((w / 2) ** 2 + (h / 2) ** 2) ** 0.5 / h


def doc(size, body, background=None, rounded=None):
    ground = ""
    if background is not None:
        radius = f' rx="{rounded}"' if rounded is not None else ""
        ground = f'<rect width="{size}" height="{size}"{radius} fill="{background}"/>\n'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 {size} {size}" '
        f'fill="none">\n{ground}{body}</svg>\n'
    )


# ---------------------------------------------------------------- the mark
# The comanda in one colour, for everything that draws only a silhouette: Android's status bar and themed icon, iOS's
# tinted icon, and the web's monochrome icon and notification badge. The status bar draws it 24 dp tall, where the
# sticker's ink lines would be a pixel wide and blur away, so the mark is redrawn on a 24 dp grid (1 unit = 1 dp):
# - the ticket stands upright (the sticker's tilt only blurs every edge at that size), 16 × 22, the top corners round;
# - the gold header is a band, cut off by a gap;
# - the ninos' eyes and the two order lines are holes (without the lines it reads as a ghost, with one as a mouth);
# - the torn edge keeps its four teeth, sharp and 3.5 deep, so it reads as torn paper rather than a ghost's hem.
# Every hole, gap and bar is 1.5 dp or more.
MARK_BOX = (4.0, 1.0, 20.0, 23.0)  # left, top, right, tip
MARK_CENTRE = (12.0, 12.0)


def mark():
    """The mark's shapes (parsed paths, 24 dp grid). Filled even-odd: the eyes and lines are holes in the body."""
    left, top, right, tip = MARK_BOX
    band, gap, valley, r = 5.0, 1.5, 19.5, 3.0
    c = 0.552 * r
    rounded_top = (
        f"M {left} {top + r} C {left} {top + r - c} {left + r - c} {top} {left + r} {top} L {right - r} {top} "
        f"C {right - r + c} {top} {right} {top + r - c} {right} {top + r}"
    )
    # The torn edge, right to left: valleys at the ends, sharp teeth with a hint of roundness at the tips.
    teeth, q = 4, 0.6
    step = (right - left) / teeth
    edge = ""
    for i in range(teeth):
        x0 = right - i * step
        mid = x0 - step / 2
        edge += (
            f" L {mid + q * 0.6} {tip - q} C {mid + q * 0.25} {tip} {mid - q * 0.25} {tip} {mid - q * 0.6} {tip - q}"
            f" L {x0 - step} {valley}"
        )

    def bar(x0, x1, y, h=1.5):
        k = 0.552 * h / 2
        a, b = y - h / 2, y + h / 2
        return n.parse(
            f"M {x0} {a} L {x1} {a} C {x1 + k} {a} {x1 + h / 2} {y - k} {x1 + h / 2} {y} "
            f"C {x1 + h / 2} {y + k} {x1 + k} {b} {x1} {b} L {x0} {b} C {x0 - k} {b} {x0 - h / 2} {y + k} {x0 - h / 2} {y} "
            f"C {x0 - h / 2} {y - k} {x0 - k} {a} {x0} {a} Z"
        )

    width = right - left
    eyes = n.chain(n.T(-n.EYE_C[0], -n.EYE_C[1]), n.S(9 / 115), n.R(5), n.T(MARK_CENTRE[0] + 0.2, 9.9))
    return [
        n.parse(rounded_top + f" L {right} {band} L {left} {band} Z"),
        n.parse(f"M {left} {band + gap} L {right} {band + gap} L {right} {valley}" + edge + " Z"),
        n.tp(n.parse(n.EYE_D), eyes),
        # The order lines end where the sticker's do.
        bar(left + 0.22 * width, left + 0.80 * width, 14.25),
        bar(left + 0.22 * width, left + 0.68 * width, 17.25),
    ]


def mark_reach():
    """How far the mark reaches from its centre, in grid units (sampled along every curve)."""
    far = 0.0
    for p in mark():
        cur = (0.0, 0.0)
        for cmd, pts in p:
            if cmd in ("M", "L"):
                cur = pts[0]
                samples = [cur]
            elif cmd == "C":
                p0, (p1, p2, p3) = cur, pts
                samples = [
                    tuple(
                        (1 - t) ** 3 * p0[i] + 3 * (1 - t) ** 2 * t * p1[i] + 3 * (1 - t) * t * t * p2[i] + t**3 * p3[i]
                        for i in (0, 1)
                    )
                    for t in (k / 20 for k in range(21))
                ]
                cur = p3
            else:
                samples = []
            for x, y in samples:
                far = max(far, ((x - MARK_CENTRE[0]) ** 2 + (y - MARK_CENTRE[1]) ** 2) ** 0.5)
    return far


def mark_svg(size, height, fill="#ffffff"):
    """The mark, `height` tall (tip to top), centred in a `size` square, in one colour on clear."""
    k = height / (MARK_BOX[3] - MARK_BOX[1])
    m = n.chain(n.T(-MARK_CENTRE[0], -MARK_CENTRE[1]), n.S(k), n.T(size / 2, size / 2))
    d = " ".join(n.dstr(n.tp(p, m)) for p in mark())
    return doc(size, f'<path fill="{fill}" fill-rule="evenodd" d="{d}"/>\n')


# ---------------------------------------------------------------- output
def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        f.write(text)


def render(svg_path, png_path, size):
    os.makedirs(os.path.dirname(png_path), exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), svg_path, "-o", png_path], check=True)


def icon_composer(variant, colours, layer_svg, mark_svg_path):
    """An Icon Composer document (iOS 26+; Xcode makes the iOS 18 light, dark and tinted icons from it too).

    The tinted appearance (Icon Composer's "mono", which the clear look uses too) shows the mark instead of the sticker:
    tinted turns every layer into shades of one tint, and the sticker's ink, cream and gold become a muddle of greys,
    worst on the dark ground. The mark is white, so it takes the full tint, like Android's themed icon."""
    folder = os.path.join(ASSETS, f"ios-{variant}.icon")
    shutil.rmtree(folder, ignore_errors=True)
    os.makedirs(os.path.join(folder, "Assets"))
    shutil.copy(layer_svg, os.path.join(folder, "Assets", "sticker.svg"))
    shutil.copy(mark_svg_path, os.path.join(folder, "Assets", "mark.svg"))

    def srgb(hex_):
        r, g, b = (int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5))
        return f"srgb:{r:.5f},{g:.5f},{b:.5f},1.00000"

    spec = {
        "fill-specializations": [
            {"value": {"solid": srgb(colours["ground"])}},
            {"appearance": "dark", "value": {"solid": srgb(colours["dark"])}},
        ],
        "groups": [
            {
                "layers": [
                    {
                        "image-name": "sticker.svg",
                        "name": "sticker",
                        "glass": False,
                        "hidden-specializations": [{"value": False}, {"appearance": "tinted", "value": True}],
                    },
                    {
                        "image-name": "mark.svg",
                        "name": "mark",
                        "glass": False,
                        "hidden-specializations": [{"value": True}, {"appearance": "tinted", "value": False}],
                    },
                ],
                "shadow": {"kind": "neutral", "opacity": 0.5},
                "translucency": {"enabled": False, "value": 0.5},
            }
        ],
        "supported-platforms": {"squares": ["iOS"]},
    }
    write(os.path.join(folder, "icon.json"), json.dumps(spec, indent=2) + "\n")


INDEX_HTML = """<!doctype html>
<!-- Generated by design/app-icon/build.py. Expo fills in the language and the title, and adds the favicon and the
     theme colour (app.config.ts › web). The ground matches the theme's --bg until the app paints. -->
<html lang="%LANG_ISO_CODE%">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="color-scheme" content="light dark" />
    <title>%WEB_TITLE%</title>
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
    <meta name="apple-mobile-web-app-title" content="{name}" />
    <style id="expo-reset">
      html,
      body {{
        height: 100%;
        background: {light_bg};
      }}
      @media (prefers-color-scheme: dark) {{
        html,
        body {{
          background: {dark_bg};
        }}
      }}
      body {{
        overflow: hidden;
      }}
      #root {{
        display: flex;
        height: 100%;
        flex: 1;
      }}
    </style>
  </head>
  <body>
    <noscript>Cal JavaScript per obrir comandes.</noscript>
    <div id="root"></div>
  </body>
</html>
"""


def web_files():
    """The PWA manifest and the page template for the member app's web build (production art)."""
    manifest = {
        "name": "comandes",
        "short_name": "comandes",
        "description": "Comandes i cobraments a l'esdeveniment, per a l'equip.",
        "lang": "ca",
        "start_url": "/",
        "scope": "/",
        "display": "standalone",
        "orientation": "any",
        "theme_color": LIGHT["primary"],
        "background_color": LIGHT["bg"],
        "icons": [
            {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
            {"src": "/icons/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
            {"src": "/icons/monochrome-192.png", "sizes": "192x192", "type": "image/png", "purpose": "monochrome"},
            {"src": "/icons/monochrome-512.png", "sizes": "512x512", "type": "image/png", "purpose": "monochrome"},
        ],
    }
    write(os.path.join(PUBLIC, "manifest.webmanifest"), json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    write(
        os.path.join(PUBLIC, "index.html"),
        INDEX_HTML.format(name="comandes", light_bg=LIGHT["bg"], dark_bg=DARK["bg"]),
    )


def main():
    if shutil.which("rsvg-convert") is None:
        sys.exit("rsvg-convert is missing: brew install librsvg")
    pic = ticket()
    reach = extent(pic)

    # The sticker alone, for reference and for the splash.
    write(os.path.join(HERE, "sticker.svg"), pic.svg())

    # The full icon, one per variant: the ground fills the square (iOS and Android mask it themselves).
    # The silhouette is 76% of the square, inside Apple's icon grid.
    for variant, colours in VARIANTS.items():
        write(os.path.join(HERE, f"icon-{variant}.svg"), doc(1024, placed(pic, 1024, 776), colours["ground"]))
        render(os.path.join(HERE, f"icon-{variant}.svg"), os.path.join(ASSETS, f"icon-{variant}.png"), 1024)
        # Android's adaptive background: the ground alone.
        write(os.path.join(HERE, f"android-background-{variant}.svg"), doc(1024, "", colours["ground"]))
        render(
            os.path.join(HERE, f"android-background-{variant}.svg"),
            os.path.join(ASSETS, f"android-background-{variant}.png"),
            1024,
        )

    # The Icon Composer layers: the sticker on a transparent 1024 canvas, same size as the icon, and the mark (shown
    # only in the tinted and clear appearances) a little smaller than the ticket inside the sticker's rim: a solid
    # silhouette weighs more.
    write(os.path.join(HERE, "ios-layer.svg"), doc(1024, placed(pic, 1024, 776)))
    write(os.path.join(HERE, "ios-mark.svg"), mark_svg(1024, 600))
    for variant, colours in VARIANTS.items():
        icon_composer(variant, colours, os.path.join(HERE, "ios-layer.svg"), os.path.join(HERE, "ios-mark.svg"))

    # Android adaptive foreground and monochrome: everything inside the 66 dp safe circle of the 108 dp canvas.
    safe = 1024 * 66 / 108
    android_height = safe / (2 * reach)
    write(os.path.join(HERE, "android-foreground.svg"), doc(1024, placed(pic, 1024, android_height)))
    render(os.path.join(HERE, "android-foreground.svg"), os.path.join(ASSETS, "android-foreground.png"), 1024)
    # The themed icon is the mark, 48 dp tall: Android's minimum for the logo. A solid silhouette weighs more than the
    # sticker, so it stays well inside the safe circle (asserted) rather than reaching it like the sticker does.
    grid = MARK_BOX[3] - MARK_BOX[1]
    themed = 1024 * 48 / 108
    assert themed / grid * mark_reach() <= safe / 2
    write(os.path.join(HERE, "android-monochrome.svg"), mark_svg(1024, themed))
    render(os.path.join(HERE, "android-monochrome.svg"), os.path.join(ASSETS, "android-monochrome.png"), 1024)

    # The status bar icon: the mark, white on clear, on its own 24 dp grid (1 dp of margin above and below). Android's
    # notification icon (Expo makes the 24 to 96 px densities from the 96 px one), the Web Push badge Chrome shows in
    # Android's status bar, and the web manifests' monochrome icons.
    write(os.path.join(HERE, "notification.svg"), mark_svg(96, 96 * grid / 24))
    render(os.path.join(HERE, "notification.svg"), os.path.join(ASSETS, "notification.png"), 96)
    for size in (192, 512):
        render(os.path.join(HERE, "notification.svg"), os.path.join(PUBLIC, "icons", f"monochrome-{size}.png"), size)
        render(os.path.join(HERE, "notification.svg"), os.path.join(CUSTOMER_PUBLIC, f"monochrome-{size}.png"), size)
    render(os.path.join(HERE, "notification.svg"), os.path.join(CUSTOMER_PUBLIC, "badge-96.png"), 96)

    # The splash: the sticker alone, inside the circle Android 12+ keeps of the splash icon.
    write(os.path.join(HERE, "splash.svg"), doc(1024, placed(pic, 1024, 1000 / (2 * reach))))
    render(os.path.join(HERE, "splash.svg"), os.path.join(ASSETS, "splash.png"), 1024)

    # The web (production only): favicon tile, PWA icons (any and maskable), and Apple's touch icon.
    production = VARIANTS["production"]["ground"]
    write(os.path.join(HERE, "favicon.svg"), doc(1024, placed(pic, 1024, 840), production, rounded=232))
    render(os.path.join(HERE, "favicon.svg"), os.path.join(ASSETS, "favicon.png"), 196)
    render(os.path.join(HERE, "favicon.svg"), os.path.join(PUBLIC, "icons", "icon-192.png"), 192)
    render(os.path.join(HERE, "favicon.svg"), os.path.join(PUBLIC, "icons", "icon-512.png"), 512)
    # Maskable: the ground bleeds, the sticker stays inside the 80% safe circle.
    write(os.path.join(HERE, "maskable.svg"), doc(1024, placed(pic, 1024, 0.8 * 1024 / (2 * reach)), production))
    render(os.path.join(HERE, "maskable.svg"), os.path.join(PUBLIC, "icons", "maskable-512.png"), 512)
    render(os.path.join(HERE, "icon-production.svg"), os.path.join(PUBLIC, "icons", "apple-touch-icon.png"), 180)
    web_files()

    b = pic.bbox
    print(f"ticket bbox x {b[0]:.1f}..{b[2]:.1f}  y {b[1]:.1f}..{b[3]:.1f}  reach {reach:.3f}")


if __name__ == "__main__":
    main()
