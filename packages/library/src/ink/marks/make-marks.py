# The marks: the arrows, ticks and keys the bundled fonts (Shantell Sans, Geist Mono) don't have,
# drawn in the same hand, so a "⇡2⇣3 ❯" or a "≈" in a screen is never set in whatever font the OS
# has. styles.css puts them first in the font stacks with a unicode-range of just these, so they
# load only when a screen uses one and never touch any other character.
#
# Each mark is a pen skeleton (a few strokes), wobbled a little with a fixed seed (the same wobble
# at every weight), then stroked with a round pen and outlined. Two widths for the two families:
# 700 units like Shantell's own arrows, 600 like Geist Mono's cells. Pen weights follow the stems
# of the faces they stand in for (Shantell 105 / 145 / 170 at 400 / 600 / 700, Geist Mono 80 / 125).
#
#   python3 -m venv /tmp/marks && /tmp/marks/bin/pip install fonttools brotli skia-pathops
#   /tmp/marks/bin/python packages/library/src/ink/marks/make-marks.py
import math
import os
import random

import pathops
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

HERE = os.path.dirname(os.path.abspath(__file__))
AXIS = 300  # the math axis: where "=" and "-" sit

# ---- skeletons: (x, y) in a 700-wide cell, y up, baseline 0, cap height 700 -----------------
# A stroke is a list of points; "smooth" strokes are drawn through their points as a curve.


def line(*pts):
    return {"pts": list(pts), "smooth": False}


def curve(*pts):
    return {"pts": list(pts), "smooth": True}


def ring(cx, cy, rx, ry=None, turn=1.06, start=0.6):
    ry = ry or rx
    n = 20
    return curve(*[(cx + rx * math.cos(start + 2 * math.pi * turn * i / n), cy + ry * math.sin(start + 2 * math.pi * turn * i / n)) for i in range(n + 1)])


def fill(*pts):
    return {"pts": list(pts), "fill": True}


def loop(*pts):
    """A closed outline (a hollow triangle, an outlined arrow): stroked as a ring, not filled."""
    return {"pts": list(pts), "smooth": False, "closed": True}


def head_right(x, y, s=165):
    return line((x - s, y + s), (x, y), (x - s, y - s))


def head_left(x, y, s=165):
    return line((x + s, y + s), (x, y), (x + s, y - s))


def head_up(x, y, s=165):
    return line((x - s, y - s), (x, y), (x + s, y - s))


def head_down(x, y, s=165):
    return line((x - s, y + s), (x, y), (x + s, y + s))


def tick():
    return [line((115, 330), (265, 60), (615, 670))]


def cross(r=230, cx=350, cy=AXIS + 30):
    return [line((cx - r, cy + r), (cx + r, cy - r)), line((cx + r, cy + r), (cx - r, cy - r))]


