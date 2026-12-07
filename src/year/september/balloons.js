// Procedural Three.js Dawn Patrol hot-air balloons for September (Rancho San Rafael Regional Park).
// Pure procedural geometry + translucent burner-lit GLSL shaders; zero textures, zero external assets,
// zero dynamic lights, zero postprocess dependency. Allocate once; 6 instanced draw calls total.
//
// Contract: export createBalloons(engine, park) -> { update(dt), dispose() }.
// Parent owns dawn & presence lifetime and only mounts/updates while eligible.

const GROUP_NAME = 'september:balloons';

// Natural AX-7 / AX-8 world scale (metres): ~15.3 m diameter, ~21.25 m total height (basket skid to crown).
const PIVOT_Y = 2.50;        // burner frame pivot above basket skids
const THROAT_OFFSET = 1.15;  // open throat rim above burner frame pivot
const ENV_HEIGHT = 17.60;    // envelope height from throat rim to crown apex
const ENV_MAX_R = 7.65;      // maximum equatorial envelope radius (~15.3 m diameter)
const ENV_THROAT_R = 1.65;   // open throat opening radius (~3.3 m diameter)
const HALO_OFFSET_Y = 1.25;  // tight burner glow localized right at the propane flame / open mouth
const HALO_RADIUS = 4.2;     // compact localized burner shimmer (metres; <30% of envelope diameter)
const POOL_RADIUS = 8.2;     // subtle ground-inflating warm amber turf reflection radius (metres)
const GROUND_HOLD_S = 2.0;   // hold opening inflation tableau through the first burner pulse

/**
 * Engineered 12-balloon Dawn Patrol & ground-inflation composition (offsets in metres from `park`).
 * - 3 ground-inflating envelopes (`G0`–`G2`) sit on the high-res lawn (w1383083590, x >= -1140),
 *   well clear of the 30 m player circle and all park hazards, tilting & billowing with warm grass pools.
 * - 9 rising burner-lit balloons (`R0`–`R8`) sweep counterclockwise from 76° (NNE) through the prime
 *   NW/WNW/W Knowledge Center arrival corridor (129°–191°) to 224° (SW), staggered across depths
 *   (95–197 m) and multi-story altitudes (13–70 m basket height) so desktop (1440x900) and portrait
 *   phone (390x844) frame rich multi-layered silhouettes both during approach (pitch 0.32) and on the
 *   completion view toward park-relative (-100, -45) at eye-level pitch 0.07.
 *
 * Pattern codes:
 *   0 = classic vertical gore stripes    3 = diagonal spiral gores
 *   1 = chevron / zigzag gore bands      4 = harlequin / checkerboard gores
 *   2 = equatorial sash + vertical gores 5 = sunburst scalloped skirt & crown
 */
export const BALLOON_SPECS = Object.freeze([
  // --- Ground-inflating envelopes across the green lawn (upright -> leaning -> sideways partly inflated) ---
  Object.freeze({
    id: 'G0', kind: 'ground', dx: -52, dz: -12, alt: 0.0, scale: 0.94,
    tilt: 0.12, tiltAz: 2.35, tiltAmp: 0.04, inflate: 0.96, fillTau: 45,
    colors: Object.freeze([0xc41e32, 0xf2b422, 0x162d62]), pattern: 0,
    burnPeriod: 6.1, burnPhase: 0.16, burnDuty: 0.50, riseMax: 0, riseTau: 1,
    swayAmp: 0.025, swaySpeed: 0.42, phase: 0.4,
  }),
  Object.freeze({
    id: 'G1', kind: 'ground', dx: -24, dz: -48, alt: 0.0, scale: 0.90,
    tilt: 0.56, tiltAz: 3.45, tiltAmp: 0.065, inflate: 0.80, fillTau: 55,
    colors: Object.freeze([0x185ec2, 0xe8941c, 0xebe3d2]), pattern: 4,
    burnPeriod: 6.9, burnPhase: 0.24, burnDuty: 0.48, riseMax: 0, riseTau: 1,
    swayAmp: 0.032, swaySpeed: 0.36, phase: 1.7,
  }),
  Object.freeze({
    id: 'G2', kind: 'ground', dx: -54, dz: 22, alt: 0.0, scale: 0.88,
    tilt: 1.24, tiltAz: 1.48, tiltAmp: 0.06, inflate: 0.58, fillTau: 68,
    colors: Object.freeze([0xd84c1e, 0x501e7a, 0xebdbc0]), pattern: 3,
    burnPeriod: 7.4, burnPhase: 0.18, burnDuty: 0.52, riseMax: 0, riseTau: 1,
    swayAmp: 0.035, swaySpeed: 0.33, phase: 3.1,
  }),

  // --- Rising Dawn Patrol balloons across the counterclockwise arc (staggered bright burns & dark silhouettes) ---
  Object.freeze({
    id: 'R0', kind: 'rising', dx: -88, dz: -55, alt: 24.0, scale: 1.04,
    tilt: 0.02, tiltAz: 2.6, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x123fa8, 0xeba81e, 0xede4d3]), pattern: 1,
    burnPeriod: 5.8, burnPhase: 0.18, burnDuty: 0.50, riseMax: 15.0, riseTau: 70,
    swayAmp: 1.5, swaySpeed: 0.14, phase: 0.8,
  }),
  Object.freeze({
    id: 'R1', kind: 'rising', dx: -96, dz: 8, alt: 13.0, scale: 1.02,
    tilt: 0.025, tiltAz: 2.1, tiltAmp: 0.020, inflate: 1.0,
    colors: Object.freeze([0xc82030, 0xec821a, 0xf2e8d4]), pattern: 0,
    burnPeriod: 6.4, burnPhase: 0.62, burnDuty: 0.48, riseMax: 16.5, riseTau: 68,
    swayAmp: 1.3, swaySpeed: 0.16, phase: 2.0,
  }),
  Object.freeze({
    id: 'R2', kind: 'rising', dx: -60, dz: -74, alt: 22.5, scale: 1.00,
    tilt: 0.022, tiltAz: 2.9, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0xdf5216, 0xf0be26, 0x7c142e]), pattern: 5,
    burnPeriod: 7.1, burnPhase: 0.14, burnDuty: 0.50, riseMax: 15.5, riseTau: 72,
    swayAmp: 1.2, swaySpeed: 0.15, phase: 4.1,
  }),
  Object.freeze({
    id: 'R3', kind: 'rising', dx: -136, dz: -56, alt: 52.0, scale: 1.08,
    tilt: 0.018, tiltAz: 2.4, tiltAmp: 0.016, inflate: 1.0,
    colors: Object.freeze([0x0e8b88, 0xedb822, 0x16265e]), pattern: 2,
    burnPeriod: 6.7, burnPhase: 0.22, burnDuty: 0.52, riseMax: 18.0, riseTau: 76,
    swayAmp: 1.8, swaySpeed: 0.12, phase: 5.2,
  }),
  Object.freeze({
    id: 'R4', kind: 'rising', dx: -134, dz: 26, alt: 33.0, scale: 1.04,
    tilt: 0.022, tiltAz: 1.9, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x5c24a8, 0xe25838, 0xeec052]), pattern: 3,
    burnPeriod: 7.9, burnPhase: 0.80, burnDuty: 0.46, riseMax: 17.0, riseTau: 74,
    swayAmp: 1.7, swaySpeed: 0.13, phase: 1.3,
  }),
  Object.freeze({
    id: 'R5', kind: 'rising', dx: -52, dz: -114, alt: 28.0, scale: 0.98,
    tilt: 0.020, tiltAz: 3.2, tiltAmp: 0.017, inflate: 1.0,
    colors: Object.freeze([0xb81e62, 0xeba522, 0x172452]), pattern: 1,
    burnPeriod: 6.3, burnPhase: 0.28, burnDuty: 0.50, riseMax: 16.0, riseTau: 73,
    swayAmp: 1.6, swaySpeed: 0.14, phase: 3.7,
  }),
  Object.freeze({
    id: 'R6', kind: 'rising', dx: -190, dz: -52, alt: 70.0, scale: 1.14,
    tilt: 0.015, tiltAz: 2.5, tiltAmp: 0.014, inflate: 1.0,
    colors: Object.freeze([0x1c66c4, 0xd83b1c, 0xede6d8]), pattern: 0,
    burnPeriod: 8.3, burnPhase: 0.58, burnDuty: 0.50, riseMax: 19.0, riseTau: 80,
    swayAmp: 2.1, swaySpeed: 0.11, phase: 2.6,
  }),
  Object.freeze({
    id: 'R7', kind: 'rising', dx: -88, dz: 86, alt: 22.0, scale: 0.98,
    tilt: 0.024, tiltAz: 1.6, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x177c46, 0xe89e1c, 0xede5d4]), pattern: 4,
    burnPeriod: 7.5, burnPhase: 0.78, burnDuty: 0.48, riseMax: 15.0, riseTau: 70,
    swayAmp: 1.6, swaySpeed: 0.14, phase: 4.8,
  }),
  Object.freeze({
    id: 'R8', kind: 'rising', dx: 28, dz: -114, alt: 24.0, scale: 0.96,
    tilt: 0.020, tiltAz: 3.5, tiltAmp: 0.016, inflate: 1.0,
    colors: Object.freeze([0xdc8c14, 0xb83820, 0x207a68]), pattern: 2,
    burnPeriod: 8.1, burnPhase: 0.20, burnDuty: 0.48, riseMax: 16.5, riseTau: 75,
    swayAmp: 1.5, swaySpeed: 0.13, phase: 0.2,
  }),
]);

