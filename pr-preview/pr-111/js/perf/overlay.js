// The profiler's panel (perf.js), in the DOM: it never draws into the canvases it measures. Bottom-left, above the
// minimap. Redrawn a couple of times a second. Ported from celestiary's js/perf/Overlay.js.
import { TOGGLES } from "./toggles.js";

const STATUS_MS = 3000;
const GRAPH_W = 240, GRAPH_H = 44;
const TASK_ROWS = 12;

/** Passes by cost, each followed by the ones nested in it ("drape.x" under "drape"). */
export function treeOrder(passes) {
  const byCost = passes.slice().sort((a, b) => b.cpu.mean - a.cpu.mean);
  const names = new Set(passes.map((p) => p.name));
  const parentOf = (n) => (n.includes(".") ? n.slice(0, n.lastIndexOf(".")) : null);
  const out = [];
  const add = (p) => {
    out.push(p);
    for (const c of byCost) if (parentOf(c.name) === p.name) add(c);
  };
  for (const p of byCost) if (!names.has(parentOf(p.name))) add(p);
  return out;
}

export function fmtMs(v) {
  if (v == null || !Number.isFinite(v)) return "-";
  return v < 10 ? v.toFixed(2) : v < 100 ? v.toFixed(1) : v.toFixed(0);
}
export function fmtCount(v) {
  if (!v || !Number.isFinite(v)) return "0";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e4) return `${Math.round(v / 1e3)}k`;
  return v >= 10 ? String(Math.round(v)) : String(Number(v.toFixed(1)));
}