GLYPHS = {
    0x2192: [line((95, AXIS), (600, AXIS)), head_right(605, AXIS)],  # →
    0x2190: [line((605, AXIS), (100, AXIS)), head_left(95, AXIS)],  # ←
    0x2194: [line((95, AXIS), (605, AXIS)), head_left(95, AXIS, 140), head_right(605, AXIS, 140)],  # ↔
    0x21E1: [line((350, -5), (350, 110)), line((350, 230), (350, 360)), line((350, 480), (350, 690)), head_up(350, 700)],  # ⇡
    0x21E3: [line((350, 705), (350, 590)), line((350, 470), (350, 340)), line((350, 220), (350, 10)), head_down(350, 0)],  # ⇣
    0x21E2: [line((95, AXIS), (200, AXIS)), line((310, AXIS), (420, AXIS)), line((530, AXIS), (600, AXIS)), head_right(605, AXIS)],  # ⇢
    0x21B5: [curve((585, 640), (585, 420), (560, 335), (470, 310), (110, 310)), head_left(105, 310, 150)],  # ↵
    0x23CE: [curve((585, 640), (585, 420), (560, 335), (470, 310), (110, 310)), head_left(105, 310, 150)],  # ⏎
    0x21B3: [curve((170, 690), (170, 400), (200, 320), (290, 300), (600, 300)), head_right(605, 300, 150)],  # ↳
    0x276F: [line((205, 30), (500, AXIS + 30), (205, 600))],  # ❯ (drawn heavier below)
    0x279C: [line((100, AXIS + 10), (590, AXIS)), head_right(600, AXIS, 200)],  # ➜ (heavier)
    0x2713: tick(),  # ✓
    0x2714: tick(),  # ✔ (heavier)
    0x2717: [curve((175, 540), (300, 380), (540, 70)), curve((545, 560), (420, 420), (290, 250), (155, 90))],  # ✗
    0x2718: [curve((175, 540), (300, 380), (540, 70)), curve((545, 560), (420, 420), (290, 250), (155, 90))],  # ✘ (heavier)
    0x2715: cross(190),  # ✕
    0x2716: cross(200),  # ✖ (heavier)
    0x2248: [curve((95, 160), (200, 225), (350, 145), (500, 220), (605, 165)), curve((95, 440), (200, 505), (350, 425), (500, 500), (605, 445))],  # ≈
    0x2260: [line((100, 200), (600, 200)), line((100, 410), (600, 410)), line((460, 590), (240, 20))],  # ≠
    0x2264: [line((590, 600), (120, 400), (590, 200)), line((120, 60), (590, 60))],  # ≤
    0x2265: [line((110, 600), (580, 400), (110, 200)), line((110, 60), (580, 60))],  # ≥
    0x2318: [  # ⌘: a square whose sides run on into a loop at each corner
        line((265, 120), (265, 560)),
        line((435, 120), (435, 560)),
        line((180, 255), (520, 255)),
        line((180, 425), (520, 425)),
        ring(180, 170, 85, start=0),
        ring(520, 170, 85, start=math.pi / 2),
        ring(520, 510, 85, start=math.pi),
        ring(180, 510, 85, start=-math.pi / 2),
    ],
    0x2325: [line((95, 560), (260, 560), (445, 120), (605, 120)), line((400, 560), (605, 560))],  # ⌥
    0x2303: [line((125, 380), (350, 610), (575, 380))],  # ⌃
    0x21E7: [loop((350, 700), (605, 420), (470, 420), (470, 40), (230, 40), (230, 420), (95, 420))],  # ⇧
    0x25CF: [fill(*[(350 + 220 * math.cos(2 * math.pi * i / 32), AXIS + 30 + 220 * math.sin(2 * math.pi * i / 32)) for i in range(32)])],  # ●
    0x25CB: [ring(350, AXIS + 30, 215)],  # ○
    0x25B6: [fill((150, 590), (590, AXIS + 30), (150, 70))],  # ▶
    0x25B2: [fill((350, 640), (610, 90), (90, 90))],  # ▲
    0x26A0: [loop((350, 660), (630, 60), (70, 60)), line((350, 470), (350, 280)), line((350, 165), (350, 160))],  # ⚠
}
HEAVY = {0x276F, 0x279C, 0x2714, 0x2718, 0x2716}

# ---- hand: a slight wobble, the same at every weight --------------------------------------------


def wobble(stroke, rnd):
    pts = stroke["pts"]
    if stroke.get("fill"):
        return pts
    out = []
    for i, (x, y) in enumerate(pts):
        # a closed stroke ends where it started
        if i == len(pts) - 1 and len(pts) > 2 and pts[0] == pts[-1]:
            out.append(out[0])
            continue
        out.append((x + rnd.uniform(-7, 7), y + rnd.uniform(-7, 7)))
    if not stroke["smooth"]:
        # each straight segment bows a little, like a line drawn freehand
        bowed = [out[0]]
        for (x0, y0), (x1, y1) in zip(out, out[1:]):
            length = math.hypot(x1 - x0, y1 - y0) or 1
            bow = rnd.uniform(-0.018, 0.018) * length
            nx, ny = -(y1 - y0) / length, (x1 - x0) / length
            for t in (0.25, 0.5, 0.75):
                k = math.sin(math.pi * t)
                bowed.append((x0 + (x1 - x0) * t + nx * bow * k, y0 + (y1 - y0) * t + ny * bow * k))
            bowed.append((x1, y1))
        out = bowed
    return out


