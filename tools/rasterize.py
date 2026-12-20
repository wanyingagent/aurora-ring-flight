#!/usr/bin/env python3
"""Offline backend for the Aurora Ring Flight display list.

Reads a JSON display list produced by game/src/scene.js (the exact same
primitives the browser paints on Canvas2D) and rasterises it with Pillow
at 2x supersampling. This is how the screenshots in ../screenshots are
made: rendered by the game's own scene code, no stock or AI imagery.

Usage: rasterize.py <display-list.json> <out.jpg> [width height]
"""
import glob
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

SS = 2  # supersampling factor, downscaled at the end for antialiasing


def find_font(weight):
    names = (["NotoSans-Bold.ttf", "DejaVuSans-Bold.ttf"] if weight >= 650
             else ["NotoSans-Regular.ttf", "NotoSans-Medium.ttf", "DejaVuSans.ttf"])
    for name in names:
        hits = glob.glob(f"/usr/share/fonts/**/{name}", recursive=True)
        if hits:
            return sorted(hits)[0]
    return None


FONT_PATHS = {700: find_font(700), 500: find_font(500)}
_font_cache = {}


def font(size, weight):
    key = (round(size), 700 if weight >= 650 else 500)
    if key not in _font_cache:
        path = FONT_PATHS[key[1]]
        _font_cache[key] = (ImageFont.truetype(path, key[0]) if path
                            else ImageFont.load_default())
    return _font_cache[key]


def hex_rgba(color, alpha):
    r = int(color[1:3], 16); g = int(color[3:5], 16); b = int(color[5:7], 16)
    return (r, g, b, int(max(0.0, min(1.0, alpha)) * 255))


def bbox_of(p, w, h):
    """Conservative bounding box in supersampled pixels, clamped to canvas."""
    def pt(x, y):
        return (x * SS, y * SS)
    if p["t"] in ("poly", "line"):
        xs = [q[0] for q in p["pts"]]; ys = [q[1] for q in p["pts"]]
        pad = (p.get("width", 2) + 4) * SS
        box = (min(xs) * SS - pad, min(ys) * SS - pad,
               max(xs) * SS + pad, max(ys) * SS + pad)
    elif p["t"] == "circle":
        r = p["r"] * SS + p.get("sw", 1) * SS
        box = (p["x"] * SS - r, p["y"] * SS - r, p["x"] * SS + r, p["y"] * SS + r)
    elif p["t"] == "ellipse":
        box = ((p["x"] - p["rx"]) * SS - 4, (p["y"] - p["ry"]) * SS - 4,
               (p["x"] + p["rx"]) * SS + 4, (p["y"] + p["ry"]) * SS + 4)
    elif p["t"] in ("rrect", "grad"):
        if p.get("poly"):
            xs = [q[0] for q in p["poly"]]; ys = [q[1] for q in p["poly"]]
            box = (min(xs) * SS - 4, min(ys) * SS - 4, max(xs) * SS + 4, max(ys) * SS + 4)
        else:
            pad = p.get("sw", 1) * SS + 4
            box = (p["x"] * SS - pad, p["y"] * SS - pad,
                   (p["x"] + p["w"]) * SS + pad, (p["y"] + p["h"]) * SS + pad)
    elif p["t"] == "text":
        est = len(p["s"]) * p["size"] * 0.85 + abs(p.get("spacing", 0)) * len(p["s"])
        box = ((p["x"] - est) * SS, (p["y"] - p["size"] * 1.3) * SS,
               (p["x"] + est) * SS, (p["y"] + p["size"] * 0.5) * SS)
    else:
        return None
    x0 = max(0, int(math.floor(box[0]))); y0 = max(0, int(math.floor(box[1])))
    x1 = min(w, int(math.ceil(box[2]))); y1 = min(h, int(math.ceil(box[3])))
    if x1 <= x0 or y1 <= y0:
        return None
    return (x0, y0, x1, y1)


