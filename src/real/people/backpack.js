// A student's backpack built in code (no logos): a sack with a round top on a flat back panel, a front pocket, two
// zips, a darker base, a grab loop, and two padded shoulder straps that run over the wearer's own shoulders and back
// under the arms. Attached to the person's upper spine in the bind pose so it moves with the torso. One mesh, one
// draw: the darker parts are vertex colours on the pack's colour.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const PACK_COLOURS = [0x24303f, 0x1d1f22, 0x4a4f57, 0x5b2a26, 0x3e4a35, 0x1f3a5f, 0x6b6f75, 0x2d2a3a];

// The pack's own frame: the origin in the middle of the back panel, x to the wearer's right, y up, z away from the
// back. It hangs with its middle `DROP` under the spine joint it is tied to.
const DROP = 0.12, TOP = 0.23, BOTTOM = -0.21;
// tones on the pack's colour (most packs are dark: the pocket and the zips are lighter, so they read at dusk)
const TONE = { cloth: 1, pocket: 1.45, base: 0.5, strap: 0.62, zip: 2.3, web: 0.42, back: 0.55 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
/** a quarter circle: 0 at t = 0, 1 from t = r on */
const quarter = (t, r) => Math.sqrt(Math.max(0, 1 - (1 - Math.min(1, t / r)) ** 2));

// The sacks. Each is a surface over (t: bottom 0 .. top 1, u: the wearer's left 0 .. right 1), standing on the plane
// z = z0: a squarish section of half-width w(t) and depth d(t). Both close to a line at the bottom and the top.
const MAIN = {
  y0: BOTTOM, y1: TOP, z0: 0,
  w: (t) => 0.15 * (1 - 0.12 * t) * (0.8 + 0.2 * quarter(t, 0.1)) * (0.55 + 0.45 * quarter(1 - t, 0.2)),
  d: (t) => (0.155 - 0.06 * smooth(t)) * quarter(t, 0.1) * quarter(1 - t, 0.22),
};
const POCKET = {
  y0: -0.185, y1: 0.045, z0: 0.085,
  w: (t) => 0.105 * (0.8 + 0.2 * quarter(t, 0.14)) * (0.72 + 0.28 * quarter(1 - t, 0.3)),
  d: (t) => (0.098 - 0.035 * t) * quarter(t, 0.12) * quarter(1 - t, 0.25),
};
function sackPoint(S, t, u, out) {
  const a = Math.PI * u, c = Math.cos(a), s = Math.sin(a);
  return out.set(-S.w(t) * Math.sign(c) * Math.abs(c) ** 0.6, S.y0 + (S.y1 - S.y0) * t, S.z0 + S.d(t) * Math.max(0, s) ** 0.55);
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
/** the surface's outward direction at (t, u) */
function sackNormal(S, t, u, out) {
  const e = 0.01;
  sackPoint(S, t, Math.min(1, u + e), _a).sub(sackPoint(S, t, Math.max(0, u - e), _b));
  sackPoint(S, Math.min(1, t + e), u, _c).sub(sackPoint(S, Math.max(0, t - e), u, _d));
  return out.crossVectors(_a, _c).normalize();
}

/** one geometry of the named parts, in order; `userData.parts` keeps where each one's points are ([first, count]) */
function merged(parts) {
  const g = mergeGeometries(Object.values(parts)), at = {};
  let first = 0;
  for (const [name, p] of Object.entries(parts)) {
    for (const [sub, [f, n]] of Object.entries(p.userData.parts || { '': [0, p.getAttribute('position').count] })) at[sub || name] = [first + f, n];
    first += p.getAttribute('position').count;
  }
  g.userData.parts = at;
  return g;
}
/** an indexed geometry of positions and tones (a grey per point, multiplied into the pack's colour) */
function build(pos, tone, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const col = new Float32Array(tone.length * 3);
  for (let i = 0; i < tone.length; i++) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = tone[i];
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** `rows`: [t, tone] bottom to top (a t given twice makes a sharp line between two tones: no faces between the two) */
function sack(S, rows, segs) {
  const pos = [], tone = [], idx = [], v = new THREE.Vector3();
  for (const [t, k] of rows) for (let i = 0; i <= segs; i++) { sackPoint(S, t, i / segs, v); pos.push(v.x, v.y, v.z); tone.push(k); }
  for (let j = 0; j < rows.length - 1; j++) if (rows[j + 1][0] > rows[j][0]) for (let i = 0; i < segs; i++) {
    const a = j * (segs + 1) + i, b = a + 1, c = a + segs + 1, e = c + 1;
    idx.push(a, b, c, b, e, c);
  }
  return build(pos, tone, idx);
}
/** the flat panel the sack stands on (z = z0, facing the wearer): the sack is closed, so no gap shows into it */
function backPanel(S, ts, k) {
  const pos = [], tone = [], idx = [], v = new THREE.Vector3();
  for (const t of ts) for (const u of [0, 1]) { sackPoint(S, t, u, v); pos.push(v.x, v.y, S.z0); tone.push(k); }
  for (let j = 0; j < ts.length - 1; j++) { const l = j * 2, r = l + 1; idx.push(l, l + 2, r, r, l + 2, r + 2); }
  return build(pos, tone, idx);
}
/** a flat band lying on a sack along the line (t, u)(s), s 0 .. 1: a zip */
function band(S, line, n, half, lift, k) {
  const pos = [], tone = [], idx = [], p = new THREE.Vector3(), q = new THREE.Vector3(), nn = new THREE.Vector3(), side = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    const s = i / n, [t, u] = line(s), [t1, u1] = line(Math.min(1, s + 0.02)), [t0, u0] = line(Math.max(0, s - 0.02));
    sackPoint(S, t, u, p); sackNormal(S, t, u, nn);
    sackPoint(S, t1, u1, q).sub(sackPoint(S, t0, u0, side)).normalize();
    side.crossVectors(nn, q).normalize();
    p.addScaledVector(nn, lift);
    pos.push(p.x - side.x * half, p.y - side.y * half, p.z - side.z * half, p.x + side.x * half, p.y + side.y * half, p.z + side.z * half);
    tone.push(k, k);
  }
  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } // facing along the sack's normal
  return build(pos, tone, idx);
}
function toned(g, k) {
  g.deleteAttribute('uv');
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(k), 3));
  return g;
}

