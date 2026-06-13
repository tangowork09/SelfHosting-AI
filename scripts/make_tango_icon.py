#!/usr/bin/env python3
"""Generate a 'Tango' macOS app icon — a stylized tango rose on a deep
crimson->black squircle. Rendered at 4x supersample for smooth edges,
then downscaled to 1024 and emitted as a master PNG.
"""
import math
from PIL import Image, ImageDraw, ImageFilter

SS = 4                      # supersample factor
S = 1024 * SS               # working canvas size
OUT = "/Users/tango/odysseus/dist/tango_icon_1024.png"


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(len(a)))


def make_background():
    top = (138, 12, 22)     # rich crimson
    bot = (10, 9, 11)        # near-black
    bg = Image.new("RGB", (S, S), bot)
    px = bg.load()
    # vertical linear gradient
    col = [lerp(top, bot, y / (S - 1)) for y in range(S)]
    for y in range(S):
        c = col[y]
        for x in range(S):
            px[x, y] = c
    # radial glow behind the rose (centered, additive)
    glow = Image.new("L", (S, S), 0)
    gd = ImageDraw.Draw(glow)
    cx, cy = S / 2, S * 0.46
    maxr = S * 0.55
    steps = 90
    for i in range(steps, 0, -1):
        r = maxr * i / steps
        a = int(120 * (1 - i / steps) ** 1.6)
        gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=a)
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.04))
    glow_col = Image.new("RGB", (S, S), (210, 30, 45))
    bg = Image.composite(glow_col, bg, glow.point(lambda v: int(v * 0.6)))
    return bg


def make_petal(w, h, base, tip):
    """A single petal tile (w x h, RGBA): elongated, tip up, soft edges,
    vertical gradient base(bottom,dark) -> tip(top,light)."""
    pad = max(w, h)
    tile = Image.new("RGBA", (w + pad, h + pad), (0, 0, 0, 0))
    d = ImageDraw.Draw(tile)
    ox, oy = pad // 2, pad // 2
    # petal body: ellipse, slightly pointed top via overlay triangle
    d.ellipse([ox, oy + h * 0.12, ox + w, oy + h], fill=(255, 255, 255, 255))
    d.polygon([(ox + w * 0.5, oy), (ox + w * 0.08, oy + h * 0.45),
               (ox + w * 0.92, oy + h * 0.45)], fill=(255, 255, 255, 255))
    # apply vertical gradient onto the white mask
    grad = Image.new("RGB", (w + pad, h + pad), base)
    gpx = grad.load()
    for yy in range(h + pad):
        t = max(0.0, min(1.0, (yy - oy) / h))
        c = lerp(tip, base, t)          # tip(top) light, base(bottom) dark
        for xx in range(w + pad):
            gpx[xx, yy] = c
    mask = tile.split()[3]
    out = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    out.paste(grad, (0, 0), mask)
    # darken base edge for depth
    sh = Image.new("RGBA", tile.size, (0, 0, 0, 0))
    sd = ImageDraw.Draw(sh)
    sd.ellipse([ox + w * 0.1, oy + h * 0.55, ox + w * 0.9, oy + h * 1.05],
               fill=(40, 4, 10, 90))
    out = Image.alpha_composite(out, sh)
    return out


def place_ring(canvas, petal, count, radius, angle_off=0.0):
    """Composite `count` rotated copies of `petal` around canvas center,
    each pushed `radius` out from center, tip pointing outward."""
    cx, cy = S / 2, S * 0.46
    pw, ph = petal.size
    for k in range(count):
        ang = angle_off + k * 360.0 / count
        # base layer with petal sitting `radius` above center (tip up = outward)
        layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        px = int(cx - pw / 2)
        py = int(cy - radius - ph * 0.55)
        layer.alpha_composite(petal, (px, py))
        layer = layer.rotate(ang, center=(cx, cy), resample=Image.BICUBIC)
        canvas.alpha_composite(layer)


def make_rose():
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    dark = (110, 10, 22)
    mid = (177, 18, 38)
    bright = (230, 57, 70)
    # outer ring (large, darker)
    p_out = make_petal(int(S * 0.20), int(S * 0.30), dark, mid)
    place_ring(canvas, p_out, 8, S * 0.155, angle_off=0)
    # middle ring
    p_mid = make_petal(int(S * 0.16), int(S * 0.24), (150, 14, 30), bright)
    place_ring(canvas, p_mid, 7, S * 0.105, angle_off=25)
    # inner ring (small, brightest)
    p_in = make_petal(int(S * 0.11), int(S * 0.17), mid, (245, 90, 100))
    place_ring(canvas, p_in, 6, S * 0.055, angle_off=50)
    # center spiral bud
    cx, cy = S / 2, S * 0.46
    d = ImageDraw.Draw(canvas)
    for i, r in enumerate([S * 0.045, S * 0.030, S * 0.018]):
        c = lerp(mid, (60, 4, 12), i / 3)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=c + (255,))
    return canvas


def main():
    bg = make_background().convert("RGBA")
    rose = make_rose()
    art = Image.alpha_composite(bg, rose)

    # squircle mask (rounded rect, Apple ~0.2235 corner radius)
    mask = Image.new("L", (S, S), 0)
    md = ImageDraw.Draw(mask)
    inset = int(S * 0.045)          # icon content sits inset from edge
    rad = int((S - 2 * inset) * 0.2235)
    md.rounded_rectangle([inset, inset, S - inset, S - inset],
                         radius=rad, fill=255)
    # subtle inner highlight rim
    rim = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.rounded_rectangle([inset, inset, S - inset, S - inset],
                         radius=rad, outline=(255, 180, 180, 60),
                         width=int(S * 0.004))
    art = Image.alpha_composite(art, rim)

    final = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    final.paste(art, (0, 0), mask)

    final = final.resize((1024, 1024), Image.LANCZOS)
    final.save(OUT)
    print("wrote", OUT)


if __name__ == "__main__":
    main()
