// The main thread's side of the map renderer worker (mapWorker.js): one render in flight at a time, and of the ones
// asked for meanwhile only the latest is kept, so a moving camera never queues up stale work.
//
//   createMapRenderer({base, files, raster, strips, onResult, onFail}) → renderer | null (no workers / OffscreenCanvas here)
//     renderer.ready                 true once the worker has its world
//     renderer.request(req)          req: {key, vp, W, H, lens, lensKey, band, showResources, resourceFilter,
//                                    selectedCityId, layers: [{id, z, module}], args}; replaces any queued one
//     renderer.pending()             the request in flight or queued (null: none)
//     renderer.setMask(rings)        the U.S. outline the renders with req.mask are masked to (insetMask.js)
//     renderer.warm(jobs, req)       paint sprites for these views in the worker, after any render
//   onResult({req, bitmap, hits, ms, timings, masked}); onFail(error, req?) once the worker can't render (the caller renders itself)
export function createMapRenderer({ base, files, raster = "gpu", strips = 0, onResult, onFail }) {
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return null;
  let worker;
  try {
    worker = new Worker(new URL("./mapWorker.js", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  let inflight = null, next = null, seq = 0, sentLensKey = undefined, dead = false;
  const r = { ready: false };
  const fail = (error, req) => {
    if (dead) return;
    dead = true;
    r.ready = false;
    worker.terminate();
    onFail(error, req);
  };
  const flush = () => {
    if (!r.ready || inflight || !next) return;
    const req = next;
    next = null;
    const msg = { ...req, type: "render", id: ++seq };
    delete msg.lens;
    if (req.lensKey !== sentLensKey) msg.lens = req.lens;
    try {
      worker.postMessage(msg);
    } catch (err) { // something in the request can't be cloned
      fail(err, req);
      return;
    }
    sentLensKey = req.lensKey;
    inflight = { ...req, id: seq };
  };
  worker.onmessage = ({ data: m }) => {
    if (m.type === "ready") {
      r.ready = true;
      flush();
    } else if (m.type === "failed") {
      fail(m.error);
    } else if (m.type === "result") {
      const req = inflight;
      inflight = null;
      onResult({ req, bitmap: m.bitmap, hits: m.hits, ms: m.ms, timings: m.timings, masked: m.masked });
      flush();
    } else if (m.type === "error") {
      const req = inflight;
      inflight = null;
      fail(m.error, req);
    }
  };
  worker.onerror = (e) => fail(e.message || "map worker failed to load");
  worker.postMessage({ type: "init", base, files, raster, strips });
  r.request = (req) => {
    if (dead) return;
    next = req;
    flush();
  };
  r.pending = () => next || inflight;
  r.setMask = (rings) => {
    if (!dead) worker.postMessage({ type: "mask", rings });
  };
  r.warm = (jobs, req) => {
    if (dead || !r.ready || req.lensKey !== sentLensKey) return; // the worker's lens is another: skip
    try {
      worker.postMessage({ type: "warm", jobs, selectedCityId: req.selectedCityId, layers: req.layers, args: req.args });
    } catch {
      // not cloneable: no warm-up
    }
  };
  r.dead = () => dead;
  return r;
}
