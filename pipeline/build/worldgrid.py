"""worldgrid.json: the world's hex grid on the globe, each land cell with a country and an altitude level
(roadmap geo-t100 #67, globe-t100 #23).

The grid is icosahedral (pipeline/core/geodesic.py): frequency N gives 10 N² + 2 cells, all hexagons but 12 pentagons,
in a canonical order the browser rebuilds from N alone, so the file only carries a level and a country per cell.

Altitude levels, the "terraces" (a stepped height in 2D now, a stepped hex mesh in 3D later):
    0 water · 1 coast · 2 plains · 3 uplands · 4 high plains · 5 highlands · 6 mountains · 7 high mountains
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict

from ..core.geo import Shape, ShapeIndex
from ..core.geodesic import GeodesicGrid, to_xyz
from ..core.store import load_interim, write_web
from .countries import cut_lon, cut_ring

REQUIRES = ["natural_earth_world", "etopo_world", "etopo_world_fine"]
PRODUCES = ["worldgrid.json", "worldgrid-180.json"]

FREQUENCY = 60  # 36,002 cells, about 14,000 km² each (a hexagon about 125 km across)
# The fine level, shown as you zoom in on any country (globe-t100 progressive detail): 324,002 cells, ~40 km across.
# The browser builds only the icosahedron faces in view from it. Same schema, its own file, loaded on demand.
FINE_FREQUENCY = 180

# Mean land altitude (m) at which each level starts; a land cell next to water with a mean under COAST_MAX_M is 1.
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
    "A cell is land when at least 4 of its 7 sample points (the centre and 6 points halfway to its neighbours) fall "
    "on a Natural Earth 1:110m country, and takes the country most of those points fall on. A country too small to "
    "win a cell that way gets the cell nearest its label point, so every country has at least one. Altitude is the "
    "mean of the ETOPO1 samples (every 1/3°, those at or above -100 m) nearest the cell; a land cell with no sample "
    "takes its land neighbours' mean. Antarctica is not on the map."
)
CHECK_EVERY = 4999  # a few cells' centres, so the browser can verify it rebuilt the same grid


def level_for(mean_m: float, coastal: bool) -> int:
    if coastal and mean_m < COAST_MAX_M:
        return 1
    for level, floor in LEVEL_FLOORS:
        if mean_m >= floor:
            return level
    return 2


def _lonlat(v):
    x, y, z = v
    return math.degrees(math.atan2(y, x)), math.degrees(math.asin(max(-1.0, min(1.0, z))))


class _Nearest:
    """Nearest grid cell to a lon/lat, by buckets of BUCKET degrees (scaled to the grid: 2° at frequency 60)."""

    BUCKET = 2.0

    def __init__(self, grid: GeodesicGrid):
        self.grid = grid
        self.BUCKET = 2.0 * 60 / grid.n
        self.buckets = defaultdict(list)
        for i, p in enumerate(grid.points):
            lon, lat = _lonlat(p)
            self.buckets[self._key(lon, lat)].append(i)

    def _key(self, lon, lat):
        return int(math.floor(lat / self.BUCKET)), int(math.floor(lon / self.BUCKET)) % int(360 / self.BUCKET)

    def __call__(self, lon: float, lat: float) -> int:
        v = to_xyz(lon, lat)
        ky, kx = self._key(lon, lat)
        reach = 1 + int(1 / max(0.05, math.cos(math.radians(min(89.0, abs(lat) + self.BUCKET)))))
        cols = int(360 / self.BUCKET)
        best, bd = -1, -2.0
        for dy in (-1, 0, 1):
            for dx in range(-reach, reach + 1):
                for i in self.buckets.get((ky + dy, (kx + dx) % cols), ()):
                    p = self.grid.points[i]
                    d = p[0] * v[0] + p[1] * v[1] + p[2] * v[2]
                    if d > bd:
                        best, bd = i, d
        return best


def build() -> None:
    src = load_interim("natural_earth_world")
    write_web("worldgrid.json", _level(src, load_interim("etopo_world"), FREQUENCY, "etopo_world"))
    write_web(f"worldgrid-{FINE_FREQUENCY}.json", _level(src, load_interim("etopo_world_fine"), FINE_FREQUENCY, "etopo_world_fine"))


def _level(src: dict, dem: dict, freq: int, dem_id: str) -> dict:
    grid = GeodesicGrid(freq)

    countries, shapes = [], []
    for c in src["countries"]:
        rings = [r for ring in c["rings"] for r in cut_ring(ring)]  # lon unwrapped around 96°W, cut at 84°E
        if rings:
            countries.append(c)
            shapes.append(Shape(rings))
    index = ShapeIndex(shapes, cell_km=5.0)  # 5° buckets (the index is unit-agnostic)

    def locate(v):
        lon, lat = _lonlat(v)
        return index.locate(cut_lon(lon), lat)

    country = [-1] * grid.size
    for i, p in enumerate(grid.points):
        votes = Counter()
        k = locate(p)
        if k >= 0:
            votes[k] += 1
        for j in grid.neighbours[i]:
            q = grid.points[j]
            k = locate(tuple(p[d] + (q[d] - p[d]) * 0.5 for d in range(3)))
            if k >= 0:
                votes[k] += 1
        if sum(votes.values()) >= 4:
            country[i] = votes.most_common(1)[0][0]

    nearest = _Nearest(grid)
    have = set(country)
    for k, c in enumerate(countries):
        if k in have:
            continue
        lon, lat = c["label"] if c.get("label") and c["label"][0] is not None else c["rings"][0][0]
        country[nearest(lon, lat)] = k

    total = [0.0] * grid.size
    count = [0] * grid.size
    for lat, lon, alt in zip(dem["lat"], dem["lon"], dem["alt"]):
        i = nearest(lon, lat)
        if country[i] >= 0:
            total[i] += alt
            count[i] += 1
    mean = [total[i] / count[i] if count[i] else None for i in range(grid.size)]
    for i in range(grid.size):
        if country[i] >= 0 and mean[i] is None:
            near = [mean[j] for j in grid.neighbours[i] if country[j] >= 0 and mean[j] is not None]
            mean[i] = sum(near) / len(near) if near else 0.0

    level = [0] * grid.size
    for i in range(grid.size):
        if country[i] >= 0:
            level[i] = level_for(mean[i], any(country[j] < 0 for j in grid.neighbours[i]))

    runs = []
    for v in country:
        if runs and runs[-1][1] == v:
            runs[-1][0] += 1
        else:
            runs.append([1, v])
    hist = Counter(level)
    print(f"    icosahedral N={freq}: {grid.size} cells, {sum(1 for v in country if v >= 0)} land; "
          f"levels {dict(sorted(hist.items()))}")
    every = CHECK_EVERY * (freq // FREQUENCY or 1) ** 2
    return {
        "version": 2,
        "vintage": f"Natural Earth 1:110m; {dem.get('vintage', 'ETOPO1')}",
        "sources": ["natural_earth_world", dem_id],
        "grid": {"type": "icosahedral", "frequency": freq, "cells": grid.size},
        "check": [[i, *[round(v, 6) for v in grid.points[i]]] for i in sorted({11, 12, 13, 12 + 30 * (freq - 1) - 1, *range(0, grid.size, every)})],
        "levels": LEVELS,
        "note": NOTE,
        "countries": [c["iso3"] for c in countries],
        "country_runs": runs,
        "level": "".join(str(v) for v in level),
    }
