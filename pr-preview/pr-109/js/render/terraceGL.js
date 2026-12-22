// The world on the globe as one 3D mesh, drawn with WebGL (roadmap globe-t100, #105): the world hex grid's land
// cells as stepped terraces, and the borders between countries along the cells' edges.
//
// Each land cell is a hex (or pentagon) prism: its top sits at its altitude level, and a side wall drops to every
// lower neighbour (water is level 0, the sea surface). Borders are lines along cell edges between two countries, on
// top of the higher cell; the selected country's outline is gold. The vertex shader is worldLayer's frame projection
// (frameProjection there, kept in step): an orthographic globe seen from a camera tilted toward the south as you zoom
// in, turned toward Albers by t and blended into Albers per vertex near an inset, where tilt and heights go to zero.
// Depth is distance along the view, so nearer terraces hide what is behind them, and the far side is discarded.
// Light comes from the upper left of the view.
//
// The mesh renders into an offscreen canvas that the caller draws into its 2D context. createTerraceGL returns null
// where WebGL is unavailable; the caller then keeps its Canvas 2D path.
//
//   createTerraceGL(cells, levelOf, ownerOf) → gl | null
//     cells: [{p: [x,y,z,ax,ay], q: Float64Array(5·k) corners, k, edgeNb, level, fill, c}]
//     levelOf(j) → neighbour j's level, ownerOf(j) → its country (edgeNb -1: an edge inside the cell: no wall, no line)
//   gl.setMesh(cells, levelOf, ownerOf)       replace the mesh
//   gl.setSelected(country | null)            the country outlined in gold
//   gl.render(view) → canvas | null           view: see worldLayer's draw()
//   gl.lost                                   true once the context is lost (the caller falls back to 2D)

const FLOATS = 12; // per vertex: p(3) level(1) albers(2) colour(3) normal(3)
const BORDER = [0.27, 0.2, 0.12];
const SELECTED = [0.98, 0.84, 0.47];
const LINE_UP = 0.15; // lines sit this many levels above their cell's top, clear of it