def spline(pts, steps=6):
    """Catmull-Rom through the points, as a polyline."""
    if len(pts) < 3:
        return pts
    p = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(1, len(p) - 2):
        p0, p1, p2, p3 = p[i - 1], p[i], p[i + 1], p[i + 2]
        for s in range(steps):
            t = s / steps
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3) for k in (0, 1)))
    out.append(pts[-1])
    return out


def outline(cp, pen_width, cell):
    rnd = random.Random(cp)
    sx = cell / 700
    parts = []
    for stroke in GLYPHS[cp]:
        pts = wobble(stroke, rnd)
        if stroke.get("smooth"):
            pts = spline(pts)
        pts = [(350 * sx + (x - 350) * sx, y) for x, y in pts]
        p = pathops.Path()
        p.moveTo(*pts[0])
        for q in pts[1:]:
            p.lineTo(*q)
        if stroke.get("closed"):
            p.close()
        if stroke.get("fill"):
            p.close()
            edge = pathops.Path()
            edge.addPath(p)
            edge.stroke(pen_width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
            edge.convertConicsToQuads()
            # the shape and its rounded pen edge as one: union by operation, so the way the
            # points happen to wind can't punch a hole in it
            parts.append(pathops.op(p, edge, pathops.PathOp.UNION))
        else:
            p.stroke(pen_width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
            p.convertConicsToQuads()
            parts.append(p)
    shape = pathops.Path()
    pen = shape.getPen()
    for p in parts:
        p.draw(pen)
    # one outline, overlaps merged, wound the way TrueType wants
    shape.simplify(clockwise=True)
    return shape


def build(family, style, cell, pens, ascent, descent, out):
    order = [".notdef"] + [f"uni{cp:04X}" for cp in sorted(GLYPHS)]
    glyphs, metrics = {}, {}
    glyphs[".notdef"] = TTGlyphPen(None).glyph()
    metrics[".notdef"] = (cell, 0)
    for cp in sorted(GLYPHS):
        pen = TTGlyphPen(None)
        outline(cp, pens * (1.35 if cp in HEAVY else 1), cell).draw(pen)
        g = pen.glyph()
        name = f"uni{cp:04X}"
        glyphs[name] = g
        g.recalcBounds(None)
        metrics[name] = (cell, getattr(g, "xMin", 0))
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({cp: f"uni{cp:04X}" for cp in GLYPHS})
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics(metrics)
    fb.setupHorizontalHeader(ascent=ascent, descent=-descent)
    fb.setupNameTable({"familyName": family, "styleName": style})
    fb.setupOS2(sTypoAscender=ascent, sTypoDescender=-descent, usWinAscent=ascent, usWinDescent=descent, sxHeight=500, sCapHeight=700)
    fb.setupPost()
    fb.font.flavor = "woff2"
    fb.save(os.path.join(HERE, out))
    print(out, os.path.getsize(os.path.join(HERE, out)), "bytes")


if __name__ == "__main__":
    # Shantell Sans: 700-unit arrows, its ascent and descent
    build("wat marks", "Regular", 700, 105, 1020, 320, "marks-400.woff2")
    build("wat marks", "SemiBold", 700, 145, 1020, 320, "marks-600.woff2")
    build("wat marks", "Bold", 700, 170, 1020, 320, "marks-700.woff2")
    # Geist Mono: one 600-unit cell per mark
    build("wat marks mono", "Regular", 600, 80, 1005, 295, "marks-mono-400.woff2")
    build("wat marks mono", "Bold", 600, 125, 1005, 295, "marks-mono-700.woff2")