let sackGeo = null;
/** everything but the straps: the same for every wearer */
function sackGeometry() {
  if (sackGeo) return sackGeo;
  const B = 0.17; // the base's top line
  const rows = [[0, TONE.base], [0.025, TONE.base], [0.06, TONE.base], [0.11, TONE.base], [B, TONE.base], [B, TONE.cloth], [0.3, TONE.cloth],
    [0.44, TONE.cloth], [0.58, TONE.cloth], [0.7, TONE.cloth], [0.8, TONE.cloth], [0.87, TONE.cloth], [0.925, TONE.cloth], [0.965, TONE.cloth], [0.99, TONE.cloth], [1, TONE.cloth]];
  const main = sack(MAIN, rows, 14);
  const back = backPanel(MAIN, [...new Set(rows.map(([t]) => t))], TONE.back);
  const pocket = sack(POCKET, [[0, TONE.pocket], [0.04, TONE.pocket], [0.12, TONE.pocket], [0.3, TONE.pocket], [0.5, TONE.pocket], [0.7, TONE.pocket],
    [0.84, TONE.pocket], [0.93, TONE.pocket], [0.98, TONE.pocket], [1, TONE.pocket]], 10);
  // the main zip: up one side, over the top, down the other; the pocket's: a shallow arc under its top edge
  const zip = band(MAIN, (s) => [0.5 + 0.44 * Math.sin(Math.PI * s) ** 0.5, 0.17 + 0.66 * s], 22, 0.008, 0.004, TONE.zip);
  const pocketZip = band(POCKET, (s) => [0.76 + 0.07 * Math.sin(Math.PI * s), 0.13 + 0.74 * s], 12, 0.007, 0.0035, TONE.zip);
  const loop = toned(new THREE.TorusGeometry(0.028, 0.006, 4, 8, Math.PI), TONE.web); loop.translate(0, TOP - 0.012, 0.02);
  sackGeo = merged({ main, pocket, zip, pocketZip, loop, back });
  return sackGeo;
}

// ---- the wearer's torso, measured once per body ----
// the padded strap's half width, how far it lies off the body, how far it eases out down the chest; the webbing's gap
// to the ribs (its middle)
const STRAP_HW = 0.02, STRAP_LIFT = 0.0025, DRIFT = 0.014, RIB_GAP = 0.011, SPAN = 0.08, BRIDGE = 0.016, DRAPE = 0.012;
// a body with nothing to measure: a shoulder of a middling size (the path of a strap in the lane, back to front)
const GENERIC = { depth: null, sides: [-1, 1].map((s) => ({ s, x: 0.115, slope: -0.25, flank: 0.17, path: [[0.1, 0.12], [0.085, 0.18], [0.04, 0.215], [-0.02, 0.21], [-0.075, 0.17], [-0.11, 0.1], [-0.125, 0.02]] })) };
const fits = new WeakMap(); // body geometry -> the fit (shared by everyone with that body)

/**
 * `node`'s frame -> `root`'s frame, from the nodes' own matrices: no world matrix is read or inverted, so where
 * `root` stands, how it is turned and its size (none at all, while a person fades in) change nothing.
 */
function frameIn(node, root, out = new THREE.Matrix4()) {
  out.identity();
  for (let o = node; o && o !== root; o = o.parent) out.premultiply(o.matrix);
  return out;
}
const SAMPLE = 0.015; // the torso is read on its surface, a point every 1.5 cm at least (a far model's triangles are 10 cm)
const LOW = -0.34; // nothing under this (from the joint) is asked about: the hips are left out

