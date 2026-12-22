// Icosahedral geodesic hex grid (roadmap globe-t100). Mirrors pipeline/core/geodesic.py exactly (same cell order),
// so worldgrid.json carries only a level and a country per cell — keep the two in sync.
//
//   makeGeodesic(n) → {n, size, points: Float64Array xyz, neighbours: Int32Array[], corners: Float64Array[]}
//   corners[i]: xyz of the centres of the small triangles around cell i, in order around it (5 or 6 of them).

const D = Math.PI / 180;

function icoVerts() {
  const v = [[0, 0, 1]];
  const lat = Math.atan(0.5);
  for (let k = 0; k < 5; k++) v.push([Math.cos(lat) * Math.cos(72 * k * D), Math.cos(lat) * Math.sin(72 * k * D), Math.sin(lat)]);
  for (let k = 0; k < 5; k++) v.push([Math.cos(-lat) * Math.cos((72 * k + 36) * D), Math.cos(-lat) * Math.sin((72 * k + 36) * D), Math.sin(-lat)]);
  v.push([0, 0, -1]);
  return v;
}

export const ICO_VERTS = icoVerts();
export const FACES = [];
for (let k = 0; k < 5; k++) {
  const a = 1 + k, b = 1 + ((k + 1) % 5), c = 6 + k, d = 6 + ((k + 1) % 5);
  FACES.push([0, a, b], [a, c, b], [b, c, d], [11, d, c]);
}
export const EDGES = (() => {
  const seen = new Map();
  for (const f of FACES) for (let i = 0; i < 3; i++) {
    const a = Math.min(f[i], f[(i + 1) % 3]), b = Math.max(f[i], f[(i + 1) % 3]);
    seen.set(a * 100 + b, [a, b]);
  }
  return [...seen.keys()].sort((x, y) => x - y).map((k) => seen.get(k));
})();

const norm = (x, y, z) => { const n = Math.sqrt(x * x + y * y + z * z); return [x / n, y / n, z / n]; };

export function makeGeodesic(n) {
  const size = 10 * n * n + 2;
  const P = new Float64Array(size * 3);
  let m = 0;
  const push = (v) => { P[3 * m] = v[0]; P[3 * m + 1] = v[1]; P[3 * m + 2] = v[2]; m++; };
  ICO_VERTS.forEach(push);
  const edgeIndex = new Map(EDGES.map(([a, b], k) => [a * 100 + b, k]));
  for (const [a, b] of EDGES) {
    const va = ICO_VERTS[a], vb = ICO_VERTS[b];
    for (let k = 1; k < n; k++) {
      const t = k / n;
      push(norm(va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t, va[2] + (vb[2] - va[2]) * t));
    }
  }
  const faceBase = [];
  for (const f of FACES) {
    faceBase.push(m);
    const [v0, v1, v2] = f.map((x) => ICO_VERTS[x]);
    for (let i = 1; i < n; i++) {
      for (let j = 1; j < n - i; j++) {
        push(norm(
          v0[0] + ((v1[0] - v0[0]) * i) / n + ((v2[0] - v0[0]) * j) / n,
          v0[1] + ((v1[1] - v0[1]) * i) / n + ((v2[1] - v0[1]) * j) / n,
          v0[2] + ((v1[2] - v0[2]) * i) / n + ((v2[2] - v0[2]) * j) / n,
        ));
      }
    }
  }
  if (m !== size) throw new Error(`geodesic: ${m} points, expected ${size}`);

  const edgePoint = (a, b, k) => {
    if (k === 0) return a;
    if (k === n) return b;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const kk = a < b ? k : n - k;
    return 12 + edgeIndex.get(lo * 100 + hi) * (n - 1) + kk - 1;
  };
  const rowOff = [0, 0];
  for (let r = 1; r < n; r++) rowOff.push(rowOff[r] + (n - 1 - r)); // rowOff[i] = Σ_{r=1}^{i-1} (n-1-r)
  const index = (fi, i, j) => {
    const [v0, v1, v2] = FACES[fi];
    if (i === 0) return edgePoint(v0, v2, j);
    if (j === 0) return edgePoint(v0, v1, i);
    if (i + j === n) return edgePoint(v1, v2, j);
    return faceBase[fi] + rowOff[i] + j - 1;
  };

  // Small triangles → each cell's ring of triangle centres.
  const around = Array.from({ length: size }, () => []);
  const nb = Array.from({ length: size }, () => new Set());
  const tri = (a, b, c) => {
    const [x, y, z] = norm(P[3 * a] + P[3 * b] + P[3 * c], P[3 * a + 1] + P[3 * b + 1] + P[3 * c + 1], P[3 * a + 2] + P[3 * b + 2] + P[3 * c + 2]);
    for (const v of [a, b, c]) around[v].push(x, y, z);
    nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b);
  };
  for (let fi = 0; fi < 20; fi++) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n - i; j++) {
        tri(index(fi, i, j), index(fi, i + 1, j), index(fi, i, j + 1));
        if (i + j < n - 1) tri(index(fi, i + 1, j), index(fi, i + 1, j + 1), index(fi, i, j + 1));
      }
    }
  }
  // Order each ring by angle in the cell's tangent plane (counter-clockwise seen from outside).
  const corners = new Array(size);
  const neighbours = new Array(size);
  for (let i = 0; i < size; i++) {
    const cx = P[3 * i], cy = P[3 * i + 1], cz = P[3 * i + 2];
    // tangent basis: e = normalise(up × c) (east), nrt = c × e (north); at the poles use x as up
    let [ux, uy, uz] = Math.abs(cz) > 0.999 ? [1, 0, 0] : [0, 0, 1];
    let ex = uy * cz - uz * cy, ey = uz * cx - ux * cz, ez = ux * cy - uy * cx;
    const el = Math.hypot(ex, ey, ez); ex /= el; ey /= el; ez /= el;
    const nx = cy * ez - cz * ey, ny = cz * ex - cx * ez, nz = cx * ey - cy * ex;
    const ang = (x, y, z) => Math.atan2(x * nx + y * ny + z * nz, x * ex + y * ey + z * ez);
    const r = around[i];
    const k = r.length / 3;
    const order = [...Array(k).keys()].sort((a, b) => ang(r[3 * a], r[3 * a + 1], r[3 * a + 2]) - ang(r[3 * b], r[3 * b + 1], r[3 * b + 2]));
    const c = new Float64Array(3 * k);
    order.forEach((o, q) => { c[3 * q] = r[3 * o]; c[3 * q + 1] = r[3 * o + 1]; c[3 * q + 2] = r[3 * o + 2]; });
    corners[i] = c;
    neighbours[i] = Int32Array.from(nb[i]);
  }
  return { n, size, points: P, neighbours, corners };
}

export const toXYZ = (lon, lat) => [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)];
export const toLonLat = (x, y, z) => [Math.atan2(y, x) / D, Math.asin(Math.max(-1, Math.min(1, z))) / D];
