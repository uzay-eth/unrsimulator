import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Fallback palette keys matching docs/ENGINE-API.md in case a sandbox/stub omits any.
export const FALLBACK_PALETTE = {
  brick: 0x9a4a36,
  brickDark: 0x6e3326,
  sandstone: 0xc9b48a,
  concrete: 0xb9b5ad,
  concreteWarm: 0xcbbfa8,
  stucco: 0xd8ccb4,
  glass: 0x7f9fb5,
  glassDark: 0x3c5466,
  roofFlat: 0x8d8a85,
  roofTile: 0x7a4a3a,
  roofMetal: 0x6f7b85,
  metal: 0x9aa3ab,
  trim: 0xe9e4da,
  grass: 0x6f9a4a,
  grassDry: 0xa59a5e,
  sage: 0x8f9a78,
  dirt: 0xa08866,
  asphalt: 0x4a4b4f,
  asphaltLine: 0xe8e2c8,
  path: 0xcfc6b4,
  parking: 0x5b5c60,
  water: 0x3f7f9a,
  waterDeep: 0x2a5a73,
  treeLeaf: 0x4f7a3a,
  treeLeafDry: 0x8a8a4a,
  conifer: 0x355a3a,
  trunk: 0x5a4636,
  pitch: 0x4f8f3f,
  track: 0xa5523d,
  unrBlue: 0x003366,
  unrSilver: 0xa7a9ac,
  labelText: 0xffffff,
  labelBg: 0x0b1e33,
};

export function getPalette(ctx) {
  return Object.assign({}, FALLBACK_PALETTE, ctx && ctx.palette ? ctx.palette : {});
}

export function tintHex(hex, factor) {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 255) * factor)));
  return (r << 16) | (g << 8) | b;
}

export function mixHex(hexA, hexB, t) {
  const k = Math.min(1, Math.max(0, t));
  const r = Math.round(((hexA >> 16) & 255) * (1 - k) + ((hexB >> 16) & 255) * k);
  const g = Math.round(((hexA >> 8) & 255) * (1 - k) + ((hexB >> 8) & 255) * k);
  const b = Math.round((hexA & 255) * (1 - k) + (hexB & 255) * k);
  return (r << 16) | (g << 8) | b;
}

const _tmpColor = new THREE.Color();

/**
 * Bucketed procedural mesh builder.
 * Merges all geometries per material finish into at most 4 draw calls total per landmark.
 * Buckets: 'matte' | 'glass' | 'metal' | 'glow'
 */
export class LandmarkBuilder {
  constructor(ctx, name) {
    this.ctx = ctx;
    this.name = name;
    this.pal = getPalette(ctx);
    this.buckets = { matte: [], glass: [], metal: [], glow: [] };
  }

  add(bucket, geom, hex, opts = null) {
    if (!geom) return;
    let g = geom.index ? geom.toNonIndexed() : geom.clone();
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (g.attributes.uv1) g.deleteAttribute('uv1');
    if (opts && opts.matrix) g.applyMatrix4(opts.matrix);
    if (!g.attributes.normal || (opts && opts.recomputeNormals)) {
      g.computeVertexNormals();
    }
    const pos = g.attributes.position;
    if (!pos || pos.count === 0) {
      g.dispose();
      return;
    }
    const nrm = g.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    _tmpColor.setHex(hex);
    const cr = _tmpColor.r;
    const cg = _tmpColor.g;
    const cb = _tmpColor.b;

    const shadeByNormal = !(opts && opts.flatColor);
    const grad = opts && opts.grad ? opts.grad : null; // { y0, y1, lo, hi }

    for (let i = 0; i < pos.count; i++) {
      let s = 1.0;
      if (shadeByNormal && nrm) {
        const ny = nrm.getY(i);
        // Subtle directional ambient shading baked into vertices so architectural relief stays crisp.
        s *= ny > 0.5 ? 1.04 : ny < -0.5 ? 0.80 : 0.96 + 0.04 * (nrm.getX(i) * 0.5 + 0.5);
      }
      if (grad) {
        const y = pos.getY(i);
        const t = Math.min(1, Math.max(0, (y - grad.y0) / Math.max(0.01, grad.y1 - grad.y0)));
        s *= grad.lo + (grad.hi - grad.lo) * t;
      }
      colors[i * 3] = Math.min(1, cr * s);
      colors[i * 3 + 1] = Math.min(1, cg * s);
      colors[i * 3 + 2] = Math.min(1, cb * s);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.buckets[bucket].push(g);
  }

  addBox(bucket, x, y0, z, sx, sy, sz, hex, rotY = 0, opts = null) {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = new THREE.Matrix4();
    if (rotY !== 0) {
      m.makeRotationY(rotY);
      m.setPosition(x, y0 + sy * 0.5, z);
    } else {
      m.makeTranslation(x, y0 + sy * 0.5, z);
    }
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addLocalBox(bucket, frame, lx, y0, lz, sx, sy, sz, hex, localRotY = 0, opts = null) {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const m = frame.localMatrix(lx, y0 + sy * 0.5, lz, localRotY);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addLocalCyl(bucket, frame, lx, y0, lz, rTop, rBot, h, segs, hex, opts = null) {
    if (h <= 0.001) return;
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    const m = frame.localMatrix(lx, y0 + h * 0.5, lz, 0);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addWorldCyl(bucket, x, y0, z, rTop, rBot, h, segs, hex, opts = null) {
    if (h <= 0.001) return;
    const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    const m = new THREE.Matrix4().makeTranslation(x, y0 + h * 0.5, z);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addLocalSphere(bucket, frame, lx, yc, lz, rx, ry, rz, wSegs, hSegs, hex, opts = null) {
    const g = new THREE.SphereGeometry(1, wSegs, hSegs);
    g.scale(rx, ry, rz);
    const m = frame.localMatrix(lx, yc, lz, 0);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addLocalDome(bucket, frame, lx, y0, lz, r, h, wSegs, hSegs, hex, opts = null) {
    const g = new THREE.SphereGeometry(1, wSegs, hSegs, 0, Math.PI * 2, 0, Math.PI * 0.5);
    g.scale(r, h, r);
    const m = frame.localMatrix(lx, y0, lz, 0);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  addLocalTriPrism(bucket, frame, lx, y0, lz, width, height, depth, hex, localRotY = 0, opts = null) {
    // Triangular gable/pediment prism in local space: base width along local X, peak height along Y, depth along local Z.
    const shape = new THREE.Shape();
    shape.moveTo(-width * 0.5, 0);
    shape.lineTo(width * 0.5, 0);
    shape.lineTo(0, height);
    shape.closePath();
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    g.translate(0, 0, -depth * 0.5);
    const m = frame.localMatrix(lx, y0, lz, localRotY);
    this.add(bucket, g, hex, Object.assign({}, opts, { matrix: m }));
    g.dispose();
  }

  build() {
    const group = new THREE.Group();
    group.name = this.name;
    let drawCalls = 0;
    let triangles = 0;

    const specs = [
      ['matte', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.87, metalness: 0.04 }), true],
      ['glass', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22, metalness: 0.0 }), true], // no env map: metalness would render glass near-black (review)
      ['metal', () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.32 }), true],
      ['glow', () => new THREE.MeshBasicMaterial({ vertexColors: true }), false],
    ];

    for (const [key, makeMat, shadows] of specs) {
      const list = this.buckets[key];
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      list.length = 0;
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, makeMat());
      mesh.name = `${this.name}_${key}`;
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      group.add(mesh);
      drawCalls += 1;
      triangles += Math.round((merged.attributes.position.count || 0) / 3);
    }

    group.userData.stats = { drawCalls, triangles };
    return group;
  }
}

