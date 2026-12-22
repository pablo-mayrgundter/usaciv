// The U.S. map renderer, off the main thread: drawStatic (map.js) into an OffscreenCanvas, the result sent back as an
// ImageBitmap (transferred, not copied). It keeps a world model of its own (prepareWorld over the same files), the
// sprite caches, and the registered static layers that can run here (their `worker` module; ext/layers/worker.js).
// mapRenderer.js is the main thread's side.
//
// in:  {type: "init", base, files: {world, cities, resources}, raster, strips}   base: the data folder's URL; raster "cpu":
//                                     a software canvas (its raster runs here, not in the GPU process that draws the
//                                     page's frames), "gpu": an accelerated one, drawn in strips (strips: 0 = as
//                                     many as its size needs, 1 = in one piece)
//      {type: "render", id, vp, W, H, lens?, lensKey, band, showResources, resourceFilter, selectedCityId,
//       layers: [{id, z, module}], args: {module: args}, draft}        lens: sent when lensKey changes; draft: the view
//                                     is moving, so sprites painted at another size do (sprites.js)
//      {type: "backdrop", …}                                          a render without names and icons, for the map shown
//                                     where no other is there yet; dropped if a render is asked for meanwhile
//      {type: "mask", rings}                                          the U.S. outline (insetMask.js), for renders with mask
//      {type: "warm", jobs: [vp, …], lensKey, selectedCityId, layers, args}   paint sprites for these views, in turn
// out: {type: "ready"} | {type: "failed", error}
//      {type: "result", id, bitmap, hits: [{item: index into resources.items, x, y, r}], ms, timings, masked}
//                                     masked: the mask asked for is applied (false: this canvas can't blur; main does it)
//      {type: "backdrop", bitmap | null, masked}                      null: dropped, or it failed
//      {type: "error", id, error}                                     this render failed (the main thread renders it)
import { freezeSprites, draftSprites } from "./art/sprites.js";
import { prepareWorld, applyLens } from "../world.js";
import { drawStatic, warmSprites, baseSpriteJobs } from "./map.js";
import { insetPath, makeInsetMask, stampInsetMask } from "./insetMask.js";

let w = null, itemIndex = null, citiesById = null, base = "";
let lensKey = null, lens = null, bandKey = "";
const modules = new Map(); // module URL → Promise<{layers: Map(id → layer), set(args)}>
let canvas = null, ctx = null, raster = "gpu", strips = 0;
let joined = null, joinCtx = null; // the strips, put together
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
  strips = m.strips || 0;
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

// A GPU canvas rasterises in the GPU process, which also draws the page's frames, and one big raster there holds up
// every frame behind it. So a large map is drawn in horizontal strips, each its own short raster, with a pause between
// them for frames to get through. Every strip is drawn with the whole view's vp (placement is the same in all of them)
// and a transform shifted to the strip, so together they are the map drawn in one piece (but for the
// antialiasing of curves that cross a strip's edge).
const STRIP_PX = 1.5e6, STRIP_PAUSE_MS = 8;
const STRIP_PAD_R = 6; // hex radii beyond a strip whose cells still reach into it (tall relief, skylines)
let shiftY = 0;
function shiftable(g) {
  const set = g.setTransform;
  g.setTransform = function (a, b, c, d, e, f) {
    if (typeof a === "object") set.call(this, a); // one read back with getTransform(): shifted already
    else set.call(this, a, b, c, d, e, f - shiftY);
  };
  return g;
}

let waiting = 0; // renders asked for and not started

