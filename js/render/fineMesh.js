// The world grid's cells as terrace meshes, without the DOM: shared by worldLayer (the coarse grid) and the fine
// grid's builder, which runs in a worker (fineWorker.js) or, where workers can't, on the main thread in idle time.
//
//   cellGeometry(proj, px, py, pz, ring) → {p, q, k}       a cell's centre and corners on the sphere and in Albers
//   cellFill(fills, level, countryFill)  → css            a cell's colour: its level's, tinted by its country's
//   createFineBuilder({n, level, owner, ownerFills, projection})
//     level: Uint8Array per cell; owner: Int32Array per cell, a country id (1-based; 0: none); ownerFills[id]: css
//     .face(f)        → {f, mesh, lines, centres, idx}   face f's terrace mesh and border lines (terraceGL's vertex
//                                                        layout), and its cells' centres (xyz) and grid indices
//     .outline(f, id) → Float32Array                     the outline of country id's cells on face f
import { faceCells, latticeIndex } from "../geo/geodesicFace.js";
import { toLonLat } from "../geo/geodesic.js";
import { createProjections } from "../geo/projection.js";
import { terraceMesh, borderLines } from "./terraceGL.js";

export const LEVEL_FILLS = [null, "#c9cf9a", "#a9bd7c", "#bdb87e", "#cbb07a", "#b38f66", "#93745a", "#e9e5da"];
export const TINT = 0.4;
export const hexRgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
export const mix = (a, b, u) => {
  const A = hexRgb(a), B = hexRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(",")})`;
};

const lonAround = (lon, ref) => lon + 360 * Math.round((ref - lon) / 360);

/** A cell's centre p (x, y, z, albers x, y) and corners q (5 per corner, a hair outside so neighbours overlap). */
export function cellGeometry(proj, px, py, pz, ring) {
  const [lon, lat] = toLonLat(px, py, pz);
  const ulon = ((lon - proj.lon0 + 180) % 360 + 360) % 360 - 180 + proj.lon0;
  const [ax, ay] = proj.albers(ulon, lat);
  const m = ring.length / 3;
  const q = new Float64Array(5 * m);
  for (let d = 0; d < m; d++) {
    let x = px + (ring[3 * d] - px) * 1.03, y = py + (ring[3 * d + 1] - py) * 1.03, z = pz + (ring[3 * d + 2] - pz) * 1.03;
    const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l;
    const [clon, clat] = toLonLat(x, y, z);
    const [cax, cay] = proj.albers(lonAround(clon, ulon), clat);
    q[5 * d] = x; q[5 * d + 1] = y; q[5 * d + 2] = z; q[5 * d + 3] = cax; q[5 * d + 4] = cay;
  }
  return { p: Float64Array.of(px, py, pz, ax, ay), q, k: m };
}

export function cellFill(fills, level, countryFill) {
  const key = `${level}|${countryFill || ""}`;
  if (!fills.has(key)) fills.set(key, countryFill ? mix(LEVEL_FILLS[level], countryFill, TINT) : LEVEL_FILLS[level]);
  return fills.get(key);
}

export function createFineBuilder({ n, level, owner, ownerFills, projection }) {
  const proj = createProjections(projection);
  const index = latticeIndex(n);
  const fills = new Map();
  const faces = new Map(); // f → cells (kept for outlines)
  const levelOf = (j) => (j < 0 ? 99 : level[j]);
  const ownerOf = (j) => owner[j];
  const cellsOf = (f) => {
    let cells = faces.get(f);
    if (!cells) {
      cells = faceCells(n, f, (i) => level[i] > 0, index).map((pc) => {
        const g = cellGeometry(proj, pc.p[0], pc.p[1], pc.p[2], pc.ring);
        const c = owner[pc.i];
        return { i: pc.i, p: g.p, q: g.q, k: g.k, edgeNb: pc.nb, level: level[pc.i], c, fill: cellFill(fills, level[pc.i], c ? ownerFills[c] : null) };
      });
      faces.set(f, cells);
    }
    return cells;
  };
  return {
    face(f) {
      const cells = cellsOf(f);
      const centres = new Float32Array(3 * cells.length), idx = new Int32Array(cells.length);
      cells.forEach((c, k) => {
        centres[3 * k] = c.p[0]; centres[3 * k + 1] = c.p[1]; centres[3 * k + 2] = c.p[2];
        idx[k] = c.i;
      });
      return { f, mesh: terraceMesh(cells, levelOf), lines: borderLines(cells, levelOf, ownerOf), centres, idx };
    },
    outline: (f, id) => borderLines(cellsOf(f), levelOf, ownerOf, id),
  };
}