// ============================================================================
// Polygon & Footprint Geometry (XZ plane: +x East, +z South, +y Up)
// ============================================================================

/** Signed area in XZ; negative means CCW when viewed from +y above. */
export function signedAreaXZ(pts) {
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % n];
    s += x0 * z1 - x1 * z0;
  }
  return s * 0.5;
}

export function cleanRing(pts) {
  if (!pts || pts.length < 3) return [];
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.05) {
      out.push([p[0], p[1]]);
    }
  }
  while (out.length > 2) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.05) out.pop();
    else break;
  }
  return out;
}

/** Ensure ring is CCW when viewed from +y (signedAreaXZ < 0). */
export function ensureCCW(pts) {
  const ring = cleanRing(pts);
  if (ring.length < 3) return ring;
  return signedAreaXZ(ring) > 0 ? ring.slice().reverse() : ring;
}

/** Ensure ring is CW when viewed from +y (signedAreaXZ > 0), for holes. */
export function ensureCW(pts) {
  const ring = cleanRing(pts);
  if (ring.length < 3) return ring;
  return signedAreaXZ(ring) < 0 ? ring.slice().reverse() : ring;
}

export function polygonCentroid(pts) {
  const ring = ensureCCW(pts);
  let a2 = 0, cx = 0, cz = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % n];
    const cross = x0 * z1 - x1 * z0;
    a2 += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }
  if (Math.abs(a2) < 1e-5) {
    let sx = 0, sz = 0;
    for (const [x, z] of ring) { sx += x; sz += z; }
    return [sx / Math.max(1, n), sz / Math.max(1, n)];
  }
  return [cx / (3 * a2), cz / (3 * a2)];
}

/**
 * Offset a CCW ring in XZ. Positive `inset` moves edges INWARD; negative expands OUTWARD.
 * Clamped bevel joins prevent spikes at sharp corners.
 */
export function offsetRing(pts, inset) {
  const ring = ensureCCW(pts);
  const n = ring.length;
  if (n < 3 || Math.abs(inset) < 1e-4) return ring;
  const out = [];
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

    // Inward normals for CCW ring in XZ are (dz, -dx)
    const n0x = dz0, n0z = -dx0;
    const n1x = dz1, n1z = -dx1;

    let bx = n0x + n1x, bz = n0z + n1z;
    const bl = Math.hypot(bx, bz);
    if (bl < 1e-4) {
      out.push([curr[0] + n1x * inset, curr[1] + n1z * inset]);
    } else {
      bx /= bl; bz /= bl;
      const denom = Math.max(0.35, bx * n0x + bz * n0z);
      const dist = Math.min(Math.abs(inset) * 2.2, Math.abs(inset) / denom) * Math.sign(inset);
      out.push([curr[0] + bx * dist, curr[1] + bz * dist]);
    }
  }
  return out;
}

