"""Side-view illustrations of vehicles the game has no picture of.

Drawn for this project from the real vehicles' layout (chassis, cab,
launcher) so a hover card shows something recognisable. They are
illustrations, not game art, and the app says so.
"""

from __future__ import annotations

from PIL import Image, ImageDraw, ImageFilter

W, H, K = 360, 180, 4  # output size and supersampling
GLASS = (54, 74, 88, 255)
TYRE, RIM, HUB = (30, 31, 33, 255), (70, 74, 66, 255), (110, 116, 100, 255)


def tone(rgb, k):
    return tuple(max(0, min(255, int(c * k))) for c in rgb) + (255,)


class Pen:
    def __init__(self, paint) -> None:
        self.image = Image.new("RGBA", (W * K, H * K), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.image)
        self.base, self.dark, self.deep, self.light = tone(paint, 1), tone(paint, 0.72), tone(paint, 0.5), tone(paint, 1.25)

    def poly(self, points, fill):
        self.d.polygon([(x * K, y * K) for x, y in points], fill=fill)

    def box(self, x0, y0, x1, y1, fill, r=2):
        self.d.rounded_rectangle([x0 * K, y0 * K, x1 * K, y1 * K], radius=r * K, fill=fill)

    def line(self, points, fill, width=1.0):
        self.d.line([(x * K, y * K) for x, y in points], fill=fill, width=max(1, int(width * K)), joint="curve")

    def circle(self, x, y, r, fill):
        self.d.ellipse([(x - r) * K, (y - r) * K, (x + r) * K, (y + r) * K], fill=fill)

    def arch(self, x, y, r):
        """Wheel arch cut into the body above a wheel."""
        self.d.pieslice([(x - r - 3) * K, (y - r - 3) * K, (x + r + 3) * K, (y + r + 3) * K], 180, 360, fill=self.deep)

    def wheel(self, x, y, r=14):
        self.circle(x, y, r, TYRE)
        self.circle(x, y, r * 0.86, (40, 42, 44, 255))
        self.circle(x, y, r * 0.62, RIM)
        self.circle(x, y, r * 0.42, HUB)
        self.circle(x, y, r * 0.16, RIM)

    def shadow(self, x0, x1, y):
        shade = Image.new("RGBA", self.image.size, (0, 0, 0, 0))
        ImageDraw.Draw(shade).ellipse([x0 * K, (y - 5) * K, x1 * K, (y + 5) * K], fill=(0, 0, 0, 120))
        self.image = Image.alpha_composite(shade.filter(ImageFilter.GaussianBlur(4 * K)), self.image)
        self.d = ImageDraw.Draw(self.image)

    def cab(self, x0, x1, top, bottom, nose=14):
        """A cab-over truck cab facing right: windscreen, side window, door, mirror, grille, bumper."""
        self.poly([(x0, bottom), (x0, top), (x1 - nose, top), (x1, top + nose * 1.4), (x1, bottom)], self.base)
        self.poly([(x0, top), (x1 - nose, top), (x1 - nose + 2, top + 4), (x0, top + 4)], self.light)
        self.poly([(x1 - nose - 16, top + 6), (x1 - nose + 1, top + 6), (x1 - 2, top + nose * 1.4 + 2), (x1 - nose - 16, top + nose * 1.4 + 2)], GLASS)
        self.box(x0 + 6, top + 6, x1 - nose - 22, top + nose * 1.4 + 2, GLASS, 1)
        self.line([(x0 + 3, top + 4), (x0 + 3, bottom - 4)], self.dark, 0.8)
        self.line([(x1 - nose - 19, top + 4), (x1 - nose - 19, bottom - 6)], self.dark, 0.8)
        self.box(x1 - nose - 28, top + nose * 1.4 + 7, x1 - nose - 23, top + nose * 1.4 + 9, self.deep, 1)  # handle
        self.line([(x1 - 2, top + 8), (x1 + 4, top + 6), (x1 + 4, top + 16)], self.deep, 1.2)  # mirror arm
        self.box(x1 + 2, top + 10, x1 + 6, top + 18, self.deep, 1)
        for k in range(3):  # grille
            self.line([(x1 - 1, bottom - 16 + k * 4), (x1 - 6, bottom - 16 + k * 4)], self.deep, 1)
        self.box(x1 - 4, bottom - 4, x1 + 5, bottom + 2, self.deep, 1)  # bumper
        self.circle(x1 - 1, bottom - 21, 2.2, (230, 222, 170, 255))  # headlight

    def done(self) -> Image.Image:
        return self.image.resize((W, H), Image.LANCZOS)


