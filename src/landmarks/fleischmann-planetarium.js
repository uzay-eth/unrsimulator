import * as THREE from 'three';
import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildingHeights,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

/**
 * Build a solid thick Hyperbolic Paraboloid (saddle) thin-shell concrete roof over an elliptical plan.
 * y(u, v) = yWaist + prowRise * v^2 - flankDrop * u^2, where u^2 + v^2 <= 1.
 * Smooth closed top skin, underside soffit, and crisp perimeter edge fascia — zero protruding trim artifacts!
 */
function buildHyparShellGeometry(frame, rx, rz, yWaist, prowRise, flankDrop, thickness = 0.48, nAngle = 48, nRad = 14) {
  const heightAt = (u, v) => yWaist + prowRise * (v * v) - flankDrop * (u * u);

  const topPts = [];
  const botPts = [];
  for (let ir = 0; ir <= nRad; ir++) {
    const r = ir / nRad;
    const rowT = [];
    const rowB = [];
    for (let ia = 0; ia < nAngle; ia++) {
      const a = -(ia / nAngle) * Math.PI * 2;
      const u = r * Math.cos(a);
      const v = r * Math.sin(a);
      const [wx, wz] = frame.toWorld(u * rx, v * rz);
      const yt = heightAt(u, v);
      const edgeThick = thickness * (1 + 0.35 * r * r);
      rowT.push([wx, yt, wz]);
      rowB.push([wx, yt - edgeThick, wz]);
    }
    topPts.push(rowT);
    botPts.push(rowB);
  }

  const pos = [];
  const pushTri = (a, b, c) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let ir = 0; ir < nRad; ir++) {
    for (let ia = 0; ia < nAngle; ia++) {
      const ja = (ia + 1) % nAngle;
      const p00 = topPts[ir][ia], p10 = topPts[ir + 1][ia];
      const p11 = topPts[ir + 1][ja], p01 = topPts[ir][ja];
      if (ir === 0) pushTri(p00, p10, p11);
      else { pushTri(p00, p10, p11); pushTri(p00, p11, p01); }
    }
  }

  for (let ir = 0; ir < nRad; ir++) {
    for (let ia = 0; ia < nAngle; ia++) {
      const ja = (ia + 1) % nAngle;
      const p00 = botPts[ir][ia], p10 = botPts[ir + 1][ia];
      const p11 = botPts[ir + 1][ja], p01 = botPts[ir][ja];
      if (ir === 0) pushTri(p00, p11, p10);
      else { pushTri(p00, p11, p10); pushTri(p00, p01, p11); }
    }
  }

  const rimT = topPts[nRad];
  const rimB = botPts[nRad];
  for (let ia = 0; ia < nAngle; ia++) {
    const ja = (ia + 1) % nAngle;
    pushTri(rimB[ia], rimB[ja], rimT[ja]);
    pushTri(rimB[ia], rimT[ja], rimT[ia]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function buildHyparCurtainWall(frame, rx, rz, glassRx, glassRz, yBase, heightAt, segs = 44) {
  const pos = [];
  const pushTri = (a, b, c) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  for (let i = 0; i < segs; i++) {
    const a0 = -(i / segs) * Math.PI * 2;
    const a1 = -((i + 1) / segs) * Math.PI * 2;
    const u0 = (glassRx / rx) * Math.cos(a0), v0 = (glassRz / rz) * Math.sin(a0);
    const u1 = (glassRx / rx) * Math.cos(a1), v1 = (glassRz / rz) * Math.sin(a1);
    const [x0, z0] = frame.toWorld(Math.cos(a0) * glassRx, Math.sin(a0) * glassRz);
    const [x1, z1] = frame.toWorld(Math.cos(a1) * glassRx, Math.sin(a1) * glassRz);
    const yt0 = Math.max(yBase + 0.5, heightAt(u0, v0) - 0.35);
    const yt1 = Math.max(yBase + 0.5, heightAt(u1, v1) - 0.35);
    pushTri([x0, yBase, z0], [x1, yBase, z1], [x1, yt1, z1]);
    pushTri([x0, yBase, z0], [x1, yt1, z1], [x0, yt0, z0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export const FLEISCHMANN_PLANETARIUM = {
  id: 'fleischmann-planetarium',
  name: 'Fleischmann Planetarium',
  replaces: ['w354410066'],
  keepCollider: true,
  find: { name: 'Fleischmann Planetarium', aliases: ['Planetarium', 'Atmospherium'] },
  photo: 'https://commons.wikimedia.org/wiki/File:Fleischmann_Atmospherium_Planetarium.JPG',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [-0.22, 0.97]);
    const rz = Math.max(15.5, frame.hd * 1.04);
    // Open SSW approach facing NNE directly at the soaring hyperbolic-paraboloid glass prow!
    const [x, z] = frame.toWorld(0, rz + 12.5);
    const [tx, tz] = frame.toWorld(0, 0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'fleischmann-planetarium');
    const pal = builder.pal;
    // Verified against real w354410066 curved prow arcs v02..v08 (SSW) & v13..v19 (NNE)
    const frame = analyzeFootprint(b.fp, [-0.22, 0.97]);
    const h = buildingHeights(b, { wallH: 10.5, roofH: 3.0 });

    const shellCreamHex = mixHex(pal.trim, pal.concreteWarm, 0.22); // crisp mid-century cream thin-shell concrete
    const concreteBaseHex = mixHex(pal.concrete, pal.concreteWarm, 0.45);
    const glassHex = mixHex(pal.glass, 0x5c85a4, 0.38);             // luminous reflective sky-blue prow glass (planetarium_1.jpg!)
    const mullionDarkHex = 0x3b3835;                                // dark bronze vertical & horizontal mullions
    const innerCoreHex = tintHex(pal.concrete, 0.88);

    const rz = Math.max(15.5, frame.hd * 1.04);
    const rx = Math.max(12.2, Math.min(frame.hw * 0.85, rz * 0.80));

    // Anchor heights cleanly on the sloped hillside
    const [midWx, midWz] = frame.toWorld(0, 0);
    const siteGnd = Math.max(h.base, groundY(ctx, midWx, midWz, h.base));
    const yBase = siteGnd;
    const yPeak = Math.max(h.top + 1.2, yBase + 13.5);
    const yFlank = yBase + Math.max(2.4, (yPeak - yBase) * 0.20);
    const yWaist = (yPeak + yFlank) * 0.54;
    const prowRise = yPeak - yWaist;
    const flankDrop = yWaist - yFlank;

    const heightAt = (u, v) => yWaist + prowRise * (v * v) - flankDrop * (u * u);

    // 1. Clean low ground foundation slab (keeps the full height of the curved south glass prow unobstructed!)
    const baseFootGeom = extrudeFootprint(frame.ring, h.foundationY - 1.0, yBase + 0.35, b.holes, 0.15);
    builder.add('matte', baseFootGeom, concreteBaseHex);
    baseFootGeom?.dispose();

    const plinthRx = rx * 0.87;
    const plinthRz = rz * 0.87;
    const plinthG = new THREE.CylinderGeometry(1, 1.03, (yBase + 0.50) - (h.foundationY - 1.0), 32);
    plinthG.scale(plinthRx, 1, plinthRz);
    builder.add('matte', plinthG, concreteBaseHex, {
      matrix: frame.localMatrix(0, (h.foundationY - 1.0) + ((yBase + 0.50) - (h.foundationY - 1.0)) * 0.5, 0),
    });
    plinthG.dispose();

    // 2. ICONIC SMOOTH HYPERBOLIC PARABOLOID THIN-SHELL CONCRETE ROOF (clean seamless rim!)
    const shellGeom = buildHyparShellGeometry(frame, rx, rz, yWaist, prowRise, flankDrop, 0.52, 48, 14);
    builder.add('matte', shellGeom, shellCreamHex, {
      grad: { y0: yFlank, y1: yPeak, lo: 0.90, hi: 1.06 },
    });
    shellGeom.dispose();

    // 3. RECESSED FLOOR-TO-CEILING CURVED GLASS CURTAIN WALL UNDER THE SOARING SOUTH & NORTH PROWS
    const glassRx = rx * 0.84;
    const glassRz = rz * 0.84;
    const glassWallGeom = buildHyparCurtainWall(frame, rx, rz, glassRx, glassRz, yBase + 0.42, heightAt, 44);
    builder.add('glass', glassWallGeom, glassHex);
    glassWallGeom.dispose();

    // Solid concrete anchor piers ONLY at the low East & West touch-down buttresses (never blocking the south glass!)
    for (const side of [-1, 1]) {
      const cx = side * (glassRx * 0.95);
      const wallH = Math.max(1.8, yFlank - yBase + 0.5);
      builder.addLocalBox('matte', frame, cx, h.foundationY - 0.5, 0, 2.2, (yBase + wallH) - (h.foundationY - 0.5), glassRz * 0.36, concreteBaseHex);
    }

    // 4. CRISP DARK-BRONZE VERTICAL & HORIZONTAL CURTAIN-WALL MULLIONS (planetarium_1.jpg!)
    const mullionCount = 32;
    for (let i = 0; i < mullionCount; i++) {
      const a = -(i / mullionCount) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lx = ca * (glassRx + 0.08);
      const lz = sa * (glassRz + 0.08);
      const u = (glassRx / rx) * ca;
      const v = (glassRz / rz) * sa;
      // Stop strictly beneath the shell soffit so mullions NEVER poke through the white roof!
      const yTop = Math.max(yBase + 0.8, heightAt(u, v) - 0.52);
      const mh = yTop - (yBase + 0.42);
      if (mh < 0.4) continue;
      const localRotY = -a + Math.PI * 0.5;
      builder.addLocalBox('metal', frame, lx, yBase + 0.42, lz, 0.14, mh, 0.32, mullionDarkHex, localRotY);

      // Horizontal aluminum transoms stepping cleanly up the curved glazing
      const aNext = -((i + 1) / mullionCount) * Math.PI * 2;
      const nx = Math.cos(aNext) * (glassRx + 0.06);
      const nz = Math.sin(aNext) * (glassRz + 0.06);
      const uNext = (glassRx / rx) * Math.cos(aNext);
      const vNext = (glassRz / rz) * Math.sin(aNext);
      const yTopMin = Math.min(yTop, heightAt(uNext, vNext) - 0.58);
      const span = Math.hypot(nx - lx, nz - lz);
      const mx = (lx + nx) * 0.5, mz = (lz + nz) * 0.5;
      const segRot = Math.atan2(-(nz - lz), nx - lx);
      for (let ty = yBase + 2.0; ty < yTopMin - 0.5; ty += 1.75) {
        builder.addLocalBox('metal', frame, mx, ty, mz, span + 0.05, 0.10, 0.20, mullionDarkHex, segRot);
      }
    }

    // 5. Recessed inner star-theater drum (strictly BELOW the saddle waist so it NEVER pokes through the roof!)
    const coreR = Math.min(glassRx, glassRz) * 0.48;
    const coreH = Math.max(3.2, (yWaist - 1.65) - (yBase + 0.45));
    builder.addLocalCyl('matte', frame, 0, yBase + 0.45, 0, coreR, coreR, coreH, 20, innerCoreHex);

    // Subtle hillside native stone retaining curb along the approach path (planetarium_2.jpg)
    const [kx, kz] = frame.toWorld(0, rz + 3.8);
    const kGnd = groundY(ctx, kx, kz, yBase);
    builder.addLocalBox('matte', frame, 0, kGnd - 0.3, rz + 3.4, rx * 0.85, 0.75, 1.0, pal.sandstone);

    return builder.build();
  },
};
