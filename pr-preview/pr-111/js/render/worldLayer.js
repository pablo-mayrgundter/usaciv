// The world (roadmap geo-t100, globe-t100): a globe of every country (countries.json) and the icosahedral world hex
// grid with its altitude terraces (worldgrid.json), and the detailed U.S. hex map draped on it.
//
// One projection at every zoom: an orthographic globe, north up, centred wherever the camera is (panning spins it),
// seen from a camera that tilts toward the south at middle zooms and looks straight down zoomed out and zoomed in. Up
// close a globe already looks like a flat map, so nothing needs to blend into a flat projection. A flat map (the U.S.
// hex map, drawn in Albers map km) is draped onto the sphere with WebGL (drapeGL.js): it lies exactly where its
// places are, fading in as you zoom in.
//
// The camera keeps its centre in the U.S. map's km (so permalinks, the minimap and flights work as before): g, the
// globe's centre, is its inverse Albers. Installed on the camera (cam.proj), toScreen and toWorld go through the
// globe, so cities, banners and clicks land on the draped map.
//
//   createWorldLayer(data, proj, {insets}) → layer
//   layer.blend(cam) → {hex, g, tilt}         hex: the detailed map's opacity; g: [lon, lat]; tilt: the camera's
//   layer.draw(ctx, cam, b)                    ctx in css px (dpr transform set by the caller), b from blend()
//   layer.drawDrape(ctx, cam, b, layers)       flat maps on the globe: [{canvas, version, box (map km), alpha}]
//   layer.drawSprites(list, cam, dpr) → bool    screen-space sprites over the globe ([{img, x, y, w, h, alpha}], css px;
//                                              spriteGL.js); false: no shared WebGL context, draw them in 2D
//   layer.draw(ctx, cam, b, {labels: false}) + layer.drawLabels(ctx, cam, b, avoid)   the country names later, clear of
//                                              boxes [{x, y, w, h}] (the banners, which sit under them in WebGL)
//   layer.camProj                              for cam.proj: toScreen / toWorld through the globe
//   layer.hit(mx, my, cam) → country | null    among the countries drawn in the last frame
//   layer.cellAt(mx, my, cam) → {level, levelName, country} | null
//   layer.setGrid(worldgrid.json)              the world hex grid (built here from its frequency, ~0.2 s)
//   layer.setFineGrid(worldgrid-180.json)      the fine level: fades in as you zoom in, built per face in view
//   layer.select(iso3) / layer.selected        the selected country (outline, panel, permalink)
//   layer.maskInset(g, vp)                     keep the U.S. map's cache canvas to the U.S. and its coast
//   layer.insetRings() → [Float32Array x, y …]  that outline, in map km (render/insetMask.js)
//   layer.glCanvas() → canvas | null           the globe's WebGL canvas (globeGL.js) to show under the 2D one; null:
//                                              everything is drawn into the 2D canvas (no WebGL, or it was lost)
//   layer.focusOf(iso3) → [x, y] | null        a country's label point in map km
//   layer.worldBox, layer.fitScale(w, h)       for the camera: the world in map km; the scale that fits the globe
//   layer.panMap(x, y, dxKm, dyKm) → [x, y]    camera.panMap: a pan turns the globe relative to the view
//   layer.zoomMap(…) → [x, y]                  camera.zoomMap: the point under the cursor stays put
//   layer.terrainOf(iso3) → [{level, name, color, cells}]   a country's hexes by altitude level
import { esc } from "../format.js";
import { makeGeodesic, toXYZ, toLonLat } from "../geo/geodesic.js";
import { R_EARTH_KM } from "../geo/projection.js";
import { createTerraceGL } from "./terraceGL.js";
import { createDrapeGL } from "./drapeGL.js";
import { createGlobeGL } from "./globeGL.js";
import { createSpriteGL } from "./spriteGL.js";
import { perf } from "../perf/perf.js";
import { faceCentre } from "../geo/geodesicFace.js";
import { LEVEL_FILLS, cellGeometry, cellFill, createFineBuilder } from "./fineMesh.js";
import { createFineHost } from "./fineWorker.js";
import { insetPath, applyInsetMask } from "./insetMask.js";

// The detailed map fades in between these zooms (× the home view's scale, which fits the U.S.).
const INSET_TO = 0.5, HEX_FULL = 0.8;

const FILLS = ["#cdbd8f", "#b9c28f", "#d3b690", "#a8b98e", "#c6a98a", "#bfb486", "#d6c79c"]; // by MAPCOLOR7
const BORDER = "rgba(70, 52, 30, 0.55)";
const SELECTED = "rgba(250, 214, 120, 0.95)";
const LABEL = "#3a2c18";
const LABEL_HALO = "rgba(245, 236, 210, 0.75)";
const SPACE = "#070d16";
const GLOBE_SEA = "#163a5c";
const RIM = "rgba(140, 190, 235, 0.35)";
// Altitude level colours (0 water is the sea), tinted toward the country's fill: LEVEL_FILLS and TINT in fineMesh.js.
const STEP_LIGHT = "rgba(255, 250, 230, 0.55)"; // terrace edges facing the north-west light
const STEP_SHADE = "rgba(40, 28, 14, 0.5)"; // and away from it
// Progressive detail: the fine world grid (worldgrid-180.json, 3× finer) fades in over the coarse one as the coarse
// cells grow on screen (their radius in px), built only for the icosahedron faces in view.
const FINE_FROM_PX = 9, FINE_TO_PX = 16;
const FACE_RADIUS = 37.4 * (Math.PI / 180); // a face's angular circumradius
// The camera tilts toward the south as you zoom in on the globe (3D terraces only), so the terraces' walls show, and
// back to straight down as you zoom in to where the detailed maps fade in (anywhere, the same at every place);
// level-to-level height is a few px whatever the zoom.
const TILT_MAX = 38 * (Math.PI / 180), TILT_FROM = 1.6, TILT_TO = 5; // zoom, × the scale that fits the globe
const LEVEL_PX = 2.6, LEVEL_MAX = 0.0025; // px per level on screen; at most this many radii per level

const D = Math.PI / 180;
const smooth = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
// Natural Earth's cut lines (the map's back meridian at 84°E, and the antimeridian splits of Russia and Fiji): edges
// along them are not borders and are not stroked.
const SEAMS = [84, -276, -180, 180];
const onSeam = (lon) => SEAMS.some((s) => Math.abs(lon - s) < 1e-6);

