#!/usr/bin/env python3
"""Compute WCAG contrast for the accent and state colour pairings in web/src/index.css.

Reads the dark (`:root`) and light (`:root[data-theme="light"]`) tokens, prints a Markdown table
and exits non-zero when a pairing misses its WCAG AA threshold (4.5:1 text, 3:1 non-text). Tints
such as `bg-primary/15` are composited over the surface they sit on. A second table reports the
CIEDE2000 difference between the accent, the states and the chart series, also under protanopia
and deuteranopia simulation (Machado et al. 2009, full severity). The normal-vision difference
gates; the simulated ones are reported so that pairs which collapse get a non-hue cue (shape,
pattern or text) wherever they appear without a label.

Usage: python3 web/scripts/check-contrast.py
"""

import math
import re
import sys
from pathlib import Path

CSS = Path(__file__).resolve().parents[1] / "src" / "index.css"

# (label, foreground, background, threshold). A colour is a token name, or "token/alpha" for a
# tint, or "token/alpha@surface" for a tint composited over a surface token.
TEXT, UI = 4.5, 3.0
PAIRS = [
    ("Primary button label", "primary-foreground", "primary", TEXT),
    ("Accent text on background", "primary", "background", TEXT),
    ("Accent text on card", "primary", "card", TEXT),
    ("Accent text on panel", "primary", "panel2", TEXT),
    ("Accent text on accent/15 tint (card)", "primary", "primary/0.15@card", TEXT),
    ("Accent text on accent/15 tint (background)", "primary", "primary/0.15@background", TEXT),
    ("Accent text on accent/10 tint (card)", "primary", "primary/0.10@card", TEXT),
    ("Active nav text on accent/20 tint (card)", "foreground", "primary/0.20@card", TEXT),
    ("Active nav text on accent/20 tint (sidebar)", "foreground", "primary/0.20@sidebar", TEXT),
    ("Muted text on sidebar", "muted-foreground", "sidebar", TEXT),
    ("Muted text on background", "muted-foreground", "background", TEXT),
    ("Active tab text on sidebar", "primary", "sidebar", TEXT),
    ("Focus ring on sidebar", "ring", "sidebar", UI),
    ("Destructive button label", "destructive-foreground", "destructive", TEXT),
    ("Bad text on card", "destructive", "card", TEXT),
    ("Bad text on bad/15 tint (card)", "destructive", "destructive/0.15@card", TEXT),
    ("Bad text on bad/10 tint (background)", "destructive", "destructive/0.10@background", TEXT),
    ("Warn text on card", "warning", "card", TEXT),
    ("Warn text on background", "warning", "background", TEXT),
    ("Warn text on warn/15 tint (card)", "warning", "warning/0.15@card", TEXT),
    ("Warn text on warn/10 tint (background)", "warning", "warning/0.10@background", TEXT),
    ("Ok text on card", "success", "card", TEXT),
    ("Ok text on background", "success", "background", TEXT),
    ("Ok text on ok/15 tint (card)", "success", "success/0.15@card", TEXT),
    ("Ok text on ok/10 tint (background)", "success", "success/0.10@background", TEXT),
    ("Low buffer fill on track", "warning", "muted", UI),
    ("Normal buffer fill on track", "muted-foreground", "muted", UI),
    ("Focus ring on background", "ring", "background", UI),
    ("Focus ring on card", "ring", "card", UI),
    ("Focus ring on panel", "ring", "panel2", UI),
    ("Primary button fill on background", "primary", "background", UI),
    ("Primary button fill on card", "primary", "card", UI),
    ("Chart series 1 / sparkline on card", "chart-1", "card", UI),
    ("Chart series 2 on card", "chart-2", "card", UI),
]
# Colour pairs that must stay distinguishable: the accent against each state, the chart series,
# and the states against each other.
DISTINCT = [
    ("primary", "warning"),
    ("primary", "destructive"),
    ("primary", "success"),
    ("chart-1", "chart-2"),
    ("success", "destructive"),
    ("success", "warning"),
    ("warning", "destructive"),
]
# Below this CIEDE2000 difference two flat colours start to read as the same hue family.
MIN_DELTA_E = 20.0

