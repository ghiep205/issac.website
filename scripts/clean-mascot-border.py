#!/usr/bin/env python3
"""
Clean Mascot PNG Generator (Remove White Background & Anti-Aliasing Halo)
- Removes outer white/near-white background via border flood-fill (keeps white interior highlights like eyes/shirt/text).
- Removes semi-transparent white fringe ("tràn viền trắng") touching transparent background using alpha de-matting.
- Crops tightly to content bounds and adds even transparent padding so CSS shadows/hover animations never clip.

Usage:
  python3 scripts/clean-mascot-border.py <input_image> <output_png>
"""

import sys
from collections import deque
from PIL import Image


def is_near_white(r: int, g: int, b: int, lum_min: int = 235, diff_max: int = 24) -> bool:
    lum = (r + g + b) / 3.0
    spread = max(r, g, b) - min(r, g, b)
    return lum >= lum_min and spread <= diff_max


def clean_mascot_png(input_path: str, output_path: str, padding: int = 20) -> None:
    im = Image.open(input_path).convert("RGBA")
    w, h = im.size
    px = im.load()

    # 1. Flood-fill from outer borders to clear any opaque/semi-opaque white background
    visited = [[False] * w for _ in range(h)]
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        q.append((x, 0))
        q.append((x, h - 1))
    for y in range(h):
        q.append((0, y))
        q.append((w - 1, y))

    while q:
        x, y = q.popleft()
        if x < 0 or x >= w or y < 0 or y >= h or visited[y][x]:
            continue
        visited[y][x] = True

        r, g, b, a = px[x, y]
        if a <= 15 or is_near_white(r, g, b, lum_min=230, diff_max=28):
            px[x, y] = (0, 0, 0, 0)
            q.append((x + 1, y))
            q.append((x - 1, y))
            q.append((x, y + 1))
            q.append((x, y - 1))

    # 2. De-fringe pixels bordering transparent space (eliminates white matte halo on dark backgrounds)
    edge_pass = Image.new("RGBA", (w, h))
    edge_pass.paste(im, (0, 0))
    epx = edge_pass.load()

    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 0:
                continue

            touches_transparent = False
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                nx, ny = x + dx, y + dy
                if nx < 0 or nx >= w or ny < 0 or ny >= h or px[nx, ny][3] == 0:
                    touches_transparent = True
                    break

            if not touches_transparent:
                continue

            # Drop ultra-faint white stray alpha speckles completely
            lum = (r + g + b) / 3.0
            if a < 24 and lum > 175:
                epx[x, y] = (0, 0, 0, 0)
                continue

            # Un-matte white blend for semi-transparent edge pixels: C_fg = (C - (1 - alpha) * 255) / alpha
            if 0 < a < 255:
                alpha_f = a / 255.0
                if lum > 150:
                    nr = max(0, min(255, int((r - (1.0 - alpha_f) * 255.0) / max(alpha_f, 0.15))))
                    ng = max(0, min(255, int((g - (1.0 - alpha_f) * 255.0) / max(alpha_f, 0.15))))
                    nb = max(0, min(255, int((b - (1.0 - alpha_f) * 255.0) / max(alpha_f, 0.15))))
                    epx[x, y] = (nr, ng, nb, a)

    # 3. Crop tight bounding box and add clean transparent margin
    bbox = edge_pass.getbbox()
    if bbox:
        cropped = edge_pass.crop(bbox)
    else:
        cropped = edge_pass

    cw, ch = cropped.size
    canvas = Image.new("RGBA", (cw + padding * 2, ch + padding * 2), (0, 0, 0, 0))
    canvas.paste(cropped, (padding, padding), cropped)
    canvas.save(output_path, "PNG", optimize=True)
    print(f"Saved clean mascot PNG: {output_path} ({canvas.size[0]}x{canvas.size[1]})")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python3 scripts/clean-mascot-border.py <input> <output.png>")
        sys.exit(1)
    clean_mascot_png(sys.argv[1], sys.argv[2])
