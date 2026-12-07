// Physical sky for the `real` look (lane T6). Single-scattering atmosphere (Rayleigh + Mie + ozone) seen from Reno's
// altitude (1.4 km), written here from the textbook equations (Nishita 1993 / Hillaire 2020 sky-view idea): no asset.
//
// The sky is evaluated once into a small sky-view lookup table (LUT, 128 x 64) whenever the sun moves or the weather
// changes; the dome, the image-based light and the haze all read that one table, so the expensive part costs nothing
// per frame. Units: radiance for a sun of irradiance 1 at the top of the atmosphere. The caller multiplies by SUN_SCALE.
//
// The same model runs in JavaScript (skyRadianceJS, sunTransmittanceJS) for the few numbers the CPU needs: the colour
// of the sun at the ground and the horizon colour the haze fades to. Both sides share the constants below.

export const R_GROUND = 6360e3;
export const R_TOP = 6420e3;
export const OBS_ALT = 1400; // m: Reno, campus floor
export const RAYLEIGH = [5.802e-6, 13.558e-6, 33.1e-6];
export const OZONE = [0.65e-6, 1.881e-6, 0.085e-6];
export const H_R = 8000;
export const H_M = 1200;
export const MIE_G = 0.8;
export const LUT_W = 128;
export const LUT_H = 64;

// GLSL shared by the LUT pass. uMie: Mie scattering coefficient (turbidity), uGroundAlbedo for rays that hit the ground.
export const ATMOS_GLSL = /* glsl */ `
const float R_GROUND = ${R_GROUND.toFixed(1)};
const float R_TOP = ${R_TOP.toFixed(1)};
const vec3 B_R = vec3(${RAYLEIGH.map((v) => v.toExponential(4)).join(', ')});
const vec3 B_O = vec3(${OZONE.map((v) => v.toExponential(4)).join(', ')});
const float H_R = ${H_R.toFixed(1)};
const float H_M = ${H_M.toFixed(1)};
const float PI_A = 3.14159265;

float raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float d = b * b - c;
  if (d < 0.0) return -1.0;
  d = sqrt(d);
  float t0 = -b - d, t1 = -b + d;
  if (t0 > 0.0) return t0;
  if (t1 > 0.0) return t1;
  return -1.0;
}
vec3 extinctionAt(float h, float mie) {
  float dr = exp(-h / H_R), dm = exp(-h / H_M);
  float doz = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
  return B_R * dr + vec3(mie / 0.9) * dm + B_O * doz;
}
vec3 lightTransmittance(vec3 p, vec3 L, float mie) {
  if (raySphere(p, L, R_GROUND) > 0.0) return vec3(0.0);
  float tTop = raySphere(p, L, R_TOP);
  float ds = tTop / 6.0;
  vec3 od = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    vec3 q = p + L * (float(i) + 0.5) * ds;
    od += extinctionAt(length(q) - R_GROUND, mie) * ds;
  }
  return exp(-od);
}
vec3 scatterSky(vec3 dir, vec3 L, float mie, vec3 groundAlbedo, float obsAlt) {
  vec3 ro = vec3(0.0, R_GROUND + obsAlt, 0.0);
  float tGround = raySphere(ro, dir, R_GROUND);
  float tTop = raySphere(ro, dir, R_TOP);
  float tMax = tGround > 0.0 ? tGround : tTop;
  tMax = min(tMax, 300000.0);
  float mu = dot(dir, L);
  float rPh = 0.0596831 * (1.0 + mu * mu);
  float g = ${MIE_G.toFixed(2)};
  float mPh = 0.0795775 * (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * mu, 1e-4), 1.5);
  vec3 sum = vec3(0.0);
  vec3 od = vec3(0.0);
  const int N = 20;
  float tPrev = 0.0;
  for (int i = 0; i < N; i++) {
    float f = (float(i) + 0.5) / float(N);
    float t = tMax * f * f; // more samples near the eye, where the air is dense
    float tn = tMax * (float(i) + 1.0) * (float(i) + 1.0) / float(N * N);
    float tp = tMax * float(i) * float(i) / float(N * N);
    float dt = tn - tp;
    vec3 p = ro + dir * t;
    float h = length(p) - R_GROUND;
    float dr = exp(-h / H_R), dm = exp(-h / H_M);
    vec3 ext = extinctionAt(h, mie);
    od += ext * dt;
    vec3 Tv = exp(-od);
    vec3 Tl = lightTransmittance(p, L, mie);
    sum += Tv * Tl * (B_R * dr * rPh + vec3(mie) * dm * mPh) * dt;
  }
  if (tGround > 0.0) {
    vec3 pg = ro + dir * tGround;
    vec3 n = normalize(pg);
    vec3 Tl = lightTransmittance(pg + n * 2.0, L, mie);
    sum += exp(-od) * Tl * max(dot(n, L), 0.0) * groundAlbedo / PI_A;
  }
  return sum;
}
`;