/** Extrude a CCW XZ polygon ring (with optional CW holes) from y0 to y1. */
export function extrudeFootprint(fp, y0, y1, holes = [], inset = 0) {
  const h = y1 - y0;
  if (h <= 0.001) return null;
  const ring = inset !== 0 ? offsetRing(fp, inset) : ensureCCW(fp);
  if (ring.length < 3) return null;

  const shape = new THREE.Shape();
  shape.moveTo(ring[0][0], -ring[0][1]);
  for (let i = 1; i < ring.length; i++) {
    shape.lineTo(ring[i][0], -ring[i][1]);
  }
  shape.closePath();

  if (holes && holes.length) {
    for (const hRing of holes) {
      const cw = ensureCW(hRing);
      if (cw.length < 3) continue;
      const path = new THREE.Path();
      path.moveTo(cw[0][0], -cw[0][1]);
      for (let i = 1; i < cw.length; i++) path.lineTo(cw[i][0], -cw[i][1]);
      path.closePath();
      shape.holes.push(path);
    }
  }

  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/**
 * Build a sloped frustum/mansard/hipped shell from a base ring at y0 to an inset top ring at y1.
 * Includes flat top deck cap.
 */
export function buildTaperedShell(fp, y0, y1, insetBottom = 0, insetTop = 1.4, capTop = true) {
  const bot = offsetRing(fp, insetBottom);
  const top = offsetRing(fp, insetTop);
  const n = bot.length;
  if (n < 3 || top.length !== n) return extrudeFootprint(fp, y0, y1, [], insetBottom);

  const positions = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const b0 = bot[i], b1 = bot[j];
    const t0 = top[i], t1 = top[j];
    // Outward winding for CCW ring in XZ: b0 -> b1 -> t1 and b0 -> t1 -> t0
    positions.push(
      b0[0], y0, b0[1],
      b1[0], y0, b1[1],
      t1[0], y1, t1[1],
      b0[0], y0, b0[1],
      t1[0], y1, t1[1],
      t0[0], y1, t0[1]
    );
  }

  const slopeGeom = new THREE.BufferGeometry();
  slopeGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  slopeGeom.computeVertexNormals();

  if (!capTop) return slopeGeom;

  const capShape = new THREE.Shape();
  capShape.moveTo(top[0][0], -top[0][1]);
  for (let i = 1; i < n; i++) capShape.lineTo(top[i][0], -top[i][1]);
  capShape.closePath();
  const capGeom = new THREE.ShapeGeometry(capShape).toNonIndexed();
  capGeom.rotateX(-Math.PI / 2);
  capGeom.translate(0, y1, 0);
  if (capGeom.attributes.uv) capGeom.deleteAttribute('uv');
  capGeom.computeVertexNormals();

  const merged = mergeGeometries([slopeGeom, capGeom], false);
  slopeGeom.dispose();
  capGeom.dispose();
  return merged;
}

/**
 * Add a clean 4-sided hipped roof over a local rectangle (lx, lz, w, d) in frame space.
 * Supports sharp ridge (flatTopFrac = 0) or flat-deck hipped crown (flatTopFrac > 0), with eave overhang & solid soffit.
 */
export function addHippedRoofBox(builder, frame, lx, y0, lz, w, d, roofH, {
  overhang = 0.55,
  roofHex,
  ridgeAlong = 'auto', // 'x' | 'z' | 'auto'
  flatTopFrac = 0.0,
  hipSlopeRatio = 1.0, // 1.0 = equal pitch on hip ends and main slopes
  bucket = 'matte',
  soffitHex = null,
} = {}) {
  const W = w + overhang * 2;
  const D = d + overhang * 2;
  const hw = W * 0.5;
  const hd = D * 0.5;
  const y1 = y0 + Math.max(0.25, roofH);

  const alongX = ridgeAlong === 'x' || (ridgeAlong === 'auto' && W >= D);
  let tw, td;
  if (alongX) {
    td = hd * Math.min(0.6, Math.max(0, flatTopFrac));
    tw = Math.max(0, hw - (hd - td) * hipSlopeRatio);
  } else {
    tw = hw * Math.min(0.6, Math.max(0, flatTopFrac));
    td = Math.max(0, hd - (hw - tw) * hipSlopeRatio);
  }

  const pSW = [-hw, y0, hd], pSE = [hw, y0, hd], pNE = [hw, y0, -hd], pNW = [-hw, y0, -hd];
  const tSW = [-tw, y1, td], tSE = [tw, y1, td], tNE = [tw, y1, -td], tNW = [-tw, y1, -td];

  const pos = [];
  const pushTri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-10) return;
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (a, b, c, dPt) => { pushTri(a, b, c); pushTri(a, c, dPt); };

  // 4 outward-facing hipped slopes
  pushQuad(pSW, pSE, tSE, tSW); // +z front
  pushQuad(pSE, pNE, tNE, tSE); // +x right
  pushQuad(pNE, pNW, tNW, tNE); // -z back
  pushQuad(pNW, pSW, tSW, tNW); // -x left
  // Optional flat top deck
  if (tw > 0.02 && td > 0.02) {
    pushQuad(tSW, tSE, tNE, tNW);
  }

  const m = frame.localMatrix(lx, 0, lz, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  builder.add(bucket, g, roofHex, { matrix: m, grad: { y0, y1, lo: 0.90, hi: 1.07 } });
  g.dispose();

  // Solid underside eave soffit so overhanging eaves never look hollow from ground level
  if (overhang > 0.05) {
    const spos = [];
    const pt = (a, b, c) => spos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    pt(pSW, pNW, pNE);
    pt(pSW, pNE, pSE);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3));
    sg.computeVertexNormals();
    builder.add('matte', sg, soffitHex != null ? soffitHex : tintHex(roofHex, 0.82), { matrix: m });
    sg.dispose();
  }
}

/**
 * Add a crisp pitched gabled roof (thick overhanging roof planes + masonry gable end triangles + optional rake trim)
 * over a local rectangle (lx, lz, w, d).
 */
