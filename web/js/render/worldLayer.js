// The world beyond the U.S. map (roadmap geo-t100, globe-t100): a globe of every country (countries.json) and the
// icosahedral world hex grid with its altitude terraces (worldgrid.json), drawn under the detailed hex map.
//
// Zoomed out you see an orthographic globe centred wherever the camera is: panning spins it. Zooming in near a
// country with a detailed map (an "inset"; today only the U.S. hex map), whatever is selected, the globe first bends
// into that map's own projection (Albers), and only then does the detailed map fade in, masked to its country, so
// the stages never draw mismatched geometry over each other:
//   P(lon, lat) = lerp(Globe_g(lon, lat), Albers(lon, lat), t)
// where Globe_g is the globe centred on g, the camera's centre, and placed so g lands where Albers puts it. Away from
// any inset, t stays 0 and zooming in just zooms the globe.
//
// The camera keeps living in the inset's map km (so permalinks, the minimap and flights work as before): g is the
// inverse Albers of the camera centre.
//
//   createWorldLayer(data, proj, {insets}) → layer
//   layer.blend(cam) → {t, hex, g}             t: 0 globe … 1 inset; hex: the inset map's opacity; g: [lon, lat]
//   layer.draw(ctx, cam, b)                    ctx in css px (dpr transform set by the caller), b from blend()
//   layer.hit(mx, my, cam) → country | null    among the countries drawn in the last frame
//   layer.cellAt(mx, my, cam) → {level, levelName, country} | null
//   layer.setGrid(worldgrid.json)              the world hex grid (built here from its frequency, ~0.2 s)
//   layer.setFineGrid(worldgrid-180.json)      the fine level: fades in as you zoom in, built per face in view
//   layer.select(iso3) / layer.selected        the selected country (outline, panel, permalink)
//   layer.maskInset(g, vp)                     keep the U.S. map's cache canvas to the U.S. and its coast
//   layer.focusOf(iso3) → [x, y] | null        a country's label point in map km
//   layer.worldBox, layer.fitScale(w, h)       for the camera: the world in map km; the scale that fits the globe
//   layer.panMap(x, y, dxKm, dyKm) → [x, y]    camera.panMap: on the globe, a pan turns it relative to the view
//   layer.zoomMap(…) → [x, y]                  camera.zoomMap: on the globe, the point under the cursor stays put
//   layer.terrainOf(iso3) → [{level, name, color, cells}]   a country's hexes by altitude level
import { esc } from "../format.js";
import { makeGeodesic, toXYZ, toLonLat } from "../geo/geodesic.js";
import { R_EARTH_KM } from "../geo/projection.js";
import { createTerraceGL } from "./terraceGL.js";
import { faceCells, faceCentre, latticeIndex } from "../geo/geodesicFace.js";

// Zoom stages, as multiples of the home view's scale: the globe below GLOBE_AT; it bends into the inset's projection
// up to INSET_TO; only then, with the two in the same projection, does the inset's detailed map fade in (by HEX_FULL).
// So there is never a detailed map drawn over geometry that doesn't match it.
const GLOBE_AT = 0.2, INSET_TO = 0.5, HEX_FULL = 0.8;
const HEX_T = 0.96; // ...and only where the blend is (all but) complete: near the inset, not 30°+ away from it
const MASK_KM = 28, MASK_BLUR_KM = 12; // the detailed map shows within this of its country's outline, edge softened
// The blend's reach, measured from the inset's centre (not the view's): only land the inset's map covers morphs into
// its projection (all of it within BLEND_NEAR, none past BLEND_FAR). Everything else stays on the globe whatever t is,
// since a conic projection tears and smears what lies far from it (the Arctic, and Russia at its cut meridian).
const BLEND_NEAR = 27, BLEND_FAR = 40;
const COS_NEAR = Math.cos((BLEND_NEAR * Math.PI) / 180), COS_FAR = Math.cos((BLEND_FAR * Math.PI) / 180);