/**
 * Where the pack and its straps sit on this body, in metres around the spine joint (x right, y up, z back), read off
 * the body's own torso in the pose it stands in (the bind pose: the rig is not posed yet): how far back the back is,
 * and per shoulder the path of a strap pulled tight over it (points [z, y, x, slant, bend] in the strap's lane, from
 * the back over the top and down the chest: x how far out the lane is there, slant and bend how the strap lies across
 * the body) and the webbing's way round the ribs (`ribs`, points [x, y, z]). Read in `object`'s own frame, so the fit
 * kept for the body is the same for every wearer.
 */
export function measureTorso(object, spineBone, body) {
  const geo = body?.geometry;
  if (!geo || !body.skeleton || !geo.getAttribute('skinIndex') || !geo.getAttribute('skinWeight') || !spineBone) return GENERIC;
  if (fits.has(geo)) return fits.get(geo);
  object.updateWorldMatrix(true, true); // the nodes' own matrices
  const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
  const sk = body.skeleton, torso = sk.bones.map((b) => /Spine|Clavicle|Neck|Pelvis/.test(b.name));
  // the skinning of three.js done in `object`'s frame: sum of weight * bone (in object) * bone inverse * bind matrix
  const M = sk.bones.map((b, k) => frameIn(b, object).multiply(sk.boneInverses[k] || new THREE.Matrix4()).multiply(body.bindMatrix));
  const o = new THREE.Vector3().setFromMatrixPosition(frameIn(spineBone, object));
  const v = new THREE.Vector3(), q = new THREE.Vector3(), S = new Float32Array(pos.count * 3), keep = new Uint8Array(pos.count), P = [];
  for (let i = 0; i < pos.count; i++) {
    if (uv && uv.getX(i) >= 0.5) continue; // the head's and the hair's half of the atlas
    let best = -1, bw = -1, sum = 0; q.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k), j = si.getComponent(i, k);
      if (w > bw) { bw = w; best = j; }
      if (w > 0 && M[j]) { q.addScaledVector(v.fromBufferAttribute(pos, i).applyMatrix4(M[j]), w); sum += w; }
    }
    if (!torso[best] || !(sum > 0)) continue;
    q.multiplyScalar(1 / sum).sub(o);
    if (!Number.isFinite(q.x + q.y + q.z)) continue;
    S[i * 3] = q.x; S[i * 3 + 1] = q.y; S[i * 3 + 2] = q.z; keep[i] = 1;
    if (q.y >= LOW) P.push(q.x, q.y, q.z);
  }
  // and the inside of every torso triangle: a slice of a coarse mesh can hold no vertex across a whole shoulder blade
  const ix = geo.index, tris = ix ? ix.count : pos.count, at = (k) => (ix ? ix.getX(k) : k);
  for (let t = 0; t + 2 < tris; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    if (!keep[a] || !keep[b] || !keep[c]) continue;
    const ax = S[a * 3], ay = S[a * 3 + 1], az = S[a * 3 + 2];
    const ux = S[b * 3] - ax, uy = S[b * 3 + 1] - ay, uz = S[b * 3 + 2] - az, wx = S[c * 3] - ax, wy = S[c * 3 + 1] - ay, wz = S[c * 3 + 2] - az;
    const m = Math.ceil(Math.sqrt(Math.max(ux * ux + uy * uy + uz * uz, wx * wx + wy * wy + wz * wz, (ux - wx) ** 2 + (uy - wy) ** 2 + (uz - wz) ** 2)) / SAMPLE);
    if (!(m >= 2) || m > 200 || Math.max(ay, ay + uy, ay + wy) < LOW) continue;
    for (let i = 0; i <= m; i++) for (let j = 0; i + j <= m; j++) {
      if ((i === 0 && j === 0) || (i === m && j === 0) || (i === 0 && j === m)) continue; // the corners are in already
      const f = i / m, g = j / m, y = ay + uy * f + wy * g;
      if (y >= LOW) P.push(ax + ux * f + wx * g, y, az + uz * f + wz * g);
    }
  }
  const n = P.length / 3;
  const most = (pick, of, sign = 1) => { let m = -Infinity; for (let i = 0; i < n; i++) if (pick(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])) m = Math.max(m, sign * of(P[i * 3], P[i * 3 + 1], P[i * 3 + 2])); return m === -Infinity ? null : sign * m; };
  // the back under the pack: slices 4 cm high down the middle; the pack rests on the further ones
  const backs = [];
  for (let y = -0.3; y <= 0.065; y += 0.04) { const z = most((x, py) => Math.abs(x) < 0.09 && Math.abs(py - y) < 0.02, (x, py, z) => z); if (z != null) backs.push(z); }
  backs.sort((a, b) => a - b);
  const fit = { depth: backs.length >= 4 ? clamp(backs[Math.floor(backs.length * 0.6)] - 0.018, 0.06, 0.14) : null, sides: [] };
  const topAt = (x) => most((px) => Math.abs(px - x) < 0.0125, (px, y) => y);
  const slopeAt = (x) => { const inner = topAt(x - Math.sign(x) * 0.0125), outer = topAt(x + Math.sign(x) * 0.0125); return inner != null && outer != null ? (outer - inner) / 0.025 : 0; };
  const flanks = [-1, 1].map((s) => most((x, y) => x * s > 0 && y > -0.2 && y < -0.1, (x) => Math.abs(x)) ?? 0.17);
  // The straps' lane, the same on both shoulders: on the middle of the shoulder, two thirds of the way out to the
  // ribs (a strap by the neck reads as a neck pillow); in from there while the shoulder falls away under the strap's
  // outer edge (the round of the arm), out while the body inside its inner edge climbs to the neck (a collar, a
  // hood: a strap lies outside them); and never near the upper arm's joint.
  const arms = sk.bones.filter((b) => /UpperArm/.test(b.name)).map((b) => Math.abs(new THREE.Vector3().setFromMatrixPosition(frameIn(b, object)).x - o.x));
  const maxLane = clamp((arms.length ? Math.min(...arms) : 0.2) - STRAP_HW - 0.035, 0.1, 0.145);
  const both = (fn) => [-1, 1].map((s) => fn(s) ?? 0);
  const drop = (x) => { const t = topAt(x), edge = topAt(x + Math.sign(x) * STRAP_HW * 0.75); return t != null && edge != null ? t - edge : 0; };
  const rise = (x) => { const t = topAt(x), inner = topAt(x - Math.sign(x) * (STRAP_HW + 0.01)); return t != null && inner != null ? inner - t : 0; };
  let lane = clamp(0.66 * Math.max(...flanks), 0.1, maxLane);
  while (lane > 0.1 && Math.max(...both((s) => drop(s * lane))) > 0.03) lane = Math.max(0.1, lane - 0.005);
  while (lane < maxLane && Math.max(...both((s) => rise(s * lane))) > 0.035) lane = Math.min(maxLane, lane + 0.005);
  for (const s of [-1, 1]) {
    const flank = flanks[s < 0 ? 0 : 1], slope = slopeAt(s * lane);
    // the 1.6 cm down the lane's middle where the mesh has points there, else wider (the far level of detail)
    let half = 0.008; const inBand = (x) => Math.abs(x - s * lane) < half;
    for (const wider of [0.015, 0.028]) {
      let count = 0; for (let i = 0; i < n; i++) if (inBand(P[i * 3]) && P[i * 3 + 1] > 0) count++;
      if (count < 24 * half / 0.015) half = wider; else break;
    }
    const side = { s, x: lane, path: null, slope: clamp(slope, -0.7, 0.3), flank, ribs: null };
    let top = -Infinity, crest = 0;
    for (let i = 0; i < n; i++) if (inBand(P[i * 3]) && P[i * 3 + 1] > top) { top = P[i * 3 + 1]; crest = P[i * 3 + 2]; }
    if (top > -Infinity) {
      // The lane: straight over the shoulder, then easing out towards the armpit down the chest (round the chest, as
      // a strap pulled from the pack's corner does). Its outline seen from the side: around a middle inside the
      // shoulder, the furthest point of the lane in every direction, from the back over the top and down the chest
      // to where the padded part ends; then pulled taut (it bridges the narrowest hollows only), so it lies on the
      // shoulder and the chest themselves and not on a hull that a collar's peak holds off the chest.
      const endY = Math.max(top - 0.3, -0.13);
      const laneAt = (y, z) => lane + (z < crest ? DRIFT * smooth((top - 0.05 - y) / 0.22) : 0);
      const inLane = (x, y, z) => Math.abs(x - s * laneAt(y, z)) < half;
      const yc = top - 0.1;
      let f0 = Infinity, b0 = -Infinity; // the body's front and back a hand under the top (the lane widened: a far model's few points)
      for (let i = 0; i < n; i++) { const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2]; if (Math.abs(y - yc) < 0.02 && Math.abs(x - s * lane) < 0.03) { f0 = Math.min(f0, z); b0 = Math.max(b0, z); } }
      const zc = b0 - f0 > 0.08 ? (f0 + b0) / 2 : crest; // the middle, inside the shoulder
      const A0 = -80, STEP = 3, bins = Math.round((260 - A0) / STEP) + 1, raw = new Float32Array(bins).fill(-1);
      for (let i = 0; i < n; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        if (y < endY - 0.005 || !inLane(x, y, z)) continue;
        let a = Math.atan2(y - yc, z - zc) * 180 / Math.PI; if (a < -90) a += 360;
        const k = Math.round((a - A0) / STEP);
        if (k >= 0 && k < bins) raw[k] = Math.max(raw[k], Math.hypot(y - yc, z - zc));
      }
      // the bins between two with points take the line between them (a coarse mesh leaves some empty)
      let first = raw.findIndex((r) => r > 0), last = bins - 1; while (last >= 0 && !(raw[last] > 0)) last--;
      if (first >= 0 && last - first >= 20) {
        for (let k = first, prev = first; k <= last; k++) if (raw[k] > 0) {
          for (let j = prev + 1; j < k; j++) raw[j] = raw[prev] + (raw[k] - raw[prev]) * (j - prev) / (k - prev);
          prev = k;
        }
        // the outline, back over the top and down the front (the body is on its right-hand side: its outward
        // normal is the way along it turned clockwise)
        const O = [];
        for (let k = first; k <= last; k++) { const a = (A0 + k * STEP) * Math.PI / 180; O.push([zc + raw[k] * Math.cos(a), yc + raw[k] * Math.sin(a), a]); }
        const normal = (L, k) => { const p = L[Math.max(0, k - 1)], q = L[Math.min(L.length - 1, k + 1)], dz = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dz, dy) || 1; return [dy / l, -dz / l]; };
        const nO = O.map((_, k) => normal(O, k));
        // Pulled taut: over every hollow narrower than a hand (two points of the outline up to SPAN apart) the
        // strap runs straight from one to the other, though never more than BRIDGE off the body; then smoothed,
        // never into it.
        const Q = O.map((q) => q.slice());
        for (let pass = 0; pass < 24; pass++) for (let k = 1; k < Q.length - 1; k++) {
          let push = 0;
          for (let off = 1; k - off >= 0 && k + off < Q.length; off++) {
            const p = Q[k - off], q = Q[k + off], dz = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dz, dy);
            if (l > SPAN) break;
            if (l < 1e-6) continue;
            push = Math.max(push, -((Q[k][0] - p[0]) * dy / l - (Q[k][1] - p[1]) * dz / l)); // how far inside the chord
          }
          const [nz, ny] = nO[k], now = (Q[k][0] - O[k][0]) * nz + (Q[k][1] - O[k][1]) * ny, by = Math.min(push, BRIDGE - now);
          if (by > 1e-5) { Q[k][0] += nz * by; Q[k][1] += ny * by; }
        }
        for (let pass = 0; pass < 6; pass++) {
          const S = Q.map((q, k) => (k === 0 || k === Q.length - 1 ? q.slice() : [0, 1].map((j) => (Q[k - 1][j] + 2 * q[j] + Q[k + 1][j]) / 4).concat(q[2])));
          S.forEach((q, k) => { const [nz, ny] = nO[k], under = (q[0] - O[k][0]) * nz + (q[1] - O[k][1]) * ny; if (under < 0) { q[0] -= nz * under; q[1] -= ny * under; } Q[k] = q; });
        }
        // and down the front, hanging from the shoulder, it does not step back into a notch under a fold it hangs
        // from (a hood's rim, a lapel): past the top it only goes down, and never back towards the body
        let peak = 0; Q.forEach((q, k) => { if (q[1] > Q[peak][1]) peak = k; });
        for (let k = peak + 1; k < Q.length; k++) { Q[k][1] = Math.min(Q[k][1], Q[k - 1][1]); if (Q[k][2] > Math.PI * 0.6) Q[k][0] = Math.min(Q[k][0], Q[k - 1][0]); }
        // (then eased: the corners that leaves round off, and a running mean keeps it from turning back)
        for (let pass = 0; pass < 4; pass++) Q.splice(0, Q.length, ...Q.map((q, k) => (k === 0 || k === Q.length - 1 ? q : [(Q[k - 1][0] + 2 * q[0] + Q[k + 1][0]) / 4, (Q[k - 1][1] + 2 * q[1] + Q[k + 1][1]) / 4, q[2]])));
        const path = [];
        for (let k = 0; k < Q.length; k++) {
          const [z, y, a] = Q[k];
          const q = path[path.length - 1];
          if (q && Math.hypot(z - q[0], y - q[1]) < 0.012 && k < Q.length - 1) continue;
          if (y < endY && a > Math.PI / 2) { // down the chest to the padded part's end, and no further
            if (q && q[1] > endY) { const f = (q[1] - endY) / (q[1] - y), ze = q[0] + (z - q[0]) * f; path.push([ze, endY, laneAt(endY, ze)]); }
            break;
          }
          // nor round under the chest: where the front turns back towards the body, the padded part ends (the
          // webbing takes it on to the side)
          if (k > 0 && a > Math.PI && O[k][1] < top - 0.15 && O[k][0] - O[k - 1][0] > 0.7 * (O[k - 1][1] - O[k][1])) break;
          path.push([z, y, laneAt(y, z)]);
        }
        // The strap lies on the body across its width too: per point of the path, how far the body under its two
        // edges stands above (+) or below (-) its middle, seen along the strap's normal (the shoulder falling away
        // to the arm, a collar rising to the neck, the round of the chest), as a slant and a bend across it.
        const near = []; // the points under the strap's width anywhere along it
        for (let k = 0; k < n; k++) { const px = P[k * 3] * s - lane; if (px > -STRAP_HW - 0.01 && px < STRAP_HW + DRIFT + 0.01) near.push(k); }
        const drape = path.map(([z, y, x], i) => {
          const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], dz = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dz, dy) || 1;
          const tz = dz / l, ty = dy / l, nz = ty, ny = -tz;
          const edge = (ex) => {
            let h = -Infinity;
            for (const k of near) {
              const px = P[k * 3] * s, qz = P[k * 3 + 2] - z, qy = P[k * 3 + 1] - y;
              if (Math.abs(px - ex) < 0.007 && Math.abs(qz * tz + qy * ty) < 0.012) h = Math.max(h, qz * nz + qy * ny);
            }
            return h > -0.03 ? clamp(h, -0.02, 0.02) : 0;
          };
          // (bent round the body, not up: a strap's edges never stand above its middle by more than a hair)
          const hi = edge(x - STRAP_HW * 0.85), ho = edge(x + STRAP_HW * 0.85), slant = (ho - hi) / 2, bend = Math.min(0.002, (ho + hi) / 2);
          const k = Math.min(1, DRAPE / (Math.abs(slant) + Math.abs(bend) || 1)); // a strap's own stiffness: no more than DRAPE
          return [slant * k, bend * k];
        });
        for (let pass = 0; pass < 3; pass++) drape.splice(0, drape.length, ...drape.map((d, i) => [0, 1].map((j) => (drape[Math.max(0, i - 1)][j] + 2 * d[j] + drape[Math.min(drape.length - 1, i + 1)][j]) / 4)));
        path.forEach((q, i) => q.push(...drape[i]));
        if (path.length >= 3) side.path = path;
      }
      // the webbing's way from the padded part's end round the ribs under the arm towards the pack's lower corner:
      // on the torso's horizontal outline at each height, a little off it
      if (side.path) {
        const [ez, ey, ex] = side.path[side.path.length - 1], cy = BOTTOM + 0.07 - DROP;
        const middle = (y) => { let f = Infinity, b = -Infinity; for (let i = 0; i < n; i++) if (Math.abs(P[i * 3]) < 0.05 && Math.abs(P[i * 3 + 1] - y) < 0.015) { f = Math.min(f, P[i * 3 + 2]); b = Math.max(b, P[i * 3 + 2]); } return f < b ? (f + b) / 2 : null; };
        const m0 = middle(ey);
        if (m0 != null) {
          const a0 = Math.atan2(ex, m0 - ez), a1 = Math.PI * 0.78, ribs = [];
          for (let k = 1; k <= 5; k++) {
            const t = k / 6, y = ey - 0.025 + (cy - ey + 0.025) * t ** 1.3, a = a0 + (a1 - a0) * Math.min(1, t * 1.25), mt = middle(y), zm = mt != null && Math.abs(mt - m0) < 0.03 ? mt : m0;
            let R = -1;
            for (let i = 0; i < n; i++) {
              const x = P[i * 3] * s, py = P[i * 3 + 1], dz = zm - P[i * 3 + 2];
              if (x <= 0 || Math.abs(py - y) > 0.015) continue;
              if (Math.abs(Math.atan2(x, dz) - a) < 0.09) R = Math.max(R, Math.hypot(x, dz));
            }
            // (behind the side, where it is no further out than the pack's corner, the corner takes it)
            if (R > 0 && (R + RIB_GAP) * Math.sin(a) > 0.11) ribs.push([(R + RIB_GAP) * Math.sin(a), y, zm - (R + RIB_GAP) * Math.cos(a)]);
          }
          if (ribs.length >= 2) side.ribs = ribs;
        }
      }
    }
    fit.sides.push(side);
  }
  // one shoulder without an outline takes the other's
  const [L, R] = fit.sides;
  for (const [a, b] of [[L, R], [R, L]]) if (!a.path && b.path) { a.path = b.path; a.slope = b.slope; a.ribs = b.ribs && b.ribs.map(([x, y, z]) => [x, y, z]); }
  fits.set(geo, fit);
  return fit;
}

