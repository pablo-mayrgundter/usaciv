// The profiler's switches: each turns one pass off, so its cost can be bisected by frame rate (and by feel). A pass
// switched off leaves the rest drawing; the map looks different without it, as expected.

/** key: what `off=` takes, and the pass name it is timed under (perf.begin / perf.runs). */
export const TOGGLES = [
  { key: "static", label: "U.S. map re-render", what: "re-rendering the U.S. map's cache canvas (pans and zooms reuse the last one, stretched)" },
  { key: "world", label: "globe 2D", what: "the globe's 2D work: country paths (hit-testing, labels), the sea disk" },
  { key: "terraces", label: "terraces", what: "the coarse world grid's 3D terraces (WebGL)" },
  { key: "fine", label: "fine grid", what: "the fine world grid (WebGL), and building its faces" },
  { key: "labels", label: "country labels", what: "country names on the globe" },
  { key: "drape", label: "drape", what: "the U.S. map draped on the globe (WebGL), and its texture uploads" },
  { key: "overlays", label: "overlays", what: "hover, selection and highlights draped on the globe" },
  { key: "banners", label: "city banners", what: "the city banners and their hit areas" },
  { key: "minimap", label: "minimap", what: "the minimap in the corner" },
  { key: "warm", label: "sprite warm-up", what: "painting the next zoom's sprites in idle time" },
];

/**
 * From a query string (`?perf=1`, `?perf=sync`, `&off=drape,fine`, `&barrier=finish`): whether the profiler is on,
 * the toggle keys off (an unknown one ignored), sync timing, and its barrier ('read' by default: a 1-px readback,
 * which no browser can return early from; 'finish': gl.finish).
 */
export function parsePerfParams(search) {
  const params = new URLSearchParams(search ?? "");
  const mode = params.get("perf");
  const known = new Set(TOGGLES.map((t) => t.key));
  const off = new Set();
  for (const raw of (params.get("off") ?? "").split(",")) {
    const key = raw.trim();
    if (known.has(key)) off.add(key);
  }
  return { enabled: mode === "1" || mode === "sync", off, sync: mode === "sync", barrier: params.get("barrier") === "finish" ? "finish" : "read" };
}
