#!/usr/bin/env python3
"""Builds the comandes product illustrations (ninos doodle style, flat colour).

Paths are hand-authored below; the helpers only place, mirror, rotate and
scale them (coordinates, never strokes) and emit plain SVG.
"""
import math
import os
import re
import sys

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))

INK = "#17132b"
# Outlines are ink. A white sticker rim (RIM wide, beyond the outline) is drawn under
# everything, like a die-cut sticker, so the same drawing works on light and dark themes.
LINE = INK
RIM = 9
RED = "#e8363d"; ORANGE = "#ff8200"; GOLD = "#ffc531"; PALE = "#ffe08a"
SNOW = "#fff6e5"; WHITE = "#ffffff"; CYAN = "#5cc8ff"; LCYAN = "#bde6ff"
GREEN = "#23a55a"; PURPLE = "#b57bff"; PINK = "#ff4fa3"; BROWN = "#7a4a2a"
DARK = "#2b2540"; GREY = "#b9b2a3"
VERMUT = "#9e3326"; OLIVE = "#9aad3c"; RATAFIA = "#6b2a12"
MAIN = 10
DET = 7

# ---------------------------------------------------------------- geometry
def parse(d):
    toks = re.findall(r"[MCLZ]|-?\d*\.?\d+", d)
    out, i, cmd = [], 0, None
    while i < len(toks):
        t = toks[i]
        if t in "MCLZ":
            cmd = t
            i += 1
            if cmd == "Z":
                out.append(("Z", []))
                continue
        n = {"M": 1, "L": 1, "C": 3}[cmd]
        pts = []
        for _ in range(n):
            pts.append((float(toks[i]), float(toks[i + 1])))
            i += 2
        out.append((cmd, pts))
        if cmd == "M":
            cmd = "L"
    return out


def num(v):
    s = f"{v:.1f}"
    if s.endswith(".0"):
        s = s[:-2]
    if s == "-0":
        s = "0"
    return s


def dstr(p):
    parts = []
    for cmd, pts in p:
        if cmd == "Z":
            parts.append("Z")
        else:
            parts.append(cmd + " ".join(f"{num(x)} {num(y)}" for x, y in pts))
    return " ".join(parts)


I = (1, 0, 0, 1, 0, 0)


def mul(m2, m1):
    """m1 first, then m2."""
    a1, b1, c1, d1, e1, f1 = m1
    a2, b2, c2, d2, e2, f2 = m2
    return (a2 * a1 + c2 * b1, b2 * a1 + d2 * b1,
            a2 * c1 + c2 * d1, b2 * c1 + d2 * d1,
            a2 * e1 + c2 * f1 + e2, b2 * e1 + d2 * f1 + f2)


def chain(*ms):
    """chain(A, B, C): apply A, then B, then C."""
    m = I
    for x in ms:
        m = mul(x, m)
    return m


def T(dx, dy):
    return (1, 0, 0, 1, dx, dy)


def S(sx, sy=None, cx=0.0, cy=0.0):
    sy = sx if sy is None else sy
    return chain(T(-cx, -cy), (sx, 0, 0, sy, 0, 0), T(cx, cy))


def R(deg, cx=0.0, cy=0.0):
    r = math.radians(deg)
    co, si = math.cos(r), math.sin(r)
    return chain(T(-cx, -cy), (co, si, -si, co, 0, 0), T(cx, cy))


def ap(m, pt):
    a, b, c, d, e, f = m
    x, y = pt
    return (a * x + c * y + e, b * x + d * y + f)


def tp(p, m):
    return [(cmd, [ap(m, q) for q in pts]) for cmd, pts in p]


def P(d):
    return parse(d) if isinstance(d, str) else d


# ---------------------------------------------------------------- picture
class Pic:
    def __init__(self, m=I):
        self.els = []
        self.m = m

    def path(self, d, fill="none", sw=DET, stroke=True, m=None, color=None):
        p = P(d)
        if m is not None:
            p = tp(p, m)
        p = tp(p, self.m)
        attrs = f'd="{dstr(p)}" fill="{fill}"'
        if not stroke:
            attrs += ' stroke="none"'
        else:
            if color:
                attrs += f' stroke="{color}"'
            if sw != DET:
                attrs += f' stroke-width="{num(sw)}"'
        self.els.append(f"<path {attrs}/>")
        self._track(p, sw if stroke else 0)

    def shape(self, d, fill, sw=MAIN, m=None):
        """Fill without stroke, used under a later outline."""
        self.path(d, fill=fill, stroke=False, m=m)

    def _track(self, p, sw):
        if not hasattr(self, "bbox"):
            self.bbox = [1e9, 1e9, -1e9, -1e9]
        cur = None
        for cmd, pts in p:
            if cmd == "M" or cmd == "L":
                cur = pts[0]
                self._grow(cur, sw)
            elif cmd == "C":
                p0, p1, p2, p3 = cur, pts[0], pts[1], pts[2]
                for k in range(21):
                    t = k / 20
                    x = ((1 - t) ** 3 * p0[0] + 3 * (1 - t) ** 2 * t * p1[0]
                         + 3 * (1 - t) * t * t * p2[0] + t ** 3 * p3[0])
                    y = ((1 - t) ** 3 * p0[1] + 3 * (1 - t) ** 2 * t * p1[1]
                         + 3 * (1 - t) * t * t * p2[1] + t ** 3 * p3[1])
                    self._grow((x, y), sw)
                cur = p3

    def _grow(self, q, sw):
        h = sw / 2
        b = self.bbox
        b[0] = min(b[0], q[0] - h); b[1] = min(b[1], q[1] - h)
        b[2] = max(b[2], q[0] + h); b[3] = max(b[3], q[1] + h)

    def svg(self):
        body = "\n".join("    " + e for e in self.els)
        # The sticker rim: every shape again, in white, filled and stroked wide, under the drawing.
        bare = [re.sub(r' (fill|stroke|stroke-width)="[^"]*"', '', e) for e in self.els]
        rim = "\n".join("    " + e for e in bare)
        return (
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" fill="none">\n'
            f'  <g fill="#ffffff" stroke="#ffffff" stroke-width="{MAIN + 2 * RIM}" stroke-linecap="round" stroke-linejoin="round">\n'
            f"{rim}\n"
            "  </g>\n"
            f'  <g stroke="{LINE}" stroke-width="{DET}" stroke-linecap="round" stroke-linejoin="round">\n'
            f"{body}\n"
            "  </g>\n"
            "</svg>\n"
        )


# ---------------------------------------------------------------- shared bits
# The ninos' two oval eyes, taken from figures/nino-cuiner.svg and scaled down.
EYE_D = ("M172.72 325.822C176.324 324.313 187.019 324.323 192.409 326.647C196.232 328.296 207.059 329.903 207.723 335.375"
         "C208.498 341.771 211.766 349.749 209.667 356.367C208.205 360.978 207.482 362.825 204.719 366.114"
         "C201.073 370.456 197.031 371.811 192.409 374.054C185.533 377.389 172.902 376.881 167.66 370.342"
         "C163.547 365.21 162.875 364.303 162.875 358.195C162.875 350.75 162.875 329.943 172.72 325.822Z"
         "M242.08 311.567C249.836 308.34 268.098 309.935 275.05 320.35C278.57 325.623 277.805 331.798 277.805 337.72"
         "C277.805 343.678 269.273 352.899 261.83 352.899C255.068 352.899 248.197 353.211 241.448 352.899"
         "C236.294 352.661 232.634 342.32 232.634 339.146C232 333.3 232 327.5 232.634 321.725"
         "C232.634 315.733 238.202 313.181 242.08 311.567Z")
EYE_C = (220.3, 343.2)


def eyes(pic, cx, cy, s=1.0, rot=0.0):
    k = 0.4 * s
    m = chain(T(-EYE_C[0], -EYE_C[1]), S(k), R(rot), T(cx, cy))
    pic.path(parse(EYE_D), fill=WHITE, sw=6 if s >= 0.9 else 5, m=m, color=INK)


def blob(cx, cy, rx, ry, rot=0.0, w=(0.04, -0.03, 0.05, -0.02), k=0.552):
    r0 = rx * (1 + w[0]); r1 = ry * (1 + w[1]); r2 = rx * (1 + w[2]); r3 = ry * (1 + w[3])
    p = [("M", [(r0, 0)]),
         ("C", [(r0, k * r1), (k * r0, r1), (0, r1)]),
         ("C", [(-k * r2, r1), (-r2, k * r1), (-r2, 0)]),
         ("C", [(-r2, -k * r3), (-k * r2, -r3), (0, -r3)]),
         ("C", [(k * r0, -r3), (r0, -k * r3), (r0, 0)]),
         ("Z", [])]
    return tp(p, chain(R(rot), T(cx, cy)))


def puff(cx, cy, r, n=5, rot=0.0, var=(0.0, 0.07, -0.05, 0.04, -0.06, 0.05)):
    d = 2 * math.pi / n
    angs = [math.radians(rot) + i * d for i in range(n)]
    rs = [r * (1 + var[i % len(var)]) for i in range(n)]

    def at(a, rr):
        return (cx + rr * math.cos(a), cy + rr * math.sin(a))

    p = [("M", [at(angs[0], rs[0])])]
    for i in range(n):
        a0, a1 = angs[i], angs[i] + d
        r0, r1 = rs[i], rs[(i + 1) % n]
        p.append(("C", [at(a0 + d * 0.15, r0 * 1.5), at(a1 - d * 0.15, r1 * 1.5), at(a1, r1)]))
    p.append(("Z", []))
    return p


def wline(p0, p1, bow=1.0):
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    L = math.hypot(dx, dy)
    nx, ny = -dy / L * bow, dx / L * bow
    return [("M", [p0]),
            ("C", [(p0[0] + dx / 3 + nx, p0[1] + dy / 3 + ny),
                   (p0[0] + 2 * dx / 3 + nx, p0[1] + 2 * dy / 3 + ny), p1])]


def star(cx, cy, R_, r, rot=-90.0, bulge=2.0):
    pts = []
    for i in range(10):
        a = math.radians(rot + i * 36)
        rr = R_ if i % 2 == 0 else r
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    p = [("M", [pts[0]])]
    for i in range(10):
        p0, p1 = pts[i], pts[(i + 1) % 10]
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy)
        nx, ny = dy / L, -dx / L
        mx, my = (p0[0] + p1[0]) / 2 - cx, (p0[1] + p1[1]) / 2 - cy
        if nx * mx + ny * my < 0:
            nx, ny = -nx, -ny
        p.append(("C", [(p0[0] + dx / 3 + nx * bulge, p0[1] + dy / 3 + ny * bulge),
                        (p0[0] + 2 * dx / 3 + nx * bulge, p0[1] + 2 * dy / 3 + ny * bulge), p1]))
    p.append(("Z", []))
    return p


