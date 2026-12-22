// The profiler (`?perf=1`, or the backtick key): what each frame spends, by pass, for the optimisation passes.
// Ported from celestiary's js/perf (its sections, rolling stats, toggles, sync timing and Copy JSON), for this app's
// on-demand frames, its several canvases and GL contexts, and the work it does in idle time.
//
// Without `?perf=1` `enabled` is false and every hook returns at its first line: no clocks, no DOM.
//
// The hooks:
//   perf.frameBegin() / perf.frameEnd()     bracket a frame (main.js frame())
//   perf.begin(name) / perf.end(name)       bracket a pass; begin returns false when the pass is switched off
//                                           (toggles.js), so a pass reads `if (perf.begin("x")) {...} perf.end("x")`
//   perf.runs(key)                          whether a pass runs, for one decided away from its begin
//   perf.count(name, n)                     a per-frame count (vertices drawn, bytes uploaded, cache re-renders...)
//   perf.task(name, ms) / perf.time(name, fn)   work outside frames (idle-time builds, data loads)
//   perf.addContext(name, gl | ctx2d)       a canvas to wait for in sync timing (its GPU work at each pass's end)
//
// Timing is CPU time to issue each pass by default; the GPU's own work (WebGL, and the 2D canvas's raster) runs
// later. Sync timing (`?perf=sync`, or the checkbox) waits for every canvas at the end of each pass, so each pass's
// row is its wall-clock cost, GPU included (the frame rate drops).
import Sections, { CpuClock } from "./sections.js";
import { RollingStat, StatFamily, WINDOW } from "./stats.js";
import { TOGGLES, parsePerfParams } from "./toggles.js";

export const SNAPSHOT_VERSION = 1;
const OVERLAY_EVERY_MS = 500;
const IDLE_GAP_MS = 250; // a gap between frames longer than this is idle, not a slow frame
const TASKS_KEPT = 120;

export class Perf {
  constructor() {
    this.enabled = false;
    this.off = new Set();
    this._byKey = false;
  }

  /**
   * On if the URL asks (or force). opts: {search, doc, now, overlay = true, force, info: () => object (the view, for
   * the snapshot)}. Returns whether it is on.
   */
  install({ search, doc, now, overlay = true, force = false, info = null } = {}) {
    if (this.enabled) return true;
    const query = search ?? (typeof location === "undefined" ? "" : location.search);
    const params = parsePerfParams(query);
    if (!params.enabled && !force) return false;
    this._now = now ?? (() => performance.now());
    this.off = params.off;
    this.sync = params.sync;
    this.barrierKind = params.barrier;
    this.info = info;
    this.contexts = this.contexts || new Map();
    this.cpuClock = new CpuClock(this._now);
    this.sections = new Sections({
      start: (name) => this.cpuClock.start(name),
      stop: (name) => {
        if (this.sync) this._wait();
        this.cpuClock.stop(name);
      },
    });
    this.resetStats();
    this._frameOpen = false;
    this._lastFrameAt = null;
    this._lastOverlayAt = -Infinity;
    this.frameId = 0;
    this.enabled = true;
    this._observeLongTasks();
    if (typeof window !== "undefined") window.perf = this; // for the console: perf.snapshot()
    const page = overlay ? doc ?? (typeof document === "undefined" ? null : document) : null;
    if (page) {
      import("./overlay.js").then(({ default: Overlay }) => {
        if (!this.enabled || this.overlay) return;
        this.overlay = new Overlay({
          doc: page, off: this.off, sync: this.sync,
          onSync: (on) => this.setSync(on),
          onToggle: (key, runs) => this.setToggle(key, runs),
          onCopy: () => JSON.stringify(this.snapshot(), null, 2),
          onReset: () => this.resetStats(),
          onClose: () => this.show(false),
        });
        this._refresh(true);
      }).catch((err) => console.warn("perf: the overlay failed to load", err));
      // idle work and long tasks show up even when no frame is drawn
      this._timer = setInterval(() => this._refresh(true), 1000);
    }
    return true;
  }

  /** Show or hide it (the backtick key): shown without `?perf=1` it starts measuring, and hiding takes it off. */
  show(on) {
    if (on && !this.enabled) this._byKey = this.install({ force: true, info: this.info });
    else if (!on && this.enabled) {
      if (this._byKey) {
        this._byKey = false;
        this.uninstall();
        return;
      }
      if (this.overlay) this.overlay.root.style.display = "none";
      return;
    }
    if (this.overlay) this.overlay.root.style.display = on ? "" : "none";
  }