export function addGabledRoofBox(builder, frame, lx, y0, lz, w, d, roofH, {
  overhang = 0.55,
  rakeOverhang = 0.45,
  roofHex,
  gableHex,
  trimHex = null,
  ridgeAlong = 'x', // 'x' or 'z'
  bucket = 'matte',
  closeEnds = true,
  endInset = 0.02,
} = {}) {
  const localRotY = ridgeAlong === 'z' ? Math.PI * 0.5 : 0;
  // In rotated space, ridge ALWAYS runs along local X' (length L), span across Z' (width S)
  const L = ridgeAlong === 'z' ? d : w;
  const S = ridgeAlong === 'z' ? w : d;
  const hL = L * 0.5 + rakeOverhang;
  const hS = S * 0.5 + overhang;
  const slopeLen = Math.hypot(hS, roofH);
  const slopeAngle = Math.atan2(roofH, hS);
  const thick = 0.24;

  // Two sloped roof slabs with real thickness
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(hL * 2, thick, slopeLen + 0.14);
    g.rotateX(s * slopeAngle);
    g.translate(0, y0 + roofH * 0.5 + thick * 0.35, s * hS * 0.5);
    const m = frame.localMatrix(lx, 0, lz, localRotY);
    builder.add(bucket, g, roofHex, { matrix: m, grad: { y0, y1: y0 + roofH, lo: 0.90, hi: 1.07 } });
    g.dispose();
  }

  // Ridge cap bar
  builder.addLocalBox(bucket, frame, lx, y0 + roofH - 0.04, lz, hL * 2 + 0.06, 0.24, 0.32, tintHex(roofHex, 0.86), localRotY);

  // Masonry triangular gable end walls closing the two ends flush with walls below
  if (closeEnds && gableHex != null) {
    const gL = Math.max(0.2, L - endInset * 2);
    const shape = new THREE.Shape();
    shape.moveTo(-S * 0.5, 0);
    shape.lineTo(S * 0.5, 0);
    shape.lineTo(0, roofH + 0.05);
    shape.closePath();
    const eg = new THREE.ExtrudeGeometry(shape, { depth: gL, bevelEnabled: false });
    eg.translate(0, 0, -gL * 0.5);
    eg.rotateY(Math.PI * 0.5); // triangle spans Z', extruded along X'
    const m = frame.localMatrix(lx, y0, lz, localRotY);
    builder.add('matte', eg, gableHex, { matrix: m });
    eg.dispose();

    // Optional stone/wood rake coping strips along both gable ends (m already translates by y0!)
    if (trimHex != null) {
      const rakeSpan = Math.hypot(S * 0.5 + 0.12, roofH + 0.12);
      for (const endS of [-1, 1]) {
        for (const sideS of [-1, 1]) {
          const rg = new THREE.BoxGeometry(0.36, 0.26, rakeSpan + 0.16);
          rg.rotateX(sideS * slopeAngle);
          rg.translate(endS * (L * 0.5 + 0.06), roofH * 0.5 + 0.18, sideS * (S * 0.25 + 0.05));
          builder.add('matte', rg, trimHex, { matrix: m });
          rg.dispose();
        }
      }
    }
  }
}

/**
 * Compute a safe, walkable search-teleport entrance point {x, z, heading} outside a landmark facing (targetX, targetZ).
 * Frame angle convention: 0 = east (+x), PI/2 = north (-z), so facing (dx, dz) = atan2(-dz, dx).
 */
export function computeEntrance(ctx, x, z, targetX, targetZ) {
  let px = x, pz = z;
  const isBlocked = (qx, qz) => {
    if (ctx && typeof ctx.waterAt === 'function' && ctx.waterAt(qx, qz)) return true;
    if (ctx && ctx.collision && typeof ctx.collision.solidAt === 'function') {
      const gy = groundY(ctx, qx, qz, 0);
      if (ctx.collision.solidAt(qx, gy + 1.0, qz)) return true;
    }
    return false;
  };
  if (isBlocked(px, pz)) {
    let dx = px - targetX, dz = pz - targetZ;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const rx = -dz, rz = dx;
    // Try nudging outward/inward or sideways by 2..10 m until clear
    const offsets = [
      [2, 0], [4, 0], [-2, 0], [0, 3], [0, -3], [3, 3], [3, -3], [6, 0], [-4, 0], [0, 6], [0, -6], [8, 0],
    ];
    for (const [fwd, side] of offsets) {
      const cx = px + dx * fwd + rx * side;
      const cz = pz + dz * fwd + rz * side;
      if (!isBlocked(cx, cz)) {
        px = cx; pz = cz;
        break;
      }
    }
  }
  return { x: px, z: pz, heading: Math.atan2(-(targetZ - pz), targetX - px) };
}

/**
 * 2D Convex Hull (Andrew's monotone chain) in XZ.
 */
function convexHullXZ(pts) {
  const sorted = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length <= 3) return sorted;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/**
 * Compute minimum-area Oriented Bounding Box (OBB) aligned to real footprint walls,
 * oriented so local +z ("front") points closest to `frontDir` (default South [0, 1]).
 * Local coordinate system is strictly right-handed: right (+xLocal) x up (+y) = front (+zLocal).
 */
