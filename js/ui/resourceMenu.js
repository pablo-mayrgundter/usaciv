// The Resources menu: the dock's Resources button opens a popup with a switch to show resources at all, a checkbox
// for every resource type, a checkbox for each group of types (checked, unchecked or mixed), and All / None.
//
//   createResourceMenu({btn, area, w, state, hash, onChange}) → {toggleShow(), setShow(on), close(), isOpen, refresh()}
//
// The type selection lives in state.resourceFilter.types (a Set of type ids; no `types` = every type), the same
// filter advisors set, so the menu always shows what the map draws; other filter fields (minValue) are kept.
// state.showResources is the master switch (also the R key).
//
// URL hash key `res` (written only while something differs from the default "shown, every type"):
//   res=off                 resources hidden
//   res=nuclear,hydro       only these types
//   res=none                shown, but no type selected
import { esc, int } from "../format.js";
import { glyph } from "./icon.js";

// Groups in the menu, in order. Types not listed fall into a group named after their resources.json category.
const GROUPS = [
  { id: "power", label: "Fossil & nuclear power", types: ["nuclear", "coal_plant", "gas_plant"] },
  { id: "renew", label: "Renewables & storage", types: ["hydro", "pumped_storage", "geothermal", "wind", "solar", "battery"] },
  { id: "oilgas", label: "Oil & gas", types: ["oil", "gas"] },
  { id: "mines", label: "Mines", category: "mineral" },
];
const CATEGORY_LABEL = { energy: "Energy", mineral: "Mines", agri: "Agriculture", other: "Other" };

/** Group the resource types for the menu: [{id, label, types: [type, …]}], empty groups left out. */
export function groupResourceTypes(types) {
  const out = GROUPS.map((g) => ({ id: g.id, label: g.label, types: [] }));
  const byId = new Map(out.map((g) => [g.id, g]));
  for (const t of types) {
    let g = GROUPS.find((x) => x.types?.includes(t.id)) || GROUPS.find((x) => x.category && x.category === t.category);
    if (g) g = byId.get(g.id);
    else {
      const cat = t.category || "other";
      g = byId.get(`cat-${cat}`);
      if (!g) {
        g = { id: `cat-${cat}`, label: CATEGORY_LABEL[cat] || cat, types: [] };
        out.push(g);
        byId.set(g.id, g);
      }
    }
    g.types.push(t);
  }
  return out.filter((g) => g.types.length);
}

