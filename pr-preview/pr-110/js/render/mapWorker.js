// The U.S. map renderer, off the main thread: drawStatic (map.js) into an OffscreenCanvas, the result sent back as an
// ImageBitmap (transferred, not copied). It keeps a world model of its own (prepareWorld over the same files), the
// sprite caches, and the registered static layers that can run here (their `worker` module; ext/layers/worker.js).
// mapRenderer.js is the main thread's side.
//
// in:  {type: "init", base, files: {world, cities, resources}, raster}   base: the data folder's URL; raster "cpu":
//                                     a software canvas (its raster runs here, not in the GPU process that draws the
//                                     page's frames), "gpu": an accelerated one
//      {type: "render", id, vp, W, H, lens?, lensKey, band, showResources, resourceFilter, selectedCityId,
//       layers: [{id, z, module}], args: {module: args}}               lens: sent when lensKey changes
//      {type: "mask", rings}                                          the U.S. outline (insetMask.js), for renders with mask
//      {type: "warm", jobs: [vp, …], lensKey, selectedCityId, layers, args}   paint sprites for these views, in turn
// out: {type: "ready"} | {type: "failed", error}
//      {type: "result", id, bitmap, hits: [{item: index into resources.items, x, y, r}], ms, timings, masked}
//                                     masked: the mask asked for is applied (false: this canvas can't blur; main does it)
//      {type: "error", id, error}                                     this render failed (the main thread renders it)
import { freezeSprites } from "./art/sprites.js";
import { prepareWorld, applyLens } from "../world.js";
import { drawStatic, warmSprites } from "./map.js";
import { insetPath, applyInsetMask } from "./insetMask.js";

let w = null, itemIndex = null, citiesById = null, base = "";
let lensKey = null, lens = null, bandKey = "";
const modules = new Map(); // module URL → Promise<{layers: Map(id → layer), set(args)}>
let canvas = null, ctx = null, raster = "gpu";
let warmCanvas = null, warmCtx = null;
let chain = Promise.resolve();
let maskPath = null;
// OffscreenCanvas 2D filters (the mask's blur) are missing in some browsers.
const canBlur = (() => {
  try {
    const g = new OffscreenCanvas(1, 1).getContext("2d");
    g.filter = "blur(1px)";
    return g.filter === "blur(1px)";
  } catch {
    return false;
  }
})();
let warmJobs = [], warmTimer = 0;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

