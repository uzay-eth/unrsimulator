// Original procedural Three.js payoff for October ("The N", Peavine Peak & Trailhead Overlook).
// Pure procedural geometry + custom GLSL whitewashed-rock hillside shader; zero downloaded models,
// zero downloaded textures, zero dynamic lights, allocate-once buffers, <= 8 draw calls (7 completed).
//
// The hillside N conforms directly to Peavine Peak's real USGS 3DEP terrain at OSM node n6263140784
// and syncs live with the 12-patch Paint the N state (server/paintn/rules.js & src/paintn/hill.js).
//
// Contract: createOctoberPayoff(engine, opts?) -> {
//   group, letterCentre, trailhead, basis, front(d), overlookPose(portrait?),
//   setPatches(levels, recent?, stroke?), setCompleted(done), update(dt), stats(), dispose()
// }
import { PATCHES, GOAL, GRID_W, GRID_H, TRAILHEAD } from '../../../server/paintn/rules.js';
import { patchPolys } from '../../paintn/hill.js';

const GROUP_NAME = 'october:payoff';

export const HILLSIDE_N_FALLBACK = Object.freeze({ x: -2262.64, z: -1813.78 });
// Draped along Peavine Peak's real sun-facing slope (centered on OSM node n6263140784).
// Proportions (168 x 256 m, vOffset -36 m) keep classic block-N readability while seating the
// entire letter strictly below Peavine's skyline ridge on both desktop (stride 2) and phone (stride 3).
export const LETTER_DIMS = Object.freeze({ W: 168, L: 256, vOffset: -36, lift: 3.4 });
const SLOPE_LIFT = 1.45;

// Local trailhead basis relative to TRAILHEAD (-1138, -1496) looking toward HILLSIDE_N (-2262.64, -1813.78).
// fwd = unit vector toward N; right = cross(fwd, +Y) so right > 0 sits north-northeast (right of camera view).
export function trailheadBasis(trailhead = TRAILHEAD, hillside = HILLSIDE_N_FALLBACK) {
  const dx = hillside.x - trailhead.x;
  const dz = hillside.z - trailhead.z;
  const dist = Math.hypot(dx, dz) || 1;
  const fx = dx / dist;
  const fz = dz / dist;
  const rx = -fz;
  const rz = fx;
  const toWorld = (fwd, right) => ({
    x: trailhead.x + fx * fwd + rx * right,
    z: trailhead.z + fz * fwd + rz * right,
  });
  return { fx, fz, rx, rz, dist, toWorld, yawToN: Math.atan2(-fz, fx) };
}

// Verified trailhead props in (fwd, right) metres from TRAILHEAD.
// Every prop sits off Moraine Way asphalt, clear of buildings/trees/player clamp, and frames the N cleanly
// on both 1440x900 desktop and 390x844 portrait phone.
export const TRAILHEAD_PROPS = Object.freeze([
  Object.freeze({ id: 'signpost', kind: 'signpost', fwd: 15.2, right: 6.0 }),
  Object.freeze({ id: 'station', kind: 'station', fwd: 14.2, right: 4.9 }),
  Object.freeze({ id: 'painter-a', kind: 'painter', fwd: 16.8, right: 4.8, pose: 'roller', coat: 0x294b75, pants: 0x2f3847, pack: 0xb86632, skin: 0xd9a782, hair: 0x2d221c }),
  Object.freeze({ id: 'painter-b', kind: 'painter', fwd: 17.5, right: -6.2, pose: 'bucket', coat: 0x944330, pants: 0x36404f, pack: 0x3b5848, skin: 0xc48b66, hair: 0x1d1917 }),
  Object.freeze({ id: 'painter-c', kind: 'painter', fwd: 28.5, right: -3.2, pose: 'look', coat: 0x465e44, pants: 0x3f3a35, pack: 0x2b4160, skin: 0xe3b996, hair: 0x5c3c24 }),
  Object.freeze({ id: 'cairn-r', kind: 'cairn', fwd: 25.5, right: 4.6 }),
  Object.freeze({ id: 'cairn-l', kind: 'cairn', fwd: 25.5, right: -6.6 }),
  Object.freeze({ id: 'fence-r0', kind: 'fence', fwd: 18.2, right: 6.8 }),
  Object.freeze({ id: 'fence-r1', kind: 'fence', fwd: 27.5, right: 7.8 }),
  Object.freeze({ id: 'fence-l0', kind: 'fence', fwd: 16.8, right: -7.2 }),
  Object.freeze({ id: 'fence-l1', kind: 'fence', fwd: 26.8, right: -8.0 }),
]);

// High-desert boulders & October rabbitbrush/sagebrush along both trailhead flanks (fwd, right, scale, kind).
// All verified clear of Moraine Way asphalt, buildings, and existing lidar trees.
export const TRAILHEAD_NATURE = Object.freeze([
  // Right / north-west foothill shoulder (near + wide desktop flank)
  Object.freeze({ fwd: 13.5, right: 8.6, s: 0.95, kind: 'boulder', white: 0.22 }),
  Object.freeze({ fwd: 16.0, right: 9.8, s: 1.05, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 19.5, right: 8.6, s: 1.15, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 22.0, right: 11.4, s: 1.20, kind: 'boulder', white: 0.08 }),
  Object.freeze({ fwd: 24.0, right: 9.4, s: 1.18, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 27.0, right: 12.6, s: 1.32, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 31.5, right: 9.2, s: 1.22, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 34.0, right: 6.4, s: 1.02, kind: 'boulder', white: 0.25 }),
  Object.freeze({ fwd: 37.5, right: 11.8, s: 1.38, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 42.0, right: 8.2, s: 1.30, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 11.8, right: 11.6, s: 1.10, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 14.5, right: 14.2, s: 1.25, kind: 'sage', white: 0 }),
  // Left / south-west foothill shoulder (near + wide desktop flank)
  Object.freeze({ fwd: 14.8, right: -7.8, s: 0.98, kind: 'boulder', white: 0.18 }),
  Object.freeze({ fwd: 16.5, right: -9.2, s: 1.12, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 19.8, right: -8.6, s: 1.18, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 22.5, right: -10.8, s: 1.25, kind: 'boulder', white: 0.05 }),
  Object.freeze({ fwd: 24.5, right: -8.8, s: 1.22, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 28.0, right: -11.5, s: 1.35, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 32.0, right: -8.6, s: 1.18, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 34.5, right: -6.2, s: 1.08, kind: 'boulder', white: 0.24 }),
  Object.freeze({ fwd: 38.0, right: -10.5, s: 1.40, kind: 'sage', white: 0 }),
  Object.freeze({ fwd: 43.0, right: -7.5, s: 1.28, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 11.5, right: -11.2, s: 1.12, kind: 'rabbit', white: 0 }),
  Object.freeze({ fwd: 14.0, right: -13.8, s: 1.30, kind: 'sage', white: 0 }),
]);

// Rocky Peavine Peak boulders, whitewashed trail rocks, golden October rabbitbrush & silver sagebrush
// placed in letter-slope (u, v) coordinates around and below the N, anchored to Peavine's rendered far surface.
// Provides grounded mountain scale, foreground/midground depth, and natural contrast around the painted N.
export const HILLSIDE_SLOPE_NATURE = Object.freeze([
  // Lower rocky foreground slope (v = -0.88..-0.14) flanking the switchback approach trail
  Object.freeze({ u: -0.34, v: -0.78, s: 6.4, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: -0.18, v: -0.66, s: 4.8, kind: 'boulder', white: 0.06 }),
  Object.freeze({ u: 0.04, v: -0.74, s: 5.2, kind: 'boulder', white: 0.12 }),
  Object.freeze({ u: 0.56, v: -0.76, s: 6.8, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: 0.84, v: -0.68, s: 5.6, kind: 'boulder', white: 0.06 }),
  Object.freeze({ u: 1.18, v: -0.72, s: 6.2, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.44, v: -0.64, s: 7.0, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: -0.46, v: -0.48, s: 5.8, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: -0.12, v: -0.44, s: 4.4, kind: 'boulder', white: 0.14 }),
  Object.freeze({ u: 0.24, v: -0.52, s: 3.8, kind: 'boulder', white: 0.45 }),
  Object.freeze({ u: 0.68, v: -0.46, s: 5.4, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: 1.06, v: -0.42, s: 5.0, kind: 'boulder', white: 0.05 }),
  Object.freeze({ u: 1.38, v: -0.36, s: 6.0, kind: 'boulder', white: 0.04 }),
  // Base of the N & whitewashed border boulders near the painting camp (v = -0.26..-0.06)
  Object.freeze({ u: -0.22, v: -0.18, s: 4.6, kind: 'boulder', white: 0.10 }),
  Object.freeze({ u: 0.02, v: -0.14, s: 3.4, kind: 'boulder', white: 0.72 }),
  Object.freeze({ u: 0.34, v: -0.16, s: 3.6, kind: 'boulder', white: 0.68 }),
  Object.freeze({ u: 0.62, v: -0.20, s: 4.0, kind: 'boulder', white: 0.35 }),
  Object.freeze({ u: 0.92, v: -0.14, s: 3.8, kind: 'boulder', white: 0.62 }),
  Object.freeze({ u: 1.16, v: -0.16, s: 4.8, kind: 'boulder', white: 0.12 }),
  // Flanking granite outcrops beside left and right legs of the N (v = 0.08..0.95)
  Object.freeze({ u: -0.48, v: 0.14, s: 6.2, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: -0.24, v: 0.22, s: 4.8, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: -0.38, v: 0.56, s: 5.6, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: -0.18, v: 0.78, s: 4.4, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: -0.58, v: 0.86, s: 6.0, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.20, v: 0.18, s: 5.0, kind: 'boulder', white: 0.06 }),
  Object.freeze({ u: 1.48, v: 0.26, s: 6.4, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.24, v: 0.54, s: 5.2, kind: 'boulder', white: 0.05 }),
  Object.freeze({ u: 1.56, v: 0.64, s: 6.2, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.18, v: 0.86, s: 4.5, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: 1.46, v: 0.94, s: 5.6, kind: 'boulder', white: 0.04 }),
  // Natural granite outcrops along upper Peavine shoulder & uphill overlook foreground (v = 1.08..1.46)
  Object.freeze({ u: -0.34, v: 1.14, s: 5.2, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: 0.08, v: 1.10, s: 3.8, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: 0.52, v: 1.12, s: 4.2, kind: 'boulder', white: 0.06 }),
  Object.freeze({ u: 0.94, v: 1.10, s: 3.6, kind: 'boulder', white: 0.08 }),
  Object.freeze({ u: 1.32, v: 1.16, s: 5.0, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: -0.18, v: 1.32, s: 4.8, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: 0.34, v: 1.36, s: 4.4, kind: 'boulder', white: 0.05 }),
  Object.freeze({ u: 0.82, v: 1.34, s: 4.6, kind: 'boulder', white: 0.04 }),
  Object.freeze({ u: 1.24, v: 1.38, s: 5.2, kind: 'boulder', white: 0.03 }),
  // Wide desktop mountain flanks (u < -0.6 and u > 1.6)
  Object.freeze({ u: -0.92, v: -0.42, s: 7.4, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: -0.82, v: 0.24, s: 6.8, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: -0.98, v: 0.72, s: 7.2, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.88, v: -0.34, s: 7.4, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.82, v: 0.34, s: 6.8, kind: 'boulder', white: 0.03 }),
  Object.freeze({ u: 1.96, v: 0.82, s: 7.0, kind: 'boulder', white: 0.03 }),

  // High-desert October golden rabbitbrush & silver-green sagebrush clusters across the slope
  Object.freeze({ u: -0.40, v: -0.82, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.22, v: -0.74, s: 4.2, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.04, v: -0.68, s: 4.4, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.16, v: -0.76, s: 4.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.44, v: -0.72, s: 4.5, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.68, v: -0.80, s: 5.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.94, v: -0.74, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.24, v: -0.78, s: 5.2, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.50, v: -0.70, s: 4.8, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.52, v: -0.54, s: 4.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.28, v: -0.50, s: 4.4, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.04, v: -0.48, s: 4.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.38, v: -0.54, s: 4.2, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.58, v: -0.42, s: 4.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.86, v: -0.50, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.14, v: -0.48, s: 4.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.44, v: -0.44, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.34, v: -0.26, s: 4.2, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.10, v: -0.28, s: 3.8, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.48, v: -0.26, s: 3.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.78, v: -0.24, s: 4.2, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.08, v: -0.22, s: 4.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.34, v: -0.18, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.44, v: 0.04, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.18, v: 0.12, s: 3.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.32, v: 0.38, s: 4.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.16, v: 0.62, s: 3.9, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.42, v: 0.76, s: 4.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.22, v: 0.96, s: 4.2, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.16, v: 0.06, s: 4.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.38, v: 0.16, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.18, v: 0.40, s: 4.2, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.44, v: 0.48, s: 4.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.20, v: 0.72, s: 4.2, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.48, v: 0.80, s: 4.6, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.24, v: 1.00, s: 4.4, kind: 'sage', white: 0 }),
  // Upper ridge & uphill overlook scrub framing above the N
  Object.freeze({ u: -0.32, v: 1.18, s: 4.4, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.06, v: 1.09, s: 3.8, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.30, v: 1.11, s: 4.0, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 0.70, v: 1.11, s: 4.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.06, v: 1.09, s: 3.8, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.36, v: 1.18, s: 4.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.10, v: 1.34, s: 4.2, kind: 'sage', white: 0 }),
  Object.freeze({ u: 0.48, v: 1.38, s: 4.4, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.02, v: 1.35, s: 4.2, kind: 'sage', white: 0 }),
  // Wide desktop mountain flanks
  Object.freeze({ u: -0.84, v: -0.62, s: 5.4, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.76, v: -0.18, s: 5.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: -0.90, v: 0.44, s: 5.2, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: -0.72, v: 0.90, s: 5.0, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.78, v: -0.58, s: 5.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.74, v: -0.06, s: 5.0, kind: 'rabbit', white: 0 }),
  Object.freeze({ u: 1.88, v: 0.52, s: 5.4, kind: 'sage', white: 0 }),
  Object.freeze({ u: 1.72, v: 0.94, s: 5.0, kind: 'rabbit', white: 0 }),
]);