// sky-view LUT parametrisation: u = angle between the view azimuth and the sun azimuth (0..pi, the sky is symmetric),
// v = elevation, with a square-root squeeze that puts half the rows within 22 degrees of the horizon
export const LUT_PARAM_GLSL = /* glsl */ `
vec2 skyLutUV(vec3 dir, vec3 sunDir) {
  float el = asin(clamp(dir.y, -1.0, 1.0));
  vec2 dh = dir.xz; vec2 sh = sunDir.xz;
  float ld = length(dh), ls = length(sh);
  float cosAz = (ld > 1e-4 && ls > 1e-4) ? dot(dh / ld, sh / ls) : 1.0;
  float az = acos(clamp(cosAz, -1.0, 1.0));
  float v = 0.5 + 0.5 * sign(el) * sqrt(abs(el) / 1.5707963);
  return vec2(az / 3.14159265, v);
}
vec3 skyLutDir(vec2 uv, vec3 sunDir) {
  float az = uv.x * 3.14159265;
  float s = (uv.y - 0.5) * 2.0;
  float el = sign(s) * s * s * 1.5707963;
  vec2 sh = sunDir.xz; float ls = length(sh);
  vec2 f = ls > 1e-4 ? sh / ls : vec2(1.0, 0.0);
  vec2 r = vec2(-f.y, f.x);
  vec2 h = f * cos(az) + r * sin(az);
  return vec3(h.x * cos(el), sin(el), h.y * cos(el));
}
`;

// ---------- JavaScript twin (few directions only) ----------
function raySphere(ro, rd, r) {
  const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
  const c = ro[0] * ro[0] + ro[1] * ro[1] + ro[2] * ro[2] - r * r;
  let d = b * b - c;
  if (d < 0) return -1;
  d = Math.sqrt(d);
  const t0 = -b - d, t1 = -b + d;
  if (t0 > 0) return t0;
  if (t1 > 0) return t1;
  return -1;
}
function ext(h, mie, out) {
  const dr = Math.exp(-h / H_R), dm = Math.exp(-h / H_M);
  const doz = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
  for (let k = 0; k < 3; k++) out[k] = RAYLEIGH[k] * dr + (mie / 0.9) * dm + OZONE[k] * doz;
  return out;
}
const _e = [0, 0, 0];
function lightT(p, L, mie, out) {
  if (raySphere(p, L, R_GROUND) > 0) { out[0] = out[1] = out[2] = 0; return out; }
  const tTop = raySphere(p, L, R_TOP);
  const ds = tTop / 12;
  const od = [0, 0, 0];
  for (let i = 0; i < 12; i++) {
    const t = (i + 0.5) * ds;
    const q = [p[0] + L[0] * t, p[1] + L[1] * t, p[2] + L[2] * t];
    ext(Math.hypot(q[0], q[1], q[2]) - R_GROUND, mie, _e);
    for (let k = 0; k < 3; k++) od[k] += _e[k] * ds;
  }
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-od[k]);
  return out;
}

// transmittance of sunlight from the top of the atmosphere to the observer (rgb, 0..1); L = unit vector to the sun
export function sunTransmittanceJS(L, mie, obsAlt = OBS_ALT) {
  return lightT([0, R_GROUND + obsAlt, 0], L, mie, [0, 0, 0]);
}

// sky radiance (rgb) for a unit sun at the top of the atmosphere
export function skyRadianceJS(dir, L, mie, groundAlbedo = [0.2, 0.18, 0.15], obsAlt = OBS_ALT) {
  const ro = [0, R_GROUND + obsAlt, 0];
  const tG = raySphere(ro, dir, R_GROUND);
  const tT = raySphere(ro, dir, R_TOP);
  const tMax = Math.min(tG > 0 ? tG : tT, 300000);
  const mu = dir[0] * L[0] + dir[1] * L[1] + dir[2] * L[2];
  const rPh = 0.0596831 * (1 + mu * mu);
  const g = MIE_G;
  const mPh = 0.0795775 * (1 - g * g) / Math.pow(Math.max(1 + g * g - 2 * g * mu, 1e-4), 1.5);
  const sum = [0, 0, 0], od = [0, 0, 0], Tl = [0, 0, 0];
  const N = 20;
  for (let i = 0; i < N; i++) {
    const t = tMax * ((i + 0.5) / N) ** 2;
    const dt = tMax * (((i + 1) ** 2 - i * i) / (N * N));
    const p = [ro[0] + dir[0] * t, ro[1] + dir[1] * t, ro[2] + dir[2] * t];
    const h = Math.hypot(p[0], p[1], p[2]) - R_GROUND;
    const dr = Math.exp(-h / H_R), dm = Math.exp(-h / H_M);
    ext(h, mie, _e);
    for (let k = 0; k < 3; k++) od[k] += _e[k] * dt;
    lightT(p, L, mie, Tl);
    for (let k = 0; k < 3; k++) sum[k] += Math.exp(-od[k]) * Tl[k] * (RAYLEIGH[k] * dr * rPh + mie * dm * mPh) * dt;
  }
  if (tG > 0) {
    const pg = [ro[0] + dir[0] * tG, ro[1] + dir[1] * tG, ro[2] + dir[2] * tG];
    const l = Math.hypot(pg[0], pg[1], pg[2]);
    const n = [pg[0] / l, pg[1] / l, pg[2] / l];
    lightT([pg[0] + n[0] * 2, pg[1] + n[1] * 2, pg[2] + n[2] * 2], L, mie, Tl);
    const ndl = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
    for (let k = 0; k < 3; k++) sum[k] += Math.exp(-od[k]) * Tl[k] * ndl * groundAlbedo[k] / Math.PI;
  }
  return sum;
}

// Mie coefficient for a weather state: dry clear Reno air is clean (visibility 70+ km); haze, smoke, rain raise it
export function mieFor(cloud, fog) {
  return 3.0e-6 * (1 + cloud * 1.5 + fog * 6);
}