/** the two straps for a fit, in the pack's frame (`depth`: how far behind the spine joint the back panel is) */
function strapGeometry(fit, depth) {
  const parts = [];
  const toPack = (x, y, z) => new THREE.Vector3(x, y + DROP, z - depth);
  const along = (s, x, path) => {
    const pts = [new THREE.Vector3(s * 0.07, TOP - 0.05, 0.012)], drapes = [[0, 0]];
    // up the back the strap spreads from the pack's top to its lane, reaching it at the top of the shoulder
    let crest = 0; path.forEach(([, y], i) => { if (y > path[crest][1]) crest = i; });
    const y0 = pts[0].y - DROP, spread = (i, y) => (i >= crest ? 1 : smooth((y - y0) / (path[crest][1] - y0)));
    // the path a hair off the body (each point pushed out across the path), and no span longer than 4 cm
    const off = path.map(([z, y], i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], dz = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dz, dy) || 1;
      return [z + dy / l * STRAP_LIFT, y - dz / l * STRAP_LIFT];
    });
    const at = off.map(([z, y], i) => toPack(s * (0.07 + ((path[i][2] ?? x) - 0.07) * spread(i, path[i][1])), y, z));
    // where the back stands out behind the pack's top (shoulder blades, a hood), the strap leaves the pack further
    // back, inside the sack
    for (let i = 0; i < crest; i++) {
      const a = at[i], b = at[i + 1];
      if (a.y <= pts[0].y && b.y > pts[0].y) { pts[0].z = clamp(a.z + (b.z - a.z) * (pts[0].y - a.y) / (b.y - a.y) - 0.005, 0.012, 0.06); break; }
    }
    // the back below the pack's top is left out (the strap starts on the pack, not lower down, inside the back), and
    // from the pack's top the strap runs taut to the outline: to the point of the back that leans out furthest
    let from = -1, lean = -Infinity;
    for (let i = 0; i <= crest; i++) {
      const p = at[i], rise = p.y - pts[0].y;
      if (!Number.isFinite(p.x + p.y + p.z) || rise < 0.02) continue;
      const l = (p.z - pts[0].z) / rise;
      if (l > lean) { lean = l; from = i; }
    }
    for (let i = Math.max(0, from); i < off.length; i++) {
      const p = at[i];
      if (!Number.isFinite(p.x + p.y + p.z)) continue;
      if (pts.length === 1 && p.y < pts[0].y + 0.02) continue;
      const prev = pts[pts.length - 1], gap = prev.distanceTo(p);
      if (gap < 0.01) continue; // points of the outline a hair apart: a kink in the curve, and a fold in the strap
      const d0 = drapes[drapes.length - 1], d1 = [path[i][3] ?? 0, path[i][4] ?? 0];
      if (pts.length > 1) for (let k = 1; k < gap / 0.04; k++) { const f = k / Math.ceil(gap / 0.04); pts.push(prev.clone().lerp(p, f)); drapes.push([0, 1].map((j) => d0[j] + (d1[j] - d0[j]) * f)); }
      pts.push(p); drapes.push(d1);
    }
    pts.drapes = drapes;
    pts.draped = path.some((q) => q.length > 3);
    return pts;
  };
  // the padded part's rows along it, [u, tone]: its last stretch the dark adjuster where it narrows into the webbing
  // (a u given twice makes a sharp line between the two tones: no faces between the two)
  const N = 26, ADJ = 0.93, rows = [];
  for (let i = 0; i <= N; i++) { const u = i / N; if (u > ADJ && rows[rows.length - 1][0] < ADJ) rows.push([ADJ, TONE.strap], [ADJ, TONE.web]); rows.push([u, u > ADJ ? TONE.web : TONE.strap]); }
  for (const side of fit.sides) {
    const s = side.s;
    let pts = side.path ? along(s, side.x, side.path) : [];
    if (pts.length < 3) pts = along(s, GENERIC.sides[0].x, GENERIC.sides[0].path); // an outline that never rose over the pack
    let cy = 0, cz = 0; for (const p of pts) { cy += p.y / pts.length; cz += p.z / pts.length; } // a point inside the loop
    // the padded part: a flat strap 4 cm wide with soft edges lying on the body across its width (on a body with
    // nothing to measure, tilted with a middling shoulder's slope on top), narrowing and thinning over its last
    // stretch into the webbing
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), hw = STRAP_HW, th = 0.0065;
    const pos = [], tone = [], idx = [], p = new THREE.Vector3(), t = new THREE.Vector3(), w = new THREE.Vector3(), out = new THREE.Vector3();
    // the tilt with the shoulder's slope, on top only; eased along the strap (where it turns over the shoulder in one
    // row, an unsmoothed tilt twists the strap's edge over)
    let tilt = rows.map(([u]) => { curve.getTangentAt(u, t); return side.slope * Math.max(0, out.set(0, -t.z, t.y).normalize().y) ** 2; });
    for (let pass = 0; pass < 3; pass++) tilt = tilt.map((x, i) => (tilt[Math.max(0, i - 1)] + 2 * x + tilt[Math.min(rows.length - 1, i + 1)]) / 4);
    // a measured body: the strap's slant and bend across it, from the outline's nearest point, in place of the tilt
    const drape = rows.map(([u]) => { curve.getPointAt(u, p); let best = [0, 0], d = Infinity; pts.forEach((q, i) => { const e = q.distanceToSquared(p); if (e < d) { d = e; best = pts.drapes?.[i] ?? best; } }); return best; });
    if (pts.draped) tilt = tilt.map(() => 0);
    rows.forEach(([u, k], i) => {
      curve.getPointAt(u, p); curve.getTangentAt(u, t); // evenly along the strap
      w.set(s, tilt[i], 0); w.addScaledVector(t, -w.dot(t)).normalize(); // across the strap, towards the arm
      out.crossVectors(w, t).normalize().multiplyScalar(s);
      const taper = 1 - smooth((u - 0.82) / 0.18), wide = hw * (0.4 + 0.6 * taper), thick = th * (u === 0 ? 0.3 : 0.35 + 0.65 * taper);
      const [slant, bend] = drape[i], f = wide / hw;
      for (const [across, up] of [[-1, 0], [-0.75, 0.85], [0, 1], [0.75, 0.85], [1, 0]]) {
        const h = thick * up + (slant * across + bend * across * across) * f; // off the strap's middle line, along its normal
        pos.push(p.x + w.x * wide * across + out.x * h, p.y + w.y * wide * across + out.y * h, p.z + w.z * wide * across + out.z * h);
        tone.push(k);
      }
    });
    for (let i = 0; i < rows.length - 1; i++) if (rows[i + 1][0] > rows[i][0]) for (let j = 0; j < 4; j++) {
      const a = i * 5 + j, b = a + 1, c = a + 5, e = c + 1;
      idx.push(a, c, b, b, c, e);
    }
    const pad = build(pos, tone, idx);
    if (!facesOut(pad, new THREE.Vector3(s * side.x, cy - 0.05, cz))) { pad.index.array.reverse(); pad.computeVertexNormals(); }
    parts.push(['pad' + (s < 0 ? 'L' : 'R'), pad]);
    // the webbing: from the padded part's end, round the ribs under the arm (on the torso's own outline where it was
    // measured), to the pack's lower corner
    const e = pts[pts.length - 1], corner = new THREE.Vector3(s * 0.125, BOTTOM + 0.07, 0.02);
    const via = side.ribs ? side.ribs.map(([x, y, z]) => toPack(s * x, y, z)).filter((q) => q.distanceTo(e) > 0.03 && q.distanceTo(corner) > 0.04)
      : [new THREE.Vector3(s * (side.flank * 0.85 + 0.012), e.y * 0.6 + corner.y * 0.4, e.z * 0.62), new THREE.Vector3(s * (side.flank + 0.01), e.y * 0.25 + corner.y * 0.75, -depth * 0.85)];
    // leaving the padded part along it, so the two meet without a kink
    curve.getTangentAt(1, t);
    const web = new THREE.CatmullRomCurve3([e.clone(), e.clone().addScaledVector(t, 0.008), ...via, corner], false, 'centripetal');
    parts.push(['web' + (s < 0 ? 'L' : 'R'), toned(new THREE.TubeGeometry(web, 20, 0.0055, 4, false), TONE.web)]);
  }
  return parts;
}
/** do the geometry's faces look away from `inside`? (the vote of every face, weighted by its size) */
function facesOut(g, inside) {
  const p = g.getAttribute('position'), i = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const e = new THREE.Vector3(), nrm = new THREE.Vector3(), mid = new THREE.Vector3();
  let vote = 0;
  for (let k = 0; k < i.length; k += 3) {
    a.fromBufferAttribute(p, i[k]); b.fromBufferAttribute(p, i[k + 1]); c.fromBufferAttribute(p, i[k + 2]);
    nrm.subVectors(b, a).cross(e.subVectors(c, a));
    vote += nrm.dot(mid.copy(a).add(b).add(c).multiplyScalar(1 / 3).sub(inside));
  }
  return vote > 0;
}