/**
 * Independent 12-balloon eastern staging for desktop landscape dawn views looking genuinely east (+X).
 * - 3 ground-inflating envelopes (`G0`–`G2`) sit on the high-res eastern lawn (`w1383083590`), well clear
 *   of the 30 m player circle, all park hazards/roads, and nearby trees.
 * - 9 rising burner-lit balloons (`R0`–`R8`) fan across the eastern Rancho San Rafael park meadow & sky
 *   (NNE through ENE/E to SE) so the warm low eastern dawn horizon sits cleanly beneath the rising crowns.
 */
export const EAST_BALLOON_SPECS = Object.freeze([
  // --- Ground-inflating envelopes across the eastern lawn (upright hero -> leaning -> sideways partly inflated) ---
  Object.freeze({
    id: 'G0', kind: 'ground', dx: 84, dz: 4, alt: 0.0, scale: 0.94,
    tilt: 0.12, tiltAz: 1.57, tiltAmp: 0.04, inflate: 0.96, fillTau: 45,
    colors: Object.freeze([0xc41e32, 0xf2b422, 0x162d62]), pattern: 0,
    burnPeriod: 6.1, burnPhase: 0.16, burnDuty: 0.50, riseMax: 0, riseTau: 1,
    swayAmp: 0.025, swaySpeed: 0.42, phase: 0.4,
  }),
  Object.freeze({
    id: 'G1', kind: 'ground', dx: 82, dz: 36, alt: 0.0, scale: 0.90,
    tilt: 0.56, tiltAz: 4.60, tiltAmp: 0.065, inflate: 0.80, fillTau: 55,
    colors: Object.freeze([0x185ec2, 0xe8941c, 0xebe3d2]), pattern: 4,
    burnPeriod: 6.9, burnPhase: 0.24, burnDuty: 0.48, riseMax: 0, riseTau: 1,
    swayAmp: 0.032, swaySpeed: 0.36, phase: 1.7,
  }),
  Object.freeze({
    id: 'G2', kind: 'ground', dx: 57, dz: -10, alt: 0.0, scale: 0.88,
    tilt: 1.24, tiltAz: 1.65, tiltAmp: 0.06, inflate: 0.58, fillTau: 68,
    colors: Object.freeze([0xd84c1e, 0x501e7a, 0xebdbc0]), pattern: 3,
    burnPeriod: 7.4, burnPhase: 0.18, burnDuty: 0.52, riseMax: 0, riseTau: 1,
    swayAmp: 0.035, swaySpeed: 0.33, phase: 3.1,
  }),

  // --- Rising Dawn Patrol balloons across the eastern arc (staggered depths, heights, & burner contrast) ---
  Object.freeze({
    id: 'R0', kind: 'rising', dx: 114, dz: -24, alt: 22.0, scale: 1.04,
    tilt: 0.02, tiltAz: 1.2, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x123fa8, 0xeba81e, 0xede4d3]), pattern: 1,
    burnPeriod: 5.8, burnPhase: 0.18, burnDuty: 0.50, riseMax: 15.0, riseTau: 70,
    swayAmp: 1.5, swaySpeed: 0.14, phase: 0.8,
  }),
  Object.freeze({
    id: 'R1', kind: 'rising', dx: 108, dz: 24, alt: 15.0, scale: 1.02,
    tilt: 0.025, tiltAz: 4.8, tiltAmp: 0.020, inflate: 1.0,
    colors: Object.freeze([0xc82030, 0xec821a, 0xf2e8d4]), pattern: 0,
    burnPeriod: 6.4, burnPhase: 0.62, burnDuty: 0.48, riseMax: 16.5, riseTau: 68,
    swayAmp: 1.3, swaySpeed: 0.16, phase: 2.0,
  }),
  Object.freeze({
    id: 'R2', kind: 'rising', dx: 92, dz: -56, alt: 20.0, scale: 1.00,
    tilt: 0.022, tiltAz: 1.5, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0xdf5216, 0xf0be26, 0x7c142e]), pattern: 5,
    burnPeriod: 7.1, burnPhase: 0.14, burnDuty: 0.50, riseMax: 15.5, riseTau: 72,
    swayAmp: 1.2, swaySpeed: 0.15, phase: 4.1,
  }),
  Object.freeze({
    id: 'R3', kind: 'rising', dx: 146, dz: -46, alt: 40.0, scale: 1.08,
    tilt: 0.018, tiltAz: 1.1, tiltAmp: 0.016, inflate: 1.0,
    colors: Object.freeze([0x0e8b88, 0xedb822, 0x16265e]), pattern: 2,
    burnPeriod: 6.7, burnPhase: 0.22, burnDuty: 0.52, riseMax: 18.0, riseTau: 76,
    swayAmp: 1.8, swaySpeed: 0.12, phase: 5.2,
  }),
  Object.freeze({
    id: 'R4', kind: 'rising', dx: 138, dz: 52, alt: 28.0, scale: 1.04,
    tilt: 0.022, tiltAz: 4.5, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x5c24a8, 0xe25838, 0xeec052]), pattern: 3,
    burnPeriod: 7.9, burnPhase: 0.80, burnDuty: 0.46, riseMax: 17.0, riseTau: 74,
    swayAmp: 1.7, swaySpeed: 0.13, phase: 1.3,
  }),
  Object.freeze({
    id: 'R5', kind: 'rising', dx: 124, dz: -82, alt: 26.0, scale: 0.98,
    tilt: 0.020, tiltAz: 1.8, tiltAmp: 0.017, inflate: 1.0,
    colors: Object.freeze([0xb81e62, 0xeba522, 0x172452]), pattern: 1,
    burnPeriod: 6.3, burnPhase: 0.28, burnDuty: 0.50, riseMax: 16.0, riseTau: 73,
    swayAmp: 1.6, swaySpeed: 0.14, phase: 3.7,
  }),
  Object.freeze({
    id: 'R6', kind: 'rising', dx: 150, dz: -4, alt: 46.0, scale: 1.12,
    tilt: 0.015, tiltAz: 1.3, tiltAmp: 0.014, inflate: 1.0,
    colors: Object.freeze([0x1c66c4, 0xd83b1c, 0xede6d8]), pattern: 0,
    burnPeriod: 8.3, burnPhase: 0.58, burnDuty: 0.50, riseMax: 19.0, riseTau: 80,
    swayAmp: 2.1, swaySpeed: 0.11, phase: 2.6,
  }),
  Object.freeze({
    id: 'R7', kind: 'rising', dx: 126, dz: 86, alt: 22.0, scale: 0.98,
    tilt: 0.024, tiltAz: 4.9, tiltAmp: 0.018, inflate: 1.0,
    colors: Object.freeze([0x177c46, 0xe89e1c, 0xede5d4]), pattern: 4,
    burnPeriod: 7.5, burnPhase: 0.78, burnDuty: 0.48, riseMax: 15.0, riseTau: 70,
    swayAmp: 1.6, swaySpeed: 0.14, phase: 4.8,
  }),
  Object.freeze({
    id: 'R8', kind: 'rising', dx: 74, dz: -102, alt: 24.0, scale: 0.96,
    tilt: 0.020, tiltAz: 2.0, tiltAmp: 0.016, inflate: 1.0,
    colors: Object.freeze([0xdc8c14, 0xb83820, 0x207a68]), pattern: 2,
    burnPeriod: 8.1, burnPhase: 0.20, burnDuty: 0.48, riseMax: 16.5, riseTau: 75,
    swayAmp: 1.5, swaySpeed: 0.13, phase: 0.2,
  }),
]);

