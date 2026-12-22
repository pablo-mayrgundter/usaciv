import { test } from "node:test";
import assert from "node:assert/strict";
import { getSprite, draftSprites, clearSprites } from "./sprites.js";

const g = new Proxy({}, { get: () => () => {}, set: () => true });
globalThis.OffscreenCanvas ??= class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return g; } };
const box = { x0: 0, y0: 0, x1: 1, y1: 1 };

test("a draft reuses a sprite of a near size; a full render paints the exact one", () => {
  clearSprites();
  let painted = 0;
  const get = (key, upx) => getSprite(key, upx, box, () => painted++);
  const a = get("a", 64);
  assert.equal(painted, 1);
  draftSprites(true);
  assert.equal(get("a", 32), a); // half the size: reused
  assert.equal(get("a", 90), a); // a little larger: reused
  assert.equal(painted, 1);
  get("a", 200); // over 1/0.6 larger: painted
  assert.equal(painted, 2);
  get("b", 32); // never painted
  assert.equal(painted, 3);
  draftSprites(false);
  assert.notEqual(get("a", 32), a);
  assert.equal(painted, 4);
  assert.equal(get("a", 64), a); // still there at its own size
  clearSprites();
});
