#!/usr/bin/env python3
"""Builds the base map of the marine weather screen: coastlines around Algeria, as small JSON.

Runs ON THE SERVER (it has internet; the result is served by Caddy at https://api.marsadz.app/geo/coast.json,
so the map never calls a service abroad). Source: Natural Earth 10 m land polygons (public domain).
Usage:  python3 build-coast.py /srv/marsa-geo/coast.json
"""
import json, sys, urllib.request

SRC = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_land.geojson"
BOX = (-3.0, 34.3, 9.6, 39.2)  # lon min, lat min, lon max, lat max (a bit wider than the sea area)
TOL = 0.004                    # simplification, degrees (~400 m)

def clip(ring, box):
    """Sutherland-Hodgman clip of a closed ring to an axis-aligned box."""
    x0, y0, x1, y1 = box
    edges = [(lambda p: p[0] >= x0, lambda a, b: (x0, a[1] + (b[1]-a[1]) * (x0-a[0]) / (b[0]-a[0]))),
             (lambda p: p[0] <= x1, lambda a, b: (x1, a[1] + (b[1]-a[1]) * (x1-a[0]) / (b[0]-a[0]))),
             (lambda p: p[1] >= y0, lambda a, b: (a[0] + (b[0]-a[0]) * (y0-a[1]) / (b[1]-a[1]), y0)),
             (lambda p: p[1] <= y1, lambda a, b: (a[0] + (b[0]-a[0]) * (y1-a[1]) / (b[1]-a[1]), y1))]
    out = ring
    for inside, cut in edges:
        src, out = out, []
        if not src:
            break
        prev = src[-1]
        for cur in src:
            if inside(cur):
                if not inside(prev):
                    out.append(cut(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(cut(prev, cur))
            prev = cur
    return out

def simplify(pts, tol):
    """Douglas-Peucker, iterative."""
    if len(pts) < 4:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        n = (dx * dx + dy * dy) ** 0.5
        best, idx = 0, None
        for i in range(a + 1, b):
            px, py = pts[i]
            # closed rings start and end on the same point: measure from that point instead
            d = (abs(dy * px - dx * py + bx * ay - by * ax) / n) if n > 1e-12 else ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
            if d > best:
                best, idx = d, i
        if idx is not None and best > tol:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]

def main(out_path):
    with urllib.request.urlopen(SRC, timeout=120) as r:
        geo = json.load(r)
    rings = []
    for f in geo["features"]:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        for poly in polys:
            outer = poly[0]
            xs = [p[0] for p in outer]; ys = [p[1] for p in outer]
            if max(xs) < BOX[0] or min(xs) > BOX[2] or max(ys) < BOX[1] or min(ys) > BOX[3]:
                continue
            c = simplify(clip([tuple(p) for p in outer], BOX), TOL)
            if len(c) >= 3:
                rings.append([[round(x, 3), round(y, 3)] for x, y in c])
    with open(out_path, "w") as f:
        json.dump({"box": BOX, "rings": rings}, f, separators=(",", ":"))
    print(f"{len(rings)} land shapes, {sum(len(r) for r in rings)} points -> {out_path}")

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "coast.json")
