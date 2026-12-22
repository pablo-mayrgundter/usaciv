// One icosahedron face of the geodesic grid at a time (roadmap globe-t100, progressive detail). makeGeodesic builds
// the whole grid (2 s and ~450 MB at frequency 180); this builds only the faces in view, each from its own triangular
// lattice, with no global tables.
//
// A cell on a face's edge (or corner) belongs to two (or five) faces: each face builds its own piece of it, the part
// of the hexagon inside that face, closed through the cell's centre. Drawn together, the pieces make the whole cell.
// Global cell indices are the canonical ones of geodesic.js / pipeline/core/geodesic.py, so levels and countries come
// straight from worldgrid-<n>.json.
//
//   latticeIndex(n) → (face, i, j) → global cell index            (i, j ≥ 0, i + j ≤ n)
//   faceCells(n, face, keep?) → [{i: global, p: [x,y,z], ring: Float64Array xyz, nb: Int32Array}]
//     ring: the piece's corners in order; nb[d]: the cell across edge ring[d] → ring[d+1] (-1: the piece's own
//     closing edges through its centre, which are inside the cell). keep(i) filters cells before their geometry.
//   faceCentre(face) → [x,y,z]                                       to choose the faces in view

import { ICO_VERTS, FACES, EDGES } from "./geodesic.js";

const norm = (x, y, z) => {
  const l = Math.sqrt(x * x + y * y + z * z);
  return [x / l, y / l, z / l];
};

export function latticeIndex(n) {
  const edgeIndex = new Map(EDGES.map(([a, b], k) => [a * 100 + b, k]));
  const facePoints = ((n - 1) * (n - 2)) / 2;
  const faceBase0 = 12 + EDGES.length * (n - 1);
  const rowOff = [0, 0];
  for (let r = 1; r < n; r++) rowOff.push(rowOff[r] + (n - 1 - r));
  const edgePoint = (a, b, k) => {
    if (k === 0) return a;
    if (k === n) return b;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const kk = a < b ? k : n - k;
    return 12 + edgeIndex.get(lo * 100 + hi) * (n - 1) + kk - 1;
  };
  return (fi, i, j) => {
    const [v0, v1, v2] = FACES[fi];
    if (i === 0) return edgePoint(v0, v2, j);
    if (j === 0) return edgePoint(v0, v1, i);
    if (i + j === n) return edgePoint(v1, v2, j);
    return faceBase0 + fi * facePoints + rowOff[i] + j - 1;
  };
}

export function faceCentre(fi) {
  const [a, b, c] = FACES[fi].map((v) => ICO_VERTS[v]);
  return norm(a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]);
}

// The six lattice directions around a point, in order; consecutive pairs span the six small triangles.
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

export function faceCells(n, fi, keep = null, index = latticeIndex(n)) {
  const [v0, v1, v2] = FACES[fi].map((v) => ICO_VERTS[v]);
  // lattice points of this face, normalised
  const L = new Float64Array(3 * (n + 1) * (n + 1));
  const at = (i, j) => 3 * (i * (n + 1) + j);
  for (let i = 0; i <= n; i++) {
    for (let j = 0; i + j <= n; j++) {
      const p = norm(
        v0[0] + ((v1[0] - v0[0]) * i) / n + ((v2[0] - v0[0]) * j) / n,
        v0[1] + ((v1[1] - v0[1]) * i) / n + ((v2[1] - v0[1]) * j) / n,
        v0[2] + ((v1[2] - v0[2]) * i) / n + ((v2[2] - v0[2]) * j) / n,
      );
      L.set(p, at(i, j));
    }
  }
  const inside = (i, j) => i >= 0 && j >= 0 && i + j <= n;
  const out = [];
  const tri = new Float64Array(18), has = new Uint8Array(6);
  for (let i = 0; i <= n; i++) {
    for (let j = 0; i + j <= n; j++) {
      const g = index(fi, i, j);
      if (keep && !keep(g)) continue;
      const a = at(i, j);
      const px = L[a], py = L[a + 1], pz = L[a + 2];
      // the small triangles around (i, j) inside this face, and their centres
      let count = 0;
      for (let k = 0; k < 6; k++) {
        const [di, dj] = DIRS[k], [ei, ej] = DIRS[(k + 1) % 6];
        has[k] = inside(i + di, j + dj) && inside(i + ei, j + ej) ? 1 : 0;
        if (!has[k]) continue;
        count++;
        const b = at(i + di, j + dj), c = at(i + ei, j + ej);
        tri.set(norm(px + L[b] + L[c], py + L[b + 1] + L[c + 1], pz + L[b + 2] + L[c + 2]), 3 * k);
      }
      const ring = [], nb = [];
      const qIndex = (k) => index(fi, i + DIRS[k][0], j + DIRS[k][1]);
      if (count === 6) {
        // a whole cell: triangle k-1 → k crosses neighbour k
        for (let k = 0; k < 6; k++) {
          ring.push(tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]);
          nb.push(qIndex((k + 1) % 6));
        }
      } else {
        // a piece on the face's edge: from the centre, half-way to the first neighbour, the triangles, half-way to
        // the last neighbour, back to the centre
        let k0 = 0;
        while (!(has[k0] && !has[(k0 + 5) % 6])) k0++;
        let k1 = k0;
        while (has[(k1 + 1) % 6]) k1 = (k1 + 1) % 6;
        const mid = (k) => {
          const b = at(i + DIRS[k][0], j + DIRS[k][1]);
          return norm(px + L[b], py + L[b + 1], pz + L[b + 2]);
        };
        ring.push(px, py, pz);
        nb.push(-1);
        ring.push(...mid(k0));
        nb.push(qIndex(k0));
        for (let k = k0; ; k = (k + 1) % 6) {
          ring.push(tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]);
          nb.push(qIndex((k + 1) % 6));
          if (k === k1) break;
        }
        ring.push(...mid((k1 + 1) % 6));
        nb.push(-1);
      }
      out.push({ i: g, p: [px, py, pz], ring: Float64Array.from(ring), nb: Int32Array.from(nb) });
    }
  }
  return out;
}
