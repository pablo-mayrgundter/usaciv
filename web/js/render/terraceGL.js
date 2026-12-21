// The world hex grid's altitude terraces as a stepped 3D mesh, drawn with WebGL (roadmap globe-t100, #105).
//
// Each land cell is a hex (or pentagon) prism: its top sits at its altitude level, and a side wall drops to every
// lower neighbour (water is level 0, the sea surface). The vertex shader repeats worldLayer's frame projection (the
// globe centred on g, turned toward Albers by t, blended into Albers per vertex), plus two kinds of height:
//   - radial: tops stand off the sphere by level · RADIAL, which shows as relief along the rim;
//   - oblique: tops lift toward the top of the screen by level · lift px, so south-facing walls show everywhere,
//     like a strategy map seen from a little south of overhead. Both fade out as the globe blends into the inset.
// Depth is height along the view, so higher terraces hide what is behind them, and the far side is discarded.
// Light comes from the upper left of the view.
//
// The mesh renders into an offscreen canvas that the caller draws into its 2D context between the country fills
// and the borders. createTerraceGL returns null where WebGL is unavailable; the caller then keeps its Canvas 2D path.
//
//   createTerraceGL(cells, levelOf) → gl | null
//     cells: [{p: [x,y,z,ax,ay], q: Float64Array(5·k) corners, k, edgeNb, level, fill}], levelOf(j) → neighbour level
//     (edgeNb -1: an edge inside the cell, never a wall; levelOf should return a high level for it)
//   gl.setMesh(cells, levelOf)                replace the mesh
//   gl.render(view) → canvas | null          view: {c, e, n, cr, sr, t, full, x, y, scale, w, h, dpr, lift}
//   gl.lost                                   true once the context is lost (the caller falls back to 2D)

const RADIAL = 0.0016; // sphere radii per level, for the relief along the rim
const FLOATS = 12; // per vertex: p(3) level(1) albers(2) colour(3) normal(3)

const VS = `
attribute vec3 a_p;
attribute float a_l;
attribute vec2 a_a;
attribute vec3 a_c;
attribute vec3 a_n;
uniform vec3 u_c, u_e, u_n;
uniform vec2 u_rot;      // cos, sin of the turn toward Albers
uniform vec2 u_cam;      // camera centre, map km
uniform vec2 u_size;     // css px
uniform float u_scale;   // px per km
uniform float u_t, u_full, u_R, u_radial, u_lift;
uniform vec2 u_near;     // cos of the blend's far and near reach
varying vec3 v_c;
varying float v_d;
void main() {
  float r = 1.0 + a_l * u_radial;
  float d = dot(a_p, u_c);
  float u = u_R * r * dot(a_p, u_e), v = u_R * r * dot(a_p, u_n);
  if (d < 0.0) { float s = u_R / max(length(vec2(u, v)), 1e-6); u *= s; v *= s; }
  vec2 o = vec2(u * u_rot.x - v * u_rot.y, -u * u_rot.y - v * u_rot.x); // from the camera centre, km, y down
  float tv = u_full > 0.5 ? 1.0 : u_t * smoothstep(u_near.x, u_near.y, d);
  vec2 a = a_a - u_cam;
  vec2 m = mix(o, a, tv);
  m.y -= a_l * u_lift * (1.0 - tv) / u_scale;
  vec2 px = m * u_scale;
  gl_Position = vec4(px.x / (u_size.x * 0.5), -px.y / (u_size.y * 0.5), -mix(r * d, 1.0 + a_l * 0.01, tv) * 0.45, 1.0);
  // light from the upper left of the view, a little toward the viewer
  vec3 nv = vec3(dot(a_n, u_e), dot(a_n, u_n), dot(a_n, u_c));
  vec3 ns = vec3(nv.x * u_rot.x - nv.y * u_rot.y, nv.x * u_rot.y + nv.y * u_rot.x, nv.z);
  ns = normalize(mix(ns, vec3(0.0, 0.0, 1.0), tv));
  float lam = max(0.0, dot(ns, normalize(vec3(-0.45, 0.55, 0.7))));
  v_c = a_c * min(1.06, 0.6 + 0.5 * lam);
  v_d = u_full > 0.5 ? 1.0 : d;
}`;

const FS = `
precision mediump float;
varying vec3 v_c;
varying float v_d;
void main() {
  if (v_d < 0.0) discard;
  gl_FragColor = vec4(v_c, 1.0);
}`;

const parseColour = (s) => {
  if (s[0] === "#") return [1, 3, 5].map((k) => parseInt(s.slice(k, k + 2), 16) / 255);
  const m = s.match(/[\d.]+/g) || [0, 0, 0];
  return m.slice(0, 3).map((v) => Number(v) / 255);
};

