// The world beyond the U.S. map (roadmap geo-t100, see-110): every country from countries.json, drawn under the
// hex map in a projection that blends from Equal Earth (zoomed out to the world) into the hex map's Albers (zoomed in
// to the U.S.), so the two meet with no seam. Countries are drawn every frame in screen space (about 10k vertices).
//
//   createWorldLayer(data, proj) → layer
//   layer.blend(scale, fitScale) → {t, hex}   t: 0 = Equal Earth … 1 = Albers; hex: opacity of the hex map
//   layer.draw(ctx, cam, t)                    ctx in css px (dpr transform set by the caller)
//   layer.hit(mx, my) → country | null         from the last frame's screen rings
//   layer.worldBox → {x0, y0, x1, y1}           the whole world's box in map km (Equal Earth)
//   layer.fitScale(w, h) → scale that fits the whole world in w × h css px
import { esc } from "../format.js";

// The blend, as multiples of the home view's scale: the U.S. map below WORLD_AT, the world past US_AT.
const US_AT = 0.7, WORLD_AT = 0.22;
const HEX_FROM = 0.45, HEX_TO = 0.9; // the hex map fades in over this part of t

// Fills by Natural Earth's MAPCOLOR7 (neighbours never share a colour): muted parchment tones of the map's land.
const FILLS = ["#cdbd8f", "#b9c28f", "#d3b690", "#a8b98e", "#c6a98a", "#bfb486", "#d6c79c"];
const BORDER = "rgba(70, 52, 30, 0.55)";
const LABEL = "#3a2c18";
const LABEL_HALO = "rgba(245, 236, 210, 0.75)";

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

  let screen = []; // [{c, rings: [Float32Array of screen xy]}] from the last frame, for hit()

  function blend(scale, fitScale) {
    const k = scale / (fitScale || 1);
    const t = smooth(Math.log(WORLD_AT), Math.log(US_AT), Math.log(Math.max(1e-6, k)));
    return { t, hex: smooth(HEX_FROM, HEX_TO, t) };
  }

  function draw(ctx, cam, t) {
    const view = cam.view();
    const pad = 20 / cam.scale;
    screen = [];
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = BORDER;
    for (const c of countries) {
      const b = lerpBox(c.boxes[0], c.boxes[1], t);
      if (b[2] < view.x0 - pad || b[0] > view.x1 + pad || b[3] < view.y0 - pad || b[1] > view.y1 + pad) continue;
      const rings = [];
      ctx.beginPath();
      for (const r of c.rings) {
        const s = new Float32Array(r.length);
        for (let i = 0; i < r.length; i += 2) {
          const [x, y] = proj.at(t, r[i], r[i + 1]);
          const [sx, sy] = cam.toScreen(x, y);
          s[i] = sx; s[i + 1] = sy;
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        rings.push(s);
      }
      ctx.fillStyle = c.fill;
      ctx.fill("evenodd");
      ctx.stroke();
      screen.push({ c, rings });
    }
    drawLabels(ctx, cam, t);
    ctx.restore();
  }

  // Country names, the most prominent first (Natural Earth LABELRANK), more as you zoom in; no two overlap.
  function drawLabels(ctx, cam, t) {
    const worldFit = fitScale(cam.w, cam.h);
    const zoom = cam.scale / worldFit; // 1 = whole world on screen
    const maxRank = zoom < 1.3 ? 2 : zoom < 2.2 ? 3 : zoom < 4 ? 4 : zoom < 7 ? 5 : 6;
    const list = screen.filter((s) => s.c.label && (s.c.labelrank ?? 9) <= maxRank)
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

  function hit(mx, my) {
    for (let k = screen.length - 1; k >= 0; k--) {
      const { c, rings } = screen[k];
      let inside = false;
      for (const s of rings) {
        for (let i = 0, j = s.length - 2; i < s.length; j = i, i += 2) {
          const yi = s[i + 1], yj = s[j + 1];
          if ((yi > my) !== (yj > my) && mx < ((s[j] - s[i]) * (my - yi)) / (yj - yi) + s[i]) inside = !inside;
        }
      }
      if (inside) return c;
    }
    return null;
  }

  function fitScale(w, h) {
    return Math.min((w * 0.94) / (worldEE[2] - worldEE[0]), (h * 0.9) / (worldEE[3] - worldEE[1]));
  }

  return { blend, draw, hit, fitScale, countries, worldBox: { x0: worldEE[0], y0: worldEE[1], x1: worldEE[2], y1: worldEE[3] } };
}

/** Tooltip html for a country (Natural Earth's rough estimates until the country data pipeline, data-t100). */
export function countryTooltip(c) {
  const fmt = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(v));
  const lines = [`<b>${esc(c.name)}</b>`];
  if (c.continent) lines.push(`<span class="muted">${esc(c.subregion || c.continent)}</span>`);
  if (c.pop) lines.push(`Population ~${fmt(c.pop)}${c.pop_year ? ` <span class="muted">(${c.pop_year})</span>` : ""}`);
  if (c.gdp_musd) lines.push(`GDP ~$${fmt(c.gdp_musd * 1e6)}${c.gdp_year ? ` <span class="muted">(${c.gdp_year})</span>` : ""}`);
  lines.push(`<span class="muted">Rough estimates via Natural Earth</span>`);
  return lines.join("<br>");
}