export function analyzeFootprint(fp, frontDir = [0, 1]) {
  const ring = ensureCCW(fp);
  const hull = convexHullXZ(ring);
  const [polyCx, polyCz] = polygonCentroid(ring);
  const area = Math.abs(signedAreaXZ(ring));

  let bestArea = Infinity;
  let best = null;

  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const len = Math.hypot(ex, ez);
    if (len < 1e-4) continue;
    const ux = ex / len, uz = ez / len;
    const vx = -uz, vz = ux; // perpendicular

    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of ring) {
      const pu = x * ux + z * uz;
      const pv = x * vx + z * vz;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }
    const w = maxU - minU;
    const d = maxV - minV;
    const obbArea = w * d;
    if (obbArea < bestArea) {
      bestArea = obbArea;
      const cu = (minU + maxU) * 0.5;
      const cv = (minV + maxV) * 0.5;
      best = {
        cx: cu * ux + cv * vx,
        cz: cu * uz + cv * vz,
        ux, uz, vx, vz, w, d,
      };
    }
  }

  if (!best) {
    best = { cx: polyCx, cz: polyCz, ux: 1, uz: 0, vx: 0, vz: 1, w: 10, d: 10 };
  }

  // Pick which of (+u, -u, +v, -v) aligns closest to desired frontDir (+zLocal).
  const fLen = Math.hypot(frontDir[0], frontDir[1]) || 1;
  const fdx = frontDir[0] / fLen, fdz = frontDir[1] / fLen;

  const candidates = [
    { fx: best.ux, fz: best.uz, d: best.w, w: best.d },
    { fx: -best.ux, fz: -best.uz, d: best.w, w: best.d },
    { fx: best.vx, fz: best.vz, d: best.d, w: best.w },
    { fx: -best.vx, fz: -best.vz, d: best.d, w: best.w },
  ];
  let chosen = candidates[0];
  let bestDot = -Infinity;
  for (const c of candidates) {
    const dot = c.fx * fdx + c.fz * fdz;
    if (dot > bestDot) {
      bestDot = dot;
      chosen = c;
    }
  }

  // Right-handed frame: right = up (0,1,0) x front (fx,0,fz) = (fz, 0, -fx).
  // Verify: right x up = (fz,0,-fx) x (0,1,0) = (fx, 0, fz) = front. Det = +1.
  const fx = chosen.fx, fz = chosen.fz;
  const rx = fz, rz = -fx;
  const cx = best.cx, cz = best.cz;
  const w = chosen.w, d = chosen.d;
  const hw = w * 0.5, hd = d * 0.5;

  const toWorld = (lx, lz) => [cx + lx * rx + lz * fx, cz + lx * rz + lz * fz];
  const toLocal = (x, z) => {
    const dx = x - cx, dz = z - cz;
    return [dx * rx + dz * rz, dx * fx + dz * fz];
  };

  // Matrix mapping local (lx, ly, lz) -> world (x, y, z), optional local rotation around Y.
  const localMatrix = (lx = 0, ly = 0, lz = 0, localRotY = 0) => {
    const m = new THREE.Matrix4();
    const [wx, wz] = toWorld(lx, lz);
    if (localRotY !== 0) {
      const c = Math.cos(localRotY), s = Math.sin(localRotY);
      // Local rotated X = c*right - s*front, local rotated Z = s*right + c*front
      const rrx = c * rx - s * fx, rrz = c * rz - s * fz;
      const ffx = s * rx + c * fx, ffz = s * rz + c * fz;
      m.set(
        rrx, 0, ffx, wx,
        0, 1, 0, ly,
        rrz, 0, ffz, wz,
        0, 0, 0, 1
      );
    } else {
      m.set(
        rx, 0, fx, wx,
        0, 1, 0, ly,
        rz, 0, fz, wz,
        0, 0, 0, 1
      );
    }
    return m;
  };

  // Frame rotation angle in Three.js Y-rotation convention (matches box collider rot).
  // When rotY = theta, Three.js maps local (1,0,0) -> (cos theta, 0, -sin theta) = (rx, 0, rz)
  // so theta = atan2(-rz, rx).
  const rotY = Math.atan2(-rz, rx);

  // Extract simplified exterior wall edges with outward normals
  const edges = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;
    // Outward normal for CCW ring in XZ is (-dz/len, dx/len)
    const nx = -dz / len, nz = dx / len;
    const mx = (a[0] + b[0]) * 0.5, mz = (a[1] + b[1]) * 0.5;
    // Tangent along edge (a->b) = (dx/len, dz/len). Box with X along edge and Z along outward normal:
    // Verify right-handed: tangent x up = (-dz, 0, dx) = outward normal!
    const edgeRotY = Math.atan2(-dz, dx);
    edges.push({ a, b, mx, mz, tx: dx / len, tz: dz / len, nx, nz, len, rotY: edgeRotY });
  }

  const localRing = ring.map(([x, z]) => toLocal(x, z));

  return {
    ring, localRing, cx, cz, polyCx, polyCz, area,
    w, d, hw, hd, rx, rz, fx, fz, rotY,
    toWorld, toLocal, localMatrix, edges,
  };
}

/**
 * Sample terrain height safely (returns fallback if ctx.heightAt is absent).
 */
export function groundY(ctx, x, z, fallback = 0) {
  if (ctx && typeof ctx.heightAt === 'function') {
    const y = ctx.heightAt(x, z);
    if (Number.isFinite(y)) return y;
  }
  return fallback;
}

/**
 * Compute terrain stats (min, max, mean) across a ring of points.
 */
export function ringGroundStats(ctx, ring, fallback = 0) {
  let min = Infinity, max = -Infinity, sum = 0;
  for (const [x, z] of ring) {
    const y = groundY(ctx, x, z, fallback);
    if (y < min) min = y;
    if (y > max) max = y;
    sum += y;
  }
  if (!ring.length) return { min: fallback, max: fallback, avg: fallback };
  return { min, max, avg: sum / ring.length };
}

/**
 * Add an oriented box collider in building-local frame coordinates.
 * Note: docs/ENGINE-API.md defines box collider rot in frame angle convention (0 = +x, PI/2 = -z, CCW from above),
 * which equals Three.js rotation.y = atan2(-rz, rx)!
 */
