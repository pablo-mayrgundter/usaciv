// The map-art layers in the map renderer's worker (render/mapWorker.js): the same layers as index.js makes, over a
// model of their own, fed the same data files and kept in step with the switches and the City View by the args the
// main thread sends with each render (index.js, worker.args).
//
//   createLayers(w, {loadData}) → {layers, set(args) → Promise}
//     args: {on: {roads, rail, …}, data: [names loaded on the main thread], cityView: null | {id, model: {placed,
//            inCity, tiles, city}}}; set() resolves once the model holds the same data as the main thread's.
import { createModel } from "./model.js";
import { makeLayers } from "./layers.js";

export function createLayers(w, { loadData }) {
  const model = createModel(w);
  const on = {};
  let cityView = null;
  const app = { get cityView() { return cityView; } };
  const layers = makeLayers(model, on, { app });
  const loads = new Map();
  return {
    layers,
    set(args) {
      Object.assign(on, args.on || {});
      cityView = args.cityView || null;
      return Promise.all((args.data || []).map((name) => {
        if (!loads.has(name)) loads.set(name, loadData(name).then((d) => model.setData(name, d)));
        return loads.get(name);
      }));
    },
  };
}