// Long edges (the 84°E cut through Russia, China and India is a single edge up to 23° long) are split into steps
// of at most MAX_EDGE_DEG along the great circle, so a projected edge follows the globe instead of cutting a chord
// (which, with one end clamped to the horizon, sliced a wedge out of the Arctic).
const MAX_EDGE_DEG = 1;
function densify(r) {
  const n = r.length / 2;
  const out = [];
  for (let k = 0; k < n; k++) {
    const lon = r[2 * k], lat = r[2 * k + 1];
    const k2 = (k + 1) % n;
    const lon2 = r[2 * k2], lat2 = r[2 * k2 + 1];
    out.push(lon, lat);
    const steps = Math.ceil(Math.max(Math.abs(lon2 - lon) * Math.cos(((lat + lat2) / 2) * D), Math.abs(lat2 - lat)) / MAX_EDGE_DEG);
    if (steps < 2) continue;
    const a = toXYZ(lon, lat), b = toXYZ(lon2, lat2);
    const om = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    if (om < 1e-9) continue;
    for (let i = 1; i < steps; i++) {
      const f = i / steps, sa = Math.sin((1 - f) * om) / Math.sin(om), sb = Math.sin(f * om) / Math.sin(om);
      const [plon, plat] = toLonLat(a[0] * sa + b[0] * sb, a[1] * sa + b[1] * sb, a[2] * sa + b[2] * sb);
      out.push(lon + ((plon - lon + 540) % 360) - 180, plat); // keep the ring's own lon (e.g. -276 on the cut)
    }
  }
  return out;
}

// Countries with a detailed map draped on the globe (today the U.S. hex map); the country panel says so.
export const DEFAULT_INSETS = { USA: { lon: -96, lat: 37.5 } };

// A ring set's bounding cap on the sphere: its centre (unit xyz) and angular radius r.
export function capOf(qs) {
  let x = 0, y = 0, z = 0;
  for (const q of qs) for (let k = 0; k < q.length; k += 5) { x += q[k]; y += q[k + 1]; z += q[k + 2]; }
  const l = Math.hypot(x, y, z);
  if (l < 1e-9) return Object.assign([1, 0, 0], { r: Math.PI }); // spread over the whole sphere
  const c = Object.assign([x / l, y / l, z / l], { r: 0 });
  for (const q of qs) for (let k = 0; k < q.length; k += 5) c.r = Math.max(c.r, angleBetween(c, [q[k], q[k + 1], q[k + 2]]));
  return c;
}
export function angleBetween(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
}