  /** Where the snapshot gets the view from: () => object. */
  setInfo(info) { this.info = info; }

  begin(name) {
    if (!this.enabled) return true;
    if (this.off.has(name)) return false;
    if (this._frameOpen) this.sections.open(name);
    return true;
  }

  end(name) {
    if (this.enabled && this._frameOpen) this.sections.close(name);
  }

  runs(key) { return !this.enabled || !this.off.has(key); }

  count(name, n = 1) {
    if (!this.enabled) return;
    if (this._frameOpen) this._counts[name] = (this._counts[name] ?? 0) + n;
    else this._idleCounts[name] = (this._idleCounts[name] ?? 0) + n;
  }

  /** A piece of work outside frames (or inside: it is also its own row), ms. */
  task(name, ms) {
    if (!this.enabled || !Number.isFinite(ms)) return;
    let t = this.tasks.get(name);
    if (!t) this.tasks.set(name, (t = { stat: new RollingStat(TASKS_KEPT), count: 0, total: 0 }));
    t.stat.add(ms);
    t.count++;
    t.total += ms;
  }

  time(name, fn) {
    if (!this.enabled) return fn();
    const t0 = this._now();
    try {
      return fn();
    } finally {
      this.task(name, this._now() - t0);
    }
  }

  /** A canvas whose GPU work sync timing waits for: a WebGL context, or a 2D context. */
  addContext(name, ctx) {
    this.contexts = this.contexts || new Map();
    if (ctx) this.contexts.set(name, ctx);
  }

  frameBegin() {
    if (!this.enabled) return;
    if (this._frameOpen) this._closeFrame(); // an exception skipped the last frame's end
    const now = this._now();
    if (this._lastFrameAt !== null && now - this._lastFrameAt < IDLE_GAP_MS) this.interval.add(now - this._lastFrameAt);
    this._lastFrameAt = now;
    this._frameOpen = true;
    this.frameId++;
    this._counts = {};
    this._frameT0 = now;
    this.sections.open("other"); // whatever runs outside a named pass
  }

  frameEnd() {
    if (!this.enabled || !this._frameOpen) return;
    const cpu = this._closeFrame();
    let total = 0;
    for (const ms of Object.values(cpu)) total += ms;
    this.cpu.add(cpu);
    this.cpuTotal.add(total);
    this.counts.add(this._counts);
    this._refresh(false);
  }

  _closeFrame() {
    this._frameOpen = false;
    this.sections.closeAll();
    return this.cpuClock.take();
  }

  _refresh(force) {
    const now = this._now();
    if (!this.overlay || (!force && now - this._lastOverlayAt < OVERLAY_EVERY_MS)) return;
    this._lastOverlayAt = now;
    this.overlay.update({ summary: this.summary(), sync: this.sync, note: this.note() });
  }

  setToggle(key, runs) {
    if (runs) this.off.delete(key);
    else this.off.add(key);
    this.resetStats(); // the old numbers were another configuration's
    this.onChange?.();
  }

  setSync(on) {
    if (on === this.sync) return;
    this.sync = on;
    this.resetStats();
  }

  resetStats() {
    this.cpu = new StatFamily(WINDOW);
    this.cpuTotal = new RollingStat(WINDOW);
    this.interval = new RollingStat(WINDOW);
    this.counts = new StatFamily(WINDOW);
    this.tasks = new Map();
    this.longTasks = [];
    this._idleCounts = {};
    this._counts = {};
    this._since = this._now ? this._now() : 0;
  }

