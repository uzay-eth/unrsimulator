// Fast single-buffer procedural mesh builder for Phase 2 Direction C.
// Emits position, normal, uv, color (tint + baked AO), and aMat ([layer, class, seed, mode])
// into ONE BufferGeometry so an entire landmark or spatial building chunk renders in 1 draw call.

import * as THREE from 'three';
import { ensureCCW, ensureCW, offsetRing, analyzeFootprint } from '../../landmarks/lib.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';

const _tmpC = new THREE.Color();

export function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export class RealmP2Builder {
  constructor(name = 'realm-p2') {
    this.name = name;
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = [];
    this.mat = []; // 4 floats per vertex: [layer, bldClass, bldSeed, mode]
    this.bldClass = 1;
    this.bldSeed = 0.5;
  }

  setBuilding(cls, seed) {
    this.bldClass = cls;
    this.bldSeed = seed;
  }

  get triangleCount() {
    return (this.pos.length / 9) | 0;
  }

  get vertexCount() {
    return (this.pos.length / 3) | 0;
  }

  tri(layer, mode, a, b, c, uvA, uvB, uvC, hex = 0xffffff, sA = 1, sB = 1, sC = 1, flatShade = false) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) return;
    nx /= len; ny /= len; nz /= len;

    _tmpC.setHex(hex);
    const dir = flatShade ? 1.0 : (ny > 0.5 ? 1.03 : ny < -0.5 ? 0.66 : 0.94 + 0.06 * (nx * 0.5 + 0.5));
    const kA = sA * dir, kB = sB * dir, kC = sC * dir;
    const cr = _tmpC.r, cg = _tmpC.g, cb = _tmpC.b;

    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.nrm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uv.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    this.col.push(
      Math.min(1, cr * kA), Math.min(1, cg * kA), Math.min(1, cb * kA),
      Math.min(1, cr * kB), Math.min(1, cg * kB), Math.min(1, cb * kB),
      Math.min(1, cr * kC), Math.min(1, cg * kC), Math.min(1, cb * kC),
    );
    const bc = this.bldClass, bs = this.bldSeed;
    this.mat.push(
      layer, bc, bs, mode,
      layer, bc, bs, mode,
      layer, bc, bs, mode,
    );
  }

  quad(layer, mode, a, b, c, d, uvA, uvB, uvC, uvD, hex = 0xffffff, sA = 1, sB = 1, sC = 1, sD = 1, flatShade = false) {
    this.tri(layer, mode, a, b, c, uvA, uvB, uvC, hex, sA, sB, sC, flatShade);
    this.tri(layer, mode, a, c, d, uvA, uvC, uvD, hex, sA, sC, sD, flatShade);
  }

  /**
   * Extrude exterior walls of a CCW polygon ring with world-metre UVs & baked base/eave AO.
   */
  addRingWalls(layer, ring, y0, y1, {
    mode = MODE.MATTE,
    tileW = 6.0,
    tileH = 3.8,
    hex = 0xffffff,
    aoBot = 0.78,
    aoTop = 0.88,
    capTop = false,
    capLayer = null,
    capMode = MODE.MATTE,
    capHex = 0xffffff,
    capTile = 5.0,
    uOffset = 0,
    holes = null,
    topFn = null,
  } = {}) {
    if (!ring || ring.length < 3) return;
    if (!topFn && y1 - y0 < 0.02) return;
    let u = uOffset;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % n];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 0.02) continue;
      const tp = topFn ? topFn(p[0], p[1]) : y1;
      const tq = topFn ? topFn(q[0], q[1]) : y1;
      const vp = (tp - y0) / tileH;
      const vq = (tq - y0) / tileH;
      const uNext = u + len / tileW;
      this.quad(
        layer, mode,
        [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], tq, q[1]], [p[0], tp, p[1]],
        [u, 0], [uNext, 0], [uNext, vq], [u, vp],
        hex, aoBot, aoBot, aoTop, aoTop,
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
          const tp = topFn ? topFn(p[0], p[1]) : y1;
          const tq = topFn ? topFn(q[0], q[1]) : y1;
          const uNext = hu + len / tileW;
          this.quad(
            layer, mode,
            [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], tq, q[1]], [p[0], tp, p[1]],
            [hu, 0], [uNext, 0], [uNext, (tq - y0) / tileH], [hu, (tp - y0) / tileH],
            hex, aoBot, aoBot, aoTop, aoTop,
          );
          hu = uNext;
        }
      }
    }
    if (capTop && !topFn) {
      this.addFlatCap(capLayer ?? layer, ring, y1, capHex, capTile, holes, false, capMode);
    }
  }

  /**
   * Flat or height-mapped polygon cap. Fast-paths simple 4-vertex polygons (saves ShapeUtils cost!).
   */
  addFlatCap(layer, ring, yOrFn, hex = 0xffffff, tile = 5.0, holes = null, flipDown = false, mode = MODE.MATTE) {
    const ccw = ensureCCW(ring);
    const n = ccw.length;
    if (n < 3) return;
    const yAt = typeof yOrFn === 'function' ? yOrFn : () => yOrFn;
    const shade = flipDown ? 0.62 : 0.96;

    // Fast path for triangles and convex quads without holes
    if ((!holes || !holes.length) && (n === 3 || n === 4)) {
      const emit = (p0, p1, p2) => {
        let A = [p0[0], yAt(p0[0], p0[1]), p0[1]];
        let B = [p1[0], yAt(p1[0], p1[1]), p1[1]];
        let C = [p2[0], yAt(p2[0], p2[1]), p2[1]];
        const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
        if ((ny < 0) !== flipDown) { const t = B; B = C; C = t; }
        this.tri(layer, mode, A, B, C, [A[0] / tile, A[2] / tile], [B[0] / tile, B[2] / tile], [C[0] / tile, C[2] / tile], hex, shade, shade, shade);
      };
      if (n === 3) { emit(ccw[0], ccw[1], ccw[2]); return; }
      // Check convexity of 4-pt ring before fast-pathing
      let allPos = true, allNeg = true;
      for (let i = 0; i < 4; i++) {
        const a = ccw[i], b = ccw[(i + 1) & 3], c = ccw[(i + 2) & 3];
        const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if (cr > 0) allNeg = false;
        if (cr < 0) allPos = false;
      }
      if (allPos || allNeg) {
        emit(ccw[0], ccw[1], ccw[2]);
        emit(ccw[0], ccw[2], ccw[3]);
        return;
      }
    }

    const contour = ccw.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = (holes || []).map((h) => ensureCW(h).map(([x, z]) => new THREE.Vector2(x, z))).filter((h) => h.length >= 3);
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, hs); } catch { return; }
    const all = contour.concat(...hs);
    for (const [i, j, k] of faces) {
      const a = all[i], b = all[j], c = all[k];
      let A = [a.x, yAt(a.x, a.y), a.y];
      let B = [b.x, yAt(b.x, b.y), b.y];
      let C = [c.x, yAt(c.x, c.y), c.y];
      const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      if ((ny < 0) !== flipDown) { const t = B; B = C; C = t; }
      this.tri(
        layer, mode, A, B, C,
        [A[0] / tile, A[2] / tile], [B[0] / tile, B[2] / tile], [C[0] / tile, C[2] / tile],
        hex, shade, shade, shade,
      );
    }
  }

  /**
   * Sloped tapered mansard / hip frustum with overhanging cedar soffit & baked AO.
   */
  addTaperedRoof(roofLayer, ring, y0, y1, {
    roofMode = MODE.MATTE,
    soffitLayer = LAYER.WOOD,
    insetBottom = -0.65,
    insetTop = 1.8,
    roofHex = 0xffffff,
    soffitHex = 0xd8c6b0,
    capLayer = null,
    capMode = null,
    capHex = 0x586266,
    tileW = 3.2,
    tileH = 2.8,
    capTop = true,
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
      this.quad(roofLayer, roofMode, A, B, C, D, [u, 0], [uNext, 0], [uNext, vTop], [u, vTop], roofHex, 0.85, 0.85, 1.05, 1.05);
      if (soffitLayer != null && insetBottom < -0.05) {
        const wi = [ccw[i][0], y0, ccw[i][1]];
        const wj = [ccw[j][0], y0, ccw[j][1]];
        this.quad(soffitLayer, MODE.MATTE, B, A, wi, wj, [uNext, 0], [u, 0], [u, 0.45], [uNext, 0.45], soffitHex, 0.56, 0.56, 0.44, 0.44);
      }
      u = uNext;
    }
    if (capTop) {
      this.addFlatCap(capLayer ?? roofLayer, top, y1, capHex, 4.5, null, false, capMode ?? roofMode);
    }
  }

  /**
   * 4-sided pitched hipped roof over a local OBB rectangle (clean ridge, zero self-intersection).
   */
  addHippedRoof(roofLayer, frame, lx, y0, lz, w, d, roofH, {
    roofMode = MODE.MATTE,
    overhang = 0.65,
    roofHex = 0xffffff,
    ridgeAlong = 'auto',
    flatTopFrac = 0.0,
    soffitLayer = LAYER.WOOD,
    soffitHex = 0xd2beaa,
    tileW = 3.2,
    tileH = 2.8,
  } = {}) {
    const W = w + overhang * 2;
    const D = d + overhang * 2;
    const hw = W * 0.5, hd = D * 0.5;
    const y1 = y0 + Math.max(0.3, roofH);
    const alongX = ridgeAlong === 'x' || (ridgeAlong === 'auto' && W >= D);
    let tw, td;
    if (alongX) {
      td = hd * Math.min(0.55, Math.max(0, flatTopFrac));
      tw = Math.max(0, hw - (hd - td));
    } else {
      tw = hw * Math.min(0.55, Math.max(0, flatTopFrac));
      td = Math.max(0, hd - (hw - tw));
    }
    const P = (u, y, v) => { const [wx, wz] = frame.toWorld(lx + u, lz + v); return [wx, y, wz]; };
    const pSW = P(-hw, y0, hd), pSE = P(hw, y0, hd), pNE = P(hw, y0, -hd), pNW = P(-hw, y0, -hd);
    const tSW = P(-tw, y1, td), tSE = P(tw, y1, td), tNE = P(tw, y1, -td), tNW = P(-tw, y1, -td);

    const uw = W / tileW, ud = D / tileW;
    const vh = Math.hypot(alongX ? (hd - td) : (hw - tw), roofH) / tileH;
    const emitFace = (a, b, c, dPt, uSpan) => {
      const distTop = Math.hypot(c[0] - dPt[0], c[2] - dPt[2]);
      if (distTop < 0.02) {
        this.tri(roofLayer, roofMode, a, b, c, [0, 0], [uSpan, 0], [uSpan * 0.5, vh], roofHex, 0.86, 0.86, 1.05);
      } else {
        const insetU = (uSpan - distTop / tileW) * 0.5;
        this.quad(roofLayer, roofMode, a, b, c, dPt, [0, 0], [uSpan, 0], [uSpan - insetU, vh], [insetU, vh], roofHex, 0.86, 0.86, 1.05, 1.05);
      }
    };
    emitFace(pSW, pSE, tSE, tSW, uw);
    emitFace(pSE, pNE, tNE, tSE, ud);
    emitFace(pNE, pNW, tNW, tNE, uw);
    emitFace(pNW, pSW, tSW, tNW, ud);
    if (tw > 0.04 && td > 0.04) {
      this.quad(roofLayer, roofMode, tSW, tSE, tNE, tNW, [0, 0], [tw * 2 / tileW, 0], [tw * 2 / tileW, td * 2 / tileW], [0, td * 2 / tileW], roofHex, 1.0, 1.0, 1.0, 1.0);
    }
    if (soffitLayer != null && overhang > 0.05) {
      this.quad(soffitLayer, MODE.MATTE, pSW, pNW, pNE, pSE, [0, 0], [ud, 0], [ud, uw], [0, uw], soffitHex, 0.52, 0.52, 0.52, 0.52);
    }
  }

  /**
   * UV-mapped oriented box at world (x, y0, z), size (sx, sy, sz), Y rotation rotY.
   */
  addBox(layer, x, y0, z, sx, sy, sz, hex = 0xffffff, rotY = 0, {
    mode = MODE.MATTE,
    tileW = 3.5,
    tileH = 3.5,
    aoBot = 0.82,
    aoTop = 1.0,
    flatShade = false,
  } = {}) {
    if (sx <= 0.005 || sy <= 0.005 || sz <= 0.005) return;
    const c = Math.cos(rotY), s = Math.sin(rotY);
    const hx = sx * 0.5, hz = sz * 0.5;
    const P = (lx, ly, lz) => [x + lx * c + lz * s, y0 + ly, z - lx * s + lz * c];

    const v000 = P(-hx, 0, -hz), v100 = P(hx, 0, -hz), v101 = P(hx, 0, hz), v001 = P(-hx, 0, hz);
    const v010 = P(-hx, sy, -hz), v110 = P(hx, sy, -hz), v111 = P(hx, sy, hz), v011 = P(-hx, sy, hz);
    const ux = sx / tileW, uz = sz / tileW, uy = sy / tileH;

    this.quad(layer, mode, v001, v101, v111, v011, [0, 0], [ux, 0], [ux, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop, flatShade);
    this.quad(layer, mode, v100, v000, v010, v110, [0, 0], [ux, 0], [ux, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop, flatShade);
    this.quad(layer, mode, v101, v100, v110, v111, [0, 0], [uz, 0], [uz, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop, flatShade);
    this.quad(layer, mode, v000, v001, v011, v010, [0, 0], [uz, 0], [uz, uy], [0, uy], hex, aoBot, aoBot, aoTop, aoTop, flatShade);
    this.quad(layer, mode, v011, v111, v110, v010, [0, 0], [ux, 0], [ux, uz], [0, uz], hex, aoTop, aoTop, aoTop, aoTop, flatShade);
    this.quad(layer, mode, v000, v100, v101, v001, [0, 0], [ux, 0], [ux, uz], [0, uz], hex, 0.65, 0.65, 0.65, 0.65, flatShade);
  }

  addLocalBox(layer, frame, lx, y0, lz, sx, sy, sz, hex = 0xffffff, localRotY = 0, opts = undefined) {
    const [wx, wz] = frame.toWorld(lx, lz);
    this.addBox(layer, wx, y0, wz, sx, sy, sz, hex, frame.rotY + localRotY, opts);
  }

  addCyl(layer, x, y0, z, rTop, rBot, h, segs = 10, hex = 0xffffff, {
    mode = MODE.MATTE,
    tileW = 2.4,
    tileH = 3.2,
    aoBot = 0.80,
    aoTop = 1.0,
    capTop = true,
    flatShade = false,
  } = {}) {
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
      this.quad(layer, mode, p10, p00, p01, p11, [u1, 0], [u0, 0], [u0, vTop], [u1, vTop], hex, aoBot, aoBot, aoTop, aoTop, flatShade);
      if (capTop && rTop > 0.005) {
        this.tri(layer, mode, [x, y0 + h, z], p11, p01, [0.5, 0.5], [0.5 + c1 * 0.5, 0.5 + s1 * 0.5], [0.5 + c0 * 0.5, 0.5 + s0 * 0.5], hex, aoTop, aoTop, aoTop, flatShade);
      }
    }
  }

  addLocalCyl(layer, frame, lx, y0, lz, rTop, rBot, h, segs = 10, hex = 0xffffff, opts = undefined) {
    const [wx, wz] = frame.toWorld(lx, lz);
    this.addCyl(layer, wx, y0, wz, rTop, rBot, h, segs, hex, opts);
  }

  addLocalDome(layer, frame, lx, y0, lz, rx, h, rz = rx, wSegs = 16, hSegs = 7, hex = 0xffffff, mode = MODE.METAL) {
    const [cx, cz] = frame.toWorld(lx, lz);
    const tileU = Math.max(2, (Math.PI * 2 * rx) / 3.2);
    const tileV = Math.max(1, h / 2.2);
    for (let iv = 0; iv < hSegs; iv++) {
      const p0 = (iv / hSegs) * Math.PI * 0.5;
      const p1 = ((iv + 1) / hSegs) * Math.PI * 0.5;
      const yA = y0 + Math.sin(p0) * h;
      const yB = y0 + Math.sin(p1) * h;
      const rA = Math.cos(p0), rB = Math.cos(p1);
      const sA = 0.88 + 0.16 * (iv / hSegs);
      const sB = 0.88 + 0.16 * ((iv + 1) / hSegs);
      for (let iu = 0; iu < wSegs; iu++) {
        const a0 = (iu / wSegs) * Math.PI * 2;
        const a1 = ((iu + 1) / wSegs) * Math.PI * 2;
        const c0 = Math.cos(a0), sn0 = Math.sin(a0);
        const c1 = Math.cos(a1), sn1 = Math.sin(a1);
        const A = [cx + c0 * rA * rx, yA, cz + sn0 * rA * rz];
        const B = [cx + c1 * rA * rx, yA, cz + sn1 * rA * rz];
        const C = [cx + c1 * rB * rx, yB, cz + sn1 * rB * rz];
        const D = [cx + c0 * rB * rx, yB, cz + sn0 * rB * rz];
        const u0 = (iu / wSegs) * tileU, u1 = ((iu + 1) / wSegs) * tileU;
        const v0 = (iv / hSegs) * tileV, v1 = ((iv + 1) / hSegs) * tileV;
        if (iv === hSegs - 1) {
          this.tri(layer, mode, B, A, D, [u1, v0], [u0, v0], [u0, v1], hex, sA, sA, sB);
        } else {
          this.quad(layer, mode, B, A, D, C, [u1, v0], [u0, v0], [u0, v1], [u1, v1], hex, sA, sA, sB, sB);
        }
      }
    }
  }

  addLocalGable(wallLayer, roofLayer, frame, lx, y0, lz, width, height, depth, wallHex = 0xffffff, roofHex = 0xffffff, localRotY = 0, roofMode = MODE.MATTE) {
    const rot = frame.rotY + localRotY;
    const c = Math.cos(rot), s = Math.sin(rot);
    const [wx, wz] = frame.toWorld(lx, lz);
    const hw = width * 0.5, hd = depth * 0.5;
    const P = (u, y, v) => [wx + u * c + v * s, y0 + y, wz - u * s + v * c];

    const fL = P(-hw, 0, hd), fR = P(hw, 0, hd), fT = P(0, height, hd);
    const bL = P(-hw, 0, -hd), bR = P(hw, 0, -hd), bT = P(0, height, -hd);
    const eL = P(-hw - 0.28, -0.18, hd + 0.32), eR = P(hw + 0.28, -0.18, hd + 0.32), eT = P(0, height + 0.16, hd + 0.32);
    const kL = P(-hw - 0.28, -0.18, -hd - 0.20), kR = P(hw + 0.28, -0.18, -hd - 0.20), kT = P(0, height + 0.16, -hd - 0.20);

    const uw = width / 3.8, uh = height / 3.0, ud = depth / 3.2;
    this.tri(wallLayer, MODE.MATTE, fL, fR, fT, [0, 0], [uw, 0], [uw * 0.5, uh], wallHex);
    this.tri(wallLayer, MODE.MATTE, bR, bL, bT, [0, 0], [uw, 0], [uw * 0.5, uh], wallHex);
    this.quad(roofLayer, roofMode, eL, eT, kT, kL, [0, 0], [uw, 0], [uw, ud], [0, ud], roofHex, 0.88, 1.04, 1.04, 0.88);
    this.quad(roofLayer, roofMode, eT, eR, kR, kT, [0, 0], [uw, 0], [uw, ud], [0, ud], roofHex, 1.04, 0.88, 0.88, 1.04);
  }

  /**
   * Smooth 12-segment curved architectural arched masonry bay (for Knowledge Center arcade, portals).
   */
  addLocalArchBay(layer, frame, lx, y0, lz, spanW, clearH, totalH, depth, hex = 0xffffff, trimHex = null, localRotY = 0) {
    const pierW = Math.max(0.45, spanW * 0.19);
    const openW = spanW - pierW * 2;
    const archR = openW * 0.5;
    const springY = y0 + Math.max(1.2, clearH - archR);
    const topY = y0 + totalH;
    const hd = depth * 0.5;
    const rot = frame.rotY + localRotY;
    const c = Math.cos(rot), s = Math.sin(rot);
    const [wx, wz] = frame.toWorld(lx, lz);
    const P = (u, y, v) => [wx + u * c + v * s, y, wz - u * s + v * c];

    for (const side of [-1, 1]) {
      const px = lx + side * (spanW * 0.5 - pierW * 0.5);
      this.addLocalBox(layer, frame, px, y0, lz, pierW, totalH, depth, hex, localRotY, { tileW: 3.4, tileH: 3.4 });
      if (trimHex != null) {
        this.addLocalBox(LAYER.SANDSTONE, frame, px, springY - 0.14, lz, pierW + 0.22, 0.26, depth + 0.22, trimHex, localRotY);
      }
    }

    // Smooth curved semicircular arch spandrel (front face, back face, curved stone soffit & top cap)
    const segs = 12;
    const tile = 3.4;
    for (let i = 0; i < segs; i++) {
      const a0 = Math.PI * (i / segs);
      const a1 = Math.PI * ((i + 1) / segs);
      const u0 = -Math.cos(a0) * archR;
      const u1 = -Math.cos(a1) * archR;
      const yA0 = springY + Math.sin(a0) * archR;
      const yA1 = springY + Math.sin(a1) * archR;
      const tu0 = (u0 + archR) / tile, tu1 = (u1 + archR) / tile;
      const tv0 = (yA0 - y0) / tile, tv1 = (yA1 - y0) / tile, tvT = (topY - y0) / tile;

      // Front & back curved spandrel faces
      this.quad(layer, MODE.MATTE, P(u0, yA0, hd), P(u1, yA1, hd), P(u1, topY, hd), P(u0, topY, hd),
        [tu0, tv0], [tu1, tv1], [tu1, tvT], [tu0, tvT], hex, 0.90, 0.90, 0.98, 0.98);
      this.quad(layer, MODE.MATTE, P(u1, yA1, -hd), P(u0, yA0, -hd), P(u0, topY, -hd), P(u1, topY, -hd),
        [tu1, tv1], [tu0, tv0], [tu0, tvT], [tu1, tvT], hex, 0.88, 0.88, 0.96, 0.96);
      // Smooth curved arch intrados (underside vault)
      const sLayer = trimHex != null ? LAYER.SANDSTONE : layer;
      const sHex = trimHex != null ? trimHex : hex;
      this.quad(sLayer, MODE.MATTE, P(u0, yA0, -hd), P(u1, yA1, -hd), P(u1, yA1, hd), P(u0, yA0, hd),
        [tu0, 0], [tu1, 0], [tu1, depth / tile], [tu0, depth / tile], sHex, 0.72, 0.72, 0.82, 0.82);
    }
    // Top cap across arch span
    this.quad(layer, MODE.MATTE, P(-archR, topY, hd), P(archR, topY, hd), P(archR, topY, -hd), P(-archR, topY, -hd),
      [0, 0], [openW / tile, 0], [openW / tile, depth / tile], [0, depth / tile], hex, 0.98, 0.98, 0.98, 0.98);
  }

  /**
   * Stepped approach stairs with optional walkable colliders.
   */
  addLocalStairs(layer, frame, lx, y0, y1, zStart, width, depth, steps, hex, dirSign = 1, ctx = null, walkable = false) {
    const stepH = (y1 - y0) / steps;
    const stepD = depth / steps;
    for (let i = 0; i < steps; i++) {
      const h = (steps - i) * stepH;
      const z = zStart + dirSign * (i + 0.5) * stepD;
      this.addLocalBox(layer, frame, lx, y0, z, width, h, stepD + 0.04, hex, 0, { tileW: 3.2, tileH: 2.2 });
      if (walkable && ctx && typeof ctx.addCollider === 'function') {
        const [wx, wz] = frame.toWorld(lx, z);
        ctx.addCollider({ type: 'box', x: wx, z: wz, w: width, d: stepD + 0.14, rot: frame.rotY, y0, y1: y0 + h });
      }
    }
  }

  /**
   * Import an arbitrary Three.js BufferGeometry (e.g. Planetarium hyperbolic shell or dodecahedron boulder).
   */
  addGeometry(layer, mode, geom, hex = 0xffffff, { matrix = null, tile = 4.0, grad = null } = {}) {
    if (!geom) return;
    const g = geom.index ? geom.toNonIndexed() : geom.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    const p = g.attributes.position;
    const n = g.attributes.normal;
    if (!p || p.count < 3) { g.dispose(); return; }
    for (let i = 0; i < p.count; i += 3) {
      const A = [p.getX(i), p.getY(i), p.getZ(i)];
      const B = [p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1)];
      const C = [p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)];
      const ny = Math.abs(n.getY(i));
      const uvOf = (v) => (ny > 0.6 ? [v[0] / tile, v[2] / tile] : [(v[0] + v[2]) / tile, v[1] / tile]);
      const gShade = (y) => {
        if (!grad) return 1.0;
        const t = Math.min(1, Math.max(0, (y - grad.y0) / Math.max(0.01, grad.y1 - grad.y0)));
        return grad.lo + (grad.hi - grad.lo) * t;
      };
      this.tri(layer, mode, A, B, C, uvOf(A), uvOf(B), uvOf(C), hex, gShade(A[1]), gShade(B[1]), gShade(C[1]));
    }
    g.dispose();
  }

  buildGeometry() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 4));
    g.computeBoundingSphere();
    return g;
  }

  buildMesh(material, { castShadow = true, receiveShadow = true } = {}) {
    const geo = this.buildGeometry();
    if (!geo) return null;
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = this.name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.userData.stats = { drawCalls: 1, triangles: this.triangleCount };
    return mesh;
  }
}

export { ensureCCW, ensureCW, offsetRing, analyzeFootprint };
