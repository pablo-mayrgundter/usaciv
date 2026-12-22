// node --test web/js/geo/projection.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createProjections, equalEarthRaw, MEASURED_PROJECTION } from "./projection.js";

const P = createProjections(MEASURED_PROJECTION);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

test("Albers matches the hex map's km space", () => {
  // The westernmost lower-48 point in this conic is Cape Mendocino, CA: it sits one margin (200 km) in from the
  // map's left edge. The easternmost, in Maine, sits one margin in from the right edge (world.json width 5002 km).
  near(P.albers(-124.4096, 40.4401)[0], 200, 3, "Cape Mendocino x");
  near(P.albers(-66.9499, 44.8151)[0], 5002 - 200, 6, "West Quoddy Head x");
  // The Albers centre (96°W, 37.5°N) sits at (margin - min_x, max_y + margin).
  const [cx, cy] = P.albers(-96, 37.5);
  near(cx, 2550.1, 1e-6, "centre x");
  near(cy, 1759.2, 1e-6, "centre y");
});

test("Equal Earth is placed on the Albers centre, north up, equal-area scale", () => {
  const a = P.albers(-96, 37.5), e = P.equalEarth(-96, 37.5);
  near(e[0], a[0], 1e-9, "x");
  near(e[1], a[1], 1e-9, "y");
  assert.ok(P.equalEarth(-96, 60)[1] < e[1], "north is up (smaller y)");
  assert.ok(P.equalEarth(-60, 37.5)[0] > e[0], "east is right");
  // Width of the world at the equator: 2 × 2.7059 Earth radii (Equal Earth's x extent at ±180°).
  const w = P.equalEarth(84, 0)[0] - P.equalEarth(-276, 0)[0];
  near(w, 2 * equalEarthRaw(Math.PI, 0)[0] * 6371.0088, 1e-6, "world width");
});

test("the blend runs from Equal Earth at t=0 to Albers at t=1", () => {
  const pt = [-74.0, 40.7]; // New York
  assert.deepEqual(P.at(0, ...pt), P.equalEarth(...pt));
  assert.deepEqual(P.at(1, ...pt), P.albers(...pt));
  const m = P.at(0.5, ...pt), e = P.equalEarth(...pt), a = P.albers(...pt);
  near(m[0], (e[0] + a[0]) / 2, 1e-9, "midpoint x");
  // Across the lower 48 the two projections are within a few hundred km of each other, so the morph is gentle.
  for (const q of [[-122.4, 37.8], [-80.2, 25.8], [-70, 44], [-117, 47]]) {
    const d = Math.hypot(...P.equalEarth(...q).map((v, i) => v - P.albers(...q)[i]));
    assert.ok(d < 400, `EqualEarth vs Albers at ${q}: ${d.toFixed(0)} km`);
  }
});

test("Equal Earth inverse round-trips, and Equal Earth km maps onto equalEarth()", () => {
  const p = createProjections();
  for (const [lon, lat] of [[-96, 37.5], [2.35, 48.86], [151.2, -33.9], [-276 + 10, 70], [80, -10]]) {
    const [x, y] = p.equalEarth(lon, lat);
    const [X, Y] = p.mapToEeKm(x, y);
    const [lon2, lat2] = p.eeKmToLonLat(X, Y);
    assert.ok(Math.abs(lon2 - lon) < 1e-6 && Math.abs(lat2 - lat) < 1e-6, `${lon},${lat} → ${lon2},${lat2}`);
    const [x2, y2] = p.eeKmToMap(X, Y);
    assert.ok(Math.abs(x2 - x) < 1e-9 && Math.abs(y2 - y) < 1e-9);
  }
});

test("Albers inverse round-trips", () => {
  const p = createProjections();
  for (const [lon, lat] of [[-96, 37.5], [-124.2, 40.4], [-67, 44.8], [2.35, 48.86 - 0], [-150, 61]]) {
    const [lon2, lat2] = p.albersInverse(...p.albers(lon, lat));
    assert.ok(Math.abs(lon2 - lon) < 1e-6 && Math.abs(lat2 - lat) < 1e-6, `${lon},${lat} → ${lon2},${lat2}`);
  }
});