// ---------- Pure procedural geometry helpers (no JSM dependencies) ----------

/** Classic C1-smooth hot-air balloon teardrop contour from throat (v=0) to crown (v=1). */
function envelopeContour(v) {
  const eq = 0.64;
  const eqY = ENV_HEIGHT * eq;
  if (v <= eq) {
    const u = v / eq;
    // Cubic Hermite: flares gracefully from throat (m0=0.82) to vertical tangent at equator (m1=0).
    const f = ((-1.18 * u + 1.36) * u + 0.82) * u;
    return { r: ENV_THROAT_R + (ENV_MAX_R - ENV_THROAT_R) * f, y: THROAT_OFFSET + eqY * u };
  }
  const w = (v - eq) / (1 - eq);
  const a = w * (Math.PI * 0.5);
  return {
    r: v >= 1 ? 0 : ENV_MAX_R * Math.cos(a),
    y: THROAT_OFFSET + eqY + (ENV_HEIGHT - eqY) * Math.sin(a),
  };
}

/**
 * Procedural scalloped-gore teardrop envelope geometry.
 * Origin sits at the burner-frame pivot; throat opens at y = THROAT_OFFSET, crown peaks at y = THROAT_OFFSET + ENV_HEIGHT.
 */
function buildEnvelopeGeometry(THREE, goreCount, heightSegs) {
  const radialSegs = goreCount * 2; // 2 segments per gore: recessed load-tape seam + billowed gore center
  const cols = radialSegs + 1;
  const rows = heightSegs + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint16Array(radialSegs * heightSegs * 6);

  let p = 0;
  let u = 0;
  for (let iy = 0; iy < rows; iy++) {
    const v = iy / heightSegs;
    const { r: baseR, y } = envelopeContour(v);
    const puffProfile = Math.sin(v * Math.PI);
    const crownTaper = v > 0.94 ? (1 - v) / 0.06 : 1;
    for (let ix = 0; ix < cols; ix++) {
      const frac = ix / radialSegs;
      const theta = frac * Math.PI * 2;
      // Odd columns billow outward between recessed vertical load-tape seams (even columns).
      const isGoreMid = (ix % 2) === 1;
      const r = baseR * (1 + (isGoreMid ? 0.036 * puffProfile * crownTaper : 0));
      positions[p++] = Math.cos(theta) * r;
      positions[p++] = y;
      positions[p++] = Math.sin(theta) * r;
      uvs[u++] = frac;
      uvs[u++] = v;
    }
  }

  let k = 0;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Outward CCW winding (x = cos theta, z = sin theta sweeps CW from +Y).
      indices[k++] = a;
      indices[k++] = d;
      indices[k++] = b;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  // Set exact upward normals at the closed crown apex and weld radial seam normals.
  const nArr = geo.attributes.normal.array;
  const topStart = heightSegs * cols;
  for (let ix = 0; ix < cols; ix++) {
    const t = (topStart + ix) * 3;
    nArr[t] = 0; nArr[t + 1] = 1; nArr[t + 2] = 0;
  }
  for (let iy = 0; iy < heightSegs; iy++) {
    const i0 = (iy * cols) * 3;
    const i1 = (iy * cols + radialSegs) * 3;
    const nx = nArr[i0] + nArr[i1];
    const ny = nArr[i0 + 1] + nArr[i1 + 1];
    const nz = nArr[i0 + 2] + nArr[i1 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nArr[i0] = nArr[i1] = nx / len;
    nArr[i0 + 1] = nArr[i1 + 1] = ny / len;
    nArr[i0 + 2] = nArr[i1 + 2] = nz / len;
  }
  geo.attributes.normal.needsUpdate = true;
  return geo;
}

/** Tiny builder for merged colored solid parts (boxes, tapered frustums, angled rods). */
function createPartBuilder(THREE) {
  const pos = [];
  const norm = [];
  const col = [];
  const c = new THREE.Color();

  function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, hex) {
    c.setHex(hex);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = dx - ax, vy = dy - ay, vz = dz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const pts = [
      [ax, ay, az], [bx, by, bz], [cx, cy, cz],
      [ax, ay, az], [cx, cy, cz], [dx, dy, dz],
    ];
    for (const [px, py, pz] of pts) {
      pos.push(px, py, pz);
      norm.push(nx, ny, nz);
      col.push(c.r, c.g, c.b);
    }
  }

  function addFrustum(y0, y1, rx0, rz0, rx1, rz1, hex, capTop = true, capBot = true) {
    // 4 outward-facing side walls (CCW seen from outside)
    pushQuad(-rx0, y0, rz0, rx0, y0, rz0, rx1, y1, rz1, -rx1, y1, rz1, hex);
    pushQuad(rx0, y0, rz0, rx0, y0, -rz0, rx1, y1, -rz1, rx1, y1, rz1, hex);
    pushQuad(rx0, y0, -rz0, -rx0, y0, -rz0, -rx1, y1, -rz1, rx1, y1, -rz1, hex);
    pushQuad(-rx0, y0, -rz0, -rx0, y0, rz0, -rx1, y1, rz1, -rx1, y1, -rz1, hex);
    if (capTop) pushQuad(-rx1, y1, rz1, rx1, y1, rz1, rx1, y1, -rz1, -rx1, y1, -rz1, hex);
    if (capBot) pushQuad(-rx0, y0, -rz0, rx0, y0, -rz0, rx0, y0, rz0, -rx0, y0, rz0, hex);
  }

  function addBox(cx, cy, cz, sx, sy, sz, hex) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz;
    pushQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, hex);
    pushQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, hex);
    pushQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, hex);
    pushQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, hex);
    pushQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, hex);
    pushQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, hex);
  }

  function addRod(ax, ay, az, bx, by, bz, radius, hex) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    const tx = dx / len, ty = dy / len, tz = dz / len;
    // Pick an arbitrary non-parallel vector for cross basis
    const refX = Math.abs(ty) < 0.9 ? 0 : 1;
    const refY = Math.abs(ty) < 0.9 ? 1 : 0;
    let ux = ty * 0 - tz * refY;
    let uy = tz * refX - tx * 0;
    let uz = tx * refY - ty * refX;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux = (ux / uLen) * radius; uy = (uy / uLen) * radius; uz = (uz / uLen) * radius;
    const vx = (ty * uz - tz * uy);
    const vy = (tz * ux - tx * uz);
    const vz = (tx * uy - ty * ux);

    // 4-sided prism around segment a->b
    const ringA = [
      [ax + ux, ay + uy, az + uz],
      [ax + vx, ay + vy, az + vz],
      [ax - ux, ay - uy, az - uz],
      [ax - vx, ay - vy, az - vz],
    ];
    const ringB = [
      [bx + ux, by + uy, bz + uz],
      [bx + vx, by + vy, bz + vz],
      [bx - ux, by - uy, bz - uz],
      [bx - vx, by - vy, bz - vz],
    ];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const p0 = ringA[i], p1 = ringA[j], p2 = ringB[j], p3 = ringB[i];
      pushQuad(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2], hex);
    }
  }

  function build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute('aPartColor', new THREE.Float32BufferAttribute(col, 3));
    return geo;
  }

  return { addFrustum, addBox, addRod, build };
}

/** Wicker gondola + padded bolster rim + 4 burner frame uprights + burner coil block. Base at y = 0. */
function buildBasketGeometry(THREE) {
  const b = createPartBuilder(THREE);
  // Bottom timber skid runners
  b.addBox(-0.56, 0.04, 0, 0.14, 0.08, 1.32, 0x3b2819);
  b.addBox(0.56, 0.04, 0, 0.14, 0.08, 1.32, 0x3b2819);
  // Tapered woven wicker hull (warm rattan tone)
  b.addFrustum(0.08, 1.18, 0.74, 0.62, 0.88, 0.74, 0x9b6b3e, false, true);
  // Recessed dark interior floor so top view reads hollow
  b.addBox(0, 0.24, 0, 1.44, 0.08, 1.20, 0x261a11);
  // Dark suede padded bolster along basket top rim
  b.addBox(0, 1.24, 0.72, 1.84, 0.16, 0.14, 0x3e2518);
  b.addBox(0, 1.24, -0.72, 1.84, 0.16, 0.14, 0x3e2518);
  b.addBox(-0.86, 1.24, 0, 0.14, 0.16, 1.34, 0x3e2518);
  b.addBox(0.86, 1.24, 0, 0.14, 0.16, 1.34, 0x3e2518);
  // 4 steel upright poles tapering cleanly to the overhead burner frame at PIVOT_Y (2.50 m)
  const corners = [
    [-0.78, -0.64, -0.44, -0.44],
    [0.78, -0.64, 0.44, -0.44],
    [0.78, 0.64, 0.44, 0.44],
    [-0.78, 0.64, -0.44, 0.44],
  ];
  for (const [bx, bz, tx, tz] of corners) {
    b.addRod(bx, 1.24, bz, tx, PIVOT_Y, tz, 0.042, 0x5c626e);
  }
  // Overhead steel burner frame square + twin propane burner coils
  b.addBox(0, PIVOT_Y, 0.44, 0.96, 0.07, 0.07, 0x626874);
  b.addBox(0, PIVOT_Y, -0.44, 0.96, 0.07, 0.07, 0x626874);
  b.addBox(-0.44, PIVOT_Y, 0, 0.07, 0.07, 0.88, 0x626874);
  b.addBox(0.44, PIVOT_Y, 0, 0.07, 0.07, 0.88, 0x626874);
  b.addBox(-0.18, PIVOT_Y + 0.05, 0, 0.24, 0.20, 0.26, 0x3a3f4a);
  b.addBox(0.18, PIVOT_Y + 0.05, 0, 0.24, 0.20, 0.26, 0x3a3f4a);
  return b.build();
}