def draw_prim(draw, p, ox, oy):
    """Draw one primitive; ox/oy is the overlay offset in supersampled px."""
    alpha = p.get("alpha", 1)
    def X(v): return v * SS - ox
    def Y(v): return v * SS - oy
    t = p["t"]
    if t == "poly":
        draw.polygon([(X(q[0]), Y(q[1])) for q in p["pts"]],
                     fill=hex_rgba(p["fill"], alpha))
    elif t == "line":
        draw.line([(X(q[0]), Y(q[1])) for q in p["pts"]],
                  fill=hex_rgba(p["color"], alpha),
                  width=max(1, round(p["width"] * SS)), joint="curve")
    elif t in ("circle", "ellipse"):
        rx = p["r"] if t == "circle" else p["rx"]
        ry = p["r"] if t == "circle" else p["ry"]
        box = [X(p["x"] - rx), Y(p["y"] - ry), X(p["x"] + rx), Y(p["y"] + ry)]
        fill = hex_rgba(p["fill"], alpha) if p.get("fill") else None
        outline = hex_rgba(p["stroke"], alpha) if p.get("stroke") else None
        draw.ellipse(box, fill=fill, outline=outline,
                     width=max(1, round(p.get("sw", 1) * SS)) if outline else 1)
    elif t == "rrect":
        box = [X(p["x"]), Y(p["y"]), X(p["x"] + p["w"]), Y(p["y"] + p["h"])]
        fill = hex_rgba(p["fill"], alpha) if p.get("fill") else None
        outline = hex_rgba(p["stroke"], alpha) if p.get("stroke") else None
        bw, bh = box[2] - box[0], box[3] - box[1]
        radius = max(0, min(p["r"] * SS, bw / 2 - 1, bh / 2 - 1))
        width = max(1, round(p.get("sw", 1) * SS)) if outline else 1
        if bw < 3 or bh < 3 or radius <= 0:
            draw.rectangle(box, fill=fill, outline=outline, width=width)
        else:
            draw.rounded_rectangle(box, radius=radius, fill=fill,
                                   outline=outline, width=width)
    elif t == "text":
        fnt = font(p["size"] * SS, p.get("weight", 700))
        spacing = p.get("spacing", 0) * SS
        widths = [draw.textlength(ch, font=fnt) for ch in p["s"]]
        total = sum(widths) + spacing * max(0, len(p["s"]) - 1)
        if p.get("align") == "left":
            x = X(p["x"])
        elif p.get("align") == "right":
            x = X(p["x"]) - total
        else:
            x = X(p["x"]) - total / 2
        y = Y(p["y"])
        fill = hex_rgba(p["color"], alpha)
        for ch, chw in zip(p["s"], widths):
            draw.text((x, y), ch, font=fnt, fill=fill, anchor="ls")
            x += chw + spacing


def gradient_image(p):
    """Build the gradient as an RGBA image sized to its rect (supersampled)."""
    w = max(1, round(p["w"] * SS)); h = max(1, round(p["h"] * SS))
    stops = [(s[0], hex_rgba(s[1], 1)) for s in p["stops"]]
    length = h if p.get("dir", "v") == "v" else w
    strip = Image.new("RGBA", (1, length) if p.get("dir", "v") == "v" else (length, 1))
    px = strip.load()
    for i in range(length):
        f = i / max(1, length - 1)
        for j in range(len(stops) - 1):
            if stops[j][0] <= f <= stops[j + 1][0] or j == len(stops) - 2:
                span = max(1e-6, stops[j + 1][0] - stops[j][0])
                t = max(0.0, min(1.0, (f - stops[j][0]) / span))
                c0, c1 = stops[j][1], stops[j + 1][1]
                col = tuple(round(c0[k] + (c1[k] - c0[k]) * t) for k in range(4))
                break
        if p.get("dir", "v") == "v":
            px[0, i] = col
        else:
            px[i, 0] = col
    return strip.resize((w, h))


def paint(display_list, width, height):
    W, H = width * SS, height * SS
    base = Image.new("RGB", (W, H), (11, 16, 48))
    for p in display_list:
        if p.get("alpha", 1) <= 0.003:
            continue
        box = bbox_of(p, W, H)
        if box is None:
            continue
        if p["t"] == "grad":
            grad = gradient_image(p)
            gx, gy = round(p["x"] * SS), round(p["y"] * SS)
            if p.get("poly") or p.get("alpha", 1) < 1:
                layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                layer.paste(grad, (gx, gy))
                if p.get("poly"):
                    mask = Image.new("L", (W, H), 0)
                    ImageDraw.Draw(mask).polygon(
                        [(q[0] * SS, q[1] * SS) for q in p["poly"]], fill=255)
                    layer.putalpha(mask)
                if p.get("alpha", 1) < 1:
                    a = layer.getchannel("A").point(
                        lambda v: int(v * p["alpha"]))
                    layer.putalpha(a)
                base = Image.alpha_composite(base.convert("RGBA"), layer).convert("RGB")
            else:
                base.paste(grad.convert("RGB"), (gx, gy))
            continue
        if p.get("alpha", 1) >= 0.999:
            draw_prim(ImageDraw.Draw(base, "RGBA"), p, 0, 0)
        else:
            overlay = Image.new("RGBA", (box[2] - box[0], box[3] - box[1]), (0, 0, 0, 0))
            draw_prim(ImageDraw.Draw(overlay), p, box[0], box[1])
            region = base.crop(box).convert("RGBA")
            region.alpha_composite(overlay)
            base.paste(region.convert("RGB"), (box[0], box[1]))
    return base.resize((width, height), Image.LANCZOS)


def main():
    src, out = sys.argv[1], sys.argv[2]
    width = int(sys.argv[3]) if len(sys.argv) > 3 else 1280
    height = int(sys.argv[4]) if len(sys.argv) > 4 else 800
    with open(src, encoding="utf-8") as fh:
        display_list = json.load(fh)
    img = paint(display_list, width, height)
    quality = 90
    while True:
        img.save(out, "JPEG", quality=quality, optimize=True)
        size = os.path.getsize(out)
        if size < 250 * 1024 or quality <= 55:
            break
        quality -= 7
    print(f"{out}: {width}x{height} {size} bytes q={quality} "
          f"from {len(display_list)} primitives")


if __name__ == "__main__":
    main()