const VS = `
attribute vec3 a_p;
attribute float a_l;
attribute vec2 a_a;
attribute vec3 a_c;
attribute vec3 a_n;
uniform vec3 u_c, u_e, u_up, u_cv; // view centre g; east; screen up and view direction (tilted)
uniform float u_s;       // sin(tilt): g's own height on the tilted screen, taken off so g stays at the centre
uniform vec2 u_rot;      // cos, sin of the turn toward Albers
uniform vec2 u_cam;      // camera centre, map km
uniform vec2 u_size;     // css px
uniform vec2 u_px;       // screen offset, css px (to thicken lines)
uniform float u_scale;   // px per km
uniform float u_t, u_R, u_radial, u_flat;
uniform vec3 u_ic;       // the inset's centre: the blend into its projection reaches out from here
uniform vec2 u_near;     // cos of the blend's far and near reach
varying vec3 v_c;
varying float v_d;
void main() {
  float r = 1.0 + a_l * u_radial;
  float d = dot(a_p, u_ic);
  float dv = dot(a_p, u_cv);
  float u = u_R * r * dot(a_p, u_e), v = u_R * (r * dot(a_p, u_up) - u_s);
  // (no horizon clamp, unlike the 2D polygons: a triangle across the horizon keeps its shape, and the pixels past
  // the horizon are discarded)
  vec2 o = vec2(u * u_rot.x - v * u_rot.y, -u * u_rot.y - v * u_rot.x); // from the camera centre, km, y down
  float tv = u_t * smoothstep(u_near.x, u_near.y, d);
  vec2 m = mix(o, a_a - u_cam, tv);
  vec2 px = m * u_scale + u_px;
  gl_Position = vec4(px.x / (u_size.x * 0.5), -px.y / (u_size.y * 0.5), -mix(r * dv, 1.0 + a_l * 0.01, tv) * 0.45, 1.0);
  if (u_flat > 0.5) {
    v_c = a_c;
  } else {
    // light from the upper left of the view, a little toward the viewer
    vec3 nv = vec3(dot(a_n, u_e), dot(a_n, u_up), dot(a_n, u_cv));
    vec3 ns = vec3(nv.x * u_rot.x - nv.y * u_rot.y, nv.x * u_rot.y + nv.y * u_rot.x, nv.z);
    ns = normalize(mix(ns, vec3(0.0, 0.0, 1.0), tv));
    float lam = max(0.0, dot(ns, normalize(vec3(-0.45, 0.55, 0.7))));
    v_c = a_c * min(1.06, 0.6 + 0.5 * lam);
  }
  v_d = tv > 0.5 ? 1.0 : dv;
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

function writer(out) {
  let o = 0;
  return (q, k, level, col, nx, ny, nz) => {
    out[o++] = q[k]; out[o++] = q[k + 1]; out[o++] = q[k + 2];
    out[o++] = level;
    out[o++] = q[k + 3]; out[o++] = q[k + 4];
    out[o++] = col[0]; out[o++] = col[1]; out[o++] = col[2];
    out[o++] = nx; out[o++] = ny; out[o++] = nz;
  };
}

/** The mesh: a fan over each cell's top, and a wall (two triangles) along each edge with a lower neighbour. */
export function terraceMesh(cells, levelOf) {
  let n = 0;
  for (const cell of cells) {
    n += 3 * (cell.k - 2);
    for (let d = 0; d < cell.k; d++) if (levelOf(cell.edgeNb[d]) < cell.level) n += 6;
  }
  const out = new Float32Array(n * FLOATS);
  const put = writer(out);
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

/**
 * Border lines: each cell edge between two countries (drawn from both sides, at each side's own height), or, with
 * `sel`, each edge of the selected country's cells toward any other country or the sea.
 */
export function borderLines(cells, levelOf, ownerOf, sel = null) {
  const pick = (cell, j) => {
    if (j < 0) return false;
    const o = ownerOf(j);
    if (sel) return cell.c === sel && o !== sel;
    return o && cell.c && o !== cell.c && levelOf(j) > 0;
  };
  let n = 0;
  for (const cell of cells) for (let d = 0; d < cell.k; d++) if (pick(cell, cell.edgeNb[d])) n += 2;
  const out = new Float32Array(n * FLOATS);
  const put = writer(out);
  const col = sel ? SELECTED : BORDER;
  for (const cell of cells) {
    const { p, q, k: m } = cell;
    for (let d = 0; d < m; d++) {
      const j = cell.edgeNb[d];
      if (!pick(cell, j)) continue;
      const h = Math.max(cell.level, levelOf(j)) + LINE_UP;
      put(q, 5 * d, h, col, p[0], p[1], p[2]);
      put(q, 5 * ((d + 1) % m), h, col, p[0], p[1], p[2]);
    }
  }
  return out;
}

export function createTerraceGL(cells, levelOf, ownerOf = () => null) {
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
  const bufs = { mesh: gl.createBuffer(), lines: gl.createBuffer(), sel: gl.createBuffer() };
  const counts = { mesh: 0, lines: 0, sel: 0 };
  const upload = (name, data) => {
    counts[name] = data.length / FLOATS;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };
  const attrs = [["a_p", 3, 0], ["a_l", 1, 3], ["a_a", 2, 4], ["a_c", 3, 6], ["a_n", 3, 9]].map(([n, s, o]) => [gl.getAttribLocation(prog, n), s, o]);
  const U = {};
  for (const name of ["u_c", "u_e", "u_up", "u_cv", "u_s", "u_rot", "u_cam", "u_size", "u_px", "u_scale", "u_t", "u_ic", "u_R", "u_radial", "u_flat", "u_near"]) {
    U[name] = gl.getUniformLocation(prog, name);
  }
  const api = { lost: false, canvas, vertices: 0 };
  let cur = { cells, levelOf, ownerOf }, selected = null;
  /** Replace the mesh (the fine level does, as faces come into view). */
  api.setMesh = function setMesh(cells2, levelOf2, ownerOf2 = cur.ownerOf) {
    if (api.lost || gl.isContextLost()) return;
    cur = { cells: cells2, levelOf: levelOf2, ownerOf: ownerOf2 };
    upload("mesh", terraceMesh(cells2, levelOf2));
    upload("lines", borderLines(cells2, levelOf2, ownerOf2));
    upload("sel", selected ? borderLines(cells2, levelOf2, ownerOf2, selected) : new Float32Array(0));
    api.vertices = counts.mesh;
  };
  api.setSelected = function setSelected(c) {
    if (c === selected || api.lost || gl.isContextLost()) return;
    selected = c;
    upload("sel", c ? borderLines(cur.cells, cur.levelOf, cur.ownerOf, c) : new Float32Array(0));
  };
  api.setMesh(cells, levelOf, ownerOf);
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    api.lost = true;
  });

  const bind = (name) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]);
    for (const [loc, size, off] of attrs) {
      if (loc < 0) continue;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4);
    }
  };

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
    gl.uniform3fv(U.u_c, view.c);
    gl.uniform3fv(U.u_e, view.e);
    gl.uniform3fv(U.u_up, view.up);
    gl.uniform3fv(U.u_cv, view.cv);
    gl.uniform1f(U.u_s, view.s);
    gl.uniform2f(U.u_rot, view.cr, view.sr);
    gl.uniform2f(U.u_cam, view.x, view.y);
    gl.uniform2f(U.u_size, view.w, view.h);
    gl.uniform2f(U.u_px, 0, 0);
    gl.uniform1f(U.u_scale, view.scale);
    gl.uniform1f(U.u_t, view.t);
    gl.uniform3fv(U.u_ic, view.ic);
    gl.uniform1f(U.u_R, view.R);
    gl.uniform1f(U.u_radial, view.radial);
    gl.uniform2f(U.u_near, view.cosFar, view.cosNear);
    gl.uniform1f(U.u_flat, 0);
    bind("mesh");
    gl.drawArrays(gl.TRIANGLES, 0, counts.mesh);
    gl.uniform1f(U.u_flat, 1);
    if (view.borders && counts.lines) {
      bind("lines");
      gl.drawArrays(gl.LINES, 0, counts.lines);
    }
    if (view.outline && counts.sel) {
      bind("sel");
      // a few px wide: the 1 px lines WebGL guarantees, drawn at small offsets
      const w = Math.max(1, Math.round(view.dpr * 1.5));
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1]].slice(0, w * 2 + 1)) {
        gl.uniform2f(U.u_px, dx / view.dpr, dy / view.dpr);
        gl.drawArrays(gl.LINES, 0, counts.sel);
      }
    }
    return canvas;
  };
  return api;
}