export function addLocalColliderBox(ctx, frame, lx, y0, lz, w, d, y1, extraRot = 0) {
  if (!ctx || typeof ctx.addCollider !== 'function') return;
  const [x, z] = frame.toWorld(lx, lz);
  ctx.addCollider({
    type: 'box',
    x, z,
    w, d,
    rot: frame.rotY + extraRot,
    y0, y1,
  });
}

// ============================================================================
// Building / Area Resolution Helpers
// ============================================================================

/**
 * Resolve one or more real Building records from ctx by ids (`replaces`) or name patterns (`find`).
 */
export function resolveBuildings(ctx, entry) {
  const found = [];
  const seen = new Set();

  if (entry.replaces && entry.replaces.length && typeof ctx.building === 'function') {
    for (const id of entry.replaces) {
      const b = ctx.building(id);
      if (b && !seen.has(b.id)) {
        seen.add(b.id);
        found.push(b);
      }
    }
  }
  if (found.length) return found;

  const buildings = ctx && ctx.world && Array.isArray(ctx.world.buildings) ? ctx.world.buildings : [];
  const patterns = [];
  if (entry.find && entry.find.name) patterns.push(entry.find.name.toLowerCase());
  if (entry.find && Array.isArray(entry.find.aliases)) {
    for (const a of entry.find.aliases) patterns.push(a.toLowerCase());
  }
  if (entry.name) patterns.push(entry.name.toLowerCase());

  for (const pat of patterns) {
    for (const b of buildings) {
      if (seen.has(b.id)) continue;
      const names = [b.name, ...(b.alt || [])].filter(Boolean).map(s => s.toLowerCase());
      if (names.some(n => n === pat || n.includes(pat))) {
        seen.add(b.id);
        found.push(b);
      }
    }
    if (found.length) return found;
  }
  return found;
}

export function resolveBuilding(ctx, entry) {
  const list = resolveBuildings(ctx, entry);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  // Return the largest building if multiple match
  return list.slice().sort((a, b) => Math.abs(signedAreaXZ(b.fp)) - Math.abs(signedAreaXZ(a.fp)))[0];
}

export function resolveArea(ctx, names, kinds = null) {
  const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
  const pats = (Array.isArray(names) ? names : [names]).map(s => s.toLowerCase());
  for (const pat of pats) {
    const matches = areas.filter(a => {
      if (kinds && !kinds.includes(a.kind)) return false;
      const n = (a.name || '').toLowerCase();
      return n === pat || n.includes(pat);
    });
    if (matches.length) {
      matches.sort((a, b) => Math.abs(signedAreaXZ(b.ring)) - Math.abs(signedAreaXZ(a.ring)));
      return matches[0];
    }
  }
  return null;
}

/**
 * Derive clean vertical dimensions from a Building record while honoring real lidar heights.
 */
export function buildingHeights(b, defaults = { wallH: 10, roofH: 2 }) {
  const base = Number.isFinite(b.base) ? b.base : 0;
  let eave = Number.isFinite(b.eave) ? b.eave : base + defaults.wallH;
  let top = Number.isFinite(b.top) ? b.top : eave + defaults.roofH;
  // When lidar/OSM height is missing (h === 'none'), the pipeline falls back to base + 7m flat.
  // Use the building's known architectural proportions until real lidar fills in.
  if (b.h === 'none') {
    eave = base + defaults.wallH;
    top = eave + defaults.roofH;
  }
  if (eave < base + 2.5) eave = base + defaults.wallH;
  if (top < eave) top = eave;
  return {
    base,
    eave,
    top,
    wallH: eave - base,
    roofH: Math.max(0, top - eave),
    totalH: top - base,
    foundationY: base - 2.2, // sink into Reno hillside so downhill side never floats
  };
}

// ============================================================================
// Reusable Architectural Components (Flush Wall Windows, Arches, Stairs, Props)
// ============================================================================

/**
 * Stamp rows of recessed windows + frames + sills/lintels flush along an exterior wall edge.
 */
export function stampEdgeWindows(builder, edge, {
  yFloors,         // array of sill Y coordinates per floor
  winH = 2.0,      // window height (or array matching yFloors)
  winW = 1.35,     // glass width
  spacing = 3.2,   // bay spacing
  margin = 1.6,    // end margin from corners
  glassHex,
  frameHex,
  sillHex = null,
  lintelHex = null,
  mullionV = 1,    // interior vertical mullions
  mullionH = 1,    // interior horizontal transoms
  outOffset = 0.06,
}) {
  const usable = edge.len - margin * 2;
  if (usable < winW + 0.4) return;
  const count = Math.max(1, Math.floor(usable / spacing));
  const step = usable / count;

  for (let i = 0; i < count; i++) {
    const u = -edge.len * 0.5 + margin + (i + 0.5) * step;
    const wx = edge.mx + edge.tx * u;
    const wz = edge.mz + edge.tz * u;

    for (let f = 0; f < yFloors.length; f++) {
      const y0 = yFloors[f];
      const h = Array.isArray(winH) ? winH[f] : winH;
      const gx = wx + edge.nx * outOffset;
      const gz = wz + edge.nz * outOffset;

      // Dark glass pane
      builder.addBox('glass', gx, y0, gz, winW, h, 0.12, glassHex, edge.rotY);

      // Frame surround
      if (frameHex != null) {
        const fx = wx + edge.nx * (outOffset + 0.04);
        const fz = wz + edge.nz * (outOffset + 0.04);
        const ft = 0.09;
        // Left & right jambs
        builder.addBox('matte', fx - edge.tx * (winW * 0.5), y0, fz - edge.tz * (winW * 0.5), ft, h, 0.14, frameHex, edge.rotY);
        builder.addBox('matte', fx + edge.tx * (winW * 0.5), y0, fz + edge.tz * (winW * 0.5), ft, h, 0.14, frameHex, edge.rotY);
        // Interior mullions
        for (let mv = 1; mv <= mullionV; mv++) {
          const off = -winW * 0.5 + (winW * mv) / (mullionV + 1);
          builder.addBox('matte', fx + edge.tx * off, y0, fz + edge.tz * off, 0.06, h, 0.12, frameHex, edge.rotY);
        }
        for (let mh = 1; mh <= mullionH; mh++) {
          const hy = y0 + (h * mh) / (mullionH + 1);
          builder.addBox('matte', fx, hy - 0.03, fz, winW, 0.06, 0.12, frameHex, edge.rotY);
        }
      }
      if (sillHex != null) {
        const sx = wx + edge.nx * (outOffset + 0.08);
        const sz = wz + edge.nz * (outOffset + 0.08);
        builder.addBox('matte', sx, y0 - 0.12, sz, winW + 0.24, 0.14, 0.22, sillHex, edge.rotY);
      }
      if (lintelHex != null) {
        const lx = wx + edge.nx * (outOffset + 0.08);
        const lz = wz + edge.nz * (outOffset + 0.08);
        builder.addBox('matte', lx, y0 + h, lz, winW + 0.26, 0.18, 0.22, lintelHex, edge.rotY);
      }
    }
  }
}

