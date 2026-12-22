// One WebGL context for the globe, drawn straight to a canvas in the page (under the 2D map canvas, which is then
// transparent where the globe shows): the terraces, the fine grid and the draped U.S. map all draw into it, so no frame
// copies a WebGL canvas into the 2D one, and the browser composites it as it is (no preserveDrawingBuffer).
//
//   createGlobeGL() → globe | null (no WebGL)
//     globe.canvas, globe.gl, globe.lost
//     globe.begin({w, h, dpr, cx, cy, r})   size the canvas, clear it to space and draw the globe's disk (sea, rim);
//                                           cx, cy, r: the sphere's centre and radius on screen, css px
//     globe.dispose()
const VS = `
attribute vec2 a_p;
void main() { gl_Position = vec4(a_p, 0.0, 1.0); }
`;
// The sea: the 2D canvas's radial gradient from a light spot up and left of the centre, as worldLayer drew it.
const FS = `
precision highp float;
uniform vec2 u_c;      // centre, device px from the top left
uniform float u_r, u_px, u_h; // radius and one css px in device px; canvas height
uniform vec3 u_space, u_sea0, u_sea1, u_rim;
uniform float u_rimA;
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_h - gl_FragCoord.y);
  float dist = length(p - u_c);
  // two-circle gradient: from (c - 0.3r, 0.1r) to (c, r); t solves |p - f - t d| = r0 + t dr
  vec2 f = u_c - 0.3 * u_r, d = u_c - f, q = p - f;
  float r0 = 0.1 * u_r, dr = 0.9 * u_r;
  float a = dot(d, d) - dr * dr, b = -2.0 * (dot(q, d) + r0 * dr), c = dot(q, q) - r0 * r0;
  float t = (-b - sqrt(max(0.0, b * b - 4.0 * a * c))) / (2.0 * a);
  vec3 sea = mix(u_sea0, u_sea1, clamp(t, 0.0, 1.0));
  vec3 col = mix(sea, u_space, smoothstep(u_r - 0.5, u_r + 0.5, dist));
  float rim = 1.0 - smoothstep(1.5 * u_px - 0.5, 1.5 * u_px + 0.5, abs(dist - u_r)); // a 3 css px stroke
  gl_FragColor = vec4(mix(col, u_rim, rim * u_rimA), 1.0);
}
`;

const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16) / 255);

export function createGlobeGL({ space = "#070d16", sea0 = "#21507a", sea1 = "#163a5c", rim = [140, 190, 235], rimA = 0.35 } = {}) {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  let gl = null;
  try {
    gl = canvas.getContext("webgl", { alpha: false, premultipliedAlpha: true, antialias: true, depth: true, preserveDrawingBuffer: false });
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
    console.warn("globe: WebGL shaders failed", err);
    return null;
  }
  const U = {};
  for (const n of ["u_c", "u_r", "u_px", "u_h", "u_space", "u_sea0", "u_sea1", "u_rim", "u_rimA"]) U[n] = gl.getUniformLocation(prog, n);
  const aP = gl.getAttribLocation(prog, "a_p");
  const tri = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tri);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const SPACE = hex(space), SEA0 = hex(sea0), SEA1 = hex(sea1), RIM = rim.map((v) => v / 255);

  const api = { canvas, gl, lost: false };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    api.lost = true;
  });
  api.begin = function begin({ w, h, dpr, cx, cy, r }) {
    if (api.lost || gl.isContextLost()) return false;
    const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.colorMask(true, true, true, true);
    gl.clearDepth(1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniform2f(U.u_c, cx * dpr, cy * dpr);
    gl.uniform1f(U.u_r, r * dpr);
    gl.uniform1f(U.u_px, dpr);
    gl.uniform1f(U.u_h, H);
    gl.uniform3fv(U.u_space, SPACE);
    gl.uniform3fv(U.u_sea0, SEA0);
    gl.uniform3fv(U.u_sea1, SEA1);
    gl.uniform3fv(U.u_rim, RIM);
    gl.uniform1f(U.u_rimA, rimA);
    gl.bindBuffer(gl.ARRAY_BUFFER, tri);
    gl.enableVertexAttribArray(aP);
    gl.vertexAttribPointer(aP, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(aP);
    return true;
  };
  api.dispose = () => {
    gl.deleteBuffer(tri);
    gl.deleteProgram(prog);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  return api;
}
