'use strict';
// The racket in 3D on plain WebGL, no libraries. All parts share one mesh (racket.bin): 16-bit
// positions, baked occlusion, the part number and a normal in every vertex. Colors come from the
// page by the part number, so a new color is just a redraw.
window.Racket3D = (() => {
  const CAM = 430; // camera distance, mm
  const DEEP = 75; // half of the depth range, mm
  const WALL = 15; // from the racket's middle to the court under it, mm
  const MID_Z = 2; // the racket turns around the middle of its thickness
  const PITCH = 0.1; // the head leans a little to the camera
  const SM = 1024; // shadow map size
  const SM_HALF = 74; // half of the shadow map's side, mm
  const WS = 256; // size of the soft shadow on the court
  const LAYER = 0.24; // print layer, mm
  const FILL = 0.9; // share of the viewer the racket takes

  // ---------- small math: column-major matrices, as WebGL takes them ----------
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }
  const shift = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
  const rotX = (a) => { const c = Math.cos(a); const s = Math.sin(a); return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; };
  const rotY = (a) => { const c = Math.cos(a); const s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]; };
  const rotZ = (a) => { const c = Math.cos(a); const s = Math.sin(a); return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };

  // ---------- pose ----------
  // The racket lies across the viewer: of all tilts the one that shows it largest is taken.
  const OUTLINE = [];
  for (let i = 0; i < 40; i++) {
    const t = (i / 40) * 2 * Math.PI;
    OUTLINE.push([23.63 * Math.cos(t) * (1 + 0.05 * Math.sin(t)), 30 * Math.sin(t)]);
    OUTLINE.push([4.3 * Math.cos(t), 32.6 + 4.3 * Math.sin(t)]);
  }
  OUTLINE.push([-6.6, -91], [6.6, -91], [-6.6, -88], [6.6, -88]);
  const poses = new Map();
  function poseFor(aspect) {
    const key = aspect.toFixed(3);
    if (poses.has(key)) return poses.get(key);
    let best = null;
    for (let deg = 0; deg <= 60; deg++) {
      const a = (deg * Math.PI) / 180;
      const c = Math.cos(a);
      const s = Math.sin(a);
      let x0 = 1e9; let x1 = -1e9; let y0 = 1e9; let y1 = -1e9;
      OUTLINE.forEach(([x, y]) => {
        const X = x * c + y * s;
        const Y = y * c - x * s;
        x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
      });
      const half = Math.max((y1 - y0) / 2, (x1 - x0) / 2 / aspect) / FILL;
      if (!best || half < best.half - 0.05) best = { tilt: a, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, half, aspect };
    }
    poses.set(key, best);
    return best;
  }

  // ---------- light ----------
  const L = unit([-0.42, 0.62, 0.72]);
  const LX = unit(cross([0, 1, 0], L));
  const LY = cross(L, LX);
  const LIGHT = new Float32Array([
    LX[0] / SM_HALF, LY[0] / SM_HALF, -L[0] / SM_HALF, 0,
    LX[1] / SM_HALF, LY[1] / SM_HALF, -L[1] / SM_HALF, 0,
    LX[2] / SM_HALF, LY[2] / SM_HALF, -L[2] / SM_HALF, 0,
    0, 0, 0, 1]);

  // ---------- shaders ----------
  const HEAD = `
attribute vec3 aPos; attribute vec2 aMeta; attribute vec3 aNor;
const float UNIT = ${(1 / 300).toFixed(9)};
uniform mat4 uM;`;
  const VS_DEPTH = `${HEAD}
uniform mat4 uLight;
void main(){ gl_Position = uLight * (uM * vec4(aPos * UNIT, 1.0)); }`;
  const FS_DEPTH = `precision highp float;
void main(){
  vec4 e = fract(gl_FragCoord.z * vec4(1.0, 255.0, 65025.0, 16581375.0));
  gl_FragColor = e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}`;
  // the racket's silhouette thrown on the court along the light
  const VS_WALL = `${HEAD}
uniform vec3 uL; uniform float uSpan;
void main(){
  vec3 p = (uM * vec4(aPos * UNIT, 1.0)).xyz;
  p -= uL * ((p.z + ${WALL.toFixed(1)}) / uL.z);
  gl_Position = vec4(p.xy / uSpan, 0.0, 1.0);
}`;
  const FS_WHITE = 'precision mediump float; void main(){ gl_FragColor = vec4(1.0); }';
  const VS_QUAD = 'attribute vec2 aQ; varying vec2 vUv; void main(){ vUv = aQ * 0.5 + 0.5; gl_Position = vec4(aQ, 0.0, 1.0); }';
  const FS_BLUR = `precision highp float;
varying vec2 vUv; uniform sampler2D uT; uniform vec2 uD;
void main(){
  float s = 0.0; float n = 0.0;
  for (int i = -9; i <= 9; i++) {
    float x = float(i) * 1.5; float w = exp(-x * x / 60.0);
    s += texture2D(uT, vUv + uD * x).r * w; n += w;
  }
  gl_FragColor = vec4(vec3(s / n), 1.0);
}`;
  const COMMON = `
vec3 toSrgb(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 tone(vec3 c){ return c / (1.0 + max(c - 0.8, 0.0) * 0.9); }
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`;
  const FS_COURT = `precision highp float;
varying vec2 vUv; uniform sampler2D uT; uniform vec2 uHalf; uniform float uSpan; uniform vec3 uCourt; uniform float uLine;
${COMMON}
void main(){
  vec2 n = vUv * 2.0 - 1.0;
  vec2 p = n * uHalf * ${((CAM + WALL) / CAM).toFixed(6)};
  float sh = texture2D(uT, p / uSpan * 0.5 + 0.5).r;
  vec3 c = uCourt;
  // a court line across the lower corner
  vec2 d = normalize(vec2(0.80, 0.60));
  float q = dot(p - vec2(0.55, -0.62) * uHalf, vec2(d.y, -d.x));
  float px = uHalf.y * 0.004 + 0.10;
  float line = smoothstep(-px, px, q + 3.2) * smoothstep(-px, px, 3.2 - q);
  c = mix(c, vec3(0.80, 0.83, 0.84), line * uLine);
  float g = hash(floor(p * 5.0)) - 0.5;
  c *= 1.0 + 0.05 * g;
  c *= 1.10 - 0.16 * dot(n - vec2(-0.35, 0.45), n - vec2(-0.35, 0.45)) * 0.5;
  c *= 1.0 - 0.62 * sh;
  c = toSrgb(tone(c)) + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;
  const VS_MAIN = `${HEAD}
