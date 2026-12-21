"""Icosahedral geodesic hex grid (roadmap globe-t100): the world grid on the sphere.

Each of the icosahedron's 20 faces is cut into N × N small triangles; the points (vertices of those triangles), pushed
out onto the unit sphere, are the cell centres. A cell is the polygon through the centres of the small triangles
around its point: a hexagon, except at the icosahedron's 12 corners, which are pentagons. Cells = 10 N² + 2.

The ordering is canonical, so the browser (web/js/geo/geodesic.js) rebuilds the same grid from N alone and data files
only carry one value per cell:
  * cells 0..11: the icosahedron's corners, in ICO_VERTS order;
  * then each of the 30 edges in EDGES order (sorted vertex pairs), its N - 1 inner points from the lower vertex;
  * then each face in FACES order, its inner points (i, j) with i, j ≥ 1 and i + j ≤ N - 1, i outer, j inner,
    at V0 + i/N (V1 - V0) + j/N (V2 - V0).
Points are interpolated on the flat face, then normalised (cells vary in area by up to about 1.5×).
web/js/geo/geodesic.js mirrors this; keep the two in sync.
"""

from __future__ import annotations

import math

PHI = (1 + math.sqrt(5)) / 2

# A corner at each pole; z is north.
_RAW = [(0.0, 0.0, 1.0)]
for _k in range(5):
    _lon = math.radians(72 * _k)
    _lat = math.atan(0.5)
    _RAW.append((math.cos(_lat) * math.cos(_lon), math.cos(_lat) * math.sin(_lon), math.sin(_lat)))
for _k in range(5):
    _lon = math.radians(72 * _k + 36)
    _lat = -math.atan(0.5)
    _RAW.append((math.cos(_lat) * math.cos(_lon), math.cos(_lat) * math.sin(_lon), math.sin(_lat)))
_RAW.append((0.0, 0.0, -1.0))
ICO_VERTS = _RAW

FACES = []
for _k in range(5):
    a, b = 1 + _k, 1 + (_k + 1) % 5
    c, d = 6 + _k, 6 + (_k + 1) % 5
    FACES += [(0, a, b), (a, c, b), (b, c, d), (11, d, c)]
# FACES[4k+1]: upper-band down triangle; [4k+2]: lower-band up triangle; [4k+3]: south cap.
EDGES = sorted({tuple(sorted((f[i], f[(i + 1) % 3]))) for f in FACES for i in range(3)})


def _norm(v):
    n = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    return (v[0] / n, v[1] / n, v[2] / n)


class GeodesicGrid:
    def __init__(self, n: int):
        self.n = n
        self.size = 10 * n * n + 2
        edge_index = {e: k for k, e in enumerate(EDGES)}
        pts: list[tuple[float, float, float]] = [tuple(v) for v in ICO_VERTS]
        # edge inner points
        for a, b in EDGES:
            va, vb = ICO_VERTS[a], ICO_VERTS[b]
            for k in range(1, n):
                t = k / n
                pts.append(_norm(tuple(va[d] + (vb[d] - va[d]) * t for d in range(3))))
        # face inner points
        face_base = []
        for f in FACES:
            face_base.append(len(pts))
            v0, v1, v2 = (ICO_VERTS[x] for x in f)
            for i in range(1, n):
                for j in range(1, n - i):
                    pts.append(_norm(tuple(v0[d] + (v1[d] - v0[d]) * i / n + (v2[d] - v0[d]) * j / n for d in range(3))))
        assert len(pts) == self.size, (len(pts), self.size)
        self.points = pts

        def edge_point(a, b, k):  # k steps from a toward b
            if k == 0:
                return a
            if k == n:
                return b
            lo, hi = (a, b) if a < b else (b, a)
            kk = k if a < b else n - k
            return 12 + edge_index[(lo, hi)] * (n - 1) + kk - 1

        def index(fi, i, j):
            v0, v1, v2 = FACES[fi]
            if i == 0:
                return edge_point(v0, v2, j)
            if j == 0:
                return edge_point(v0, v1, i)
            if i + j == n:
                return edge_point(v1, v2, j)
            # inner: rows i = 1..n-2, row i holds j = 1..n-1-i
            off = sum(n - 1 - r for r in range(1, i))
            return face_base[fi] + off + j - 1

        tris = []
        for fi in range(20):
            for i in range(n):
                for j in range(n - i):
                    tris.append((index(fi, i, j), index(fi, i + 1, j), index(fi, i, j + 1)))
                    if i + j < n - 1:
                        tris.append((index(fi, i + 1, j), index(fi, i + 1, j + 1), index(fi, i, j + 1)))
        self.triangles = tris
        nb: list[set[int]] = [set() for _ in range(self.size)]
        for a, b, c in tris:
            nb[a] |= {b, c}
            nb[b] |= {a, c}
            nb[c] |= {a, b}
        self.neighbours = [sorted(s) for s in nb]

    def lonlat(self, i: int) -> tuple[float, float]:
        x, y, z = self.points[i]
        return math.degrees(math.atan2(y, x)), math.degrees(math.asin(max(-1.0, min(1.0, z))))


def to_xyz(lon: float, lat: float) -> tuple[float, float, float]:
    lo, la = math.radians(lon), math.radians(lat)
    return math.cos(la) * math.cos(lo), math.cos(la) * math.sin(lo), math.sin(la)
