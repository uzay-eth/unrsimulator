// UV-mapped, vertex-AO bucketed mesh builder shared by rule-based buildings & landmarks.
// Merges geometry per material bucket so dozens of detailed buildings render in <10 draw calls.

import * as THREE from 'three';
import { ensureCCW, ensureCW, offsetRing, analyzeFootprint } from '../landmarks/lib.js';

const _tmpC = new THREE.Color();

export function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Compute per-vertex convexity of a CCW XZ ring (positive = convex outer corner, negative = reflex).
 */
export function ringCornerInfo(ring) {
  const n = ring.length;
  const info = new Array(n);
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n];
    const curr = ring[i];
    const next = ring[(i + 1) % n];
    let dx0 = curr[0] - prev[0], dz0 = curr[1] - prev[1];
    const l0 = Math.hypot(dx0, dz0) || 1;
    dx0 /= l0; dz0 /= l0;
    let dx1 = next[0] - curr[0], dz1 = next[1] - curr[1];
    const l1 = Math.hypot(dx1, dz1) || 1;
    dx1 /= l1; dz1 /= l1;
    // For CCW in XZ (signedArea < 0), turning left at an outer convex corner gives dx0*dz1 - dz0*dx1 < 0
    const cross = dx0 * dz1 - dz0 * dx1;
    const dot = dx0 * dx1 + dz0 * dz1;
    const isConvexOuter = cross < -0.25 && dot < 0.72;
    const sharpness = isConvexOuter ? Math.min(1, Math.max(0, (1 - dot) * 0.75)) : 0;
    // Outward corner bisector
    const n0x = -dz0, n0z = dx0;
    const n1x = -dz1, n1z = dx1;
    let bx = n0x + n1x, bz = n0z + n1z;
    const bl = Math.hypot(bx, bz) || 1;
    bx /= bl; bz /= bl;
    info[i] = { isConvexOuter, sharpness, bx, bz, l0, l1 };
  }
  return info;
}

export class RealmMeshBuilder {
  constructor(materials, name = 'realm-batch') {
    this.materials = materials;
    this.name = name;
    this.buckets = {};
    for (const key of Object.keys(materials)) {
      this.buckets[key] = { pos: [], nrm: [], uv: [], col: [] };
    }
  }

  _bucket(key) {
    if (!this.buckets[key]) {
      this.buckets[key] = { pos: [], nrm: [], uv: [], col: [] };
    }
    return this.buckets[key];
  }

