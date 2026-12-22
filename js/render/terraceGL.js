// The world on the globe as one 3D mesh, drawn with WebGL (roadmap globe-t100, #105): the world hex grid's land
// cells as stepped terraces, and the borders between countries along the cells' edges.
//
// Each land cell is a hex (or pentagon) prism: its top sits at its altitude level, and a side wall drops to every
// lower neighbour (water is level 0, the sea surface). Borders are lines along cell edges between two countries, on
// top of the higher cell; the selected country's outline is gold. The vertex shader is worldLayer's frame projection
// (frameProjection there, kept in step): an orthographic globe, north up, seen from a camera tilted toward the south
// at middle zooms.
// Depth is distance along the view, so nearer terraces hide what is behind them, and the far side is discarded.
// Light comes from the upper left of the view.
//
// The mesh renders into an offscreen canvas that the caller draws into its 2D context, or, given a shared context
// (globeGL.js), straight into that one's canvas. createTerraceGL returns null where WebGL is unavailable; the caller
// then keeps its Canvas 2D path.
//
//   createTerraceGL(cells, levelOf, ownerOf, shared?) → gl | null     shared: {gl, canvas} (globeGL.js)
//     cells: [{p: [x,y,z,ax,ay], q: Float64Array(5·k) corners, k, edgeNb, level, fill, c}]
//     levelOf(j) → neighbour j's level, ownerOf(j) → its country (edgeNb -1: an edge inside the cell: no wall, no line)
//   gl.setMesh(cells, levelOf, ownerOf)       replace the mesh (one chunk)
//   gl.setChunks([{key, cells}])              draw these chunks: each one's buffers are built once and kept (the fine
//                                             level's icosahedron faces), so a pan that brings a face into view only
//                                             builds that face; levelOf/ownerOf stay the ones last given
//   gl.prepare(key, cells)                    build a chunk ahead of time (idle time), without drawing it
//   gl.prepareArrays(key, {mesh, lines})      a chunk from arrays built elsewhere (the fine grid's worker); its
//                                             selected outline then comes from gl.outlineOf(key, sel) → array | null
//                                             (null: not ready, asked again next frame)
//   gl.has(key)                               whether a chunk is built
//   gl.setSelected(country | null)            the country outlined in gold
//   gl.render(view, alpha = 1) → canvas | null   view: see worldLayer's draw(). Shared: drawn over what the context
//                                             holds, at alpha (the nearest surface only), and null is returned
//   gl.dispose()                              free its buffers (a shared context outlives it)
//   gl.lost                                   true once the context is lost (the caller falls back to 2D)

const FLOATS = 12; // per vertex: p(3) level(1) albers(2) colour(3) normal(3)
const BORDER = [0.27, 0.2, 0.12];
const SELECTED = [0.98, 0.84, 0.47];
const LINE_UP = 0.15; // lines sit this many levels above their cell's top, clear of it

// The globe's projection, shared with the drape (drapeGL.js): an orthographic globe centred on g (u_c), seen from a
// camera tilted toward the south (u_up, u_cv), north up. a_l lifts a point off the sphere by u_radial per level.
export const PROJECT_GLSL = `
uniform vec3 u_e, u_up, u_cv; // east; screen up and the view direction (tilted)
uniform float u_s;            // sin(tilt): g's own height on the tilted screen, taken off so g stays at the centre
uniform vec2 u_size;          // css px
uniform vec2 u_px;            // screen offset, css px (to thicken lines)
uniform float u_scale, u_R, u_radial;
float projectDv;
vec4 project(vec3 p, float level) {
  float r = 1.0 + level * u_radial;
  projectDv = dot(p, u_cv);
  vec2 m = vec2(u_R * r * dot(p, u_e), -u_R * (r * dot(p, u_up) - u_s)); // from the camera centre, km, y down
  vec2 px = m * u_scale + u_px;
  return vec4(px.x / (u_size.x * 0.5), -px.y / (u_size.y * 0.5), -r * projectDv * 0.45, 1.0);
}`;

