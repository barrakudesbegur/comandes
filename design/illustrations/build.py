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


def can_nestea():
    pic = Pic(CAN_M)

    def deco(p, m):
        p.path("M88 146 C88 168 102 182 120 182 C138 182 152 168 152 146 C132 150 108 150 88 146 Z", fill=GOLD)
        p.shape("M96.5 152 C97.5 166 106 175 120 175 C134 175 142.5 166 143.5 152 C128 155 112 155 96.5 152 Z", PALE)
        for q in ((104, 168), (120, 174), (136, 168)):
            p.path(wline((120, 153), q, bow=0.6), sw=4)
    can(pic, BROWN, deco)
    return pic


def can_aquarius():
    pic = Pic(CAN_M)

    def deco(p, m):
        p.shape("M65.5 138 C88 130 100 152 120 144 C140 136 152 156 175.3 142 L175.3 174 "
                "C145 182 95 182 65.5 174 Z", LCYAN)
        p.path("M65.5 138 C88 130 100 152 120 144 C140 136 152 156 175.3 142", sw=6)
        p.path("M65.5 174 C95 182 145 182 175.3 174", sw=6)
    can(pic, WHITE, deco)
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


# ---------------------------------------------------------------- shot glass
def glass_xarrup():
    pic = Pic(T(0, -8))
    sil = ("M54 56 C60 100 66 150 72 194 C74 210 98 214 120 214 C142 214 166 210 168 194 "
           "C174 150 180 100 186 56 C152 48 88 48 54 56 Z")
    pic.shape(sil, WHITE)
    pic.shape("M69.1 172 C90 180 150 180 170.9 172 L168 194 C166 210 142 214 120 214 C98 214 74 210 72 194 Z", LCYAN)
    pic.shape("M58.1 87 L69.1 172 C90 180 150 180 170.9 172 L181.9 87 C150 96 90 96 58.1 87 Z", PINK)
    pic.path("M58.1 87 C90 96 150 96 181.9 87")
    pic.path("M69.1 172 C90 180 150 180 170.9 172")
    pic.path("M54.5 58.5 C90 67 150 67 185.5 58.5")
    bubble(pic, 152, 154, 4)
    pic.path(sil, sw=MAIN)
    eyes(pic, 120, 130)
    return pic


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
    "variant-refresc-coca-cola": plain_can(RED),
    "variant-refresc-coca-cola-zero": banded_can(DARK, RED),
    "variant-refresc-fanta-taronja": plain_can(ORANGE),
    "variant-refresc-fanta-llimona": plain_can(GOLD),
    "variant-refresc-nestea": can_nestea,
    "variant-refresc-aquarius": can_aquarius,
    "product-cervesa": cup_cervesa,
    "product-clara": cup_clara,
    "product-free-damm": banded_can(GOLD, GREEN),
    "product-vi-blanc": glass_vi_blanc,
    "product-xarrup": glass_xarrup,
    "product-combinat": combinat,
    "option-combinat-coca-cola": combinat_cola,
    "option-combinat-tonica": combinat_tonica,
    "option-combinat-llimona": combinat_llimona,
    "option-combinat-red-bull": combinat_red_bull,
    "combination-combinat-gin-tonica": combination_gin_tonica,
    "product-patates-xips": bag_patates,
    "product-fruits-secs": bowl_fruits_secs,
    "product-crispetes": box_crispetes,
    "product-tall-de-pizza": pizza(top_pepperoni),
    "variant-pizza-pernil-i-formatge": pizza(top_pernil),
    "variant-pizza-formatges": pizza(top_formatges),
    "product-cartro-normal": card(SNOW, SNOW, accent_note),
    "product-cartro-especial": card(GOLD, PALE, accent_star),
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