/**
 * Add a brick/stone semicircular arch opening in local building frame along local X (facing +z or -z).
 * Builds an actual curved arch spandrel geometry (NOT a flat rectangle!) with recessed depth.
 */
export function addLocalArchBay(builder, frame, lx, y0, lz, bayW, clearH, totalH, depth, wallHex, trimHex = null, localRotY = 0) {
  const archW = bayW * 0.72;
  const r = archW * 0.5;
  const springY = Math.max(1.2, clearH - r);

  const shape = new THREE.Shape();
  shape.moveTo(-bayW * 0.5, 0);
  shape.lineTo(-r, 0);
  shape.lineTo(-r, springY);
  // Semicircular arch cutout from PI to 0
  const segs = 12;
  for (let i = 1; i <= segs; i++) {
    const a = Math.PI - (Math.PI * i) / segs;
    shape.lineTo(Math.cos(a) * r, springY + Math.sin(a) * r);
  }
  shape.lineTo(r, 0);
  shape.lineTo(bayW * 0.5, 0);
  shape.lineTo(bayW * 0.5, totalH);
  shape.lineTo(-bayW * 0.5, totalH);
  shape.closePath();

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth * 0.5);
  const m = frame.localMatrix(lx, y0, lz, localRotY);
  builder.add('matte', g, wallHex, { matrix: m });
  g.dispose();

  // Optional stone pier bases
  if (trimHex != null) {
    const pierW = (bayW - archW) * 0.5 + 0.08;
    builder.addLocalBox('matte', frame, lx - bayW * 0.5 + pierW * 0.45, y0, lz, pierW + 0.12, 1.35, depth + 0.16, trimHex, localRotY);
    builder.addLocalBox('matte', frame, lx + bayW * 0.5 - pierW * 0.45, y0, lz, pierW + 0.12, 1.35, depth + 0.16, trimHex, localRotY);
  }
}

/**
 * Add an exterior stair flight in local building space descending from yTop at lzStart toward lzStart + dirZ * run.
 */
export function addLocalStairs(builder, frame, lx, yBot, yTop, lzTop, width, run, steps, hex, dirZ = 1, ctx = null, withCollider = false) {
  const n = Math.max(2, steps);
  const rise = yTop - yBot;
  if (rise <= 0.05) return;
  const stepH = rise / n;
  const stepD = run / n;
  for (let i = 0; i < n; i++) {
    const sy = stepH * (n - i);
    const sz = stepD;
    const zPos = lzTop + dirZ * (i + 0.5) * stepD;
    builder.addLocalBox('matte', frame, lx, yBot, zPos, width, sy, sz + 0.02, hex);
    if (withCollider && ctx) {
      addLocalColliderBox(ctx, frame, lx, yBot, zPos, width, sz, yBot + sy);
    }
  }
}

/**
 * UNR classic black-iron fluted campus lamppost with glowing frosted glass globe.
 */
export function addCampusLamp(builder, x, y0, z, height = 4.2) {
  const poleHex = 0x262a2e;
  builder.addWorldCyl('metal', x, y0, z, 0.22, 0.28, 0.35, 8, 0x9e9b95); // concrete base
  builder.addWorldCyl('metal', x, y0 + 0.35, z, 0.10, 0.16, 0.65, 8, poleHex); // fluted pedestal
  builder.addWorldCyl('metal', x, y0 + 1.0, z, 0.06, 0.08, height - 1.35, 8, poleHex); // shaft
  builder.addWorldCyl('metal', x, y0 + height - 0.38, z, 0.18, 0.09, 0.12, 8, poleHex); // fitter collar
  const g = new THREE.SphereGeometry(0.24, 10, 8);
  g.scale(1, 1.18, 1);
  const m = new THREE.Matrix4().makeTranslation(x, y0 + height - 0.06, z);
  builder.add('glow', g, 0xfff6e0, { matrix: m, flatColor: true });
  g.dispose();
}

/**
 * UNR campus wooden-slat bench with dark metal legs/armrests.
 */
