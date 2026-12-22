// node --test web/js/perf/
import test from "node:test";
import assert from "node:assert/strict";
import Sections, { CpuClock } from "./sections.js";
import { RollingStat, StatFamily, percentile } from "./stats.js";
import { parsePerfParams } from "./toggles.js";
import { Perf } from "./perf.js";

test("percentile is nearest-rank", () => {
  assert.equal(percentile([], 0.5), 0);
  assert.equal(percentile([5, 1, 3], 0.5), 3);
  assert.equal(percentile([1, 2, 3, 4], 0.95), 4);
});

test("RollingStat keeps the last samples", () => {
  const s = new RollingStat(3);
  for (const v of [1, 2, 3, 4, NaN]) s.add(v);
  assert.deepEqual(s.samples(), [2, 3, 4]);
  assert.equal(s.mean(), 3);
  assert.equal(s.max(), 4);
});

test("StatFamily backfills names that start late", () => {
  const f = new StatFamily(10);
  f.add({ a: 1 });
  f.add({ a: 1, b: 2 });
  assert.deepEqual(f.get("b").samples(), [0, 2]);
  assert.equal(f.get("b").activeShare(), 0.5);
});

test("sections give exclusive time", () => {
  let t = 0;
  const clock = new CpuClock(() => t);
  const s = new Sections(clock);
  s.open("frame");
  t = 2;
  s.open("inner");
  t = 7;
  s.close("inner");
  t = 8;
  s.closeAll();
  assert.deepEqual(clock.take(), { frame: 3, inner: 5 });
});

test("parsePerfParams", () => {
  const p = parsePerfParams("?perf=1&off=drape,nope,fine");
  assert.equal(p.enabled, true);
  assert.deepEqual([...p.off].sort(), ["drape", "fine"]);
  assert.equal(p.sync, false);
  assert.equal(parsePerfParams("?perf=sync").sync, true);
  assert.equal(parsePerfParams("").enabled, false);
});

test("Perf: off by default, hooks are no-ops", () => {
  const p = new Perf();
  assert.equal(p.install({ search: "", overlay: false }), false);
  assert.equal(p.begin("drape"), true);
  p.end("drape");
  p.frameBegin();
  p.frameEnd();
  assert.equal(p.time("x", () => 4), 4);
});

test("Perf: frames, passes, toggles, counts, tasks, snapshot", () => {
  let t = 0;
  const p = new Perf();
  assert.equal(p.install({ search: "?perf=1&off=banners", overlay: false, now: () => t, info: () => ({ view: "home" }) }), true);
  for (let i = 0; i < 3; i++) {
    p.frameBegin();
    t += 1;
    assert.equal(p.begin("drape"), true);
    t += 4;
    p.count("uploads", 2);
    p.end("drape");
    assert.equal(p.begin("banners"), false);
    p.end("banners");
    t += 11;
    p.frameEnd();
  }
  p.task("load world", 30);
  const s = p.summary();
  const drape = s.passes.find((x) => x.name === "drape");
  assert.equal(drape.cpu.mean, 4);
  assert.equal(s.passes.find((x) => x.name === "other").cpu.mean, 12);
  assert.equal(s.frame.cpu.mean, 16);
  assert.equal(s.frame.fps, 62.5);
  assert.equal(s.counts.uploads, 2);
  assert.equal(s.tasks["load world"].count, 1);
  const snap = p.snapshot();
  assert.equal(snap.tool, "usaciv perf");
  assert.equal(snap.toggles.banners, false);
  assert.equal(snap.toggles.drape, true);
  assert.deepEqual(snap.view, { view: "home" });
  JSON.stringify(snap);
  p.setToggle("banners", true);
  assert.equal(p.begin("banners"), true);
  assert.equal(p.summary().frame.frames, 0); // reset on toggle
  p.uninstall();
  assert.equal(p.enabled, false);
});

test("treeOrder nests children under parents", async () => {
  const { treeOrder } = await import("./overlay.js");
  const p = (name, mean) => ({ name, cpu: { mean } });
  const out = treeOrder([p("world.build", 9), p("drape", 5), p("world", 1), p("drape.paint", 2), p("other", 3)]);
  assert.deepEqual(out.map((x) => x.name), ["drape", "drape.paint", "other", "world", "world.build"]);
});