// ---------- Pure procedural geometry helpers (no JSM dependencies) ----------

function createPartBuilder(THREE) {
  const pos = [];
  const norm = [];
  const col = [];
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  const nVec = new THREE.Vector3();

  function addGeo(geo, hex, matrix = null, shade = 1, customColorFn = null) {
    const src = geo.index ? geo.toNonIndexed() : geo;
    if (!src.attributes.normal) src.computeVertexNormals();
    const pAttr = src.attributes.position;
    const nAttr = src.attributes.normal;
    const nMat = matrix ? new THREE.Matrix3().getNormalMatrix(matrix) : null;
    c.setHex(hex);
    for (let i = 0; i < pAttr.count; i++) {
      v.fromBufferAttribute(pAttr, i);
      nVec.fromBufferAttribute(nAttr, i);
      if (matrix) {
        v.applyMatrix4(matrix);
        nVec.applyMatrix3(nMat).normalize();
      }
      pos.push(v.x, v.y, v.z);
      norm.push(nVec.x, nVec.y, nVec.z);
      if (customColorFn) {
        const [r, g, b] = customColorFn(v, nVec, c);
        col.push(r, g, b);
      } else {
        col.push(Math.min(1, c.r * shade), Math.min(1, c.g * shade), Math.min(1, c.b * shade));
      }
    }
    if (src !== geo) src.dispose();
    geo.dispose();
  }

  function pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, hex, shade = 1) {
    c.setHex(hex);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const r = Math.min(1, c.r * shade), g = Math.min(1, c.g * shade), b = Math.min(1, c.b * shade);
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    col.push(r, g, b, r, g, b, r, g, b);
  }

  function pushQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, hex, shade = 1) {
    pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, hex, shade);
    pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, hex, shade);
  }

  function addBox(cx, cy, cz, sx, sy, sz, hex, ry = 0, rx = 0, rz = 0, shade = 1) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    addGeo(new THREE.BoxGeometry(sx, sy, sz), hex, m, shade);
  }

  function addSphere(cx, cy, cz, r, hex, sx = 1, sy = 1, sz = 1, segW = 10, segH = 8, shade = 1) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion(),
      new THREE.Vector3(sx, sy, sz),
    );
    addGeo(new THREE.SphereGeometry(r, segW, segH), hex, m, shade);
  }

  function addTube(ax, ay, az, bx, by, bz, rBot, rTop, hex, segs = 8, shade = 1) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    const q = new THREE.Quaternion();
    if (dir.y < -0.9999) q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    else q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    addGeo(new THREE.CylinderGeometry(rTop, rBot, len, segs, 1), hex, m, shade);
  }

  function addSmoothBoulder(cx, cy, cz, rx, ry, rz, hex, seed = 1, whitewash = 0) {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const p = geo.attributes.position;
    const cosA = Math.cos(seed), sinA = Math.sin(seed);
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const n = 1 + 0.16 * Math.sin(x * 3.1 + seed) * Math.cos(z * 2.7 - seed * 0.7)
        + 0.09 * Math.sin(y * 4.3 + seed * 1.9);
      x *= n * rx;
      y = (y * n + 0.25) * ry;
      z *= n * rz;
      const wx = x * cosA - z * sinA;
      const wz = x * sinA + z * cosA;
      p.setXYZ(i, wx, y, wz);
    }
    geo.computeVertexNormals();
    const m = new THREE.Matrix4().makeTranslation(cx, cy, cz);
    const whiteCol = new THREE.Color(0xf3efe6);
    const baseCol = new THREE.Color(hex);
    const tmpCol = new THREE.Color();
    addGeo(geo, hex, m, 1, (vp, np) => {
      const topness = Math.max(0, Math.min(1, np.y * 0.8 + 0.35));
      const ao = 0.68 + 0.36 * Math.max(0, Math.min(1, (vp.y - cy + ry * 0.5) / (ry * 1.6)));
      tmpCol.copy(baseCol).lerp(whiteCol, Math.min(1, whitewash * (0.45 + 0.55 * topness)));
      return [Math.min(1, tmpCol.r * ao), Math.min(1, tmpCol.g * ao), Math.min(1, tmpCol.b * ao)];
    });
  }

  function build(colorAttrName = 'color') {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geo.setAttribute(colorAttrName, new THREE.Float32BufferAttribute(col, 3));
    geo.computeBoundingSphere();
    return geo;
  }

  return { addGeo, pushTri, pushQuad, addBox, addSphere, addTube, addSmoothBoulder, build };
}

// ---------- 1a. Rocky Peavine Mountain Slope Apron & Foothill Approach Trail ----------