export function addParkBench(builder, x, y0, z, rotY = 0) {
  const wood = 0x7b5336;
  const iron = 0x2a2d30;
  const cos = Math.cos(rotY), sin = Math.sin(rotY);
  const tx = cos, tz = -sin;
  const nx = sin, nz = cos;

  // Seat and backrest
  builder.addBox('matte', x, y0 + 0.44, z, 1.85, 0.07, 0.46, wood, rotY);
  builder.addBox('matte', x - nx * 0.20, y0 + 0.62, z - nz * 0.20, 1.85, 0.36, 0.07, wood, rotY);
  // Metal end frames
  for (const side of [-0.78, 0.78]) {
    builder.addBox('metal', x + tx * side, y0, z + tz * side, 0.08, 0.66, 0.50, iron, rotY);
  }
}

/**
 * Stylised low-poly tree merged directly into the landmark's matte bucket (0 extra draw calls).
 * style: 'elm' | 'willow' | 'conifer'
 */
export function addStylisedTree(builder, x, y0, z, height, radius, style = 'elm', seed = 1) {
  const pal = builder.pal;
  const s = (n) => {
    const v = Math.sin(seed * 127.1 + n * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };

  if (style === 'conifer') {
    const trunkH = height * 0.28;
    builder.addWorldCyl('matte', x, y0 - 0.2, z, radius * 0.08, radius * 0.14, trunkH + 0.4, 6, pal.trunk);
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const t = i / tiers;
      const r = radius * (1.0 - t * 0.62);
      const h = height * (0.34 - t * 0.03);
      const ty = y0 + trunkH + t * height * 0.54;
      const g = new THREE.ConeGeometry(r, h, 7);
      const m = new THREE.Matrix4().makeRotationY(s(i) * Math.PI).setPosition(x, ty + h * 0.5, z);
      builder.add('matte', g, tintHex(pal.conifer, 0.92 + t * 0.14), { matrix: m });
      g.dispose();
    }
    return;
  }

  if (style === 'willow') {
    // Graceful weeping willow: slender dark trunk + cascading feathery multi-tier weeping crown
    const trunkH = height * 0.44;
    builder.addWorldCyl('matte', x, y0 - 0.2, z, radius * 0.07, radius * 0.13, trunkH + 0.4, 7, pal.trunk);
    const willowHex = mixHex(pal.treeLeaf, 0xa8c256, 0.46);
    const willowTip = mixHex(willowHex, 0xc8d868, 0.35);

    // Upper soft dome crown
    const topG = new THREE.IcosahedronGeometry(radius * 0.68, 1);
    topG.scale(1.18, 0.72, 1.18);
    builder.add('matte', topG, tintHex(willowHex, 1.05), {
      matrix: new THREE.Matrix4().makeTranslation(x, y0 + height * 0.72, z),
    });
    topG.dispose();

    // Cascading ring of tapered weeping foliage boughs (teardrop/ovoid drapes, soft organic silhouette)
    const boughG = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + s(i) * 0.35;
      const dr = radius * (0.52 + s(i + 10) * 0.18);
      const rx = radius * (0.34 + s(i + 15) * 0.08);
      const ry = height * (0.28 + s(i + 20) * 0.07);
      const m = new THREE.Matrix4()
        .makeRotationY(a)
        .scale(new THREE.Vector3(rx, ry, rx * 0.85))
        .setPosition(x + Math.cos(a) * dr, y0 + height * 0.50, z + Math.sin(a) * dr);
      builder.add('matte', boughG, i % 2 === 0 ? willowHex : willowTip, { matrix: m });
    }
    // Lower feathery tips drifting gently near the shoreline
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.4 + s(i + 40) * 0.4;
      const dr = radius * 0.68;
      const m = new THREE.Matrix4()
        .makeRotationY(a)
        .scale(new THREE.Vector3(radius * 0.24, height * 0.19, radius * 0.24))
        .setPosition(x + Math.cos(a) * dr, y0 + height * 0.28, z + Math.sin(a) * dr);
      builder.add('matte', boughG, tintHex(willowTip, 0.94), { matrix: m });
    }
    boughG.dispose();
    return;
  }

  // Classic American Elm (tall open vase canopy with natural autumn-collegiate warmth)
  const trunkH = height * 0.42;
  builder.addWorldCyl('matte', x, y0 - 0.2, z, radius * 0.07, radius * 0.13, trunkH + 0.5, 7, pal.trunk);
  const leafBase = mixHex(pal.treeLeaf, pal.treeLeafDry, s(1) * 0.45);
  const crownG = new THREE.IcosahedronGeometry(1, 1);
  const mMain = new THREE.Matrix4()
    .makeRotationY(s(3) * Math.PI)
    .scale(new THREE.Vector3(radius * 0.82, radius * 0.66, radius * 0.82))
    .setPosition(x, y0 + height * 0.72, z);
  builder.add('matte', crownG, tintHex(leafBase, 1.02), { matrix: mMain });

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + s(i + 5) * 0.7;
    const lobeR = radius * (0.48 + s(i + 8) * 0.16);
    const lm = new THREE.Matrix4()
      .makeRotationY(s(i + 20) * Math.PI)
      .scale(new THREE.Vector3(lobeR * 1.1, lobeR * 0.74, lobeR * 0.95))
      .setPosition(
        x + Math.cos(a) * radius * 0.48,
        y0 + height * (0.58 + s(i + 12) * 0.16),
        z + Math.sin(a) * radius * 0.48
      );
    builder.add('matte', crownG, tintHex(leafBase, 0.88 + s(i + 15) * 0.22), { matrix: lm });
  }
  crownG.dispose();
}
