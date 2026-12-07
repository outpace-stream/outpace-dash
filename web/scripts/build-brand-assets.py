#!/usr/bin/env python3
"""Generate the dashboard's logo mark, favicons and app icons from the vendored Outpace logo.

Inputs (vendored from the outpace-stream/assets repo, see the comment in each file):
  web/brand/outpace-logo.svg       the canonical transparent logo
  web/brand/outpace-icon-dark.svg  the square app icon on the dark brand background

Outputs (committed):
  web/src/assets/outpace-mark.svg  the mark cropped to its artwork, used by the Brand component
  web/public/favicon.svg           the same mark with a title, the SVG favicon
  web/public/favicon-32.png        32 px PNG favicon fallback
  web/public/apple-touch-icon.png  180 px opaque icon for iOS home screens

Requires librsvg (`rsvg-convert`); the committed PNGs were rendered with rsvg-convert 2.63.4, and
other versions may antialias slightly differently. Run from anywhere:
`python3 web/scripts/build-brand-assets.py`.
"""

import re
import subprocess
from pathlib import Path

WEB = Path(__file__).resolve().parents[1]
LOGO = WEB / "brand" / "outpace-logo.svg"
ICON = WEB / "brand" / "outpace-icon-dark.svg"

# Square crop around the artwork. The mark's bounding box inside the 1254 px canvas is
# x 146..1041, y 257..998 (measured by rendering the logo and trimming); the crop centres it
# with a little room so antialiased edges are not clipped.
CROP = "133.5 167.5 920 920"


def mark_svg(title: str) -> str:
    """The logo with its background layer, title and comments removed and the viewBox cropped."""
    svg = LOGO.read_text()
    svg = re.sub(r"<!--.*?-->\s*", "", svg, flags=re.S)
    svg = re.sub(r'<g id="background".*?</g>\s*', "", svg, flags=re.S)
    svg = re.sub(r"<title.*?</title>\s*|<desc.*?</desc>\s*", "", svg, flags=re.S)
    svg = svg.replace('viewBox="0 0 1254 1254"', f'viewBox="{CROP}"', 1)
    svg = re.sub(r'\s(role|aria-labelledby)="[^"]*"', "", svg)
    if f'viewBox="{CROP}"' not in svg:
        raise SystemExit("unexpected viewBox in web/brand/outpace-logo.svg; re-measure and update CROP")
    # A title keeps Biome's SVG accessibility lint happy; the Brand component hides the mark anyway.
    svg = re.sub(r"(<svg[^>]*>)", rf"\1<title>{title}</title>", svg, count=1)
    # Collapse whitespace: the file ships inside the JS bundle and the favicon request.
    svg = re.sub(r"\s+", " ", svg)
    svg = re.sub(r">\s+<", "><", svg).strip()
    return svg + "\n"


def render_png(svg: bytes, size: int) -> bytes:
    return subprocess.run(
        ["rsvg-convert", "--format", "png", "--width", str(size), "--height", str(size)],
        input=svg,
        capture_output=True,
        check=True,
    ).stdout


def main() -> None:
    mark = mark_svg("Outpace")
    favicon = mark_svg("Outpace Dashboard")
    outputs = {
        WEB / "src" / "assets" / "outpace-mark.svg": mark.encode(),
        WEB / "public" / "favicon.svg": favicon.encode(),
        WEB / "public" / "favicon-32.png": render_png(favicon.encode(), 32),
        WEB / "public" / "apple-touch-icon.png": render_png(ICON.read_bytes(), 180),
    }
    # Render everything before writing, so a renderer error cannot leave a partial set.
    for path, data in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        print(f"wrote {path.relative_to(WEB.parent)}")


if __name__ == "__main__":
    main()
