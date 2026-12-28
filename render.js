/* Draws a Terrarium with plain WebGL2.
   The soil surface is meshed (surface nets) and drawn with its near side culled, so from
   outside the glass you look straight through each tunnel's front wall at its back wall. */
(function () {
  'use strict';
  const { W, H, D, N, AIR, STONE, X, Y, Z } = Terrarium, { V, M, col, ROOM } = Shapes;
  const C = 16, CX = Math.ceil(W / C), CY = Math.ceil(H / C), CZ = Math.ceil(D / C), SY = W, SZ = W * H;

  const STRATA = ['#6b4a31', '#dcae66', '#c98034', '#a8512f', '#6d5360'].map(col);
  const FOOD = { crumb: col('#e2a955'), berry: col('#cf2347'), seed: col('#8a6a2e') };
  const glsl = v => `vec3(${v.map(n => n.toFixed(4)).join(',')})`;

  // ================================================================ shaders
  const HEAD = `#version 300 es
precision highp float; precision highp sampler3D; precision highp sampler2DShadow;
`;
  const COMMON = HEAD + `
uniform vec3 uEye, uSun, uSunCol, uSky, uBounce, uLamp, uLampCol, uLo, uHi;
uniform float uNight, uFog, uScent;
uniform mat4 uShadowM; uniform sampler2DShadow uShadow; uniform sampler3D uVol; uniform sampler2D uMap;
const vec3 WIN = vec3(${ROOM.x0.toFixed(1)}, ${((ROOM.winY[0] + ROOM.winY[1]) / 2).toFixed(1)}, ${((ROOM.winZ[0] + ROOM.winZ[1]) / 2).toFixed(1)});
const vec2 WINR = vec2(${((ROOM.winY[1] - ROOM.winY[0]) / 2).toFixed(1)}, ${((ROOM.winZ[1] - ROOM.winZ[0]) / 2).toFixed(1)});
const vec3 DIM = vec3(${W}., ${H}., ${D}.);
const vec3 PAL[5] = vec3[5](${STRATA.map(glsl).join(',')});
const vec3 GLOW = ${glsl(col('#fff1d2'))};
vec3 hash3(vec3 p){ uvec3 q = uvec3(ivec3(p) + 4096) * uvec3(1597334673u, 3812015801u, 2798796415u); uint n = q.x ^ q.y ^ q.z; return vec3(uvec3(n * 1597334673u, n * 3812015801u, n * 2798796415u) >> 8u) / 16777215.; }
float pane(vec2 q){ // 1 where the window is, with its glazing bars
  vec2 a = abs(q), e = 1. - smoothstep(WINR - 3., WINR + 2., a);
  return e.x * e.y * smoothstep(1., 4., a.x) * smoothstep(1., 4., a.y);
}
float shade(vec3 p){
  vec4 s = uShadowM * vec4(p, 1.); vec3 c = s.xyz * .5 + .5;
  if (any(lessThan(c, vec3(.002))) || any(greaterThan(c, vec3(.998)))) return 1.;
  float o = 0.; const float t = 1. / 2048.;
  for (int i = 0; i < 9; i++) o += texture(uShadow, vec3(c.xy + vec2(i % 3 - 1, i / 3 - 1) * t * 1.4, c.z - .0012));
  return o / 9.;
}
float sunlit(vec3 p, vec3 n){
  float k = dot(n, uSun); if (k <= 0. || uSunCol.r < .01) return 0.;
  vec3 q = p + uSun * ((WIN.x - p.x) / uSun.x);
  float w = pane(q.yz - WIN.yz); if (w <= 0.) return 0.;
  return k * w * shade(p + n * .7);
}
vec3 light(vec3 p, vec3 n){
  vec3 l = mix(uBounce, uSky, n.y * .5 + .5);
  vec3 d = WIN - p; float r = length(d);
  l += uSky * 1.5 * max(dot(n, d / r) * .65 + .35, 0.) / (1. + r * r / 60000.);
  l += uSunCol * sunlit(p, n);
  d = uLamp - p; r = length(d);
  l += uLampCol * max(dot(n, d / r) * .8 + .2, 0.) / (.25 + r * r / 9000.);
  return l;
}
float groundY(vec3 p){ return texture(uMap, p.xz / DIM.xz).r * 255.; }
vec3 bed(float depth){ // smooth strata colour, for the haze of soil in between
  vec3 c = mix(PAL[0], PAL[1], smoothstep(1., 6., depth)); c = mix(c, PAL[2], smoothstep(13., 21., depth));
  c = mix(c, PAL[3], smoothstep(26., 34., depth)); return mix(c, PAL[4], smoothstep(39., 47., depth));
}
vec3 inside(){ return mix(vec3(1.02, .98, .9), vec3(.36, .42, .66), uNight) + uLampCol * .16; }
vec3 haze(vec3 c, vec3 p){ // soil between the eye and p
  if (uFog <= 0. || p.y > 60. || any(lessThan(p, uLo - .6)) || any(greaterThan(p, uHi + .6))) return c;
  vec3 d = p - uEye; float L = length(d); d /= L;
  vec3 hi = vec3(uHi.x, 57., uHi.z), a = (uLo - uEye) / d, b = (hi - uEye) / d, m = min(a, b);
  float len = L - max(max(m.x, max(m.y, m.z)), 0.); if (len <= 0.) return c;
  float mid = 57. - (p.y - d.y * len * .5);
  return mix(c, bed(mid) * inside() * .62, 1. - exp(-len * uFog));
}
vec3 grain(vec3 p, out float rock){ // which grain of which stratum is this?
  float f = 1. - smoothstep(.25, .8, length(fwidth(p)));
  vec3 h = hash3(floor(p * 3.)), q = p + (h - .5) * 1.5;
  ivec3 i = clamp(ivec3(q), ivec3(0), ivec3(DIM) - 1);
  float t = texelFetch(uVol, i, 0).g * 255.;
  for (int k = 0; k < 4 && t > 225.; k++) { i.y = max(i.y - 1, 0); t = texelFetch(uVol, i, 0).g * 255.; }
  if (t > 225.) t = 45.;
  rock = step(204., t);
  vec3 g = mix(vec3(.5), h, f);
  if (rock > .5) return vec3(.25, .25, .245) * (.85 + .25 * g.x);
  float near = 1. - smoothstep(.02, .07, length(fwidth(p))); g.x = mix(g.x, g.x * .45 + hash3(floor(p * 11.)).x * .55, near); // finer sand up close
  float s = .8 + g.x * .4; s *= g.y > .97 ? 1.5 : g.y < .05 ? .6 : 1.;
  return PAL[int(t + .5) / 40] * (.86 + fract((t + .5) / 40.) * .28) * s;
}
vec3 grade(vec3 c){ c = c * 1.18 / (1. + c * .34); return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }
`;
  const QUAD = `uniform mat4 uVP; uniform vec3 uA, uB, uCc; out vec3 vP; void main(){ vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vP = uA + uB * q.x + uCc * q.y; gl_Position = uVP * vec4(vP, 1.); }`;
  const tone = hex => glsl(col(hex));

  const SRC = {
    room: [`layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 c; layout(location=3) in float m;
uniform mat4 uVP; out vec3 vP, vN, vC; flat out int vM; void main(){ vP = p; vN = n; vC = c; vM = int(m + .5); gl_Position = uVP * vec4(p, 1.); }`,
    `in vec3 vP, vN, vC; flat in int vM; out vec4 o;
void main(){
  vec3 n = normalize(vN), c = vC, e = normalize(uEye - vP);
  if (vM == 2) { // the world outside the window
    vec2 q = (vP.yz - WIN.yz) / WINR; vec3 sky = mix(vec3(.75, .87, .95), vec3(.32, .58, .88), q.x * .5 + .5);
    float hill = 1. - smoothstep(-.02, .02, q.x + .55 - .12 * sin(q.y * 3.) - .05 * sin(q.y * 9.));
    sky = mix(sky, vec3(.3, .52, .28), hill); vec3 nt = mix(vec3(.012, .02, .06), vec3(.02, .035, .09), q.x * .5 + .5) * (1. - .6 * hill);
    float star = step(.9975, hash3(vec3(floor(vP.yz * .8), 3.)).x) * (1. - hill) * .8;
    float moon = 1. - smoothstep(.1, .115, length((vP.yz - WIN.yz - vec2(48., -36.)) / 100.));
    o = vec4(grade(mix(sky * 1.5, nt + star + moon * vec3(1., .95, .8), uNight)), 1.); return; }
  if (vM == 1) { // floorboards
    float row = floor(vP.z / 17.), x = vP.x + hash3(vec3(row, 1., 2.)).x * 150., b = floor(x / 118.); vec3 h = hash3(vec3(row, b, 7.));
    c *= .78 + .4 * h.x; c *= .93 + .1 * sin(vP.z * 2.1 + sin(vP.x * .045 + h.y * 20.) * 3.);
    float fw = length(fwidth(vP.xz)), gap = min(abs(fract(vP.z / 17. + .5) - .5) * 17., abs(fract(x / 118. + .5) - .5) * 118.); c *= mix(.55, 1., smoothstep(.1, .5 + fw, gap)); }
  if (vM == 3) { float r = length(vP.xz - vec2(84., 170.)); c = r > 124. ? ${tone('#f3e6c8')} : r > 96. ? c : r > 88. ? ${tone('#f3e6c8')} : r > 52. ? ${tone('#e6b450')} : r > 45. ? ${tone('#f3e6c8')} : ${tone('#3f8a78')}; c *= .9 + .2 * hash3(floor(vP * 1.3)).x; }
  if (vM == 6) c *= .9 + .14 * sin(vP.y * 1.4 + sin(vP.x * .11 + vP.z * .09) * 4.);
  vec3 l = light(vP, n);
  if (vM == 0 || vM == 1) { // walls and floor darken into their corners
    vec3 q = min(vP - vec3(${ROOM.x0}., ${ROOM.y0}., ${ROOM.z0}.), vec3(${ROOM.x1}., ${ROOM.y1}., 900.) - vP); q += abs(n) * 200.; l *= .72 + .28 * smoothstep(0., 60., min(q.x, min(q.y, q.z))); }
  if (vM == 1 || vM == 3) { vec2 s = max(abs(vP.xz - vec2(80., 57.)) - vec2(96., 70.), 0.); l *= mix(.42, 1., smoothstep(0., 46., length(s))); }
  vec3 k = c * l;
  if (vM == 5) { vec3 h = normalize(e + normalize(WIN - vP)); k += uSky * .5 * pow(max(dot(n, h), 0.), 40.) + uLampCol * .25 * pow(max(dot(n, normalize(e + normalize(uLamp - vP))), 0.), 40.); k += c * uSky * .5 * pow(1. - max(dot(n, e), 0.), 4.); }
  if (vM == 4) k = c * (l * .8 + uLampCol * 2.2);
  o = vec4(grade(k), 1.);
}`],

    soil: [`layout(location=0) in vec3 p; layout(location=1) in vec3 n; uniform mat4 uVP; out vec3 vP, vN; void main(){ vP = p; vN = n; gl_Position = uVP * vec4(p, 1.); }`,
    `in vec3 vP, vN; out vec4 o;
void main(){
  float rock; vec3 n = normalize(vN), g = grain(vP - n * .8, rock);
  if (vP.x < uLo.x || vP.z < uLo.z || vP.x > uHi.x || vP.z > uHi.z) discard;
  vec3 e = normalize(uEye - vP); float under = smoothstep(.5, 4., groundY(vP) - vP.y);
  float ao = texture(uVol, (vP + n * 2.4) / DIM).r * .55 + texture(uVol, (vP + n * 4.5) / DIM).r * .45;
  vec3 up = vec3(0.), c = vec3(0.);
  if (under < 1.) { vec4 m = texture(uMap, vP.xz / DIM.xz);
    up = mix(g * (1. - .5 * m.g), vec3(.9, .06, .32), uScent * min(m.b * 1.6, .85)) * light(vP, n) * (1. - ao * .55); }
  if (under > 0.) { float face = max(dot(n, e), 0.);
    c = mix(GLOW, g * 1.5, .4) * inside() * (.42 + .5 * face + .12 * n.y) * (1. - ao * .75); }
  o = vec4(grade(haze(mix(up, c, under), vP)), 1.);
}`],

    // flat faces where the soil meets glass, or where it has been sliced
    cap: [QUAD, `in vec3 vP; uniform vec3 uN; uniform float uAlpha, uBack; out vec4 o;
void main(){
  float d = texture(uVol, vP / DIM).r, w = fwidth(d) + .001, rock; vec3 g = grain(vP - uN * .3, rock);
  if (d < .5 - w) discard;
  vec4 m = texture(uMap, vP.xz / DIM.xz);
  g *= 1. - .5 * m.g * (1. - smoothstep(0., 10., m.r * 255. - vP.y));
  vec3 c;
  if (uBack > .5) c = haze(g * inside() * .72, vP);
  else { c = g * light(vP, uN) * 1.05; c *= .62 + .38 * smoothstep(.5, .8, d); }
  o = vec4(grade(c), uBack > .5 ? 1. : uAlpha);
}`],

    ant: [`layout(location=0) in vec3 p; layout(location=1) in vec3 n; layout(location=2) in vec3 s;
layout(location=4) in vec4 iP; layout(location=5) in vec4 iF; layout(location=6) in vec4 iU; layout(location=7) in vec3 iC;
uniform mat4 uVP; uniform float uTime; out vec3 vP, vN, vC;
void main(){
  vec3 q = p; float m = iU.w;
  if (s.z > 0.) { float a = iF.w + s.y; q.x += sin(a) * .52 * s.z * m; q.y += max(cos(a), 0.) * .42 * s.z * m; }
  else if (s.z < 0.) { float t = uTime * mix(3.5, 11., m) + iF.w * .2 + s.y; q += vec3(sin(t) * .22, cos(t * 1.3) * .16, sin(t * .7) * .12) * -s.z; }
  if (q.x > .8) q.y += sin(uTime * 2. + iF.w) * .03;
  vec3 f = iF.xyz, u = iU.xyz, r = cross(f, u);
  vP = iP.xyz + (f * q.x + u * q.y + r * q.z) * iP.w; vN = f * n.x + u * n.y + r * n.z; vC = iC * s.x; gl_Position = uVP * vec4(vP, 1.);
}`, `in vec3 vP, vN, vC; out vec4 o; uniform float uCutAll;
void main(){
  if (uCutAll > .5 && (vP.x < uLo.x - 2. || vP.z < uLo.z - 2. || vP.x > uHi.x + 2. || vP.z > uHi.z + 2.)) discard;
  vec3 n = normalize(vN), e = normalize(uEye - vP); float under = smoothstep(.5, 4., groundY(vP) - vP.y);
  vec3 l = mix(light(vP, n), inside() * (.75 + .35 * n.y), under), c = vC * l;
  vec3 h = normalize(e + mix(normalize(WIN - vP), vec3(0., 1., 0.), under));
  c += (mix(uSky, inside(), under) * .55 + uLampCol * .1) * pow(max(dot(n, h), 0.), 28.) * .5 + vC * pow(1. - max(dot(n, e), 0.), 3.) * l * .9;
  o = vec4(grade(haze(c, vP)), 1.);
}`],

    blob: [`layout(location=0) in vec3 p; layout(location=4) in vec4 iP; layout(location=5) in vec3 iS; layout(location=6) in vec3 iC;
uniform mat4 uVP; out vec3 vP, vN, vC;
void main(){ float c = cos(iP.w), s = sin(iP.w); vec3 q = p * iS, n = p / iS; vP = iP.xyz + vec3(q.x * c - q.z * s, q.y, q.x * s + q.z * c); vN = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c); vC = iC; gl_Position = uVP * vec4(vP, 1.); }`, null],

    leaf: [`layout(location=0) in vec2 p; layout(location=4) in vec4 iA; layout(location=5) in vec4 iB; layout(location=6) in vec4 iC;
uniform mat4 uVP; uniform float uTime; out vec3 vP, vN, vC;
void main(){ // a bent ribbon from iA.xyz to iB.xyz
  float t = p.x; vec3 a = iA.xyz, b = iB.xyz; float len = length(b - a);
  b.xz += vec2(sin(uTime * .8 + iB.w), cos(uTime * .63 + iB.w)) * len * .025;
  vec3 m = a + vec3((b.x - a.x) * .18, len * .72, (b.z - a.z) * .18), q = mix(mix(a, m, t), mix(m, b, t), t), d = normalize(mix(m - a, b - m, t) + 1e-4);
  vec3 side = normalize(cross(d, vec3(sin(iB.w), .15, cos(iB.w))));
  float w = iA.w < 0. ? -iA.w * (sin(min(t * 1.08, 1.) * 3.1) * (.45 + .55 * step(.5, fract(t * 7.))) + .06) : iA.w * (iC.w > .5 ? 1. : 1. - t * t);
  vP = q + side * p.y * w; vN = normalize(cross(side, d)); vC = iC.rgb * (.72 + .45 * t); gl_Position = uVP * vec4(vP, 1.);
}`, `in vec3 vP, vN, vC; out vec4 o;
void main(){ if (vP.x < uLo.x || vP.z < uLo.z || vP.x > uHi.x || vP.z > uHi.z) discard; vec3 n = normalize(vN); if (dot(n, uEye - vP) < 0.) n = -n; vec3 l = light(vP, normalize(n + vec3(0., .6, 0.))) + light(vP, -n) * .35; o = vec4(grade(vC * l), 1.); }`],

    glass: [QUAD, `in vec3 vP; uniform vec3 uN; out vec4 o;
void main(){
  vec3 e = normalize(vP - uEye), r = reflect(e, uN); float f = .035 + .5 * pow(1. - abs(dot(e, uN)), 4.); vec3 c = uSky * .25;
  if (r.x < 0.) { vec3 q = vP + r * ((WIN.x - vP.x) / r.x); c += pane(q.yz - WIN.yz) * mix(vec3(1.5, 1.7, 1.9), vec3(.06, .08, .16), uNight); }
  vec3 d = uLamp - vP; if (dot(d, r) > 0.) c += uLampCol * 5. * (1. - smoothstep(14., 22., length(cross(d, r))));
  o = vec4(c * f * 1.4, f * .35);
}`]
  };
  SRC.blob[1] = SRC.ant[1];
  const SHADOW_FS = HEAD + 'void main(){}';

  class Renderer {
    constructor(canvas, sim) {
      const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('This needs a browser with WebGL 2.');
      this.canvas = canvas; this.prog = {};
      for (const k in SRC) { this.prog[k] = this.program(HEAD + SRC[k][0], COMMON + SRC[k][1]); if (k !== 'glass') this.prog[k + 'S'] = this.program(HEAD + SRC[k][0], SHADOW_FS); }
      this.empty = gl.createVertexArray();

      const room = Shapes.buildRoom();
      this.lamp = room.lamp;
      this.shell = this.roomMesh(room.shell); this.props = this.roomMesh(room.props);
      this.antMesh = {}; for (const c of ['worker', 'soldier', 'queen']) this.antMesh[c] = this.instanced(Shapes.buildAnt(c), [3, 3, 3], [4, 4, 4, 3]);
      this.ballMesh = this.instanced(Shapes.buildBall(), [3], [4, 3, 3]);
      const strip = { v: [], i: [] }; for (let k = 0; k <= 14; k++) strip.v.push(k / 14, -1, k / 14, 1); for (let k = 0; k < 14; k++) { const q = k * 2; strip.i.push(q, q + 1, q + 3, q, q + 3, q + 2); }
      this.leafMesh = this.instanced({ v: new Float32Array(strip.v), i: new Uint16Array(strip.i) }, [2], [4, 4, 4]);

      // textures: soil volume (density, stratum), surface map (ground, damp, scent), shadow
      const tex = (unit, target) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR); for (const a of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(target, a, gl.CLAMP_TO_EDGE); return t; };
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      tex(0, gl.TEXTURE_3D); gl.texStorage3D(gl.TEXTURE_3D, 1, gl.RG8, W, H, D);
      tex(1, gl.TEXTURE_2D); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, D);
      this.shadowTex = tex(2, gl.TEXTURE_2D); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      this.fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0); gl.drawBuffers([gl.NONE]); gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      this.den = new Uint8Array(N); this.map = new Uint8Array(W * D * 4); this.part = new Uint8Array(C * C * C * 2);
      this.chunks = new Map(); this.stale = new Set(); this.vert = new Int16Array(17 * 17 * 17);
      this.view = { yaw: 0.42, pitch: 0.2, dist: 330, at: [80, 38, 56] };
      this.soil = 0.12; this.slice = 0; this.showScent = false; this.t = 0; this.mapT = 0;
      this.setSim(sim);
    }

    // ================================================================ plumbing
    program(vs, fs) {
      const gl = this.gl, p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.slice(-900));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
      return { p, u };
    }
    attribs(sizes, at, div) {
      const gl = this.gl, stride = sizes.reduce((a, b) => a + b, 0) * 4; let o = 0;
      sizes.forEach((s, k) => { gl.enableVertexAttribArray(at + k); gl.vertexAttribPointer(at + k, s, gl.FLOAT, false, stride, o); gl.vertexAttribDivisor(at + k, div); o += s * 4; });
    }
    roomMesh(b) {
      const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(b.v), gl.STATIC_DRAW); this.attribs([3, 3, 3, 1], 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(b.i), gl.STATIC_DRAW);
      return { vao, n: b.i.length };
    }
    instanced(g, vs, is) {
      const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, g.v, gl.STATIC_DRAW); this.attribs(vs, 0, 0);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); this.attribs(is, 4, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.i, gl.STATIC_DRAW);
      return { vao, buf, n: g.i.length, size: is.reduce((a, b) => a + b, 0), data: [], count: 0 };
    }
    fill(m) { const gl = this.gl; m.count = m.data.length / m.size; gl.bindBuffer(gl.ARRAY_BUFFER, m.buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.data), gl.DYNAMIC_DRAW); m.data.length = 0; }
    drawInst(m) { if (!m.count) return; const gl = this.gl; gl.bindVertexArray(m.vao); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, m.count); }

    // ================================================================ soil → density → mesh
    setSim(sim) {
      this.sim = sim;
      const gl = this.gl, cells = sim.cells, den = this.den;
      for (const c of this.chunks.values()) { gl.deleteVertexArray(c.vao); gl.deleteBuffer(c.vb); gl.deleteBuffer(c.ib); }
      this.chunks.clear(); this.stale.clear(); sim.dirty.clear();
      let a = new Float32Array(N), b = new Float32Array(N); // 1-2-1 blur along each axis
      for (let i = 0; i < N; i++) a[i] = cells[i] !== AIR ? 255 : 0;
      for (const [s, dim, get] of [[1, W, X], [SY, H, Y], [SZ, D, Z]]) {
        for (let i = 0; i < N; i++) { const p = get(i); b[i] = (a[i] * 2 + a[p > 0 ? i - s : i] + a[p < dim - 1 ? i + s : i]) / 4; }
        [a, b] = [b, a];
      }
      for (let i = 0; i < N; i++) den[i] = a[i] + 0.5;
      const vol = new Uint8Array(N * 2);
      for (let i = 0; i < N; i++) { vol[i * 2] = den[i]; vol[i * 2 + 1] = this.kind(i); }
      gl.activeTexture(gl.TEXTURE0); gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, W, H, D, gl.RG, gl.UNSIGNED_BYTE, vol);
      for (let c = 0; c < CX * CY * CZ; c++) this.mesh(c);
      this.mapT = 0;
    }
    kind(i) { const s = this.sim, c = s.cells[i]; return c === STONE ? 210 : c === AIR && Y(i) >= s.ground[X(i) + Z(i) * W] ? 255 : s.tint[i]; }
    denAt(x, y, z) { // re-blur a single cell
      const s = this.sim.cells; let v = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx < 0 ? 0 : x + dx >= W ? W - 1 : x + dx, yy = y + dy < 0 ? 0 : y + dy >= H ? H - 1 : y + dy, zz = z + dz < 0 ? 0 : z + dz >= D ? D - 1 : z + dz;
        if (s[xx + yy * SY + zz * SZ] !== AIR) v += (2 - Math.abs(dx)) * (2 - Math.abs(dy)) * (2 - Math.abs(dz));
      }
      return v * 255 / 64 + 0.5;
    }
    refresh() {
      const { sim, den, stale } = this;
      for (const i of sim.dirty) {
        const x = X(i), y = Y(i), z = Z(i);
        for (let zz = Math.max(0, z - 1); zz <= z + 1 && zz < D; zz++) for (let yy = Math.max(0, y - 1); yy <= y + 1 && yy < H; yy++) for (let xx = Math.max(0, x - 1); xx <= x + 1 && xx < W; xx++) den[xx + yy * SY + zz * SZ] = this.denAt(xx, yy, zz);
        for (const zz of [z - 2, z + 2]) for (const yy of [y - 2, y + 2]) for (const xx of [x - 2, x + 2]) stale.add((Math.max(0, Math.min(W - 1, xx)) >> 4) + (Math.max(0, Math.min(H - 1, yy)) >> 4) * CX + (Math.max(0, Math.min(D - 1, zz)) >> 4) * CX * CY);
      }
      sim.dirty.clear();
      let budget = 12;
      for (const c of stale) { if (budget-- <= 0) break; stale.delete(c); this.upload(c); this.mesh(c); }
    }
    upload(c) {
      const gl = this.gl, x0 = c % CX * C, y0 = (c / CX | 0) % CY * C, z0 = (c / (CX * CY) | 0) * C, w = Math.min(C, W - x0), h = Math.min(C, H - y0), d = Math.min(C, D - z0), p = this.part;
      let k = 0;
      for (let z = z0; z < z0 + d; z++) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = x + y * SY + z * SZ; p[k++] = this.den[i]; p[k++] = this.kind(i); }
      gl.activeTexture(gl.TEXTURE0); gl.texSubImage3D(gl.TEXTURE_3D, 0, x0, y0, z0, w, h, d, gl.RG, gl.UNSIGNED_BYTE, p, 0);
    }
    mesh(c) { // surface nets: one vertex per cube the surface passes through
      const { den, vert } = this, x0 = c % CX * C, y0 = (c / CX | 0) % CY * C, z0 = (c / (CX * CY) | 0) * C, L = 17;
      const vs = [], is = [], T = 128;
      const xa = Math.max(0, x0 - 1), ya = Math.max(0, y0 - 1), za = Math.max(0, z0 - 1), xb = Math.min(W - 2, x0 + C - 1), yb = Math.min(H - 2, y0 + C - 1), zb = Math.min(D - 2, z0 + C - 1);
      let n = 0, px = 0, py = 0, pz = 0, q = 0;
      const cut = (p, r, ex, ey, ez, ax) => { if ((p >= T) === (r >= T)) return; const t = (T - 0.5 - p) / (r - p); px += ex + (ax === 0 ? t : 0); py += ey + (ax === 1 ? t : 0); pz += ez + (ax === 2 ? t : 0); q++; };
      vert.fill(-1);
      for (let z = za; z <= zb; z++) for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
        const i = x + y * SY + z * SZ;
        const a = den[i], b = den[i + 1], d = den[i + SY], e = den[i + SY + 1], f = den[i + SZ], g = den[i + SZ + 1], h = den[i + SZ + SY], j = den[i + SZ + SY + 1];
        const s = (a >= T) + (b >= T) + (d >= T) + (e >= T) + (f >= T) + (g >= T) + (h >= T) + (j >= T);
        if (s === 0 || s === 8) continue;
        px = py = pz = q = 0;
        cut(a, b, 0, 0, 0, 0); cut(d, e, 0, 1, 0, 0); cut(f, g, 0, 0, 1, 0); cut(h, j, 0, 1, 1, 0);
        cut(a, d, 0, 0, 0, 1); cut(b, e, 1, 0, 0, 1); cut(f, h, 0, 0, 1, 1); cut(g, j, 1, 0, 1, 1);
        cut(a, f, 0, 0, 0, 2); cut(b, g, 1, 0, 0, 2); cut(d, h, 0, 1, 0, 2); cut(e, j, 1, 1, 0, 2);
        const gx = a + d + f + h - b - e - g - j, gy = a + b + f + g - d - e - h - j, gz = a + b + d + e - f - g - h - j, l = Math.hypot(gx, gy, gz) || 1;
        vs.push(x + 0.5 + px / q, y + 0.5 + py / q, z + 0.5 + pz / q, gx / l, gy / l, gz / l);
        vert[(x - x0 + 1) + (y - y0 + 1) * L + (z - z0 + 1) * L * L] = n++;
      }
      if (n) {
        const id = (x, y, z) => vert[(x - x0 + 1) + (y - y0 + 1) * L + (z - z0 + 1) * L * L];
        const quad = (a, b, d, e, flip) => { if (a < 0 || b < 0 || d < 0 || e < 0) return; if (flip) is.push(a, d, b, a, e, d); else is.push(a, b, d, a, d, e); };
        for (let z = z0; z < Math.min(D - 1, z0 + C); z++) for (let y = y0; y < Math.min(H - 1, y0 + C); y++) for (let x = x0; x < Math.min(W - 1, x0 + C); x++) {
          const i = x + y * SY + z * SZ, s = den[i] >= T;
          if (y > 0 && z > 0 && s !== den[i + 1] >= T) quad(id(x, y - 1, z - 1), id(x, y, z - 1), id(x, y, z), id(x, y - 1, z), !s);
          if (x > 0 && z > 0 && s !== den[i + SY] >= T) quad(id(x - 1, y, z - 1), id(x - 1, y, z), id(x, y, z), id(x, y, z - 1), !s);
          if (x > 0 && y > 0 && s !== den[i + SZ] >= T) quad(id(x - 1, y - 1, z), id(x, y - 1, z), id(x, y, z), id(x - 1, y, z), !s);
        }
      }
      const gl = this.gl; let m = this.chunks.get(c);
      if (!is.length) { if (m) m.n = 0; return; }
      gl.bindVertexArray(null);
      if (!m) { m = { vao: gl.createVertexArray(), vb: gl.createBuffer(), ib: gl.createBuffer(), n: 0 }; gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.vb); this.attribs([3, 3], 0, 0); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); this.chunks.set(c, m); }
      gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vs), gl.DYNAMIC_DRAW); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(is), gl.DYNAMIC_DRAW); m.n = is.length;
    }
    sample(x, y, z) { // density at a point, trilinear
      x = Math.max(0, Math.min(W - 1.01, x - 0.5)); y = Math.max(0, Math.min(H - 1.01, y - 0.5)); z = Math.max(0, Math.min(D - 1.01, z - 0.5));
      const i = (x | 0) + (y | 0) * SY + (z | 0) * SZ, u = x % 1, v = y % 1, w = z % 1, d = this.den;
      const a = d[i] + (d[i + 1] - d[i]) * u, b = d[i + SY] + (d[i + SY + 1] - d[i + SY]) * u, e = d[i + SZ] + (d[i + SZ + 1] - d[i + SZ]) * u, f = d[i + SZ + SY] + (d[i + SZ + SY + 1] - d[i + SZ + SY]) * u;
      const p = a + (b - a) * v, q = e + (f - e) * v; return (p + (q - p) * w) / 255;
    }

    // ================================================================ the residents, as instances
    pose(a, dt) { // plant her feet on the real surface, whichever way up that is
      let x = a.x, y = a.y, z = a.z, nx = 0, ny = 0, nz = 0;
      const first = a.uy === undefined; if (first) { a.ux = 0; a.uy = 1; a.uz = 0; a.gait = 0; a.lane = 0; a.lift = 0; }
      if (a.pf && !a.queen) { // everyone keeps to her own lane, or the tunnels would be one long pile-up
        a.lane += ((a.hue - 0.5) * 3.4 - a.lane) * Math.min(1, dt * 3); const f = a.pf;
        x += (f[1] * a.uz - f[2] * a.uy) * a.lane; y += (f[2] * a.ux - f[0] * a.uz) * a.lane; z += (f[0] * a.uy - f[1] * a.ux) * a.lane;
      }
      for (let k = 0; k < 3; k++) {
        const e = 0.9; nx = this.sample(x - e, y, z) - this.sample(x + e, y, z); ny = this.sample(x, y - e, z) - this.sample(x, y + e, z); nz = this.sample(x, y, z - e) - this.sample(x, y, z + e);
        const l = Math.hypot(nx, ny, nz); if (l < 0.02) { nx = a.ux; ny = a.uy; nz = a.uz; break; }
        const s = Math.max(-0.8, Math.min(0.8, (this.sample(x, y, z) - 0.5) / l * 2 * e)); nx /= l; ny /= l; nz /= l;
        x += nx * s; y += ny * s; z += nz * s;
      }
      const q = first ? 1 : Math.min(1, dt * 9);
      let ux = a.ux + (nx - a.ux) * q, uy = a.uy + (ny - a.uy) * q, uz = a.uz + (nz - a.uz) * q, l = Math.hypot(ux, uy, uz) || 1; ux /= l; uy /= l; uz /= l; a.ux = ux; a.uy = uy; a.uz = uz;
      const flat = (fx, fy, fz) => { const d = fx * ux + fy * uy + fz * uz; fx -= ux * d; fy -= uy * d; fz -= uz * d; const m = Math.hypot(fx, fy, fz); return m < 0.05 ? null : [fx / m, fy / m, fz / m]; };
      a.pf = flat(a.fx, a.fy, a.fz) || (a.pf && flat(...a.pf)) || flat(1, 0, 0) || flat(0, 0, 1);
      a.gait += ((a.moving ? 1 : 0) - a.gait) * Math.min(1, dt * 8);
      // over the top of whatever is piled on the floor, not through it
      let heap = 0; if (uy > 0.4) for (let c = a.c; heap < 4 && c < N && this.sim.occ[c]; c += SY) heap++;
      a.lift = first ? heap : a.lift + (heap - a.lift) * Math.min(1, dt * 7);
      a.px = x; a.py = y + a.lift * 0.95; a.pz = z;
    }
    ball(x, y, z, sx, sy, sz, c, yaw = 0, k = 1) { this.ballMesh.data.push(x, y, z, yaw, sx, sy, sz, c[0] * k, c[1] * k, c[2] * k); }
    gather(dt) {
      const s = this.sim, now = s.time, A = this.antMesh;
      const add = (a, pale) => {
        const k = a.size * s.grown(a), c = a.queen ? [0.13, 0.03, 0.016] : a.hue < 0.5 ? [0.05, 0.018, 0.01] : [0.085, 0.028, 0.013], p = Math.max(0, 1 - (now - a.born) / 60) * pale;
        A[a.caste].data.push(a.px, a.py, a.pz, k, ...a.pf, a.phase * 2.2, a.ux, a.uy, a.uz, a.gait, c[0] + p * 0.45, c[1] + p * 0.24, c[2] + p * 0.09);
      };
      this.pose(s.queen, dt); add(s.queen, 0);
      for (const a of s.ants) {
        this.pose(a, dt); add(a, 1);
        const c = a.carry; if (!c || c.ref) continue;
        const k = a.size * s.grown(a), r = 0.62, f = a.pf, hue = c.what === 'grain' ? STRATA[Math.min(4, c.tint / 40 | 0)] : FOOD[c.kind];
        this.ball(a.px + (f[0] * 2.15 + a.ux * 0.85) * k, a.py + (f[1] * 2.15 + a.uy * 0.85) * k, a.pz + (f[2] * 2.15 + a.uz * 0.85) * k, r, r * 0.85, r, hue, a.id, 1.15);
      }
      for (const c of s.corpses) { const l = Math.hypot(c.fx, c.fz) || 1; A.worker.data.push(c.x, c.y + 0.75, c.z, c.size, c.fx / l, 0, c.fz / l, 0, 0, -1, 0, 0, 0.07, 0.045, 0.035); }
      const white = [0.92, 0.86, 0.72];
      for (const b of s.brood) {
        if (b.stage === 'egg') this.ball(b.x, b.y - 0.2, b.z, 0.5, 0.32, 0.34, white, b.rot);
        else if (b.stage === 'larva') { const g = 0.7 + Math.min(1, b.age / 50) * 0.5; for (let k = 0; k < 4; k++) { const t = b.rot + k * 0.75; this.ball(b.x + Math.cos(t) * 0.55 * g, b.y - 0.15, b.z + Math.sin(t) * 0.55 * g, 0.42 * g, 0.38 * g, 0.4 * g, white, t, 0.97); } }
        else this.ball(b.x, b.y - 0.05, b.z, 1.05, 0.5, 0.52, [0.8, 0.6, 0.34], b.rot);
      }
      for (const b of s.bits) { const i = b.slot, h = (Math.imul(i, 2654435761) >>> 0) / 4294967296; this.ball(X(i) + 0.3 + h * 0.4, Y(i) + 0.42, Z(i) + 0.7 - h * 0.4, 0.6, 0.5, 0.56, FOOD[b.kind], h * 6, 0.85 + h * 0.3); }
      for (const f of s.foods) {
        const k = Math.sqrt(Math.max(0.12, f.amt / f.max)), y = f.y - 0.5;
        if (f.kind === 'berry') { const r = 4.6 * k; this.ball(f.x, y + r * 0.92, f.z, r, r * 0.95, r, FOOD.berry); if (k > 0.55) for (let j = 0; j < 5; j++) this.ball(f.x + Math.cos(j * 1.257) * 1.5, y + r * 1.86, f.z + Math.sin(j * 1.257) * 1.5, 1.7, 0.3, 0.7, [0.06, 0.28, 0.07], j * 1.257); }
        else if (f.kind === 'crumb') for (let j = 0; j < 6; j++) { const t = f.rot + j * 2.4, r = (j ? 2 : 0) * k; this.ball(f.x + Math.cos(t) * r, y + (1.3 + (j * 7 % 3) * 0.6) * k, f.z + Math.sin(t) * r, 2.1 * k, 1.6 * k, 1.9 * k, FOOD.crumb, t, 0.9 + (j % 3) * 0.12); if (j) this.ball(f.x + Math.cos(t + 0.6) * r * 1.6, y + 2.3 * k, f.z + Math.sin(t + 0.6) * r * 1.6, 0.6 * k, 0.6 * k, 0.6 * k, [0.09, 0.03, 0.012]); }
        else this.ball(f.x, y + 0.5, f.z, 1.05, 0.55, 0.62, FOOD.seed, f.rot);
      }
      for (const g of s.grains) this.ball(g.x + 0.5, g.y + 0.5, g.z + 0.5, 0.55, 0.55, 0.55, STRATA[Math.min(4, g.tint / 40 | 0)]);
      for (const d of s.drops) if (d.y < H + 2) this.ball(d.x, d.y, d.z, 0.16, 0.5 + d.vy * 0.018, 0.16, [0.4, 0.62, 0.8]);
      for (const p of s.plants) this.plant(p);
      for (const c in A) this.fill(A[c]);
      this.fill(this.ballMesh); this.fill(this.leafMesh);
    }
    plant(p) {
      const s = this.sim, x = p.x + 0.5, z = p.z + 0.5, y = s.topAt(p.x, p.z) - 0.8, h = p.h, old = Math.max(0, Math.min(1, (p.age - p.life + 200) / 200)), L = this.leafMesh.data;
      const mix = c => [c[0] + (0.32 - c[0]) * old, c[1] + (0.2 - c[1]) * old, c[2] + (0.05 - c[2]) * old];
      const ripe = p.h > p.max * 0.7, n = p.kind === 'grass' ? 13 : p.kind === 'fern' ? 9 : 7;
      for (let k = 0; k < n; k++) {
        const a = p.phase + k * 2.39996, q = (k + 0.5) / n, ca = Math.cos(a), sa = Math.sin(a);
        if (p.kind === 'grass') {
          const r = h * (0.12 + q * 0.42), t = h * (1.02 - q * 0.36);
          L.push(x + ca * 0.8, y, z + sa * 0.8, Math.min(0.62, 0.2 + h * 0.03), x + ca * r, y + t, z + sa * r, a, ...mix(k % 3 ? [0.11, 0.33, 0.07] : [0.2, 0.42, 0.1]), 0);
          if (ripe && k < 3) for (let m = 0; m < 5; m++) this.ball(x + ca * r * (0.94 + m * 0.02), y + t - m * 1.1, z + sa * r * (0.94 + m * 0.02) + (m % 2 - 0.5) * 0.7, 0.45, 0.85, 0.45, [0.5, 0.36, 0.1]);
        } else if (p.kind === 'fern') {
          const r = h * (0.35 + q * 0.4), t = h * (0.95 - q * 0.55);
          L.push(x, y, z, -Math.min(2.6, h * 0.14), x + ca * r, y + t, z + sa * r, a, ...mix(k % 2 ? [0.06, 0.27, 0.09] : [0.09, 0.34, 0.1]), 0);
        } else {
          const r = h * (0.1 + q * 0.42), t = h * (1 - q * 0.4), tx = x + ca * r, ty = y + t, tz = z + sa * r, w = Math.min(2, 0.4 + h * 0.09);
          L.push(x, y, z, 0.2, tx, ty, tz, a, ...mix([0.15, 0.33, 0.1]), 1);
          if (ripe && k < 2) for (let m = 0; m < 12; m++) { const b = m * 2.4, v = 1 - m / 6, e = Math.sqrt(Math.max(0, 1 - v * v)) * 1.3; this.ball(tx + Math.cos(b) * e, ty + 0.8 + v * 1.1, tz + Math.sin(b) * e, 0.55, 0.55, 0.55, m % 3 ? [0.85, 0.75, 0.82] : [0.78, 0.3, 0.52]); }
          else for (let m = 0; m < 3; m++) { const b = a + m * 2.094; this.ball(tx + Math.cos(b) * w * 0.85, ty, tz + Math.sin(b) * w * 0.85, w, 0.16, w * 0.78, mix(m ? [0.1, 0.36, 0.1] : [0.14, 0.42, 0.13]), b); }
        }
      }
    }

    // ================================================================ frames
    use(name, u) { // bind a program and hand it everything it asks for
      const gl = this.gl, { p, u: loc } = this.prog[name]; gl.useProgram(p);
      for (const k in loc) {
        const v = u[k]; if (v === undefined) continue;
        if (k === 'uVol' || k === 'uMap' || k === 'uShadow') gl.uniform1i(loc[k], v);
        else if (typeof v === 'number') gl.uniform1f(loc[k], v);
        else if (v.length === 16) gl.uniformMatrix4fv(loc[k], false, v); else gl.uniform3f(loc[k], v[0], v[1], v[2]);
      }
      return loc;
    }
    sky(tod) {
      const sm = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
      const day = sm(0.18, 0.3, tod) * (1 - sm(0.74, 0.87, tod)), s = Math.max(0, Math.min(1, (tod - 0.24) / 0.54)), hi = Math.sin(Math.PI * s);
      const gold = Math.pow(1 - hi, 2), mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k), sc = (a, k) => a.map(v => v * k), night = 1 - day;
      return {
        uSun: V.norm([-1, 0.2 + 0.32 * hi, 0.36 - 0.72 * s]), uNight: night, uSunCol: sc(mix([2.9, 2.55, 2.0], [3.0, 1.5, 0.62], gold), day * sm(0.2, 0.32, tod) * (1 - sm(0.72, 0.82, tod))),
        uSky: mix([0.055, 0.075, 0.17], [0.5, 0.55, 0.62], day), uBounce: mix([0.035, 0.035, 0.07], [0.32, 0.25, 0.17], day), uLamp: this.lamp, uLampCol: sc([1.0, 0.62, 0.28], 0.85 * sm(0.35, 0.8, night))
      };
    }
    eye() { const v = this.view, c = Math.cos(v.pitch); return [v.at[0] + Math.sin(v.yaw) * c * v.dist, v.at[1] + Math.sin(v.pitch) * v.dist, v.at[2] + Math.cos(v.yaw) * c * v.dist]; }
    face() { const e = this.eye(), dx = (e[0] - W / 2) / W, dz = (e[2] - D / 2) / D; return Math.abs(dx) > Math.abs(dz) ? [0, Math.sign(dx)] : [2, Math.sign(dz)]; } // the side turned to you gets sliced
    draw(dt, chosen, loupe) {
      const gl = this.gl, s = this.sim;
      this.t += dt; this.refresh(); this.gather(dt);
      if ((this.mapT -= dt) <= 0) {
        this.mapT = 0.2; const m = this.map; for (let c = 0; c < W * D; c++) { m[c * 4] = s.ground[c]; m[c * 4 + 1] = s.moist[c] * 255; m[c * 4 + 2] = Math.min(255, s.trail[c] * 40); }
        gl.activeTexture(gl.TEXTURE1); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, D, gl.RGBA, gl.UNSIGNED_BYTE, m);
      }
      const sky = this.sky(s.tod), mid = [W / 2, 20, D / 2 + 10];
      const sm = M.mul(M.ortho(175, 150, 10, 700), M.look(V.add(mid, sky.uSun, 350), mid));
      const base = { ...sky, uTime: this.t, uScent: this.showScent ? 1 : 0, uShadowM: sm, uVol: 0, uMap: 1, uShadow: 2 };

      if (sky.uSunCol[0] > 0.01) { // shadows
        gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, 2048, 2048); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
        const u = { ...base, uVP: sm };
        this.use('roomS', u); this.drawRoom(this.props);
        this.use('soilS', u); this.drawSoil();
        this.quads('capS', u, [0.5, 0, 0.5], [W - 0.5, 54, D - 0.5], () => true);
        this.use('antS', u); for (const c in this.antMesh) this.drawInst(this.antMesh[c]);
        this.use('blobS', u); this.drawInst(this.ballMesh);
        this.use('leafS', u); this.drawInst(this.leafMesh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      }

      // the magnifying glass is a second, closer camera, copied out before the main picture is drawn
      if (chosen && chosen.pf && loupe) {
        const n = Math.min(loupe.canvas.width, this.canvas.height, this.canvas.width), k = chosen.size * s.grown(chosen), up = [chosen.ux, chosen.uy, chosen.uz], at = V.add([chosen.px, chosen.py, chosen.pz], up, 0.6);
        const under = chosen.py < s.groundAt(chosen.px, chosen.pz) - 2, dir = V.norm(V.add(V.add(V.norm(V.sub(this.eye(), at)), up, under ? 0.5 : 0.35), [0, 1, 0], 0.15)), far = (chosen.queen ? 10 : 8.5) * Math.max(0.75, k), e = V.add(at, dir, far);
        this.paint({ ...base, uEye: e, uVP: M.mul(M.persp(0.62, 1, under ? far - 3.2 * Math.max(1, k) : 0.5, 900), M.look(e, at)), uLo: [0.5, 0, 0.5], uHi: [W - 0.5, H, D - 0.5], uFog: under ? 0.012 : 0.05, uAlpha: 0, uCutAll: 0 }, n, n);
        loupe.drawImage(this.canvas, 0, this.canvas.height - n, n, n, 0, 0, loupe.canvas.width, loupe.canvas.height);
      }

      const e = this.eye(), lo = [0.5, 0, 0.5], hi = [W - 0.5, H, D - 0.5], [ax, side] = this.face();
      if (this.slice > 0) { const cut = this.slice * (hi[ax] - lo[ax]) * 0.96; if (side > 0) hi[ax] -= cut; else lo[ax] += cut; }
      this.vp = M.mul(M.persp(0.62, this.canvas.width / this.canvas.height, 2, 1600), M.look(e, this.view.at));
      const k = this.soil; // 0 clear … 1 solid
      this.paint({ ...base, uEye: e, uVP: this.vp, uLo: lo, uHi: hi, uFog: k > 0.98 ? 0 : 0.0035 + k * k * 0.09, uAlpha: k > 0.98 ? 1 : 0.04 + Math.pow(k, 1.6) * 0.9, uCutAll: this.slice > 0 ? 1 : 0 }, this.canvas.width, this.canvas.height);
    }
    drawRoom(m) { const gl = this.gl; gl.bindVertexArray(m.vao); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); }
    drawSoil() { const gl = this.gl; for (const c of this.chunks.values()) if (c.n) { gl.bindVertexArray(c.vao); gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0); } }
    quads(prog, u, lo, hi, want) { // sides and bottom of a box
      const gl = this.gl, s = V.sub(hi, lo), loc = this.use(prog, u);
      gl.bindVertexArray(this.empty);
      for (const [ax, sg] of [[0, -1], [0, 1], [2, -1], [2, 1], [1, -1]]) {
        if (!want(ax, sg)) continue;
        const a = lo.slice(), b = [0, 0, 0], c = [0, 0, 0], n = [0, 0, 0]; n[ax] = sg; if (sg > 0) a[ax] = hi[ax];
        if (ax === 0) { b[2] = s[2]; c[1] = s[1]; } else if (ax === 2) { b[0] = s[0]; c[1] = s[1]; } else { b[0] = s[0]; c[2] = s[2]; a[1] += 0.6; }
        gl.uniform3f(loc.uA, ...a); gl.uniform3f(loc.uB, ...b); gl.uniform3f(loc.uCc, ...c); if (loc.uN) gl.uniform3f(loc.uN, ...n);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    }
    paint(u, w, h) {
      const gl = this.gl, e = u.uEye, lo = u.uLo, hi = u.uHi;
      gl.viewport(0, 0, w, h); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
      gl.clearColor(0.93 - 0.85 * u.uNight, 0.86 - 0.79 * u.uNight, 0.7 - 0.55 * u.uNight, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.use('room', u); this.drawRoom(this.shell); this.drawRoom(this.props);
      const facing = (ax, sg) => sg > 0 ? e[ax] > hi[ax] : e[ax] < lo[ax]; // is that side turned towards us?
      const solid = u.uAlpha >= 1, top = [hi[0], 84, hi[2]];
      gl.disable(gl.CULL_FACE);
      if (solid) this.quads('cap', { ...u, uBack: 0 }, lo, top, facing);
      else this.quads('cap', { ...u, uBack: 1 }, lo, top, (a, s) => !facing(a, s));
      gl.enable(gl.CULL_FACE); this.use('soil', u); this.drawSoil(); gl.disable(gl.CULL_FACE);
      this.use('ant', u); for (const c in this.antMesh) this.drawInst(this.antMesh[c]);
      this.use('blob', u); this.drawInst(this.ballMesh);
      this.use('leaf', u); this.drawInst(this.leafMesh);
      gl.enable(gl.BLEND); gl.depthMask(false);
      if (!solid && u.uAlpha > 0) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); this.quads('cap', { ...u, uBack: 0 }, lo, top, facing); }
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.quads('glass', u, [0, 0, 0], [W, H + 2, D], (a, s) => a !== 1 && (s > 0 ? e[a] > (a ? D : W) : e[a] < 0));
      gl.depthMask(true); gl.disable(gl.BLEND);
    }

    // ================================================================ pointing at things
    project(x, y, z) { const m = this.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15]; return w <= 0 ? null : [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5, 0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5, w]; }
    ray(u, v) { // from the eye through a point of the picture (0…1 across, 0…1 down)
      const e = this.eye(), z = V.norm(V.sub(e, this.view.at)), x = V.norm(V.cross([0, 1, 0], z)), y = V.cross(z, x), t = Math.tan(0.31), p = (u * 2 - 1) * t * this.canvas.width / this.canvas.height, q = (1 - v * 2) * t;
      return { e, d: V.norm([x[0] * p + y[0] * q - z[0], x[1] * p + y[1] * q - z[1], x[2] * p + y[2] * q - z[2]]) };
    }
    hitTank(u, v) { // where a pointing finger meets the glass, and the ground below it
      const { e, d } = this.ray(u, v), box = [[0, W], [0, H + 4], [0, D]]; let t0 = 0, t1 = 1e9;
      for (let k = 0; k < 3; k++) { let a = (box[k][0] - e[k]) / d[k], b = (box[k][1] - e[k]) / d[k]; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (t0 >= t1) return null;
      const glass = V.add(e, d, t0); let p = glass;
      for (let t = t0; t < t1; t += 0.8) { p = V.add(e, d, t); if (p[1] <= this.sim.topAt(p[0], p[2])) break; }
      return { glass, ground: p };
    }
  }
  window.Renderer = Renderer;
})();
