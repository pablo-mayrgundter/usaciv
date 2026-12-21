// node --test web/js/render/terraceGL.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { terraceMesh, borderLines, createTerraceGL } from "./terraceGL.js";

// two hex cells side by side: a level-3 cell next to a level-1 cell, and a water neighbour (level 0) all round
const hex = (cx) => {
  const q = new Float64Array(30);
  for (let d = 0; d < 6; d++) {
    const a = (d * Math.PI) / 3;
    q.set([1, cx + 0.01 * Math.cos(a), 0.01 * Math.sin(a), 100 * d, 200 * d], 5 * d);
  }
  return q;
};
const level = [3, 1, 0];
const cells = [
  { p: [1, 0, 0, 0, 0], q: hex(0), k: 6, edgeNb: Int32Array.of(1, 2, 2, 2, 2, 2), level: 3, fill: "#808080" },
  { p: [1, 0.02, 0, 0, 0], q: hex(0.02), k: 6, edgeNb: Int32Array.of(2, 2, 2, 0, 2, 2), level: 1, fill: "rgb(255,0,0)" },
];

test("a top fan per cell and a wall to every lower neighbour", () => {
  const m = terraceMesh(cells, (j) => level[j]);
  // tops: 4 triangles each; walls: cell 0 has 6 lower neighbours, cell 1 has 5 (water) → 11 walls × 2 triangles
  assert.equal(m.length / 12, 3 * (4 + 4) + 6 * 11);
});

test("walls drop from the cell's level to the neighbour's", () => {
  const m = terraceMesh(cells, (j) => level[j]);
  const levels = new Set();
  for (let i = 0; i < m.length; i += 12) levels.add(m[i + 3]);
  assert.deepEqual([...levels].sort(), [0, 1, 3]);
});

test("colours from hex and rgb() fills", () => {
  const m = terraceMesh(cells, (j) => level[j]);
  assert.ok(Math.abs(m[6] - 128 / 255) < 1e-6);
  const red = m.findIndex((v, i) => i % 12 === 6 && v === 1);
  assert.ok(red > 0);
});

test("no WebGL (no document): null, so the caller keeps Canvas 2D", () => {
  assert.equal(createTerraceGL(cells, (j) => level[j]), null);
});

test("border lines: between two countries' land cells, and the selected country's outline (sea included)", () => {
  const A = { iso3: "AAA" }, B = { iso3: "BBB" };
  const owner = [A, B, null];
  const cs = cells.map((c, k) => ({ ...c, c: owner[k] }));
  const lv = (j) => (j < 0 ? 99 : level[j]);
  const own = (j) => owner[j];
  assert.equal(borderLines(cs, lv, own).length / 12, 2 * 2); // edge 0→1 of cell 0, edge 3 of cell 1: one line each
  const sel = borderLines(cs, lv, own, A);
  assert.equal(sel.length / 12, 2 * 6); // all six edges of cell 0 (one to B, five to the sea)
  for (let i = 0; i < sel.length; i += 12) assert.ok(sel[i + 3] > 3); // on top of the cell
});
