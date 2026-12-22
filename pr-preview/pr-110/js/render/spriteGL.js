// Screen-space sprites (the city banners) drawn in the globe's shared WebGL context (globeGL.js): every sprite is
// packed into one atlas texture once, and each frame is one draw of textured quads, so the banners cost the GPU next
// to nothing instead of a blit per banner on the full-screen 2D canvas.
//
//   createSpriteGL(shared) → sprites | null        shared: {gl, canvas}
//     sprites.draw(list, {w, h, dpr})              list: [{img, x, y, w?, h?, alpha}]: img a canvas / OffscreenCanvas /
//                                                  ImageBitmap, drawn at x, y (its top-left) and w × h, css px
//                                                  (default: its pixels 1:1 at dpr)
//     sprites.dispose()
//   Sprites are keyed by their image object: a repainted sprite is a new object. When the atlas fills up it is
//   emptied and refilled from what is drawn next.
const VS = `
attribute vec2 a_p;   // css px
attribute vec2 a_uv;
attribute float a_a;
uniform vec2 u_size;  // css px
varying vec2 v_uv;
varying float v_a;
void main() {
  v_uv = a_uv;
  v_a = a_a;
  gl_Position = vec4(a_p.x / u_size.x * 2.0 - 1.0, 1.0 - a_p.y / u_size.y * 2.0, 0.0, 1.0);
}
`;
const FS = `
precision mediump float;
uniform sampler2D u_img;
varying vec2 v_uv;
varying float v_a;
void main() { gl_FragColor = texture2D(u_img, v_uv) * v_a; }
`;
const ATLAS_W = 4096, ATLAS_H = 2048;

export function createSpriteGL(shared) {
  const gl = shared?.gl;
  if (!gl) return null;
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
  const aP = gl.getAttribLocation(prog, "a_p"), aUv = gl.getAttribLocation(prog, "a_uv"), aA = gl.getAttribLocation(prog, "a_a");
  const uSize = gl.getUniformLocation(prog, "u_size"), uImg = gl.getUniformLocation(prog, "u_img");
  const W = Math.min(ATLAS_W, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096), H = Math.min(ATLAS_H, W);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const buf = gl.createBuffer();
  let verts = new Float32Array(6 * 5 * 64);

  // Shelf packing: rows of the tallest sprite so far, left to right; full → start over.
  let slots = new WeakMap(), shelfY = 0, shelfH = 0, cursorX = 0, generation = 0;
  const reset = () => {
    slots = new WeakMap();
    shelfY = shelfH = cursorX = 0;
    generation++;
  };
  const GAP = 2; // transparent texels between sprites, so linear filtering never reads a neighbour
  function place(img) {
    const iw = img.width, ih = img.height;
    if (iw + GAP > W || ih + GAP > H) return null;
    if (cursorX + iw + GAP > W) {
      shelfY += shelfH;
      shelfH = 0;
      cursorX = 0;
    }
    if (shelfY + ih + GAP > H) return null;
    const s = { x: cursorX, y: shelfY, w: iw, h: ih, gen: generation };
    cursorX += iw + GAP;
    shelfH = Math.max(shelfH, ih + GAP);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, s.x, s.y, gl.RGBA, gl.UNSIGNED_BYTE, img);
    slots.set(img, s);
    api.uploads++;
    return s;
  }
  function slotOf(img) {
    const s = slots.get(img);
    if (s && s.gen === generation) return s;
    return place(img);
  }

  const api = { uploads: 0, resets: 0 };
  api.draw = function draw(list, { w, h, dpr }) {
    if (!list.length || gl.isContextLost()) return;
    // the atlas holds every sprite of this frame, or it is refilled with just those
    let ss = list.map((it) => slotOf(it.img));
    if (ss.some((s) => !s)) {
      reset();
      api.resets++;
      ss = list.map((it) => slotOf(it.img));
    }
    const need = list.length * 30;
    if (verts.length < need) verts = new Float32Array(need * 2);
    let o = 0;
    list.forEach((it, k) => {
      const s = ss[k];
      if (!s) return;
      const x0 = it.x, y0 = it.y, x1 = x0 + (it.w ?? s.w / dpr), y1 = y0 + (it.h ?? s.h / dpr);
      const u0 = s.x / W, v0 = s.y / H, u1 = (s.x + s.w) / W, v1 = (s.y + s.h) / H;
      const a = it.alpha ?? 1;
      for (const [x, y, u, v] of [[x0, y0, u0, v0], [x1, y0, u1, v0], [x0, y1, u0, v1], [x0, y1, u0, v1], [x1, y0, u1, v0], [x1, y1, u1, v1]]) {
        verts[o++] = x;
        verts[o++] = y;
        verts[o++] = u;
        verts[o++] = v;
        verts[o++] = a;
      }
    });
    gl.useProgram(prog);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform2f(uSize, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(uImg, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, o), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(aP);
    gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 20, 8);
    gl.enableVertexAttribArray(aA);
    gl.vertexAttribPointer(aA, 1, gl.FLOAT, false, 20, 16);
    gl.drawArrays(gl.TRIANGLES, 0, o / 5);
    gl.disableVertexAttribArray(aP);
    gl.disableVertexAttribArray(aUv);
    gl.disableVertexAttribArray(aA);
    gl.disable(gl.BLEND);
  };
  api.dispose = () => {
    gl.deleteTexture(tex);
    gl.deleteBuffer(buf);
    gl.deleteProgram(prog);
  };
  return api;
}
