// node --test web/js/geo/geodesicFace.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { makeGeodesic } from "./geodesic.js";
import { faceCells, faceCentre } from "./geodesicFace.js";

const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

for (const n of [1, 2, 5, 9]) {
  test(`frequency ${n}: the faces' cells are the grid's, with the same indices, corners and neighbours`, () => {
    const g = makeGeodesic(n);
    const seen = new Uint8Array(g.size);
    const angle = new Float64Array(g.size); // total angle the pieces cover around each cell centre
    for (let f = 0; f < 20; f++) {
      for (const c of faceCells(n, f)) {
        seen[c.i] = 1;
        for (let d = 0; d < 3; d++) assert.ok(close(c.p[d], g.points[3 * c.i + d]), `cell ${c.i} centre`);
        const m = c.ring.length / 3;
        for (let d = 0; d < m; d++) {
          if (c.nb[d] >= 0) assert.ok(g.neighbours[c.i].includes(c.nb[d]), `cell ${c.i}: ${c.nb[d]} is a neighbour`);
        }
        if (c.nb.every((v) => v >= 0)) {
          // a whole cell: its corners are the grid's
          const cr = g.corners[c.i];
          assert.equal(m, cr.length / 3);
          for (let d = 0; d < m; d++) {
            const hit = [...Array(m).keys()].some((e) => [0, 1, 2].every((x) => close(c.ring[3 * d + x], cr[3 * e + x])));
            assert.ok(hit, `cell ${c.i} corner ${d}`);
          }
          angle[c.i] += 2 * Math.PI;
        } else {
          // a piece: the angle at its centre between its two half-way points
          const a = [c.ring[3] - c.p[0], c.ring[4] - c.p[1], c.ring[5] - c.p[2]];
          const b = [c.ring[3 * (m - 1)] - c.p[0], c.ring[3 * (m - 1) + 1] - c.p[1], c.ring[3 * (m - 1) + 2] - c.p[2]];
          const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(...a) / Math.hypot(...b);
          angle[c.i] += Math.acos(Math.max(-1, Math.min(1, cos)));
        }
      }
    }
    assert.equal(seen.reduce((s, v) => s + v, 0), g.size, "every cell is on some face");
    for (let i = 0; i < g.size; i++) assert.ok(Math.abs(angle[i] - 2 * Math.PI) < (n < 5 ? 0.7 : 0.35), `cell ${i}: pieces go all the way round (${angle[i]})`);
  });
}

test("keep() filters cells; face centres are unit vectors", () => {
  const all = faceCells(9, 3).length;
  const some = faceCells(9, 3, (i) => i % 2 === 0);
  assert.ok(some.length > 0 && some.length < all && some.every((c) => c.i % 2 === 0));
  for (let f = 0; f < 20; f++) assert.ok(close(Math.hypot(...faceCentre(f)), 1));
});