async function loadData(name) {
  try {
    const r = await fetch(new URL(`${name}.json`, base));
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

// In software mode every 2D canvas made here is a software one: the map's own, and the sprite caches the art modules
// make (terrain glyphs, city tiles, icons, sites). A GPU sprite drawn into a software canvas is read back from the GPU
// on each draw, which made a software render take seconds.
let patched = false;
function softwareCanvases() {
  if (patched || typeof OffscreenCanvas === "undefined") return;
  patched = true;
  const getContext = OffscreenCanvas.prototype.getContext;
  OffscreenCanvas.prototype.getContext = function (type, opts) {
    return getContext.call(this, type, type === "2d" ? { willReadFrequently: true, ...opts } : opts);
  };
}

async function init(m) {
  base = m.base;
  raster = m.raster || raster;
  if (raster === "cpu") {
    softwareCanvases();
    freezeSprites();
  }
  const [world, cities, resources] = await Promise.all([m.files.world, m.files.cities, m.files.resources].map((n) => (n ? loadData(n) : null)));
  if (!world || !cities) throw new Error("world or cities did not load");
  w = prepareWorld(world, cities, { resources });
  itemIndex = new Map((resources?.items || []).map((it, k) => [it, k]));
  citiesById = new Map(cities.map((c) => [c.id, c]));
  applyLens(w, null, null);
}

function moduleFor(url) {
  if (!modules.has(url)) {
    modules.set(url, import(url).then((mod) => {
      const made = mod.createLayers(w, { loadData });
      return { layers: new Map(made.layers.map((l) => [l.id, l])), set: made.set };
    }));
  }
  return modules.get(url);
}

// The layers to draw, as the main thread has them (its z order), in this worker's own objects.
async function layersFor(m) {
  const out = [];
  const set = new Map();
  for (const spec of m.layers || []) {
    const mod = await moduleFor(spec.module);
    if (!set.has(spec.module)) set.set(spec.module, mod.set(m.args?.[spec.module] || {}));
    const l = mod.layers.get(spec.id);
    if (l) out.push({ ...l, z: spec.z, visible: undefined }); // the main thread decided it is visible
  }
  await Promise.all(set.values());
  return out;
}

function setLens(m) {
  if (m.lensKey !== lensKey && "lens" in m) {
    lensKey = m.lensKey;
    lens = m.lens;
    bandKey = null;
  }
  const bk = m.band ? m.band.join(",") : "";
  if (bk !== bandKey) {
    bandKey = bk;
    applyLens(w, lens, m.band || null);
  }
}

async function render(m) {
  const t0 = performance.now();
  setLens(m);
  const layers = await layersFor(m);
  if (!canvas) {
    canvas = new OffscreenCanvas(m.W, m.H);
    ctx = canvas.getContext("2d", { willReadFrequently: raster === "cpu" }); // the hint keeps a canvas in software
  }
  if (canvas.width !== m.W || canvas.height !== m.H) {
    canvas.width = m.W;
    canvas.height = m.H;
  }
  const hits = {};
  const timings = {};
  drawStatic(ctx, m.vp, w, {
    timings, lens, showResources: m.showResources, resourceFilter: m.resourceFilter, selectedCity: citiesById.get(m.selectedCityId) || null,
    hits, layers, app: null,
  });
  let masked = false;
  if (m.mask && maskPath && canBlur) {
    const tM = performance.now();
    applyInsetMask(ctx, m.vp, maskPath);
    masked = true;
    timings.mask = performance.now() - tM;
  }
  const tD = performance.now();
  const bitmap = canvas.transferToImageBitmap();
  timings.raster = performance.now() - tD; // the canvas rasterises its recorded drawing here
  const out = (hits.resources || []).map((p) => ({ item: itemIndex.get(p.item) ?? -1, x: p.x, y: p.y, r: p.r }));
  post({ type: "result", id: m.id, bitmap, hits: out, ms: performance.now() - t0, timings, masked }, [bitmap]);
}

// Sprite warm-up, one view per task, between renders (a render drops the rest).
function warmNext(m) {
  warmTimer = 0;
  const vp = warmJobs.shift();
  if (!vp) return;
  chain = chain.then(async () => {
    const layers = await layersFor(m);
    warmCanvas ||= new OffscreenCanvas(8, 8);
    warmCtx ||= warmCanvas.getContext("2d");
    warmSprites(warmCtx, vp, w, { lens, selectedCity: citiesById.get(m.selectedCityId) || null, layers, app: null });
  }).catch((err) => console.warn("map worker: warm-up failed", err)).then(() => {
    if (warmJobs.length && !warmTimer) warmTimer = setTimeout(() => warmNext(m), 0);
  });
}

self.onmessage = ({ data: m }) => {
  if (m.type === "init") {
    chain = chain.then(() => init(m)).then(() => post({ type: "ready" }), (err) => post({ type: "failed", error: String(err?.stack || err) }));
  } else if (m.type === "render") {
    warmJobs = [];
    chain = chain.then(() => render(m)).catch((err) => post({ type: "error", id: m.id, error: String(err?.stack || err) }));
  } else if (m.type === "mask") {
    maskPath = m.rings ? insetPath(m.rings) : null;
  } else if (m.type === "warm") {
    warmJobs = m.jobs.slice(); // with the last render's lens
    if (!warmTimer) warmTimer = setTimeout(() => warmNext(m), 0);
  }
};