async function render(m) {
  const backdrop = m.type === "backdrop";
  if (backdrop && (waiting || m.lensKey !== lensKey)) return post({ type: "backdrop", bitmap: null });
  if (!backdrop) waiting--;
  const t0 = performance.now();
  setLens(m);
  const layers = await layersFor(m);
  const n = raster === "cpu" ? 1 : strips || Math.max(1, Math.ceil((m.W * m.H) / STRIP_PX));
  const sh = Math.ceil(m.H / n);
  if (!canvas) {
    canvas = new OffscreenCanvas(m.W, sh);
    ctx = shiftable(canvas.getContext("2d", { willReadFrequently: raster === "cpu" })); // the hint keeps a canvas in software
  }
  if (canvas.width !== m.W || canvas.height !== sh) {
    canvas.width = m.W;
    canvas.height = sh;
  }
  ctx.mapHeight = m.H; // what fills the whole map fills this, not the strip
  const hits = {};
  const timings = {};
  const add = (k, t) => (timings[k] = (timings[k] || 0) + performance.now() - t);
  const masked = !!(m.mask && maskPath && canBlur);
  let mask = null;
  if (masked) {
    const tM = performance.now();
    mask = makeInsetMask(m.W, m.H, m.vp, maskPath);
    add("mask", tM);
  }
  const pxKm = 1 / (m.vp.s * m.vp.dpr), pad = STRIP_PAD_R * w.grid.R;
  let bitmap = null;
  try {
    draftSprites(!!m.draft);
    for (let k = 0; k < n; k++) {
      shiftY = k * sh;
      const y0 = m.vp.y0 + shiftY * pxKm;
      drawStatic(ctx, m.vp, w, {
        timings, lens, showResources: m.showResources, labels: !backdrop, resourceFilter: m.resourceFilter, selectedCity: citiesById.get(m.selectedCityId) || null,
        hits, layers, app: null, cull: n > 1 ? { x0: m.vp.x0, x1: m.vp.x1, y0: y0 - pad, y1: y0 + sh * pxKm + pad } : null,
      });
      if (mask) stampInsetMask(ctx, mask);
      const tR = performance.now();
      bitmap = canvas.transferToImageBitmap(); // the canvas rasterises its recorded drawing here
      if (n > 1) {
        if (!joined) {
          joined = new OffscreenCanvas(m.W, m.H);
          joinCtx = joined.getContext("2d");
        }
        if (k === 0 && (joined.width !== m.W || joined.height !== m.H)) {
          joined.width = m.W;
          joined.height = m.H;
        }
        joinCtx.drawImage(bitmap, 0, shiftY); // onto a clear canvas: the last transfer left it empty
        bitmap.close();
        bitmap = k === n - 1 ? joined.transferToImageBitmap() : null;
      }
      add("raster", tR);
      if (k < n - 1) {
        const tP = performance.now();
        await new Promise((r) => setTimeout(r, STRIP_PAUSE_MS));
        add("pauses between strips", tP);
        if (backdrop && waiting) {
          joined.width = m.W; // clear it of the strips so far
          return post({ type: "backdrop", bitmap: null });
        }
      }
    }
  } finally {
    shiftY = 0;
    draftSprites(false);
  }
  if (backdrop) return post({ type: "backdrop", bitmap, masked }, [bitmap]);
  const out = (hits.resources || []).map((p) => ({ item: itemIndex.get(p.item) ?? -1, x: p.x, y: p.y, r: p.r }));
  post({ type: "result", id: m.id, bitmap, hits: out, ms: performance.now() - t0, timings, masked }, [bitmap]);
}

// The cities' small sprites (map.js baseSpriteJobs), once, a few at a time between renders.
let baseJobs = null;
function paintBase() {
  if (baseJobs) return;
  baseJobs = []; // (made below, once the world is there)
  const next = () => {
    chain = chain.then(() => {
      if (waiting) return;
      try {
        baseJobs.shift()?.();
      } catch (err) {
        console.warn("map worker: city sprites failed", err);
        baseJobs = [];
      }
    }).then(() => baseJobs.length && setTimeout(next, 30));
  };
  chain = chain.then(() => {
    baseJobs = w ? baseSpriteJobs(w) : [];
    setTimeout(next, 500);
  });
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
    waiting++;
    chain = chain.then(() => render(m)).catch((err) => post({ type: "error", id: m.id, error: String(err?.stack || err) }));
    paintBase();
  } else if (m.type === "backdrop") {
    chain = chain.then(() => render(m)).catch((err) => {
      console.warn("map worker: backdrop failed", err);
      post({ type: "backdrop", bitmap: null });
    });
  } else if (m.type === "mask") {
    maskPath = m.rings ? insetPath(m.rings) : null;
  } else if (m.type === "warm") {
    warmJobs = m.jobs.slice(); // with the last render's lens
    if (!warmTimer) warmTimer = setTimeout(() => warmNext(m), 0);
  }
};