const FILLS = ["#cdbd8f", "#b9c28f", "#d3b690", "#a8b98e", "#c6a98a", "#bfb486", "#d6c79c"]; // by MAPCOLOR7
const BORDER = "rgba(70, 52, 30, 0.55)";
const SELECTED = "rgba(250, 214, 120, 0.95)";
const LABEL = "#3a2c18";
const LABEL_HALO = "rgba(245, 236, 210, 0.75)";
const SPACE = "#070d16";
const GLOBE_SEA = "#163a5c";
const RIM = "rgba(140, 190, 235, 0.35)";
// Altitude level colours (0 water is the sea), tinted toward the country's fill by TINT.
const LEVEL_FILLS = [null, "#c9cf9a", "#a9bd7c", "#bdb87e", "#cbb07a", "#b38f66", "#93745a", "#e9e5da"];
const TINT = 0.4;
const STEP_LIGHT = "rgba(255, 250, 230, 0.55)"; // terrace edges facing the north-west light
const STEP_SHADE = "rgba(40, 28, 14, 0.5)"; // and away from it
// Progressive detail: the fine world grid (worldgrid-180.json, 3× finer) fades in over the coarse one as the coarse
// cells grow on screen (their radius in px), built only for the icosahedron faces in view.
const FINE_FROM_PX = 9, FINE_TO_PX = 16;
const FACE_RADIUS = 37.4 * (Math.PI / 180); // a face's angular circumradius
// The camera tilts toward the south as you zoom in on the globe (3D terraces only), so the terraces' walls show;
// level-to-level height is a few px whatever the zoom. Both go to zero blending into an inset.
const TILT_MAX = 38 * (Math.PI / 180), TILT_FROM = 1.6, TILT_TO = 5; // zoom, × the scale that fits the globe
const LEVEL_PX = 2.6, LEVEL_MAX = 0.0025; // px per level on screen; at most this many radii per level

