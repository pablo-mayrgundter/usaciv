// node --test web/js/render/
import test from "node:test";
import assert from "node:assert/strict";
import { createFineBuilder } from "./fineMesh.js";
import { createFineHost } from "./fineWorker.js";

const n = 6;
const size = 10 * n * n + 2;
const level = Uint8Array.from({ length: size }, (_, i) => (i % 5 === 0 ? 0 : 1 + (i % 3)));
const owner = Int32Array.from({ length: size }, (_, i) => (level[i] ? 1 + (i % 2) : 0));
const opts = { n, level, owner, ownerFills: [null, "#aa8844", "#4488aa"], projection: undefined };

test("a face's arrays: whole vertices, a centre per cell, cells from the grid", () => {
  const b = createFineBuilder(opts);
  let cells = 0;
  for (let f = 0; f < 20; f++) {
    const r = b.face(f);
    assert.equal(r.f, f);
    assert.equal(r.mesh.length % 12, 0);
    assert.equal(r.lines.length % 24, 0); // pairs of 12-float vertices
    assert.equal(r.centres.length, 3 * r.idx.length);
    for (const i of r.idx) assert.ok(level[i] > 0);
    for (let k = 0; k < r.idx.length; k++) {
      const l = Math.hypot(r.centres[3 * k], r.centres[3 * k + 1], r.centres[3 * k + 2]);
      assert.ok(Math.abs(l - 1) < 1e-5);
    }
    cells += r.idx.length;
  }
  assert.ok(cells > 0);
  // an outline: edges of country 1's cells toward anything else
  const out = b.outline(0, 1);
  assert.equal(out.length % 24, 0);
  assert.ok(out.length > 0);
});

test("the host builds wanted faces first, and again when asked", async () => {
  const got = [];
  const host = createFineHost((m) => got.push(m));
  host({ type: "init", ...opts });
  host({ type: "want", faces: [7, 3] });
  await new Promise((r) => setTimeout(r, 300));
  const faces = got.filter((m) => m.type === "face").map((m) => m.f);
  assert.deepEqual(faces.slice(0, 2), [7, 3]);
  assert.equal(new Set(faces).size, 20);
  host({ type: "want", faces: [7], rebuild: [7] });
  host({ type: "outline", f: 7, id: 2 });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(got.some((m) => m.type === "outline" && m.f === 7 && m.id === 2));
  assert.equal(got.filter((m) => m.type === "face" && m.f === 7).length, 2);
});
