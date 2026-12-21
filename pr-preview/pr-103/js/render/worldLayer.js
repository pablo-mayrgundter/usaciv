// The world beyond the U.S. map (roadmap geo-t100, see-110): every country from countries.json, drawn under the
// hex map in a projection that blends from Equal Earth (zoomed out to the world) into the hex map's Albers (zoomed in
// to the U.S.), so the two meet with no seam. Over the countries, the coarse world hex grid's altitude terraces
// (worldgrid.json). Paths are built in map km once per blend and redrawn under the camera transform.
//
//   createWorldLayer(data, proj) → layer
//   layer.blend(scale, fitScale) → {t, hex}   t: 0 = Equal Earth … 1 = Albers; hex: opacity of the hex map
//   layer.draw(ctx, cam, t)                    ctx in css px (dpr transform set by the caller)
//   layer.hit(mx, my, cam) → country | null    among the countries drawn in the last frame
//   layer.worldBox → {x0, y0, x1, y1}           the whole world's box in map km (Equal Earth)
//   layer.fitScale(w, h) → scale that fits the whole world in w × h css px
//   layer.setGrid(worldgrid.json)                the coarse world hex grid with altitude levels (geo-t100, #67)
//   layer.cellAt(mx, my, cam) → {level, levelName, country} | null   the world hex under a screen point
import { esc } from "../format.js";
import { makeGrid } from "../hex.js";

// The blend, as multiples of the home view's scale: the U.S. map below WORLD_AT, the world past US_AT.
const US_AT = 0.7, WORLD_AT = 0.22;
const HEX_FROM = 0.45, HEX_TO = 0.9; // the hex map fades in over this part of t

// Fills by Natural Earth's MAPCOLOR7 (neighbours never share a colour): muted parchment tones of the map's land.
const FILLS = ["#cdbd8f", "#b9c28f", "#d3b690", "#a8b98e", "#c6a98a", "#bfb486", "#d6c79c"];
const BORDER = "rgba(70, 52, 30, 0.55)";
const LABEL = "#3a2c18";
const LABEL_HALO = "rgba(245, 236, 210, 0.75)";

// Altitude level colours (0 water is the sea behind the map), tinted toward the country's fill by TINT.
const LEVEL_FILLS = [null, "#c9cf9a", "#a9bd7c", "#bdb87e", "#cbb07a", "#b38f66", "#93745a", "#e9e5da"];
const TINT = 0.4;
const STEP_LIGHT = "rgba(255, 250, 230, 0.55)"; // terrace edges facing the light (west, north-west, north-east)
const STEP_SHADE = "rgba(40, 28, 14, 0.5)"; // and away from it (east, south-east, south-west)

const hexRgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const mix = (a, b, u) => {
  const A = hexRgb(a), B = hexRgb(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * u)).join(",")})`;
};

const smooth = (a, b, x) => {
  const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

export function createWorldLayer(data, proj) {
  const countries = (data?.countries || []).map((c) => ({
    ...c,
    rings: c.rings.map((r) => Float64Array.from(r)),
    fill: FILLS[((c.mapcolor || 1) - 1) % FILLS.length],
  }));
  // Boxes in map km under each projection (for culling and the camera bounds at any blend).
  const boxOf = (f) => {
    const all = [Infinity, Infinity, -Infinity, -Infinity];
    for (const c of countries) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const r of c.rings) {
        for (let i = 0; i < r.length; i += 2) {
          const [x, y] = f(r[i], r[i + 1]);
          if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
        }
      }
      (c.boxes ||= []).push(b);
      all[0] = Math.min(all[0], b[0]); all[1] = Math.min(all[1], b[1]); all[2] = Math.max(all[2], b[2]); all[3] = Math.max(all[3], b[3]);
    }
    return all;
  };
  const worldEE = boxOf(proj.equalEarth); // c.boxes[0]
  boxOf(proj.albers); // c.boxes[1]
  const lerpBox = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

  // Every vertex is projected once with each projection; a blend is then a lerp (proj.at is the same lerp), and the
  // paths for a blend are built once, in map km, and redrawn under the camera transform until the blend changes.
  const both = (lon, lat, out, k) => {
    const [ex, ey] = proj.equalEarth(lon, lat), [ax, ay] = proj.albers(lon, lat);
    out[k] = ex; out[k + 1] = ey; out[k + 2] = ax; out[k + 3] = ay;
  };
  for (const c of countries) {
    c.ea = c.rings.map((r) => {
      const out = new Float64Array(r.length * 2);
      for (let i = 0; i < r.length; i += 2) both(r[i], r[i + 1], out, 2 * i);
      return out;
    });
  }
  const lerp4 = (q, k, t) => [q[k] + (q[k + 2] - q[k]) * t, q[k + 1] + (q[k + 3] - q[k + 1]) * t];

  let shown = []; // [{c, rings: [Float64Array of map km xy]}] drawn in the last frame, for hit()
  let cache = null; // {t, countries: [{c, path, rings, box}], terr: {fills: Map(fill → Path2D), light, shade}}
  let grid = null; // {g, cells, level, owner, levels}

  function build(t) {
    const cs = countries.map((c) => {
      const path = new Path2D();
      const box = lerpBox(c.boxes[0], c.boxes[1], t);
      const rings = c.ea.map((q) => {
        const r = new Float64Array(q.length / 2);
        for (let k = 0; k < q.length; k += 4) {
          const [x, y] = lerp4(q, k, t);
          r[k / 2] = x; r[k / 2 + 1] = y;
          if (k === 0) path.moveTo(x, y);
          else path.lineTo(x, y);
        }
        path.closePath();
        return r;
      });
      return { c, path, rings, box };
    });
    let terr = null;
    if (grid) {
      const { g, cells, level } = grid;
      const fills = new Map();
      const light = new Path2D(), shade = new Path2D();
      const pts = new Float64Array(12);
      for (const cell of cells) {
        let path = fills.get(cell.fill);
        if (!path) fills.set(cell.fill, (path = new Path2D()));
        for (let d = 0; d < 6; d++) {
          const [x, y] = lerp4(cell.ea, 4 * d, t);
          pts[2 * d] = x; pts[2 * d + 1] = y;
        }
        path.moveTo(pts[0], pts[1]);
        for (let d = 1; d < 6; d++) path.lineTo(pts[2 * d], pts[2 * d + 1]);
        path.closePath();
        for (let d = 0; d < 6; d++) {
          const j = g.neighbour(cell.i, d);
          if ((j < 0 ? 0 : level[j]) >= cell.level) continue;
          const p = d >= 3 ? light : shade;
          const e = (d + 1) % 6;
          p.moveTo(pts[2 * d], pts[2 * d + 1]);
          p.lineTo(pts[2 * e], pts[2 * e + 1]);
        }
      }
      terr = { fills, light, shade };
    }
    cache = { t, countries: cs, terr };
  }

  function blend(scale, fitScale) {
    const k = scale / (fitScale || 1);
    const t = smooth(Math.log(WORLD_AT), Math.log(US_AT), Math.log(Math.max(1e-6, k)));
    return { t, hex: smooth(HEX_FROM, HEX_TO, t) };
  }

  function setGrid(data) {
    if (!data?.grid || !data.level) return;
    const g = makeGrid(data.grid);
    const [ox, oy] = data.origin;
    const level = Uint8Array.from(data.level, (ch) => ch.charCodeAt(0) - 48);
    const byIso = new Map(countries.map((c) => [c.iso3, c]));
    const owner = new Array(g.size).fill(null);
    let i = 0;
    for (const [run, k] of data.country_runs) {
      const c = k >= 0 ? byIso.get(data.countries[k]) || null : null;
      for (let n = 0; n < run; n++) owner[i++] = c;
    }
    const fills = new Map();
    const cells = [];
    for (let j = 0; j < g.size; j++) {
      if (!level[j]) continue;
      const X = ox + g.cx(j), Y = oy + g.cy(j);
      // Corners (a hair outside the hex, so neighbours overlap and no seams show) in both projections, so the
      // hexes follow the blend and still tile at any zoom; then the centre.
      const ea = new Float64Array(28);
      for (let d = 0; d < 7; d++) {
        const [dx, dy] = d < 6 ? g.corners[d] : [0, 0];
        const [lon, lat] = proj.eeKmToLonLat(X + dx * 1.02, Y + dy * 1.02);
        both(lon, lat, ea, 4 * d);
      }
      const c = owner[j];
      const key = `${level[j]}|${c?.fill || ""}`;
      if (!fills.has(key)) fills.set(key, c ? mix(LEVEL_FILLS[level[j]], c.fill, TINT) : LEVEL_FILLS[level[j]]);
      cells.push({ i: j, ea, level: level[j], c, fill: fills.get(key) });
    }
    grid = { g, cells, level, owner, levels: data.levels || [] };
    cache = null;
  }

  function draw(ctx, cam, t) {
    if (!cache || Math.abs(cache.t - t) > 1e-5) build(t);
    const view = cam.view();
    const pad = 20 / cam.scale;
    const k = cam.scale;
    shown = cache.countries.filter(({ box: b }) => !(b[2] < view.x0 - pad || b[0] > view.x1 + pad || b[3] < view.y0 - pad || b[1] > view.y1 + pad));
    ctx.save();
    ctx.transform(k, 0, 0, k, cam.w / 2 - cam.x * k, cam.h / 2 - cam.y * k); // map km → css px (camera.toScreen)
    ctx.lineJoin = "round";
    for (const s of shown) {
      ctx.fillStyle = s.c.fill;
      ctx.fill(s.path, "evenodd");
    }
    const rpx = grid ? grid.g.R * k : 0;
    if (cache.terr && rpx >= 0.6) {
      for (const [fill, path] of cache.terr.fills) {
        ctx.fillStyle = fill;
        ctx.fill(path);
      }
      if (rpx >= 2.5) { // terrace steps, once they are big enough to see
        ctx.lineCap = "round";
        ctx.lineWidth = Math.min(2.2, 0.35 + rpx * 0.12) / k;
        ctx.strokeStyle = STEP_SHADE;
        ctx.stroke(cache.terr.shade);
        ctx.strokeStyle = STEP_LIGHT;
        ctx.stroke(cache.terr.light);
      }
    }
    ctx.lineWidth = 0.8 / k;
    ctx.strokeStyle = BORDER;
    for (const s of shown) ctx.stroke(s.path);
    ctx.restore();
    ctx.save();
    drawLabels(ctx, cam, t);
    ctx.restore();
  }

  /** The world hex under a screen point (nearest drawn centre within the hex; only on hover). */
  function cellAt(mx, my, cam) {
    if (!grid || !cache) return null;
    const [x, y] = cam.toWorld(mx, my);
    let best = -1, bd = Infinity;
    for (const cell of grid.cells) {
      const [cx, cy] = lerp4(cell.ea, 24, cache.t);
      const d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d < bd) { bd = d; best = cell.i; }
    }
    if (best < 0 || bd > (grid.g.R * 1.6) ** 2) return null;
    return { level: grid.level[best], levelName: grid.levels[grid.level[best]]?.name, country: grid.owner[best] };
  }

  // Country names, the most prominent first (Natural Earth LABELRANK), more as you zoom in; no two overlap.
  function drawLabels(ctx, cam, t) {
    const worldFit = fitScale(cam.w, cam.h);
    const zoom = cam.scale / worldFit; // 1 = whole world on screen
    const maxRank = zoom < 1.3 ? 2 : zoom < 2.2 ? 3 : zoom < 4 ? 4 : zoom < 7 ? 5 : 6;
    const list = shown.filter((s) => s.c.label && (s.c.labelrank ?? 9) <= maxRank)
      .sort((a, b) => (a.c.labelrank ?? 9) - (b.c.labelrank ?? 9) || (b.c.pop || 0) - (a.c.pop || 0));
    const placed = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const { c } of list) {
      const size = c.labelrank <= 2 ? 13 : c.labelrank <= 3 ? 11.5 : 10.5;
      ctx.font = `${size}px "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
      const text = c.name.toUpperCase();
      const [x, y] = cam.toScreen(...proj.at(t, c.label[0], c.label[1]));
      const wpx = ctx.measureText(text).width + text.length * 1.2;
      const box = [x - wpx / 2 - 3, y - size / 2 - 2, x + wpx / 2 + 3, y + size / 2 + 2];
      if (box[2] < 0 || box[0] > cam.w || box[3] < 0 || box[1] > cam.h) continue;
      if (placed.some((p) => box[0] < p[2] && p[0] < box[2] && box[1] < p[3] && p[1] < box[3])) continue;
      placed.push(box);
      ctx.letterSpacing = "1.2px";
      ctx.lineWidth = 3;
      ctx.strokeStyle = LABEL_HALO;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = LABEL;
      ctx.fillText(text, x, y);
    }
    ctx.letterSpacing = "0px";
  }

  function hit(mx, my, cam) {
    const [x, y] = cam.toWorld(mx, my);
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

  function fitScale(w, h) {
    return Math.min((w * 0.94) / (worldEE[2] - worldEE[0]), (h * 0.9) / (worldEE[3] - worldEE[1]));
  }

  return { blend, draw, hit, fitScale, setGrid, cellAt, countries, worldBox: { x0: worldEE[0], y0: worldEE[1], x1: worldEE[2], y1: worldEE[3] } };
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