export function createResourceMenu({ btn, area, w, state, hash, onChange }) {
  const res = w.resources;
  if (!btn || !res) return null;
  const allIds = res.types.map((t) => t.id);
  const groups = groupResourceTypes(res.types);
  const count = new Map();
  for (const list of res.byCell.values()) for (const it of list) count.set(it.type, (count.get(it.type) || 0) + 1);

  // --- selection (in state.resourceFilter) ---
  const selected = () => state.resourceFilter?.types || null; // null = every type
  const isOn = (id) => { const s = selected(); return !s || s.has(id); };
  const nOn = () => allIds.filter(isOn).length;
  function setTypes(set) {
    // Every type selected = no type filter at all (so the cache key and the URL stay at their defaults).
    const all = set && allIds.every((id) => set.has(id));
    const { types: _old, ...rest } = state.resourceFilter || {};
    const f = all || !set ? rest : { ...rest, types: new Set(set) };
    state.resourceFilter = Object.keys(f).length ? f : null;
  }
  const current = () => new Set(allIds.filter(isOn));

  // --- URL ---
  const parse = (v) => new Set(String(v).split(",").map((s) => s.trim()).filter((id) => allIds.includes(id)));
  hash?.register("res", {
    get() {
      if (!state.showResources) return "off";
      const n = nOn();
      if (n === allIds.length) return null;
      return n ? allIds.filter(isOn).join(",") : "none";
    },
    set(v) {
      if (v == null) { state.showResources = true; setTypes(null); }
      else if (v === "off") state.showResources = false;
      else { state.showResources = true; setTypes(v === "none" ? new Set() : parse(v)); }
      render();
      onChange?.();
    },
  });

  // --- DOM ---
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-controls", "res-pop");
  btn.removeAttribute("aria-pressed");
  btn.title = "Resources: choose which kinds are shown on the tiles (R shows or hides them all)";
  const pop = document.createElement("div");
  pop.id = "res-pop";
  pop.className = "panel map-layers-pop res-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Resources shown on the map");
  (area || document.body).insertBefore(pop, (area || document.body).firstChild);
  let restoreFocus = null;

  function changed() {
    render();
    onChange?.();
    hash?.schedule?.();
  }

  btn.onclick = () => (pop.hidden ? open() : close());
  pop.addEventListener("change", (e) => {
    const box = e.target.closest("input[type=checkbox]");
    if (!box) return;
    const sel = current();
    if (box.dataset.type) {
      if (box.checked) sel.add(box.dataset.type);
      else sel.delete(box.dataset.type);
    } else if (box.dataset.group) {
      const g = groups.find((x) => x.id === box.dataset.group);
      for (const t of g?.types || []) box.checked ? sel.add(t.id) : sel.delete(t.id);
    }
    setTypes(sel);
    // Picking a kind of resource while they are hidden shows them.
    if (box.checked) state.showResources = true;
    changed();
  });
  pop.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "show") state.showResources = !state.showResources;
    else if (act === "all") { setTypes(null); state.showResources = true; }
    else if (act === "none") setTypes(new Set());
    changed();
    pop.querySelector(`[data-act="${act}"]`)?.focus();
  });
  document.addEventListener("pointerdown", (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close(false);
  });

  function renderButton() {
    const n = nOn();
    const on = state.showResources;
    btn.classList.toggle("active", on && n > 0);
    const label = !on ? "hidden" : n === allIds.length ? "all shown" : `${n} of ${allIds.length} kinds shown`;
    btn.setAttribute("aria-label", `Resources (${label})`);
    const badge = on && n < allIds.length ? `<b class="ml-count">${n}</b>` : "";
    btn.innerHTML = `${glyph({ icon: "resources", emoji: "⛏️" }, 15)}<span>Resources</span>${badge}`;
  }

  function render() {
    renderButton();
    if (pop.hidden) return;
    const show = state.showResources;
    const n = nOn();
    const row = (t) => {
      const on = isOn(t.id);
      return `<label class="rm-row rm-type${on ? " on" : ""}" title="${esc(t.description || t.name)}">
        <input type="checkbox" data-type="${esc(t.id)}"${on ? " checked" : ""}>
        <span class="ml-ic" style="color:${esc(t.color || "#efe4c6")}">${glyph(t, 15)}</span>
        <span class="ml-lbl">${esc(t.name)}</span><span class="rm-n">${int(count.get(t.id) || 0)}</span></label>`;
    };
    pop.innerHTML = `
      <button type="button" class="ml-row rm-show${show ? " on" : ""}" role="switch" aria-checked="${show}" data-act="show"
        title="Show or hide every resource (R)"><span class="ml-lbl rm-title">Resources</span><span class="ml-switch" aria-hidden="true"></span></button>
      <div class="rm-list${show ? "" : " off"}">
      ${groups.map((g) => {
        const k = g.types.filter((t) => isOn(t.id)).length;
        return `<div class="rm-group" role="group" aria-label="${esc(g.label)}">
          <label class="rm-row rm-ghead${k ? " on" : ""}"><input type="checkbox" data-group="${esc(g.id)}"${k === g.types.length ? " checked" : ""}
            data-mixed="${k > 0 && k < g.types.length}"><span class="ml-lbl">${esc(g.label)}</span><span class="rm-n">${k}/${g.types.length}</span></label>
          ${g.types.map(row).join("")}</div>`;
      }).join("")}
      </div>
      <div class="rm-foot">
        <button type="button" class="btn rm-btn" data-act="all"${show && n === allIds.length ? " disabled" : ""}>Select all</button>
        <button type="button" class="btn rm-btn" data-act="none"${n === 0 ? " disabled" : ""}>Select none</button>
      </div>`;
    for (const box of pop.querySelectorAll("[data-mixed=true]")) box.indeterminate = true;
  }

  function open() {
    restoreFocus = document.activeElement;
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    render();
    pop.querySelector("[data-act=show]")?.focus();
  }
  function close(restore = true) {
    if (pop.hidden) return false;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (restore) (restoreFocus && document.contains(restoreFocus) ? restoreFocus : btn).focus();
    return true;
  }

  render();
  return {
    toggleShow() { state.showResources = !state.showResources; changed(); },
    setShow(on) { if (!!on !== state.showResources) { state.showResources = !!on; changed(); } },
    close,
    get isOpen() { return !pop.hidden; },
    refresh: render,
    groups,
  };
}