uniform mat4 uVP; uniform mat4 uLight; uniform vec4 uCol[6]; uniform vec4 uMat[6];
varying vec3 vW; varying vec3 vLp; varying vec3 vLn; varying vec4 vCol; varying vec4 vMat; varying vec2 vMeta;
void main(){
  vLp = aPos * UNIT;
  vec4 w = uM * vec4(vLp, 1.0);
  vW = w.xyz; vLn = aNor; vMeta = vec2(aMeta.x / 255.0, aMeta.y);
  int i = int(aMeta.y + 0.5);
  vCol = uCol[i]; vMat = uMat[i];
  gl_Position = uVP * w;
}`;
  const fsMain = (deriv) => `${deriv ? '#extension GL_OES_standard_derivatives : enable\n' : ''}precision highp float;
varying vec3 vW; varying vec3 vLp; varying vec3 vLn; varying vec4 vCol; varying vec4 vMat; varying vec2 vMeta;
uniform mat4 uM; uniform mat4 uLight; uniform vec3 uL; uniform sampler2D uSM; uniform float uHiId; uniform float uHi;
${COMMON}
float depthAt(vec2 t){ return dot(texture2D(uSM, t), vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0)); }
float lit(vec3 w){
  vec3 p = (uLight * vec4(w, 1.0)).xyz * 0.5 + 0.5;
  p.z -= 0.0012;
  vec2 t = p.xy * ${SM}.0 - 0.5; vec2 b = floor(t); vec2 f = t - b;
  float s = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    float wx = x == -1 ? 1.0 - f.x : (x == 2 ? f.x : 1.0);
    float wy = y == -1 ? 1.0 - f.y : (y == 2 ? f.y : 1.0);
    s += wx * wy * step(p.z, depthAt((b + vec2(float(x), float(y)) + 0.5) / ${SM}.0));
  }
  return s / 9.0;
}
float spec(vec3 N, vec3 V, vec3 D, float a2){
  vec3 H = normalize(V + D); float nh = max(dot(N, H), 0.0); float nl = max(dot(N, D), 0.0); float nv = max(dot(N, V), 0.05);
  float d = nh * nh * (a2 - 1.0) + 1.0; float k = sqrt(a2) * 0.5;
  return a2 / (3.14159 * d * d) * nl / (4.0 * (nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
}
void main(){
  vec3 V = normalize(vec3(0.0, 0.0, ${CAM}.0) - vW);
  vec3 ln = normalize(vLn);
  float ribbon = step(4.5, vMeta.y);
${deriv ? `
  // print layers: faint ribs across the thickness, gone where they get finer than a pixel
  float ph = vLp.z / ${LAYER};
  float slope = sqrt(max(1.0 - ln.z * ln.z, 0.0));
  float amp = (1.0 - ribbon) * vMat.w * (1.0 - smoothstep(0.17, 0.36, fwidth(ph))) * smoothstep(0.03, 0.20, slope);
  if (amp > 0.0) ln = normalize(ln + (vec3(0.0, 0.0, 1.0) - ln * ln.z) / slope * amp * cos(ph * 6.28318));` : ''}
  mat3 R = mat3(uM[0].xyz, uM[1].xyz, uM[2].xyz);
  vec3 N = normalize(R * ln);
  if (ribbon > 0.5 && dot(N, V) < 0.0) N = -N;
  float ao = vMeta.x;
  float sh = lit(vW + normalize(R * normalize(vLn)) * (ribbon > 0.5 ? 0.0 : 0.32) + uL * 0.25);
  float nl = max(dot(N, uL), 0.0);
  vec3 amb = mix(vec3(0.27, 0.28, 0.30), vec3(0.46, 0.46, 0.47), N.z * 0.5 + 0.5) * (0.86 + 0.28 * N.y);
  vec3 F = normalize(vec3(0.75, -0.10, 0.66));
  float fill = max(dot(N, F) * 0.75 + 0.25, 0.0) * 0.17;
  vec3 D = amb * mix(0.25, 1.0, ao) + vec3(fill * mix(0.4, 1.0, ao)) + vec3(0.62, 0.61, 0.59) * nl * sh;
  vec3 alb = vCol.rgb;
  float a = vCol.a * vCol.a; float a2 = a * a;
  vec3 tint = mix(vec3(1.0), alb / max(max(alb.r, alb.g), max(alb.b, 0.05)), vMat.y);
  float s = spec(N, V, uL, a2) * 1.9 * sh + spec(N, V, F, a2) * 0.45 * ao;
  vec3 r = reflect(-V, N);
  float sky = smoothstep(-0.2, 0.9, r.y * 0.6 + r.z * 0.35) * mix(0.3, 1.0, ao);
  float fres = 0.04 + 0.5 * pow(1.0 - max(dot(N, V), 0.0), 5.0) * (1.0 - vCol.a);
  vec3 c = alb * D + tint * vMat.x * (0.04 * s + fres * sky * 0.35 * (1.0 - 0.7 * vCol.a)) + tint * vMat.z * (0.35 * s * 0.12 + 0.16 * sky * sky);
  c = tone(c);
  float hi = (1.0 - step(0.5, abs(vMeta.y - uHiId))) * uHi;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, lum > 0.45 ? c * vec3(0.60, 0.72, 0.86) : c + vec3(0.08, 0.14, 0.22), hi);
  gl_FragColor = vec4(toSrgb(c), 1.0);
}`;
  const VS_PICK = `${HEAD}
uniform mat4 uVP; varying float vId;
void main(){ vId = aMeta.y; gl_Position = uVP * (uM * vec4(aPos * UNIT, 1.0)); }`;
  const FS_PICK = 'precision mediump float; varying float vId; void main(){ gl_FragColor = vec4(floor(vId + 0.5) / 255.0, 0.0, 0.0, 1.0); }';

  // ---------- mesh file ----------
  function parse(buf) {
    const v = new DataView(buf);
    if (buf.byteLength < 16 || v.getUint32(0, false) !== 0x524b5431) throw new Error('bad mesh');
    const nv = v.getUint32(4, true);
    const main = v.getUint32(8, true);
    const all = v.getUint32(12, true);
    if (buf.byteLength !== 16 + nv * 12 + all * 2) throw new Error('short mesh');
    return { verts: new Uint8Array(buf, 16, nv * 12), index: new Uint16Array(buf, 16 + nv * 12, all), main, all };
  }

  function create(canvas) {
    const attrs = { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false };
    let gl = null;
    try { gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs); } catch (e) { gl = null; }
    if (!gl) return null;
    let mesh = null;
    let P = {}; // programs
    let bufs = null;
    let shadow = null;
    let wallA = null;
    let wallB = null;
    let pickT = null;
    let prepared = '';
    let picked = '';
    const pal = { col: new Float32Array(24), mat: new Float32Array(24) };

    function program(vs, fs) {
      const p = gl.createProgram();
      [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([type, src]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      });
      // the same slots everywhere: the buffers are bound once
      ['aPos', 'aMeta', 'aNor'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
      gl.bindAttribLocation(p, 3, 'aQ');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); const k = a.name.replace(/\[0\]$/, ''); u[k] = gl.getUniformLocation(p, a.name); }
      return { p, u };
    }

    function target(w, h, filter, depth) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      let r = null;
      if (depth) {
        r = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { t, f, r, w, h };
    }

    function init() {
      const deriv = !!gl.getExtension('OES_standard_derivatives');
      P = {
        depth: program(VS_DEPTH, FS_DEPTH),
        wall: program(VS_WALL, FS_WHITE),
        blur: program(VS_QUAD, FS_BLUR),
        court: program(VS_QUAD, FS_COURT),
        main: program(VS_MAIN, fsMain(deriv)),
        pick: program(VS_PICK, FS_PICK),
      };
      shadow = target(SM, SM, gl.NEAREST, true);
      wallA = target(WS, WS, gl.LINEAR, false);
      wallB = target(WS, WS, gl.LINEAR, false);
      pickT = null;
      const quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      bufs = { quad };
      prepared = '';
      picked = '';
      if (mesh) upload();
    }

    function upload() {
      bufs.v = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.v);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.verts, gl.STATIC_DRAW);
      bufs.i = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufs.i);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.index, gl.STATIC_DRAW);
    }

    function useMesh() {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.v);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, bufs.i);
      gl.disableVertexAttribArray(3);
      for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(0, 3, gl.SHORT, false, 12, 0);
      gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, 12, 6);
      gl.vertexAttribPointer(2, 3, gl.BYTE, true, 12, 8);
    }

    function useQuad() {
      for (let i = 0; i < 3; i++) gl.disableVertexAttribArray(i);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.quad);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0);
    }

    const tex = (unitNo, t, loc) => { gl.activeTexture(gl.TEXTURE0 + unitNo); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(loc, unitNo); };

    function model(pose, angle) {
      let m = mul(rotY((angle * Math.PI) / 180), shift(0, 0, -MID_Z));
      m = mul(rotX(PITCH), m);
      m = mul(rotZ(-pose.tilt), m);
      return mul(shift(-pose.cx, -pose.cy, 0), m);
    }
    const viewProj = (pose) => new Float32Array([
      1 / (pose.half * pose.aspect), 0, 0, 0, 0, 1 / pose.half, 0, 0, 0, 0, -1 / DEEP, -1 / CAM, 0, 0, DEEP / CAM, 1]);
    const spanOf = (pose) => pose.half * Math.max(1, pose.aspect) * ((CAM + WALL) / CAM) * 1.12;

    // shadows depend on the pose only: the same pose in other colors reuses them
    function prepare(pose, angle, M) {
      const key = `${pose.aspect.toFixed(3)}|${angle.toFixed(3)}`;
      if (key === prepared) return;
      prepared = key;
      useMesh();
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.f);
      gl.viewport(0, 0, SM, SM);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(P.depth.p);
      gl.uniformMatrix4fv(P.depth.u.uM, false, M);
      gl.uniformMatrix4fv(P.depth.u.uLight, false, LIGHT);
      gl.drawElements(gl.TRIANGLES, mesh.main, gl.UNSIGNED_SHORT, 0);

      gl.disable(gl.DEPTH_TEST);
      const span = spanOf(pose);
      gl.bindFramebuffer(gl.FRAMEBUFFER, wallA.f);
      gl.viewport(0, 0, WS, WS);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(P.wall.p);
      gl.uniformMatrix4fv(P.wall.u.uM, false, M);
      gl.uniform3fv(P.wall.u.uL, L);
      gl.uniform1f(P.wall.u.uSpan, span);
      gl.drawElements(gl.TRIANGLES, mesh.main, gl.UNSIGNED_SHORT, 0);
      // the blur is about 3 mm wide whatever the viewer shows
      useQuad();
      gl.useProgram(P.blur.p);
      const step = (0.42 / (span * 2));
      [[wallA, wallB, [step, 0]], [wallB, wallA, [0, step]]].forEach(([from, to, d]) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.f);
        tex(0, from.t, P.blur.u.uT);
        gl.uniform2fv(P.blur.u.uD, d);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // o: x, y, w, h of the picture inside the canvas (from the lower left corner, px), angle, hiId, hi, line
    function draw(o) {
      if (!mesh || gl.isContextLost()) return false;
      const pose = poseFor(o.w / o.h);
      const M = model(pose, o.angle);
      prepare(pose, o.angle, M);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(o.x, o.y, o.w, o.h);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(o.x, o.y, o.w, o.h);
      gl.disable(gl.DEPTH_TEST);
      useQuad();
      gl.useProgram(P.court.p);
      tex(0, wallA.t, P.court.u.uT);
      gl.uniform2f(P.court.u.uHalf, pose.half * pose.aspect, pose.half);
      gl.uniform1f(P.court.u.uSpan, spanOf(pose));
      gl.uniform3fv(P.court.u.uCourt, api.court);
      gl.uniform1f(P.court.u.uLine, o.line === undefined ? api.line : o.line);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      useMesh();
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(P.main.p);
      const u = P.main.u;
      gl.uniformMatrix4fv(u.uM, false, M);
      gl.uniformMatrix4fv(u.uVP, false, viewProj(pose));
      gl.uniformMatrix4fv(u.uLight, false, LIGHT);
      gl.uniform3fv(u.uL, L);
      gl.uniform4fv(u.uCol, pal.col);
      gl.uniform4fv(u.uMat, pal.mat);
      gl.uniform1f(u.uHiId, o.hiId || 0);
      gl.uniform1f(u.uHi, o.hi || 0);
      tex(0, shadow.t, u.uSM);
      gl.drawElements(gl.TRIANGLES, mesh.main, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.SCISSOR_TEST);
      return true;
    }

    // Which part is under the point (CSS px from the upper left corner of a w x h viewer).
    // A finger is wide and the frame is thin: within the reach the nearest part wins over the
    // strings and over an empty place.
    function pick(x, y, w, h, angle, reach) {
      if (!mesh || gl.isContextLost()) return 0;
      w = Math.max(1, Math.round(w));
      h = Math.max(1, Math.round(h));
      if (!pickT || pickT.w !== w || pickT.h !== h) {
        if (pickT) { gl.deleteFramebuffer(pickT.f); gl.deleteTexture(pickT.t); gl.deleteRenderbuffer(pickT.r); }
        pickT = target(w, h, gl.NEAREST, true);
        picked = '';
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, pickT.f);
      const key = angle.toFixed(3);
      if (key !== picked) {
        picked = key;
        const pose = poseFor(w / h);
        useMesh();
        gl.enable(gl.DEPTH_TEST);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(P.pick.p);
        gl.uniformMatrix4fv(P.pick.u.uM, false, model(pose, angle));
        gl.uniformMatrix4fv(P.pick.u.uVP, false, viewProj(pose));
        gl.drawElements(gl.TRIANGLES, mesh.all, gl.UNSIGNED_SHORT, 0);
      }
      const r = Math.max(0, Math.round(reach));
      const n = 2 * r + 1;
      const cx = Math.floor(x);
      const cy = h - 1 - Math.floor(y);
      const px = new Uint8Array(n * n * 4);
      gl.readPixels(cx - r, cy - r, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const at = (i, j) => (cx + i < 0 || cy + j < 0 || cx + i >= w || cy + j >= h ? 0 : px[((j + r) * n + i + r) * 4]);
      const mid = at(0, 0);
      if (mid === 1 || mid === 3 || mid === 4) return mid;
      let best = mid === 2 ? 2 : 0;
      let bd = 1e9;
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const d = i * i + j * j;
          const id = at(i, j);
          // from the strings only a near miss of another part counts
          if (!id || id > 4 || id === 2 || d > r * r || (mid === 2 && d > r * r * 0.3)) continue;
          if (d < bd) { bd = d; best = id; }
        }
      }
      return best;
    }

    const api = {
      gl,
      court: [0.118, 0.232, 0.366],
      line: 0.55,
      init,
      setMesh(buf) { mesh = parse(buf); upload(); prepared = ''; picked = ''; },
      hasMesh: () => !!mesh,
      // one entry per part number, from 1: { rgb: linear, rough, spec, tint, silk, layers }
      setColors(list) {
        list.forEach((c, i) => {
          pal.col.set([c.rgb[0], c.rgb[1], c.rgb[2], c.rough], (i + 1) * 4);
          pal.mat.set([c.spec, c.tint || 0, c.silk || 0, c.layers === undefined ? 0.3 : c.layers], (i + 1) * 4);
        });
      },
      tiltFor: (aspect) => poseFor(aspect).tilt,
      // where a point of the racket (mm) is in a w x h viewer, CSS px
      project(p, w, h, angle) {
        const m = mul(viewProj(poseFor(w / h)), model(poseFor(w / h), angle));
        const c = [0, 1, 3].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
        return [(c[0] / c[2] * 0.5 + 0.5) * w, (0.5 - c[1] / c[2] * 0.5) * h];
      },
      draw,
      pick,
    };
    init();
    return api;
  }

  return { create };
})();