const VS = `
attribute vec3 a_p;
attribute float a_l;
attribute vec2 a_a;
attribute vec3 a_c;
attribute vec3 a_n;
uniform float u_flat;
${PROJECT_GLSL}
varying vec3 v_c;
varying float v_d;
void main() {
  gl_Position = project(a_p, a_l);
  if (u_flat > 0.5) {
    v_c = a_c;
  } else {
    // light from the upper left of the view, a little toward the viewer
    vec3 ns = normalize(vec3(dot(a_n, u_e), dot(a_n, u_up), dot(a_n, u_cv)));
    float lam = max(0.0, dot(ns, normalize(vec3(-0.45, 0.55, 0.7))));
    v_c = a_c * min(1.06, 0.6 + 0.5 * lam);
  }
  v_d = projectDv;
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

/** The projection's uniforms (PROJECT_GLSL) from a view: {e, up, cv, s, w, h, scale, R, radial}. */
export function setView(gl, U, view) {
  gl.uniform3fv(U.u_e, view.e);
  gl.uniform3fv(U.u_up, view.up);
  gl.uniform3fv(U.u_cv, view.cv);
  gl.uniform1f(U.u_s, view.s);
  gl.uniform2f(U.u_size, view.w, view.h);
  gl.uniform2f(U.u_px, 0, 0);
  gl.uniform1f(U.u_scale, view.scale);
  gl.uniform1f(U.u_R, view.R);
  gl.uniform1f(U.u_radial, view.radial || 0);
}

export function createTerraceGL(cells, levelOf, ownerOf = () => null, shared = null) {
  if (typeof document === "undefined") return null;
  const canvas = shared ? shared.canvas : document.createElement("canvas");
  let gl = shared ? shared.gl : null;
  if (!shared) {
    try {
      gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, preserveDrawingBuffer: true });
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
    console.warn("world terraces: WebGL shaders failed, using Canvas 2D", err);
    return null;
  }
  // Chunks of the mesh, by key, each with its own buffers: the drawn ones are `active`.
  const chunks = new Map();
  let active = [];
  let useTick = 0;
  const newChunk = (cells2) => ({
    cells: cells2,
    bufs: { mesh: gl.createBuffer(), lines: gl.createBuffer(), sel: gl.createBuffer() },
    counts: { mesh: 0, lines: 0, sel: 0 },
    selFor: null,
    used: 0,
  });
  const upload = (ch, name, data) => {
    ch.counts[name] = data.length / FLOATS;
    gl.bindBuffer(gl.ARRAY_BUFFER, ch.bufs[name]);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  };
  const fillArrays = (ch, { mesh, lines }) => {
    upload(ch, "mesh", mesh);
    upload(ch, "lines", lines);
    ch.selFor = undefined;
  };
  const fill = (ch) => {
    upload(ch, "mesh", terraceMesh(ch.cells, cur.levelOf));
    upload(ch, "lines", borderLines(ch.cells, cur.levelOf, cur.ownerOf));
    ch.selFor = undefined; // the selected outline is built when drawn
  };
  const drop = (ch) => {
    for (const b of Object.values(ch.bufs)) gl.deleteBuffer(b);
  };
  const MAX_CHUNKS = 14; // kept beyond the drawn ones, least recently drawn dropped first
  const evict = () => {
    if (chunks.size <= MAX_CHUNKS) return;
    const keep = new Set(active);
    const old = [...chunks.entries()].filter(([k]) => !keep.has(k)).sort((a, b) => a[1].used - b[1].used);
    for (const [k, ch] of old.slice(0, chunks.size - MAX_CHUNKS)) {
      drop(ch);
      chunks.delete(k);
    }
  };
  const countVertices = () => active.reduce((n, k) => n + (chunks.get(k)?.counts.mesh ?? 0), 0);
  const attrs = [["a_p", 3, 0], ["a_l", 1, 3], ["a_a", 2, 4], ["a_c", 3, 6], ["a_n", 3, 9]].map(([n, s, o]) => [gl.getAttribLocation(prog, n), s, o]);
  const U = {};
  for (const name of ["u_e", "u_up", "u_cv", "u_s", "u_size", "u_px", "u_scale", "u_R", "u_radial", "u_flat"]) {
    U[name] = gl.getUniformLocation(prog, name);
  }
  const api = { lost: false, canvas, vertices: 0, gl };
  let cur = { levelOf, ownerOf }, selected = null;
  /** Replace the mesh with one chunk. */
  api.setMesh = function setMesh(cells2, levelOf2, ownerOf2 = cur.ownerOf) {
    if (api.lost || gl.isContextLost()) return;
    cur = { levelOf: levelOf2, ownerOf: ownerOf2 };
    for (const ch of chunks.values()) drop(ch);
    chunks.clear();
    const ch = newChunk(cells2);
    fill(ch);
    chunks.set("", ch);
    active = [""];
    api.vertices = countVertices();
  };
  api.prepare = function prepare(key, cells2) {
    if (api.lost || gl.isContextLost() || chunks.has(key)) return;
    const ch = newChunk(cells2);
    fill(ch);
    chunks.set(key, ch);
    evict();
  };
  api.prepareArrays = function prepareArrays(key, arrays) {
    if (api.lost || gl.isContextLost()) return;
    const old = chunks.get(key);
    if (old) drop(old);
    const ch = newChunk(null);
    fillArrays(ch, arrays);
    chunks.set(key, ch);
    evict();
    api.vertices = countVertices();
  };
  api.has = (key) => chunks.has(key);
  api.outlineOf = null;
  // list: [{key, cells}] (built here if missing), or [{key}] for chunks given by prepareArrays (skipped until given)
  api.setChunks = function setChunks(list) {
    if (api.lost || gl.isContextLost()) return;
    active = list.map(({ key, cells: c2 }) => {
      if (c2) api.prepare(key, c2);
      return key;
    });
    evict();
    api.vertices = countVertices();
  };
  api.setSelected = function setSelected(c) {
    selected = c; // each drawn chunk's outline follows when drawn
  };
  api.setMesh(cells, levelOf, ownerOf);
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    api.lost = true;
  });

  const bind = (ch, name) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, ch.bufs[name]);
    for (const [loc, size, off] of attrs) {
      if (loc < 0) continue;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4);
    }
  };

  api.render = function render(view, alpha = 1) {
    if (api.lost || gl.isContextLost()) return null;
    if (shared) {
      gl.clearDepth(1);
      gl.clear(gl.DEPTH_BUFFER_BIT); // over what is there (the globe's disk, a coarser level)
    } else {
      const W = Math.max(1, Math.round(view.w * view.dpr)), H = Math.max(1, Math.round(view.h * view.dpr));
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      gl.viewport(0, 0, W, H);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(prog);
    setView(gl, U, view);
    const drawn = active.filter((k) => chunks.has(k)).map((k) => [k, chunks.get(k)]);
    useTick++;
    gl.uniform1f(U.u_flat, 0);
    const meshes = () => {
      for (const [, ch] of drawn) {
        ch.used = useTick;
        if (!ch.counts.mesh) continue;
        bind(ch, "mesh");
        gl.drawArrays(gl.TRIANGLES, 0, ch.counts.mesh);
      }
    };
    const fading = shared && alpha < 1;
    if (fading) {
      // Faded over what is below like an image would be: depth first, then only the nearest surface, blended.
      gl.colorMask(false, false, false, false);
      meshes();
      gl.colorMask(true, true, true, true);
      gl.depthFunc(gl.EQUAL);
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, alpha);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      meshes();
      gl.depthFunc(gl.LEQUAL);
    } else {
      meshes();
    }
    gl.uniform1f(U.u_flat, 1);
    if (view.borders) {
      for (const [, ch] of drawn) {
        if (!ch.counts.lines) continue;
        bind(ch, "lines");
        gl.drawArrays(gl.LINES, 0, ch.counts.lines);
      }
    }
    if (view.outline && selected) {
      // a few px wide: the 1 px lines WebGL guarantees, drawn at small offsets
      const w = Math.max(1, Math.round(view.dpr * 1.5));
      for (const [k, ch] of drawn) {
        if (ch.selFor !== selected) {
          const data = ch.cells ? borderLines(ch.cells, cur.levelOf, cur.ownerOf, selected) : api.outlineOf?.(k, selected);
          if (data) {
            upload(ch, "sel", data);
            ch.selFor = selected;
          } else if (!ch.cells) {
            continue; // not ready yet
          }
        }
        if (!ch.counts.sel) continue;
        bind(ch, "sel");
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1]].slice(0, w * 2 + 1)) {
          gl.uniform2f(U.u_px, dx / view.dpr, dy / view.dpr);
          gl.drawArrays(gl.LINES, 0, ch.counts.sel);
        }
      }
      gl.uniform2f(U.u_px, 0, 0);
    }
    if (shared) {
      for (const [loc] of attrs) if (loc >= 0) gl.disableVertexAttribArray(loc);
      gl.disable(gl.BLEND);
      return null;
    }
    return canvas;
  };
  api.dispose = () => {
    for (const ch of chunks.values()) drop(ch);
    chunks.clear();
    if (shared) gl.deleteProgram(prog);
    api.lost = true;
  };
  return api;
}