function buildHillsideSlopeGeometry(THREE, atSlope, heightAt, nx, nz) {
  const uMin = -1.45, uMax = 2.45;
  const vMin = -1.05, vMax = 1.48;
  const vx = nx + 1, vz = nz + 1;
  const pos = new Float32Array(vx * vz * 3);
  const norm = new Float32Array(vx * vz * 3);
  const uvs = new Float32Array(vx * vz * 2);
  const pt = new THREE.Vector3();

  for (let j = 0; j < vz; j++) {
    const v = vMin + (j / nz) * (vMax - vMin);
    for (let i = 0; i < vx; i++) {
      const u = uMin + (i / nx) * (uMax - uMin);
      const k = j * vx + i;
      atSlope(u, v, pt);
      pos[k * 3] = pt.x;
      pos[k * 3 + 1] = pt.y;
      pos[k * 3 + 2] = pt.z;
      const e = 12;
      const dx = (heightAt(pt.x + e, pt.z) - heightAt(pt.x - e, pt.z)) / (2 * e);
      const dz = (heightAt(pt.x, pt.z + e) - heightAt(pt.x, pt.z - e)) / (2 * e);
      const l = Math.hypot(dx, 1, dz) || 1;
      norm[k * 3] = -dx / l;
      norm[k * 3 + 1] = 1 / l;
      norm[k * 3 + 2] = -dz / l;
      uvs[k * 2] = u;
      uvs[k * 2 + 1] = v;
    }
  }
  const idx = [];
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * vx + i, b = a + 1, c = a + vx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

const HILLSIDE_SLOPE_VS = /* glsl */ `
varying vec2 vSlopeUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vSlopeUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const HILLSIDE_SLOPE_FS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform float uNight;
uniform vec3 uFogColor;
uniform float uFogDensity;

varying vec2 vSlopeUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

float sHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float sNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sHash(i), sHash(i + vec2(1.0, 0.0)), f.x),
    mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float sFbm(vec2 p) {
  return sNoise(p) * 0.52 + sNoise(p * 2.13 + 7.4) * 0.28 + sNoise(p * 4.51 - 3.1) * 0.14 + sNoise(p * 9.2 + 11.7) * 0.06;
}

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-5), 0.0, 1.0);
  return length(pa - ba * h);
}

// Signed distance outside the block N in letter-space (u, v) for natural cleared volcanic-rock bedding contrast
float letterBoxDist(vec2 p) {
  vec2 qL = max(abs(p - vec2(0.13, 0.50)) - vec2(0.13, 0.50), 0.0);
  float dL = length(qL);
  vec2 qR = max(abs(p - vec2(0.87, 0.50)) - vec2(0.13, 0.50), 0.0);
  float dR = length(qR);
  float dDiag = max(0.0, segDist(p, vec2(0.15, 0.92), vec2(0.85, 0.08)) - 0.145);
  return min(min(dL, dR), dDiag);
}

void main() {
  vec2 uv = vSlopeUv;

  // Organic elliptical mask feathered smoothly into NAIP Peavine mountainside (zero dark puddle or seam)
  float nEdge = sFbm(uv * 2.6 + vec2(4.2, -1.7)) - 0.5;
  vec2 centered = vec2((uv.x - 0.5) / 1.65, (uv.y - 0.14) / 1.16);
  float r = length(centered) + nEdge * 0.24;
  float alpha = 1.0 - smoothstep(0.42, 0.96, r);
  alpha *= 1.0 - smoothstep(1.24, 1.46, uv.y + nEdge * 0.10);
  if (alpha < 0.01) discard;

  // Sunlit Peavine Peak decomposed granite, volcanic talus ribs & high-desert sage/ochre scrub
  // Calibrated to blend seamlessly with USDA NAIP Peavine imagery rather than darkening the slope.
  float macro = sFbm(uv * vec2(4.5, 5.2));
  float rock = sFbm(uv * vec2(18.0, 26.0) + vec2(3.1, 8.4));
  float strata = sFbm(vec2(uv.x * 6.0 + macro * 1.4, uv.y * 28.0));
  float scrubMask = smoothstep(0.48, 0.74, sFbm(uv * vec2(11.0, 14.0) + vec2(-9.3, 5.2)));
  float ochreMask = smoothstep(0.64, 0.84, sFbm(uv * vec2(16.0, 20.0) + vec2(14.2, -6.8)));

  vec3 peavineShadow = vec3(0.26, 0.225, 0.195);
  vec3 warmGranite = vec3(0.39, 0.34, 0.295);
  vec3 ochreSoil = vec3(0.44, 0.37, 0.29);
  vec3 sageScrub = vec3(0.245, 0.275, 0.205);
  vec3 rabbitGold = vec3(0.45, 0.36, 0.20);

  vec3 albedo = mix(peavineShadow, warmGranite, smoothstep(0.22, 0.78, rock * 0.65 + strata * 0.35));
  albedo = mix(albedo, ochreSoil, smoothstep(0.42, 0.80, macro) * 0.40);
  albedo = mix(albedo, sageScrub, scrubMask * 0.42);
  albedo = mix(albedo, rabbitGold, ochreMask * scrubMask * 0.26);

  // Narrow maintained dark volcanic-rock bedding collar tight around the block N for crisp legibility
  float dN = letterBoxDist(uv);
  float collar = 1.0 - smoothstep(0.01, 0.11, dN + (rock - 0.5) * 0.035);
  albedo = mix(albedo, vec3(0.18, 0.155, 0.135) * (0.88 + 0.24 * rock), collar * 0.48);

  // Winding decomposed-granite mountain footpath climbing from the lower foreground to the base of the N
  vec2 pTrail = uv + vec2((sNoise(uv * 8.0) - 0.5) * 0.025, 0.0);
  float t1 = segDist(pTrail, vec2(0.76, -0.98), vec2(0.44, -0.68));
  float t2 = segDist(pTrail, vec2(0.44, -0.68), vec2(0.08, -0.44));
  float t3 = segDist(pTrail, vec2(0.08, -0.44), vec2(0.24, -0.14));
  float t4 = segDist(pTrail, vec2(0.24, -0.14), vec2(0.15, 0.02));
  float dTrail = min(min(t1, t2), min(t3, t4));
  float trailW = mix(0.024, 0.034, smoothstep(-0.95, -0.10, uv.y));
  float trailMask = (1.0 - smoothstep(trailW * 0.45, trailW * 1.45, dTrail)) * smoothstep(-1.02, -0.82, uv.y) * (1.0 - smoothstep(-0.02, 0.06, uv.y));
  vec3 dgPath = vec3(0.48, 0.42, 0.34) * (0.90 + 0.18 * rock);
  // Subtle chalky limewash footsteps & dust around the lower painting camp (u~0.24, v~-0.14)
  float campDust = exp(-dot((uv - vec2(0.22, -0.13)) * vec2(5.5, 8.0), (uv - vec2(0.22, -0.13)) * vec2(5.5, 8.0)));
  dgPath = mix(dgPath, vec3(0.68, 0.65, 0.59), campDust * 0.42);
  albedo = mix(albedo, dgPath, clamp(trailMask * 0.72 + campDust * 0.36, 0.0, 0.80));

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(uSunDir);
  float ndl = max(0.0, dot(N, L));
  float wrap = max(0.0, (dot(N, L) + 0.35) / 1.35);
  vec3 hemi = mix(uHemiGround, uHemiSky, N.y * 0.5 + 0.5);

  vec3 sunTerm = uSunColor * (ndl * 0.78 + wrap * 0.22) * (0.90 + 0.20 * strata);
  vec3 ambTerm = hemi * 0.56;
  vec3 nightFloor = vec3(0.06, 0.08, 0.12) * uNight;
  vec3 lit = albedo * (sunTerm + ambTerm + nightFloor);

  float dist = length(cameraPosition - vWorldPos);
  float fogAmt = 1.0 - exp(-pow(dist * uFogDensity * 0.55, 2.0));
  vec3 color = mix(lit, uFogColor, clamp(fogAmt, 0.0, 0.34));

  float localAlpha = clamp(alpha * 0.56 + collar * 0.28 + trailMask * 0.24, 0.0, 0.82) * smoothstep(0.0, 0.18, alpha);
  gl_FragColor = vec4(color, localAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------- 1b. Terrain-Draped 12-Patch Whitewashed-Rock Hillside N on Peavine Peak ----------

function buildHillsideNGeometry(THREE, atGround, heightAt, sub) {
  const polys = patchPolys();
  const pos = [];
  const norm = [];
  const uvs = [];
  const patchAttr = [];
  const edgeAttr = []; // 0 at outer letter perimeter, 1 inside -> organic rocky edge fade

  const terrainNormal = (x, z) => {
    const e = 8;
    const dx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
    const dz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
    const l = Math.hypot(dx, 1, dz) || 1;
    return [-dx / l, 1 / l, -dz / l];
  };

  // Approximate distance from (u, v) to the outer boundary of the block N for natural rocky stone feathering
  const edgeMask = (u, v) => {
    // Left leg: u in [0, 0.26]; right leg: u in [0.74, 1]; diag: d0 = (1-v)*0.7, u in [d0, d0+0.30]
    const dLeft = Math.min(u, 0.26 - u, v, 1 - v);
    const dRight = Math.min(u - 0.74, 1 - u, v, 1 - v);
    const d0 = (1 - v) * 0.7;
    const dDiag = Math.min((u - d0) * 0.75, (d0 + 0.30 - u) * 0.75, v, 1 - v);
    const d = Math.max(dLeft, dRight, dDiag);
    return Math.max(0, Math.min(1, d / 0.045));
  };

  for (let p = 0; p < PATCHES; p++) {
    const q = polys[p];
    for (let ti = 1; ti + 1 < q.length; ti++) {
      const A = q[0], B = q[ti], C = q[ti + 1];
      const grid = [];
      for (let i = 0; i <= sub; i++) {
        const row = [];
        for (let j = 0; j <= sub - i; j++) {
          const wB = i / sub;
          const wC = j / sub;
          const wA = 1 - wB - wC;
          const u = A[0] * wA + B[0] * wB + C[0] * wC;
          const v = A[1] * wA + B[1] * wB + C[1] * wC;
          const pt = atGround(u, v, new THREE.Vector3());
          const n = terrainNormal(pt.x, pt.z);
          row.push({ pt, n, uv: [u, v], em: edgeMask(u, v) });
        }
        grid.push(row);
      }
      const emit = (gA, gB, gC) => {
        pos.push(gA.pt.x, gA.pt.y, gA.pt.z, gB.pt.x, gB.pt.y, gB.pt.z, gC.pt.x, gC.pt.y, gC.pt.z);
        norm.push(gA.n[0], gA.n[1], gA.n[2], gB.n[0], gB.n[1], gB.n[2], gC.n[0], gC.n[1], gC.n[2]);
        uvs.push(gA.uv[0], gA.uv[1], gB.uv[0], gB.uv[1], gC.uv[0], gC.uv[1]);
        patchAttr.push(p, p, p);
        edgeAttr.push(gA.em, gB.em, gC.em);
      };
      for (let i = 0; i < sub; i++) {
        for (let j = 0; j < sub - i; j++) {
          const g00 = grid[i][j];
          const g10 = grid[i + 1][j];
          const g01 = grid[i][j + 1];
          emit(g00, g10, g01);
          if (i + j + 1 < sub) {
            emit(g10, grid[i + 1][j + 1], g01);
          }
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aPatch', new THREE.Float32BufferAttribute(patchAttr, 1));
  geo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edgeAttr, 1));
  geo.computeBoundingSphere();
  return geo;
}

const HILLSIDE_N_VS = /* glsl */ `
attribute float aPatch;
attribute float aEdge;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vPatch;
varying float vEdge;

void main() {
  vUv = uv;
  vPatch = aPatch;
  vEdge = aEdge;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const HILLSIDE_N_FS = /* glsl */ `
uniform float uPatches[12];
uniform float uRecent[12];
uniform sampler2D uStrokeTex;
uniform float uHasStrokeTex;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform float uNight;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uTime;

varying vec2 vUv;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vPatch;
varying float vEdge;

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float nNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float nFbm(vec2 p) {
  return nNoise(p) * 0.58 + nNoise(p * 2.17 + 5.3) * 0.28 + nNoise(p * 4.41 - 2.7) * 0.14;
}

// Exact analytical interior distance (in metres) to the outer boundary of the block N.
// Strictly positive across internal patch seams (u=0.26, u=0.74, v=0.25/0.5/0.75) and 0 on the outer outline.
float letterInteriorDistM(vec2 p) {
  const float W = 168.0;
  const float L = 256.0;
  const float DIAG_PERP = 0.9087; // L / hypot(0.70 * W, L)
  float dL = min(min(p.x, 0.26 - p.x) * W, min(p.y, 1.0 - p.y) * L);
  float dR = min(min(p.x - 0.74, 1.0 - p.x) * W, min(p.y, 1.0 - p.y) * L);
  float d0 = (1.0 - p.y) * 0.70;
  float dDiag = min(min(p.x - d0, d0 + 0.30 - p.x) * (W * DIAG_PERP), min(p.y, 1.0 - p.y) * L);
  return max(dL, max(dR, dDiag));
}

// Multi-scale hand-placed limestone cobble field -> (distToCenter, crevice, cellRand, sunSlope)
vec4 stoneVoronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float md = 8.0;
  float md2 = 8.0;
  float cid = 0.0;
  vec2 bestR = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      float h = hash21(n + g);
      vec2 o = vec2(h, hash21(n + g + 19.7)) * 0.76 + 0.12;
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) {
        md2 = md;
        md = d;
        cid = h;
        bestR = r;
      } else if (d < md2) {
        md2 = d;
      }
    }
  }
  float slope = clamp(dot(normalize(bestR + vec2(1e-4)), vec2(-0.55, 0.83)), -1.0, 1.0);
  return vec4(sqrt(md), sqrt(md2) - sqrt(md), cid, slope);
}

float patchValue(float arr[12], int idx) {
  for (int i = 0; i < 12; i++) {
    if (i == idx) return arr[i];
  }
  return 0.0;
}

void main() {
  int pIdx = clamp(int(floor(vPatch + 0.5)), 0, 11);
  float fresh = clamp(patchValue(uPatches, pIdx), 0.0, 1.0);
  float recent = clamp(patchValue(uRecent, pIdx), 0.0, 1.0);

  float dist = length(cameraPosition - vWorldPos);
  // Attenuate fine rock crevice frequency at trailhead distance (1.1 km) so the letter never speckles,
  // while preserving crisp hand-placed whitewashed limestone relief at the Peavine overlook (250-550 m).
  float detailFade = 1.0 - smoothstep(520.0, 1150.0, dist);

  vec2 rockUv = vUv * vec2(68.0, 102.0);
  vec4 st = stoneVoronoi(rockUv);
  vec4 macro = stoneVoronoi(vUv * vec2(15.0, 22.0) + 3.1);

  // Smooth anti-aliased silhouette with gentle continuous hand-laid stone edge variation (zero jagged discard teeth)
  float distInM = letterInteriorDistM(vUv);
  float edgeRipple = (nFbm(vUv * vec2(26.0, 40.0)) - 0.5) * 1.05 + (nNoise(vUv * vec2(62.0, 94.0)) - 0.5) * 0.42;
  float edgeDistM = distInM - 1.10 + edgeRipple;
  float aa = max(fwidth(distInM) * 1.35, 0.45);
  float edgeAlpha = smoothstep(-aa, aa * 1.5, edgeDistM);
  if (edgeAlpha < 0.004) discard;
  float edgeFade = smoothstep(0.0, 4.2, edgeDistM);

  float crevice = mix(0.78, smoothstep(0.03, 0.24, st.y), 0.48 + 0.52 * detailFade);
  float crown = 1.0 - smoothstep(0.10, 0.76, st.x);
  float rockRelief = 1.0 + st.w * (0.14 * detailFade);
  float toneVar = (0.90 + 0.12 * st.z + 0.06 * macro.z) * rockRelief;

  // Genuine brush-stroke evidence: 5-tap filtered sample of the exact 48x60 player coat/spill grid,
  // modulated by individual limestone cobbles so fresh whitewash hugs rocks organically with zero flat digital stripe.
  vec2 strokeUv = vec2(clamp(vUv.x, 0.002, 0.998), clamp(1.0 - vUv.y, 0.002, 0.998));
  vec2 brushJitter = (vec2(st.z, macro.z) - 0.5) * vec2(0.015, 0.011);
  vec2 sUv = clamp(strokeUv + brushJitter, vec2(0.002), vec2(0.998));
  vec2 texStep = vec2(1.0 / 48.0, 1.0 / 60.0);
  vec2 strokeSample = vec2(0.0);
  if (uHasStrokeTex > 0.5) {
    vec2 sC = texture2D(uStrokeTex, sUv).rg;
    vec2 sL = texture2D(uStrokeTex, clamp(sUv - vec2(texStep.x, 0.0), vec2(0.002), vec2(0.998))).rg;
    vec2 sR = texture2D(uStrokeTex, clamp(sUv + vec2(texStep.x, 0.0), vec2(0.002), vec2(0.998))).rg;
    vec2 sU = texture2D(uStrokeTex, clamp(sUv - vec2(0.0, texStep.y), vec2(0.002), vec2(0.998))).rg;
    vec2 sD = texture2D(uStrokeTex, clamp(sUv + vec2(0.0, texStep.y), vec2(0.002), vec2(0.998))).rg;
    strokeSample = sC * 0.44 + (sL + sR + sU + sD) * 0.14;
  }
  float rockAdhesion = (crown - 0.42) * 0.30 + (st.z - 0.5) * 0.24 + (macro.z - 0.5) * 0.12;
  float exactBrush = smoothstep(0.06, 0.88, strokeSample.r + rockAdhesion * smoothstep(0.02, 0.36, strokeSample.r));
  float bristleCoord = pIdx >= 4 && pIdx <= 7 ? (vUv.x + vUv.y) * 95.0 : vUv.x * 130.0;
  float bristle = 0.5 + 0.5 * sin(bristleCoord + macro.z * 6.28);
  float fallbackBand = smoothstep(0.18, 0.82, 0.5 + 0.5 * sin(bristleCoord * 0.22 + vUv.y * 8.0));
  float fallbackBrush = recent * (0.62 + 0.38 * fallbackBand);
  float brushCoat = uHasStrokeTex > 0.5 ? exactBrush : fallbackBrush;
  float spillFleck = uHasStrokeTex > 0.5 ? smoothstep(0.10, 0.52, strokeSample.g) * (1.0 - edgeFade) : 0.0;

  // Physically calibrated ACES-safe linear albedos (never > 0.90 linear -> zero flat #FFFFFF blowout!):
  // 1) Weathered warm Peavine limestone (unpainted / faded)
  // 2) Shared whitewash coats (strictly driven by real uPatches[p] / GOAL)
  // 3) Player's fresh limewash brush coat (crisp bright chalk-white across stone crowns with full cobble relief)
  vec3 weatheredLimestone = vec3(0.36, 0.32, 0.27) * toneVar;
  vec3 weatheredChalk = vec3(0.50, 0.46, 0.40) * toneVar;
  vec3 sharedWhitewash = vec3(0.67, 0.65, 0.60) * toneVar * (0.93 + 0.10 * crown);
  vec3 freshBrushWhite = vec3(0.84, 0.84, 0.81) * (0.88 + 0.15 * crown) * (0.93 + 0.09 * st.z) * (0.96 + 0.06 * bristle);
  vec3 rockShadow = mix(vec3(0.18, 0.15, 0.12), vec3(0.37, 0.38, 0.39), clamp(fresh * 0.45 + brushCoat * 0.55, 0.0, 1.0));

  vec3 baseStone = mix(weatheredLimestone, weatheredChalk, 0.46 + 0.30 * crown);
  float coat = pow(fresh, 0.72);
  vec3 stoneCol = mix(baseStone, sharedWhitewash, coat * (0.84 + 0.16 * crown));
  stoneCol = mix(stoneCol, freshBrushWhite, brushCoat * (0.86 + 0.14 * crown));
  stoneCol = mix(rockShadow, stoneCol, 0.58 + 0.42 * crevice);

  // Clean hand-laid limestone border transition (plus subtle overspray flecks where the brush touched the edge)
  vec3 rimStone = mix(vec3(0.30, 0.26, 0.22) * toneVar, vec3(0.66, 0.64, 0.60) * toneVar, clamp(coat * 0.65 + brushCoat * 0.80 + spillFleck * 0.60, 0.0, 1.0));
  vec3 albedo = mix(rimStone, stoneCol, edgeFade);

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(uSunDir);
  float ndl = max(0.0, dot(N, L));
  float wrap = max(0.0, (dot(N, L) + 0.38) / 1.38);
  vec3 hemi = mix(uHemiGround, uHemiSky, N.y * 0.5 + 0.5);

  float dayK = 1.0 - uNight;
  float wetSheen = brushCoat * crown * ndl * (0.032 + 0.010 * sin(uTime * 1.4 + st.z * 11.0));
  vec3 sunTerm = uSunColor * (ndl * 0.82 + wrap * 0.22);
  vec3 ambTerm = hemi * 0.62;
  vec3 nightFloor = vec3(0.10, 0.13, 0.19) * uNight * (0.55 + 0.45 * max(coat, brushCoat));

  vec3 lit = albedo * (sunTerm + ambTerm + nightFloor) + vec3(0.98, 0.97, 0.94) * wetSheen * (0.30 + 0.70 * dayK);

  // Natural atmospheric perspective matched to UNR's sky & fog
  float fogAmt = 1.0 - exp(-pow(dist * uFogDensity * 0.48, 2.0));
  vec3 color = mix(lit, uFogColor, clamp(fogAmt, 0.0, 0.30));

  gl_FragColor = vec4(color, edgeAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ---------- 2. Trailhead Signpost (facing player!), Whitewashed Cairns, Painting Station, Fence & Hillside Camp ----------

function buildTrailheadPropsGeometry(THREE, heightAt, basis, letterCentre, atSlope = null) {
  const b = createPartBuilder(THREE);
  const wood = 0x6b4e37;
  const woodDark = 0x4b3625;
  const slate = 0x162940;
  const white = 0xf5f2ea;
  const metal = 0x9aa2ab;
  const brass = 0xb58f4b;
  const canvas = 0xd6ccb8;
  const stone = 0x8f8679;
  const brushRed = 0x9c392b;

  // (a) Trailhead Signpost + Whitewashed Cairn Base
  // Face the broad block-N board 3/4 toward the player at the trailhead so the N reads crisply on desktop & phone!
  const spSpec = TRAILHEAD_PROPS.find((p) => p.id === 'signpost');
  const spPos = basis.toWorld(spSpec.fwd, spSpec.right);
  const spY = heightAt(spPos.x, spPos.z);
  const toN = Math.atan2(-(letterCentre.z - spPos.z), letterCentre.x - spPos.x);
  // In addBox, local +z faces world (sin(ry), cos(ry)); local +x faces (cos(ry), -sin(ry)).
  // Facing camera approaching from trailhead (back along -fx, -fz):
  const toTrailhead = Math.atan2(TRAILHEAD.x - spPos.x, TRAILHEAD.z - spPos.z);
  const boardYaw = toTrailhead - 0.18;
  const cb = Math.cos(boardYaw), sb = Math.sin(boardYaw);
  const bxW = (lx, lz) => spPos.x + lx * cb + lz * sb;
  const bzW = (lx, lz) => spPos.z - lx * sb + lz * cb;

  // Cedar timber post + top beam + diagonal knee braces
  b.addBox(spPos.x, spY + 1.50, spPos.z, 0.24, 3.10, 0.24, wood, boardYaw);
  b.addBox(spPos.x, spY + 3.12, spPos.z, 1.96, 0.15, 0.28, woodDark, boardYaw);
  b.addTube(spPos.x, spY + 1.92, spPos.z, bxW(0.65, 0), spY + 2.46, bzW(0.65, 0), 0.055, 0.055, woodDark);
  b.addTube(spPos.x, spY + 1.92, spPos.z, bxW(-0.65, 0), spY + 2.46, bzW(-0.65, 0), 0.055, 0.055, woodDark);

  // Dark charcoal-slate signboard facing the player (plain white geometric block N, zero university marks)
  b.addBox(spPos.x, spY + 2.52, spPos.z, 1.66, 1.22, 0.12, slate, boardYaw);
  b.addBox(spPos.x, spY + 1.93, spPos.z, 1.74, 0.09, 0.16, wood, boardYaw);
  for (const side of [-0.81, 0.81]) {
    b.addBox(bxW(side, 0), spY + 2.52, bzW(side, 0), 0.09, 1.22, 0.16, wood, boardYaw);
  }
  for (const faceZ of [0.075, -0.075]) {
    b.addBox(bxW(-0.36, faceZ), spY + 2.52, bzW(-0.36, faceZ), 0.20, 0.82, 0.03, white, boardYaw);
    b.addBox(bxW(0.36, faceZ), spY + 2.52, bzW(0.36, faceZ), 0.20, 0.82, 0.03, white, boardYaw);
    // Diagonal runs top-left to bottom-right when viewed from each face
    b.addBox(bxW(0, faceZ), spY + 2.52, bzW(0, faceZ), 0.21, 0.98, 0.03, white, boardYaw, 0, faceZ > 0 ? 0.64 : -0.64);
  }

  // Directional arrow plank below the board pointing straight up Peavine toward the N (along toN)
  const ca = Math.cos(toN), sa = Math.sin(toN);
  const axW = (lx, lz) => spPos.x + lx * ca + lz * sa;
  const azW = (lx, lz) => spPos.z - lx * sa + lz * ca;
  b.addBox(axW(0.22, 0.15), spY + 1.56, azW(0.22, 0.15), 1.22, 0.24, 0.07, white, toN);
  b.addBox(axW(0.86, 0.15), spY + 1.56, azW(0.86, 0.15), 0.29, 0.29, 0.07, white, toN, 0, Math.PI / 4);

  // Brass solar lantern housing atop post
  b.addBox(spPos.x, spY + 3.24, spPos.z, 0.32, 0.07, 0.32, brass, boardYaw);
  b.addBox(spPos.x, spY + 3.55, spPos.z, 0.38, 0.08, 0.38, brass, boardYaw);

  // Smooth rounded whitewashed-rock cairn around post foot
  b.addSmoothBoulder(spPos.x + 0.56, spY, spPos.z + 0.42, 0.52, 0.38, 0.46, stone, 1.3, 0.78);
  b.addSmoothBoulder(spPos.x - 0.50, spY, spPos.z + 0.46, 0.48, 0.36, 0.44, stone, 2.7, 0.85);
  b.addSmoothBoulder(spPos.x + 0.12, spY, spPos.z - 0.52, 0.55, 0.40, 0.46, stone, 4.1, 0.65);
  b.addSmoothBoulder(spPos.x - 0.38, spY + 0.30, spPos.z + 0.22, 0.34, 0.26, 0.32, stone, 5.5, 0.92);
  b.addSmoothBoulder(spPos.x + 0.36, spY + 0.28, spPos.z + 0.18, 0.32, 0.24, 0.28, stone, 6.2, 0.86);

  // (b) Painting Supply Station: drop cloth, timber camp table, 5-gallon limewash buckets & rollers
  const stSpec = TRAILHEAD_PROPS.find((p) => p.id === 'station');
  const stPos = basis.toWorld(stSpec.fwd, stSpec.right);
  const stY = heightAt(stPos.x, stPos.z);
  const stYaw = boardYaw + 0.22;
  const cs = Math.cos(stYaw), sn = Math.sin(stYaw);
  const tx = (lx, lz) => stPos.x + lx * cs + lz * sn;
  const tz = (lx, lz) => stPos.z - lx * sn + lz * cs;

  b.addBox(stPos.x, stY + 0.025, stPos.z, 2.2, 0.04, 1.5, canvas, stYaw);
  b.addBox(tx(-0.35, 0.22), stY + 0.05, tz(-0.35, 0.22), 0.55, 0.015, 0.42, white, stYaw + 0.4);
  b.addBox(tx(0.48, -0.18), stY + 0.05, tz(0.48, -0.18), 0.38, 0.015, 0.32, white, stYaw - 0.3);

  b.addBox(stPos.x, stY + 0.76, stPos.z, 1.68, 0.08, 0.68, wood, stYaw);
  for (const lx of [-0.66, 0.66]) {
    for (const lz of [-0.26, 0.26]) {
      b.addTube(tx(lx, lz), stY, tz(lx, lz), tx(lx * 0.92, lz * 0.8), stY + 0.74, tz(lx * 0.92, lz * 0.8), 0.042, 0.038, woodDark, 6);
    }
  }

  const addBucket = (bx, by, bz, bodyHex, hasRoller = false) => {
    b.addTube(bx, by, bz, bx, by + 0.42, bz, 0.17, 0.20, bodyHex, 10);
    b.addTube(bx, by + 0.37, bz, bx, by + 0.415, bz, 0.185, 0.185, white, 10);
    b.addBox(bx + 0.17, by + 0.30, bz + 0.05, 0.04, 0.18, 0.05, white, 0.3);
    if (hasRoller) {
      b.addTube(bx - 0.06, by + 0.38, bz - 0.05, bx + 0.34, by + 1.08, bz + 0.16, 0.022, 0.020, wood, 6);
      b.addBox(bx - 0.06, by + 0.44, bz - 0.06, 0.24, 0.08, 0.08, white, stYaw + 0.5);
    }
  };
  addBucket(tx(-0.42, 0.02), stY + 0.80, tz(-0.42, 0.02), white, true);
  addBucket(tx(0.36, -0.04), stY + 0.80, tz(0.36, -0.04), metal, false);
  addBucket(tx(-0.75, 0.52), stY + 0.05, tz(-0.75, 0.52), white, false);
  addBucket(tx(0.68, 0.48), stY + 0.05, tz(0.68, 0.48), metal, true);
  b.addBox(tx(0.02, 0.12), stY + 0.83, tz(0.02, 0.12), 0.36, 0.035, 0.05, brushRed, stYaw + 0.7);
  b.addBox(tx(0.20, 0.20), stY + 0.83, tz(0.20, 0.20), 0.14, 0.045, 0.14, white, stYaw + 0.7);

  // (c) Smooth rounded whitewashed trail-marker cairns along the foothill path
  for (const id of ['cairn-r', 'cairn-l']) {
    const sp = TRAILHEAD_PROPS.find((p) => p.id === id);
    const pos = basis.toWorld(sp.fwd, sp.right);
    const y = heightAt(pos.x, pos.z);
    const seed = id === 'cairn-r' ? 3.2 : 7.8;
    b.addSmoothBoulder(pos.x, y, pos.z, 0.56, 0.40, 0.50, stone, seed, 0.72);
    b.addSmoothBoulder(pos.x + 0.36, y, pos.z - 0.20, 0.38, 0.28, 0.34, stone, seed + 1.4, 0.58);
    b.addSmoothBoulder(pos.x - 0.10, y + 0.32, pos.z + 0.04, 0.32, 0.26, 0.30, stone, seed + 2.6, 0.88);
    b.addSmoothBoulder(pos.x - 0.05, y + 0.56, pos.z + 0.02, 0.20, 0.16, 0.18, stone, seed + 3.9, 0.96);
  }

  // (d) Rustic timber split-rail fence flanking the trailhead mouth
  const addFenceRun = (id0, id1) => {
    const p0 = basis.toWorld(TRAILHEAD_PROPS.find((p) => p.id === id0).fwd, TRAILHEAD_PROPS.find((p) => p.id === id0).right);
    const p1 = basis.toWorld(TRAILHEAD_PROPS.find((p) => p.id === id1).fwd, TRAILHEAD_PROPS.find((p) => p.id === id1).right);
    const segs = 3;
    const posts = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const x = p0.x + (p1.x - p0.x) * f;
      const z = p0.z + (p1.z - p0.z) * f;
      const y = heightAt(x, z);
      posts.push([x, y, z]);
      b.addBox(x, y + 0.56, z, 0.16, 1.24, 0.16, woodDark, toN);
    }
    for (let i = 0; i < segs; i++) {
      const [ax, ay, az] = posts[i], [bx, by, bz] = posts[i + 1];
      b.addTube(ax, ay + 0.92, az, bx, by + 0.92, bz, 0.052, 0.052, wood, 6);
      b.addTube(ax, ay + 0.48, az, bx, by + 0.48, bz, 0.052, 0.052, wood, 6);
    }
  };
  addFenceRun('fence-r0', 'fence-r1');
  addFenceRun('fence-l0', 'fence-l1');

  // (e) Hillside N Painting Camp & Whitewashed Switchback Trail Cairns on Peavine's rocky slope
  if (atSlope) {
    const campPos = atSlope(0.22, -0.14, new THREE.Vector3());
    const campYaw = toN + 0.35;
    const cc = Math.cos(campYaw), cs2 = Math.sin(campYaw);
    const cxW = (lx, lz) => campPos.x + lx * cc + lz * cs2;
    const czW = (lx, lz) => campPos.z - lx * cs2 + lz * cc;

    // Grounded painter's canvas tarp & whitewash staging apron right below the left leg of the N
    b.addBox(campPos.x, campPos.y + 0.25, campPos.z, 9.5, 0.35, 6.2, canvas, campYaw);
    b.addBox(cxW(-1.8, 0.7), campPos.y + 0.48, czW(-1.8, 0.7), 3.4, 0.10, 2.2, white, campYaw + 0.25);
    b.addBox(cxW(2.1, -0.6), campPos.y + 0.48, czW(2.1, -0.6), 2.5, 0.10, 1.9, white, campYaw - 0.35);

    // Timber hillside supply rack, stacked limewash buckets & long whitewash rollers resting on rocks
    b.addBox(cxW(0, -1.8), campPos.y + 1.35, czW(0, -1.8), 6.2, 0.32, 1.8, wood, campYaw);
    for (const lx of [-2.5, 2.5]) {
      b.addBox(cxW(lx, -1.8), campPos.y + 0.65, czW(lx, -1.8), 0.35, 1.4, 1.5, woodDark, campYaw);
    }
    const addHillBucket = (lx, lz, hOff, hex, withRoller = false) => {
      const bx = cxW(lx, lz), bz = czW(lx, lz), by = campPos.y + hOff;
      b.addTube(bx, by, bz, bx, by + 1.05, bz, 0.45, 0.52, hex, 10);
      b.addTube(bx, by + 0.96, bz, bx, by + 1.07, bz, 0.48, 0.48, white, 10);
      if (withRoller) {
        b.addTube(bx - 0.2, by + 0.9, bz, bx + 1.3, by + 3.4, bz + 0.5, 0.08, 0.07, wood, 6);
        b.addBox(bx - 0.2, by + 1.05, bz, 0.95, 0.28, 0.28, white, campYaw + 0.4);
      }
    };
    addHillBucket(-1.5, -1.7, 1.50, white, true);
    addHillBucket(0.4, -1.8, 1.50, metal, false);
    addHillBucket(1.9, -1.7, 1.50, white, true);
    addHillBucket(-2.8, 1.4, 0.30, white, false);
    addHillBucket(2.6, 1.3, 0.30, metal, true);
    // Wide whitewash broom / brush resting visibly across the drop-cloth
    b.addTube(cxW(-0.6, 1.0), campPos.y + 0.55, czW(-0.6, 1.0), cxW(1.8, 1.7), campPos.y + 0.65, czW(1.8, 1.7), 0.09, 0.08, brushRed, 6);
    b.addBox(cxW(2.0, 1.78), campPos.y + 0.65, czW(2.0, 1.78), 0.72, 0.28, 1.15, white, campYaw + 0.28);

    // Timber hillside work signpost beside the lower camp pointing uphill to the N
    const hsp = atSlope(0.06, -0.17, new THREE.Vector3());
    b.addBox(hsp.x, hsp.y + 2.4, hsp.z, 0.42, 5.0, 0.42, wood, boardYaw);
    b.addBox(hsp.x, hsp.y + 4.1, hsp.z, 3.2, 2.2, 0.24, slate, boardYaw);
    for (const fz of [0.14, -0.14]) {
      const lxW = (lx) => hsp.x + lx * cb + fz * sb;
      const lzW = (lx) => hsp.z - lx * sb + fz * cb;
      b.addBox(lxW(-0.70), hsp.y + 4.1, lzW(-0.70), 0.38, 1.45, 0.06, white, boardYaw);
      b.addBox(lxW(0.70), hsp.y + 4.1, lzW(0.70), 0.38, 1.45, 0.06, white, boardYaw);
      b.addBox(lxW(0), hsp.y + 4.1, lzW(0), 0.40, 1.75, 0.06, white, boardYaw, 0, fz > 0 ? 0.64 : -0.64);
    }

    // Three stacked whitewashed rock trail cairns stepping up the Peavine switchback path
    const cairnSpots = [
      [0.54, -0.74, 1.0, 2.1],
      [0.12, -0.44, 0.92, 4.7],
      [0.34, -0.16, 0.88, 6.4],
    ];
    for (const [cu, cv, sc, seed] of cairnSpots) {
      const cp = atSlope(cu, cv, new THREE.Vector3());
      b.addSmoothBoulder(cp.x, cp.y - 0.4, cp.z, 2.3 * sc, 1.5 * sc, 2.0 * sc, stone, seed, 0.72);
      b.addSmoothBoulder(cp.x + 1.4 * sc, cp.y - 0.4, cp.z - 0.8 * sc, 1.6 * sc, 1.1 * sc, 1.5 * sc, stone, seed + 1.3, 0.58);
      b.addSmoothBoulder(cp.x - 0.3 * sc, cp.y + 0.8 * sc, cp.z + 0.2 * sc, 1.35 * sc, 1.05 * sc, 1.25 * sc, stone, seed + 2.7, 0.88);
      b.addSmoothBoulder(cp.x - 0.1 * sc, cp.y + 1.75 * sc, cp.z + 0.1 * sc, 0.85 * sc, 0.68 * sc, 0.80 * sc, stone, seed + 3.9, 0.96);
    }
  }

  return { geometry: b.build('color'), lanternPos: new THREE.Vector3(spPos.x, spY + 3.38, spPos.z) };
}

// ---------- 4. Sculpted Avatar-Style Fellow Hillside Painters (matching src/avatar/geo.js aesthetic) ----------

function buildPainterGeometry(THREE, spec) {
  const b = createPartBuilder(THREE);
  const { coat, pants, pack, skin, hair, pose } = spec;
  const boot = 0x3b2d23;
  const white = 0xf5f2ea;
  const wood = 0x7a593c;

  // Rounded hiking boots & cylindrical legs (standing cleanly at y = 0..0.82)
  b.addSphere(-0.11, 0.07, 0.03, 0.085, boot, 0.95, 0.85, 1.45, 8, 6);
  b.addSphere(0.11, 0.07, 0.03, 0.085, boot, 0.95, 0.85, 1.45, 8, 6);
  b.addTube(-0.11, 0.10, 0, -0.10, 0.84, 0, 0.068, 0.082, pants, 8);
  b.addTube(0.11, 0.10, 0, 0.10, 0.84, 0, 0.068, 0.082, pants, 8);
  // Pelvis / hip blend
  b.addSphere(0, 0.84, 0, 0.16, pants, 1.25, 0.72, 0.82, 10, 6);

  // Tapered sculpted torso hoodie/jacket + rounded shoulders
  b.addTube(0, 0.84, 0, 0, 1.40, 0, 0.17, 0.20, coat, 10);
  b.addSphere(0, 1.38, 0, 0.19, coat, 1.28, 0.52, 0.78, 10, 6);
  // Rounded hiking daypack on back (-z is back, +z is forward)
  b.addSphere(0, 1.15, -0.19, 0.18, pack, 0.98, 1.32, 0.62, 10, 8);
  b.addSphere(0, 1.03, -0.25, 0.12, pack, 1.10, 0.78, 0.45, 8, 6, 0.92);

  // Neck, smooth spherical head & contoured hair cap (tilted slightly up toward Peavine Peak)
  b.addTube(0, 1.41, 0.01, 0, 1.50, 0.02, 0.055, 0.052, skin, 8);
  b.addSphere(0, 1.61, 0.02, 0.125, skin, 0.96, 1.04, 0.98, 12, 10);
  b.addSphere(0, 1.66, -0.01, 0.132, hair, 1.02, 0.82, 1.04, 10, 8);
  b.addSphere(0, 1.58, -0.07, 0.118, hair, 1.00, 0.92, 0.65, 10, 6);

  // Smooth tubular arms & hands + painting gear
  if (pose === 'roller') {
    b.addTube(-0.23, 1.36, 0, -0.27, 0.92, 0.08, 0.052, 0.044, coat, 7);
    b.addSphere(-0.27, 0.90, 0.09, 0.045, skin, 1, 1, 1, 6, 5);
    b.addTube(0.23, 1.36, 0, 0.30, 1.14, 0.22, 0.052, 0.045, coat, 7);
    b.addSphere(0.31, 1.13, 0.23, 0.046, skin, 1, 1, 1, 6, 5);
    // Long-handled whitewash roller held comfortably beside shoulder
    b.addTube(0.30, 0.10, 0.20, 0.36, 1.98, 0.28, 0.022, 0.020, wood, 6);
    b.addTube(0.24, 2.00, 0.28, 0.48, 2.00, 0.28, 0.048, 0.048, white, 8);
  } else if (pose === 'bucket') {
    b.addTube(-0.23, 1.36, 0, -0.30, 0.86, 0.04, 0.052, 0.044, coat, 7);
    b.addSphere(-0.30, 0.84, 0.04, 0.045, skin, 1, 1, 1, 6, 5);
    b.addTube(0.23, 1.36, 0, 0.26, 0.94, 0.10, 0.052, 0.044, coat, 7);
    b.addSphere(0.26, 0.92, 0.11, 0.045, skin, 1, 1, 1, 6, 5);
    // Carrying a 5-gallon whitewash bucket in left hand
    b.addTube(-0.33, 0.40, 0.04, -0.33, 0.76, 0.04, 0.135, 0.155, white, 10);
    b.addTube(-0.33, 0.71, 0.04, -0.33, 0.75, 0.04, 0.145, 0.145, 0xffffff, 10);
  } else {
    b.addTube(-0.23, 1.36, 0, -0.26, 0.92, 0.04, 0.052, 0.044, coat, 7);
    b.addSphere(-0.26, 0.90, 0.05, 0.045, skin, 1, 1, 1, 6, 5);
    // Right hand raised gently shading eyes while looking up at the freshly painted N
    b.addTube(0.23, 1.36, 0, 0.24, 1.56, 0.16, 0.052, 0.044, coat, 7);
    b.addSphere(0.22, 1.58, 0.17, 0.045, skin, 1, 1, 1, 6, 5);
  }

  return b.build('color');
}

// ---------- 5. Smooth Weathered Granite Boulders & Organic October Rabbitbrush / Sagebrush ----------

function buildUnitBoulderGeometry(THREE) {
  const geo = new THREE.IcosahedronGeometry(0.76, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 1 + 0.18 * Math.sin(x * 3.1 + 1.4) * Math.cos(z * 2.9 - 0.8)
      + 0.09 * Math.sin(y * 4.5 + x * 2.2);
    x *= n * 1.12;
    y = (y * n + 0.20) * 0.72;
    z *= n * 0.96;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) + 0.35) / 1.05));
    const k = 0.62 + 0.42 * t;
    col[i * 3] = k; col[i * 3 + 1] = k; col[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

function buildUnitBrushGeometry(THREE) {
  // Smooth organic multi-lobe desert shrub (soft canopy normals -> zero crystal facets, matches real skin trees!)
  const lobes = [
    [0, 0.44, 0, 0.48, 0.36, 0.46],
    [0.34, 0.34, 0.22, 0.36, 0.28, 0.34],
    [-0.32, 0.36, 0.18, 0.38, 0.30, 0.34],
    [0.14, 0.32, -0.32, 0.35, 0.28, 0.36],
    [-0.24, 0.30, -0.26, 0.34, 0.26, 0.33],
    [0.06, 0.56, 0.08, 0.32, 0.24, 0.30],
    [-0.14, 0.50, -0.06, 0.28, 0.22, 0.28],
  ];
  const pos = [];
  const norm = [];
  const col = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const canopyCenter = new THREE.Vector3(0, 0.28, 0);

  for (let li = 0; li < lobes.length; li++) {
    const [cx, cy, cz, rx, ry, rz] = lobes[li];
    const s = new THREE.SphereGeometry(1, 8, 6).toNonIndexed();
    const pAttr = s.attributes.position;
    for (let i = 0; i < pAttr.count; i++) {
      const px = pAttr.getX(i), py = pAttr.getY(i), pz = pAttr.getZ(i);
      const jitter = 1 + 0.12 * Math.sin(px * 5.2 + li * 2.1) * Math.cos(pz * 4.7 - li);
      v.set(cx + px * rx * jitter, cy + py * ry * jitter, cz + pz * rz * jitter);
      // Soft blended radial canopy normal (the same botanical shading trick that gives real foliage soft volume)
      n.subVectors(v, canopyCenter).normalize();
      n.y = n.y * 0.75 + 0.35;
      n.normalize();
      const hFrac = Math.max(0, Math.min(1, v.y / 0.78));
      const leafDither = 0.92 + 0.14 * Math.sin(v.x * 18 + v.z * 21 + li);
      // Shaded woody-olive base transitioning to bright sunlit October blooms at crown tips
      const r = (0.44 + 0.64 * hFrac) * leafDither;
      const g = (0.46 + 0.60 * hFrac) * leafDither;
      const b = (0.40 + 0.52 * hFrac) * leafDither;
      pos.push(v.x, v.y, v.z);
      norm.push(n.x, n.y, n.z);
      col.push(r, g, b);
    }
    s.dispose();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

// ---------- Main Factory ----------

export function createOctoberPayoff(engine, opts = {}) {
  const THREE = engine?.ctx?.THREE;
  const scene = engine?.scene || engine?.ctx?.scene;
  const heightAt = engine?.ctx?.heightAt;
  if (!THREE || !scene || typeof heightAt !== 'function') {
    throw new Error('october payoff: engine with ctx.THREE, scene and ctx.heightAt is required');
  }

  const world = engine.ctx?.world || engine.world;
  const node = opts.hillside
    || (world?.meta?.backdrop || []).find((b) => b.kind === 'hillside-letter')
    || HILLSIDE_N_FALLBACK;
  const trailhead = opts.trailhead || TRAILHEAD;
  const quality = engine.quality || engine.ctx?.quality || 'high';
  const sub = quality === 'low' ? 6 : 10;

  // Match the exact triangulated far-terrain surface rendered by terrain.js / real/ground/terrain.js
  // (cell * stride, diagonal (a,c,b)/(b,c,d)) so the hillside N hugs Peavine cleanly with zero clipping or floating.
  const farMeta = world?.meta?.far;
  const farStride = quality === 'low' ? 3 : 2;
  const farSurfaceAt = (farMeta && Number.isFinite(farMeta.cell) && Number.isFinite(farMeta.x0))
    ? (x, z) => {
      const fcell = farMeta.cell * farStride;
      const gx = (x - farMeta.x0) / fcell;
      const gz = (z - farMeta.z0) / fcell;
      const ix = Math.floor(gx);
      const iz = Math.floor(gz);
      const fx = gx - ix;
      const fz = gz - iz;
      const x0 = farMeta.x0 + ix * fcell;
      const z0 = farMeta.z0 + iz * fcell;
      const ha = heightAt(x0, z0);
      const hb = heightAt(x0 + fcell, z0);
      const hc = heightAt(x0, z0 + fcell);
      const hd = heightAt(x0 + fcell, z0 + fcell);
      return fx + fz <= 1
        ? ha + fx * (hb - ha) + fz * (hc - ha)
        : hd + (1 - fx) * (hc - hd) + (1 - fz) * (hb - hd);
    }
    : heightAt;

  // Hide legacy plain white N and/or paintn's flat N while our richer procedural hillside N is mounted
  const oldBackdropN = scene.getObjectByName('the-n');
  const oldBackdropVisible = oldBackdropN ? oldBackdropN.visible : null;
  if (oldBackdropN) oldBackdropN.visible = false;

  // The standalone renderer changes its marker visibility every frame. Hide its
  // parent so both the marker and its sibling ring follow October's lifetime.
  let sharedHill = null;
  let sharedVisible = false;
  function hideSharedHill() {
    const hill = scene.getObjectByName('paintn');
    if (!hill || hill === sharedHill) return;
    sharedHill = hill;
    sharedVisible = hill.visible;
    hill.visible = false;
  }
  hideSharedHill();

  const group = new THREE.Group();
  group.name = GROUP_NAME;
  scene.add(group);

  // ---- Hillside N basis draped directly along Peavine Peak's real sun-facing slope
  // Oriented toward the north-campus / Mackay Stadium / trailhead vista midpoint (ESE, ~19 deg) so the block N
  // reads crisply and symmetrically from both north campus and the trailhead while hugging Peavine's true slope.
  const cx = node.x, cz = node.z;
  const toCampus = new THREE.Vector2(trailhead.x - cx + 200, trailhead.z - cz + 120).normalize();
  const nRight = new THREE.Vector3(toCampus.y, 0, -toCampus.x);
  const nAway = new THREE.Vector3(-toCampus.x, 0, -toCampus.y);
  // Conforms directly to the rendered Peavine Peak far-terrain mesh (+3.4 m clearance) and sits strictly below
  // the local ridge crest so mountain rock rises cleanly behind the top of all three strokes.
  const atGround = (u, v, out = new THREE.Vector3()) => {
    const up = (v - 0.5) * LETTER_DIMS.L + LETTER_DIMS.vOffset;
    const x = cx + nRight.x * (u - 0.5) * LETTER_DIMS.W + nAway.x * up;
    const z = cz + nRight.z * (u - 0.5) * LETTER_DIMS.W + nAway.z * up;
    const y = farSurfaceAt(x, z) + LETTER_DIMS.lift;
    return out.set(x, y, z);
  };
  const atSlope = (u, v, out = new THREE.Vector3()) => {
    const up = (v - 0.5) * LETTER_DIMS.L + LETTER_DIMS.vOffset;
    const x = cx + nRight.x * (u - 0.5) * LETTER_DIMS.W + nAway.x * up;
    const z = cz + nRight.z * (u - 0.5) * LETTER_DIMS.W + nAway.z * up;
    const y = farSurfaceAt(x, z) + SLOPE_LIFT;
    return out.set(x, y, z);
  };
  const letterCentre = atGround(0.5, 0.5, new THREE.Vector3());
  const basis = trailheadBasis(trailhead, { x: cx, z: cz });

  // Shared atmosphere uniforms synced once per frame across both Peavine shaders
  const sharedAtm = {
    uSunDir: { value: new THREE.Vector3(0.45, 0.72, 0.52).normalize() },
    uSunColor: { value: new THREE.Color(0xfff1dc) },
    uHemiSky: { value: new THREE.Color(0x95b8e8) },
    uHemiGround: { value: new THREE.Color(0x6e5c48) },
    uNight: { value: 0 },
    uFogColor: { value: new THREE.Color(0xaec4dc) },
    uFogDensity: { value: 0.00028 },
  };

  // ---- Draw 1: Draped Rocky Peavine Mountain Slope Apron & Foothill Approach Trail
  const slopeSegs = quality === 'low' ? 20 : 28;
  const slopeGeo = buildHillsideSlopeGeometry(THREE, atSlope, heightAt, slopeSegs, slopeSegs);
  const slopeMat = new THREE.ShaderMaterial({
    vertexShader: HILLSIDE_SLOPE_VS,
    fragmentShader: HILLSIDE_SLOPE_FS,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -4,
    uniforms: { ...sharedAtm },
  });
  const slopeMesh = new THREE.Mesh(slopeGeo, slopeMat);
  slopeMesh.name = 'october:hillside-slope';
  slopeMesh.frustumCulled = false;
  slopeMesh.castShadow = false;
  slopeMesh.receiveShadow = false;
  slopeMesh.renderOrder = 1;
  group.add(slopeMesh);

  // ---- Draw 2: Terrain-Draped 12-Patch Whitewashed-Rock Hillside N + Procedural Brush Stroke Map
  const patchUniform = new Float32Array(PATCHES);
  const recentUniform = new Float32Array(PATCHES);
  const strokeBytes = new Uint8Array(GRID_W * GRID_H * 4);
  const strokeTex = new THREE.DataTexture(strokeBytes, GRID_W, GRID_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  strokeTex.flipY = false;
  strokeTex.wrapS = strokeTex.wrapT = THREE.ClampToEdgeWrapping;
  strokeTex.minFilter = THREE.LinearFilter;
  strokeTex.magFilter = THREE.LinearFilter;
  strokeTex.generateMipmaps = false;
  strokeTex.needsUpdate = true;

  const nGeo = buildHillsideNGeometry(THREE, atGround, heightAt, sub);
  const nMat = new THREE.ShaderMaterial({
    vertexShader: HILLSIDE_N_VS,
    fragmentShader: HILLSIDE_N_FS,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -8,
    uniforms: {
      ...sharedAtm,
      uPatches: { value: patchUniform },
      uRecent: { value: recentUniform },
      uStrokeTex: { value: strokeTex },
      uHasStrokeTex: { value: 0 },
      uTime: { value: 0 },
    },
  });
  const nMesh = new THREE.Mesh(nGeo, nMat);
  nMesh.name = 'october:hillside-n';
  nMesh.frustumCulled = false;
  nMesh.castShadow = false;
  nMesh.receiveShadow = false;
  nMesh.renderOrder = 2;
  group.add(nMesh);

  // ---- Draw 3: Trailhead Signpost (facing player), Cairn, Painting Station, Fence & Hillside Camp
  const { geometry: propsGeo, lanternPos } = buildTrailheadPropsGeometry(THREE, heightAt, basis, letterCentre, atSlope);
  const propsMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.05 });
  const propsMesh = new THREE.Mesh(propsGeo, propsMat);
  propsMesh.name = 'october:trailhead-props';
  propsMesh.frustumCulled = false;
  propsMesh.castShadow = true;
  propsMesh.receiveShadow = true;
  group.add(propsMesh);

  // ---- Draw 4: Trailhead Solar Lantern Glow Glass
  const lanternGeo = new THREE.BoxGeometry(0.20, 0.24, 0.20);
  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xfff0c8,
    emissive: 0xffbf5c,
    emissiveIntensity: 0.3,
    roughness: 0.45,
  });
  const lanternMesh = new THREE.Mesh(lanternGeo, lanternMat);
  lanternMesh.name = 'october:trailhead-lantern';
  lanternMesh.position.copy(lanternPos);
  group.add(lanternMesh);

  // ---- Draw 5: Sculpted Fellow Hillside Painters (3 at trailhead + 6 on Peavine N slope & camp)
  const painterSpecs = TRAILHEAD_PROPS.filter((p) => p.kind === 'painter');
  const painterParts = [];
  const pushPainter = (spec, wx, wy, wz, yaw, scale = 1) => {
    const g = buildPainterGeometry(THREE, spec);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(wx, wy, wz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
      new THREE.Vector3(scale, scale, scale),
    );
    g.applyMatrix4(m);
    painterParts.push(g);
  };
  for (const sp of painterSpecs) {
    const pos = basis.toWorld(sp.fwd, sp.right);
    const y = heightAt(pos.x, pos.z);
    const yaw = Math.atan2(cx - pos.x, cz - pos.z) + (sp.id === 'painter-a' ? -0.40 : sp.id === 'painter-b' ? 0.28 : 0.08);
    pushPainter(sp, pos.x, y, pos.z, yaw, 1.0);
  }
  const terraceSpots = [
    [0.14, 0.14, 0x3a5d8a, 'roller', false],
    [0.44, 0.42, 0x944330, 'bucket', false],
    [0.78, 0.24, 0x465e44, 'roller', false],
    [0.84, 0.68, 0x704c7a, 'look', false],
    [0.18, -0.11, 0x294b75, 'roller', true],
    [0.27, -0.15, 0xa34c33, 'bucket', true],
  ];
  for (let i = 0; i < terraceSpots.length; i++) {
    const [u, v, coat, pose, onCamp] = terraceSpots[i];
    const p = onCamp ? atSlope(u, v, new THREE.Vector3()) : atGround(u, v, new THREE.Vector3());
    const yaw = Math.atan2(-toCampus.x, -toCampus.y) + (onCamp ? (i % 2 === 0 ? 0.35 : -0.3) : 0);
    pushPainter({ coat, pants: 0x323b4a, pack: 0xb86632, skin: 0xd9a782, hair: 0x2a201a, pose }, p.x, p.y + 0.1, p.z, yaw, onCamp ? 2.2 : 1.7);
  }
  let pVerts = 0;
  for (const g of painterParts) pVerts += g.attributes.position.count;
  const pPos = new Float32Array(pVerts * 3);
  const pNrm = new Float32Array(pVerts * 3);
  const pCol = new Float32Array(pVerts * 3);
  let pOff = 0;
  for (const g of painterParts) {
    pPos.set(g.attributes.position.array, pOff * 3);
    pNrm.set(g.attributes.normal.array, pOff * 3);
    pCol.set(g.attributes.color.array, pOff * 3);
    pOff += g.attributes.position.count;
    g.dispose();
  }
  const paintersGeo = new THREE.BufferGeometry();
  paintersGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  paintersGeo.setAttribute('normal', new THREE.BufferAttribute(pNrm, 3));
  paintersGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  paintersGeo.computeBoundingSphere();
  const paintersMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.02 });
  const paintersMesh = new THREE.Mesh(paintersGeo, paintersMat);
  paintersMesh.name = 'october:painters';
  paintersMesh.frustumCulled = false;
  paintersMesh.castShadow = true;
  paintersMesh.receiveShadow = true;
  group.add(paintersMesh);

  // ---- Draw 6: Instanced Smooth Weathered Granite Boulders (trailhead + Peavine rocky slope)
  const boulderItems = [];
  for (const n of TRAILHEAD_NATURE) {
    if (n.kind !== 'boulder') continue;
    const pos = basis.toWorld(n.fwd, n.right);
    boulderItems.push({ x: pos.x, y: heightAt(pos.x, pos.z) - 0.12, z: pos.z, sx: n.s, sy: n.s * 0.78, sz: n.s * 0.92, rot: n.fwd * 0.7, white: n.white, dark: false });
  }
  const tmpSlope = new THREE.Vector3();
  for (const n of HILLSIDE_SLOPE_NATURE) {
    if (n.kind !== 'boulder') continue;
    atSlope(n.u, n.v, tmpSlope);
    boulderItems.push({ x: tmpSlope.x, y: tmpSlope.y - n.s * 0.20, z: tmpSlope.z, sx: n.s * 1.15, sy: n.s * 0.74, sz: n.s * 0.98, rot: n.u * 4.3 + n.v * 2.9, white: n.white, dark: true });
  }
  const boulderGeo = buildUnitBoulderGeometry(THREE);
  const boulderMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02 });
  const boulderMesh = new THREE.InstancedMesh(boulderGeo, boulderMat, boulderItems.length);
  boulderMesh.name = 'october:boulders';
  boulderMesh.frustumCulled = false;
  boulderMesh.castShadow = false;
  boulderMesh.receiveShadow = true;
  const dummyMat = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const dummyCol = new THREE.Color();
  const graniteA = new THREE.Color(0x94897c);
  const graniteB = new THREE.Color(0x807569);
  const peavineRockA = new THREE.Color(0x887c70);
  const peavineRockB = new THREE.Color(0x74685d);
  const whiteTint = new THREE.Color(0xeeebe2);
  for (let i = 0; i < boulderItems.length; i++) {
    const it = boulderItems[i];
    dummyPos.set(it.x, it.y, it.z);
    dummyQuat.setFromEuler(new THREE.Euler(0, it.rot, 0));
    dummyScale.set(it.sx, it.sy, it.sz);
    dummyMat.compose(dummyPos, dummyQuat, dummyScale);
    boulderMesh.setMatrixAt(i, dummyMat);
    const base = it.dark ? (i % 2 === 0 ? peavineRockA : peavineRockB) : (i % 2 === 0 ? graniteA : graniteB);
    dummyCol.copy(base).lerp(whiteTint, it.white);
    boulderMesh.setColorAt(i, dummyCol);
  }
  boulderMesh.instanceMatrix.needsUpdate = true;
  if (boulderMesh.instanceColor) boulderMesh.instanceColor.needsUpdate = true;
  group.add(boulderMesh);

  // ---- Draw 7: Instanced Soft-Canopy October Golden Rabbitbrush & Silvery Sagebrush (trailhead + Peavine slope)
  const brushItems = [];
  for (const n of TRAILHEAD_NATURE) {
    if (n.kind !== 'rabbit' && n.kind !== 'sage') continue;
    const pos = basis.toWorld(n.fwd, n.right);
    brushItems.push({ x: pos.x, y: heightAt(pos.x, pos.z) - 0.10, z: pos.z, s: n.s, rot: n.fwd * 1.1 + n.right, kind: n.kind });
  }
  for (const n of HILLSIDE_SLOPE_NATURE) {
    if (n.kind !== 'rabbit' && n.kind !== 'sage') continue;
    atSlope(n.u, n.v, tmpSlope);
    brushItems.push({ x: tmpSlope.x, y: tmpSlope.y - n.s * 0.18, z: tmpSlope.z, s: n.s, rot: n.u * 5.7 + n.v * 3.1, kind: n.kind });
  }
  const brushGeo = buildUnitBrushGeometry(THREE);
  const brushMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.0 });
  const brushMesh = new THREE.InstancedMesh(brushGeo, brushMat, brushItems.length);
  brushMesh.name = 'october:brush';
  brushMesh.frustumCulled = false;
  brushMesh.castShadow = false;
  brushMesh.receiveShadow = true;
  const rabbitGoldA = new THREE.Color(0xb69148); // natural Nevada October rubber rabbitbrush
  const rabbitGoldB = new THREE.Color(0xa37f3c);
  const sageGreenA = new THREE.Color(0x7a8870);  // high-desert silver sagebrush
  const sageGreenB = new THREE.Color(0x697861);
  for (let i = 0; i < brushItems.length; i++) {
    const it = brushItems[i];
    dummyPos.set(it.x, it.y, it.z);
    dummyQuat.setFromEuler(new THREE.Euler(0, it.rot, 0));
    dummyScale.set(it.s * 1.15, it.s * 0.90, it.s * 1.08);
    dummyMat.compose(dummyPos, dummyQuat, dummyScale);
    brushMesh.setMatrixAt(i, dummyMat);
    if (it.kind === 'rabbit') dummyCol.copy(i % 2 === 0 ? rabbitGoldA : rabbitGoldB);
    else dummyCol.copy(i % 2 === 0 ? sageGreenA : sageGreenB);
    brushMesh.setColorAt(i, dummyCol);
  }
  brushMesh.instanceMatrix.needsUpdate = true;
  if (brushMesh.instanceColor) brushMesh.instanceColor.needsUpdate = true;
  group.add(brushMesh);

  // ---- Draw 8: Subtle Whitewashed Chalk Ring at TRAILHEAD (hidden after completion)
  const ringGeo = new THREE.RingGeometry(1.55, 1.88, 36);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xf6f3ea,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(ringGeo, ringMat);
  ringMesh.name = 'october:trail-ring';
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.set(trailhead.x, heightAt(trailhead.x, trailhead.z) + 0.14, trailhead.z);
  ringMesh.renderOrder = 2;
  group.add(ringMesh);

  // ---- Live state & animation
  let elapsed = 0;
  let completed = false;
  let disposed = false;

  function setPatches(levels, recentGains = null, strokeData = null) {
    if (disposed || !Array.isArray(levels)) return;
    for (let i = 0; i < PATCHES; i++) {
      const v = Number(levels[i]);
      patchUniform[i] = Number.isFinite(v) ? Math.max(0, Math.min(1, v / GOAL)) : 0;
      const g = recentGains ? Number(recentGains[i]) : 0;
      recentUniform[i] = Number.isFinite(g) && g > 0 ? Math.min(1, g / 20) : 0;
    }
    const coat = strokeData?.coat;
    const spill = strokeData?.spill;
    if (coat && coat.length >= GRID_W * GRID_H) {
      let anyStroke = false;
      for (let k = 0; k < GRID_W * GRID_H; k++) {
        const c = Math.max(0, Math.min(1, Number(coat[k]) || 0));
        const s = spill && spill.length > k ? Math.max(0, Math.min(1, Number(spill[k]) || 0)) : 0;
        if (c > 0.01) anyStroke = true;
        strokeBytes[k * 4] = Math.round(c * 255);
        strokeBytes[k * 4 + 1] = Math.round(s * 255);
        strokeBytes[k * 4 + 2] = 0;
        strokeBytes[k * 4 + 3] = 255;
      }
      nMat.uniforms.uHasStrokeTex.value = anyStroke ? 1 : 0;
      strokeTex.needsUpdate = true;
    } else if (strokeData === null && nMat.uniforms.uHasStrokeTex.value > 0) {
      strokeBytes.fill(0);
      nMat.uniforms.uHasStrokeTex.value = 0;
      strokeTex.needsUpdate = true;
    }
  }

  function setCompleted(done) {
    completed = !!done;
    ringMesh.visible = !completed;
  }

  function syncAtmosphere() {
    const atm = engine.atmosphere?.getState?.() || engine.ctx?.getAtmosphere?.() || null;
    const nf = typeof engine.ctx?.nightFactor === 'function'
      ? Math.max(0, Math.min(1, engine.ctx.nightFactor()))
      : (atm && Number.isFinite(atm.sunElevationDeg) ? Math.max(0, Math.min(1, (-atm.sunElevationDeg + 2) / 14)) : 0);
    sharedAtm.uNight.value = nf;
    if (atm?.sunDir) {
      sharedAtm.uSunDir.value.set(atm.sunDir.x, atm.sunDir.y, atm.sunDir.z).normalize();
    }
    if (engine.atmosphere?.sunLight?.color) {
      const sInt = Number.isFinite(engine.atmosphere.sunLight.intensity) ? Math.min(2.4, Math.max(0.15, engine.atmosphere.sunLight.intensity)) : 1.3;
      sharedAtm.uSunColor.value.copy(engine.atmosphere.sunLight.color).multiplyScalar(sInt);
    } else if (nf > 0.4) {
      sharedAtm.uSunColor.value.setHex(0xb8cef2).multiplyScalar(0.65);
    } else {
      sharedAtm.uSunColor.value.setHex(0xfff1dc).multiplyScalar(1.45);
    }
    if (engine.atmosphere?.hemiLight?.color) {
      const hInt = Number.isFinite(engine.atmosphere.hemiLight.intensity) ? Math.min(1.6, Math.max(0.3, engine.atmosphere.hemiLight.intensity)) : 0.9;
      sharedAtm.uHemiSky.value.copy(engine.atmosphere.hemiLight.color).multiplyScalar(hInt);
      sharedAtm.uHemiGround.value.copy(engine.atmosphere.hemiLight.groundColor).multiplyScalar(hInt);
    }
    if (scene.fog?.color) {
      sharedAtm.uFogColor.value.copy(scene.fog.color);
      if (Number.isFinite(scene.fog.density)) sharedAtm.uFogDensity.value = scene.fog.density;
    }
    lanternMat.emissiveIntensity = 0.25 + 2.4 * nf;
    return nf;
  }

  function update(dt = 0) {
    if (disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    elapsed += step;
    nMat.uniforms.uTime.value = elapsed;
    const nf = syncAtmosphere();
    if (!completed && ringMesh.visible) {
      const s = 1 + 0.05 * Math.sin(elapsed * 2.2);
      ringMesh.scale.set(s, s, 1);
      ringMat.opacity = 0.36 + 0.18 * Math.sin(elapsed * 2.2) + 0.2 * nf;
    }
  }

  syncAtmosphere();

  function front(d) {
    const foot = atGround(0.5, 0, new THREE.Vector3());
    const v = new THREE.Vector3(foot.x, 0, foot.z).addScaledVector(nAway, -d);
    v.y = heightAt(v.x, v.z);
    return v;
  }

  // Uphill Peavine Peak overlook pose for the bottom completion-card moment on both portrait phone and desktop.
  // Stands uphill above the N looking downhill SE across the freshly painted block N straight over the real UNR
  // campus (Mackay Stadium, Church Fine Arts, The Quad), downtown Reno, Truckee Meadows valley, and sky horizon.
  // Because capital N has 180-degree rotational symmetry, viewing from uphill keeps the N properly legible
  // (vertical stems left/right, diagonal running top-left to bottom-right) with zero reversed-letter cheat.
  function overlookPose(portrait = false) {
    const d = portrait ? 405 : 355;
    const r = portrait ? 85 : 42;
    const dy = portrait ? 255 : 214;
    const lookD = portrait ? -380 : -360;
    const lookR = portrait ? -165 : -175;
    const lookY = portrait ? -104 : -96;
    const pos = new THREE.Vector3(
      cx + nAway.x * d + nRight.x * r,
      letterCentre.y + dy,
      cz + nAway.z * d + nRight.z * r,
    );
    const minGround = Math.max(farSurfaceAt(pos.x, pos.z), heightAt(pos.x, pos.z)) + 6;
    if (pos.y < minGround) pos.y = minGround;
    const look = new THREE.Vector3(
      cx + nAway.x * lookD + nRight.x * lookR,
      letterCentre.y + lookY,
      cz + nAway.z * lookD + nRight.z * lookR,
    );
    return { pos, look };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.remove(group);
    strokeTex.dispose();
    for (const mesh of [slopeMesh, nMesh, propsMesh, lanternMesh, paintersMesh, boulderMesh, brushMesh, ringMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      if (mesh.isInstancedMesh) mesh.dispose();
    }
    if (sharedHill) sharedHill.visible = sharedVisible;
    // A standalone hill attached during October now owns the plain backdrop.
    if (oldBackdropN && !scene.getObjectByName('paintn')) oldBackdropN.visible = oldBackdropVisible;
  }

  return {
    group,
    letterCentre,
    trailhead: { x: trailhead.x, z: trailhead.z },
    basis,
    front,
    overlookPose,
    hideSharedHill,
    setPatches,
    setCompleted,
    update,
    stats: () => ({
      visible: group.visible,
      drawCalls: group.children.filter((c) => c.visible).length,
      completed,
    }),
    dispose,
  };
}