def rpoly(pts, r=14.0, bow=2.0):
    """A polygon with rounded corners and slightly bowed sides (never ruler-straight)."""
    n = len(pts)

    def unit(a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        return dx / L, dy / L

    ends = []
    for i in range(n):
        p, prev, nxt = pts[i], pts[i - 1], pts[(i + 1) % n]
        u0, u1 = unit(p, prev), unit(p, nxt)
        ends.append(((p[0] + u0[0] * r, p[1] + u0[1] * r), (p[0] + u1[0] * r, p[1] + u1[1] * r)))
    path = [("M", [ends[0][1]])]
    for i in range(n):
        a = ends[i][1]
        b = ends[(i + 1) % n][0]
        side = wline(a, b, bow=bow)[1]
        path.append(side)
        corner = pts[(i + 1) % n]
        c = ends[(i + 1) % n][1]
        path.append(("C", [(b[0] + (corner[0] - b[0]) * 0.66, b[1] + (corner[1] - b[1]) * 0.66),
                           (c[0] + (corner[0] - c[0]) * 0.66, c[1] + (corner[1] - c[1]) * 0.66), c]))
    path.append(("Z", []))
    return path


def capsule(cx, cy, length, width, rot):
    """A long rounded stick (a breadstick), centred, along the x axis before rotating."""
    h, w = length / 2, width / 2
    p = [("M", [(-h + w, -w)]),
         ("C", [(-h / 3, -w * 1.08), (h / 3, -w * 0.92), (h - w, -w)]),
         ("C", [(h - w * 0.2, -w), (h + w * 0.05, -w * 0.5), (h, 0)]),
         ("C", [(h + w * 0.05, w * 0.5), (h - w * 0.2, w), (h - w, w)]),
         ("C", [(h / 3, w * 1.06), (-h / 3, w * 0.94), (-h + w, w)]),
         ("C", [(-h + w * 0.2, w), (-h - w * 0.05, w * 0.5), (-h, 0)]),
         ("C", [(-h - w * 0.05, -w * 0.5), (-h + w * 0.2, -w), (-h + w, -w)]),
         ("Z", [])]
    return tp(p, chain(R(rot), T(cx, cy)))


CUBE = ("M-10 -16 C-2 -17 6 -17 11 -15 C16 -14 17 -10 16 -4 C16 3 17 9 15 13 "
        "C13 17 6 17 -1 16 C-7 16 -12 17 -15 13 C-17 9 -16 2 -16 -4 C-17 -11 -15 -15 -10 -16 Z")


def cube(cx, cy, size, rot):
    return tp(parse(CUBE), chain(S(size / 33), R(rot), T(cx, cy)))


def lemon_wheel(pic, cx, cy, r):
    pic.path(blob(cx, cy, r, r * 0.97, rot=12), fill=GOLD)
    pic.shape(blob(cx, cy, r * 0.68, r * 0.66, rot=12), PALE)
    for a in (90, 30, -30):
        dx = math.cos(math.radians(a)) * r * 0.56
        dy = math.sin(math.radians(a)) * r * 0.56
        pic.path(wline((cx - dx, cy - dy), (cx + dx, cy + dy), bow=0.8), sw=4)


def bubble(pic, cx, cy, r):
    pic.path(blob(cx, cy, r, r * 0.95, rot=20), fill=WHITE, sw=4)


# ---------------------------------------------------------------- cans
CAN_SIL = ("M73 47 C66 70 64 100 65 130 C66 160 64 185 70 200 C78 214 102 217 121 216 "
           "C142 215 164 213 171 199 C177 184 175 158 175 128 C175 98 174 70 167 47 "
           "C166 36 140 33 120 33 C98 33 74 37 73 47 Z")
CAN_LID = "M73 47 C74 37 98 33 120 33 C140 33 166 36 167 47 C148 59 92 59 73 47 Z"
CAN_LID_EDGE = "M73.5 48 C92 58.5 148 58.5 166.5 48"
CAN_TAB = "M110 42.5 C116 39.5 126 39.5 132 42.5"
CAN_RIM = "M70 200 C96 208 146 208 171 199"
CAN_EYES = (120, 104)
CAN_RIGHT_HALF = ("M120 50 C123 100 117 160 121 216 C142 215 164 213 171 199 C177 184 175 158 175 128 "
                  "C175 98 174 70 167 47 Z")


CAN_M = T(0, -3)


def band(y0, y1, sag=8):
    region = (f"M65.5 {y0} C95 {y0 + sag} 145 {y0 + sag} 175.3 {y0} L175.3 {y1} "
              f"C145 {y1 + sag} 95 {y1 + sag} 65.5 {y1} Z")
    top = f"M65.5 {y0} C95 {y0 + sag} 145 {y0 + sag} 175.3 {y0}"
    bot = f"M65.5 {y1} C95 {y1 + sag} 145 {y1 + sag} 175.3 {y1}"
    return region, top, bot


def can(pic, body, decorate=None, m=None, eye_s=1.0, eye_rot=0.0, rim=True):
    pic.shape(CAN_SIL, body, m=m)
    if decorate:
        decorate(pic, m)
    pic.shape(CAN_LID, GREY, m=m)
    pic.path(CAN_LID_EDGE, m=m)
    pic.path(CAN_TAB, sw=6, m=m)
    if rim:
        pic.path(CAN_RIM, m=m)
    pic.path(CAN_SIL, sw=MAIN, m=m)
    ex, ey = ap(m, CAN_EYES) if m else CAN_EYES
    eyes(pic, ex, ey, s=eye_s, rot=eye_rot)


def plain_can(color):
    def draw():
        pic = Pic(CAN_M)
        can(pic, color)
        return pic
    return draw


def banded_can(color, band_color):
    def draw():
        pic = Pic(CAN_M)

        def deco(p, m):
            region, top, bot = band(140, 172)
            p.shape(region, band_color, m=m)
            p.path(top, sw=6, m=m)
            p.path(bot, sw=6, m=m)
        can(pic, color, deco)
        return pic
    return draw


# ---------------------------------------------------------------- lettering
# A small single-stroke hand: each glyph is a list of strokes (polylines) on a 10-high grid, baseline at y 0, cap
# height -10, x-height -6, descenders to +3. Wordmarks are a few strokes in our own hand, not the brands' artwork.
GLYPHS = {
    "a": (5.2, [[(4.5, -3.5), (3.6, -5.6), (2, -6), (0.4, -4.6), (0.2, -2), (1.4, -0.2), (3, 0), (4.4, -1.6)],
                [(4.6, -6), (4.6, 0)]]),
    "c": (5, [[(4.6, -5), (3.4, -6), (1.6, -5.8), (0.2, -4), (0.2, -2), (1.4, -0.2), (3.2, 0), (4.6, -1)]]),
    "d": (5.2, [[(4.5, -3.5), (3.6, -5.6), (2, -6), (0.4, -4.6), (0.2, -2), (1.4, -0.2), (3, 0), (4.4, -1.6)],
                [(4.6, -10), (4.6, 0)]]),
    "e": (5, [[(0.4, -3), (4.8, -3), (4.6, -4.8), (3, -6), (1.2, -5.4), (0.2, -3.4), (0.6, -1), (2.4, 0),
               (4.4, -0.8)]]),
    "g": (5.2, [[(4.5, -3.5), (3.6, -5.6), (2, -6), (0.4, -4.6), (0.2, -2), (1.4, -0.2), (3, 0), (4.4, -1.6)],
                [(4.6, -6), (4.6, 1.5), (3.6, 3), (1.4, 3), (0.4, 2)]]),
    "h": (5, [[(0.6, -10), (0.6, 0)], [(0.6, -4), (1.8, -5.8), (3.6, -6), (4.6, -4.6), (4.6, 0)]]),
    "i": (1.2, [[(0.6, -6), (0.6, 0)], [(0.6, -8.5), (0.6, -8.4)]]),
    "l": (1.8, [[(0.6, -10), (0.6, -1), (1.4, 0)]]),
    "n": (5, [[(0.4, -6), (0.4, 0)], [(0.4, -4), (1.6, -5.8), (3.4, -6), (4.6, -4.6), (4.6, 0)]]),
    "o": (5, [[(5, -3), (4.3, -5.3), (2.5, -6), (0.7, -5.3), (0, -3), (0.7, -0.7), (2.5, 0), (4.3, -0.7),
               (5, -3)]]),
    "p": (5.2, [[(0.6, -6), (0.6, 3)], [(0.6, -4.4), (2.2, -6), (4, -5.6), (5, -3.4), (4.6, -1), (2.8, 0),
                                       (0.6, -1)]]),
    "q": (5.2, [[(4.5, -3.5), (3.6, -5.6), (2, -6), (0.4, -4.6), (0.2, -2), (1.4, -0.2), (3, 0), (4.4, -1.6)],
                [(4.6, -6), (4.6, 3)]]),
    "r": (3.8, [[(0.4, -6), (0.4, 0)], [(0.4, -3.6), (1.6, -5.6), (3.6, -6)]]),
    "s": (4.6, [[(4.2, -5.2), (2.6, -6), (0.8, -5.4), (0.8, -3.8), (2.4, -3.1), (4, -2.4), (4.2, -0.8), (2.4, 0),
                 (0.4, -0.8)]]),
    "t": (3.6, [[(1.6, -9), (1.6, -1), (2.4, 0), (3.6, -0.4)], [(0, -6), (3.4, -6)]]),
    "u": (5, [[(0.4, -6), (0.4, -1.6), (1.6, 0), (3.4, 0), (4.6, -1.4)], [(4.6, -6), (4.6, 0)]]),
    "w": (6.4, [[(0, -6), (1.6, 0), (3.2, -5), (4.8, 0), (6.4, -6)]]),
    "ä": (5.2, [[(4.5, -3.5), (3.6, -5.6), (2, -6), (0.4, -4.6), (0.2, -2), (1.4, -0.2), (3, 0), (4.4, -1.6)],
                [(4.6, -6), (4.6, 0)], [(1.4, -8.3), (1.4, -8.2)], [(3.6, -8.3), (3.6, -8.2)]]),
    "-": (3.3, [[(0.3, -3.5), (3, -3.5)]]),
    " ": (2.4, []),
    "A": (6.8, [[(0, 0), (3.4, -10), (6.8, 0)], [(1.3, -3.6), (5.5, -3.6)]]),
    "B": (6, [[(0.6, 0), (0.6, -10), (3.6, -10), (5, -8.8), (5, -6.4), (3.6, -5.3), (0.6, -5.3)],
              [(3.6, -5.3), (5.4, -4), (5.4, -1.2), (3.8, 0), (0.6, 0)]]),
    "C": (7.4, [[(7, -8.4), (5.4, -10), (3, -10), (0.8, -8), (0, -5), (0.8, -2), (3, 0), (5.4, 0), (7, -1.6)]]),
    "D": (6.8, [[(0.6, 0), (0.6, -10), (3.4, -10), (5.8, -8), (6.4, -5), (5.8, -2), (3.4, 0), (0.6, 0)]]),
    "E": (5.8, [[(5.4, -10), (0.6, -10), (0.6, 0), (5.4, 0)], [(0.6, -5.2), (4.6, -5.2)]]),
    "F": (5.8, [[(0.6, 0), (0.6, -10), (5.6, -10)], [(0.6, -5.2), (4.6, -5.2)]]),
    "J": (5, [[(4.6, -10), (4.6, -2), (3.4, 0), (1.4, 0), (0.2, -1.6)]]),
    "N": (7, [[(0.6, 0), (0.6, -10), (6.4, 0), (6.4, -10)]]),
    "R": (6, [[(0.6, 0), (0.6, -10), (3.8, -10), (5.4, -8.8), (5.4, -6.4), (3.8, -5.2), (0.6, -5.2)],
              [(3, -5.2), (5.8, 0)]]),
    "S": (6.4, [[(6, -8.6), (4.4, -10), (1.8, -10), (0.6, -8.4), (0.8, -6.2), (3.2, -5.2), (5.6, -4), (6, -1.6),
                 (4.4, 0), (1.6, 0), (0, -1.4)]]),
}


def word(pic, text, cx, base, size, color, sw=4.0, slant=0.0, rot=0.0, m=None, gap=1.3):
    """Writes `text` centred on cx, sitting on `base`, `size` units tall (cap height), in strokes of `color`."""
    k = size / 10
    width = sum(GLYPHS[ch][0] for ch in text) + gap * (len(text) - 1)
    x = -width / 2
    place = chain((1, 0, -slant, 1, 0, 0), S(k), R(rot), T(cx, base))
    if m is not None:
        place = chain(place, m)
    for ch in text:
        w, strokes = GLYPHS[ch]
        for stroke in strokes:
            pts = [ap(place, (x + px, py)) for px, py in stroke]
            path = [("M", [pts[0]])] + [("L", [q]) for q in pts[1:]]
            pic.path(path, sw=sw, color=color)
        x += w + gap


# ---------------------------------------------------------------- brand cans
RB_BLUE = "#2b3f9e"; RB_SILVER = "#cfd3dc"; AQ_BLUE = "#2f7fe0"; NESTEA = "#c26a1e"; TONIC = "#ffd21f"
LEAF_GREEN = "#3fae3a"


def leaf(pic, cx, cy, size, rot, m=None, color=LEAF_GREEN):
    """A simple leaf: two arcs to a point, with its midrib."""
    shape = [("M", [(-1, 0)]), ("C", [(-0.5, -0.62), (0.5, -0.62), (1, 0)]),
             ("C", [(0.5, 0.62), (-0.5, 0.62), (-1, 0)]), ("Z", [])]
    place = chain(S(size), R(rot), T(cx, cy))
    if m is not None:
        place = chain(place, m)
    pic.path(tp(shape, place), fill=color, sw=5)
    pic.path(tp([("M", [(-0.7, 0)]), ("C", [(-0.2, -0.06), (0.3, -0.06), (0.8, 0)])], place), sw=3.5)


def drop(cx, cy, r):
    return [("M", [(cx, cy - r * 1.6)]),
            ("C", [(cx + r * 0.4, cy - r * 0.9), (cx + r, cy - r * 0.5), (cx + r, cy + r * 0.1)]),
            ("C", [(cx + r, cy + r * 0.7), (cx + r * 0.55, cy + r), (cx, cy + r)]),
            ("C", [(cx - r * 0.55, cy + r), (cx - r, cy + r * 0.7), (cx - r, cy + r * 0.1)]),
            ("C", [(cx - r, cy - r * 0.5), (cx - r * 0.4, cy - r * 0.9), (cx, cy - r * 1.6)]),
            ("Z", [])]


def wave_ribbon(y, h, amp):
    """A ribbon across the can, waving down then up."""
    top = f"M65.5 {y} C95 {y + amp} 140 {y - amp} 175.3 {y + amp * 0.4}"
    bot = f"M175.3 {y + h + amp * 0.4} C140 {y + h - amp} 95 {y + h + amp} 65.5 {y + h}"
    return top + " L" + bot[1:] + " Z", top, "M65.5 " + str(y + h) + f" C95 {y + h + amp} 140 {y + h - amp} 175.3 {y + h + amp * 0.4}"


def coca_cola_deco(script, ribbon, text=True):
    """Coca-Cola: the white (or red) wave and the script, in our hand."""
    def deco(p, m):
        region, top, bot = wave_ribbon(166, 12, 9)
        p.shape(region, ribbon, m=m)
        p.path(top, sw=5, m=m)
        p.path(bot, sw=5, m=m)
        if text:
            word(p, "Coca-Cola", 120, 152, 14, script, sw=4.2, slant=0.25, rot=-6, m=m)
    return deco


def fanta_deco(text=True):
    """Fanta: a white splash with the name in ink, and a green leaf."""
    def deco(p, m):
        if text:
            p.path(blob(116, 152, 40, 19, -6, (0.06, -0.05, 0.04, 0.02)), fill=WHITE, sw=5, m=m)
            word(p, "Fanta", 114, 160, 15, INK, sw=4.6, rot=-6, m=m)
            leaf(p, 150, 134, 11, -40, m=m)
        else:
            leaf(p, 120, 156, 22, -30, m=m)
    return deco


def red_bull_deco(text=True):
    """Red Bull: blue and silver halves, a gold sun and the name in red."""
    def deco(p, m):
        p.shape(CAN_RIGHT_HALF, RB_SILVER, m=m)
        p.path(blob(120, 150, 17, 16.5, 0), fill=GOLD, sw=5, m=m)
        if text:
            word(p, "Red Bull", 120, 190, 12, RED, sw=4.4, m=m)
    return deco


def brand_can(body, deco):
    def draw():
        pic = Pic(CAN_M)
        can(pic, body, deco)
        return pic
    return draw


def can_nestea():
    pic = Pic(CAN_M)

    def deco(p, m):
        region, top, bot = band(140, 174)
        p.shape(region, WHITE, m=m)
        p.path(top, sw=5, m=m)
        p.path(bot, sw=5, m=m)
        word(p, "Nestea", 116, 166, 13, NESTEA, sw=4.2, m=m)
        leaf(p, 152, 140, 12, -30, m=m)
    can(pic, NESTEA, deco)
    return pic


def can_aquarius():
    """Aquarius: white, a blue drop and name, and a blue wave below."""
    pic = Pic(CAN_M)

    def deco(p, m):
        p.shape("M65.5 168 C88 160 100 182 120 174 C140 166 152 186 175.3 172 L174 196 "
                "C164 212 140 214 120 214 C100 214 76 212 68 198 Z", AQ_BLUE)
        p.path("M65.5 168 C88 160 100 182 120 174 C140 166 152 186 175.3 172", sw=5)
        p.path(drop(120, 134, 7), fill=AQ_BLUE, sw=4, m=m)
        word(p, "Aquarius", 120, 158, 11, AQ_BLUE, sw=3.8, m=m)
    can(pic, WHITE, deco)
    return pic


def can_tonica():
    """The tonic mixer: a yellow can, a white band with the name, and the fountain's bubbles."""
    pic = Pic(CAN_M)

    def deco(p, m):
        region, top, bot = band(146, 176)
        p.shape(region, WHITE, m=m)
        p.path(top, sw=5, m=m)
        p.path(bot, sw=5, m=m)
        word(p, "Schweppes", 120, 167, 10, INK, sw=3.4, slant=0.15, m=m)
        for x, y, r in ((102, 136, 6.5), (120, 128, 8), (138, 136, 6.5)):
            p.path(blob(x, y, r, r * 0.95, 20), fill=WHITE, sw=4, m=m)
    can(pic, TONIC, deco)
    return pic


def can_estrella():
    """Estrella: green and gold, with the red star."""
    pic = Pic(CAN_M)

    def deco(p, m):
        region, top, bot = band(138, 192, sag=8)
        p.shape(region, GREEN, m=m)
        p.path(top, sw=5, m=m)
        p.path(bot, sw=5, m=m)
        p.path(star(120, 160, 17, 8, bulge=1.5), fill=RED, sw=4.5, m=m)
        word(p, "Estrella", 120, 134, 9, GREEN, sw=3.4, m=m)
    can(pic, GOLD, deco)
    return pic


def can_daura():
    """Daura: gold, with a dark band and the name in gold."""
    pic = Pic(CAN_M)

    def deco(p, m):
        region, top, bot = band(140, 178, sag=8)
        p.shape(region, DARK, m=m)
        p.path(top, sw=5, m=m)
        p.path(bot, sw=5, m=m)
        word(p, "Daura", 120, 170, 14, GOLD, sw=4.4, m=m)
    can(pic, GOLD, deco)
    return pic


# ---------------------------------------------------------------- bottle
def bottle_aigua():
    pic = Pic(S(1, 0.975, 120, 120))
    body_open = ("M100 42 C99 52 92 60 82 72 C70 86 64 98 64 114 C64 128 74 136 74 150 "
                 "C74 164 62 172 63 192 C64 210 80 218 120 218 C160 218 177 211 177 192 "
                 "C178 172 166 163 166 150 C166 136 177 128 176 113 C175 97 168 86 157 72 "
                 "C147 60 140 52 140 42")
    pic.shape(body_open + " Z", LCYAN)
    pic.path("M71.6 86 C96 91 144 91 168.4 86")
    pic.path("M71.6 138 C96 145 144 145 168.5 138")
    bubble(pic, 100, 182, 6)
    bubble(pic, 138, 197, 4.5)
    pic.path(body_open, sw=MAIN)
    pic.path("M93 22 C105 19 136 19 147 21 C149 28 149 34 147 40 C134 42 106 42 93 40 C91 34 91 28 93 22 Z",
             fill=CYAN, sw=MAIN)
    eyes(pic, 120, 116)
    return pic


# ---------------------------------------------------------------- plastic cups
CUP_SIL = ("M64 72 C70 110 76 160 82 206 C84 216 104 219 120 219 C138 219 156 216 158 206 "
           "C164 160 170 110 176 72 Z")
CUP_BASE = "M81.2 199 C100 205 140 205 158.8 199"


def cup_cervesa():
    pic = Pic(T(0, -2))
    pic.shape(CUP_SIL, GOLD)
    pic.path(CUP_BASE)
    bubble(pic, 96, 175, 4.5)
    bubble(pic, 148, 162, 3.5)
    bubble(pic, 140, 184, 5)
    pic.path(CUP_SIL, sw=MAIN)
    eyes(pic, 120, 134)
    foam = ("M58 82 C46 76 46 56 62 52 C62 36 82 28 96 36 C104 22 132 20 142 34 "
            "C156 26 180 36 176 52 C192 56 192 78 180 84 C176 94 168 98 164 90 "
            "C160 98 150 100 146 92 C140 108 128 110 126 94 C116 100 100 100 94 92 "
            "C86 98 70 96 64 88 C60 88 58 86 58 82 Z")
    pic.path(foam, fill=WHITE, sw=MAIN)
    return pic


def cup_clara():
    pic = Pic(T(-6, -6))
    pic.shape(CUP_SIL, PALE)
    pic.path(CUP_BASE)
    bubble(pic, 96, 178, 4.5)
    bubble(pic, 150, 168, 3.5)
    pic.path(CUP_SIL, sw=MAIN)
    eyes(pic, 120, 134)
    foam = ("M60 80 C50 74 54 60 66 62 C70 50 90 48 98 56 C106 46 128 46 136 56 "
            "C146 48 166 52 170 62 C182 60 188 74 178 82 C172 90 160 92 156 86 "
            "C148 94 130 94 126 86 C116 94 100 94 94 86 C86 92 70 92 66 86 C62 86 60 84 60 80 Z")
    pic.path(foam, fill=WHITE, sw=MAIN)
    lemon_wheel(pic, 172, 64, 26)
    return pic


# ---------------------------------------------------------------- wine glass
def glass_vi_blanc():
    pic = Pic()
    pic.path("M112.5 134 C114 158 111 180 112.5 200 L127.5 200 C129 180 126 158 127.5 134 Z", fill=LCYAN, sw=MAIN)
    pic.path("M74 206 C74 197 98 194 120 194 C142 194 166 197 166 206 C166 215 142 218 120 218 "
             "C98 218 74 215 74 206 Z", fill=LCYAN, sw=MAIN)
    bowl = ("M68 26 C62 60 60 96 76 118 C88 134 104 140 120 140 C136 140 152 134 164 118 "
            "C180 96 178 60 172 26 C140 20 100 20 68 26 Z")
    pic.shape(bowl, WHITE)
    pic.shape("M63.6 71.7 C63.85 89.6 67.2 105.9 76 118 C88 134 104 140 120 140 C136 140 152 134 164 118 "
              "C172.8 105.9 176.15 89.6 176.4 71.7 C150 78 136 66 120 72 C104 78 88 66 63.6 71.7 Z", PALE)
    pic.path("M63.6 71.7 C88 66 104 78 120 72 C136 66 150 78 176.4 71.7")
    pic.path("M68.5 28.5 C100 36 140 36 171.5 28.5")
    pic.path(bowl, sw=MAIN)
    eyes(pic, 120, 104)
    return pic


# ---------------------------------------------------------------- vermouth tumbler
# Vermut as the bars here pour it: red vermouth over ice in a low tumbler, an orange slice on the rim and a stuffed
# olive on a pick. Taller and straighter than the xarrup's shot glass, and the olive is what no other drawing has.
VT_SIL = ("M60 78 C62 120 64 165 66 198 C67 211 92 214 120 214 C148 214 173 211 174 198 "
          "C176 165 178 120 180 78 C150 73 90 73 60 78 Z")
VT_BASE = "M65.2 186 C92 193 148 193 174.8 186 L174 198 C173 211 148 214 120 214 C92 214 67 211 66 198 Z"
VT_DRINK = "M61.4 108 L65.2 186 C92 193 148 193 174.8 186 L178.6 108 C150 116 90 116 61.4 108 Z"
VT_SURF = "M61.4 108 C90 116 150 116 178.6 108"
VT_BASELINE = "M65.2 186 C92 193 148 193 174.8 186"
VT_RIM = "M60.5 82 C90 88.5 150 88.5 179.5 82"


def olive_on_pick(pic, p0, p1, at, r):
    """A cocktail pick from p0 to its knob at p1, a stuffed olive threaded on it `at` (0..1) of the way."""
    pic.path(wline(p0, p1, bow=0.6), sw=6)
    ang = math.degrees(math.atan2(p1[1] - p0[1], p1[0] - p0[0]))
    cx, cy = p0[0] + (p1[0] - p0[0]) * at, p0[1] + (p1[1] - p0[1]) * at
    pic.path(blob(cx, cy, r, r * 0.75, ang, (0.03, -0.04, 0.05, 0.0)), fill=OLIVE, sw=MAIN)
    ux, uy = math.cos(math.radians(ang)), math.sin(math.radians(ang))
    pic.path(blob(cx + ux * (r - 7), cy + uy * (r - 7), 7.5, 7, ang), fill=RED, sw=5)
    pic.path(blob(p1[0], p1[1], 5.5, 5.2, 0), fill=INK, sw=4)


def tumbler_vermut():
    pic = Pic(T(4, 3))
    pic.shape(VT_SIL, WHITE)
    pic.shape(VT_BASE, LCYAN)
    pic.shape(VT_DRINK, VERMUT)
    pic.path(VT_SURF)
    pic.path(VT_BASELINE)
    pic.path(cube(96, 110, 30, -12), fill=WHITE)
    olive_on_pick(pic, (150, 118), (184, 20), 0.66, 23)
    pic.path(VT_RIM)
    pic.path(VT_SIL, sw=MAIN)
    lime_on_rim(pic, 66, 80, 28, -28, pic.m, rind=ORANGE, flesh=GOLD)
    eyes(pic, 120, 148)
    return pic


# ---------------------------------------------------------------- ratafia
# Ratafia, the Catalan liqueur of green walnuts and herbs: a deep amber-mahogany (RATAFIA, between the cola's dull brown
# and the vermut's red), and the green walnut it is steeped from, with its leaf, as the detail no other drink has.
def green_walnut(pic, cx, cy, r, rot=0.0, m=None):
    """A green walnut: a round olive-green husk, speckled pale, with its stalk and one leaf."""
    place = chain(R(rot), T(cx, cy))
    if m is not None:
        place = chain(place, m)
    leaf(pic, r * 0.55, -r * 1.55, r * 0.8, -40, m=place)
    pic.path(wline((0, -r * 0.9), (r * 0.25, -r * 1.35), bow=0.8), sw=6, m=place)
    pic.path(blob(0, 0, r, r * 0.92, 8, (0.03, -0.02, 0.04, 0.0)), fill=OLIVE, sw=MAIN, m=place)
    for (x, y) in ((-0.42, -0.2), (0.12, 0.34), (0.36, -0.3)):
        pic.shape(blob(x * r, y * r, r * 0.11, r * 0.1, 20), PALE, m=place)


def sprig(pic, base, tip, size, m=I):
    """A herb sprig standing in a drink: a stem from `base` to `tip`, a leaf at the tip and one on each side."""
    pic.path(wline(base, tip, bow=3), sw=6, m=m)
    ang = math.degrees(math.atan2(tip[1] - base[1], tip[0] - base[0]))
    ux, uy = math.cos(math.radians(ang)), math.sin(math.radians(ang))
    for at, side in ((0.55, -1), (0.72, 1)):
        x, y = base[0] + (tip[0] - base[0]) * at, base[1] + (tip[1] - base[1]) * at
        a = ang + side * 55
        leaf(pic, x + math.cos(math.radians(a)) * size * 0.9, y + math.sin(math.radians(a)) * size * 0.9,
             size, a, m=m)
    leaf(pic, tip[0] + ux * size * 0.9, tip[1] + uy * size * 0.9, size, ang, m=m)


RG_BOWL = ("M80 46 C72 70 62 92 64 114 C66 136 90 152 120 152 C150 152 174 136 176 114 "
           "C178 92 168 70 160 46 C134 41 106 41 80 46 Z")
RG_DRINK = ("M68.5 80 C65.1 91.5 63 102.8 64 114 C66 136 90 152 120 152 C150 152 174 136 176 114 "
            "C177 102.8 174.9 91.5 171.5 80 C150 88 90 88 68.5 80 Z")
RG_SURF = "M68.5 80 C90 88 150 88 171.5 80"
RG_RIM = "M80.5 48.5 C106 55 134 55 159.5 48.5"


def glass_ratafia():
    """The standalone ratafia: a small liqueur glass, round in the bowl and short in the stem, a walnut at its foot."""
    pic = Pic(T(-12, 0))
    pic.path("M112 146 C114 160 111 176 112.5 194 L127.5 194 C129 176 126 160 128 146 Z", fill=LCYAN, sw=MAIN)
    pic.path("M76 203 C76 195 98 191 120 191 C142 191 164 195 164 203 C164 212 142 215 120 215 "
             "C98 215 76 212 76 203 Z", fill=LCYAN, sw=MAIN)
    pic.shape(RG_BOWL, WHITE)
    pic.shape(RG_DRINK, RATAFIA)
    pic.path(RG_SURF)
    pic.path(RG_RIM)
    pic.path("M76 112 C77 124 83 134 92 140", sw=6, color=WHITE)
    pic.path(RG_BOWL, sw=MAIN)
    eyes(pic, 120, 114)
    green_walnut(pic, 186, 188, 24, -8)
    return pic


# ---------------------------------------------------------------- shot glass (xarrup)
# The classic shot glass the user picked on 4 Dec (concept (a), drawn by quina's session): squat and wider than it is
# tall, with the thick solid base a shot glass is known by; the drink sits in a cavity with a rounded bottom. The
# product is pink (the palette's «shot»); each spirit is its drink's colour plus one detail, as the set does:
#   ginebra: pale cyan with a lemon-peel twist (the gin tonic's peel)   rom: brown with a lime wedge on the rim
#   vodka: white, the glass frosted                                     whisky: amber with an ice cube
#   jager: near-black, in Jäger's green glass (the Jägerbomb's shot)
#   ratafia: mahogany with a herb sprig standing in it
XARRUP_SPIRITS = {
    "product": dict(liquid=PINK),
    "ginebra": dict(liquid=LCYAN, peel=True, bubbles=True),
    "jager": dict(liquid=DARK, glass=GREEN),
    "rom": dict(liquid=BROWN, lime=True),
    "vodka": dict(liquid=WHITE, frost=True),
    "whisky": dict(liquid=ORANGE, ice=True),
    "ratafia": dict(liquid=RATAFIA, sprig=True),
}

CL_SIL = ("M40 64 C46 110 52 150 58 188 C60 204 90 210 120 210 C150 210 180 204 182 188 "
          "C188 150 194 110 200 64 C160 56 80 56 40 64 Z")
# The opening, the hole in the glass (the thick walls and base round it stay light cyan), and the drink in it.
CL_TOP = "M40 64 C80 56 160 56 200 64 L199.5 66.5 C160 75 80 75 40.5 66.5 Z"
CL_HOLE = ("M54 69.5 C90 77 150 77 186 69.5 C183 96 180 120 178 140 C174 162 150 172 120 172 "
           "C90 172 66 162 62 140 C60 120 57 96 54 69.5 Z")
CL_DRINK = ("M56.5 92 C88 101 152 101 183.5 92 C181 112 179.5 128 178 140 C174 162 150 172 120 172 "
            "C90 172 66 162 62 140 C60.5 128 59 112 56.5 92 Z")
CL_SURF = "M56.5 92 C88 101 152 101 183.5 92"
# The hole's wall and rounded bottom: the thick glass round the drink is what reads as a shot glass.
CL_CAVITY = "M54 69.5 C57 96 60 120 62 140 C66 162 90 172 120 172 C150 172 174 162 178 140 C180 120 183 96 186 69.5"
CL_RIM = "M40.5 66.5 C80 75 160 75 199.5 66.5"
CL_SHINE = "M68 172 C71 182 76 189 84 193"
CL_FROST = ("M40 64 C80 56 160 56 200 64 L197.5 82 C186 90 178 78 166 88 C154 98 146 82 132 92 "
            "C118 102 110 86 96 94 C82 102 74 88 62 96 C54 100 48 94 42.5 84 Z")
CL_FROST_EDGE = ("M42.5 84 C48 94 54 100 62 96 C74 88 82 102 96 94 C110 86 118 102 132 92 C146 82 154 98 166 88 "
                 "C178 78 186 90 197.5 82")


def peel(pic, pts, m):
    """A lemon-peel twist: an ink stroke with gold inside (the gin tonic's peel)."""
    p = [("M", [pts[0]]), ("C", [pts[1], pts[2], pts[3]])]
    pic.path(p, sw=19, m=m)
    pic.path(p, sw=9, m=m, color=GOLD)


def bubble_m(pic, cx, cy, r, m):
    pic.path(blob(cx, cy, r, r * 0.95, rot=20), fill=WHITE, sw=4, m=m)


def lime_on_rim(pic, cx, cy, r, rot, m, rind=GREEN, flesh=PALE):
    """The lime wedge (or another citrus's, by its colours), sitting astride the rim (its frame mapped through m)."""
    sub = Pic(chain(R(rot), T(cx, cy), m))
    lime_wedge(sub, 0, 0, r, 0, rind, flesh)
    pic.els.extend(sub.els)
    if hasattr(sub, "bbox"):
        if not hasattr(pic, "bbox"):
            pic.bbox = list(sub.bbox)
        else:
            b, s_ = pic.bbox, sub.bbox
            pic.bbox = [min(b[0], s_[0]), min(b[1], s_[1]), max(b[2], s_[2]), max(b[3], s_[3])]


def classic_shot(pic, spirit, m=I, lime_at=(186, 58, 18)):
    sp = XARRUP_SPIRITS[spirit]
    pic.shape(CL_SIL, sp.get("glass", LCYAN), m=m)
    pic.shape(CL_TOP, WHITE, m=m)
    pic.shape(CL_HOLE, WHITE, m=m)
    pic.shape(CL_DRINK, sp["liquid"], m=m)
    pic.path(CL_SURF, m=m)
    pic.path(CL_CAVITY, m=m)
    pic.path(CL_SHINE, sw=6, m=m, color=WHITE)
    if sp.get("bubbles"):
        bubble_m(pic, 154, 156, 4, m)
        bubble_m(pic, 86, 154, 3.5, m)
    if sp.get("ice"):
        pic.path(cube(152, 104, 28, 14), fill=WHITE, m=m)
    if sp.get("frost"):
        pic.shape(CL_FROST, LCYAN, m=m)
        pic.path(CL_FROST_EDGE, sw=5, m=m)
    pic.path(CL_RIM, m=m)
    pic.path(CL_SIL, sw=MAIN, m=m)
    if sp.get("peel"):
        peel(pic, ((168, 132), (174, 100), (188, 64), (204, 48)), m)
    if sp.get("lime"):
        lime_on_rim(pic, lime_at[0], lime_at[1], 30, lime_at[2], m)
    if sp.get("sprig"):
        sprig(pic, (84, 122), (72, 64), 19, m)
    eyes(pic, 120, 130)


def shot(spirit):
    def draw():
        pic = Pic(T(0, -6))
        classic_shot(pic, spirit)
        return pic
    return draw


# ---------------------------------------------------------------- highball
HB_SIL = ("M66 40 C68 90 70 152 72 198 C73 212 96 216 120 216 C144 216 167 212 168 198 "
          "C170 152 172 90 174 40 C140 35 100 35 66 40 Z")
HB_BASE = "M71.5 186 C92 193 148 193 168.5 186 L168 198 C167 212 144 216 120 216 C96 216 73 212 72 198 Z"
HB_DRINK = "M67.4 76 L71.5 186 C92 193 148 193 168.5 186 L172.6 76 C150 84 90 84 67.4 76 Z"
HB_SURF = "M67.4 76 C90 84 150 84 172.6 76"
HB_BASELINE = "M71.5 186 C92 193 148 193 168.5 186"
HB_RIM = "M66.5 44 C95 50.5 145 50.5 173.5 44"


def highball(pic, drink, m=None, ice=((98, 84, 34, -12), (142, 90, 32, 16)), bubbles=(), straw=None,
             eye_at=(120, 134)):
    pic.shape(HB_SIL, WHITE, m=m)
    pic.shape(HB_BASE, LCYAN, m=m)
    pic.shape(HB_DRINK, drink, m=m)
    pic.path(HB_SURF, m=m)
    pic.path(HB_BASELINE, m=m)
    if straw:
        pic.path(straw, sw=22, m=m)
        pic.path(straw, sw=10, m=m, color=RED)
    for (x, y, s, r) in ice:
        pic.path(cube(x, y, s, r), fill=WHITE, m=m)
    for (x, y, r) in bubbles:
        pic.path(blob(x, y, r, r * 0.95, rot=20), fill=WHITE, sw=4, m=m)
    pic.path(HB_RIM, m=m)
    pic.path(HB_SIL, sw=MAIN, m=m)
    ex, ey = ap(m, eye_at) if m else eye_at
    eyes(pic, ex, ey)


def combinat():
    pic = Pic(T(0, -4))
    highball(pic, ORANGE)
    return pic


def combinat_cola():
    pic = Pic()
    straw = "M152 160 C155 120 158 80 160 48 C161 36 167 29 182 28"
    highball(pic, BROWN, straw=straw, eye_at=(113, 136))
    return pic


def lime_wedge(pic, cx, cy, r, rot, rind=GREEN, flesh=PALE):
    """A lime wedge seen side on: a half wheel, green rind, pale flesh, three segment lines. Recoloured, an orange's."""
    m = chain(R(rot), T(cx, cy))
    outer = [("M", [(-r, 0)]),
             ("C", [(-r, r * 1.1), (r, r * 1.1), (r, 0)]),
             ("C", [(r * 0.5, -r * 0.08), (-r * 0.5, -r * 0.08), (-r, 0)]),
             ("Z", [])]
    k = 0.7
    inner = [("M", [(-r * k, r * 0.04)]),
             ("C", [(-r * k, r * 0.78), (r * k, r * 0.78), (r * k, r * 0.04)]),
             ("C", [(r * 0.4, -r * 0.02), (-r * 0.4, -r * 0.02), (-r * k, r * 0.04)]),
             ("Z", [])]
    pic.path(tp(outer, m), fill=rind)
    pic.shape(tp(inner, m), flesh)
    for a in (125, 90, 55):
        u = (math.cos(math.radians(a)), math.sin(math.radians(a)))
        p0 = ap(m, (0, r * 0.02))
        p1 = ap(m, (u[0] * r * 0.62, u[1] * r * 0.62))
        pic.path(wline(p0, p1, bow=0.4), sw=4)


def combination_rom_coca_cola():
    """The roncola: the cola highball with its straw, and a lime wedge on the rim."""
    pic = Pic(T(4, 0))
    straw = "M152 160 C155 120 158 80 160 48 C161 36 167 29 182 28"
    highball(pic, BROWN, straw=straw, eye_at=(113, 136))
    lime_wedge(pic, 72, 46, 30, -22)
    return pic


def highball_and_can(drink, can_body, can_deco, ice=((98, 84, 32, -12), (142, 90, 30, 16)), bubbles=(),
                     inside=None, eye_at=(120, 134)):
    """A highball with the mixer's can at its side, as the cubata Red Bull (option-combinat-red-bull)."""
    pic = Pic(T(5, -8))
    mg = chain(S(0.92), T(-30.7, 17.3))
    highball(pic, drink, m=mg, ice=ice, bubbles=bubbles, eye_at=eye_at)
    if inside is not None:
        inside(pic, mg)
    mc = chain(S(0.52, 0.68, 120, 216), R(-10, 120, 216), T(56, -6))
    can(pic, can_body, can_deco, m=mc, eye_s=0.72, eye_rot=-10, rim=False)
    o = (174, 88)
    for a in (-95, -55, -15):
        u = (math.cos(math.radians(a)), math.sin(math.radians(a)))
        pic.path(wline((o[0] + 18 * u[0], o[1] + 18 * u[1]), (o[0] + 29 * u[0], o[1] + 29 * u[1]), bow=0.5), sw=6)
    return pic


def combination_whisky_coca_cola():
    return highball_and_can(BROWN, RED, coca_cola_deco(WHITE, WHITE, text=False))


def combination_vodka_fanta_llimona():
    return highball_and_can(PALE, GOLD, fanta_deco(text=False),
                            bubbles=((92, 172, 4.5), (148, 160, 3.5), (150, 124, 3)))


def combination_vodka_red_bull():
    return highball_and_can(GOLD, RB_BLUE, red_bull_deco(text=False),
                            bubbles=((90, 170, 4.5), (150, 164, 3.5)))


SHOT_SIL = ("M54 56 C60 100 66 150 72 194 C74 210 98 214 120 214 C142 214 166 210 168 194 "
            "C174 150 180 100 186 56 C152 48 88 48 54 56 Z")


def jager_shot_inside(pic, mg):
    """
    The Jägerbomb's shot, dropped in: the xarrups' squat glass, small and tilted, all green (Jäger's glass, under the
    drink), with the cavity line for its thick base. The Jäger xarrup's dark drink here read as a dark blob at card size.
    """
    ms = chain(T(-120, -137), S(0.3), R(-14), T(100, 160), mg)
    pic.path(CL_SIL, fill=GREEN, sw=6, m=ms)
    pic.path(CL_CAVITY, sw=4, m=ms)
    pic.path(CL_RIM, sw=5, m=ms)


def combination_jager_red_bull():
    return highball_and_can(BROWN, RB_BLUE, red_bull_deco(text=False), ice=((140, 86, 30, 16),),
                            inside=jager_shot_inside, eye_at=(112, 118))


# ---------------------------------------------------------------- spirit bottles
def bottle(pic, body, fill, cap, cap_fill, label=None, label_fill=SNOW, eye_at=(120, 150), eye_s=0.9,
           extra=None):
    pic.path(cap, fill=cap_fill, sw=MAIN)
    pic.shape(body, fill)
    if extra is not None:
        extra(pic)
    if label is not None:
        pic.path(label, fill=label_fill)
    pic.path(body, sw=MAIN)
    eyes(pic, eye_at[0], eye_at[1], s=eye_s)


def bottle_ginebra():
    """Gin: a tall bottle with square shoulders, light-cyan glass."""
    pic = Pic()
    body = ("M108 46 C108 56 108 64 107 72 C96 74 72 74 69 86 C66 120 67 170 68 204 C69 214 80 217 120 217 "
            "C160 217 171 214 172 204 C173 170 174 120 171 86 C168 74 144 74 133 72 C132 64 132 56 132 46 Z")
    cap = "M104 24 C112 21 128 21 136 24 C137 32 137 40 136 48 C128 50 112 50 104 48 C103 40 103 32 104 24 Z"
    label = rpoly([(84, 128), (156, 128), (156, 190), (84, 190)], r=10, bow=1.5)
    bottle(pic, body, LCYAN, cap, RED, label, SNOW, eye_at=(120, 158))
    pic.path("M76 96 C78 120 78 150 77 176", sw=6, color=WHITE)
    return pic


def bottle_rom():
    """Rum: round shoulders, amber-brown, a pale label."""
    pic = Pic(S(0.98, 0.98, 120, 120))
    body = ("M109 42 C109 54 108 64 106 74 C90 82 66 98 65 126 C64 158 66 186 67 204 C68 214 82 217 120 217 "
            "C158 217 172 214 173 204 C174 186 176 158 175 126 C174 98 150 82 134 74 C132 64 131 54 131 42 Z")
    cap = "M105 22 C113 19 127 19 135 22 C136 30 136 38 135 45 C127 47 113 47 105 45 C104 38 104 30 105 22 Z"
    label = rpoly([(80, 136), (160, 136), (160, 192), (80, 192)], r=12, bow=1.5)
    bottle(pic, body, BROWN, cap, DARK, label, PALE, eye_at=(120, 164))
    return pic


def bottle_vodka():
    """Vodka: slim and tall, frosty white, a light-cyan frost band."""
    pic = Pic(S(0.98, 0.98, 120, 120))
    body = ("M110 38 C110 50 109 60 108 68 C95 74 84 84 84 102 C83 140 84 180 85 206 C86 215 99 218 120 218 "
            "C141 218 154 215 155 206 C156 180 157 140 156 102 C156 84 145 74 132 68 C131 60 130 50 130 38 Z")
    cap = "M106 22 C113 19 127 19 134 22 C135 28 135 34 134 40 C127 42 113 42 106 40 C105 34 105 28 106 22 Z"

    def frost(pic):
        pic.shape("M84.5 122 C96 128 104 116 120 124 C136 132 144 118 156.5 124 L156.8 176 "
                  "C144 182 96 182 84.7 176 Z", LCYAN)
        pic.path("M84.5 122 C96 128 104 116 120 124 C136 132 144 118 156.5 124", sw=5)
        pic.path("M84.7 176 C96 182 144 182 156.8 176", sw=5)
    bottle(pic, body, WHITE, cap, GREY, None, eye_at=(120, 150), eye_s=0.8, extra=frost)
    return pic


def bottle_jager():
    """Jäger: a broad-shouldered green bottle with an orange label and the name in our hand."""
    pic = Pic()
    body = ("M108 60 C108 68 108 76 107 84 C88 88 62 90 57 102 C53 132 54 180 56 204 C57 214 72 217 120 217 "
            "C168 217 183 214 184 204 C186 180 187 132 183 102 C178 90 152 88 133 84 C132 76 132 68 132 60 Z")
    cap = "M103 38 C112 35 128 35 137 38 C138 46 138 54 137 62 C128 64 112 64 103 62 C102 54 102 46 103 38 Z"
    label = rpoly([(74, 150), (166, 150), (162, 202), (78, 202)], r=10, bow=1.5)

    def name(pic):
        word(pic, "Jäger", 120, 188, 17, INK, sw=4.6)
    bottle(pic, body, GREEN, cap, DARK, label, ORANGE, eye_at=(120, 122), eye_s=0.9)
    name(pic)
    return pic


def bottle_whisky():
    """Whisky: a squat square bottle, amber, with a cork."""
    pic = Pic(T(0, -2))
    body = ("M104 84 C104 92 104 100 103 106 C82 108 58 106 55 120 C52 150 53 184 55 204 C56 214 72 218 120 218 "
            "C168 218 184 214 185 204 C187 184 188 150 185 120 C182 106 158 108 137 106 C136 100 136 92 136 84 Z")
    cap = ("M96 62 C104 54 136 54 144 62 C147 70 146 78 140 82 C130 86 110 86 100 82 C94 78 93 70 96 62 Z")
    label = rpoly([(78, 140), (162, 140), (162, 198), (78, 198)], r=8, bow=1.2)
    bottle(pic, body, ORANGE, cap, BROWN, label, PALE, eye_at=(120, 168))
    return pic


def bottle_ratafia():
    """Ratafia: a round-bellied bottle as the farmhouses keep it, mahogany, corked, a green walnut at its foot."""
    pic = Pic(T(-12, 0))
    body = ("M108 50 C108 62 108 76 106 88 C84 96 60 120 60 154 C60 184 64 206 76 212 C90 218 150 218 164 212 "
            "C176 206 180 184 180 154 C180 120 156 96 134 88 C132 76 132 62 132 50 Z")
    cork = "M105 26 C112 23 128 23 135 26 C136 34 136 44 135 52 C128 54 112 54 105 52 C104 44 104 34 105 26 Z"
    label = blob(120, 166, 40, 28, 0, (0.02, -0.03, 0.03, 0.01))
    bottle(pic, body, RATAFIA, cork, PALE, label, SNOW, eye_at=(120, 166))
    green_walnut(pic, 186, 192, 24, -8)
    return pic


def combinat_tonica():
    pic = Pic()
    highball(pic, LCYAN, ice=((98, 84, 34, -12),),
             bubbles=((150, 108, 4.5), (90, 172, 4), (150, 166, 3.5), (132, 98, 3.5)))
    lemon_wheel(pic, 168, 48, 24)
    return pic


def combinat_llimona():
    pic = Pic(T(0, -4))
    highball(pic, GOLD, bubbles=((92, 170, 4.5), (150, 160, 3.5), (156, 120, 3)))
    return pic


def combinat_red_bull():
    pic = Pic(T(5, -8))
    mg = chain(S(0.92), T(-30.7, 17.3))
    highball(pic, ORANGE, m=mg, ice=((98, 84, 32, -12), (142, 90, 30, 16)))
    mc = chain(S(0.52, 0.68, 120, 216), R(-10, 120, 216), T(56, -6))

    def deco(p, m):
        p.shape(CAN_RIGHT_HALF, GREY, m=m)
    can(pic, DARK, deco, m=mc, eye_s=0.72, eye_rot=-10, rim=False)
    o = (174, 88)
    for a in (-95, -55, -15):
        u = (math.cos(math.radians(a)), math.sin(math.radians(a)))
        pic.path(wline((o[0] + 18 * u[0], o[1] + 18 * u[1]), (o[0] + 29 * u[0], o[1] + 29 * u[1]), bow=0.5), sw=6)
    return pic


# ---------------------------------------------------------------- balloon (gin tonic)
def combination_gin_tonica():
    pic = Pic()
    pic.path("M112 160 C113 175 112 188 111.5 200 L128.5 200 C128 188 127 175 128 160 Z", fill=LCYAN, sw=MAIN)
    pic.path("M76 207 C76 198 100 196 120 196 C142 196 164 198 164 207 C164 216 142 218 120 218 "
             "C98 218 76 216 76 207 Z", fill=LCYAN, sw=MAIN)
    bowl = ("M64 26 C40 44 26 72 28 102 C30 140 70 168 120 168 C170 168 210 140 212 102 "
            "C214 72 200 44 176 26 C140 20 100 20 64 26 Z")
    pic.shape(bowl, WHITE)
    pic.shape("M32 70 C28.71 80.07 27.26 90.9 28 102 C30 140 70 168 120 168 C170 168 210 140 212 102 "
              "C212.74 90.9 211.29 80.07 208 70 C170 80 70 80 32 70 Z", LCYAN)
    pic.path("M32 70 C70 80 170 80 208 70")
    peel = "M140 98 C162 92 178 104 168 118 C160 128 154 138 172 144"
    pic.path(peel, sw=19)
    pic.path(peel, sw=9, color=GOLD)
    for (x, y, s, r) in ((80, 74, 36, -14), (124, 68, 38, 8), (166, 78, 34, 22)):
        pic.path(cube(x, y, s, r), fill=WHITE)
    bubble(pic, 60, 132, 4.5)
    bubble(pic, 146, 150, 4)
    bubble(pic, 186, 112, 3.5)
    pic.path("M66 29 C100 37 140 37 174 29")
    pic.path(bowl, sw=MAIN)
    eyes(pic, 96, 118)
    return pic


# ---------------------------------------------------------------- crisps bag
def bag_patates():
    pic = Pic()
    top = ("M58 62 C57 50 56 40 58 30 C61 18 80 18 83 30 C86 18 105 18 108 30 C111 18 130 18 133 30 "
           "C136 18 155 18 158 30 C161 18 180 18 183 30 C184 40 184 50 182 62")
    bottom = ("M183 210 C180 222 161 222 158 210 C155 222 136 222 133 210 C130 222 111 222 108 210 "
              "C105 222 86 222 83 210 C80 222 61 222 58 210")
    sil = (top + " C200 70 208 96 207 122 C206 150 198 172 182 182 C184 192 184 202 "
           + bottom[1:] + " C56 202 56 192 58 182 C42 172 33 150 33 122 "
           "C32 96 40 70 58 62 Z")
    pic.shape(sil, ORANGE)
    pic.shape(top + " C150 66 90 66 58 62 Z", GOLD)
    pic.shape("M58 182 C90 186 150 186 182 182 C184 192 184 202 " + bottom[1:] + " C56 202 56 192 58 182 Z", GOLD)
    pic.path("M58 62 C90 66 150 66 182 62")
    pic.path("M58 182 C90 186 150 186 182 182")
    pic.path("M96 146 C98 134 120 129 136 133 C149 136 151 150 143 158 C133 167 108 167 100 160 "
             "C94 156 95 150 96 146 Z", fill=PALE)
    pic.path(sil, sw=MAIN)
    eyes(pic, 120, 100)
    return pic


def wheel_crisp(pic, cx, cy, r, hole_fill):
    """A wheel crisp: a pale rim, six spokes and a hub, with the bag showing through."""
    pic.path(blob(cx, cy, r, r * 0.96, 10), fill=PALE, sw=6)
    pic.path(blob(cx, cy, r * 0.64, r * 0.62, 10), fill=hole_fill, sw=4.5)
    for a in (0, 60, 120):
        u = (math.cos(math.radians(a)), math.sin(math.radians(a)))
        p0 = (cx - u[0] * r * 0.66, cy - u[1] * r * 0.66)
        p1 = (cx + u[0] * r * 0.66, cy + u[1] * r * 0.66)
        pic.path(wline(p0, p1, bow=0.3), sw=11)
        pic.path(wline(p0, p1, bow=0.3), sw=5, color=PALE)
    pic.path(blob(cx, cy, r * 0.2, r * 0.19, 0), fill=PALE, sw=4)


def bag_ruedas():
    pic = Pic()
    top = ("M58 62 C57 50 56 40 58 30 C61 18 80 18 83 30 C86 18 105 18 108 30 C111 18 130 18 133 30 "
           "C136 18 155 18 158 30 C161 18 180 18 183 30 C184 40 184 50 182 62")
    bottom = ("M183 210 C180 222 161 222 158 210 C155 222 136 222 133 210 C130 222 111 222 108 210 "
              "C105 222 86 222 83 210 C80 222 61 222 58 210")
    sil = (top + " C200 70 208 96 207 122 C206 150 198 172 182 182 C184 192 184 202 "
           + bottom[1:] + " C56 202 56 192 58 182 C42 172 33 150 33 122 "
           "C32 96 40 70 58 62 Z")
    pic.shape(sil, RED)
    pic.shape(top + " C150 66 90 66 58 62 Z", GOLD)
    pic.shape("M58 182 C90 186 150 186 182 182 C184 192 184 202 " + bottom[1:] + " C56 202 56 192 58 182 Z", GOLD)
    pic.path("M58 62 C90 66 150 66 182 62")
    pic.path("M58 182 C90 186 150 186 182 182")
    wheel_crisp(pic, 120, 146, 27, RED)
    pic.path(sil, sw=MAIN)
    eyes(pic, 120, 100)
    return pic


# ---------------------------------------------------------------- bowl of nuts
def almond(cx, cy, L, W, rot):
    p = [("M", [(0.5 * L, 0)]),
         ("C", [(0.1 * L, 0.62 * W), (-0.5 * L, 0.62 * W), (-0.5 * L, 0)]),
         ("C", [(-0.5 * L, -0.62 * W), (0.1 * L, -0.62 * W), (0.5 * L, 0)]),
         ("Z", [])]
    return tp(p, chain(R(rot), T(cx, cy)))


def peanut(cx, cy, r, rot):
    p = [("M", [(2 * r, 0)]),
         ("C", [(2 * r, 0.55 * r), (1.55 * r, r), (r, r)]),
         ("C", [(0.6 * r, r), (0.25 * r, 0.62 * r), (0, 0.62 * r)]),
         ("C", [(-0.25 * r, 0.62 * r), (-0.6 * r, 1.05 * r), (-r, 1.05 * r)]),
         ("C", [(-1.58 * r, 1.05 * r), (-2.05 * r, 0.58 * r), (-2.05 * r, 0)]),
         ("C", [(-2.05 * r, -0.58 * r), (-1.58 * r, -1.05 * r), (-r, -1.05 * r)]),
         ("C", [(-0.6 * r, -1.05 * r), (-0.25 * r, -0.62 * r), (0, -0.62 * r)]),
         ("C", [(0.25 * r, -0.62 * r), (0.6 * r, -r), (r, -r)]),
         ("C", [(1.55 * r, -r), (2 * r, -0.55 * r), (2 * r, 0)]),
         ("Z", [])]
    return tp(p, chain(R(rot), T(cx, cy)))


def cashew(cx, cy, r, rot):
    p = [("M", [(-r, 0.2 * r)]),
         ("C", [(-1.1 * r, -0.9 * r), (1.1 * r, -0.9 * r), (r, 0.2 * r)]),
         ("C", [(0.95 * r, 0.75 * r), (0.45 * r, 0.8 * r), (0.4 * r, 0.35 * r)]),
         ("C", [(0.35 * r, -0.15 * r), (-0.35 * r, -0.15 * r), (-0.4 * r, 0.35 * r)]),
         ("C", [(-0.45 * r, 0.8 * r), (-0.95 * r, 0.75 * r), (-r, 0.2 * r)]),
         ("Z", [])]
    return tp(p, chain(R(rot), T(cx, cy)))


def bowl_fruits_secs():
    pic = Pic()
    kiko_w = (0.14, -0.08, 0.02, 0.1)
    nuts = [
        (blob(102, 60, 17, 15, 20, kiko_w), GOLD),
        (cashew(142, 60, 17, 15), SNOW),
        (peanut(68, 88, 11, 25), PALE),
        (almond(118, 86, 46, 26, -8), BROWN),
        (blob(166, 84, 17, 16, 0, (0.03, 0.05, -0.02, 0.06)), ORANGE),
        (almond(44, 110, 44, 26, 30), BROWN),
        (cashew(90, 112, 17, -10), SNOW),
        (blob(138, 110, 16, 14, -15, kiko_w), GOLD),
        (peanut(186, 106, 11, -30), PALE),
    ]
    for p, c in nuts:
        pic.path(p, fill=c)
    pic.path("M86 190 C86 204 94 214 120 214 C146 214 154 204 154 190 Z", fill=PURPLE, sw=MAIN)
    pic.path("M22 114 C22 152 62 196 120 196 C178 196 218 152 218 114 C170 127 70 127 22 114 Z",
             fill=PURPLE, sw=MAIN)
    eyes(pic, 120, 156)
    return pic


# ---------------------------------------------------------------- popcorn box
def box_crispetes():
    pic = Pic()
    behind = [(100, 44), (138, 40), (66, 68), (104, 64), (142, 62), (176, 70),
              (52, 92), (88, 88), (124, 86), (160, 88), (190, 94)]
    for i, (x, y) in enumerate(behind):
        pic.path(puff(x, y, 15, n=5, rot=i * 23), fill=SNOW)
        if i % 2 == 0:
            pic.shape(blob(x + 3, y + 3, 5, 4, i * 30), PALE)
    sil = ("M52 96 C58 140 64 180 70 206 C72 214 96 216 120 216 C144 216 168 214 170 206 "
           "C176 180 182 140 188 96 C150 102 90 102 52 96 Z")
    pic.shape(sil, RED)
    pic.shape("M79.2 98.9 L106.4 100.3 C108 140 109.5 180 110 215.8 L90 214.4 C87 180 82.5 140 79.2 98.9 Z", WHITE)
    pic.shape("M133.6 100.3 L160.8 98.9 C157.5 140 153 180 150 214.4 L130 215.8 C130.5 180 132 140 133.6 100.3 Z", WHITE)
    pic.path(sil, sw=MAIN)
    for j, (x, y) in enumerate(((70, 103), (176, 105))):
        pic.path(puff(x, y, 13, n=5, rot=40 + j * 17), fill=SNOW)
        pic.shape(blob(x + 2, y + 2, 4.5, 3.5, 20), PALE)
    eyes(pic, 120, 150)
    return pic


# ---------------------------------------------------------------- plate of palitos, fuet and cheese
def fuet_slice(pic, cx, cy, rx, ry, rot):
    """A fuet slice, tilted: white skin round a red disc with white specks of fat."""
    pic.path(blob(cx, cy, rx, ry, rot, (0.03, -0.02, 0.04, 0.0)), fill=SNOW)
    pic.shape(blob(cx + 1, cy + 1, rx * 0.74, ry * 0.7, rot, (0.05, -0.04, 0.02, 0.03)), RED)
    for dx, dy in ((-0.3, -0.15), (0.25, 0.2)):
        pic.shape(blob(cx + dx * rx, cy + dy * ry, rx * 0.12, rx * 0.1, rot), SNOW)


def plate_palitos(with_fuet=True):
    pic = Pic(T(0, -4))
    # The plate: a low side, a purple rim and a white well, seen from the front and above.
    pic.path("M24 166 C24 196 68 220 120 220 C172 220 216 196 216 166 Z", fill=PURPLE, sw=MAIN)
    pic.path(blob(120, 164, 96, 40, 0, (0.0, 0.02, 0.0, 0.0)), fill=PURPLE, sw=MAIN)
    pic.path(blob(120, 167, 74, 29, 0, (0.01, 0.03, 0.0, 0.0)), fill=SNOW)
    # A fan of thin breadsticks at the back.
    angles = (-124, -106, -88, -70)
    if not with_fuet:
        angles += (-52,)
    for a in angles:
        u = (math.cos(math.radians(a)), math.sin(math.radians(a)))
        pic.path(capsule(124 + u[0] * 60, 150 + u[1] * 60, 124, 14, a), fill=GOLD)
    if with_fuet:
        for x, y, r in ((146, 146, -14), (166, 140, -8), (186, 134, -2)):
            fuet_slice(pic, x, y, 21, 17, r)
    else:
        for x, y, s, r in ((147, 147, 30, -10), (179, 144, 30, 12), (164, 120, 29, 17)):
            pic.path(cube(x, y, s, r), fill=PALE)
    for x, y, s, r in ((62, 145, 30, -8), (92, 147, 30, 10), (76, 121, 28, -18)):
        pic.path(cube(x, y, s, r), fill=PALE)
    eyes(pic, 120, 184, s=0.9)
    return pic


# ---------------------------------------------------------------- bikini (toasted ham and cheese)
def sandwich_half(pic, m, face=False):
    """One half of a sandwich cut corner to corner, from the front: the toasted top (crust on its two outer
    sides) over the cut, which shows bread, ham, cheese and bread, with the cheese dripping."""
    top = rpoly([(-92, 2), (92, 2), (0, -100)], r=20, bow=2)
    pic.path(top, fill=ORANGE, sw=MAIN, m=m)
    pic.shape(rpoly([(-78, 4), (78, 4), (0, -84)], r=16, bow=1.5), GOLD, m=m)
    cut = "M-94 2 C-40 -1 40 5 94 2 C96 20 96 38 94 56 C40 59 -40 53 -94 56 C-96 38 -96 20 -94 2 Z"
    pic.shape(cut, GOLD, m=m)
    pic.shape("M-95 16 C-40 13 40 19 95 16 L95 30 C40 33 -40 27 -95 30 Z", PINK, m=m)
    cheese = ("M-95 30 C-40 27 40 33 95 30 L95 42 C82 43 76 45 74 52 C72 66 58 68 56 54 C54 46 40 44 20 43 "
              "C-10 42 -30 42 -40 43 C-46 44 -48 52 -48 62 C-48 74 -62 76 -64 64 C-65 52 -66 44 -95 43 Z")
    pic.path("M-95 16 C-40 13 40 19 95 16", m=m)
    pic.path(cheese, fill=PALE, m=m)
    pic.path(cut, sw=MAIN, m=m)
    pic.path(top, sw=MAIN, m=m)
    if face:
        ex, ey = ap(m, (0, -32))
        eyes(pic, ex, ey, s=0.85)


FILLINGS = {"pernil": PINK, "formatge": GOLD, "nutella": BROWN}


def sandwich_half_with(pic, m, filling, face=False):
    """One half with a single filling: ham, cheese (dripping) or chocolate spread (dripping)."""
    top = rpoly([(-92, 2), (92, 2), (0, -100)], r=20, bow=2)
    pic.path(top, fill=ORANGE, sw=MAIN, m=m)
    pic.shape(rpoly([(-78, 4), (78, 4), (0, -84)], r=16, bow=1.5), GOLD, m=m)
    cut = "M-94 2 C-40 -1 40 5 94 2 C96 20 96 38 94 56 C40 59 -40 53 -94 56 C-96 38 -96 20 -94 2 Z"
    pic.shape(cut, SNOW, m=m)
    color = FILLINGS[filling]
    if filling == "pernil":
        pic.path("M-95 16 C-40 13 40 19 95 16 L95 38 C40 41 -40 35 -95 38 Z", fill=color, m=m)
    else:
        drip = ("M-95 16 C-40 13 40 19 95 16 L95 38 C82 39 76 41 74 48 C72 66 56 68 54 50 C52 42 40 40 20 39 "
                "C-10 38 -30 38 -40 39 C-46 40 -48 50 -48 62 C-48 78 -64 80 -66 64 C-67 50 -68 40 -95 39 Z")
        pic.path(drip, fill=color, m=m)
    pic.path(cut, sw=MAIN, m=m)
    pic.path(top, sw=MAIN, m=m)
    if face:
        ex, ey = ap(m, (0, -32))
        eyes(pic, ex, ey, s=0.85)


def sandwich_variant(filling):
    def draw():
        pic = Pic(T(0, -6))
        sandwich_half_with(pic, chain(S(0.74), R(12), T(146, 100)), filling)
        sandwich_half_with(pic, chain(S(0.86), R(-6), T(108, 156)), filling, face=True)
        return pic
    return draw


def sandwich_bikini():
    pic = Pic(T(0, -6))
    sandwich_half(pic, chain(S(0.74), R(12), T(146, 100)))
    sandwich_half(pic, chain(S(0.86), R(-6), T(108, 156)), face=True)
    return pic


# ---------------------------------------------------------------- pizza
PZ_FACE = ("M88.1 52.2 C70.5 104 48 160 34.1 200.7 C31.7 207.3 34.7 210.3 41.3 207.9 "
           "C84 194 136 171 189.8 153.9 C172.6 106.7 135.3 69.4 88.1 52.2 Z")
PZ_CRUST = ("M97.7 25.9 C153.5 44.5 197.5 90.5 216.1 144.3 C218.8 151.8 192.5 161.4 189.8 153.9 "
            "C172.6 106.7 135.3 69.4 88.1 52.2 C80.6 49.5 90.2 23.2 97.7 25.9 Z")
PZ_INNER = "M189.8 153.9 C172.6 106.7 135.3 69.4 88.1 52.2"
PZ_SIL = ("M88.1 52.2 C70.5 104 48 160 34.1 200.7 C31.7 207.3 34.7 210.3 41.3 207.9 "
          "C84 194 136 171 189.8 153.9 C192.5 161.4 218.8 151.8 216.1 144.3 "
          "C197.5 90.5 153.5 44.5 97.7 25.9 C90.2 23.2 80.6 49.5 88.1 52.2 Z")
PZ_SPOTS = ((110, 92), (150, 134), (80, 170))


def pizza(toppings):
    def draw():
        pic = Pic(T(-4, 3))
        pic.shape(PZ_FACE, GOLD)
        pic.shape(PZ_CRUST, ORANGE)
        pic.path(PZ_INNER)
        toppings(pic)
        pic.path(PZ_SIL, sw=MAIN)
        eyes(pic, 102, 134)
        return pic
    return draw


def top_pepperoni(pic):
    for i, (x, y) in enumerate(PZ_SPOTS):
        pic.path(blob(x, y, 12 if i < 2 else 11, 11.5 if i < 2 else 10.5, i * 40), fill=RED)


def top_pernil(pic):
    for (x, y), s, r in zip(((108, 94), (150, 134), (80, 170)), (24, 22, 21), (-14, 18, 8)):
        pic.path(cube(x, y, s, r), fill=PINK)


def top_formatges(pic):
    spots = (((110, 93), 17, 11.5, -30, ((104, 92), (116, 95))),
             ((150, 134), 15, 10.5, 25, ((152, 134),)),
             ((80, 170), 14, 10, -25, ((78, 170),)))
    for (x, y), rx, ry, rot, holes in spots:
        pic.path(blob(x, y, rx, ry, rot, (0.08, -0.04, 0.0, 0.06)), fill=PALE)
        for hx, hy in holes:
            pic.path(blob(hx, hy, 3.2, 3, 0), fill=GOLD, sw=4)


# ---------------------------------------------------------------- bingo cards
CARD = ("M50 57 C90 55 150 56 190 56 C202 56 210 64 210 76 C211 110 209 145 210 172 "
        "C210 184 202 192 190 192 C150 193 90 191 50 192 C38 192 30 184 30 172 "
        "C29 140 31 105 30 76 C30 64 38 57 50 57 Z")
CARD_M = R(-6, 120, 124)
CELLS = [(131 + c * 28, 132 + r * 26) for r in range(2) for c in range(3)]


def card(fill, cell_fill, accent):
    def draw():
        pic = Pic(CARD_M)
        pic.path(CARD, fill=fill, sw=MAIN)
        for i, (x, y) in enumerate(CELLS):
            pic.path(cube(x, y, 22, (-3, 2, -1, 3, -2, 1)[i]), fill=cell_fill, sw=5)
            if i in (1, 3):
                pic.shape(blob(x, y, 5.5, 5.2, 10), ORANGE)
        accent(pic)
        ex, ey = ap(CARD_M, (150, 92))
        eyes(pic, ex, ey, rot=-6)
        return pic
    return draw


def accent_note(pic):
    pic.path("M75 134 C76 116 77 100 78 84", sw=8)
    pic.path(blob(63, 140, 15, 11, -22), fill=ORANGE, sw=6)
    pic.path("M77 84 C90 86 104 96 101 117 C97 108 89 103 78 102 Z", fill=ORANGE, sw=6)


def accent_star(pic):
    pic.path(star(74, 124, 31, 15), fill=WHITE)
    pic.path(wline((104, 66), (104, 84), bow=0.4), sw=5)
    pic.path(wline((95, 75), (113, 75), bow=0.4), sw=5)


# ---------------------------------------------------------------- flying bill (custom amount)
# A custom amount («Import lliure») is money with no product behind it: a banknote flying off on two little wings,
# like the money-with-wings emoji, with a € medallion beside the eyes. It isn't a catalog level, so its file has no
# prefix, like the placeholder's.
def banknote(w, h, amp, r=12.0):
    """A banknote centred on 0,0, both long edges in the same S-shaped flutter of `amp`, as if flapping."""
    W, H, a, k = w / 2, h / 2, w / 2 - r, 7.0
    L = math.hypot(a - 25, amp)
    ux, uy = (a - 25) / L, -amp / L  # the long edges' direction at the corners, so the corners meet them smoothly
    p = [("M", [(-a, -H)]),
         ("C", [(-25, -H - amp), (25, -H + amp), (a, -H)]),
         ("C", [(a + k * ux, -H + k * uy), (W, -H + r - 5), (W, -H + r)]),
         ("C", [(W + 2, -H / 3), (W - 2, H / 3), (W, H - r)]),
         ("C", [(W, H - r + 5), (a + k * ux, H + k * uy), (a, H)]),
         ("C", [(25, H + amp), (-25, H - amp), (-a, H)]),
         ("C", [(-a - k * ux, H - k * uy), (-W, H - r + 5), (-W, H - r)]),
         ("C", [(-W + 2, H / 3), (-W - 2, -H / 3), (-W, -H + r)]),
         ("C", [(-W, -H + r - 5), (-a - k * ux, -H - k * uy), (-a, -H)]),
         ("Z", [])]
    return p


# A wing rooted at 0,0 (under the bill's top edge), reaching up and to the left, three feathers along its lower edge.
WING = ("M10 0 C10 -30 -6 -52 -34 -60 C-50 -64 -60 -54 -54 -44 C-66 -42 -66 -26 -54 -24 "
        "C-62 -14 -54 0 -40 -4 C-38 6 -22 10 -10 6 C-2 8 10 6 10 0 Z")
WING_FEATHERS = ("M-54 -44 C-42 -40 -32 -34 -24 -26", "M-54 -24 C-42 -20 -32 -14 -26 -8")


def euro(pic, cx, cy, s, m):
    """The € sign: an open C and its two bars."""
    pic.path(f"M{cx + 9 * s} {cy - 11 * s} C{cx + 4 * s} {cy - 15 * s} {cx - 7 * s} {cy - 14 * s} {cx - 9 * s} "
             f"{cy - 4 * s} C{cx - 11 * s} {cy + 6 * s} {cx - 4 * s} {cy + 15 * s} {cx + 9 * s} {cy + 10 * s}",
             sw=6, m=m)
    for y in (-4, 4):
        pic.path(wline((cx - 15 * s, cy + y * s), (cx + s, cy + y * s), bow=0.4), sw=5, m=m)


def flying_bill():
    pic = Pic()
    w, h = 160, 94
    mb = chain(R(-12), T(125, 150))
    for side in (-1, 1):
        mw = chain(R(22), S(-side, 1), T(side * 32, -h / 2 + 8), mb)
        pic.path(WING, fill=WHITE, sw=MAIN, m=mw)
        for d in WING_FEATHERS:
            pic.path(d, sw=5, m=mw)
    body = banknote(w, h, 17)
    pic.shape(body, GREEN, m=mb)
    pic.path(banknote(w - 26, h - 26, 14.5, r=8), sw=5, m=mb)
    pic.path(blob(-36, 0, 21, 20, 10), fill=SNOW, sw=6, m=mb)
    euro(pic, -34, 0, 1.0, mb)
    pic.path(body, sw=MAIN, m=mb)
    eyes(pic, *ap(mb, (32, -1)), rot=-12)
    return pic


# ---------------------------------------------------------------- placeholder
def placeholder():
    pic = Pic()
    pic.path(blob(120, 124, 92, 74, -3, (0.02, -0.02, 0.03, 0.01)), fill=GREY, sw=MAIN)
    pic.path(blob(120, 120, 62, 46, -3, (0.03, -0.03, 0.02, 0.02)), fill=WHITE)
    eyes(pic, 120, 120)
    return pic


# ---------------------------------------------------------------- catalogue
FILES = {
    "product-aigua": bottle_aigua,
    "product-refresc": plain_can(CYAN),
    "variant-refresc-coca-cola": brand_can(RED, coca_cola_deco(WHITE, WHITE)),
    "variant-refresc-coca-cola-zero": brand_can(DARK, coca_cola_deco(RED, RED)),
    "variant-refresc-fanta-taronja": brand_can(ORANGE, fanta_deco()),
    "variant-refresc-fanta-llimona": brand_can(GOLD, fanta_deco()),
    "variant-refresc-nestea": can_nestea,
    "variant-refresc-aquarius": can_aquarius,
    "variant-refresc-red-bull": brand_can(RB_BLUE, red_bull_deco()),
    "product-cervesa": cup_cervesa,
    "product-clara": cup_clara,
    "product-free-damm": banded_can(GOLD, GREEN),
    "variant-birra-estrella": can_estrella,
    "variant-birra-daura": can_daura,
    "product-vi-blanc": glass_vi_blanc,
    "product-vermut": tumbler_vermut,
    "product-ratafia": glass_ratafia,
    "product-xarrup": shot("product"),
    "product-combinat": combinat,
    "option-combinat-coca-cola": combinat_cola,
    "option-combinat-tonica": can_tonica,
    "option-combinat-llimona": combinat_llimona,
    "option-combinat-red-bull": combinat_red_bull,
    "combination-combinat-gin-tonica": combination_gin_tonica,
    "combination-combinat-rom-coca-cola": combination_rom_coca_cola,
    "combination-combinat-whisky-coca-cola": combination_whisky_coca_cola,
    "combination-combinat-vodka-fanta-llimona": combination_vodka_fanta_llimona,
    "combination-combinat-vodka-red-bull": combination_vodka_red_bull,
    "combination-combinat-jager-red-bull": combination_jager_red_bull,
    "option-combinat-ginebra": bottle_ginebra,
    "option-combinat-rom": bottle_rom,
    "option-combinat-vodka": bottle_vodka,
    "option-combinat-jager": bottle_jager,
    "option-combinat-whisky": bottle_whisky,
    "option-combinat-ratafia": bottle_ratafia,
    "option-xarrup-ginebra": shot("ginebra"),
    "option-xarrup-rom": shot("rom"),
    "option-xarrup-vodka": shot("vodka"),
    "option-xarrup-jager": shot("jager"),
    "option-xarrup-whisky": shot("whisky"),
    "option-xarrup-ratafia": shot("ratafia"),
    "product-patates-xips": bag_patates,
    "variant-patates-xips-ruedas": bag_ruedas,
    "product-fruits-secs": bowl_fruits_secs,
    "product-crispetes": box_crispetes,
    "product-palitos-fuet-formatge": plate_palitos,
    "product-palitos-formatge": lambda: plate_palitos(with_fuet=False),
    "product-bikini": sandwich_bikini,
    "variant-bikini-pernil": sandwich_variant("pernil"),
    "variant-bikini-formatge": sandwich_variant("formatge"),
    "variant-bikini-nutella": sandwich_variant("nutella"),
    "product-tall-de-pizza": pizza(top_pepperoni),
    "variant-pizza-pernil-i-formatge": pizza(top_pernil),
    "variant-pizza-formatges": pizza(top_formatges),
    "product-cartro-normal": card(SNOW, SNOW, accent_note),
    "product-cartro-especial": card(GOLD, PALE, accent_star),
    "custom-amount": flying_bill,
    "placeholder": placeholder,
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for key, fn in FILES.items():
        pic = fn()
        with open(os.path.join(OUT, key + ".svg"), "w") as f:
            f.write(pic.svg())
        b = pic.bbox
        print(f"{key:34s} bbox x {b[0]:6.1f}..{b[2]:6.1f}  y {b[1]:6.1f}..{b[3]:6.1f}  "
              f"elements {len(pic.els)}")


if __name__ == "__main__":
    main()
