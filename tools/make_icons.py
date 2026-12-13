"""Generate PWA icons for АвтоМастерская (orange gear on dark/transparent).

Run:  python tools/make_icons.py
Outputs PNGs into ./icons and an SVG favicon into ./.
Uses only Pillow. Renders at 4x and downsamples for anti-aliasing.
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(ROOT, "icons")
os.makedirs(ICONS, exist_ok=True)

# Brand colours
ACCENT = (234, 106, 18, 255)      # #ea6a12 orange
ACCENT_DEEP = (198, 83, 8, 255)   # darker orange for subtle depth
INK = (17, 19, 24, 255)           # #111318


def draw_gear(draw, cx, cy, outer_r, inner_hole_r, color, hole_color, n_teeth=12):
    """Draw a gear: ring + wedge teeth, centre punched with hole_color."""
    tooth_inner = outer_r - int(outer_r * 0.14)   # where teeth meet the ring
    half_w = (math.pi / n_teeth) * 0.52           # tooth half angular width

    def polar(r, a):
        return (cx + r * math.cos(a), cy + r * math.sin(a))

    # ring
    draw.ellipse(
        [cx - tooth_inner, cy - tooth_inner, cx + tooth_inner, cy + tooth_inner],
        fill=color,
    )
    # teeth (wedge sectors)
    for i in range(n_teeth):
        a = (2 * math.pi / n_teeth) * i
        pts = [
            polar(tooth_inner, a - half_w),
            polar(outer_r, a - half_w),
            polar(outer_r, a + half_w),
            polar(tooth_inner, a + half_w),
        ]
        draw.polygon(pts, fill=color)
    # punched centre (drawn after the ring so it clears the middle)
    draw.ellipse(
        [cx - inner_hole_r, cy - inner_hole_r, cx + inner_hole_r, cy + inner_hole_r],
        fill=hole_color,
    )


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


# 4x render then downsample
SS = 4


def hi_res_flat(size_px, rounded_px):
    big = size_px * SS
    img = Image.new("RGBA", (big, big), ACCENT)
    d = ImageDraw.Draw(img)
    cx = cy = big // 2
    outer_r = int(big * 0.34)
    hole = int(outer_r * 0.52)
    draw_gear(d, cx, cy, outer_r, hole, (255, 255, 255, 255), ACCENT)
    if rounded_px:
        img.putalpha(rounded_mask(big, rounded_px * SS))
    return img.resize((size_px, size_px), Image.LANCZOS)


# Non-maskable (rounded corners), full-bleed maskable, apple-touch
hi_res_flat(192, 40).save(os.path.join(ICONS, "icon-192.png"))
hi_res_flat(512, 108).save(os.path.join(ICONS, "icon-512.png"))
hi_res_flat(512, 0).save(os.path.join(ICONS, "icon-maskable-512.png"))
hi_res_flat(180, 0).save(os.path.join(ICONS, "apple-touch-icon.png"))

# SVG favicon (gear on orange rounded square)
svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="108" fill="#ea6a12"/>
  <g fill="#ffffff">
    <circle cx="256" cy="256" r="150"/>
"""
teeth = []
n = 12
for i in range(n):
    a = (2 * math.pi / n) * i
    a0, a1 = a - 0.1309, a + 0.1309
    p = lambda r, t: (256 + r * math.cos(t), 256 + r * math.sin(t))
    ri, ro = 150, 174
    pts = [p(ri, a0), p(ro, a0), p(ro, a1), p(ri, a1)]
    teeth.append("    <polygon points=\"%s\"/>" % " ".join("%.1f,%.1f" % (x, y) for x, y in pts))
svg += "\n".join(teeth)
svg += "\n  </g>\n  <circle cx=\"256\" cy=\"256\" r=\"78\" fill=\"#ea6a12\"/>\n</svg>\n"

with open(os.path.join(ROOT, "favicon.svg"), "w", encoding="utf-8") as f:
    f.write(svg)

print("icons written:", sorted(os.listdir(ICONS)))
print("favicon.svg written")
