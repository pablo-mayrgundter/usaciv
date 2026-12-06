"""countries.json: every country's outline for the world map (roadmap geo-t100).

Outlines come from Natural Earth 1:110m (`natural_earth_world` interim) in lon/lat, so the browser can project them
any way it likes (the flat map today, a globe later). Two things are done here so the browser doesn't have to:

* **Cut at the back meridian.** The world map is centred on the U.S. map's central meridian (LON0 = 96°W, the
  Albers centre), so its left and right edges are the meridian opposite, 84°E. Every ring that crosses it is cut
  there, and longitudes are written unwrapped around LON0, in [LON0 - 180, LON0 + 180] = [-276, 84]: a projection
  can then use `lon - LON0` directly, with no wrapping and no ring smeared across the whole map.
* **Rounded** to 0.01° (about 1 km, far below what 1:110m resolves) and flattened to [lon, lat, lon, lat, …].
"""

from __future__ import annotations

from ..core.store import load_interim, write_web

REQUIRES = ["natural_earth_world"]
PRODUCES = ["countries.json"]

LON0 = -96.0  # the U.S. map's Albers central meridian (pipeline/core/geo.py)
NAMES = {"USA": "United States"}  # Natural Earth's NAME is "United States of America"


def _unwrap(ring: list[tuple[float, float]], lon0: float) -> list[tuple[float, float]]:
    """Longitudes relative to lon0, made continuous along the ring (a step of more than 180° wraps)."""
    out = []
    prev = None
    for lon, lat in ring:
        rel = (lon - lon0 + 180.0) % 360.0 - 180.0
        if prev is not None:
            while rel - prev > 180.0:
                rel -= 360.0
            while rel - prev < -180.0:
                rel += 360.0
        out.append((rel, lat))
        prev = rel
    return out


def _clip(ring: list[tuple[float, float]], lo: float, hi: float) -> list[tuple[float, float]]:
    """Sutherland–Hodgman clip of a closed ring to lo <= x <= hi."""

    def clip_side(pts, inside, edge_x):
        out = []
        n = len(pts)
        for i in range(n):
            a, b = pts[i - 1], pts[i]
            ina, inb = inside(a[0]), inside(b[0])
            if inb:
                if not ina:
                    out.append(_cross(a, b, edge_x))
                out.append(b)
            elif ina:
                out.append(_cross(a, b, edge_x))
        return out

    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else list(ring)
    pts = clip_side(pts, lambda x: x >= lo, lo)
    if pts:
        pts = clip_side(pts, lambda x: x <= hi, hi)
    return pts


def _cross(a, b, x):
    t = (x - a[0]) / (b[0] - a[0])
    return (x, a[1] + t * (b[1] - a[1]))


def _area(pts) -> float:
    return 0.5 * sum(pts[i - 1][0] * pts[i][1] - pts[i][0] * pts[i - 1][1] for i in range(len(pts)))


def cut_ring(ring: list[tuple[float, float]], lon0: float = LON0) -> list[list[tuple[float, float]]]:
    """Split a lon/lat ring at the meridian opposite lon0. Returns rings with lon in [lon0 - 180, lon0 + 180]."""
    rel = _unwrap(ring, lon0)
    xs = [p[0] for p in rel]
    out = []
    for k in range(int((min(xs) + 180) // 360), int((max(xs) + 180) // 360) + 1):
        lo, hi = -180.0 + 360.0 * k, 180.0 + 360.0 * k
        part = _clip(rel, lo, hi)
        if len(part) >= 3 and abs(_area(part)) > 1e-6:
            out.append([(x - 360.0 * k + lon0, lat) for x, lat in part])
    return out


def _flat(ring) -> list[float]:
    return [round(v, 2) for p in ring for v in p]


def build() -> None:
    src = load_interim("natural_earth_world")
    out = []
    for c in src["countries"]:
        rings = [_flat(r) for ring in c["rings"] for r in cut_ring(ring)]
        rings = [r for r in rings if len(r) >= 6]
        if not rings:
            continue
        label = c.get("label")
        if label and label[0] is not None:
            label = [round(cut_lon(label[0]), 2), round(label[1], 2)]
        out.append({
            "iso3": c["iso3"],
            "name": NAMES.get(c["iso3"], c["name"]),
            "continent": c.get("continent"),
            "subregion": c.get("subregion"),
            "pop": c.get("pop"),
            "pop_year": c.get("pop_year"),
            "gdp_musd": c.get("gdp_musd"),
            "gdp_year": c.get("gdp_year"),
            "mapcolor": c.get("mapcolor"),
            "labelrank": c.get("labelrank"),
            "label": label,
            "rings": rings,
        })
    out.sort(key=lambda c: c["iso3"])
    write_web("countries.json", {
        "version": 1,
        "vintage": "Natural Earth v5.1.2 (1:110m)",
        "sources": ["natural_earth_world"],
        "lon0": LON0,
        "note": "Longitudes are unwrapped around lon0 (in [lon0-180, lon0+180]); rings are cut at the back meridian. "
                "pop and gdp_musd are Natural Earth's rough estimates (year given), placeholders until the country data pipeline.",
        "countries": out,
    })


def cut_lon(lon: float, lon0: float = LON0) -> float:
    """A single longitude unwrapped into [lon0 - 180, lon0 + 180)."""
    return (lon - lon0 + 180.0) % 360.0 - 180.0 + lon0
