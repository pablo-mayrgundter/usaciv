// The selected country's card on the globe (roadmap globe-t100, #104): name, region, Natural Earth's rough population
// and GDP, and its terrain by altitude level from the world hex grid. Shown while a country other than the U.S. is
// selected (the U.S. has its own panels on the detailed map).
//
//   createCountryPanel({el, world, onClose, onCentre, onHome}) → {show(iso3), hide()}
import { esc } from "../format.js";

const fmt = (v) => (v >= 1e12 ? `${(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(v));

export function createCountryPanel({ el, world, onClose, onCentre, onHome }) {
  function show(iso3) {
    const c = world.countries.find((x) => x.iso3 === iso3);
    if (!c) return hide();
    const terr = world.terrainOf?.(iso3) || null; // [{level, name, cells}]
    const total = terr ? terr.reduce((s, t) => s + t.cells, 0) : 0;
    const bars = terr && total
      ? `<div class="ctry-terr" aria-label="Terrain">${terr.filter((t) => t.cells).map((t) =>
        `<div class="ctry-terr-row"><span>${esc(t.name)}</span><span class="bar"><i style="width:${(100 * t.cells / total).toFixed(1)}%;background:${t.color}"></i></span><span class="pct">${Math.round(100 * t.cells / total)}%</span></div>`).join("")}</div>
        <div class="muted ctry-note">${total} world hexes, by mean altitude (ETOPO1)</div>`
      : "";
    const detail = world.hasInset(iso3)
      ? "Has a detailed map: zoom in to reach it."
      : "No detailed map yet: zoom in on the globe. Country data arrives with the country data pipeline.";
    el.innerHTML = `
      <div class="cp-head">
        <div class="cp-kind">Country</div>
        <h2 class="cp-name">${esc(c.name)}</h2>
        <div class="cp-full">${esc(c.subregion || c.continent || "")}</div>
        <button class="icon-btn ctry-close" aria-label="Close and go back to the United States" title="Close">✕</button>
      </div>
      <div class="ctry-body">
        <div class="ctry-stats">
          ${c.pop ? `<div><b>~${fmt(c.pop)}</b><span>people${c.pop_year ? ` (${c.pop_year})` : ""}</span></div>` : ""}
          ${c.gdp_musd ? `<div><b>~$${fmt(c.gdp_musd * 1e6)}</b><span>GDP${c.gdp_year ? ` (${c.gdp_year})` : ""}</span></div>` : ""}
        </div>
        ${bars}
        <p class="muted ctry-note">${detail} Figures are Natural Earth's rough estimates.</p>
        <div class="ctry-actions">
          <button class="ctry-btn" data-act="centre">Centre</button>
          <button class="ctry-btn" data-act="home">Back to the U.S.</button>
        </div>
      </div>`;
    el.querySelector(".ctry-close").onclick = () => onClose?.();
    el.querySelector('[data-act="centre"]').onclick = () => onCentre?.(iso3);
    el.querySelector('[data-act="home"]').onclick = () => onHome?.();
    el.hidden = false;
  }
  function hide() {
    el.hidden = true;
  }
  return { show, hide };
}