CVD = {
    "protan": [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    "deutan": [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
}


def tokens() -> dict[str, dict[str, str]]:
    css = CSS.read_text()
    blocks = {"dark": r":root\s*\{(.*?)\}", "light": r':root\[data-theme="light"\]\s*\{(.*?)\}'}
    out = {}
    for theme, pattern in blocks.items():
        body = re.search(pattern, css, re.S).group(1)
        out[theme] = dict(re.findall(r"--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;", body))
    # Light inherits any token it does not override.
    out["light"] = {**out["dark"], **out["light"]}
    return out


def rgb(hex_: str) -> list[float]:
    return [int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5)]


def to_hex(c: list[float]) -> str:
    return "#" + "".join(f"{round(max(0, min(1, v)) * 255):02x}" for v in c)


def linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def encode(c: float) -> float:
    return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def luminance(hex_: str) -> float:
    r, g, b = map(linear, rgb(hex_))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    lo, hi = sorted([luminance(a), luminance(b)])
    return (hi + 0.05) / (lo + 0.05)


def resolve(spec: str, t: dict[str, str]) -> str:
    if "/" not in spec:
        return t[spec]
    name, rest = spec.split("/")
    alpha, surface = rest.split("@")
    fg, bg, a = rgb(t[name]), rgb(t[surface]), float(alpha)
    return to_hex([a * f + (1 - a) * b for f, b in zip(fg, bg)])


def lab(hex_: str) -> tuple[float, float, float]:
    r, g, b = map(linear, rgb(hex_))
    x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047
    y = r * 0.2126 + g * 0.7152 + b * 0.0722
    z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883

    def f(v: float) -> float:
        return v ** (1 / 3) if v > 0.008856 else 7.787 * v + 16 / 116

    return 116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))


def delta_e(c1: str, c2: str) -> float:
    """CIEDE2000."""
    l1, a1, b1 = lab(c1)
    l2, a2, b2 = lab(c2)
    cb = (math.hypot(a1, b1) + math.hypot(a2, b2)) / 2
    g = 0.5 * (1 - math.sqrt(cb**7 / (cb**7 + 25**7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    c1p, c2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1 = math.degrees(math.atan2(b1, a1p)) % 360
    h2 = math.degrees(math.atan2(b2, a2p)) % 360
    dl, dc = l2 - l1, c2p - c1p
    dh = h2 - h1
    if c1p * c2p == 0:
        dh = 0
    elif dh > 180:
        dh -= 360
    elif dh < -180:
        dh += 360
    dhh = 2 * math.sqrt(c1p * c2p) * math.sin(math.radians(dh / 2))
    lb, cbp = (l1 + l2) / 2, (c1p + c2p) / 2
    if c1p * c2p == 0:
        hb = h1 + h2
    elif abs(h1 - h2) <= 180:
        hb = (h1 + h2) / 2
    else:
        hb = (h1 + h2 + 360) / 2
    t = (
        1
        - 0.17 * math.cos(math.radians(hb - 30))
        + 0.24 * math.cos(math.radians(2 * hb))
        + 0.32 * math.cos(math.radians(3 * hb + 6))
        - 0.20 * math.cos(math.radians(4 * hb - 63))
    )
    sl = 1 + 0.015 * (lb - 50) ** 2 / math.sqrt(20 + (lb - 50) ** 2)
    sc, sh = 1 + 0.045 * cbp, 1 + 0.015 * cbp * t
    rt = -2 * math.sqrt(cbp**7 / (cbp**7 + 25**7)) * math.sin(math.radians(60 * math.exp(-(((hb - 275) / 25) ** 2))))
    return math.sqrt((dl / sl) ** 2 + (dc / sc) ** 2 + (dhh / sh) ** 2 + rt * (dc / sc) * (dhh / sh))


def simulate(hex_: str, kind: str) -> str:
    c = list(map(linear, rgb(hex_)))
    m = CVD[kind]
    return to_hex([encode(max(0, min(1, sum(m[i][j] * c[j] for j in range(3))))) for i in range(3)])


def main() -> int:
    themes = tokens()
    failures = 0
    print("| Pairing | Min | Dark | Light |")
    print("| --- | --- | --- | --- |")
    for label, fg, bg, need in PAIRS:
        cells = []
        for theme in ("dark", "light"):
            t = themes[theme]
            ratio = contrast(resolve(fg, t), resolve(bg, t))
            ok = ratio >= need
            failures += not ok
            cells.append(f"{ratio:.2f}:1{'' if ok else ' FAIL'}")
        print(f"| {label} | {need:g}:1 | {cells[0]} | {cells[1]} |")
    print()
    print("| Pair | Dark ΔE (normal / protan / deutan) | Light ΔE (normal / protan / deutan) |")
    print("| --- | --- | --- |")
    for first, second in DISTINCT:
        cells = []
        for theme in ("dark", "light"):
            t = themes[theme]
            a, b = t[first], t[second]
            values = [delta_e(a, b)] + [delta_e(simulate(a, k), simulate(b, k)) for k in CVD]
            # Colour-blind simulation is reported for review; the normal-vision gap gates.
            failures += values[0] < MIN_DELTA_E
            cells.append(" / ".join(f"{v:.1f}" for v in values) + ("" if values[0] >= MIN_DELTA_E else " FAIL"))
        print(f"| {first} / {second} | {cells[0]} | {cells[1]} |")
    return int(failures > 0)


if __name__ == "__main__":
    sys.exit(main())
