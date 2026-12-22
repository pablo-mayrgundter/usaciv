// The U.S. map masked to its country and a little coast around it, with a soft edge: beyond it the world layer shows.
// Used by the world layer on the main thread and by the map renderer's worker (mapWorker.js), so it needs no DOM.
//
//   insetPath(rings) → Path2D        rings: [[x, y, x, y, …] in map km, …]
//   applyInsetMask(g, vp, path)      g: the 2D context holding the map drawn for vp (see render/map.js)
export const MASK_KM = 28, MASK_BLUR_KM = 12; // the map shows within this of its country's outline, edge softened

export function insetPath(rings) {
  const path = new Path2D();
  for (const r of rings) {
    for (let k = 0; k < r.length; k += 2) (k ? path.lineTo : path.moveTo).call(path, r[k], r[k + 1]);
    path.closePath();
  }
  return path;
}

const newCanvas = (w, h) => {
  if (typeof document !== "undefined") {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    return cv;
  }
  return new OffscreenCanvas(w, h);
};

let maskCv = null;
export function applyInsetMask(g, vp, path) {
  const W = g.canvas.width, H = g.canvas.height;
  // The mask is blurred, so it is drawn small (its blur ~3 px there) and stretched over the map: blurring a canvas
  // the size of the map took longer than drawing the map.
  const blur = Math.min(24, Math.max(0.5, MASK_BLUR_KM * vp.s * vp.dpr));
  const f = Math.min(1, Math.max(1 / 8, 3 / blur));
  const mw = Math.max(1, Math.ceil(W * f)), mh = Math.max(1, Math.ceil(H * f));
  maskCv ||= newCanvas(mw, mh);
  if (maskCv.width !== mw || maskCv.height !== mh) { maskCv.width = mw; maskCv.height = mh; }
  const m = maskCv.getContext("2d");
  const sc = vp.s * vp.dpr * f;
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.clearRect(0, 0, mw, mh);
  m.filter = `blur(${(blur * f).toFixed(2)}px)`;
  m.setTransform(sc, 0, 0, sc, -vp.x0 * sc, -vp.y0 * sc);
  m.fillStyle = m.strokeStyle = "#000";
  m.lineJoin = "round";
  m.lineWidth = 2 * MASK_KM;
  m.fill(path, "evenodd");
  m.stroke(path);
  m.filter = "none";
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "destination-in";
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(maskCv, 0, 0, mw / f, mh / f);
  g.restore();
}