export default class Overlay {
  constructor({ doc, off, sync = false, onSync, onToggle, onCopy, onReset, onClose }) {
    this.doc = doc;
    this.onCopy = onCopy;
    const el = (tag, props = {}, style = {}) => {
      const e = doc.createElement(tag);
      Object.assign(e, props);
      Object.assign(e.style, style);
      return e;
    };
    this.root = el("div", { id: "perf-overlay" }, {
      position: "fixed", left: "8px", bottom: "8px", zIndex: "1000", font: "10.5px/1.3 ui-monospace, Menlo, monospace",
      color: "#ddd", background: "rgba(0, 0, 0, 0.82)", padding: "5px 7px", borderRadius: "4px",
      width: "max-content", maxWidth: "min(560px, calc(100vw - 16px))", maxHeight: "calc(100vh - 72px)", overflow: "auto",
      pointerEvents: "auto", userSelect: "text",
    });
    this.root.setAttribute("data-testid", "perf-overlay");
    // the app's keys and pointer handlers stay out of it
    for (const t of ["pointerdown", "wheel", "keydown", "click", "dblclick"]) this.root.addEventListener(t, (e) => e.stopPropagation());
    const header = el("div", {}, { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" });
    this.collapse = el("button", { textContent: "-", title: "Collapse" }, { width: "20px", cursor: "pointer" });
    this.title = el("span", { textContent: "perf" }, { fontWeight: "bold" });
    const copy = el("button", { textContent: "Copy JSON", title: "Copy a snapshot to paste back" }, { cursor: "pointer" });
    copy.setAttribute("data-testid", "perf-copy");
    copy.addEventListener("click", () => this._copy());
    const reset = el("button", { textContent: "Reset", title: "Forget what was measured, e.g. before trying something" }, { cursor: "pointer" });
    reset.addEventListener("click", () => onReset());
    const close = el("button", { textContent: "×", title: "Hide (the backtick key shows it again)" }, { cursor: "pointer" });
    close.addEventListener("click", () => onClose?.());
    this.status = el("span", {}, { color: "#9f9" });
    header.append(this.collapse, this.title, copy, reset, close, this.status);

    this.body = el("div");
    const toggles = el("div", {}, { display: "flex", flexWrap: "wrap", gap: "2px 10px", margin: "4px 0" });
    this.boxes = new Map();
    for (const t of TOGGLES) {
      const label = el("label", { title: `Run: ${t.what}` }, { cursor: "pointer", whiteSpace: "nowrap" });
      const box = el("input", { type: "checkbox", checked: !off.has(t.key) }, { verticalAlign: "middle" });
      box.setAttribute("data-testid", `perf-toggle-${t.key}`);
      box.addEventListener("change", () => { onToggle(t.key, box.checked); box.blur(); });
      label.append(box, ` ${t.label}`);
      toggles.append(label);
      this.boxes.set(t.key, box);
    }
    const syncLabel = el("label", { title: "Wait for every canvas's GPU work at the end of each pass: each row is then its wall-clock cost, GPU included (the frame rate drops)" }, { cursor: "pointer", whiteSpace: "nowrap", color: "#fc6" });
    this.syncBox = el("input", { type: "checkbox", checked: sync }, { verticalAlign: "middle" });
    this.syncBox.setAttribute("data-testid", "perf-sync");
    this.syncBox.addEventListener("change", () => { onSync(this.syncBox.checked); this.syncBox.blur(); });
    syncLabel.append(this.syncBox, " sync timing");
    toggles.append(syncLabel);

    this.graph = el("canvas", { width: GRAPH_W * 2, height: GRAPH_H * 2, title: "Frame interval (white) and frame CPU (orange), ms; lines at 16.7 and 33.3" }, { width: `${GRAPH_W}px`, height: `${GRAPH_H}px`, display: "block", margin: "3px 0" });
    this.note = el("div", {}, { color: "#fc6", margin: "3px 0", maxWidth: "520px", whiteSpace: "normal" });
    this.table = el("table", {}, { borderCollapse: "collapse" });
    this.extra = el("div", {}, { margin: "3px 0", color: "#aaa", maxWidth: "520px", whiteSpace: "normal" });
    this.body.append(this.graph, toggles, this.note, this.table, this.extra);
    this.root.append(header, this.body);
    this.collapse.addEventListener("click", () => {
      const hide = this.body.style.display !== "none";
      this.body.style.display = hide ? "none" : "";
      this.collapse.textContent = hide ? "+" : "-";
    });
    doc.body.appendChild(this.root);
  }

  update({ summary, sync, note }) {
    const { doc } = this;
    const f = summary.frame;
    this.syncBox.checked = sync;
    this.title.textContent = `perf${sync ? " SYNC" : ""}  ${f.fps ? `${f.fps.toFixed(0)} fps` : "idle"}  frame ${fmtMs(f.cpu.mean)} ms (p95 ${fmtMs(f.cpu.p95)}, max ${fmtMs(f.cpu.max)})  n ${f.frames}`;
    this.note.textContent = note;
    const cols = [["pass", "name"], [sync ? "wall" : "CPU", "mean"], ["p50", "p50"], ["p95", "p95"], ["max", "max"], ["ran", "runShare"]];
    const row = (cells, style = "") => {
      const tr = doc.createElement("tr");
      cells.forEach((text, i) => {
        const td = doc.createElement("td");
        td.textContent = text;
        td.style.cssText = `text-align: ${i === 0 ? "left; white-space: pre" : "right"}; padding: 0 4px;${style}`;
        tr.append(td);
      });
      return tr;
    };
    const rows = [row(cols.map(([h]) => h), " color: #8ac;")];
    for (const p of treeOrder(summary.passes)) {
      const c = p.cpu;
      rows.push(row([`${"  ".repeat(p.name.split(".").length - 1)}${p.name}`, fmtMs(c.mean), fmtMs(c.p50), fmtMs(c.p95), fmtMs(c.max), `${Math.round(c.runShare * 100)}%`]));
    }
    rows.push(row(["frame", fmtMs(f.cpu.mean), fmtMs(f.cpu.p50), fmtMs(f.cpu.p95), fmtMs(f.cpu.max), ""], " border-top: 1px solid #555; font-weight: bold;"));
    const tasks = Object.entries(summary.tasks).filter(([, t]) => t.totalMs >= 0.5).sort((a, b) => b[1].totalMs - a[1].totalMs).slice(0, TASK_ROWS);
    if (tasks.length) {
      rows.push(row(["idle-time task", "mean", "p95", "max", "runs", "total"], " color: #8ac; padding-top: 4px;"));
      for (const [name, t] of tasks) rows.push(row([name, fmtMs(t.mean), fmtMs(t.p95), fmtMs(t.max), String(t.count), fmtMs(t.totalMs)]));
    }
    this.table.replaceChildren(...rows);
    const counts = Object.entries(summary.counts).filter(([, v]) => v > 0).map(([n, v]) => `${n} ${fmtCount(v)}`).join("  ");
    const lt = summary.longTasks;
    this.extra.textContent = `per frame: ${counts || "-"}` +
      `  |  long tasks: ${lt.count} in ${Math.round(lt.seconds)} s (max ${lt.maxMs} ms, total ${lt.totalMs} ms)`;
    this._graph(summary);
  }

  _graph() {
    const p = globalThis.perf;
    const g = this.graph.getContext("2d");
    const W = this.graph.width, H = this.graph.height;
    g.clearRect(0, 0, W, H);
    const yOf = (ms) => H - Math.min(1, ms / 66.7) * H;
    g.strokeStyle = "rgba(255,255,255,.2)";
    g.lineWidth = 1;
    for (const ms of [16.7, 33.3]) {
      g.beginPath();
      g.moveTo(0, yOf(ms));
      g.lineTo(W, yOf(ms));
      g.stroke();
    }
    if (!p) return;
    const series = [[p.interval.samples(), "#eee"], [p.cpuTotal.samples(), "#f93"]];
    for (const [s, colour] of series) {
      if (!s.length) continue;
      g.strokeStyle = colour;
      g.lineWidth = 2;
      g.beginPath();
      const dx = W / Math.max(1, s.length - 1);
      s.forEach((v, i) => (i ? g.lineTo(i * dx, yOf(v)) : g.moveTo(0, yOf(v))));
      g.stroke();
    }
  }

  setStatus(text, ok = true) {
    this.status.textContent = text;
    this.status.style.color = ok ? "#9f9" : "#f99";
    clearTimeout(this.statusTimer);
    this.statusTimer = setTimeout(() => { this.status.textContent = ""; }, STATUS_MS);
  }

  /** Copy the snapshot; where the clipboard isn't allowed, show it to select and copy by hand. */
  async _copy() {
    const text = this.onCopy();
    try {
      await navigator.clipboard.writeText(text);
      this.setStatus("copied");
      return;
    } catch {
      // not allowed here: by hand
    }
    const area = this.doc.createElement("textarea");
    area.value = text;
    area.style.cssText = "width: 100%; height: 10em; font: 10px monospace; margin-top: 4px;";
    this.fallback?.remove();
    this.fallback = area;
    this.body.append(area);
    area.select();
    this.setStatus("select the text below and copy it", false);
  }

  dispose() {
    clearTimeout(this.statusTimer);
    this.root.remove();
  }
}