def bal() -> Image.Image:
    """3K60 Bal: MZKT-7930 8x8 carrying a block of eight Kh-35 containers (two rows of four)."""
    p = Pen((92, 104, 70))
    p.shadow(26, 342, 152)
    p.box(26, 116, 334, 132, p.dark, 3)  # frame and side skirt
    for x in (58, 94, 220, 256):
        p.arch(x, 138, 14)
    p.box(150, 118, 190, 130, p.deep, 2)  # fuel tank
    p.cab(270, 334, 76, 132)
    p.box(244, 86, 266, 116, p.dark, 2)  # equipment cabinet
    p.line([(246, 96), (264, 96)], p.deep, 0.8)
    # launcher block, travelling position: slightly higher at the back
    p.poly([(34, 70), (236, 80), (236, 114), (34, 110)], p.base)
    p.poly([(34, 70), (236, 80), (236, 85), (34, 76)], p.light)
    p.line([(34, 90), (236, 97)], p.dark, 1.3)  # between the two rows
    for i in range(1, 4):
        x = 34 + i * 50.5
        p.line([(x, 71 + i * 2.5), (x, 111 + i * 0.8)], p.dark, 1)
    for row in (0, 1):  # rear end caps of the containers
        p.box(28, 73 + row * 19, 36, 90 + row * 19, p.dark, 2)
    p.line([(80, 112), (92, 116)], p.deep, 2.5)
    p.line([(196, 114), (186, 116)], p.deep, 2.5)
    for x in (58, 94, 220, 256):
        p.wheel(x, 138)
    return p.done()


def rubezh() -> Image.Image:
    """4K51 Rubezh: MAZ-543 8x8 with two large P-15 missile containers and a folded radar mast."""
    p = Pen((86, 98, 64))
    p.shadow(20, 344, 154)
    p.box(22, 108, 336, 134, p.base, 4)  # long hull
    p.poly([(22, 108), (336, 108), (336, 113), (22, 113)], p.light)
    p.line([(22, 122), (336, 122)], p.dark, 1)
    for x in (54, 98, 230, 274):
        p.arch(x, 140, 15)
    for x in (120, 160, 200):  # side boxes
        p.box(x, 112, x + 30, 120, p.dark, 1)
    p.cab(290, 336, 80, 110, nose=10)
    # radar housing behind the cab, mast folded down
    p.box(254, 78, 286, 108, p.dark, 3)
    p.poly([(248, 78), (290, 78), (282, 62), (256, 62)], p.base)
    p.line([(256, 62), (282, 62)], p.light, 1.5)
    p.circle(269, 70, 4, p.deep)
    # the containers: one long ribbed tube from the side
    p.box(30, 60, 248, 100, p.base, 14)
    p.box(30, 60, 248, 69, p.light, 8)
    for x in range(54, 240, 28):
        p.line([(x, 61), (x, 99)], p.dark, 1.5)
    p.box(24, 64, 38, 96, p.dark, 6)  # rear cover
    p.box(240, 66, 252, 94, p.dark, 5)  # front cover
    p.line([(64, 100), (72, 108)], p.deep, 3)
    p.line([(212, 100), (204, 108)], p.deep, 3)
    for x in (54, 98, 230, 274):
        p.wheel(x, 140, 15)
    return p.done()


def hcds_harpoon() -> Image.Image:
    """Harpoon coastal defence: a four-canister launcher on a heavy 8x8 truck, raised to fire."""
    p = Pen((82, 90, 62))
    p.shadow(28, 340, 152)
    p.box(28, 116, 334, 132, p.dark, 3)
    for x in (60, 96, 222, 258):
        p.arch(x, 138, 14)
    p.box(150, 118, 186, 130, p.deep, 2)
    p.cab(272, 334, 76, 132)
    p.box(58, 104, 246, 116, p.dark, 2)  # launcher base
    # canister pack (two canisters seen from the side), raised about 30 degrees
    import math
    a = math.radians(-27)
    def at(u, v):  # u along the pack, v across it, from the pivot at (70, 108)
        return (70 + u * math.cos(a) - v * math.sin(a), 108 + u * math.sin(a) + v * math.cos(a))
    L = 168
    p.poly([at(0, 0), at(L, 0), at(L, -30), at(0, -30)], p.base)
    p.poly([at(0, -30), at(L, -30), at(L, -25), at(0, -25)], p.light)
    p.line([at(0, -15), at(L, -15)], p.dark, 1.3)
    for u in (42, 84, 126):  # bands around the canisters
        p.line([at(u, 0), at(u, -30)], p.dark, 1.2)
    p.poly([at(L - 2, 2), at(L + 6, 2), at(L + 6, -32), at(L - 2, -32)], p.dark)  # front covers
    p.line([(196, 114), at(110, 0)], p.deep, 3.5)  # lift ram
    for x in (60, 96, 222, 258):
        p.wheel(x, 138)
    return p.done()


DRAWINGS = {"bal": bal, "rubezh": rubezh, "hcds_harpoon": hcds_harpoon}
