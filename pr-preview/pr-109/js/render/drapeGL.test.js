import test from "node:test";
import assert from "node:assert/strict";
import { drapeMesh } from "./drapeGL.js";

test("drape mesh: a grid over the box, uv from its top-left, every vertex on the sphere", () => {
  const box = { x0: 100, y0: 200, x1: 300, y1: 600 };
  const seen = [];
  const toXYZ = (x, y) => {
    seen.push([x, y]);
    const lon = (x / 1000) * Math.PI, lat = (y / 2000) * Math.PI - Math.PI / 4;
    return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  };
  const n = 4;
  const { v, idx } = drapeMesh(box, toXYZ, n);
  assert.equal(v.length, (n + 1) ** 2 * 5);
  assert.equal(idx.length, n * n * 6);
  assert.deepEqual(seen[0], [100, 200]);
  assert.deepEqual(seen.at(-1), [300, 600]);
  assert.deepEqual([v[3], v[4]], [0, 0]);
  assert.deepEqual([v.at(-2), v.at(-1)], [1, 1]);
  for (let i = 0; i < v.length; i += 5) assert.ok(Math.abs(Math.hypot(v[i], v[i + 1], v[i + 2]) - 1) < 1e-6);
  assert.ok(Math.max(...idx) === (n + 1) ** 2 - 1);
});