export function createWorldLayer(data, proj, { insets = DEFAULT_INSETS, webgl = true, onChange = () => {}, worker = true, direct = true } = {}) {
  const countries = (data?.countries || []).map((c) => ({
    ...c,
    fill: FILLS[((c.mapcolor || 1) - 1) % FILLS.length],
  }));
  // Each vertex once on the sphere (xyz) and once in Albers (map km); a frame is then a rotation and a lerp.
  let worldA = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of countries) {
    c.v = c.rings.map((r0) => {
      const r = densify(r0);
      const n = r.length / 2;
      const q = new Float64Array(n * 5); // x, y, z, albers x, albers y
      const seam = new Uint8Array(n); // edge k (k → k+1) lies on a cut line
      for (let k = 0; k < n; k++) {
        const lon = r[2 * k], lat = r[2 * k + 1];
        const [x, y, z] = toXYZ(lon, lat);
        const [ax, ay] = proj.albers(lon, lat);
        q.set([x, y, z, ax, ay], 5 * k);
        const k2 = (k + 1) % n;
        const lon2 = r[2 * k2];
        seam[k] = onSeam(lon) && onSeam(lon2) && Math.abs(lon - lon2) < 1e-6 ? 1 : 0;
        worldA = [Math.min(worldA[0], ax), Math.min(worldA[1], ay), Math.max(worldA[2], ax), Math.max(worldA[3], ay)];
      }
      return { q, seam };
    });
    c.focus = c.label && c.label[0] != null ? c.label : [c.rings[0][0], c.rings[0][1]];
    c.cap = capOf(c.v.map((r) => r.q));
  }
  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  let selected = "USA";

  let grid = null; // {cells, levels, owner, level}
  let cache = null; // {key, b, countries: [{c, fill: Path2D, edge: Path2D, rings}], terr}
  let shown = [];

  // The frame's projection: the globe centred on g, in km around the camera centre (x right, y down).
  function frameProjection(b, cam) {
    const f = viewFrameLonLat(b.g[0], b.g[1], b.tilt || 0);
    const { e, up, cv } = f;
    const sR = f.s * R_EARTH_KM;
    const [gx, gy] = [cam.x, cam.y];
    const R = R_EARTH_KM;
    // q: [x, y, z, …] at k → writes [px, py] to out at o; returns the depth (toward the viewer; < 0: behind).
    return function project(q, k, out, o) {
      const x = q[k], y = q[k + 1], z = q[k + 2];
      const dv = x * cv[0] + y * cv[1] + z * cv[2];
      let u = R * (x * e[0] + y * e[1] + z * e[2]), v = R * (x * up[0] + y * up[1] + z * up[2]) - sR;
      if (dv < 0) { // behind: onto the horizon (a circle about the sphere's centre, which sits sR below g)
        const vc = v + sR, s = R / (Math.hypot(u, vc) || 1);
        u *= s; v = vc * s - sR;
      }
      out[o] = gx + u;
      out[o + 1] = gy - v;
      return dv;
    };
  }

  let lastBlend = null;
  // A pan on the globe turns it, relative to the view: screen right and up are the view's east and north (the
  // globe stays north-up), then back into map km.
  function panMap(x, y, dx, dy) {
    const [glon, glat] = proj.albersInverse(x, y);
    const u = dx / R_EARTH_KM, v = -dy / R_EARTH_KM; // east, north (radians)
    // a turntable: east-west spins the globe about its axis (the centre keeps its latitude, so a pan near a pole
    // circles it instead of sliding off toward the equator), north-south tilts it
    if (Math.abs(u) < 1e-15 && Math.abs(v) < 1e-15) return [x, y];
    let lat = Math.max(-85, Math.min(85, glat + v / D));
    let lon = glon + u / D / Math.max(0.12, Math.cos(glat * D));
    lon = ((lon - proj.lon0 + 180) % 360 + 360) % 360 - 180 + proj.lon0;
    return proj.albers(lon, lat);
  }

  // The view's frame at map-km centre (x, y): its unit vectors and the screen rotation (as in frameProjection).
  function viewFrame(x, y, tilt = lastBlend?.tilt || 0) {
    const [glon, glat] = proj.albersInverse(x, y);
    return viewFrameLonLat(glon, glat, tilt);
  }
  // The view at centre g: c toward g, e east, nn north; tilted by `tilt` toward the south: up (screen up) and cv
  // (toward the viewer), and s = sin(tilt), g's own height on the tilted screen (subtracted, so g stays centred).
  function viewFrameLonLat(glon, glat, tilt = 0) {
    const cl = Math.cos(glat * D), sl = Math.sin(glat * D), co = Math.cos(glon * D), so = Math.sin(glon * D);
    const c = [cl * co, cl * so, sl], e = [-so, co, 0], nn = [-sl * co, -sl * so, cl];
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const up = [0, 1, 2].map((i) => nn[i] * ct + c[i] * st), cv = [0, 1, 2].map((i) => c[i] * ct - nn[i] * st);
    return { c, e, nn, up, cv, s: st, cr: 1, sr: 0 };
  }
  // screen-km offset (y down) of unit vector P from the view centre, and back (points past the rim go onto it)
  function offsetOf(f, P) {
    const dt = (a) => P[0] * a[0] + P[1] * a[1] + P[2] * a[2];
    const u = R_EARTH_KM * dt(f.e), v = R_EARTH_KM * (dt(f.up) - f.s);
    return [u * f.cr - v * f.sr, -u * f.sr - v * f.cr];
  }
  function pointAt(f, ox, oy) {
    let u = (ox * f.cr - oy * f.sr) / R_EARTH_KM, v = (-ox * f.sr - oy * f.cr) / R_EARTH_KM + f.s;
    const r = Math.hypot(u, v);
    if (r > 1) { u /= r; v /= r; }
    const z = Math.sqrt(Math.max(0, 1 - u * u - v * v));
    return [0, 1, 2].map((i) => z * f.cv[i] + u * f.e[i] + v * f.up[i]);
  }
  // A zoom on the globe keeps the globe point under the cursor fixed: find the centre that puts that point at its new
  // screen offset. A first guess turns along the cursor's direction by the difference of the two arcs (orthographic:
  // offset r ↔ arc asin(r / R)); a few corrections then absorb the globe staying north-up as it turns.
  function zoomMap(x, y, ox, oy, ox2, oy2) {
    if (!lastBlend) return [x + ox - ox2, y + oy - oy2];
    const R = R_EARTH_KM;
    const r = Math.hypot(ox, oy), r2 = Math.hypot(ox2, oy2);
    if (r < 1e-9) return [x, y];
    const P = pointAt(viewFrame(x, y), ox, oy);
    // the zoom changes the tilt too: the new scale is the old one × |o| / |o2|
    const L = lastBlend;
    const tilt2 = L.w ? tiltFor((L.scale * r) / Math.max(1e-9, r2), L.w, L.h, L.fit) : L.tilt || 0;
    const arc = (q) => R * Math.asin(Math.min(1, q / R));
    const k = (arc(r) - arc(r2)) / r;
    let [nx, ny] = panMap(x, y, ox * k, oy * k);
    for (let i = 0; i < 4; i++) {
      const f = viewFrame(nx, ny, tilt2);
      const [gx, gy] = offsetOf(f, P);
      const ex = gx - ox2, ey = gy - oy2;
      if (Math.hypot(ex, ey) < 0.5) break;
      const depth = Math.max(0.3, P[0] * f.cv[0] + P[1] * f.cv[1] + P[2] * f.cv[2]); // how much a turn moves the point
      [nx, ny] = panMap(nx, ny, ex / depth, ey / depth);
    }
    return [nx, ny];
  }

  // One WebGL context for the globe, drawn straight to its own canvas in the page (globeGL.js): the terraces, the fine
  // grid and the drape draw into it. Without it (direct: false, or it failed or was lost) each has a context of its
  // own and is copied into the 2D canvas, as before.
  let globe = null, globeTried = false;
  function shared() {
    if (!webgl || !direct) return null;
    if (!globeTried) {
      globeTried = true;
      try {
        globe = createGlobeGL({ space: SPACE, sea0: "#21507a", sea1: GLOBE_SEA });
      } catch (err) {
        console.warn("globe: WebGL unavailable", err);
        globe = null;
      }
      if (globe) perf.addContext("globe", globe.gl);
    }
    if (globe?.lost) {
      // back to a context per renderer: the ones made on the shared context go with it
      globe = null;
      direct = false;
      gl = null; // rebuilt on its own context
      glTried = false;
      cache = null;
      glFine = null;
      glFineTried = false;
      drapeGL = null;
      drapeTried = false;
      onChange();
    }
    return globe;
  }

  // The terraces' WebGL renderer, made on first use; null where WebGL is unavailable (or was lost): Canvas 2D then.
  let gl = null, glTried = false;
  function terraceGL() {
    if (!webgl || !grid) return null;
    if (!glTried) {
      glTried = true;
      try {
        const sh = shared();
        gl = perf.time("terraces mesh build", () => createTerraceGL(grid.cells, (j) => (j < 0 ? 99 : grid.level[j]), (j) => grid.owner[j], sh));
        if (gl && !sh) perf.addContext("terraces", gl.gl);
      } catch (err) {
        console.warn("world terraces: WebGL unavailable, using Canvas 2D", err);
        gl = null;
      }
    }
    if (gl?.lost) {
      gl = null;
      cache = null; // rebuild with the 2D terrace paths
    }
    return gl;
  }

  // Keep an inset's detailed map (drawn into g, a canvas covering map-km box vp at vp.s px/km × vp.dpr) to its own
  // country and a little coast around it; the edge is soft, and beyond it the world layer shows. The map's own
  // drawing of the neighbours (in the U.S. map, Canada and Mexico greyed out) is never seen.
  const maskPaths = new Map();
  // The country's outline in map km, as rings of x, y (for the map renderer's worker too).
  function insetRings(iso3 = "USA") {
    const c = byIso.get(iso3);
    if (!c) return null;
    return c.v.map(({ q }) => {
      const r = new Float32Array((q.length / 5) * 2);
      for (let k = 0, j = 0; k < q.length; k += 5, j += 2) { r[j] = q[k + 3]; r[j + 1] = q[k + 4]; }
      return r;
    });
  }
  function maskInset(g, vp, iso3 = "USA") {
    if (!maskPaths.has(iso3)) {
      const rings = insetRings(iso3);
      if (!rings) return;
      maskPaths.set(iso3, insetPath(rings));
    }
    applyInsetMask(g, vp, maskPaths.get(iso3));
  }

  // The detailed maps' opacity at a scale (home = the scale that fits the U.S.).
  const hexAt = (scale, home) => smooth(Math.log(INSET_TO), Math.log(HEX_FULL), Math.log(Math.max(1e-9, scale / (home || 1))));
  // The camera's tilt at a scale: none zoomed out to the whole globe, up to TILT_MAX at middle zooms, none again
  // zoomed in to the detailed maps.
  function tiltFor(scale, w, h, home) {
    const z = Math.log(Math.max(1e-9, scale / fitScale(w, h)));
    return TILT_MAX * smooth(Math.log(TILT_FROM), Math.log(TILT_TO), z) * (1 - hexAt(scale, home));
  }

  function blend(cam) {
    const g = proj.albersInverse(cam.x, cam.y);
    const hex = hexAt(cam.scale, cam.fitScale);
    // the tilt, with the 3D terraces only (the 2D fallback stays straight down)
    const tilt = grid && terraceGL() ? tiltFor(cam.scale, cam.w, cam.h, cam.fitScale) : 0;
    const cv = viewFrameLonLat(g[0], g[1], tilt).cv;
    return (lastBlend = { t: 0, hex, g, tilt, cv, x: cam.x, y: cam.y, scale: cam.scale, w: cam.w, h: cam.h, fit: cam.fitScale });
  }

  // cam.proj: map km ↔ screen through the globe (points on the far side go far off screen).
  function camFrame(cam) {
    const L = lastBlend;
    if (L && L.x === cam.x && L.y === cam.y && L.scale === cam.scale && L.w === cam.w) return L.frame ||= viewFrame(cam.x, cam.y, L.tilt);
    const tilt = grid && terraceGL() ? tiltFor(cam.scale, cam.w, cam.h, cam.fitScale) : 0;
    return viewFrame(cam.x, cam.y, tilt);
  }
  const camProj = {
    toScreen(cam, x, y) {
      const f = camFrame(cam);
      const [lon, lat] = proj.albersInverse(x, y);
      const P = toXYZ(lon, lat);
      if (P[0] * f.cv[0] + P[1] * f.cv[1] + P[2] * f.cv[2] < 0) return [-1e6, -1e6];
      const [ox, oy] = offsetOf(f, P);
      return [cam.w / 2 + ox * cam.scale, cam.h / 2 + oy * cam.scale];
    },
    toWorld(cam, sx, sy) {
      const f = camFrame(cam);
      const P = pointAt(f, (sx - cam.w / 2) / cam.scale, (sy - cam.h / 2) / cam.scale);
      const [lon, lat] = toLonLat(P[0], P[1], P[2]);
      return proj.albers(unwrap(lon), lat);
    },
  };

  // Flat maps draped on the globe (WebGL); without WebGL the caller draws them flat itself.
  let drapeGL = null, drapeTried = false;
  const albersXYZ = (x, y) => {
    const [lon, lat] = proj.albersInverse(x, y);
    return toXYZ(lon, lat);
  };
  function canDrape() {
    if (!webgl) return false;
    if (!drapeTried) {
      drapeTried = true;
      const sh = shared();
      try { drapeGL = createDrapeGL(sh); } catch (err) { drapeGL = null; }
      if (drapeGL && !sh) perf.addContext("drape", drapeGL.gl);
    }
    if (drapeGL?.lost) drapeGL = null;
    return !!drapeGL;
  }
  // Screen-space sprites (the city banners) in the shared context, over the globe and the drape; false: not drawn
  // (no shared context), the caller draws them in 2D.
  let spriteGL = null, spriteFor = null;
  function drawSprites(list, cam, dpr) {
    const sh = shared();
    if (!sh) return false;
    if (spriteFor !== sh) {
      spriteFor = sh;
      try { spriteGL = createSpriteGL(sh); } catch (err) { console.warn("sprites: WebGL failed", err); spriteGL = null; }
    }
    if (!spriteGL) return false;
    const up0 = spriteGL.uploads;
    spriteGL.draw(list, { w: cam.w, h: cam.h, dpr });
    perf.count("banner sprite uploads", spriteGL.uploads - up0);
    return true;
  }
  function drawDrape(ctx, cam, b, layers) {
    if (!canDrape()) return false;
    const f = viewFrameLonLat(b.g[0], b.g[1], b.tilt || 0);
    const dpr = ctx.getTransform().a || 1;
    const up0 = drapeGL.uploads, bytes0 = drapeGL.uploadBytes;
    const img = drapeGL.render({ e: f.e, up: f.up, cv: f.cv, s: f.s, w: cam.w, h: cam.h, dpr, scale: cam.scale, R: R_EARTH_KM },
      layers.map((l) => l && { ...l, toXYZ: albersXYZ }));
    perf.count("drape texture uploads", drapeGL.uploads - up0);
    perf.count("drape upload MB", (drapeGL.uploadBytes - bytes0) / 1e6);
    if (!img) return !drapeGL.lost && !!shared(); // drawn into the shared context
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
    return true;
  }

  function build(b, cam) {
    const project = frameProjection(b, cam);
    const tmp = new Float64Array(2);
    const cs = [];
    // Zoomed in, only what is near the view's centre can be on screen: skip the rest before projecting it.
    const cv = b.cv || toXYZ(b.g[0], b.g[1]);
    const reach = viewReach(b);
    for (const c of countries) {
      if (reach < Math.PI && angleBetween(cv, c.cap) > reach + c.cap.r) continue;
      const fill = new Path2D(), edge = new Path2D();
      let front = false;
      const rings = c.v.map(({ q, seam }) => {
        const n = q.length / 5;
        const r = new Float64Array(n * 2);
        r.front = new Uint8Array(n);
        for (let k = 0; k < n; k++) {
          if (project(q, 5 * k, r, 2 * k) > 0) front = r.front[k] = 1;
        }
        for (let k = 0; k < n; k++) {
          if (k === 0) fill.moveTo(r[0], r[1]); else fill.lineTo(r[2 * k], r[2 * k + 1]);
          const k2 = (k + 1) % n;
          // stroke only the visible, real-border edges
          if (!seam[k] && r.front[k] && r.front[k2]) {
            edge.moveTo(r[2 * k], r[2 * k + 1]);
            edge.lineTo(r[2 * k2], r[2 * k2 + 1]);
          }
        }
        fill.closePath();
        return r;
      });
      if (front) cs.push({ c, fill, edge, rings, focus: projectLonLat(project, c.focus, tmp) });
    }
    let terr = null;
    if (grid) {
      const fills = new Map();
      const light = new Path2D(), shade = new Path2D();
      const centres = [];
      const pts = new Float64Array(14);
      const ctr = new Float64Array(2);
      const paths = !terraceGL();
      const cosReach = Math.cos(Math.min(Math.PI / 2, reach + 0.03));
      for (const cell of grid.cells) {
        if (dot(cell.p, 0, b) < Math.max(0.02, cosReach)) continue; // the far side, and (zoomed in) off screen
        project(cell.p, 0, ctr, 0);
        centres.push(cell, ctr[0], ctr[1]);
        if (!paths) continue;
        const m = cell.k;
        for (let d = 0; d < m; d++) project(cell.q, 5 * d, pts, 2 * d);
        let path = fills.get(cell.fill);
        if (!path) fills.set(cell.fill, (path = new Path2D()));
        path.moveTo(pts[0], pts[1]);
        for (let d = 1; d < m; d++) path.lineTo(pts[2 * d], pts[2 * d + 1]);
        path.closePath();
        for (let d = 0; d < m; d++) {
          const j = cell.edgeNb[d];
          if (grid.level[j] >= cell.level) continue;
          const d2 = (d + 1) % m;
          const mx = (pts[2 * d] + pts[2 * d2]) / 2 - ctr[0], my = (pts[2 * d + 1] + pts[2 * d2 + 1]) / 2 - ctr[1];
          const p = -mx - my > 0 ? light : shade; // faces up-left: lit
          p.moveTo(pts[2 * d], pts[2 * d + 1]);
          p.lineTo(pts[2 * d2], pts[2 * d2 + 1]);
        }
      }
      terr = { fills, light, shade, centres };
    }
    cache = { key: cacheKey(b), b, countries: cs, terr };
  }

  // The arc (radians) from the view's centre beyond which nothing is on screen (π: no limit). A point θ away shows
  // about R·sinθ from the centre, foreshortened by the tilt at most by cos(tilt), and the view's corner is halfDiag away.
  // Rounded up to a step, so it can key the cache.
  function viewReach(b) {
    const halfDiag = Math.hypot(b.w, b.h) / 2 / b.scale / R_EARTH_KM / Math.cos(b.tilt || 0);
    if (!(halfDiag < 0.95)) return Math.PI;
    return Math.min(Math.PI, Math.ceil((Math.asin(halfDiag) + (b.tilt || 0) + 0.05) * 40) / 40);
  }

  // depth of an xyz point (q at k) toward the globe centre g
  function dot(q, k, b) {
    const cv = b.cv || toXYZ(b.g[0], b.g[1]);
    return q[k] * cv[0] + q[k + 1] * cv[1] + q[k + 2] * cv[2];
  }
  function projectLonLat(project, [lon, lat], out) {
    const [x, y, z] = toXYZ(lon, lat);
    const [ax, ay] = proj.albers(lon, lat);
    const d = project([x, y, z, ax, ay], 0, out, 0);
    return [out[0], out[1], d];
  }
  const cacheKey = (b) => `${b.g[0].toFixed(5)},${b.g[1].toFixed(5)},${(b.tilt || 0).toFixed(4)}|${grid ? 1 : 0}|${viewReach(b)}`;
  // The layer's own 2D geometry is in km around the camera centre, on a flat screen: not through cam.proj.
  const scr = (cam, x, y) => [(x - cam.x) * cam.scale + cam.w / 2, (y - cam.y) * cam.scale + cam.h / 2];
  const wld = (cam, sx, sy) => [(sx - cam.w / 2) / cam.scale + cam.x, (sy - cam.h / 2) / cam.scale + cam.y];

  function draw(ctx, cam, b, { labels = true } = {}) {
    if (perf.begin("world")) {
      if (!cache || cache.key !== cacheKey(b)) {
        perf.begin("world.build");
        build(b, cam);
        perf.count("globe path builds");
        perf.end("world.build");
      }
    } else if (!cache) build(b, cam);
    const k = cam.scale;
    const [vx0, vy0] = wld(cam, 0, 0), [vx1, vy1] = wld(cam, cam.w, cam.h);
    const view = { x0: vx0, y0: vy0, x1: vx1, y1: vy1 };
    const pad = 20 / k;
    shown = cache.countries.filter(({ rings }) => rings.some((r) => {
      for (let i = 0; i < r.length; i += 2) {
        if (r[i] > view.x0 - pad && r[i] < view.x1 + pad && r[i + 1] > view.y0 - pad && r[i + 1] < view.y1 + pad) return true;
      }
      return false;
    }));
    const dpr = ctx.getTransform().a || 1; // the caller's css px → device px
    const globeA = 1;
    // Space around the globe, and the globe's sea, fading as the inset takes over.
    // the sphere's centre: below g by sin(tilt) radii (turned with the view toward Albers)
    const sR = Math.sin(b.tilt || 0) * R_EARTH_KM;
    const [sx, sy] = scr(cam, cam.x, cam.y + sR);
    const sh = shared();
    if (sh) {
      sh.begin({ w: cam.w, h: cam.h, dpr, cx: sx, cy: sy, r: R_EARTH_KM * k }); // the GL canvas, under the 2D one
    } else if (globeA > 0.01) {
      const rpx = R_EARTH_KM * k;
      ctx.save();
      ctx.globalAlpha = globeA;
      ctx.fillStyle = SPACE;
      ctx.fillRect(0, 0, cam.w, cam.h);
      ctx.beginPath();
      ctx.arc(sx, sy, rpx, 0, 2 * Math.PI);
      const grad = ctx.createRadialGradient(sx - rpx * 0.3, sy - rpx * 0.3, rpx * 0.1, sx, sy, rpx);
      grad.addColorStop(0, "#21507a");
      grad.addColorStop(1, GLOBE_SEA);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = RIM;
      ctx.stroke();
      ctx.restore();
    }
    perf.end("world");
    const rpx = grid ? grid.R * k : 0;
    // With WebGL the world on the globe is one 3D mesh: the cells are the land, borders run along their edges. The 2D
    // country polygons stay only for hit-testing and labels (and the no-WebGL fallback below).
    const tgl = grid ? terraceGL() : null;
    ctx.save();
    ctx.transform(k, 0, 0, k, cam.w / 2 - cam.x * k, cam.h / 2 - cam.y * k); // map km → css px
    ctx.lineJoin = "round";
    if (!tgl) {
      for (const s of shown) {
        ctx.fillStyle = s.c.fill;
        ctx.fill(s.fill, "evenodd");
      }
    }
    if (tgl) {
      const f = viewFrameLonLat(b.g[0], b.g[1], b.tilt || 0);
      const sel = byIso.get(selected) || null;
      const view = {
        e: f.e, up: f.up, cv: f.cv, s: f.s, scale: k, w: cam.w, h: cam.h, dpr, R: R_EARTH_KM,
        radial: Math.min(LEVEL_MAX, LEVEL_PX / k / R_EARTH_KM),
        borders: true, outline: b.hex < 0.5,
      };
      // progressive detail: the coarse terraces, then the fine ones fading in over them (the coarse fade out only
      // once the fine cover the land, so the land never thins out mid-fade)
      const fa = perf.runs("fine") ? fineAlpha(cam) : 0;
      let fgl = null;
      let ready = true;
      if (fa > 0) {
        perf.begin("fine mesh");
        const faces = fineInView(b);
        fgl = fineGL(faces);
        ready = fineReady(faces);
        perf.end("fine mesh");
      }
      const layers = [];
      // the coarse terraces stay under the fine ones until every face in view has arrived (no holes meanwhile)
      if (!fgl || fa < 1 || !ready) layers.push([tgl, fgl && ready ? 1 - smooth(0.6, 1, fa) : 1, "terraces"]);
      if (fgl) layers.push([fgl, fa, "fine"]);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const [r, a, pass] of layers) {
        if (a <= 0.003) continue;
        if (perf.begin(pass)) {
          r.setSelected(sel);
          const img = r.render(view, a); // null: drawn into the shared context
          if (img) {
            ctx.globalAlpha = a;
            ctx.drawImage(img, 0, 0);
          }
        }
        perf.end(pass);
      }
      ctx.restore();
    } else if (cache.terr && rpx >= 0.6) {
      for (const [fill, path] of cache.terr.fills) {
        ctx.fillStyle = fill;
        ctx.fill(path);
      }
      if (rpx >= 2.5) {
        ctx.lineCap = "round";
        ctx.lineWidth = Math.min(2.2, 0.35 + rpx * 0.12) / k;
        ctx.strokeStyle = STEP_SHADE;
        ctx.stroke(cache.terr.shade);
        ctx.strokeStyle = STEP_LIGHT;
        ctx.stroke(cache.terr.light);
      }
    }
    if (!tgl) {
      ctx.lineWidth = 0.8 / k;
      ctx.strokeStyle = BORDER;
      for (const s of shown) ctx.stroke(s.edge);
      const sel = shown.find((s) => s.c.iso3 === selected);
      if (sel && b.hex < 0.5) {
        ctx.lineWidth = 2 / k;
        ctx.strokeStyle = SELECTED;
        ctx.stroke(sel.edge);
      }
    }
    ctx.restore();
    if (labels && perf.begin("labels")) {
      ctx.save();
      drawLabels(ctx, cam, b);
      ctx.restore();
    }
    perf.end("labels");
  }

  // A world grid's levels and owners from its worldgrid json (null if it doesn't match a grid of that frequency).
  function gridData(gdata) {
    const n = gdata?.grid?.frequency;
    if (!n || !gdata.level || gdata.level.length !== 10 * n * n + 2) return null;
    const level = Uint8Array.from(gdata.level, (ch) => ch.charCodeAt(0) - 48);
    const owner = new Array(level.length).fill(null);
    let i = 0;
    for (const [run, k] of gdata.country_runs) {
      const c = k >= 0 ? byIso.get(gdata.countries[k]) || null : null;
      for (let m = 0; m < run; m++) owner[i++] = c;
    }
    return { n, level, owner, R: R_EARTH_KM * Math.sqrt((4 * Math.PI) / level.length / 2.6), levels: gdata.levels || [] };
  }

  // A cell (or a face's piece of one) for drawing: centre and corners on the sphere and in Albers, its neighbour
  // across each edge (-1: an edge inside the cell), level, country and fill.
  const unwrap = (lon) => ((lon - proj.lon0 + 180) % 360 + 360) % 360 - 180 + proj.lon0;
  function makeCell(i, px, py, pz, ring, edgeNb, level, c, fills) {
    const { p, q, k } = cellGeometry(proj, px, py, pz, ring);
    return { i, p, q, k, edgeNb, level, c, fill: cellFill(fills, level, c?.fill) };
  }

  function setGrid(gdata) {
    const gd = gridData(gdata);
    if (!gd) return;
    const geo = makeGeodesic(gd.n);
    const { level, owner } = gd;
    const fills = new Map();
    const cells = [];
    const P = geo.points;
    for (let j = 0; j < geo.size; j++) {
      if (!level[j]) continue;
      const cr = geo.corners[j];
      const m = cr.length / 3;
      const edgeNb = new Int32Array(m);
      for (let d = 0; d < m; d++) {
        // the neighbour across edge d → d+1: the one nearest the edge's midpoint
        const d2 = (d + 1) % m;
        const mx = cr[3 * d] + cr[3 * d2], my = cr[3 * d + 1] + cr[3 * d2 + 1], mz = cr[3 * d + 2] + cr[3 * d2 + 2];
        let best = -1, bd = -Infinity;
        for (const nb of geo.neighbours[j]) {
          const s = P[3 * nb] * mx + P[3 * nb + 1] * my + P[3 * nb + 2] * mz;
          if (s > bd) { bd = s; best = nb; }
        }
        edgeNb[d] = best;
      }
      cells.push(makeCell(j, P[3 * j], P[3 * j + 1], P[3 * j + 2], cr, edgeNb, level[j], owner[j], fills));
    }
    if (gl) gl.dispose(); // the old mesh's buffers (and its own context, if it has one) go with it
    gl = null;
    glTried = false;
    grid = { ...gd, cells }; // R: cell "radius" in km, for when to draw the terrace steps
    cache = null;
  }

  // The fine level: its data here; its faces' meshes from a worker (fineWorker.js), the faces in view first, the
  // rest in the background. Each face comes back as GL arrays (uploaded as one chunk of the fine GL) and its cells'
  // centres and grid indices (for cellAt). Without workers the same builder runs here, a face per idle slot.
  let fine = null; // {n, level, owner, R, levels, centres: Map(face → {centres, idx}), pending: Set, key, list}
  let fineHost = null; // {post(msg)}
  const countryId = new Map(countries.map((c, k) => [c, k + 1])); // 1-based; 0: none
  function setFineGrid(gdata) {
    const gd = gridData(gdata);
    if (!gd) return;
    fine = { ...gd, centres: new Map(), pending: new Set(), key: "", list: [], outlines: new Map(), outlineId: 0 };
    const owner = Int32Array.from(gd.owner, (c) => (c ? countryId.get(c) : 0));
    const ownerFills = [null, ...countries.map((c) => c.fill)];
    const init = { type: "init", n: gd.n, level: gd.level, owner, ownerFills, projection: proj.params };
    fineHost?.close();
    fineHost = startFineHost(init, onFineMessage);
    fine.pending = new Set(Array.from({ length: 20 }, (_, f) => f)); // the host builds them all, wanted ones first
    if (lastBlend) wantFaces(facesInView(lastBlend));
  }
  // The worker, or (no module workers) the same host on this thread.
  function startFineHost(init, onMessage) {
    const local = () => {
      const handle = createFineHost((msg) => setTimeout(() => onMessage({ ...msg, local: true }), 0));
      const post = (msg) => setTimeout(() => handle(msg), 0);
      post(init);
      return { post, close() {} };
    };
    if (!worker || typeof Worker === "undefined") return local();
    try {
      const w = new Worker(new URL("./fineWorker.js", import.meta.url), { type: "module" });
      let fell = null;
      const host = {
        post: (msg) => (fell ? fell.post(msg) : w.postMessage(msg)),
        close: () => w.terminate(),
      };
      w.onmessage = (e) => onMessage(e.data);
      w.onerror = (e) => { // a browser without module workers: build here instead
        console.warn("fine grid worker failed; building on the main thread", e.message || e);
        w.terminate();
        fell = local();
        if (fine) fell.post({ type: "want", faces: fine.list });
      };
      w.postMessage(init);
      return host;
    } catch (err) {
      return local();
    }
  }
  function onFineMessage(m) {
    if (!fine) return;
    if (m.type === "face") {
      perf.task(m.local ? "fine face build (main thread)" : "fine face build (worker)", m.ms);
      fine.pending.delete(m.f);
      fine.centres.set(m.f, { centres: m.centres, idx: m.idx });
      const g = ensureFineGL();
      if (g) perf.time("fine face upload", () => g.prepareArrays(m.f, m));
      if (fine.list.includes(m.f)) {
        fine.dirty = true;
        onChange();
      }
    } else if (m.type === "outline") {
      if (m.id === fine.outlineId) {
        fine.outlines.set(m.f, m.data);
        onChange();
      }
    }
  }
  // Ask for faces not in GL (never built, or dropped from its cache) that aren't on their way.
  function wantFaces(faces) {
    const g = ensureFineGL();
    const missing = faces.filter((f) => !(g ? g.has(f) : fine.centres.has(f)) && !fine.pending.has(f));
    const order = faces.filter((f) => fine.pending.has(f) || missing.includes(f));
    for (const f of missing) fine.pending.add(f);
    if (order.length) fineHost?.post({ type: "want", faces: order, rebuild: missing });
  }
  function facesInView(b) {
    const c = toXYZ(b.g[0], b.g[1]);
    const halfDiag = Math.hypot(b.w, b.h) / 2 / b.scale / R_EARTH_KM; // radians of arc, roughly
    const reach = Math.min(Math.PI, Math.asin(Math.min(1, halfDiag)) + FACE_RADIUS + 0.05);
    const faces = [];
    for (let f = 0; f < 20; f++) {
      const fc = faceCentre(f);
      if (fc[0] * c[0] + fc[1] * c[1] + fc[2] * c[2] > Math.cos(reach)) faces.push(f);
    }
    return faces;
  }
  // The faces in view; whether all of them are drawn yet.
  function fineInView(b) {
    const faces = facesInView(b);
    const key = faces.join(",");
    if (key !== fine.key) {
      fine.key = key;
      fine.list = faces;
      fine.dirty = true;
    }
    const g = ensureFineGL();
    if (fine.dirty || faces.some((f) => !(g ? g.has(f) : fine.centres.has(f)))) wantFaces(faces);
    return faces;
  }
  const fineReady = (faces) => faces.every((f) => (glFine ? glFine.has(f) : fine.centres.has(f)));
  // How far the fine level has faded in (0 … 1), from the coarse cells' size on screen.
  const fineAlpha = (cam) => (fine && grid ? smooth(FINE_FROM_PX, FINE_TO_PX, grid.R * cam.scale) : 0);
  let glFine = null, glFineTried = false;
  function ensureFineGL() {
    if (!webgl || !fine) return null;
    if (!glFineTried) {
      glFineTried = true;
      try {
        const sh = shared();
        glFine = createTerraceGL([], () => 0, () => null, sh);
        if (glFine) {
          if (!sh) perf.addContext("fine", glFine.gl);
          // the selected country's outline on a face, from the worker (null until it arrives)
          glFine.outlineOf = (f, sel) => {
            const id = sel ? countryId.get(sel) || 0 : 0;
            if (id !== fine.outlineId) {
              fine.outlineId = id;
              fine.outlines = new Map();
            }
            if (!id) return new Float32Array(0);
            const have = fine.outlines.get(f);
            if (have) return have;
            if (have === undefined) {
              fine.outlines.set(f, null); // asked
              fineHost?.post({ type: "outline", f, id });
            }
            return null;
          };
        }
      } catch (err) {
        glFine = null;
      }
    }
    if (glFine?.lost) glFine = null;
    return glFine;
  }
  // The fine level's GL, drawing the faces in view that have arrived.
  function fineGL(faces) {
    const g = ensureFineGL();
    if (g && fine.dirty) {
      g.setChunks(faces.map((f) => ({ key: f })));
      fine.dirty = false;
    }
    return g;
  }

  // Country names, the most prominent first (Natural Earth LABELRANK), more as you zoom in; no two overlap.
  // avoid: [{x, y, w, h}] css px boxes (banners) no label may overlap
  function drawLabels(ctx, cam, b, avoid = null) {
    const zoom = cam.scale / fitScale(cam.w, cam.h); // 1 = the whole globe on screen
    const maxRank = zoom < 1.3 ? 2 : zoom < 2.2 ? 3 : zoom < 4 ? 4 : zoom < 7 ? 5 : 6;
    // an inset country's own name sits under its detailed map: it fades out as the map fades in
    const under = (c) => b.hex > 0.98 && !!insets[c.iso3];
    const list = shown.filter((s) => s.c.label && (s.c.labelrank ?? 9) <= maxRank && s.focus[2] > 0.25 && !under(s.c))
      .sort((a, c) => (a.c.labelrank ?? 9) - (c.c.labelrank ?? 9) || (c.c.pop || 0) - (a.c.pop || 0));
    const placed = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const { c, focus } of list) {
      const size = c.labelrank <= 2 ? 13 : c.labelrank <= 3 ? 11.5 : 10.5;
      ctx.font = `${size}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
      const text = c.name.toUpperCase();
      const [x, y] = scr(cam, focus[0], focus[1]);
      const wpx = ctx.measureText(text).width + text.length * 1.2;
      const box = [x - wpx / 2 - 3, y - size / 2 - 2, x + wpx / 2 + 3, y + size / 2 + 2];
      if (box[2] < 0 || box[0] > cam.w || box[3] < 0 || box[1] > cam.h) continue;
      if (placed.some((p) => box[0] < p[2] && p[0] < box[2] && box[1] < p[3] && p[1] < box[3])) continue;
      if (avoid?.some((r) => box[0] < r.x + r.w && r.x < box[2] && box[1] < r.y + r.h && r.y < box[3])) continue;
      placed.push(box);
      ctx.letterSpacing = "1.2px";
      ctx.globalAlpha = insets[c.iso3] ? 1 - b.hex : 1;
      ctx.lineWidth = 3;
      ctx.strokeStyle = LABEL_HALO;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = c.iso3 === selected ? "#5a3a08" : LABEL;
      ctx.fillText(text, x, y);
      ctx.globalAlpha = 1;
    }
    ctx.letterSpacing = "0px";
  }

  function hit(mx, my, cam) {
    const [x, y] = wld(cam, mx, my);
    if (cache) { // off the globe's disk: nothing
      const sR = Math.sin(cache.b.tilt || 0) * R_EARTH_KM;
      if (Math.hypot(x - cam.x, y - cam.y - sR) > R_EARTH_KM) return null;
    }
    for (let k = shown.length - 1; k >= 0; k--) {
      const { c, rings } = shown[k];
      let inside = false;
      for (const s of rings) {
        for (let i = 0, j = s.length - 2; i < s.length; j = i, i += 2) {
          const yi = s[i + 1], yj = s[j + 1];
          if ((yi > y) !== (yj > y) && x < ((s[j] - s[i]) * (y - yi)) / (yj - yi) + s[i]) inside = !inside;
        }
      }
      if (inside) return c;
    }
    return null;
  }

  function cellAt(mx, my, cam) {
    if (!cache?.terr) return null;
    const [x, y] = wld(cam, mx, my);
    const cs = cache.terr.centres;
    let best = null, bd = Infinity;
    for (let i = 0; i < cs.length; i += 3) {
      const d = (cs[i + 1] - x) ** 2 + (cs[i + 2] - y) ** 2;
      if (d < bd) { bd = d; best = cs[i]; }
    }
    if (!best || bd > (grid.R * 1.5) ** 2) return null;
    // zoomed in far enough for the fine level: the fine cell under the cursor, near the coarse one
    if (fine && fineAlpha(cam) >= 0.5 && lastBlend && fine.list.some((f) => fine.centres.has(f))) {
      const project = frameProjection(lastBlend, cam);
      const out = new Float64Array(2);
      const bp = best.p;
      let fb = -1, fd = Infinity;
      for (const f of fine.list) {
        const fc = fine.centres.get(f);
        if (!fc) continue;
        const { centres: P, idx } = fc;
        for (let k = 0; k < idx.length; k++) {
          const o = 3 * k;
          if (Math.abs(P[o] - bp[0]) + Math.abs(P[o + 1] - bp[1]) + Math.abs(P[o + 2] - bp[2]) > 0.06) continue;
          if (project(P, o, out, 0) < 0) continue;
          const d = (out[0] - x) ** 2 + (out[1] - y) ** 2;
          if (d < fd) { fd = d; fb = idx[k]; }
        }
      }
      if (fb < 0 || fd > (fine.R * 1.6) ** 2) return null;
      const level = fine.level[fb];
      return { level, levelName: fine.levels[level]?.name, country: fine.owner[fb] };
    }
    return { level: best.level, levelName: grid.levels[best.level]?.name, country: best.c };
  }

  /** A country's world hexes by altitude level: [{level, name, color, cells}] for levels 1..7, or null. */
  function terrainOf(iso3) {
    if (!grid) return null;
    const n = new Array(8).fill(0);
    for (const cell of grid.cells) if (cell.c?.iso3 === iso3) n[cell.level]++;
    return n.map((cells, level) => ({ level, name: grid.levels[level]?.name || `Level ${level}`, color: LEVEL_FILLS[level], cells })).slice(1);
  }

  function fitScale(w, h) {
    return (Math.min(w, h) * 0.46) / R_EARTH_KM;
  }

  function focusOf(iso3) {
    const c = byIso.get(iso3);
    if (!c) return null;
    let lon = c.focus[0];
    lon = ((lon - proj.lon0 + 180) % 360 + 360) % 360 - 180 + proj.lon0;
    return proj.albers(lon, c.focus[1]);
  }

  return {
    blend, draw, drawDrape, drawSprites,
    drawLabels(ctx, cam, b, avoid) {
      if (!perf.begin("labels")) return perf.end("labels");
      ctx.save();
      drawLabels(ctx, cam, b, avoid);
      ctx.restore();
      perf.end("labels");
    }, canDrape, camProj, hit, cellAt, setGrid, fitScale, focusOf, panMap, zoomMap, terrainOf, countries, insets,
    select(iso3) { if (byIso.has(iso3)) { selected = iso3; cache = null; } },
    get selected() { return selected; },
    hasInset: (iso3) => !!insets[iso3],
    maskInset,
    insetRings,
    glCanvas: () => shared()?.canvas || null,
    setFineGrid,
    // for the profiler's snapshot
    stats: () => ({
      countriesShown: shown.length, coarseCells: grid?.cells?.length ?? 0, coarseVertices: gl?.vertices ?? 0,
      fineFacesBuilt: fine ? fine.centres.size : 0, fineCellsInView: fine ? fine.list.reduce((n, f) => n + (fine.centres.get(f)?.idx.length ?? 0), 0) : 0, fineVertices: glFine?.vertices ?? 0,
      drapeUploads: drapeGL?.uploads ?? 0,
      glCanvas: gl?.canvas ? [gl.canvas.width, gl.canvas.height] : null,
    }),
    worldBox: { x0: worldA[0], y0: worldA[1], x1: worldA[2], y1: worldA[3] },
  };
}

/** Tooltip html for a country (Natural Earth's rough estimates until the country data pipeline, data-t100). */
export function countryTooltip(c, cell) {
  const fmt = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(v));
  const lines = [`<b>${esc(c.name)}</b>`];
  if (c.continent) lines.push(`<span class="muted">${esc(c.subregion || c.continent)}</span>`);
  if (c.pop) lines.push(`Population ~${fmt(c.pop)}${c.pop_year ? ` <span class="muted">(${c.pop_year})</span>` : ""}`);
  if (c.gdp_musd) lines.push(`GDP ~$${fmt(c.gdp_musd * 1e6)}${c.gdp_year ? ` <span class="muted">(${c.gdp_year})</span>` : ""}`);
  if (cell?.levelName) lines.push(`Terrain: ${esc(cell.levelName)} <span class="muted">(level ${cell.level} of 7)</span>`);
  lines.push(`<span class="muted">Rough estimates via Natural Earth</span>`);
  return lines.join("<br>");
}
