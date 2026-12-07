// One MeshStandardMaterial for every ordinary building, far shell and near detail alike, so each building mesh is one
// draw call. It samples two texture arrays (albedo; normal.xy + roughness + ao) with one layer per material id, maps
// them in world metres on every face (box mapping by the face normal), and paints the facade: windows, doors, sills,
// lintels, belt and cornice bands, base course and grime, from the same layout numbers the near level builds with.
import * as THREE from 'three';
import { NIGHT, HOUR } from '../../world/night.js';
import { LAYERS } from './layers.js';

const NL = LAYERS.length;

// frame colours by index (linear-ish sRGB 0..1); aF3.y / 1000
export const FRAMES = [[0.95, 0.95, 0.93], [0.9, 0.87, 0.8], [0.22, 0.2, 0.18], [0.08, 0.08, 0.09], [0.62, 0.64, 0.66], [0.36, 0.26, 0.18]];

export function createBuildingMaterial(arrays, opts = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0.0, envMapIntensity: 1.0 });
  const uniforms = {
    uAlb: { value: arrays.albedo },
    uNrm: { value: arrays.normal },
    uLS: { value: LAYERS.map((l) => 1 / l.scale) },
    uLM: { value: LAYERS.map((l) => l.metal || 0) },
    uVis: { value: arrays.vis },
    uNight: NIGHT,
    uHour: HOUR,
    uFake: { value: opts.fakeReflection ?? 0.55 },
    uSkyTop: { value: new THREE.Color(0x6f9fd8) },
    uSkyHor: { value: new THREE.Color(0xd6e4ef) },
    uDetail: { value: opts.detail ?? 1 },
  };
  mat.userData.uniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
${VERT_DECL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${VERT_HIDE}
${VERT_PASS}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${FRAG_DECL}`)
      .replace('#include <map_fragment>', FRAG_SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sMetal;')
      .replace('#include <normal_fragment_maps>', FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${FRAG_EMIT}`);
  };
  mat.customProgramCacheKey = () => 'real-bldg-v1';
  return mat;
}

