// The fine world grid's builder, off the main thread (fineMesh.js): it builds faces one at a time, the wanted ones
// first, and posts each face's arrays back (transferred, not copied).
//
// in:  {type: "init", n, level, owner, ownerFills, projection}
//      {type: "want", faces: [f, …], rebuild?: [f, …]}  build these next (in this order), then the rest; rebuild:
//                                                     faces to send again (the main thread dropped them)
//      {type: "outline", f, id}                       one face's outline of country id
// out: {type: "face", f, mesh, lines, centres, idx, ms}
//      {type: "outline", f, id, data}
import { createFineBuilder } from "./fineMesh.js";

export function createFineHost(post) {
  let b = null, queue = [], done = new Set(), timer = 0;
  const step = () => {
    timer = 0;
    const f = queue.shift();
    if (f == null || !b) return;
    if (!done.has(f)) {
      const t0 = performance.now();
      const r = b.face(f);
      done.add(f);
      post({ type: "face", ...r, ms: performance.now() - t0 }, [r.mesh.buffer, r.lines.buffer, r.centres.buffer, r.idx.buffer]);
    }
    if (queue.length) timer = setTimeout(step, 0); // let a "want" reorder the queue between faces
  };
  const kick = () => { if (!timer && queue.length) timer = setTimeout(step, 0); };
  return function onMessage(m) {
    if (m.type === "init") {
      b = createFineBuilder(m);
      done = new Set();
      queue = Array.from({ length: 20 }, (_, f) => f);
    } else if (m.type === "want") {
      for (const f of m.rebuild || []) done.delete(f); // dropped from the GL cache: send again
      const want = m.faces.filter((f) => !done.has(f));
      queue = [...want, ...queue.filter((f) => !want.includes(f))];
    } else if (m.type === "outline" && b) {
      const data = b.outline(m.f, m.id);
      post({ type: "outline", f: m.f, id: m.id, data }, [data.buffer]);
    }
    kick();
  };
}

// as a worker
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  const onMessage = createFineHost((msg, transfer) => self.postMessage(msg, transfer));
  self.onmessage = (e) => onMessage(e.data);
}