/** 8 taut flying cables fanning from the 4 burner-frame corners (y=0) up to the circular throat ring (y=THROAT_OFFSET). */
function buildRopesGeometry(THREE) {
  const b = createPartBuilder(THREE);
  const frameCorners = [
    [0.44, 0.44],   // Q1
    [-0.44, 0.44],  // Q2
    [-0.44, -0.44], // Q3
    [0.44, -0.44],  // Q4
  ];
  const throatR = ENV_THROAT_R * 0.98;
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const tx = Math.cos(a) * throatR;
    const tz = Math.sin(a) * throatR;
    const cornerIdx = Math.floor(i / 2);
    const [fx, fz] = frameCorners[cornerIdx];
    b.addRod(fx, 0, fz, tx, THROAT_OFFSET + 0.06, tz, 0.036, 0xbca684);
  }
  return b.build();
}

/** Teardrop propane burner flame jet rising from burner coils (y=0.14) into the open throat (y=2.65). */
function buildFlameGeometry(THREE) {
  const radial = 8;
  const rings = 6;
  const cols = radial + 1;
  const rows = rings + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices = new Uint16Array(radial * rings * 6);

  let p = 0;
  let u = 0;
  for (let iy = 0; iy < rows; iy++) {
    const v = iy / rings;
    // Bulges near bottom-third, tapers to a flame tip
    const r = Math.max(0.015, 0.52 * Math.sin(Math.pow(v, 0.62) * Math.PI));
    const y = 0.14 + v * 2.55;
    for (let ix = 0; ix < cols; ix++) {
      const frac = ix / radial;
      const theta = frac * Math.PI * 2;
      positions[p++] = Math.cos(theta) * r;
      positions[p++] = y;
      positions[p++] = Math.sin(theta) * r;
      uvs[u++] = frac;
      uvs[u++] = v;
    }
  }

  let k = 0;
  for (let iy = 0; iy < rings; iy++) {
    for (let ix = 0; ix < radial; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[k++] = a; indices[k++] = d; indices[k++] = b;
      indices[k++] = a; indices[k++] = c; indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/** Unit quad [-1..1] for camera-aligned burner glow halos. */
function buildHaloGeometry(THREE) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -1, -1, 0,  1, -1, 0,  1, 1, 0,
    -1, -1, 0,  1, 1, 0,  -1, 1, 0,
  ], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ], 2));
  return geo;
}