const packs = new WeakMap(); // fit -> depth -> the whole pack's geometry (one per body; the middling fit has one per depth asked)
function packGeometry(fit, depth) {
  let byDepth = packs.get(fit);
  if (!byDepth) packs.set(fit, byDepth = new Map());
  if (!byDepth.has(depth)) byDepth.set(depth, merged({ sack: sackGeometry(), ...Object.fromEntries(strapGeometry(fit, depth)) }));
  return byDepth.get(depth);
}
const mats = new Map();
function packMaterial(hex) {
  if (!mats.has(hex)) mats.set(hex, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.86, metalness: 0.0, vertexColors: true }));
  return mats.get(hex);
}

/**
 * Attach a backpack to `spineBone`; the rig must be in its bind pose (`object` may stand anywhere, turned, at any
 * size, even none). With the person's `body` mesh the pack rests on that body's back and its straps run over that
 * body's shoulders; without it (or a body with no skin to read) the pack hangs `depth` behind the joint with straps of
 * a middling size. One mesh, one draw; the geometry is shared by everyone with the body, the material by colour.
 */
export function attachBackpack(object, spineBone, hex, depth = 0.13, body = null) {
  object.updateWorldMatrix(true, true);
  const fit = measureTorso(object, spineBone, body);
  const at = fit.depth ?? depth;
  const mesh = new THREE.Mesh(packGeometry(fit, at), packMaterial(hex));
  mesh.name = 'backpack'; mesh.castShadow = true; mesh.receiveShadow = true;
  // In `object`'s frame (back is +z, up is +y) the pack hangs DROP under the joint and `at` behind it, upright; it is
  // carried by the joint. Worked out from the nodes' own matrices: the same for a person anywhere, turned, of any size.
  const joint = frameIn(spineBone, object), p = new THREE.Vector3().setFromMatrixPosition(joint);
  const local = joint.invert().multiply(new THREE.Matrix4().makeTranslation(p.x, p.y - DROP, p.z + at));
  local.decompose(mesh.position, mesh.quaternion, mesh.scale);
  spineBone.add(mesh);
  mesh.updateMatrixWorld(true);
  return mesh;
}