const D = Math.PI / 180;
const hexRgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const mix = (a, b, u) => {
  const A = hexRgb(a), B = hexRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(",")})`;
};
const smooth = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};
const angDeg = (a, b) => {
  const [x1, y1, z1] = toXYZ(a[0], a[1]), [x2, y2, z2] = toXYZ(b[0], b[1]);
  return Math.acos(Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2))) / D;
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

export const DEFAULT_INSETS = { USA: { lon: -96, lat: 37.5, near: 28, far: 50 } };

export function createWorldLayer(data, proj, { insets = DEFAULT_INSETS, webgl = true } = {}) {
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
  }
  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  let selected = "USA";

  let grid = null; // {cells, levels, owner, level}
  let cache = null; // {key, b, countries: [{c, fill: Path2D, edge: Path2D, rings}], terr}
  let shown = [];

  // The frame's projection: the globe centred on g (oriented like Albers at g by t), blended into Albers by t.
  function frameProjection(b, cam) {
    const f = viewFrameLonLat(b.g[0], b.g[1], b.t, b.tilt || 0);
    const { c, e, up, cv, cr, sr } = f;
    const sR = f.s * R_EARTH_KM;
    const [gx, gy] = [cam.x, cam.y]; // = Albers(g)
    const t = b.t, R = R_EARTH_KM;
    const ic = b.ic || c;
    // q: [x, y, z, ax, ay] at k → writes [px, py] to out at o; returns the depth (toward the viewer; < 0: behind).
    return function project(q, k, out, o) {
      const x = q[k], y = q[k + 1], z = q[k + 2];
      const d = x * ic[0] + y * ic[1] + z * ic[2];
      const dv = x * cv[0] + y * cv[1] + z * cv[2];
      let u = R * (x * e[0] + y * e[1] + z * e[2]), v = R * (x * up[0] + y * up[1] + z * up[2]) - sR;
      if (dv < 0) { // behind: onto the horizon (a circle about the sphere's centre, which sits sR below g)
        const vc = v + sR, s = R / (Math.hypot(u, vc) || 1);
        u *= s; v = vc * s - sR;
      }
      const ox = gx + u * cr - v * sr, oy = gy - u * sr - v * cr;
      const tv = t * smooth(COS_FAR, COS_NEAR, d);
      out[o] = ox + (q[k + 3] - ox) * tv;
      out[o + 1] = oy + (q[k + 4] - oy) * tv;
      return tv > 0.5 ? 1 : dv;
    };
  }

  let lastBlend = null;
  // A pan on the globe turns it, relative to the view: screen right and up are the view's east and north (the
  // globe stays north-up), then back into map km. Zoomed into the inset (t ≥ 0.5) a pan is a plain move in map km.
  function panMap(x, y, dx, dy) {
    if (!lastBlend || lastBlend.t >= 0.5) return [x + dx, y + dy];
    const [glon, glat] = proj.albersInverse(x, y);
    const n = (Math.sin(proj.params.lat1 * D) + Math.sin(proj.params.lat2 * D)) / 2;
    const rot = n * (glon - proj.params.lon0) * D * lastBlend.t;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const u = (dx * cr - dy * sr) / R_EARTH_KM, v = (-dx * sr - dy * cr) / R_EARTH_KM; // east, north (radians)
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
    return viewFrameLonLat(glon, glat, lastBlend?.t || 0, tilt);
  }
  // The view at centre g: c toward g, e east, nn north; tilted by `tilt` toward the south: up (screen up) and cv
  // (toward the viewer), and s = sin(tilt), g's own height on the tilted screen (subtracted, so g stays centred).
  function viewFrameLonLat(glon, glat, t, tilt = 0) {
    const cl = Math.cos(glat * D), sl = Math.sin(glat * D), co = Math.cos(glon * D), so = Math.sin(glon * D);
    const n = (Math.sin(proj.params.lat1 * D) + Math.sin(proj.params.lat2 * D)) / 2;
    const rot = n * (glon - proj.params.lon0) * D * t;
    const c = [cl * co, cl * so, sl], e = [-so, co, 0], nn = [-sl * co, -sl * so, cl];
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    const up = [0, 1, 2].map((i) => nn[i] * ct + c[i] * st), cv = [0, 1, 2].map((i) => c[i] * ct - nn[i] * st);
    return { c, e, nn, up, cv, s: st, cr: Math.cos(rot), sr: Math.sin(rot) };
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
    if (!lastBlend || lastBlend.t >= 0.5) return [x + ox - ox2, y + oy - oy2];
    const R = R_EARTH_KM;
    const r = Math.hypot(ox, oy), r2 = Math.hypot(ox2, oy2);
    if (r < 1e-9) return [x, y];
    const P = pointAt(viewFrame(x, y), ox, oy);
    // the zoom changes the tilt too: the new scale is the old one × |o| / |o2|
    const L = lastBlend;
    const tilt2 = L.w ? tiltFor((L.scale * r) / Math.max(1e-9, r2), L.w, L.h, L.t) : L.tilt || 0;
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

  // The terraces' WebGL renderer, made on first use; null where WebGL is unavailable (or was lost): Canvas 2D then.
  let gl = null, glTried = false;
  function terraceGL() {
    if (!webgl || !grid) return null;
    if (!glTried) {
      glTried = true;
      try {
        gl = createTerraceGL(grid.cells, (j) => (j < 0 ? 99 : grid.level[j]), (j) => grid.owner[j]);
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
  let maskCv = null, maskPaths = new Map();
  function maskInset(g, vp, iso3 = "USA") {
    const c = byIso.get(iso3);
    if (!c || typeof document === "undefined") return;
    let path = maskPaths.get(iso3);
    if (!path) {
      path = new Path2D();
      for (const { q } of c.v) {
        for (let k = 0; k < q.length; k += 5) (k ? path.lineTo : path.moveTo).call(path, q[k + 3], q[k + 4]);
        path.closePath();
      }
      maskPaths.set(iso3, path);
    }
    const W = g.canvas.width, H = g.canvas.height;
    maskCv ||= document.createElement("canvas");
    if (maskCv.width !== W || maskCv.height !== H) { maskCv.width = W; maskCv.height = H; }
    const m = maskCv.getContext("2d");
    const sc = vp.s * vp.dpr;
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.clearRect(0, 0, W, H);
    m.filter = `blur(${Math.min(24, Math.max(0.5, MASK_BLUR_KM * sc)).toFixed(1)}px)`;
    m.setTransform(sc, 0, 0, sc, -vp.x0 * sc, -vp.y0 * sc);
    m.fillStyle = m.strokeStyle = "#000";
    m.lineJoin = "round";
    m.lineWidth = 2 * MASK_KM;
    m.fill(path, "evenodd");
    m.stroke(path);
    m.filter = "none";
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "destination-in";
    g.drawImage(maskCv, 0, 0);
    g.restore();
  }

  // The camera's tilt at a scale: none zoomed out to the whole globe, TILT_MAX zoomed in; none in an inset.
  function tiltFor(scale, w, h, t) {
    const z = Math.log(Math.max(1e-9, scale / fitScale(w, h)));
    return TILT_MAX * smooth(Math.log(TILT_FROM), Math.log(TILT_TO), z) * (1 - smooth(0.5, HEX_T, t));
  }

  function blend(cam) {
    const g = proj.albersInverse(cam.x, cam.y);
    const lz = Math.log(Math.max(1e-6, cam.scale / (cam.fitScale || 1)));
    // The inset is wherever you look, whatever country is selected: the nearest one in the registry.
    let inset = null, best = -1;
    for (const [iso3, ins] of Object.entries(insets)) {
      const a = angDeg(g, [ins.lon, ins.lat]);
      if (best < 0 || a < best) { best = a; inset = ins; }
    }
    const tz = smooth(Math.log(GLOBE_AT), Math.log(INSET_TO), lz);
    const engage = inset ? 1 - smooth(inset.near, inset.far, angDeg(g, [inset.lon, inset.lat])) : 0;
    const t = tz * engage;
    const hex = smooth(Math.log(INSET_TO), Math.log(HEX_FULL), lz) * smooth(HEX_T, 1, t);
    // the tilt, with the 3D terraces only (the 2D fallback stays straight down)
    const tilt = grid && terraceGL() ? tiltFor(cam.scale, cam.w, cam.h, t) : 0;
    const cv = viewFrameLonLat(g[0], g[1], t, tilt).cv;
    const ic = inset ? toXYZ(inset.lon, inset.lat) : null;
    return (lastBlend = { t, hex, g, tilt, cv, ic, scale: cam.scale, w: cam.w, h: cam.h });
  }

  function build(b, cam) {
    const project = frameProjection(b, cam);
    const tmp = new Float64Array(2);
    const cs = [];
    for (const c of countries) {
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
      for (const cell of grid.cells) {
        if (dot(cell.p, 0, b) < 0.02) continue; // the far side (and, zoomed in, it is off screen anyway)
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
  const cacheKey = (b) => `${b.g[0].toFixed(5)},${b.g[1].toFixed(5)},${b.t.toFixed(5)},${(b.tilt || 0).toFixed(4)}|${grid ? 1 : 0}`;

  function draw(ctx, cam, b) {
    if (!cache || cache.key !== cacheKey(b)) build(b, cam);
    const k = cam.scale;
    const view = cam.view();
    const pad = 20 / k;
    shown = cache.countries.filter(({ rings }) => rings.some((r) => {
      for (let i = 0; i < r.length; i += 2) {
        if (r[i] > view.x0 - pad && r[i] < view.x1 + pad && r[i + 1] > view.y0 - pad && r[i + 1] < view.y1 + pad) return true;
      }
      return false;
    }));
    const dpr = ctx.getTransform().a || 1; // the caller's css px → device px
    const globeA = 1 - b.t;
    // Space around the globe, and the globe's sea, fading as the inset takes over.
    if (globeA > 0.01) {
      // the sphere's centre: below g by sin(tilt) radii (turned with the view toward Albers)
      const f0 = viewFrameLonLat(b.g[0], b.g[1], b.t, b.tilt || 0), sR = f0.s * R_EARTH_KM;
      const [sx, sy] = cam.toScreen(cam.x + sR * f0.sr, cam.y + sR * f0.cr);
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
      const f = viewFrameLonLat(b.g[0], b.g[1], b.t, b.tilt || 0);
      const sel = byIso.get(selected) || null;
      const view = {
        c: f.c, e: f.e, up: f.up, cv: f.cv, s: f.s, cr: f.cr, sr: f.sr, t: b.t, ic: b.ic || f.c, x: cam.x, y: cam.y,
        scale: k, w: cam.w, h: cam.h, dpr, R: R_EARTH_KM, cosFar: COS_FAR, cosNear: COS_NEAR,
        radial: Math.min(LEVEL_MAX, LEVEL_PX / k / R_EARTH_KM) * (1 - smooth(0.5, HEX_T, b.t)),
        borders: true, outline: b.hex < 0.5,
      };
      // progressive detail: the coarse terraces, then the fine ones fading in over them (the coarse fade out only
      // once the fine cover the land, so the land never thins out mid-fade)
      const fa = fineAlpha(cam);
      const fgl = fa > 0 ? fineGL(fineInView(b, cam)) : null;
      const layers = [];
      if (!fgl || fa < 1) layers.push([tgl, fgl ? 1 - smooth(0.6, 1, fa) : 1]);
      if (fgl) layers.push([fgl, fa]);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const [r, a] of layers) {
        if (a <= 0.003) continue;
        r.setSelected(sel);
        const img = r.render(view);
        if (!img) continue;
        ctx.globalAlpha = a;
        ctx.drawImage(img, 0, 0);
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
    ctx.save();
    drawLabels(ctx, cam, b);
    ctx.restore();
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
  const lonAround = (lon, ref) => lon + 360 * Math.round((ref - lon) / 360);
  const unwrap = (lon) => ((lon - proj.lon0 + 180) % 360 + 360) % 360 - 180 + proj.lon0;
  function makeCell(i, px, py, pz, ring, edgeNb, level, c, fills) {
    const [lon, lat] = toLonLat(px, py, pz);
    const ulon = unwrap(lon);
    const [ax, ay] = proj.albers(ulon, lat);
    const m = ring.length / 3;
    const q = new Float64Array(5 * m);
    for (let d = 0; d < m; d++) {
      // a hair outside the cell, so neighbours overlap and no seams show
      let x = px + (ring[3 * d] - px) * 1.03, y = py + (ring[3 * d + 1] - py) * 1.03, z = pz + (ring[3 * d + 2] - pz) * 1.03;
      const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l;
      const [clon, clat] = toLonLat(x, y, z);
      const [cax, cay] = proj.albers(lonAround(clon, ulon), clat);
      q.set([x, y, z, cax, cay], 5 * d);
    }
    const key = `${level}|${c?.fill || ""}`;
    if (!fills.has(key)) fills.set(key, c ? mix(LEVEL_FILLS[level], c.fill, TINT) : LEVEL_FILLS[level]);
    return { i, p: Float64Array.of(px, py, pz, ax, ay), q, k: m, edgeNb, level, c, fill: fills.get(key) };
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
    if (gl) gl.lost = true; // the old mesh's context is dropped with it
    gl = null;
    glTried = false;
    grid = { ...gd, cells }; // R: cell "radius" in km, for when to draw the terrace steps
    cache = null;
  }

  // The fine level: its data now, its cells per icosahedron face as they come into view.
  let fine = null; // {n, level, owner, R, levels, index, faces: Map(face → cells), fills, key, cells}
  function setFineGrid(gdata) {
    const gd = gridData(gdata);
    if (!gd) return;
    fine = { ...gd, index: latticeIndex(gd.n), faces: new Map(), fills: new Map(), key: "", cells: [] };
    // build the faces in idle time (~40 ms each), so zooming in later doesn't stall on them
    const idle = typeof requestIdleCallback === "function" ? requestIdleCallback : (fn) => setTimeout(fn, 200);
    const mine = fine;
    let f = 0;
    const next = () => {
      if (fine !== mine) return;
      while (f < 20 && fine.faces.has(f)) f++;
      if (f >= 20) return;
      buildFace(f);
      idle(next);
    };
    idle(next);
  }
  function buildFace(f) {
    const pieces = faceCells(fine.n, f, (i) => fine.level[i] > 0, fine.index);
    fine.faces.set(f, pieces.map((pc) => makeCell(pc.i, pc.p[0], pc.p[1], pc.p[2], pc.ring, pc.nb, fine.level[pc.i], fine.owner[pc.i], fine.fills)));
  }
  const fineLevelOf = (j) => (j < 0 ? 99 : fine.level[j]);
  const fineOwnerOf = (j) => fine.owner[j];
  // The fine cells on the faces in view (cached per face; the list is rebuilt when the set of faces changes).
  function fineInView(b, cam) {
    const [glon, glat] = b.g;
    const c = toXYZ(glon, glat);
    const halfDiag = Math.hypot(cam.w, cam.h) / 2 / cam.scale / R_EARTH_KM; // radians of arc, roughly
    const reach = Math.min(Math.PI, Math.asin(Math.min(1, halfDiag)) + FACE_RADIUS + 0.05);
    const faces = [];
    for (let f = 0; f < 20; f++) {
      const fc = faceCentre(f);
      if (fc[0] * c[0] + fc[1] * c[1] + fc[2] * c[2] > Math.cos(reach)) faces.push(f);
    }
    const key = faces.join(",");
    if (key !== fine.key) {
      for (const f of faces) if (!fine.faces.has(f)) buildFace(f);
      fine.key = key;
      fine.cells = faces.flatMap((f) => fine.faces.get(f));
      fine.dirty = true;
    }
    return fine.cells;
  }
  // How far the fine level has faded in (0 … 1), from the coarse cells' size on screen.
  const fineAlpha = (cam) => (fine && grid ? smooth(FINE_FROM_PX, FINE_TO_PX, grid.R * cam.scale) : 0);
  let glFine = null, glFineTried = false;
  function fineGL(cells) {
    if (!webgl) return null;
    if (!glFineTried) {
      glFineTried = true;
      try {
        glFine = createTerraceGL(cells, fineLevelOf, fineOwnerOf);
        fine.dirty = false;
      } catch (err) {
        glFine = null;
      }
    }
    if (glFine?.lost) glFine = null;
    if (glFine && fine.dirty) {
      glFine.setMesh(cells, fineLevelOf, fineOwnerOf);
      fine.dirty = false;
    }
    return glFine;
  }

  // Country names, the most prominent first (Natural Earth LABELRANK), more as you zoom in; no two overlap.
  function drawLabels(ctx, cam, b) {
    const zoom = cam.scale / fitScale(cam.w, cam.h); // 1 = the whole globe on screen
    const maxRank = zoom < 1.3 ? 2 : zoom < 2.2 ? 3 : zoom < 4 ? 4 : zoom < 7 ? 5 : 6;
    const list = shown.filter((s) => s.c.label && (s.c.labelrank ?? 9) <= maxRank && s.focus[2] > 0.25)
      .sort((a, c) => (a.c.labelrank ?? 9) - (c.c.labelrank ?? 9) || (c.c.pop || 0) - (a.c.pop || 0));
    const placed = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const { c, focus } of list) {
      const size = c.labelrank <= 2 ? 13 : c.labelrank <= 3 ? 11.5 : 10.5;
      ctx.font = `${size}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
      const text = c.name.toUpperCase();
      const [x, y] = cam.toScreen(focus[0], focus[1]);
      const wpx = ctx.measureText(text).width + text.length * 1.2;
      const box = [x - wpx / 2 - 3, y - size / 2 - 2, x + wpx / 2 + 3, y + size / 2 + 2];
      if (box[2] < 0 || box[0] > cam.w || box[3] < 0 || box[1] > cam.h) continue;
      if (placed.some((p) => box[0] < p[2] && p[0] < box[2] && box[1] < p[3] && p[1] < box[3])) continue;
      placed.push(box);
      ctx.letterSpacing = "1.2px";
      ctx.lineWidth = 3;
      ctx.strokeStyle = LABEL_HALO;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = c.iso3 === selected ? "#5a3a08" : LABEL;
      ctx.fillText(text, x, y);
    }
    ctx.letterSpacing = "0px";
  }

  function hit(mx, my, cam) {
    const [x, y] = cam.toWorld(mx, my);
    if (cache && cache.b.t < 1) { // off the globe's disk: nothing
      const r = R_EARTH_KM * (1 - cache.b.t);
      if (Math.hypot(x - cam.x, y - cam.y) > r && cache.b.t < 0.5) return null;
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
    const [x, y] = cam.toWorld(mx, my);
    const cs = cache.terr.centres;
    let best = null, bd = Infinity;
    for (let i = 0; i < cs.length; i += 3) {
      const d = (cs[i + 1] - x) ** 2 + (cs[i + 2] - y) ** 2;
      if (d < bd) { bd = d; best = cs[i]; }
    }
    if (!best || bd > (grid.R * 1.5) ** 2) return null;
    // zoomed in far enough for the fine level: the fine cell under the cursor, near the coarse one
    if (fine && fineAlpha(cam) >= 0.5 && lastBlend && fine.cells.length) {
      const project = frameProjection(lastBlend, cam);
      const out = new Float64Array(2);
      let fb = null, fd = Infinity;
      for (const cell of fine.cells) {
        if (Math.abs(cell.p[0] - best.p[0]) + Math.abs(cell.p[1] - best.p[1]) + Math.abs(cell.p[2] - best.p[2]) > 0.06) continue;
        if (project(cell.p, 0, out, 0) < 0) continue;
        const d = (out[0] - x) ** 2 + (out[1] - y) ** 2;
        if (d < fd) { fd = d; fb = cell; }
      }
      if (!fb || fd > (fine.R * 1.6) ** 2) return null;
      return { level: fb.level, levelName: fine.levels[fb.level]?.name, country: fb.c };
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
    blend, draw, hit, cellAt, setGrid, fitScale, focusOf, panMap, zoomMap, terrainOf, countries, insets,
    select(iso3) { if (byIso.has(iso3)) { selected = iso3; cache = null; } },
    get selected() { return selected; },
    hasInset: (iso3) => !!insets[iso3],
    maskInset,
    setFineGrid,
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
