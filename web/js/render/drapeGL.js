// Flat maps draped on the globe, with WebGL (roadmap globe-t100): a canvas drawn in some flat projection (the U.S. hex
// map, in Albers map km) is textured onto the sphere, so it lies exactly where its places are, at any zoom, with no
// blend between projections. The caller gives each map's box in its own coordinates and an inverse projection; a grid
// of vertices over the box goes to the sphere (fine enough that the texture's own interpolation between them is far
// under a pixel), and the shader projects them like the globe (PROJECT_GLSL), discarding the far side.
//
//   createDrapeGL() → drape | null             null where WebGL is unavailable
//   createDrapeGL(shared?)                     shared: {gl, canvas} (globeGL.js): render() draws over that context's
//                                              frame and returns null
//   drape.render(view, layers) → canvas | null  view as for terraceGL; layers: [{canvas, version, box, toXYZ, alpha}]
//     box: {x0, y0, x1, y1} the canvas covers (its top-left is (x0, y0), y down); toXYZ(x, y) → unit vector
//     version: changes whenever the canvas's pixels or box change (re-uploaded only then)
import { PROJECT_GLSL, setView } from "./terraceGL.js";

const GRID = 48; // vertices per side of a map's box

const VS = `
attribute vec3 a_p;
attribute vec2 a_uv;
${PROJECT_GLSL}
varying vec2 v_uv;
varying float v_d;
void main() {
  gl_Position = project(a_p, 0.0);
  v_uv = a_uv;
  v_d = projectDv;
}`;

const FS = `
precision mediump float;
uniform sampler2D u_img;
uniform float u_alpha;
varying vec2 v_uv;
varying float v_d;
void main() {
  if (v_d < 0.0) discard;
  gl_FragColor = texture2D(u_img, v_uv) * u_alpha; // premultiplied
}`;

/** The grid over a box: per vertex xyz (3) and uv (2), and the triangles' indices. */
export function drapeMesh(box, toXYZ, n = GRID) {
  const v = new Float32Array((n + 1) * (n + 1) * 5);
  let o = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const x = box.x0 + ((box.x1 - box.x0) * i) / n, y = box.y0 + ((box.y1 - box.y0) * j) / n;
      const p = toXYZ(x, y);
      v[o++] = p[0]; v[o++] = p[1]; v[o++] = p[2];
      v[o++] = i / n; v[o++] = j / n;
    }
  }
  const idx = new Uint16Array(n * n * 6);
  o = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.set([a, b, d, a, d, c], o);
      o += 6;
    }
  }
  return { v, idx };
}

export function createDrapeGL(shared = null) {
  if (typeof document === "undefined") return null;
  const canvas = shared ? shared.canvas : document.createElement("canvas");
  let gl = shared ? shared.gl : null;
  if (!shared) {
    try {
      gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true });
    } catch {
      gl = null;
    }
  }
  if (!gl) return null;
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || "shader");
    return s;
  };
  let prog;
  try {
    prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
  } catch (err) {
    console.warn("drape: WebGL shaders failed", err);
    return null;
  }
  const U = {};
  for (const name of ["u_e", "u_up", "u_cv", "u_s", "u_size", "u_px", "u_scale", "u_R", "u_radial", "u_img", "u_alpha"]) {
    U[name] = gl.getUniformLocation(prog, name);
  }
  const aP = gl.getAttribLocation(prog, "a_p"), aUv = gl.getAttribLocation(prog, "a_uv");
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  const api = { lost: false, canvas, uploads: 0, uploadBytes: 0, gl };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    api.lost = true;
  });
  // per layer slot: its texture and mesh, kept while the layer's version and box hold
  const slots = [];
  let shrink = null; // a canvas to scale a map down to the largest texture the GPU takes

  function slot(k, layer) {
    let s = slots[k];
    if (!s) {
      s = slots[k] = { tex: gl.createTexture(), vbuf: gl.createBuffer(), ibuf: gl.createBuffer(), version: null, boxKey: null, count: 0 };
      gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    const b = layer.box;
    const boxKey = `${b.x0},${b.y0},${b.x1},${b.y1},${layer.n}`;
    if (s.boxKey !== boxKey) {
      const { v, idx } = drapeMesh(b, layer.toXYZ, layer.n || undefined);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.vbuf);
      gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.ibuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      s.count = idx.length;
      s.boxKey = boxKey;
    }
    if (s.version !== layer.version) {
      let src = layer.canvas;
      if (src.width > maxTex || src.height > maxTex) {
        const f = maxTex / Math.max(src.width, src.height);
        shrink ||= document.createElement("canvas");
        shrink.width = Math.floor(src.width * f);
        shrink.height = Math.floor(src.height * f);
        const c = shrink.getContext("2d");
        c.clearRect(0, 0, shrink.width, shrink.height);
        c.drawImage(src, 0, 0, shrink.width, shrink.height);
        src = shrink;
      }
      gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      s.version = layer.version;
      api.uploads++;
      api.uploadBytes += src.width * src.height * 4;
    }
    return s;
  }

  api.render = function render(view, layers) {
    if (api.lost || gl.isContextLost()) return null;
    if (!shared) {
      const W = Math.max(1, Math.round(view.w * view.dpr)), H = Math.max(1, Math.round(view.h * view.dpr));
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(prog);
    setView(gl, U, { ...view, radial: 0 });
    gl.uniform1i(U.u_img, 0);
    gl.activeTexture(gl.TEXTURE0);
    layers.forEach((layer, k) => {
      if (!layer || !(layer.alpha > 0) || !layer.canvas?.width) return;
      const s = slot(k, layer);
      gl.bindTexture(gl.TEXTURE_2D, s.tex);
      gl.uniform1f(U.u_alpha, layer.alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.vbuf);
      gl.enableVertexAttribArray(aP);
      gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 20, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, s.ibuf);
      gl.drawElements(gl.TRIANGLES, s.count, gl.UNSIGNED_SHORT, 0);
    });
    if (shared) {
      gl.disableVertexAttribArray(aP);
      gl.disableVertexAttribArray(aUv);
      gl.disable(gl.BLEND);
      return null; // drawn over the shared context's frame
    }
    return canvas;
  };
  return api;
}