/** The mesh: a fan over each cell's top, and a wall (two triangles) along each edge with a lower neighbour. */
export function terraceMesh(cells, levelOf) {
  let n = 0;
  for (const cell of cells) {
    n += 3 * (cell.k - 2);
    for (let d = 0; d < cell.k; d++) if (levelOf(cell.edgeNb[d]) < cell.level) n += 6;
  }
  const out = new Float32Array(n * FLOATS);
  let o = 0;
  const put = (q, k, level, col, nx, ny, nz) => {
    out[o++] = q[k]; out[o++] = q[k + 1]; out[o++] = q[k + 2];
    out[o++] = level;
    out[o++] = q[k + 3]; out[o++] = q[k + 4];
    out[o++] = col[0]; out[o++] = col[1]; out[o++] = col[2];
    out[o++] = nx; out[o++] = ny; out[o++] = nz;
  };
  for (const cell of cells) {
    const { p, q, k: m, level } = cell;
    const col = parseColour(cell.fill);
    for (let d = 1; d < m - 1; d++) {
      put(q, 0, level, col, p[0], p[1], p[2]);
      put(q, 5 * d, level, col, p[0], p[1], p[2]);
      put(q, 5 * (d + 1), level, col, p[0], p[1], p[2]);
    }
    for (let d = 0; d < m; d++) {
      const lo = levelOf(cell.edgeNb[d]);
      if (lo >= level) continue;
      const d2 = (d + 1) % m;
      // outward normal: from the cell centre toward the edge's midpoint, along the sphere
      const mx = (q[5 * d] + q[5 * d2]) / 2, my = (q[5 * d + 1] + q[5 * d2 + 1]) / 2, mz = (q[5 * d + 2] + q[5 * d2 + 2]) / 2;
      const s = mx * p[0] + my * p[1] + mz * p[2];
      let nx = mx - p[0] * s, ny = my - p[1] * s, nz = mz - p[2] * s;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const wall = col.map((v) => v * 0.92);
      put(q, 5 * d, level, wall, nx, ny, nz);
      put(q, 5 * d2, level, wall, nx, ny, nz);
      put(q, 5 * d2, lo, wall, nx, ny, nz);
      put(q, 5 * d, level, wall, nx, ny, nz);
      put(q, 5 * d2, lo, wall, nx, ny, nz);
      put(q, 5 * d, lo, wall, nx, ny, nz);
    }
  }
  return out;
}

export function createTerraceGL(cells, levelOf) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  let gl = null;
  try {
    gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, preserveDrawingBuffer: true });
  } catch {
    gl = null;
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
    console.warn("world terraces: WebGL shaders failed, using Canvas 2D", err);
    return null;
  }
  const buf = gl.createBuffer();
  let count = 0;
  const attrs = [["a_p", 3, 0], ["a_l", 1, 3], ["a_a", 2, 4], ["a_c", 3, 6], ["a_n", 3, 9]];
  const U = {};
  for (const name of ["u_c", "u_e", "u_n", "u_rot", "u_cam", "u_size", "u_scale", "u_t", "u_full", "u_R", "u_radial", "u_lift", "u_near"]) {
    U[name] = gl.getUniformLocation(prog, name);
  }
  const api = { lost: false, canvas, vertices: 0 };
  /** Replace the mesh (the fine level does, as faces come into view). */
  api.setMesh = function setMesh(cells2, levelOf2) {
    if (api.lost || gl.isContextLost()) return;
    const data = terraceMesh(cells2, levelOf2);
    count = api.vertices = data.length / FLOATS;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };
  api.setMesh(cells, levelOf);
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    api.lost = true;
  });

  api.render = function render(view) {
    if (api.lost || gl.isContextLost()) return null;
    const W = Math.max(1, Math.round(view.w * view.dpr)), H = Math.max(1, Math.round(view.h * view.dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [name, size, off] of attrs) {
      const loc = gl.getAttribLocation(prog, name);
      if (loc < 0) continue;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4);
    }
    gl.uniform3fv(U.u_c, view.c);
    gl.uniform3fv(U.u_e, view.e);
    gl.uniform3fv(U.u_n, view.n);
    gl.uniform2f(U.u_rot, view.cr, view.sr);
    gl.uniform2f(U.u_cam, view.x, view.y);
    gl.uniform2f(U.u_size, view.w, view.h);
    gl.uniform1f(U.u_scale, view.scale);
    gl.uniform1f(U.u_t, view.t);
    gl.uniform1f(U.u_full, view.full ? 1 : 0);
    gl.uniform1f(U.u_R, view.R);
    gl.uniform1f(U.u_radial, RADIAL * (1 - view.t));
    gl.uniform1f(U.u_lift, view.lift);
    gl.uniform2f(U.u_near, view.cosFar, view.cosNear);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    return canvas;
  };
  return api;
}
