// World projections in the map's km space (roadmap geo-t100).
//
// The U.S. hex map lives in "map km": a spherical Albers equal-area conic of the lower 48 (pipeline/core/geo.py),
// shifted so the map's top-left is (0, 0) and y points down. The world view uses Equal Earth, also equal-area,
// centred on the same meridian (96°W) and placed in the same km space so that the Albers centre (96°W, 37.5°N)
// lands on the same point. Zooming between them is a blend of the two: blend(t)(lon, lat) = lerp(EqualEarth,
// Albers, t), so the world eases into the hex map with no seam (the 2D↔3D globe morph will work the same way).
//
//   createProjections(params) → {albers(lon, lat), albersInverse(x, y), equalEarth(lon, lat), at(t, lon, lat), eeKmToMap(X, Y),
//                                mapToEeKm(x, y), eeKmToLonLat(X, Y), lon0}
//   params: world.json `projection` ({min_x, max_y, margin, lon0, lat0, lat1, lat2}), or MEASURED_PROJECTION.
//   Longitudes are expected unwrapped around lon0 (countries.json does this); nothing here wraps.

export const R_EARTH_KM = 6371.0088;

// For data builds made before world.json carried its projection: the Albers offsets recovered from that build's own
// river lines (each Natural Earth river endpoint projected with the pipeline's Albers, matched to world.json's river
// endpoints; 149 matches, median, to about 0.1 km).
export const MEASURED_PROJECTION = { min_x: -2350.1, max_y: 1559.2, margin: 200, lon0: -96, lat0: 37.5, lat1: 29.5, lat2: 45.5 };

const RAD = Math.PI / 180;
// Equal Earth (Šavrič, Patterson & Jenny 2018)
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2;

/** Raw Equal Earth, in Earth radii, y up. λ in radians from the central meridian. */
export function equalEarthRaw(lam, phi) {
  const th = Math.asin(M * Math.sin(phi));
  const t2 = th * th, t6 = t2 * t2 * t2;
  return [
    (2 * Math.sqrt(3) * lam * Math.cos(th)) / (3 * (9 * A4 * t6 * t2 + 7 * A3 * t6 + 3 * A2 * t2 + A1)),
    A4 * t6 * t2 * th + A3 * t6 * th + A2 * t2 * th + A1 * th,
  ];
}

/** Inverse of equalEarthRaw: [λ, φ] in radians from raw Equal Earth (Earth radii, y up). Newton on θ (as d3). */
export function equalEarthRawInverse(x, y) {
  let th = y;
  for (let k = 0; k < 12; k++) {
    const t2 = th * th, t6 = t2 * t2 * t2;
    const d = (th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y) / (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2));
    th -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  const t2 = th * th, t6 = t2 * t2 * t2;
  return [(M * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))) / Math.cos(th), Math.asin(Math.sin(th) / M)];
}

export function createProjections(params = MEASURED_PROJECTION) {
  const p = { ...MEASURED_PROJECTION, ...(params || {}) };
  const lon0 = p.lon0 * RAD;
  const p1 = p.lat1 * RAD, p2 = p.lat2 * RAD, p0 = p.lat0 * RAD;
  const n = (Math.sin(p1) + Math.sin(p2)) / 2;
  const c = Math.cos(p1) ** 2 + 2 * n * Math.sin(p1);
  const rho0 = (R_EARTH_KM * Math.sqrt(c - 2 * n * Math.sin(p0))) / n;
  const ox = p.margin - p.min_x, oy = p.max_y + p.margin;

  function albers(lon, lat) {
    const rho = (R_EARTH_KM * Math.sqrt(Math.max(0, c - 2 * n * Math.sin(lat * RAD)))) / n;
    const th = n * (lon * RAD - lon0);
    return [rho * Math.sin(th) + ox, oy - (rho0 - rho * Math.cos(th))];
  }
  // Equal Earth placed so its point at (lon0, lat0) is where Albers puts it.
  const [ex0, ey0] = equalEarthRaw(0, p0);
  const [ax0, ay0] = albers(p.lon0, p.lat0);
  function equalEarth(lon, lat) {
    const [x, y] = equalEarthRaw(lon * RAD - lon0, lat * RAD);
    return [(x - ex0) * R_EARTH_KM + ax0, ay0 - (y - ey0) * R_EARTH_KM];
  }
  // Map km → lon/lat (inverse Albers); lon comes out unwrapped around lon0.
  function albersInverse(x, y) {
    const X = x - ox, dy = rho0 - (oy - y);
    const rho = Math.hypot(X, dy), th = Math.atan2(X, dy);
    const sn = (c - ((rho * n) / R_EARTH_KM) ** 2) / (2 * n);
    return [p.lon0 + th / n / RAD, Math.asin(Math.max(-1, Math.min(1, sn))) / RAD];
  }
  function at(t, lon, lat) {
    if (t >= 1) return albers(lon, lat);
    const e = equalEarth(lon, lat);
    if (t <= 0) return e;
    const a = albers(lon, lat);
    return [e[0] + (a[0] - e[0]) * t, e[1] + (a[1] - e[1]) * t];
  }
  // "Equal Earth km" (raw Equal Earth × R, y down, centred on lon0: the world hex grid's space, pipeline/build/
  // worldgrid.py) ↔ map km and lon/lat. A plain shift, since equalEarth() is the same projection placed.
  const eeKmToMap = (X, Y) => [X - ex0 * R_EARTH_KM + ax0, Y + ey0 * R_EARTH_KM + ay0];
  const mapToEeKm = (x, y) => [x + ex0 * R_EARTH_KM - ax0, y - ey0 * R_EARTH_KM - ay0];
  function eeKmToLonLat(X, Y) {
    const [lam, phi] = equalEarthRawInverse(X / R_EARTH_KM, -Y / R_EARTH_KM);
    return [p.lon0 + lam / RAD, phi / RAD];
  }
  return { albers, albersInverse, equalEarth, at, eeKmToMap, mapToEeKm, eeKmToLonLat, lon0: p.lon0, params: p };
}