  tri(bucket, a, b, c, uvA, uvB, uvC, hex = 0xffffff, shadeA = 1, shadeB = 1, shadeC = 1) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) return;
    nx /= len; ny /= len; nz /= len;

    _tmpC.setHex(hex);
    // Subtle directional relief shading baked into vertex color
    const dirShade = ny > 0.5 ? 1.03 : ny < -0.5 ? 0.68 : 0.94 + 0.06 * (nx * 0.5 + 0.5);
    const bk = this._bucket(bucket);
    bk.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    bk.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    bk.uv.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    const sA = shadeA * dirShade, sB = shadeB * dirShade, sC = shadeC * dirShade;
    bk.col.push(
      Math.min(1, _tmpC.r * sA), Math.min(1, _tmpC.g * sA), Math.min(1, _tmpC.b * sA),
      Math.min(1, _tmpC.r * sB), Math.min(1, _tmpC.g * sB), Math.min(1, _tmpC.b * sB),
      Math.min(1, _tmpC.r * sC), Math.min(1, _tmpC.g * sC), Math.min(1, _tmpC.b * sC),
    );
  }

  quad(bucket, a, b, c, d, uvA, uvB, uvC, uvD, hex = 0xffffff, sA = 1, sB = 1, sC = 1, sD = 1) {
    this.tri(bucket, a, b, c, uvA, uvB, uvC, hex, sA, sB, sC);
    this.tri(bucket, a, c, d, uvA, uvC, uvD, hex, sA, sC, sD);
  }

  /**
   * Extrude exterior walls of a CCW ring with world-metre UVs and vertical AO gradient.
   */
  addRingWalls(bucket, ring, y0, y1, {
    tileW = 6.0,
    tileH = 3.8,
    hex = 0xffffff,
    aoBot = 0.78,
    aoTop = 0.90,
    capTop = false,
    capBucket = null,
    capHex = 0xffffff,
    capTile = 5.0,
    uOffset = 0,
    holes = null,
  } = {}) {
    if (y1 - y0 < 0.02 || ring.length < 3) return;
    const h = y1 - y0;
    const vTop = h / tileH;
    let u = uOffset;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % ring.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.02) continue;
      const uNext = u + len / tileW;
      // CCW ring in XZ -> outward face is p -> q -> qTop -> pTop
      this.quad(
        bucket,
        [p[0], y0, p[1]],
        [q[0], y0, q[1]],
        [q[0], y1, q[1]],
        [p[0], y1, p[1]],
        [u, 0], [uNext, 0], [uNext, vTop], [u, vTop],
        hex, aoBot, aoBot, aoTop, aoTop
      );
      u = uNext;
    }
    if (holes && holes.length) {
      for (const hr of holes) {
        const cw = ensureCW(hr);
        let hu = uOffset;
        for (let i = 0; i < cw.length; i++) {
          const p = cw[i];
          const q = cw[(i + 1) % cw.length];
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (len < 0.02) continue;
          const uNext = hu + len / tileW;
          this.quad(
            bucket,
            [p[0], y0, p[1]],
            [q[0], y0, q[1]],
            [q[0], y1, q[1]],
            [p[0], y1, p[1]],
            [hu, 0], [uNext, 0], [uNext, vTop], [hu, vTop],
            hex, aoBot, aoBot, aoTop, aoTop
          );
          hu = uNext;
        }
      }
    }
    if (capTop) {
      this.addFlatCap(capBucket || bucket, ring, y1, capHex, capTile, holes);
    }
  }

  /**
   * Flat horizontal roof / terrace cap using Three.js ShapeUtils triangulation.
   */
  addFlatCap(bucket, ring, y, hex = 0xffffff, tile = 5.0, holes = null, flipDown = false) {
    const ccw = ensureCCW(ring);
    if (ccw.length < 3) return;
    const contour = ccw.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = (holes || []).map((h) => ensureCW(h).map(([x, z]) => new THREE.Vector2(x, z))).filter((h) => h.length >= 3);
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
    const all = contour.concat(...hs);
    for (const [i, j, k] of faces) {
      const a = all[i], b = all[j], c = all[k];
      let A = [a.x, y, a.y], B = [b.x, y, b.y], C = [c.x, y, c.y];
      const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      if ((ny < 0) !== flipDown) { const t = B; B = C; C = t; }
      this.tri(
        bucket, A, B, C,
        [A[0] / tile, A[2] / tile],
        [B[0] / tile, B[2] / tile],
        [C[0] / tile, C[2] / tile],
        hex, flipDown ? 0.62 : 0.96, flipDown ? 0.62 : 0.96, flipDown ? 0.62 : 0.96
      );
    }
  }

  /**
   * Sweeping concave tiered eave skirt around any polygon ring.
   * Convex outer corners flare outward and upward for authentic East Asian flying eaves.
   */
  addCurvedEaveSkirt(roofBucket, soffitBucket, ring, yBottom, yTop, {
    outsetBottom = 1.65,
    insetTop = 0.0,
    cornerLift = 0.72,
    cornerFlare = 0.42,
    sag = 0.24,
    roofHex = 0xffffff,
    soffitHex = 0xd9cbb8,
    ridgeBucket = null,
    ridgeHex = 0xd9d2c3,
    tileW = 3.2,
    tileH = 2.6,
  } = {}) {
    const ccw = ensureCCW(ring);
    const n = ccw.length;
    if (n < 3) return;
    const info = ringCornerInfo(ccw);
    const r0 = offsetRing(ccw, -outsetBottom);
    const r1 = offsetRing(ccw, -outsetBottom * 0.45 + insetTop * 0.35);
    const r2 = offsetRing(ccw, insetTop);
    if (r0.length !== n || r1.length !== n || r2.length !== n) return;

    const p0 = new Array(n);
    const p1 = new Array(n);
    const p2 = new Array(n);
    const midY = yBottom + (yTop - yBottom) * (0.45 - sag);
    for (let i = 0; i < n; i++) {
      const ci = info[i];
      const lift = ci.sharpness * cornerLift;
      const flare = ci.sharpness * cornerFlare;
      p0[i] = [r0[i][0] + ci.bx * flare, yBottom + lift, r0[i][1] + ci.bz * flare];
      p1[i] = [r1[i][0] + ci.bx * flare * 0.28, midY + lift * 0.22, r1[i][1] + ci.bz * flare * 0.28];
      p2[i] = [r2[i][0], yTop, r2[i][1]];
    }

    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const len = Math.hypot(ccw[j][0] - ccw[i][0], ccw[j][1] - ccw[i][1]);
      if (len < 0.05) continue;
      const uNext = u + len / tileW;
      const run01 = Math.hypot(p1[i][0] - p0[i][0], p1[i][1] - p0[i][1], p1[i][2] - p0[i][2]);
      const run12 = Math.hypot(p2[i][0] - p1[i][0], p2[i][1] - p1[i][1], p2[i][2] - p1[i][2]);
      const v1 = run01 / tileH;
      const v2 = (run01 + run12) / tileH;

      // Top tiled slope (2 curved segments for concave profile)
      this.quad(roofBucket, p0[i], p0[j], p1[j], p1[i], [u, 0], [uNext, 0], [uNext, v1], [u, v1], roofHex, 0.90, 0.90, 0.98, 0.98);
      this.quad(roofBucket, p1[i], p1[j], p2[j], p2[i], [u, v1], [uNext, v1], [uNext, v2], [u, v2], roofHex, 0.98, 0.98, 1.05, 1.05);

      // Shaded timber eave underside (soffit) closing the overhang cleanly
      if (soffitBucket) {
        const wInnerI = [ccw[i][0], yBottom + 0.22, ccw[i][1]];
        const wInnerJ = [ccw[j][0], yBottom + 0.22, ccw[j][1]];
        const eaveDropI = [p0[i][0], p0[i][1] - 0.14, p0[i][2]];
        const eaveDropJ = [p0[j][0], p0[j][1] - 0.14, p0[j][2]];
        // Fascia thickness lip at outer eave
        this.quad(soffitBucket, eaveDropI, eaveDropJ, p0[j], p0[i], [u, 0], [uNext, 0], [uNext, 0.15], [u, 0.15], soffitHex, 0.72, 0.72, 0.85, 0.85);
        // Underside facing down
        this.quad(soffitBucket, eaveDropJ, eaveDropI, wInnerI, wInnerJ, [uNext, 0], [u, 0], [u, 0.7], [uNext, 0.7], soffitHex, 0.56, 0.56, 0.44, 0.44);
      }

      // Pale mortar hip-ridge rib climbing up each convex outer corner
      if (ridgeBucket && info[i].isConvexOuter) {
        this.addBeam(ridgeBucket, p0[i], p1[i], 0.22, 0.20, ridgeHex);
        this.addBeam(ridgeBucket, p1[i], p2[i], 0.20, 0.18, ridgeHex);
      }
      u = uNext;
    }
  }

  /**
   * Sloped tapered mansard / hip frustum with UVs and baked AO (Directions B & C).
   */
  addTaperedRoof(roofBucket, trimBucket, ring, y0, y1, {
    insetBottom = -0.55,
    insetTop = 1.6,
    roofHex = 0xffffff,
    capBucket = null,
    capHex = 0x77736d,
    tileW = 3.2,
    tileH = 2.8,
  } = {}) {
    const ccw = ensureCCW(ring);
    const bot = offsetRing(ccw, insetBottom);
    const top = offsetRing(ccw, insetTop);
    const n = ccw.length;
    if (n < 3 || bot.length !== n || top.length !== n) return;
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const len = Math.hypot(bot[j][0] - bot[i][0], bot[j][1] - bot[i][1]);
      if (len < 0.05) continue;
      const uNext = u + len / tileW;
      const slopeLen = Math.hypot(top[i][0] - bot[i][0], y1 - y0, top[i][1] - bot[i][1]);
      const vTop = slopeLen / tileH;
      const A = [bot[i][0], y0, bot[i][1]];
      const B = [bot[j][0], y0, bot[j][1]];
      const C = [top[j][0], y1, top[j][1]];
      const D = [top[i][0], y1, top[i][1]];
      this.quad(roofBucket, A, B, C, D, [u, 0], [uNext, 0], [uNext, vTop], [u, vTop], roofHex, 0.86, 0.86, 1.04, 1.04);

      // Eave underside lip
      if (trimBucket && insetBottom < -0.05) {
        const wi = [ccw[i][0], y0, ccw[i][1]];
        const wj = [ccw[j][0], y0, ccw[j][1]];
        this.quad(trimBucket, B, A, wi, wj, [uNext, 0], [u, 0], [u, 0.4], [uNext, 0.4], 0xd8cdb8, 0.56, 0.56, 0.48, 0.48);
      }
      u = uNext;
    }
    this.addFlatCap(capBucket || roofBucket, top, y1, capHex, 4.5);
  }

  /**
   * Build an East Asian paljak (hip-and-gable) or sweeping hipped roof over a local OBB rectangle.
   */
  addPaljakRoof(roofBucket, ridgeBucket, trimBucket, frame, lx, y0, lz, width, depth, rise, {
    roofHex = 0xffffff,
    ridgeHex = 0xdad3c4,
    gableHex = 0x5c3a24,
    eaveOverhang = 1.6,
    cornerLift = 0.78,
    cornerFlare = 0.45,
    tileW = 3.2,
    tileH = 2.6,
  } = {}) {
    // Orient main ridge along the longer dimension of (width, depth)
    const swap = depth > width * 1.08;
    const W = swap ? depth : width;
    const D = swap ? width : depth;
    const hw = W * 0.5 + eaveOverhang;
    const hd = D * 0.5 + eaveOverhang;
    const ridgeHalf = Math.max(0.4, hw - hd * 0.62);
    const toW = (u, y, v) => {
      const lu = swap ? v : u;
      const lv = swap ? -u : v;
      const [wx, wz] = frame.toWorld(lx + lu, lz + lv);
      return [wx, y, wz];
    };

    const yMid = y0 + rise * 0.36;
    const yTop = y0 + rise;
    // 4 outer corners lifted & flared, 4 mid-slope points, 2 ridge ends
    const cBL = toW(-hw - cornerFlare, y0 + cornerLift, hd + cornerFlare);
    const cBR = toW(hw + cornerFlare, y0 + cornerLift, hd + cornerFlare);
    const cTR = toW(hw + cornerFlare, y0 + cornerLift, -hd - cornerFlare);
    const cTL = toW(-hw - cornerFlare, y0 + cornerLift, -hd - cornerFlare);

    // Mid-eave sagging center points so the long front/back eaves sweep upward toward corners!
    const eFront = toW(0, y0, hd);
    const eBack = toW(0, y0, -hd);
    const eLeft = toW(-hw, y0, 0);
    const eRight = toW(hw, y0, 0);

    const mFL = toW(-hw * 0.68, yMid + cornerLift * 0.22, hd * 0.52);
    const mFR = toW(hw * 0.68, yMid + cornerLift * 0.22, hd * 0.52);
    const mFM = toW(0, yMid, hd * 0.50);
    const mBL = toW(-hw * 0.68, yMid + cornerLift * 0.22, -hd * 0.52);
    const mBR = toW(hw * 0.68, yMid + cornerLift * 0.22, -hd * 0.52);
    const mBM = toW(0, yMid, -hd * 0.50);
    const mL = toW(-hw * 0.68, yMid, 0);
    const mR = toW(hw * 0.68, yMid, 0);

    const rL = toW(-ridgeHalf, yTop + 0.12, 0);
    const rR = toW(ridgeHalf, yTop + 0.12, 0);
    const rM = toW(0, yTop, 0);

    const uH = hw / tileW;
    const vM = Math.hypot(hd * 0.5, yMid - y0) / tileH;
    const vT = vM + Math.hypot(hd * 0.5, yTop - yMid) / tileH;

    // Front concave slope (2x2 patches for true sweeping catenary eaves)
    this.quad(roofBucket, cBL, eFront, mFM, mFL, [0, 0], [uH, 0], [uH, vM], [0.2 * uH, vM], roofHex, 0.88, 0.90, 0.98, 0.96);
    this.quad(roofBucket, eFront, cBR, mFR, mFM, [uH, 0], [2 * uH, 0], [1.8 * uH, vM], [uH, vM], roofHex, 0.90, 0.88, 0.96, 0.98);
    this.quad(roofBucket, mFL, mFM, rM, rL, [0.2 * uH, vM], [uH, vM], [uH, vT], [0.45 * uH, vT], roofHex, 0.96, 0.98, 1.06, 1.05);
    this.quad(roofBucket, mFM, mFR, rR, rM, [uH, vM], [1.8 * uH, vM], [1.55 * uH, vT], [uH, vT], roofHex, 0.98, 0.96, 1.05, 1.06);

    // Back concave slope
    this.quad(roofBucket, cTR, eBack, mBM, mBR, [0, 0], [uH, 0], [uH, vM], [0.2 * uH, vM], roofHex, 0.88, 0.90, 0.98, 0.96);
    this.quad(roofBucket, eBack, cTL, mBL, mBM, [uH, 0], [2 * uH, 0], [1.8 * uH, vM], [uH, vM], roofHex, 0.90, 0.88, 0.96, 0.98);
    this.quad(roofBucket, mBR, mBM, rM, rR, [0.2 * uH, vM], [uH, vM], [uH, vT], [0.45 * uH, vT], roofHex, 0.96, 0.98, 1.06, 1.05);
    this.quad(roofBucket, mBM, mBL, rL, rM, [uH, vM], [1.8 * uH, vM], [1.55 * uH, vT], [uH, vT], roofHex, 0.98, 0.96, 1.05, 1.06);

    // Left & right hipped end slopes
    const uD = hd / tileW;
    this.quad(roofBucket, cTL, eLeft, mL, mBL, [0, 0], [uD, 0], [uD, vM], [0.25 * uD, vM], roofHex, 0.88, 0.90, 0.98, 0.96);
    this.quad(roofBucket, eLeft, cBL, mFL, mL, [uD, 0], [2 * uD, 0], [1.75 * uD, vM], [uD, vM], roofHex, 0.90, 0.88, 0.96, 0.98);
    this.tri(roofBucket, mBL, mL, rL, [0.25 * uD, vM], [uD, vM], [uD, vT], roofHex, 0.96, 0.98, 1.05);
    this.tri(roofBucket, mL, mFL, rL, [uD, vM], [1.75 * uD, vM], [uD, vT], roofHex, 0.98, 0.96, 1.05);

    this.quad(roofBucket, cBR, eRight, mR, mFR, [0, 0], [uD, 0], [uD, vM], [0.25 * uD, vM], roofHex, 0.88, 0.90, 0.98, 0.96);
    this.quad(roofBucket, eRight, cTR, mBR, mR, [uD, 0], [2 * uD, 0], [1.75 * uD, vM], [uD, vM], roofHex, 0.90, 0.88, 0.96, 0.98);
    this.tri(roofBucket, mFR, mR, rR, [0.25 * uD, vM], [uD, vM], [uD, vT], roofHex, 0.96, 0.98, 1.05);
    this.tri(roofBucket, mR, mBR, rR, [uD, vM], [1.75 * uD, vM], [uD, vT], roofHex, 0.98, 0.96, 1.05);

    // Underside soffit closing the sweeping roof skirt
    if (trimBucket) {
      const iBL = toW(-W * 0.5, y0 + 0.08, D * 0.5);
      const iBR = toW(W * 0.5, y0 + 0.08, D * 0.5);
      const iTR = toW(W * 0.5, y0 + 0.08, -D * 0.5);
      const iTL = toW(-W * 0.5, y0 + 0.08, -D * 0.5);
      this.quad(trimBucket, eFront, cBL, iBL, toW(0, y0 + 0.08, D * 0.5), [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.52, 0.55, 0.45, 0.45);
      this.quad(trimBucket, cBR, eFront, toW(0, y0 + 0.08, D * 0.5), iBR, [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.55, 0.52, 0.45, 0.45);
      this.quad(trimBucket, eBack, cTR, iTR, toW(0, y0 + 0.08, -D * 0.5), [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.52, 0.55, 0.45, 0.45);
      this.quad(trimBucket, cTL, eBack, toW(0, y0 + 0.08, -D * 0.5), iTL, [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.55, 0.52, 0.45, 0.45);
      this.quad(trimBucket, eLeft, cTL, iTL, toW(-W * 0.5, y0 + 0.08, 0), [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.52, 0.55, 0.45, 0.45);
      this.quad(trimBucket, cBL, eLeft, toW(-W * 0.5, y0 + 0.08, 0), iBL, [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.55, 0.52, 0.45, 0.45);
      this.quad(trimBucket, eRight, cBR, iBR, toW(W * 0.5, y0 + 0.08, 0), [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.52, 0.55, 0.45, 0.45);
      this.quad(trimBucket, cTR, eRight, toW(W * 0.5, y0 + 0.08, 0), iTR, [0, 0], [1, 0], [1, 1], [0, 1], gableHex, 0.55, 0.52, 0.45, 0.45);
    }

    // Pale lime-mortar main ridge, corner hip ribs & upturned chimi end finials
    if (ridgeBucket) {
      this.addBeam(ridgeBucket, rL, rM, 0.36, 0.34, ridgeHex);
      this.addBeam(ridgeBucket, rM, rR, 0.36, 0.34, ridgeHex);
      // Upturned ridge finials at ends
      this.addBeam(ridgeBucket, rL, toW(-ridgeHalf - 0.55, yTop + 0.72, 0), 0.28, 0.32, ridgeHex);
      this.addBeam(ridgeBucket, rR, toW(ridgeHalf + 0.55, yTop + 0.72, 0), 0.28, 0.32, ridgeHex);
      // 4 hip ribs curving up from the flared eaves
      this.addBeam(ridgeBucket, cBL, mFL, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, mFL, rL, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, cBR, mFR, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, mFR, rR, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, cTL, mBL, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, mBL, rL, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, cTR, mBR, 0.24, 0.22, ridgeHex);
      this.addBeam(ridgeBucket, mBR, rR, 0.24, 0.22, ridgeHex);
    }
  }

  /**
   * Add a 3D beam segment between two world points p0 and p1.
   */
  addBeam(bucket, p0, p1, w, h, hex = 0xffffff) {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.02) return;
    const dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    const upRef = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(dir, upRef).normalize().multiplyScalar(w * 0.5);
    const up = new THREE.Vector3().crossVectors(right, dir).normalize().multiplyScalar(h * 0.5);

    const pt = (base, sx, sy) => [
      base[0] + right.x * sx + up.x * sy,
      base[1] + right.y * sx + up.y * sy,
      base[2] + right.z * sx + up.z * sy,
    ];
    const a0 = pt(p0, -1, -1), a1 = pt(p0, 1, -1), a2 = pt(p0, 1, 1), a3 = pt(p0, -1, 1);
    const b0 = pt(p1, -1, -1), b1 = pt(p1, 1, -1), b2 = pt(p1, 1, 1), b3 = pt(p1, -1, 1);
    const u = len / 2.5;
    this.quad(bucket, a3, a2, b2, b3, [0, 0], [0.3, 0], [0.3, u], [0, u], hex, 1.04, 1.04, 1.04, 1.04);
    this.quad(bucket, a1, a0, b0, b1, [0, 0], [0.3, 0], [0.3, u], [0, u], hex, 0.72, 0.72, 0.72, 0.72);
    this.quad(bucket, a2, a1, b1, b2, [0, 0], [0.3, 0], [0.3, u], [0, u], hex, 0.92, 0.92, 0.92, 0.92);
    this.quad(bucket, a0, a3, b3, b0, [0, 0], [0.3, 0], [0.3, u], [0, u], hex, 0.92, 0.92, 0.92, 0.92);
    this.quad(bucket, a0, a1, a2, a3, [0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3], hex);
    this.quad(bucket, b1, b0, b3, b2, [0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3], hex);
  }

  /**
   * Add a UV-mapped oriented box at world (x, y0, z) with size (sx, sy, sz) and rotation rotY.
   */
  addBox(bucket, x, y0, z, sx, sy, sz, hex = 0xffffff, rotY = 0, { tileW = 3.5, tileH = 3.5, aoBot = 0.84, aoTop = 1.0 } = {}) {
    if (sx <= 0.005 || sy <= 0.005 || sz <= 0.005) return;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const hx = sx * 0.5, hz = sz * 0.5;
    const P = (lx, ly, lz) => [x + lx * c + lz * s, y0 + ly, z - lx * s + lz * c];

    const v000 = P(-hx, 0, -hz), v100 = P(hx, 0, -hz), v101 = P(hx, 0, hz), v001 = P(-hx, 0, hz);
    const v010 = P(-hx, sy, -hz), v110 = P(hx, sy, -hz), v111 = P(hx, sy, hz), v011 = P(-hx, sy, hz);
    const ux = sx / tileW, uz = sz / tileW, uy = sy / tileH;

    // +Z front, -Z back, +X right, -X left, +Y top, -Y bottom
    this.quad(bucket, v001, v101, v111, v011, [0, 0], [ux, 0], [ux, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop);
    this.quad(bucket, v100, v000, v010, v110, [0, 0], [ux, 0], [ux, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop);
    this.quad(bucket, v101, v100, v110, v111, [0, 0], [uz, 0], [uz, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop);
    this.quad(bucket, v000, v001, v011, v010, [0, 0], [uz, 0], [uz, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop);
    this.quad(bucket, v011, v111, v110, v010, [0, 0], [ux, 0], [ux, uz], [0, uz], hex, aoTop, aoTop, aoTop, aoTop);
    this.quad(bucket, v000, v100, v101, v001, [0, 0], [ux, 0], [ux, uz], [0, uz], hex, 0.65, 0.65, 0.65, 0.65);
  }

  addLocalBox(bucket, frame, lx, y0, lz, sx, sy, sz, hex = 0xffffff, localRotY = 0, opts = undefined) {
    const [wx, wz] = frame.toWorld(lx, lz);
    this.addBox(bucket, wx, y0, wz, sx, sy, sz, hex, frame.rotY + localRotY, opts);
  }

  /**
   * Add a UV-mapped vertical cylinder / tapered column.
   */
  addCyl(bucket, x, y0, z, rTop, rBot, h, segs = 10, hex = 0xffffff, { tileW = 2.0, tileH = 3.0, aoBot = 0.82, aoTop = 1.0 } = {}) {
    if (h <= 0.005) return;
    const vTop = h / tileH;
    const perim = Math.PI * (rTop + rBot);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p00 = [x + c0 * rBot, y0, z + s0 * rBot];
      const p10 = [x + c1 * rBot, y0, z + s1 * rBot];
      const p11 = [x + c1 * rTop, y0 + h, z + s1 * rTop];
      const p01 = [x + c0 * rTop, y0 + h, z + s0 * rTop];
      const u0 = (i / segs) * (perim / tileW);
      const u1 = ((i + 1) / segs) * (perim / tileW);
      // Outward winding around Y (a0 -> a1 increases CCW in XZ when viewed from below, so reverse for outward)
      this.quad(bucket, p10, p00, p01, p11, [u1, 0], [u0, 0], [u0, vTop], [u1, vTop], hex, aoBot, aoBot, aoTop, aoTop);
      if (rTop > 0.005) {
        this.tri(bucket, [x, y0 + h, z], p11, p01, [0.5, 0.5], [0.5 + c1 * 0.5, 0.5 + s1 * 0.5], [0.5 + c0 * 0.5, 0.5 + s0 * 0.5], hex, aoTop, aoTop, aoTop);
      }
    }
  }

  addLocalCyl(bucket, frame, lx, y0, lz, rTop, rBot, h, segs = 10, hex = 0xffffff, opts = undefined) {
    const [wx, wz] = frame.toWorld(lx, lz);
    this.addCyl(bucket, wx, y0, wz, rTop, rBot, h, segs, hex, opts);
  }

  /**
   * Add a local triangular gable prism (for pitched dormers & classical pediments).
   */
  addLocalGable(wallBucket, roofBucket, frame, lx, y0, lz, width, height, depth, wallHex = 0xffffff, roofHex = 0xffffff, localRotY = 0) {
    const rot = frame.rotY + localRotY;
    const c = Math.cos(rot), s = Math.sin(rot);
    const [wx, wz] = frame.toWorld(lx, lz);
    const hw = width * 0.5, hd = depth * 0.5;
    const P = (u, y, v) => [wx + u * c + v * s, y0 + y, wz - u * s + v * c];

    const fL = P(-hw, 0, hd), fR = P(hw, 0, hd), fT = P(0, height, hd);
    const bL = P(-hw, 0, -hd), bR = P(hw, 0, -hd), bT = P(0, height, -hd);
    const eL = P(-hw - 0.25, -0.18, hd + 0.28), eR = P(hw + 0.25, -0.18, hd + 0.28), eT = P(0, height + 0.14, hd + 0.28);
    const kL = P(-hw - 0.25, -0.18, -hd - 0.15), kR = P(hw + 0.25, -0.18, -hd - 0.15), kT = P(0, height + 0.14, -hd - 0.15);

    this.tri(wallBucket, fL, fR, fT, [0, 0], [1, 0], [0.5, 1], wallHex);
    this.tri(wallBucket, bR, bL, bT, [0, 0], [1, 0], [0.5, 1], wallHex);
    this.quad(roofBucket, eL, eT, kT, kL, [0, 0], [1, 0], [1, 1], [0, 1], roofHex);
    this.quad(roofBucket, eT, eR, kR, kT, [0, 0], [1, 0], [1, 1], [0, 1], roofHex);
  }

  build({ castShadow = true, receiveShadow = true } = {}) {
    const group = new THREE.Group();
    group.name = this.name;
    let drawCalls = 0;
    let triangles = 0;
    for (const [key, bk] of Object.entries(this.buckets)) {
      if (!bk.pos.length) continue;
      const mat = this.materials[key];
      if (!mat) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nrm, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(bk.col, 3));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${this.name}_${key}`;
      mesh.castShadow = castShadow && !mat.userData?.noShadow;
      mesh.receiveShadow = receiveShadow;
      group.add(mesh);
      drawCalls += 1;
      triangles += Math.round(bk.pos.length / 9);
    }
    group.userData.stats = { drawCalls, triangles };
    return group;
  }
}

export { ensureCCW, offsetRing, analyzeFootprint };
