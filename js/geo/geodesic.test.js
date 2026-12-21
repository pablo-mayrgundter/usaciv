// node --test web/js/geo/geodesic.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeGeodesic } from "./geodesic.js";

test("topology: 10n²+2 cells, 12 pentagons, the rest hexagons", () => {
  for (const n of [1, 2, 5, 12]) {
    const g = makeGeodesic(n);
    assert.equal(g.size, 10 * n * n + 2);
    const deg = g.neighbours.map((x) => x.length);
    assert.equal(deg.filter((d) => d === 5).length, 12);
    if (n > 1) assert.equal(deg.filter((d) => d === 6).length, g.size - 12);
    g.corners.forEach((c, i) => assert.equal(c.length / 3, deg[i]));
  }
});

test("same cell order as the pipeline (worldgrid.json check points)", () => {
  const data = JSON.parse(readFileSync(new URL("../../data/worldgrid.json", import.meta.url)));
  const g = makeGeodesic(data.grid.frequency);
  assert.equal(g.size, data.grid.cells);
  assert.equal(data.level.length, g.size);
  for (const [i, x, y, z] of data.check) {
    assert.ok(Math.abs(g.points[3 * i] - x) < 2e-6 && Math.abs(g.points[3 * i + 1] - y) < 2e-6 && Math.abs(g.points[3 * i + 2] - z) < 2e-6, `cell ${i}`);
  }
});
