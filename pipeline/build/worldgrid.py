"""worldgrid.json: a coarse hex grid of the whole world, each land hex with a country and an altitude level
(roadmap geo-t100, #67).

The grid lives in Equal Earth km centred on 96°W (the world view's projection, web/js/geo/projection.js), y down:
cell (col, row) is centred at `origin` + hexgrid.center(col, row).
Equal Earth is equal-area, so every hex covers the same ground.

Altitude levels, the "terraces" (a stepped height for the 2D map now, a stepped hex mesh in 3D later):
    0 water · 1 coast · 2 plains · 3 uplands · 4 high plains · 5 highlands · 6 mountains · 7 high mountains
"""

from __future__ import annotations

import math
from collections import Counter

from ..core.geo import EqualEarth, Shape, ShapeIndex
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, write_web
from .countries import LON0, cut_lon, cut_ring

REQUIRES = ["natural_earth_world", "etopo_world"]
PRODUCES = ["worldgrid.json"]

HEX_RADIUS_KM = 75.0  # 3 × the U.S. map's 25 km
PAD_HEX = 1  # empty hexes around the world's box

# Mean land altitude (m) at which each level starts; a land hex next to water with a mean under COAST_MAX_M is 1.
COAST_MAX_M = 200
LEVEL_FLOORS = [(7, 3500), (6, 2000), (5, 1200), (4, 700), (3, 300), (2, -math.inf)]
LEVELS = [
    {"id": 0, "name": "Water", "rule": "Not on a Natural Earth 1:110m country."},
    {"id": 1, "name": "Coast", "rule": f"Land next to water, mean altitude under {COAST_MAX_M} m."},
    {"id": 2, "name": "Plains", "rule": "Mean altitude under 300 m."},
    {"id": 3, "name": "Uplands", "rule": "Mean altitude 300–700 m."},
    {"id": 4, "name": "High plains", "rule": "Mean altitude 700–1,200 m."},
    {"id": 5, "name": "Highlands", "rule": "Mean altitude 1,200–2,000 m."},
    {"id": 6, "name": "Mountains", "rule": "Mean altitude 2,000–3,500 m."},
    {"id": 7, "name": "High mountains", "rule": "Mean altitude 3,500 m or more (Tibet, the Andes' altiplano)."},
]
NOTE = (
    "A hex is land when at least 4 of its 7 sample points (the centre and 6 points halfway to its corners) fall on a "
    "Natural Earth 1:110m country, and takes the country most of those points fall on. A country too small to win a "
    "hex that way gets the hex under its label point, so every country has at least one. Altitude is the mean of the "
    "ETOPO1 samples (every 1/3°, those at or above -100 m) inside the hex; a land hex with no sample takes its land "
    "neighbours' mean."
)


def level_for(mean_m: float, coastal: bool) -> int:
    if coastal and mean_m < COAST_MAX_M:
        return 1
    for level, floor in LEVEL_FLOORS:
        if mean_m >= floor:
            return level
    return 2


def build() -> None:
    src = load_interim("natural_earth_world")
    dem = load_interim("etopo_world")
    ee = EqualEarth(LON0)

    countries = []
    shapes = []
    for c in src["countries"]:
        rings = [[ee(lon, lat) for lon, lat in r] for ring in c["rings"] for r in cut_ring(ring)]
        rings = [r for r in rings if len(r) >= 3]
        if rings:
            countries.append(c)
            shapes.append(Shape(rings))
    xs = [x for s in shapes for r in s.rings for x, _ in r]
    ys = [y for s in shapes for r in s.rings for _, y in r]
    R = HEX_RADIUS_KM
    ox = min(xs) - PAD_HEX * math.sqrt(3) * R
    oy = min(ys) - PAD_HEX * 1.5 * R
    grid = HexGrid.covering(max(xs) - ox + PAD_HEX * math.sqrt(3) * R, max(ys) - oy + PAD_HEX * 1.5 * R, R)
    index = ShapeIndex(shapes, cell_km=400.0)

    # Land and country: 7 sample points per hex.
    offsets = [(0.0, 0.0)] + [(0.5 * R * math.cos(math.radians(60 * k - 30)), 0.5 * R * math.sin(math.radians(60 * k - 30))) for k in range(6)]
    country = [-1] * grid.size
    for i in range(grid.size):
        cx, cy = grid.center(*grid.col_row(i))
        votes = Counter()
        for dx, dy in offsets:
            k = index.locate(ox + cx + dx, oy + cy + dy)
            if k >= 0:
                votes[k] += 1
        if sum(votes.values()) >= 4:
            country[i] = votes.most_common(1)[0][0]
    # Every country gets at least one hex: the one under its label point (or its first vertex).
    have = set(country)
    for k, c in enumerate(countries):
        if k in have:
            continue
        lon, lat = c["label"] if c.get("label") and c["label"][0] is not None else c["rings"][0][0]
        x, y = ee(cut_lon(lon), lat)
        i = grid.cell_at(x - ox, y - oy)
        if i >= 0:
            country[i] = k

    # Altitude: mean of the DEM samples per land hex.
    total = [0.0] * grid.size
    count = [0] * grid.size
    for lat, lon, alt in zip(dem["lat"], dem["lon"], dem["alt"]):
        x, y = ee(cut_lon(lon), lat)
        i = grid.cell_at(x - ox, y - oy)
        if i >= 0 and country[i] >= 0:
            total[i] += alt
            count[i] += 1
    mean = [total[i] / count[i] if count[i] else None for i in range(grid.size)]
    for i in range(grid.size):  # fill land hexes with no sample from their land neighbours
        if country[i] >= 0 and mean[i] is None:
            near = [mean[j] for j in grid.neighbours(i) if country[j] >= 0 and mean[j] is not None]
            mean[i] = sum(near) / len(near) if near else 0.0

    level = [0] * grid.size
    for i in range(grid.size):
        if country[i] < 0:
            continue
        nb = grid.neighbours(i)
        coastal = len(nb) < 6 or any(country[j] < 0 for j in nb)
        level[i] = level_for(mean[i], coastal)

    # Country per cell, run-length encoded: [[run, country index or -1], ...]
    runs = []
    for v in country:
        if runs and runs[-1][1] == v:
            runs[-1][0] += 1
        else:
            runs.append([1, v])
    hist = Counter(level)
    print(f"    {grid.cols}×{grid.rows} hexes, {sum(1 for v in country if v >= 0)} land; levels {dict(sorted(hist.items()))}")
    write_web("worldgrid.json", {
        "version": 1,
        "vintage": f"Natural Earth 1:110m; {dem.get('vintage', 'ETOPO1')}",
        "sources": ["natural_earth_world", "etopo_world"],
        "projection": {"name": "Equal Earth", "lon0": LON0, "units": "km", "y": "down"},
        "grid": grid.to_dict(),
        "origin": [round(ox, 3), round(oy, 3)],
        "levels": LEVELS,
        "note": NOTE,
        "countries": [c["iso3"] for c in countries],
        "country_runs": runs,
        "level": "".join(str(v) for v in level),
    })