// depth material for the shell's shadow pass: the same building hide as the colour pass
export function createShellDepthMaterial(arrays) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uVis = { value: arrays.vis };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aB;\nuniform sampler2D uVis;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${DEPTH_HIDE}`);
  };
  m.customProgramCacheKey = () => 'real-bldg-depth-v1';
  return m;
}

const VERT_DECL = /* glsl */`
attribute vec4 aC; attribute vec4 aL; attribute vec2 aB;
attribute vec4 aF0; attribute vec4 aF1; attribute vec4 aF2; attribute vec4 aF3; attribute vec4 aF4; attribute vec4 aF5;
uniform sampler2D uVis;
varying vec3 vWP; varying vec3 vWN; varying float vU;
flat varying vec4 vC; flat varying vec4 vL; flat varying vec2 vB;
flat varying vec4 vF0; flat varying vec4 vF1; flat varying vec4 vF2; flat varying vec4 vF3; flat varying vec4 vF4; flat varying vec4 vF5;
`;

// uVis per building: 0 shell only; 0.5 near level drawn but the shell still casts the shadow; 1 near level draws and casts
const visHide = (thr) => /* glsl */`
if (aB.x >= 0.0) {
  int bi = int(aB.x + 0.5);
  if (texelFetch(uVis, ivec2(bi % 4096, bi / 4096), 0).r > ${thr}) transformed = vec3(0.0, -1.0e5, 0.0);
}`;
const VERT_HIDE = visHide('0.25');
const DEPTH_HIDE = visHide('0.75');

const VERT_PASS = /* glsl */`
vWP = (modelMatrix * vec4(position, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * normal);
vU = aF0.x; vC = aC; vL = aL; vB = aB;
vF0 = aF0; vF1 = aF1; vF2 = aF2; vF3 = aF3; vF4 = aF4; vF5 = aF5;`;

const FRAG_DECL = /* glsl */`
precision highp sampler2DArray;
uniform sampler2D uVis;
uniform sampler2DArray uAlb; uniform sampler2DArray uNrm;
uniform float uLS[${NL}]; uniform float uLM[${NL}];
uniform float uNight; uniform float uHour; uniform float uFake; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform float uDetail;
varying vec3 vWP; varying vec3 vWN; varying float vU;
flat varying vec4 vC; flat varying vec4 vL; flat varying vec2 vB;
flat varying vec4 vF0; flat varying vec4 vF1; flat varying vec4 vF2; flat varying vec4 vF3; flat varying vec4 vF4; flat varying vec4 vF5;
vec3 sT; vec3 sBt; vec4 sNr; float sRough; float sMetal; vec3 sEmit; float sFlat; vec3 sDPx; vec3 sDPy; float sDUx; float sDUy; vec3 sSun; float sSunK;
const vec3 FRAMES[6] = vec3[6](vec3(0.95,0.95,0.93), vec3(0.9,0.87,0.8), vec3(0.22,0.2,0.18), vec3(0.08,0.08,0.09), vec3(0.62,0.64,0.66), vec3(0.36,0.26,0.18));
const vec3 DOORC[6] = vec3[6](vec3(0.47,0.16,0.13), vec3(0.16,0.22,0.27), vec3(0.24,0.27,0.22), vec3(0.94,0.93,0.9), vec3(0.35,0.24,0.16), vec3(0.12,0.12,0.13));
const float LIT[40] = float[40](
  0.30, 0.22, 0.15, 0.10, 0.07, 0.06, 0.07, 0.12,
  0.50, 0.42, 0.22, 0.07, 0.02, 0.015, 0.02, 0.10,
  0.62, 0.80, 0.86, 0.76, 0.54, 0.34, 0.26, 0.38,
  0.50, 0.64, 0.64, 0.54, 0.36, 0.20, 0.18, 0.30,
  0.42, 0.56, 0.50, 0.32, 0.12, 0.06, 0.10, 0.22);
float litShare(float cls, float hour) {
  float hh = hour < 12.0 ? hour + 24.0 : hour;
  float t = clamp((hh - 17.0) * 0.5, 0.0, 7.0);
  int i0 = int(floor(t)); int i1 = min(i0 + 1, 7);
  int c = clamp(int(cls + 0.5), 0, 4) * 8;
  return mix(LIT[c + i0], LIT[c + i1], fract(t));
}
float ihash(float a, float b, float c) {
  uint h = (uint(int(a)) * 0x27d4eb2du) ^ (uint(int(b)) * 0x165667b1u) ^ (uint(int(c)) * 0x9e3779b1u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du; h = (h ^ (h >> 12u)) * 0x297a2d39u; h ^= h >> 15u;
  return float(h) / 4294967296.0;
}
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float a = ihash(i.x, i.y, 7.0), b = ihash(i.x + 1.0, i.y, 7.0), c = ihash(i.x, i.y + 1.0, 7.0), d = ihash(i.x + 1.0, i.y + 1.0, 7.0);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
vec3 toLin(vec3 c) { return pow(c, vec3(2.2)); }
// world-metre box mapping by the face normal: T along the face (to the right seen from outside), Bt up the face
vec2 boxUV(vec3 P, vec3 N) {
  vec2 hz = N.xz;
  if (dot(hz, hz) < 0.0625) { sT = vec3(1.0, 0.0, 0.0); sBt = vec3(0.0, 0.0, -1.0); }
  else { sT = normalize(vec3(N.z, 0.0, -N.x)); sBt = normalize(cross(N, sT)); }
  return vec2(dot(P, sT), dot(P, sBt));
}
vec4 sampleLayer(float layer, vec2 uvm, out vec4 nr) {
  int li = int(layer + 0.5);
  vec2 uv = uvm * uLS[li];
  nr = texture(uNrm, vec3(uv, layer));
  return texture(uAlb, vec3(uv, layer));
}
// ---- facade layout (twin of layout.js windowRects) ----
// returns 0 none, 1 inside a window, -1 next to a window (rect valid), 2/3 inside door A/B
int facadeAt(float u, float h, int mode, out vec4 rect, out vec2 ids) {
  rect = vec4(0.0); ids = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec4 d = k == 0 ? vF4 : vF5;
    if (d.w < 0.0) continue;
    float dU = d.x * 0.01, dW = d.y * 0.01, dY = d.z * 0.01, dH = mod(d.w, 1000.0) * 0.01;
    if (abs(u - dU) <= dW * 0.5 && h >= dY && h <= dY + dH) { rect = vec4(dU - dW * 0.5, dU + dW * 0.5, dY, dY + dH); ids = vec2(floor(d.w / 1000.0), float(k)); return 2 + k; }
  }
  if (mode <= 0 || mode == 9) return 0;
  float bw = vF0.w, u0 = vF0.z, ww = vF1.x * 0.01, nb = vF1.y, gh = vF1.z * 0.01, sh = vF1.w * 0.01;
  float sill = vF2.y * 0.01, head = vF2.z * 0.01, topY = vF2.w * 0.01;
  float bay = floor((u - u0) / bw);
  if (bay < 0.0 || bay >= nb) return 0;
  float s = h < gh ? 0.0 : 1.0 + floor((h - gh) / sh);
  float fl = s < 0.5 ? 0.0 : gh + (s - 1.0) * sh;
  float sl = sill, hd = head;
  if (s < 0.5) {
    if (mode == 5) { sl = 0.45; hd = gh - 1.0; }
    else if (mode == 6 || mode == 8 || mode == 4) { hd = head + (gh - sh); }
    else { hd = min(head + (gh - sh), gh - 0.45); }
  }
  if (fl + hd > topY + 1e-4) return 0;
  float seed = vF3.x;
  if (mode == 7 && ihash(bay, s, seed) < mod(vF3.z, 128.0) * 0.01) return 0;
  float w = (s < 0.5 && mode == 5) ? bw - 0.25 : ww;
  float x0 = u0 + bay * bw + (bw - w) * 0.5, x1 = x0 + w;
  if (s < 0.5) {
    for (int k = 0; k < 2; k++) {
      vec4 d = k == 0 ? vF4 : vF5;
      if (d.w < 0.0) continue;
      float dU = d.x * 0.01, dW = d.y * 0.01;
      if (x1 > dU - dW * 0.5 - 0.35 && x0 < dU + dW * 0.5 + 0.35) return 0;
    }
  }
  float half_ = 0.0;
  if (mode == 2) {
    float bx0 = u0 + bay * bw + (bw - ww) * 0.5; float hw = (ww - 0.3) * 0.5;
    if (u < bx0 + hw + 0.15) { x0 = bx0; x1 = bx0 + hw; } else { x0 = bx0 + hw + 0.3; x1 = bx0 + ww; half_ = 1.0; }
  }
  rect = vec4(x0, x1, fl + sl, fl + hd);
  ids = vec2(bay * 2.0 + half_, s);
  if (u >= x0 && u <= x1 && h >= fl + sl && h <= fl + hd) return 1;
  return -1;
}
// window glass, frame and interior: q in metres inside the rect, sz its size; writes albedo/rough/metal/emissive
void glassShade(vec2 q, vec2 sz, vec2 ids, int mode, bool curtain, inout vec3 col) {
  float seed = vF3.x;
  float fr = curtain ? 0.035 : 0.055;
  float frameIdx = floor(vF3.y / 1000.0);
  vec3 frameC = toLin(FRAMES[int(frameIdx + 0.5)]);
  bool frame = q.x < fr || q.y < fr || q.x > sz.x - fr || q.y > sz.y - fr;
  // mullions: one vertical in wide windows, a transom in tall ones
  if (!curtain && mode != 6) {
    if (sz.x > 1.45 && abs(q.x - sz.x * 0.5) < 0.03) frame = true;
    if (sz.y > 1.9 && abs(q.y - sz.y * 0.72) < 0.03) frame = true;
  } else if (curtain) {
    if (abs(q.y - 0.95) < 0.04 && sz.y > 2.4) frame = true;
  }
  float r1 = ihash(ids.x, ids.y, seed + 11.0), r2 = ihash(ids.x, ids.y, seed + 23.0), r3 = ihash(ids.x, ids.y, seed + 37.0);
  if (mode == 6) {
    // open parking deck: shaded void, slab soffit, cars over the barrier
    float d = q.y / sz.y;
    col = vec3(0.035, 0.035, 0.038) * (0.6 + 0.6 * d);
    float slot = floor(q.x / 2.6); float cr = ihash(slot + ids.x * 7.0, ids.y, seed + 5.0);
    if (q.y < 0.42 && cr < 0.55 && fract(q.x / 2.6) > 0.12 && fract(q.x / 2.6) < 0.88) {
      vec3 cars[5] = vec3[5](vec3(0.6,0.6,0.62), vec3(0.08,0.08,0.09), vec3(0.5,0.08,0.06), vec3(0.75,0.75,0.74), vec3(0.15,0.22,0.35));
      col = toLin(cars[int(cr * 9.0) % 5]) * (q.y > 0.3 ? 0.35 : 0.8);
    }
    sRough = 0.9; sMetal = 0.0; sFlat = 1.0;
    return;
  }
  if (frame) { col = frameC; sRough = 0.45; sMetal = frameIdx > 1.5 && frameIdx < 4.5 ? 0.5 : 0.0; return; }
  // interior: dark room, a lighter ceiling band, blinds or curtains drawn by a random amount
  float t = q.y / sz.y;
  // interior mapping: a virtual room behind the pane (back wall 3.5-5 m deep, side walls, floor, ceiling)
  vec3 Vd = normalize(vWP - cameraPosition);
  vec3 Nn = normalize(vWN);
  vec3 Tt = normalize(vec3(Nn.z, 0.0, -Nn.x));
  // make Tt point the way u grows on this face
  float su = abs(sDUx) > abs(sDUy) ? dot(Tt, sDPx) * sDUx : dot(Tt, sDPy) * sDUy;
  if (su < 0.0) Tt = -Tt;
  vec3 rd = vec3(dot(Vd, Tt), Vd.y, -dot(Vd, Nn));
  rd.z = max(rd.z, 0.05);
  float depth = 3.5 + 1.5 * r1;
  float xmin = -0.6 - r2 * 0.8, xmax = sz.x + 0.6 + r3 * 0.8, ymin = -0.95, ymax = sz.y + 0.35;
  float tb = depth / rd.z;
  float tx = rd.x > 0.0 ? (xmax - q.x) / rd.x : (xmin - q.x) / min(rd.x, -1e-4);
  float ty = rd.y > 0.0 ? (ymax - q.y) / rd.y : (ymin - q.y) / min(rd.y, -1e-4);
  float th = min(tb, min(tx, ty));
  vec3 hp = vec3(q.x, q.y, 0.0) + rd * th;
  vec3 wallC = toLin(mix(vec3(0.78, 0.74, 0.66), vec3(0.62, 0.66, 0.68), r3));
  vec3 room;
  if (th == ty && rd.y < 0.0) room = toLin(mix(vec3(0.28, 0.26, 0.24), vec3(0.42, 0.34, 0.26), r2)) * (0.5 + 0.5 * step(0.5, fract(hp.x * 1.6 + hp.z * 0.4))) ; // floor
  else if (th == ty) { room = toLin(vec3(0.8, 0.8, 0.78)); if (abs(fract(hp.z / 1.2) - 0.5) < 0.18 && abs(fract(hp.x / 1.2) - 0.5) < 0.3) room = vec3(1.0, 0.98, 0.92) * (r1 < 0.6 ? 1.6 : 0.8); } // ceiling, light panels
  else if (th == tx) room = wallC * 0.75; // side walls
  else { room = wallC; if (r2 > 0.5 && abs(hp.x - sz.x * 0.4) < 0.6 && hp.y > ymin + 0.9 && hp.y < ymin + 2.0) room = toLin(vec3(0.35, 0.3, 0.26)); } // back wall, a door or a shelf
  // a desk or bed against the window side in some rooms
  if (r3 > 0.4 && hp.y < ymin + 0.75 && hp.z < 1.2) room = toLin(vec3(0.3, 0.24, 0.2));
  float fall = exp(-th * 0.22);
  room *= 0.10 * fall * (0.7 + 0.6 * r1);
  // blinds or curtains in about a third of the windows, partly drawn, in muted colours
  float blind = curtain ? r2 * 0.2 : (r2 < 0.32 ? 0.12 + r2 * 1.1 : 0.0);
  bool inBlind = (1.0 - t) < blind;
  if (inBlind) {
    vec3 bc = r3 < 0.6 ? vec3(0.62, 0.6, 0.55) : r3 < 0.85 ? vec3(0.45, 0.42, 0.36) : vec3(0.25, 0.3, 0.38);
    room = toLin(bc) * 0.16 * (0.9 + 0.1 * smoothstep(0.3, 0.7, fract(q.y * 22.0)));
  }
  sNr = vec4(0.5, 0.5, 0.05, 1.0);
  // daytime: some rooms have their ceiling lights on (a cool band near the head of the window)
  if (r1 < 0.35 && !inBlind) room += vec3(0.55, 0.6, 0.62) * 0.05 * smoothstep(0.7, 0.95, t) * (1.0 - uNight);
  col = room;
  sRough = 0.04; sMetal = 0.0; sFlat = 0.0;
  // reflection of sky and ground (each pane tilts a little, so neighbours reflect differently); fresnel by Schlick
  vec3 V = normalize(cameraPosition - vWP);
  vec3 R = reflect(-V, vWN);
  R.y += (r2 - 0.5) * 0.16 + (r3 - 0.5) * 0.05;
  vec3 env = R.y > 0.0 ? mix(uSkyHor, uSkyTop, clamp(R.y * 1.7, 0.0, 1.0)) : mix(uSkyHor * 0.5, vec3(0.06, 0.07, 0.05), clamp(-R.y * 4.0, 0.0, 1.0));
  // the low band of the reflection is the street: trees and the buildings opposite, darker and broken up
  float band = 1.0 - smoothstep(0.02, 0.22, R.y + (vnoise(vec2(dot(R.xz, vec2(9.0, 7.0)), 3.0)) - 0.5) * 0.12);
  env = mix(env, vec3(0.09, 0.10, 0.08) * (0.6 + 0.8 * vnoise(vec2(dot(R.xz, vec2(23.0, 17.0)), 1.0))), band * 0.8);
  float dayK = sSunK > 0.0 ? smoothstep(-0.05, 0.25, sSun.y) : 1.0;
  float cosT = clamp(abs(dot(V, vWN)), 0.0, 1.0);
  float fres = 0.05 + 0.95 * pow(1.0 - cosT, 5.0);
  sEmit += env * (0.2 + 0.85 * fres) * uFake * dayK * (1.0 - uNight * 0.92) * (curtain ? 1.3 : 1.0) * (inBlind ? 0.7 : 1.0);
  // night: lit rooms by class and hour, clumped, warm to cool, blinds glow
  float cls = vB.y;
  float share = litShare(cls, uHour);
  float room2 = vnoise(vec2(ids.x * 0.5 + seed * 0.013, ids.y * 0.9 + seed * 0.007));
  float rr = clamp(0.5 + (mix(r1, room2, 0.45) - 0.5) * 1.7, 0.0, 1.0);
  float dusk = smoothstep(0.08, 0.85, uNight);
  float lit = step(rr, share * dusk);
  if (lit > 0.5) {
    vec3 tint = mix(vec3(1.0, 0.52, 0.16), vec3(1.0, 0.70, 0.32), smoothstep(0.3, 0.8, r3));
    tint = mix(tint, vec3(0.70, 0.82, 1.0), step(0.92, r3) * 0.85);
    float k = inBlind ? 0.75 : 0.35 + 3.0 * dot(room, vec3(0.333)) / max(0.10 * fall, 1e-3) * fall;
    sEmit += tint * k * (0.55 + 0.5 * r2) * smoothstep(0.05, 0.5, uNight) * 0.5;
  }
}
// doors: glazed entrances (aluminium frame, push bar, lit lobby), house doors, garage and roll-up doors
void doorShade(vec2 q, vec2 sz, float kind, inout vec3 col) {
  float seed = vF3.x;
  int k = int(kind + 0.5);
  if (k == 0 || k == 4) {
    float fr = 0.07;
    bool frame = q.x < fr || q.y < fr || q.x > sz.x - fr || q.y > sz.y - fr || abs(q.x - sz.x * 0.5) < 0.05 || abs(q.y - 1.02) < 0.035 || abs(q.y - (sz.y - 0.45)) < 0.04;
    if (frame) { col = toLin(vec3(0.6, 0.62, 0.63)); sRough = 0.35; sMetal = 0.7; return; }
    col = vec3(0.03, 0.03, 0.03);
    sRough = 0.05; sMetal = 0.0;
    vec3 V = normalize(cameraPosition - vWP);
    float fres = pow(1.0 - clamp(abs(dot(V, vWN)), 0.0, 1.0), 4.0);
    sEmit += mix(uSkyHor, uSkyTop, 0.5) * (0.08 + 0.4 * fres) * uFake * (1.0 - uNight);
    sEmit += vec3(1.0, 0.78, 0.5) * 0.5 * smoothstep(0.05, 0.5, uNight); // lobbies stay lit
    return;
  }
  if (k == 2) {
    // sectional garage door: four panels, painted
    vec3 c = ihash(seed, 3.0, 1.0) < 0.6 ? vec3(0.92, 0.91, 0.88) : vec3(0.55, 0.5, 0.44);
    float p = fract(q.y / (sz.y / 4.0));
    col = toLin(c) * (p < 0.06 ? 0.72 : 1.0) * (abs(fract(q.x / (sz.x / 4.0)) - 0.5) > 0.47 ? 0.85 : 1.0);
    sRough = 0.5; sMetal = 0.1;
    return;
  }
  if (k == 3) {
    col = toLin(vec3(0.58, 0.6, 0.6)) * (0.85 + 0.15 * step(0.5, fract(q.y * 9.0)));
    sRough = 0.45; sMetal = 0.6;
    return;
  }
  // house / wood door: a panel door in a painted frame with a small light at the top
  bool frame = q.x < 0.06 || q.x > sz.x - 0.06 || q.y > sz.y - 0.06;
  vec3 dc = toLin(DOORC[int(ihash(seed, 9.0, 2.0) * 5.99)]);
  if (k == 5) dc = toLin(vec3(0.38, 0.24, 0.14));
  if (frame) { col = toLin(vec3(0.93, 0.92, 0.89)); sRough = 0.5; return; }
  vec2 pq = vec2(q.x - 0.06, q.y);
  float pw = (sz.x - 0.12);
  bool groove = abs(pq.x - pw * 0.5) < 0.012 || abs(q.y - sz.y * 0.5) < 0.012 || abs(q.y - sz.y * 0.82) < 0.012;
  col = dc * (groove ? 0.7 : 1.0);
  if (q.y > sz.y * 0.82 && q.y < sz.y - 0.12 && abs(pq.x - pw * 0.5) > 0.06 && abs(pq.x - pw * 0.5) < pw * 0.4) { col = vec3(0.03); sRough = 0.05; sEmit += vec3(1.0, 0.7, 0.4) * 0.4 * smoothstep(0.1, 0.6, uNight); return; }
  sRough = 0.5; sMetal = 0.0;
}
`;

// albedo + roughness/metal + emissive by surface kind
const FRAG_SURFACE = /* glsl */`
sEmit = vec3(0.0); sFlat = 0.0;
sDPx = dFdx(vWP); sDPy = dFdy(vWP); sDUx = dFdx(vU); sDUy = dFdy(vU);
// the brightest directional light is the sun (world space, pointing to the light)
sSun = vec3(0.0, 1.0, 0.0); sSunK = 0.0;
#if NUM_DIR_LIGHTS > 0
{
  float best = -1.0; float lum;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    lum = dot(directionalLights[ i ].color, vec3(0.3, 0.59, 0.11));
    sSun = lum > best ? normalize((vec4(directionalLights[ i ].direction, 0.0) * viewMatrix).xyz) : sSun;
    best = max(best, lum);
  }
  #pragma unroll_loop_end
  sSunK = 1.0;
}
#endif
vec3 Nw = normalize(vWN);
vec2 uvm = boxUV(vWP, Nw);
int mode = int(vF2.x + 0.5);
int kind = mode >= 3000 ? 3 : mode >= 2000 ? 2 : mode >= 1000 ? 1 : (mode > 0 ? 1 : 0);
int fm = mode % 1000;          // facade mode with style bits
int wmode = fm % 16;           // window mode 1..9
int lintel = (fm / 16) % 4;    // 0 none 1 stone 2 band 3 trim casing
int sillK = (fm / 64) % 4;     // 0 none 1 stone 2 metal 3 trim
bool curtainGlass = ((fm / 256) % 2) == 1;
bool shellFacade = mode > 0 && mode < 1000;
float layer = vL.x;
vec3 tint = toLin(vC.rgb);
vec3 col;
sRough = 0.85; sMetal = 0.0;
float h = vWP.y - vF0.y;
float u = vU;
float grime = 0.0; float sillShade = 1.0;
if (kind == 0) {
  vec4 nr; vec4 a = sampleLayer(layer, uvm, nr);
  col = a.rgb * tint; sNr = nr; sRough = nr.z; sMetal = uLM[int(layer + 0.5)];
} else {
  vec4 rect; vec2 ids;
  int f = facadeAt(u, h, wmode, rect, ids);
  bool glassHere = (f == 1 && (shellFacade || kind == 2));
  bool doorHere = (f >= 2 && (shellFacade || kind == 3));
  if (kind == 2 && f != 1) { glassHere = true; rect = vec4(u - 0.5, u + 0.5, h - 0.5, h + 0.5); f = 0; }
  if (glassHere) {
    vec2 q = vec2(u - rect.x, h - rect.z), sz = vec2(rect.y - rect.x, rect.w - rect.z);
    if (f != 1) { q = vec2(0.0); sz = vec2(1.0); }
    // face frame: Tt along u, Nw out of the wall
    vec3 Tt = normalize(vec3(Nw.z, 0.0, -Nw.x));
    float su = abs(sDUx) > abs(sDUy) ? dot(Tt, sDPx) * sDUx : dot(Tt, sDPy) * sDUy;
    if (su < 0.0) Tt = -Tt;
    float rdep = wmode == 4 ? 0.06 : wmode == 6 ? 0.3 : 0.16;
    bool reveal = false;
    if (shellFacade && f == 1) {
      // parallax: the pane sits rdep behind the wall plane; near the edges the eye sees the jamb, head or sill instead
      vec3 V = normalize(cameraPosition - vWP);
      float vn = max(dot(V, Nw), 0.08);
      vec2 qg = q - vec2(dot(V, Tt), V.y) * (rdep / vn);
      if (qg.x < 0.0 || qg.y < 0.0 || qg.x > sz.x || qg.y > sz.y) reveal = true; else q = qg;
    }
    if (reveal) {
      vec4 nr; vec4 a = sampleLayer(vL.x, uvm, nr);
      col = a.rgb * tint * 0.55; sNr = nr; sRough = nr.z; sMetal = 0.0;
    } else {
      glassShade(q, sz, ids, wmode, curtainGlass, col);
      sNr = vec4(0.5, 0.5, sRough, 1.0);
      // the head and the jamb throw the sun's shadow onto the pane (skipped where the near tile casts real shadows)
      float casts = 0.0;
      if (vB.x <= -2.0) { int bi = int(-vB.x - 2.0 + 0.5); casts = texelFetch(uVis, ivec2(bi % 4096, bi / 4096), 0).r; }
      // the recess keeps light off the pane next to the head and the jambs, in shade as well as in sun
      if (f == 1 && wmode != 6) {
        float ao = (1.0 - smoothstep(0.0, rdep * 1.6, sz.y - q.y)) * 0.55 + (1.0 - smoothstep(0.0, rdep * 1.1, min(q.x, sz.x - q.x))) * 0.35;
        col *= 1.0 - min(0.65, ao);
        sEmit *= 1.0 - min(0.45, ao * 0.6);
      }
      float ln = dot(sSun, Nw);
      if (sSunK > 0.0 && ln > 0.02 && f == 1) {
        vec2 qs = q + vec2(dot(sSun, Tt), sSun.y) * (rdep / ln);
        if (qs.x < 0.0 || qs.y < 0.0 || qs.x > sz.x || qs.y > sz.y) col *= 0.35;
      }
    }
  } else if (doorHere) {
    vec2 q = vec2(u - rect.x, h - rect.z), sz = vec2(rect.y - rect.x, rect.w - rect.z);
    doorShade(q, sz, ids.x, col);
    sNr = vec4(0.5, 0.5, sRough, 1.0);
  } else {
    // wall: pick the layer by band (base course, belt, cornice, sill, lintel), then grime
    float plinth = mod(vF3.y, 1000.0) * 0.01;
    float belt = mod(floor(vF3.z / 128.0), 2.0);
    float ch = floor(vF3.z / 256.0) * 0.05;
    float cTop = vF3.w * 0.01;
    float gh = vF1.z * 0.01;
    bool trimBand = false, baseBand = false;
    if (h < plinth) baseBand = true;
    if (belt > 0.5 && h > gh - 0.32 && h < gh) trimBand = true;
    if (ch > 0.0 && h > cTop - ch && h < cTop) trimBand = true;
    if (wmode == 5 && h > gh - 0.92 && h < gh - 0.18 && u > vF0.z && u < vF0.z + vF1.y * vF0.w) trimBand = true; // shop sign fascia
    if (f == -1 || f == 1) {
      float x0 = rect.x, x1 = rect.y;
      if (lintel == 1 && u > x0 - 0.14 && u < x1 + 0.14 && h > rect.w && h < rect.w + 0.3) trimBand = true;
      if (lintel == 3 && u > x0 - 0.1 && u < x1 + 0.1 && h > rect.z - 0.1 && h < rect.w + 0.1) trimBand = true;
      if (sillK == 1 && u > x0 - 0.1 && u < x1 + 0.1 && h > rect.z - 0.1 && h < rect.z) trimBand = true;
      if (sillK == 2 && u > x0 && u < x1 && h > rect.z - 0.05 && h < rect.z) { trimBand = true; }
      // the projecting sill throws a sun shadow onto the wall just below it
      float lnw = dot(sSun, Nw);
      if (sSunK > 0.0 && lnw > 0.02 && sillK != 0 && u > x0 - 0.1 && u < x1 + 0.1) {
        float sb = rect.z - (sillK == 1 ? 0.09 : 0.05);
        float drop = min(0.45, 0.07 * max(sSun.y, 0.0) / lnw);
        if (h < sb && h > sb - drop) sillShade = 0.58;
      }
      // rain streaks under the sill
      if (u > x0 && u < x1 && h < rect.z && h > rect.z - 1.8) grime = (1.0 - (rect.z - h) / 1.8) * (0.4 + 0.6 * vnoise(vec2(u * 9.0, h * 0.7)));
    }
    if (lintel == 2) {
      float sh = vF1.w * 0.01, hd = vF2.z * 0.01;
      float s = h < gh ? 0.0 : 1.0 + floor((h - gh) / sh); float fl = s < 0.5 ? 0.0 : gh + (s - 1.0) * sh;
      if (s > 0.5 && h > fl + hd && h < fl + hd + 0.28) trimBand = true;
    }
    bool pier = false;
    if ((wmode == 3 || wmode == 4 || wmode == 6) && f == -1 && h > rect.z - 0.02 && h < rect.w + 0.02) pier = true;
    if (pier && !baseBand) trimBand = true;
    // a curtain wall is metal and glass across the whole bay field (spandrel panels between storeys too)
    if (wmode == 4 && !baseBand && u > vF0.z - 0.12 && u < vF0.z + vF1.y * vF0.w + 0.12 && h < vF2.w * 0.01 + 0.1) trimBand = true;
    float useLayer = baseBand ? vL.z : trimBand ? vL.y : vL.x;
    vec4 nr; vec4 a = sampleLayer(useLayer, uvm, nr);
    vec3 tt = baseBand || trimBand ? vec3(1.0) : tint;
    if (trimBand && int(vL.y + 0.5) == ${LAYERS.findIndex((l) => l.key === 'paint')}) tt = toLin(FRAMES[int(floor(vF3.y / 1000.0) + 0.5)]);
    col = a.rgb * tt; sNr = nr; sRough = nr.z; sMetal = uLM[int(useLayer + 0.5)];
    // wear: splash darkening at the foot of the wall, streaks under sills, a soft large-scale mottling
    float wear = vC.a;
    float foot = 1.0 - smoothstep(0.0, 0.9, h - plinth * 0.0);
    float mott = vnoise(vWP.xz * 0.15 + vWP.y * 0.21) * vnoise(vec2(u * 0.37, h * 0.29));
    col *= 1.0 - wear * (0.22 * foot + 0.16 * grime + 0.14 * mott);
    col *= sillShade;
    // large-scale variation so walls do not tile evenly: weathered patches (6-25 m), slightly different batches by storey
    float macro = vnoise(vec2(u * 0.16 + vF3.x * 0.37, h * 0.11)) * 0.6 + vnoise(vec2(u * 0.045 + vF3.x, h * 0.035 + 3.0)) * 0.4;
    float batch = ihash(floor(h / max(vF1.w * 0.01, 2.5)), vF3.x, 5.0) - 0.5;
    if (!baseBand && !trimBand) col *= (0.88 + 0.24 * macro) * (1.0 + batch * 0.06);
    else col *= 0.94 + 0.12 * macro;
    // window reveals (near walls inside the opening rectangle) sit in their own shade
    if (kind == 1 && !shellFacade && f == 1) col *= 0.62;
    // contact shading: the foot of the wall and the band under a projecting cornice sit in their own shade
    col *= mix(0.7, 1.0, smoothstep(-0.3, 1.1, h));
    if (ch > 0.0) col *= 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.6, (cTop - ch) - h)) * step(h, cTop - ch);
  }
}
diffuseColor.rgb = col;
`;

const FRAG_NORMAL = /* glsl */`
{
  vec3 Tv = normalize((viewMatrix * vec4(sT, 0.0)).xyz);
  vec3 Bv = normalize((viewMatrix * vec4(sBt, 0.0)).xyz);
  vec2 nxy = (sNr.xy * 2.0 - 1.0) * uDetail;
  vec3 tn = vec3(nxy, sqrt(max(0.0, 1.0 - dot(nxy, nxy))));
  normal = normalize(Tv * tn.x + Bv * tn.y + normal * tn.z);
}`;

const FRAG_EMIT = /* glsl */`
totalEmissiveRadiance += sEmit;
diffuseColor.rgb *= mix(1.0, sNr.w, 0.85);
totalEmissiveRadiance += diffuseColor.rgb * vec3(0.045, 0.060, 0.105) * uNight; // faint sky light at night
totalEmissiveRadiance += diffuseColor.rgb * vec3(0.10, 0.095, 0.085) * smoothstep(-0.3, -0.8, normalize(vWN).y) * (1.0 - uNight); // ground bounce on soffits and undersides
`;