  // Wait for every canvas's GPU work (sync timing), without counting it in the pass that asked.
  _wait() {
    for (const ctx of this.contexts.values()) {
      try {
        if (typeof ctx.readPixels === "function") {
          if (this.barrierKind === "finish") ctx.finish();
          else ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, this._px ||= new Uint8Array(4));
        } else if (typeof ctx.getImageData === "function") {
          ctx.getImageData(0, 0, 1, 1); // the 2D canvas's raster
        }
      } catch {
        // a lost context: nothing to wait for
      }
    }
  }

  _observeLongTasks() {
    if (this._lto || typeof PerformanceObserver === "undefined") return;
    try {
      this._lto = new PerformanceObserver((list) => {
        if (!this.enabled) return;
        for (const e of list.getEntries()) {
          this.longTasks.push({ at: Math.round(e.startTime), ms: Math.round(e.duration), name: e.attribution?.[0]?.containerType || e.name });
          if (this.longTasks.length > 200) this.longTasks.shift();
        }
      });
      this._lto.observe({ type: "longtask", buffered: false });
    } catch {
      this._lto = null; // not in this browser
    }
  }

  note() {
    if (this.sync) return `SYNC TIMING (${this.barrierKind}): each canvas's GPU work is waited for at every pass's end, so rows are wall-clock ms with the GPU's share; the frame rate is lower than real.`;
    return "CPU ms to issue each pass (the GPU's raster runs later): tick sync timing for the GPU's share, or switch passes off and watch the fps.";
  }

  /** Everything measured, rounded: the frame, the passes, the counts, the idle-time tasks and long tasks. */
  summary(digits = 3) {
    const round = (v) => Number(v.toFixed(digits));
    const im = this.interval.mean();
    const passes = this.cpu.names().map((name) => ({ name, cpu: this.cpu.get(name).summary(digits) }));
    const counts = {};
    for (const name of this.counts.names()) counts[name] = round(this.counts.get(name).mean());
    const tasks = {};
    for (const [name, t] of this.tasks) {
      tasks[name] = { count: t.count, totalMs: round(t.total), mean: round(t.stat.mean()), p95: round(t.stat.p95()), max: round(t.stat.max()) };
    }
    const secs = Math.max(1e-3, ((this._now ? this._now() : 0) - this._since) / 1000);
    const lt = this.longTasks;
    return {
      frame: {
        frames: this.cpuTotal.n,
        intervalMs: this.interval.summary(digits),
        fps: im > 0 ? round(1000 / im) : 0,
        cpu: this.cpuTotal.summary(digits),
      },
      passes,
      counts,
      idleCounts: { ...this._idleCounts },
      tasks,
      longTasks: {
        seconds: round(secs),
        count: lt.length,
        totalMs: lt.reduce((s, e) => s + e.ms, 0),
        maxMs: lt.reduce((m, e) => Math.max(m, e.ms), 0),
        last: lt.slice(-12),
      },
    };
  }

  snapshot() {
    let gpu = null;
    for (const ctx of (this.contexts || new Map()).values()) {
      if (typeof ctx.getParameter !== "function") continue;
      try {
        const dbg = ctx.getExtension("WEBGL_debug_renderer_info");
        gpu = {
          renderer: ctx.getParameter(ctx.RENDERER), vendor: ctx.getParameter(ctx.VENDOR),
          unmaskedRenderer: dbg ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
          unmaskedVendor: dbg ? ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null,
          maxTexture: ctx.getParameter(ctx.MAX_TEXTURE_SIZE),
        };
        break;
      } catch {
        // lost
      }
    }
    let view = {};
    try { view = this.info ? this.info() : {}; } catch (err) { view = { error: String(err) }; }
    const toggles = {};
    for (const t of TOGGLES) toggles[t.key] = !this.off.has(t.key);
    const mem = typeof performance !== "undefined" && performance.memory
      ? { usedMB: Math.round(performance.memory.usedJSHeapSize / 1e6), limitMB: Math.round(performance.memory.jsHeapSizeLimit / 1e6) } : null;
    return {
      tool: "usaciv perf",
      version: SNAPSHOT_VERSION,
      takenAt: new Date().toISOString(),
      link: typeof location === "undefined" ? "" : location.href,
      viewport: typeof window === "undefined" ? null : { width: window.innerWidth, height: window.innerHeight },
      devicePixelRatio: typeof window === "undefined" ? 1 : window.devicePixelRatio,
      userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
      hardwareConcurrency: typeof navigator === "undefined" ? null : navigator.hardwareConcurrency,
      memory: mem,
      gpu,
      timing: this.sync ? `sync (${this.barrierKind})` : "cpu-issue",
      toggles,
      view,
      units: "ms; passes are per frame (mean/p50/p95/max over the last frames drawn; runShare: the share of frames a pass ran in), counts are per-frame means, tasks are per run (outside frames)",
      timings: this.summary(),
    };
  }

  uninstall() {
    if (!this.enabled) return;
    this.enabled = false;
    clearInterval(this._timer);
    this._lto?.disconnect();
    this._lto = null;
    this.overlay?.dispose();
    this.overlay = null;
    this._frameOpen = false;
    this.off = new Set();
  }
}

/** The page's profiler: off unless main.js finds `?perf=1` (or the backtick key). */
export const perf = new Perf();
