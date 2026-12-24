"""Rebuilds images/muraqib-icons.woff, the status bar glyph. Run by hand: pip install fonttools, then this file."""
from math import atan2, cos, pi, sin
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

# The shapes of images/logo.svg (286 units, y down), without the background tile.
CHEVRONS = [[(104, 84), (45, 143), (104, 202)], [(182, 84), (241, 143), (182, 202)]]
HALF_STROKE = 12
EYE = (143, 143, 39)
PUPIL = (157, 130, 11.5)


def arc(cx, cy, r, start, end, steps):
    return [(cx + r * cos(start + (end - start) * i / steps), cy + r * sin(start + (end - start) * i / steps)) for i in range(steps + 1)]


def capsule(a, b):
    """A line with round caps; capsules of one chevron overlap, which rounds the joint."""
    angle = atan2(b[1] - a[1], b[0] - a[0])
    return arc(*b, HALF_STROKE, angle - pi / 2, angle + pi / 2, 10) + arc(*a, HALF_STROKE, angle + pi / 2, angle + 3 * pi / 2, 10)


def circle(cx, cy, r):
    return arc(cx, cy, r, 0, 2 * pi, 40)[:-1]


def draw(pen, points, hole=False):
    # To font units: the 220-unit wide mark fills the em, y up.
    scaled = [(round((x - 33) * 1000 / 220), round((253 - y) * 1000 / 220)) for x, y in points]
    area = sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(scaled, scaled[1:] + scaled[:1]))
    if (area > 0) != hole:  # TrueType: outlines clockwise, holes counter-clockwise
        scaled.reverse()
    pen.moveTo(scaled[0])
    for point in scaled[1:]:
        pen.lineTo(point)
    pen.closePath()


pen = TTGlyphPen(None)
for chevron in CHEVRONS:
    for start, end in zip(chevron, chevron[1:]):
        draw(pen, capsule(start, end))
draw(pen, circle(*EYE))
draw(pen, circle(*PUPIL), hole=True)

font = FontBuilder(1000, isTTF=True)
font.setupGlyphOrder([".notdef", "logo"])
font.setupCharacterMap({0xE001: "logo"})
font.setupGlyf({".notdef": TTGlyphPen(None).glyph(), "logo": pen.glyph()})
font.setupHorizontalMetrics({".notdef": (1000, 0), "logo": (1000, 0)})
font.setupHorizontalHeader(ascent=1000, descent=0)
font.setupNameTable({"familyName": "muraqib-icons", "styleName": "Regular"})
font.setupOS2(sTypoAscender=1000, sTypoDescender=0, usWinAscent=1000, usWinDescent=0)
font.setupPost()
font.font.flavor = "woff"
font.save(Path(__file__).resolve().parent.parent / "images" / "muraqib-icons.woff")