/** Flat radial XZ disc for warm flickering grass pools under ground-inflating balloons. */
function buildGroundPoolGeometry(THREE) {
  const segs = 20;
  const positions = new Float32Array((segs + 1) * 3);
  const uvs = new Float32Array((segs + 1) * 2);
  const indices = new Uint16Array(segs * 3);
  positions[0] = 0; positions[1] = 0; positions[2] = 0;
  uvs[0] = 0.5; uvs[1] = 0.5;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    positions[(i + 1) * 3] = c * POOL_RADIUS;
    positions[(i + 1) * 3 + 1] = 0;
    positions[(i + 1) * 3 + 2] = s * POOL_RADIUS;
    uvs[(i + 1) * 2] = 0.5 + c * 0.5;
    uvs[(i + 1) * 2 + 1] = 0.5 + s * 0.5;
    indices[i * 3] = 0;
    indices[i * 3 + 1] = ((i + 1) % segs) + 1;
    indices[i * 3 + 2] = i + 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * Curved spherical sky strip spanning the low eastern horizon (+X, azimuth ±95°, elevation -4°..+22°).
 * Rendered at the far plane with additive blending & depth test (LessEqualDepth) so terrain ridges,
 * trees, and balloons cleanly silhouette in front of the warm dawn band with zero full-sky recolour.
 */
function buildEastHorizonGeometry(THREE) {
  const azSegs = 24;
  const elSegs = 6;
  const cols = azSegs + 1;
  const rows = elSegs + 1;
  const positions = new Float32Array(cols * rows * 3);
  const indices = new Uint16Array(azSegs * elSegs * 6);

  const azMin = -95 * (Math.PI / 180);
  const azMax = 95 * (Math.PI / 180);
  const elMin = -4 * (Math.PI / 180);
  const elMax = 22 * (Math.PI / 180);

  let p = 0;
  for (let j = 0; j < rows; j++) {
    const el = elMin + (j / elSegs) * (elMax - elMin);
    const cosEl = Math.cos(el);
    const sinEl = Math.sin(el);
    for (let i = 0; i < cols; i++) {
      const az = azMin + (i / azSegs) * (azMax - azMin);
      // Local UNR frame: +X = East, +Y = Up, -Z = North
      positions[p++] = Math.cos(az) * cosEl;
      positions[p++] = sinEl;
      positions[p++] = -Math.sin(az) * cosEl;
    }
  }

  let k = 0;
  for (let j = 0; j < elSegs; j++) {
    for (let i = 0; i < azSegs; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      // Inward-facing (visible from inside sphere with FrontSide, no BackSide flip needed)
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

// ---------- Custom lightweight GLSL shaders (zero textures, zero point lights) ----------

const ENVELOPE_VS = /* glsl */ `
uniform float uTime;
uniform float uGoreCount;

attribute vec3 aColorA;
attribute vec3 aColorB;
attribute vec3 aColorC;
attribute float aPattern;
attribute float aGlow;
attribute float aInflate;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vColorA;
varying vec3 vColorB;
varying vec3 vColorC;
varying float vPattern;
varying float vGlow;
varying float vInflate;

void main() {
  vUv = uv;
  vColorA = aColorA;
  vColorB = aColorB;
  vColorC = aColorC;
  vPattern = aPattern;
  vGlow = aGlow;
  vInflate = aInflate;

  vec3 pos = position;
  float deflate = max(0.0, 1.0 - aInflate);
  if (deflate > 0.005) {
    // Organic slack fabric billow and slight gravity droop toward +Z for partly-inflated ground envelopes.
    float midMask = sin(uv.y * 3.14159265);
    float billow = sin(uv.x * uGoreCount * 6.2831853 + uv.y * 13.0 + uTime * 1.15) * 0.11 * deflate * midMask;
    float droop = 0.12 * deflate * smoothstep(0.35, 0.95, uv.y);
    pos.xz *= 1.0 + billow;
    pos.z += droop * 1.5;
  }

  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING
    instMat = instanceMatrix;
  #endif

  vec4 worldPos = modelMatrix * instMat * vec4(pos, 1.0);
  vWorldPos = worldPos.xyz;

  mat3 normMat = mat3(modelMatrix) * mat3(instMat);
  vWorldNormal = normalize(normMat * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ENVELOPE_FS = /* glsl */ `
uniform float uGoreCount;
uniform vec3 uSunDir;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vColorA;
varying vec3 vColorB;
varying vec3 vColorC;
varying float vPattern;
varying float vGlow;
varying float vInflate;

vec3 pickPatternColor(float pat, vec2 uv, vec3 cA, vec3 cB, vec3 cC) {
  float g = floor(uv.x * uGoreCount);
  float gx = fract(uv.x * uGoreCount);
  float v = uv.y;

  // 0: Classic vertical alternating stripes with crisp crown & skirt trim
  if (pat < 0.5) {
    float m = mod(g, 3.0);
    vec3 stripe = m < 0.5 ? cA : (m < 1.5 ? cB : cC);
    float skirtBand = smoothstep(0.06, 0.08, v) * (1.0 - smoothstep(0.14, 0.16, v));
    float crownCap = smoothstep(0.87, 0.90, v);
    vec3 col = mix(stripe, cB, skirtBand * 0.85);
    return mix(col, cA, crownCap * 0.9);
  }
  // 1: Bold chevron / zigzag bands across gores
  if (pat < 1.5) {
    float zig = abs(gx - 0.5) * 0.18;
    float w = v + zig;
    vec3 col = cA;
    if (w > 0.24 && w < 0.44) col = cB;
    else if (w >= 0.44 && w < 0.58) col = cC;
    else if (w >= 0.58 && w < 0.76) col = cB;
    if (v < 0.09) col = cC;
    return col;
  }
  // 2: Wide equatorial sash + contrasting vertical upper/lower gores
  if (pat < 2.5) {
    vec3 vert = mod(g, 2.0) < 0.5 ? cA : cC;
    float sash = smoothstep(0.36, 0.39, v) * (1.0 - smoothstep(0.64, 0.67, v));
    float trim = (smoothstep(0.33, 0.36, v) * (1.0 - smoothstep(0.37, 0.39, v)))
               + (smoothstep(0.64, 0.66, v) * (1.0 - smoothstep(0.68, 0.71, v)));
    vec3 col = mix(vert, cB, sash);
    return mix(col, cC, clamp(trim, 0.0, 1.0));
  }
  // 3: Sweeping diagonal spiral gores
  if (pat < 3.5) {
    float spiral = floor(mod(uv.x * uGoreCount + v * 5.0, 3.0));
    vec3 col = spiral < 0.5 ? cA : (spiral < 1.5 ? cB : cC);
    return mix(col, cA, smoothstep(0.89, 0.93, v));
  }
  // 4: Harlequin / checkerboard ripstop panels
  if (pat < 4.5) {
    float row = floor(v * 7.0);
    float chk = mod(g + row, 2.0);
    vec3 col = chk < 0.5 ? cA : cB;
    float equator = smoothstep(0.45, 0.48, v) * (1.0 - smoothstep(0.56, 0.59, v));
    return mix(col, cC, equator * 0.85);
  }
  // 5: Sunburst scalloped lower skirt + contrasting upper crown
  float wave = 0.46 + 0.09 * sin(uv.x * uGoreCount * 3.14159265);
  float topMask = smoothstep(wave - 0.03, wave + 0.03, v);
  vec3 lower = mod(g, 2.0) < 0.5 ? cA : cB;
  vec3 upper = mod(g, 2.0) < 0.5 ? cC : cA;
  vec3 col = mix(lower, upper, topMask);
  float ribAccent = smoothstep(0.0, 0.14, v) * (1.0 - smoothstep(0.14, 0.22, v));
  return mix(col, cB, ribAccent * 0.65);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

  vec3 fabric = pickPatternColor(vPattern, vUv, vColorA, vColorB, vColorC);
  vec3 richFabric = pow(max(fabric, vec3(0.001)), vec3(1.20));

  // Strong sculpted vertical load tapes, plump curved gore pillows, circumferential panels, and fabric folds.
  float goreSin = abs(sin(vUv.x * uGoreCount * 3.14159265));
  float loadTape = 0.36 + 0.64 * smoothstep(0.015, 0.18, goreSin);
  float pillow = 0.74 + 0.30 * pow(goreSin, 0.65);
  float horizSin = abs(sin(vUv.y * 8.0 * 3.14159265));
  float horizSeam = 0.76 + 0.24 * smoothstep(0.015, 0.14, horizSin);
  float deflate = max(0.0, 1.0 - vInflate);
  float foldWave = sin(vUv.x * uGoreCount * 6.2831853 + vUv.y * 17.0 + sin(vUv.x * 16.0) * 1.4);
  float foldShade = 1.0 - (0.08 + 0.28 * deflate) * (0.5 + 0.5 * foldWave) * (1.0 - 0.35 * vUv.y);
  float seamMask = loadTape * horizSeam * pillow * foldShade;

  // Deep predawn ambient twilight shading on upper crown and shaded side (no pastel washout).
  float upFrac = N.y * 0.5 + 0.5;
  vec3 skyAmb = mix(vec3(0.032, 0.035, 0.062), vec3(0.082, 0.102, 0.185), upFrac);
  float sunWrap = max(0.0, dot(N, normalize(uSunDir)) * 0.55 + 0.45);
  vec3 dawnRim = vec3(0.82, 0.34, 0.13) * pow(sunWrap, 3.0) * 0.16;
  float fresnel = pow(1.0 - ndv, 3.0);
  vec3 twilightEdge = vec3(0.14, 0.20, 0.40) * fresnel * 0.065;

  // Warm internal propane-burner transmission concentrated strongly in the lower fabric & throat,
  // darkening cleanly up into deep twilight-shaded nylon across the shoulders and crown.
  float v = vUv.y;
  float throatHot = exp(-v * 11.0);
  float lowerBelly = exp(-v * 3.85) * (0.38 + 0.62 * smoothstep(0.0, 0.10, v));
  float midFade = exp(-v * 2.05) * 0.22;
  float crownFill = 0.04 * (1.0 - 0.55 * v);
  // Real backlit nylon: brightest straight through center, deeper/richer around curved limb.
  float thickness = 0.38 + 0.72 * pow(ndv, 0.90);

  vec3 burnerColor = mix(vec3(1.0, 0.40, 0.06), vec3(1.0, 0.76, 0.30), throatHot);
  vec3 transmitted = richFabric * burnerColor * (lowerBelly * 2.20 + midFade + crownFill) * thickness * seamMask * vGlow;
  vec3 throatIncand = vec3(1.0, 0.62, 0.16) * throatHot * 0.72 * seamMask * vGlow;

  // Looking up into the open mouth reveals the bright backlit inner nylon wall.
  if (!gl_FrontFacing) {
    transmitted *= 1.55;
    throatIncand *= 1.85;
  }

  vec3 color = richFabric * (skyAmb + dawnRim) * seamMask + transmitted + throatIncand + twilightEdge;

  // Minimal far-depth atmospheric veil so colors stay deeply saturated against the dark sky.
  float camDist = length(cameraPosition - vWorldPos);
  float haze = smoothstep(180.0, 720.0, camDist) * 0.07;
  color = mix(color, vec3(0.14, 0.11, 0.18), haze);

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const RIG_VS = /* glsl */ `
attribute vec3 aPartColor;
attribute float aGlow;

varying vec3 vColor;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vLocalY;
varying float vGlow;

void main() {
  vColor = aPartColor;
  vLocalY = position.y;
  vGlow = aGlow;

  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING
    instMat = instanceMatrix;
  #endif

  vec4 worldPos = modelMatrix * instMat * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * mat3(instMat) * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const RIG_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform float uSpillTopY;

varying vec3 vColor;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vLocalY;
varying float vGlow;

void main() {
  vec3 N = normalize(vWorldNormal);
  float hemi = N.y * 0.5 + 0.5;
  vec3 amb = mix(vec3(0.08, 0.07, 0.09), vec3(0.16, 0.18, 0.28), hemi);
  float sun = max(0.0, dot(N, normalize(uSunDir)));
  // Warm downward burner spill illuminates basket bolster, upright frame, and flying cables.
  float nearBurner = smoothstep(0.25, uSpillTopY, vLocalY);
  float upLight = max(0.25, N.y * 0.6 + 0.4);
  vec3 burnerSpill = vec3(1.0, 0.62, 0.22) * (0.28 + 0.95 * nearBurner) * upLight * vGlow;

  vec3 col = vColor * (amb + vec3(0.85, 0.45, 0.22) * sun * 0.24 + burnerSpill);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const FLAME_VS = /* glsl */ `
uniform float uTime;
attribute float aGlow;
attribute float aSeed;

varying vec2 vUv;
varying float vGlow;

void main() {
  vUv = uv;
  vGlow = aGlow;

  // Dynamic propane flame jet height & gentle high-frequency turbulence
  float flameH = 0.26 + 0.92 * clamp(aGlow, 0.0, 1.35);
  float flameW = 0.52 + 0.58 * clamp(aGlow, 0.0, 1.35);
  float flutter = sin(uTime * 21.0 + aSeed * 13.0 + uv.y * 5.0) * 0.06 * uv.y;

  vec3 p = position;
  p.x = p.x * flameW + flutter;
  p.z = p.z * flameW + cos(uTime * 17.0 + aSeed * 9.0 + uv.y * 4.0) * 0.05 * uv.y;
  p.y *= flameH;

  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING
    instMat = instanceMatrix;
  #endif

  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instMat * vec4(p, 1.0);
}
`;

const FLAME_FS = /* glsl */ `
varying vec2 vUv;
varying float vGlow;

void main() {
  float v = vUv.y;
  float core = (1.0 - smoothstep(0.08, 0.72, v)) * (0.5 + 0.5 * smoothstep(0.0, 0.18, v));
  float tip = 1.0 - smoothstep(0.55, 1.0, v);
  vec3 col = mix(vec3(1.0, 0.48, 0.09), vec3(1.0, 0.95, 0.74), core);
  float alpha = clamp((0.38 + 0.62 * clamp(vGlow, 0.0, 1.35)) * tip, 0.0, 1.0);
  gl_FragColor = vec4(col * (1.2 + 0.9 * core), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const HALO_VS = /* glsl */ `
attribute float aGlow;
attribute float aScale;

varying vec2 vUv;
varying float vGlow;

void main() {
  vUv = uv;
  vGlow = aGlow;

  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING
    instMat = instanceMatrix;
  #endif

  // Compact billboard shimmer hugging the open burner mouth (never a huge circular disc).
  vec4 mvCenter = viewMatrix * modelMatrix * instMat * vec4(0.0, 0.0, 0.0, 1.0);
  float r = ${HALO_RADIUS.toFixed(2)} * aScale * (0.65 + 0.35 * clamp(aGlow, 0.0, 1.25));
  mvCenter.xy += position.xy * r;
  gl_Position = projectionMatrix * mvCenter;
}
`;

const HALO_FS = /* glsl */ `
varying vec2 vUv;
varying float vGlow;

void main() {
  vec2 d = vUv * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float falloff = exp(-r2 * 10.5) * (1.0 - smoothstep(0.32, 1.0, r2));
  vec3 col = mix(vec3(1.0, 0.44, 0.09), vec3(1.0, 0.82, 0.44), exp(-r2 * 14.0));
  float alpha = falloff * (0.02 + 0.14 * clamp(vGlow, 0.0, 1.25));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const POOL_VS = /* glsl */ `
attribute float aGlow;

varying vec2 vUv;
varying float vGlow;

void main() {
  vUv = uv;
  vGlow = aGlow;

  mat4 instMat = mat4(1.0);
  #ifdef USE_INSTANCING
    instMat = instanceMatrix;
  #endif

  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instMat * vec4(position, 1.0);
}
`;

const POOL_FS = /* glsl */ `
varying vec2 vUv;
varying float vGlow;

void main() {
  vec2 d = vUv * 2.0 - 1.0;
  float r2 = dot(d, d);
  if (r2 > 1.0) discard;
  float falloff = exp(-r2 * 5.6) * (1.0 - smoothstep(0.38, 1.0, r2));
  vec3 col = mix(vec3(0.95, 0.36, 0.06), vec3(1.0, 0.66, 0.22), exp(-r2 * 8.5));
  float alpha = falloff * (0.04 + 0.15 * clamp(vGlow, 0.0, 1.25));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Warm low eastern horizon sky band (stage-only, rendered at far plane behind terrain, trees, and balloons).
const EAST_HORIZON_VS = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  // Camera-centered directional strip at far plane (depth = 1.0); passes LessEqualDepth only on sky pixels.
  vec3 viewPos = mat3(viewMatrix) * (position * 20.0);
  vec4 clip = projectionMatrix * vec4(viewPos, 1.0);
  gl_Position = clip.xyww;
}
`;

const EAST_HORIZON_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform float uExposure;
uniform float uDawnStrength;

varying vec3 vDir;

void main() {
  vec3 dir = normalize(vDir);
  float y = dir.y;
  if (y < -0.04 || y > 0.175) discard;

  // Strictly eastern (+X) azimuth alignment centered on the rising September sun.
  vec2 dirXZ = dir.xz;
  float dirLen = length(dirXZ);
  if (dirLen < 1e-4) discard;
  vec2 sunXZ = normalize(vec2(max(uSunDir.x, 0.25), uSunDir.z));
  float azDot = dot(dirXZ / dirLen, sunXZ);
  if (azDot <= 0.02) discard;

  float broadAz = pow(azDot, 2.2) * smoothstep(0.02, 0.30, azDot);
  float coreAz = pow(azDot, 6.0);

  // Tight vertical confinement below the rising balloon crowns (peaking ~0..2.5 deg, gone by ~8.5 deg).
  float belowFade = smoothstep(-0.024, 0.008, y);
  float topCut = 1.0 - smoothstep(0.085, 0.148, y);
  float aboveY = max(y - 0.008, 0.0);
  float lowCore = belowFade * exp(-aboveY * 32.0) * topCut;
  float midBand = belowFade * exp(-aboveY * 15.5) * topCut;

  float coreW = lowCore * (0.52 * broadAz + 0.68 * coreAz);
  float midW = midBand * broadAz;
  float mask = clamp((coreW * 0.72 + midW * 0.42) * uDawnStrength, 0.0, 1.0);
  if (mask < 0.002) discard;

  float coreFrac = clamp(coreW / max(coreW + midW * 0.85, 1e-4), 0.0, 1.0);
  // Warm golden-apricot core at the low eastern rim melting softly into rose-amber below the dark upper sky.
  vec3 col = mix(vec3(0.46, 0.17, 0.085), vec3(1.02, 0.48, 0.14), coreFrac);
  // Normalize against renderer exposure so the low horizon stays luminous and controlled across the dawn window.
  col /= max(uExposure, 0.65);

  gl_FragColor = vec4(col, mask);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------- Burner flicker & motion math ----------

/** Smooth, rhythmic burner glow pulse (contrasts blazing burner bursts against moody smoldering silhouettes). */
function computeBurnerGlow(spec, elapsed, index) {
  const cyc = ((elapsed / spec.burnPeriod) + spec.burnPhase) % 1;
  const duty = spec.burnDuty;
  let burst = 0;
  if (cyc < 0.08) {
    // Rapid propane ignition whoosh
    const u = cyc / 0.08;
    burst = u * u * (3 - 2 * u);
  } else if (cyc < duty) {
    // Active burn plateau with organic turbulent flicker
    const fl = Math.sin(elapsed * 16.7 + index * 2.9) * 0.09
      + Math.sin(elapsed * 28.3 + index * 5.3) * 0.05;
    burst = 0.94 + fl;
  } else if (cyc < duty + 0.20) {
    // Lingering warm-air radiance after burner shutoff
    const u = (cyc - duty) / 0.20;
    burst = (1 - u) * (1 - u);
  }
  const baseFloor = spec.kind === 'ground' ? 0.22 : 0.16;
  const peakBoost = spec.kind === 'ground' ? 0.96 : 1.02;
  return baseFloor + peakBoost * Math.max(0, burst);
}

/**
 * Create the procedural Dawn Patrol balloon scene at Rancho San Rafael Regional Park.
 * @param {object} engine Game engine exposing `scene` (or `ctx.scene`), `ctx.THREE`, `ctx.heightAt`.
 * @param {{x: number, z: number}} park Park marker world coordinates `{ x, z }`.
 * @param {{east?: boolean}} [options] Set `east: true` for the desktop eastern staging + low eastern horizon band.
 * @returns {{ update(dt: number): void, dispose(): void }}
 */
export function createBalloons(engine, park, options = {}) {
  const THREE = engine?.ctx?.THREE;
  const scene = engine?.scene || engine?.ctx?.scene;
  if (!THREE || !scene) throw new Error('balloons: engine requires ctx.THREE and scene');
  if (!park || !Number.isFinite(park.x) || !Number.isFinite(park.z)) {
    throw new Error('balloons: park requires finite { x, z }');
  }

  const east = options?.east !== undefined ? Boolean(options.east) : (engine?.camera?.aspect >= 1);
  const heightAt = typeof engine.ctx?.heightAt === 'function' ? engine.ctx.heightAt : () => 0;
  const quality = engine.ctx?.quality || engine.quality || 'high';
  const isLow = quality === 'low';
  const goreCount = isLow ? 12 : 16;
  const heightSegs = isLow ? 12 : 18;

  const specs = east ? EAST_BALLOON_SPECS : BALLOON_SPECS;
  const count = specs.length;
  const groundIndices = [];
  for (let i = 0; i < count; i++) if (specs[i].kind === 'ground') groundIndices.push(i);
  const groundCount = groundIndices.length;

  // Group anchored at park (x, 0, z) so local instance positions have crisp float32 precision.
  const group = new THREE.Group();
  group.name = GROUP_NAME;
  group.userData.east = east;
  group.position.set(park.x, 0, park.z);

  // Sample ground terrain heights & normals once at creation (terrain is static).
  const groundHeights = new Float32Array(count);
  const poolNormals = [];
  for (let i = 0; i < count; i++) {
    const wx = park.x + specs[i].dx;
    const wz = park.z + specs[i].dz;
    groundHeights[i] = heightAt(wx, wz);
  }
  for (let g = 0; g < groundCount; g++) {
    const s = specs[groundIndices[g]];
    const wx = park.x + s.dx;
    const wz = park.z + s.dz;
    const e = 3;
    const nx = heightAt(wx - e, wz) - heightAt(wx + e, wz);
    const nz = heightAt(wx, wz - e) - heightAt(wx, wz + e);
    poolNormals.push(new THREE.Vector3(nx, 2 * e, nz).normalize());
  }

  // ---- Allocate geometries, per-instance attributes, materials, and InstancedMeshes ONCE ----
  const geometries = [];
  const materials = [];

  const envGeo = buildEnvelopeGeometry(THREE, goreCount, heightSegs);
  const basketGeo = buildBasketGeometry(THREE);
  const ropesGeo = buildRopesGeometry(THREE);
  const flameGeo = buildFlameGeometry(THREE);
  const haloGeo = buildHaloGeometry(THREE);
  const poolGeo = buildGroundPoolGeometry(THREE);
  geometries.push(envGeo, basketGeo, ropesGeo, flameGeo, haloGeo, poolGeo);

  // Static per-instance colorway, pattern, inflation, scale, and seed attributes
  const colorA = new Float32Array(count * 3);
  const colorB = new Float32Array(count * 3);
  const colorC = new Float32Array(count * 3);
  const patterns = new Float32Array(count);
  const inflates = new Float32Array(count);
  const seeds = new Float32Array(count);
  const scales = new Float32Array(count);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const s = specs[i];
    tmpColor.setHex(s.colors[0]);
    colorA[i * 3] = tmpColor.r; colorA[i * 3 + 1] = tmpColor.g; colorA[i * 3 + 2] = tmpColor.b;
    tmpColor.setHex(s.colors[1]);
    colorB[i * 3] = tmpColor.r; colorB[i * 3 + 1] = tmpColor.g; colorB[i * 3 + 2] = tmpColor.b;
    tmpColor.setHex(s.colors[2]);
    colorC[i * 3] = tmpColor.r; colorC[i * 3 + 1] = tmpColor.g; colorC[i * 3 + 2] = tmpColor.b;
    patterns[i] = s.pattern;
    inflates[i] = s.inflate ?? 1.0;
    seeds[i] = s.phase;
    scales[i] = s.scale;
  }

  // Shared live burner glow & inflation attributes (updated in-place, zero per-frame allocations)
  const glowArr = new Float32Array(count);
  const glowAttr = new THREE.InstancedBufferAttribute(glowArr, 1);
  glowAttr.setUsage(THREE.DynamicDrawUsage);

  const inflateAttr = new THREE.InstancedBufferAttribute(inflates, 1);
  inflateAttr.setUsage(THREE.DynamicDrawUsage);

  const poolGlowArr = new Float32Array(groundCount);
  const poolGlowAttr = new THREE.InstancedBufferAttribute(poolGlowArr, 1);
  poolGlowAttr.setUsage(THREE.DynamicDrawUsage);

  envGeo.setAttribute('aColorA', new THREE.InstancedBufferAttribute(colorA, 3));
  envGeo.setAttribute('aColorB', new THREE.InstancedBufferAttribute(colorB, 3));
  envGeo.setAttribute('aColorC', new THREE.InstancedBufferAttribute(colorC, 3));
  envGeo.setAttribute('aPattern', new THREE.InstancedBufferAttribute(patterns, 1));
  envGeo.setAttribute('aInflate', inflateAttr);
  envGeo.setAttribute('aGlow', glowAttr);

  basketGeo.setAttribute('aGlow', glowAttr);
  ropesGeo.setAttribute('aGlow', glowAttr);

  flameGeo.setAttribute('aGlow', glowAttr);
  flameGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));

  haloGeo.setAttribute('aGlow', glowAttr);
  haloGeo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1));

  poolGeo.setAttribute('aGlow', poolGlowAttr);

  // Shared uniforms
  const uTime = { value: 0 };
  const uSunDir = { value: new THREE.Vector3(0.95, 0.04, 0.28).normalize() };
  const uExposure = { value: 1.0 };
  const uDawnStrength = { value: 1.0 };

  const envMat = new THREE.ShaderMaterial({
    vertexShader: ENVELOPE_VS,
    fragmentShader: ENVELOPE_FS,
    uniforms: { uTime, uGoreCount: { value: goreCount }, uSunDir },
    side: THREE.DoubleSide,
    toneMapped: true,
    fog: false,
  });

  const basketMat = new THREE.ShaderMaterial({
    vertexShader: RIG_VS,
    fragmentShader: RIG_FS,
    uniforms: { uSunDir, uSpillTopY: { value: PIVOT_Y } },
    toneMapped: true,
    fog: false,
  });

  const ropesMat = new THREE.ShaderMaterial({
    vertexShader: RIG_VS,
    fragmentShader: RIG_FS,
    uniforms: { uSunDir, uSpillTopY: { value: THROAT_OFFSET } },
    toneMapped: true,
    fog: false,
  });

  const flameMat = new THREE.ShaderMaterial({
    vertexShader: FLAME_VS,
    fragmentShader: FLAME_FS,
    uniforms: { uTime },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: true,
    fog: false,
  });

  const haloMat = new THREE.ShaderMaterial({
    vertexShader: HALO_VS,
    fragmentShader: HALO_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: true,
    fog: false,
  });

  const poolMat = new THREE.ShaderMaterial({
    vertexShader: POOL_VS,
    fragmentShader: POOL_FS,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    toneMapped: true,
    fog: false,
  });

  materials.push(envMat, basketMat, ropesMat, flameMat, haloMat, poolMat);

  const envMesh = new THREE.InstancedMesh(envGeo, envMat, count);
  const basketMesh = new THREE.InstancedMesh(basketGeo, basketMat, count);
  const ropesMesh = new THREE.InstancedMesh(ropesGeo, ropesMat, count);
  const flameMesh = new THREE.InstancedMesh(flameGeo, flameMat, count);
  const haloMesh = new THREE.InstancedMesh(haloGeo, haloMat, count);
  const poolMesh = new THREE.InstancedMesh(poolGeo, poolMat, groundCount);

  envMesh.name = 'balloons:envelopes';
  basketMesh.name = 'balloons:gondolas';
  ropesMesh.name = 'balloons:ropes';
  flameMesh.name = 'balloons:flames';
  haloMesh.name = 'balloons:halos';
  poolMesh.name = 'balloons:ground-pools';

  haloMesh.renderOrder = 2;
  flameMesh.renderOrder = 3;
  poolMesh.renderOrder = 1;

  const meshes = [envMesh, basketMesh, ropesMesh, flameMesh, haloMesh, poolMesh];
  if (east) {
    const horizonGeo = buildEastHorizonGeometry(THREE);
    const horizonMat = new THREE.ShaderMaterial({
      vertexShader: EAST_HORIZON_VS,
      fragmentShader: EAST_HORIZON_FS,
      uniforms: { uSunDir, uExposure, uDawnStrength },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
    });
    const horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
    horizonMesh.name = 'balloons:east-horizon';
    horizonMesh.renderOrder = -500;
    geometries.push(horizonGeo);
    materials.push(horizonMat);
    meshes.push(horizonMesh);
  }
  for (const m of meshes) {
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    group.add(m);
  }

  // Reusable scratch objects (zero per-frame heap allocations)
  const _mat = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _tiltQ = new THREE.Quaternion();
  const _yawQ = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _tiltAxis = new THREE.Vector3();
  const _haloVec = new THREE.Vector3();

  // Ground pools are static in position/orientation on terrain; only their glow attribute pulses.
  for (let g = 0; g < groundCount; g++) {
    const idx = groundIndices[g];
    const s = specs[idx];
    _pos.set(s.dx, groundHeights[idx] + 0.14, s.dz);
    _quat.setFromUnitVectors(_up, poolNormals[g]);
    _scale.setScalar(s.scale);
    _mat.compose(_pos, _quat, _scale);
    poolMesh.setMatrixAt(g, _mat);
  }
  poolMesh.instanceMatrix.needsUpdate = true;

  let elapsed = 0;
  let disposed = false;

  function applyPose(t) {
    uTime.value = t;
    const sky = engine.ctx?.getAtmosphere?.();
    if (sky?.sunDir && Number.isFinite(sky.sunDir.x)) {
      uSunDir.value.set(sky.sunDir.x, Math.max(0.03, sky.sunDir.y), sky.sunDir.z).normalize();
    }
    if (east) {
      const exp = engine.renderer?.toneMappingExposure ?? engine.ctx?.renderer?.toneMappingExposure;
      if (Number.isFinite(exp) && exp > 0) uExposure.value = exp;
      const elDeg = Number.isFinite(sky?.sunElevationDeg) ? sky.sunElevationDeg : -3.5;
      const fade = Math.max(0, Math.min(1, (4.5 - elDeg) / 5.0));
      uDawnStrength.value = 0.45 + 0.55 * fade;
    }

    let groundSlot = 0;
    for (let i = 0; i < count; i++) {
      const s = specs[i];
      const glow = computeBurnerGlow(s, t, i);
      glowArr[i] = glow;

      if (s.kind === 'ground') {
        poolGlowArr[groundSlot++] = glow;

        // Ground-inflating balloon: hold opening tableau for GROUND_HOLD_S (2 s), then fill & straighten smoothly
        const gy = groundHeights[i];
        const fillElapsed = Math.max(0, t - GROUND_HOLD_S);
        const fillProg = fillElapsed > 0 ? 1 - Math.exp(-fillElapsed / (s.fillTau || 60)) : 0;
        const baseInf = s.inflate ?? 1.0;
        const inf = baseInf + (0.99 - baseInf) * fillProg;
        inflates[i] = inf;
        const deflate = Math.max(0, 1 - inf);
        const leanX = Math.cos(s.tiltAz);
        const leanZ = -Math.sin(s.tiltAz);
        // Right-hand axis: +Y x lean = (leanZ, 0, -leanX) tilts local +Y toward lean & local +Z downward
        _tiltAxis.set(leanZ, 0, -leanX).normalize();

        // Inflating envelope straightens over time while rocking slightly upright on warm burner bursts
        const targetTilt = Math.min(s.tilt, 0.06);
        const baseTilt = s.tilt + (targetTilt - s.tilt) * fillProg;
        const puffLift = (glow - 0.22) * (0.065 + 0.04 * deflate);
        const breezeRock = Math.sin(t * s.swaySpeed * 2.1 + s.phase) * s.tiltAmp;
        const tilt = Math.max(0.03, baseTilt - puffLift + breezeRock);
        const breath = 1 + (glow - 0.45) * (0.025 + 0.03 * deflate) + Math.sin(t * 0.9 + s.phase) * 0.012;

        // Basket stays planted on turf, settling smoothly upright as sideways envelopes straighten
        const basketTilt = Math.max(0, tilt - 0.72) * 0.74;
        _tiltQ.setFromAxisAngle(_tiltAxis, basketTilt);
        _yawQ.setFromAxisAngle(_up, Math.atan2(leanX, leanZ));
        _quat.copy(_tiltQ).multiply(_yawQ);
        _pos.set(s.dx, gy + basketTilt * 0.35, s.dz);
        _scale.setScalar(s.scale);
        _mat.compose(_pos, _quat, _scale);
        basketMesh.setMatrixAt(i, _mat);

        // Compute burner-frame pivot directly at the top of the (possibly tipped) basket frame
        _haloVec.set(0, PIVOT_Y * s.scale, 0).applyQuaternion(_quat);
        const px = s.dx + _haloVec.x;
        const py = gy + basketTilt * 0.35 + _haloVec.y;
        const pz = s.dz + _haloVec.z;

        // Gravity-flattened sideways silhouette when partly inflated (local X stays wide, local Z compresses)
        _tiltQ.setFromAxisAngle(_tiltAxis, tilt);
        _yawQ.setFromAxisAngle(_up, Math.atan2(leanX, leanZ));
        _quat.copy(_tiltQ).multiply(_yawQ);

        const wideX = s.scale * breath * (1 + 0.16 * deflate);
        const lenY = s.scale * (1 - 0.26 * deflate) * (0.97 + 0.03 * breath);
        const flatZ = s.scale * breath * (1 - 0.78 * deflate);
        _pos.set(px, py, pz);
        _scale.set(wideX, lenY, flatZ);
        _mat.compose(_pos, _quat, _scale);
        envMesh.setMatrixAt(i, _mat);

        _scale.setScalar(s.scale);
        _mat.compose(_pos, _quat, _scale);
        ropesMesh.setMatrixAt(i, _mat);
        flameMesh.setMatrixAt(i, _mat);

        // Tight burner glow shimmer localized right at the open mouth
        _haloVec.set(0, HALO_OFFSET_Y * s.scale, 0).applyQuaternion(_quat);
        _pos.set(px + _haloVec.x, py + _haloVec.y, pz + _haloVec.z);
        _quat.identity();
        _scale.setScalar(1);
        _mat.compose(_pos, _quat, _scale);
        haloMesh.setMatrixAt(i, _mat);
      } else {
        // Rising Dawn Patrol balloon: exact authored alt at t=0, smooth ascent + gentle thermal bob & drift
        const rise = s.riseMax * (1 - Math.exp(-t / s.riseTau));
        const bob = (Math.sin(t * 0.24 + s.phase) - Math.sin(s.phase)) * 0.52;
        const driftX = (Math.sin(t * s.swaySpeed + s.phase) - Math.sin(s.phase)) * s.swayAmp;
        const driftZ = (Math.cos(t * s.swaySpeed * 0.78 + s.phase * 1.3) - Math.cos(s.phase * 1.3)) * s.swayAmp * 0.75;

        const bx = s.dx + driftX;
        const bz = s.dz + driftZ;
        const baseY = groundHeights[i] + s.alt + rise + bob;
        const spin = s.phase + t * (0.028 + (i % 3) * 0.008);

        // Subtle pendulum sway in predawn breeze
        const swayTilt = s.tilt + Math.sin(t * 0.38 + s.phase) * s.tiltAmp;
        _tiltAxis.set(Math.sin(s.tiltAz), 0, Math.cos(s.tiltAz)).normalize();
        _tiltQ.setFromAxisAngle(_tiltAxis, swayTilt);
        _yawQ.setFromAxisAngle(_up, spin);
        _quat.copy(_tiltQ).multiply(_yawQ);

        // Basket hangs directly beneath the burner pivot
        _pos.set(bx, baseY, bz);
        _scale.setScalar(s.scale);
        _mat.compose(_pos, _quat, _scale);
        basketMesh.setMatrixAt(i, _mat);

        // Pivot sits at burner frame along basket's gently swayed up vector
        _haloVec.set(0, PIVOT_Y * s.scale, 0).applyQuaternion(_quat);
        const px = bx + _haloVec.x;
        const py = baseY + _haloVec.y;
        const pz = bz + _haloVec.z;

        const breath = 1 + (glow - 0.5) * 0.015;
        _pos.set(px, py, pz);
        _scale.set(s.scale * breath, s.scale, s.scale * breath);
        _mat.compose(_pos, _quat, _scale);
        envMesh.setMatrixAt(i, _mat);

        _scale.setScalar(s.scale);
        _mat.compose(_pos, _quat, _scale);
        ropesMesh.setMatrixAt(i, _mat);
        flameMesh.setMatrixAt(i, _mat);

        _haloVec.set(0, HALO_OFFSET_Y * s.scale, 0).applyQuaternion(_quat);
        _pos.set(px + _haloVec.x, py + _haloVec.y, pz + _haloVec.z);
        _quat.identity();
        _scale.setScalar(1);
        _mat.compose(_pos, _quat, _scale);
        haloMesh.setMatrixAt(i, _mat);
      }
    }

    envMesh.instanceMatrix.needsUpdate = true;
    basketMesh.instanceMatrix.needsUpdate = true;
    ropesMesh.instanceMatrix.needsUpdate = true;
    flameMesh.instanceMatrix.needsUpdate = true;
    haloMesh.instanceMatrix.needsUpdate = true;
    glowAttr.needsUpdate = true;
    inflateAttr.needsUpdate = true;
    poolGlowAttr.needsUpdate = true;
  }

  // Pose immediately so frame 0 renders with balloons aloft, grounded on terrain, and burner-lit.
  applyPose(0);
  scene.add(group);
  group.updateMatrixWorld(true);

  return {
    update(dt) {
      if (disposed) return;
      const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
      elapsed += step;
      applyPose(elapsed);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      scene.remove(group);
      for (const m of meshes) m.dispose?.();
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      meshes.length = 0;
      geometries.length = 0;
      materials.length = 0;
    },
  };
}
