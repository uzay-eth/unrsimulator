// Hand-crafted Direction C ("Sierra Timber & Stone") builders for the 11 primary landmarks:
// Morrill Hall, The Quad, Mackay School of Mines (+ Statue), Manzanita Lake,
// Mathewson-IGT Knowledge Center, Joe Crowley Student Union, Mackay Stadium (exact walkable
// stepped colliders preserved!), Lawlor Events Center, Fleischmann Planetarium,
// Pennington Student Achievement Center, and E. L. Wiegand Fitness Center.
// Every landmark builds into 1 single draw call via RealmP2Builder + shared archMat!

import * as THREE from 'three';
import {
  analyzeFootprint,
  buildingHeights,
  resolveBuilding,
  resolveArea,
  groundY,
  ensureCCW,
  ensureCW,
  offsetRing,
  polygonCentroid,
  addLocalColliderBox,
} from '../../landmarks/lib.js';
import { MORRILL_HALL } from '../../landmarks/morrill-hall.js';
import { THE_QUAD } from '../../landmarks/the-quad.js';
import { MACKAY_MINES } from '../../landmarks/mackay-mines.js';
import { MANZANITA_LAKE } from '../../landmarks/manzanita-lake.js';
import { KNOWLEDGE_CENTER } from '../../landmarks/knowledge-center.js';
import { STUDENT_UNION } from '../../landmarks/student-union.js';
import { MACKAY_STADIUM } from '../../landmarks/mackay-stadium.js';
import { LAWLOR_EVENTS_CENTER } from '../../landmarks/lawlor-events-center.js';
import { FLEISCHMANN_PLANETARIUM } from '../../landmarks/fleischmann-planetarium.js';
import { PENNINGTON_SAC } from '../../landmarks/pennington-sac.js';
import { WIEGAND_FITNESS } from '../../landmarks/wiegand-fitness.js';
import { CLASS } from '../../world/buildings.js';
import { RealmP2Builder } from './mesh.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';
import {
  addSierraBannerPole,
  addSierraBench,
  addSierraMarketStall,
  addCalmHitchedHorse,
} from './environment.js';
import {
  StadiumStandsBuilder,
  createStadiumStandsMaterial,
  buildStadiumStandsMesh,
} from './stadium-stands.js';

function wrapLandmark(base, buildFn) {
  return {
    id: base.id,
    name: base.name,
    replaces: base.replaces,
    keepCollider: base.keepCollider,
    find: base.find,
    entrance: typeof base.entrance === 'function' ? base.entrance.bind(base) : undefined,
    build: buildFn,
  };
}

function addSierraLanternPost(builder, x, y, z, rotY, adoptedOut) {
  builder.addBox(LAYER.STONE, x, y - 0.15, z, 0.58, 1.02, 0.58, 0xd8d0c4, rotY);
  builder.addBox(LAYER.WOOD, x, y + 0.86, z, 0.22, 3.15, 0.22, 0xe8d4be, rotY);
  const ax = x + Math.cos(rotY) * 0.45, az = z - Math.sin(rotY) * 0.45;
  builder.addBox(LAYER.WOOD, ax, y + 3.84, az, 1.02, 0.16, 0.16, 0xe8d4be, rotY);
  const lx = x + Math.cos(rotY) * 0.82, lz = z - Math.sin(rotY) * 0.82;
  builder.addBox(LAYER.COPPER, lx, y + 3.64, lz, 0.48, 0.22, 0.48, 0xd8eee5, rotY, { mode: MODE.METAL });
  builder.addBox(LAYER.WOOD, lx, y + 3.10, lz, 0.30, 0.50, 0.30, 0xffcc6e, rotY, { mode: MODE.GLOW });
  builder.addBox(LAYER.COPPER, lx, y + 3.00, lz, 0.36, 0.10, 0.36, 0xa8cbbd, rotY, { mode: MODE.METAL });
  if (adoptedOut) adoptedOut.push({ x: lx, z: lz });
}

function addSplitRail(builder, ctx, x0, z0, x1, z1) {
  const dist = Math.hypot(x1 - x0, z1 - z0);
  const segs = Math.max(1, Math.round(dist / 3.4));
  const rotY = Math.atan2(-(z1 - z0), x1 - x0);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
    const y = groundY(ctx, x, z, 0);
    builder.addBox(LAYER.WOOD, x, y - 0.12, z, 0.18, 1.05, 0.18, 0xdfc8ae, rotY);
    if (i < segs) {
      const mx = x0 + (x1 - x0) * ((i + 0.5) / segs);
      const mz = z0 + (z1 - z0) * ((i + 0.5) / segs);
      const my = groundY(ctx, mx, mz, 0);
      const slen = dist / segs + 0.08;
      builder.addBox(LAYER.WOOD, mx, my + 0.72, mz, slen, 0.11, 0.10, 0xe4ceb6, rotY);
      builder.addBox(LAYER.WOOD, mx, my + 0.36, mz, slen, 0.11, 0.10, 0xd8c0a6, rotY);
    }
  }
}

function pointInRingXZ(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if (((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi)) inside = !inside;
  }
  return inside;
}

function buildHyparShell(frame, rx, rz, yWaist, prowRise, flankDrop, thickness = 0.52, nAngle = 40, nRad = 12) {
  const heightAt = (u, v) => yWaist + prowRise * (v * v) - flankDrop * (u * u);
  const topPts = [], botPts = [];
  for (let ir = 0; ir <= nRad; ir++) {
    const r = ir / nRad;
    const rowT = [], rowB = [];
    for (let ia = 0; ia < nAngle; ia++) {
      const a = -(ia / nAngle) * Math.PI * 2;
      const u = r * Math.cos(a), v = r * Math.sin(a);
      const [wx, wz] = frame.toWorld(u * rx, v * rz);
      const yt = heightAt(u, v);
      const edgeThick = thickness * (1 + 0.32 * r * r);
      rowT.push([wx, yt, wz]);
      rowB.push([wx, yt - edgeThick, wz]);
    }
    topPts.push(rowT); botPts.push(rowB);
  }
  const pos = [];
  const push = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let ir = 0; ir < nRad; ir++) for (let ia = 0; ia < nAngle; ia++) {
    const ja = (ia + 1) % nAngle;
    const p00 = topPts[ir][ia], p10 = topPts[ir + 1][ia], p11 = topPts[ir + 1][ja], p01 = topPts[ir][ja];
    if (ir === 0) push(p00, p10, p11); else { push(p00, p10, p11); push(p00, p11, p01); }
    const b00 = botPts[ir][ia], b10 = botPts[ir + 1][ia], b11 = botPts[ir + 1][ja], b01 = botPts[ir][ja];
    if (ir === 0) push(b00, b11, b10); else { push(b00, b11, b10); push(b00, b01, b11); }
  }
  for (let ia = 0; ia < nAngle; ia++) {
    const ja = (ia + 1) % nAngle;
    push(botPts[nRad][ia], botPts[nRad][ja], topPts[nRad][ja]);
    push(botPts[nRad][ia], topPts[nRad][ja], topPts[nRad][ia]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function buildHyparCurtain(frame, rx, rz, gRx, gRz, yBase, heightAt, segs = 36) {
  const pos = [];
  const push = (a, b, c) => pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let i = 0; i < segs; i++) {
    const a0 = -(i / segs) * Math.PI * 2, a1 = -((i + 1) / segs) * Math.PI * 2;
    const u0 = (gRx / rx) * Math.cos(a0), v0 = (gRz / rz) * Math.sin(a0);
    const u1 = (gRx / rx) * Math.cos(a1), v1 = (gRz / rz) * Math.sin(a1);
    const [x0, z0] = frame.toWorld(Math.cos(a0) * gRx, Math.sin(a0) * gRz);
    const [x1, z1] = frame.toWorld(Math.cos(a1) * gRx, Math.sin(a1) * gRz);
    const yt0 = Math.max(yBase + 0.5, heightAt(u0, v0) - 0.35);
    const yt1 = Math.max(yBase + 0.5, heightAt(u1, v1) - 0.35);
    push([x0, yBase, z0], [x1, yBase, z1], [x1, yt1, z1]);
    push([x0, yBase, z0], [x1, yt1, z1], [x0, yt0, z0]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function resolveStadiumRing(ctx) {
  const areas = ctx.world?.areas || [];
  const places = ctx.world?.places || [];
  const pitchArea = areas.find((a) => a.id === 'w354409943') || resolveArea(ctx, ['chris ault'], ['pitch']);
  const trackArea = areas.find((a) => a.id === 'r5311867');
  const stadiumArea = areas.find((a) => a.id === 'w354410114') || resolveArea(ctx, ['mackay stadium'], ['stadium']);
  const pressBoxBld = typeof ctx.building === 'function' ? ctx.building('w354410243') : null;
  let ring = null;
  if (trackArea?.ring?.length >= 4) ring = trackArea.ring;
  else if (pitchArea?.ring?.length >= 4) {
    const pf = analyzeFootprint(pitchArea.ring, [0.60, 0.80]);
    const hw = Math.max(66, pf.hw + 32), hd = Math.max(88, pf.hd + 28);
    ring = [pf.toWorld(hw, hd), pf.toWorld(hw, -hd), pf.toWorld(-hw, -hd), pf.toWorld(-hw, hd)];
  } else if (stadiumArea?.ring?.length >= 3) ring = stadiumArea.ring;
  else {
    const place = places.find((p) => p.ref === 'w354410114' || (p.name && p.name.toLowerCase().includes('mackay stadium')));
    if (!place) return null;
    const fx = 0.60, fz = 0.80, rx = fz, rz = -fx, hw = 68, hd = 90;
    ring = [
      [place.x + hw * rx + hd * fx, place.z + hw * rz + hd * fz],
      [place.x + hw * rx - hd * fx, place.z + hw * rz - hd * fz],
      [place.x - hw * rx - hd * fx, place.z - hw * rz - hd * fz],
      [place.x - hw * rx + hd * fx, place.z - hw * rz + hd * fz],
    ];
  }
  return { ring, pressBoxBld };
}

export function createHeroRealmLandmarks(archMat, adoptedLamps) {
  // --------------------------------------------------------------------------
  // 1. MORRILL HALL — 1885 Second Empire Heritage Brick, Sierra Granite Plinth,
  //    Bracketed Sandstone Cornice, Steep Slate Mansard, Forward Central Pavilion
  //    & Slender Open Gothic-Arched Bell Cupola!
  // --------------------------------------------------------------------------
  const realmMorrill = wrapLandmark(MORRILL_HALL, (ctx) => {
    const b = resolveBuilding(ctx, MORRILL_HALL);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:morrill-hall');
    builder.setBuilding(CLASS.academic, 0.14);
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const h = buildingHeights(b, { wallH: Math.max(9.6, frame.w * 0.38), roofH: Math.max(8.2, frame.w * 0.32) });
    const baseTop = h.base + 1.75;
    const lidar = b.h === 'lidar';
    const mansardH = lidar ? 4.0 : Math.min(4.4, Math.max(3.2, (h.top - h.eave) * 0.46));
    const eaveY = lidar ? h.eave - mansardH : h.eave;
    const mansardTop = eaveY + mansardH;
    const porchRoofY = baseTop + (eaveY - baseTop) * 0.48;
    const cupolaBaseY = mansardTop + 0.45;
    const cupolaTopY = Math.max(h.top, cupolaBaseY + 4.6);

    // Battered granite plinth + dressed sandstone water-table belt
    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.26), h.foundationY, baseTop, {
      tileW: 3.6, tileH: 2.2, hex: 0xe4ddd0, aoBot: 0.68, aoTop: 0.96, capTop: true, capLayer: LAYER.STONE, capHex: 0xc9c0b0,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.34), baseTop - 0.14, baseTop + 0.16, { hex: 0xeee5d2 });

    // Full 2-story warm heritage red kiln-brick Victorian masonry (matching real 1885 Morrill Hall!)
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop + 0.16, eaveY - 0.50, {
      tileW: 4.8, tileH: (eaveY - 0.50 - (baseTop + 0.16)) * 0.5, hex: 0xf8ebe0, aoBot: 0.80, aoTop: 0.82,
    });
    // Subtle sandstone mid-story belt course & corner sandstone quoins
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.14), porchRoofY - 0.10, porchRoofY + 0.16, { hex: 0xebe1cc });
    for (const [vx, vz] of frame.ring) {
      builder.addBox(LAYER.SANDSTONE, vx, baseTop + 0.16, vz, 0.56, eaveY - 0.50 - (baseTop + 0.16), 0.56, 0xeadfce);
    }

    // Projecting Second Empire dressed-sandstone & carved-cedar bracketed eave cornice (solid backing so zero sky gap shows)
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.18), eaveY - 0.50, eaveY + 0.08, { hex: 0xebe1cc });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.56), eaveY - 0.16, eaveY + 0.12, {
      hex: 0xf2ead8, capTop: true, capLayer: LAYER.SANDSTONE, capHex: 0xeee5d2,
    });
    for (const edge of frame.edges) {
      if (edge.len < 2.6) continue;
      const count = Math.max(2, Math.floor(edge.len / 2.6));
      for (let i = 0; i <= count; i++) {
        const u = -edge.len * 0.5 + 0.55 + (edge.len - 1.1) * (i / count);
        const bx = edge.mx + edge.tx * u + edge.nx * 0.26;
        const bz = edge.mz + edge.tz * u + edge.nz * 0.26;
        builder.addBox(LAYER.WOOD, bx, eaveY - 0.52, bz, 0.18, 0.38, 0.36, 0xe8d6c0, edge.rotY);
      }
    }

    // Steep Sierra slate Second Empire mansard + dressed-sandstone top cornice rail + twin chimneys
    const mansardInset = Math.min(2.1, Math.min(frame.w, frame.d) * 0.135);
    builder.addTaperedRoof(LAYER.SLATE, frame.ring, eaveY + 0.02, mansardTop, {
      insetBottom: -0.54, insetTop: mansardInset, roofHex: 0xecf0f2, capLayer: LAYER.SLATE, capHex: 0x5c666a,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, mansardInset - 0.20), mansardTop - 0.14, mansardTop + 0.18, { hex: 0xf0e7d4 });
    for (const sx of [-frame.hw * 0.28, frame.hw * 0.28]) {
      builder.addLocalBox(LAYER.BRICK_PLAIN, frame, sx, mansardTop - 0.5, frame.hd * 0.12, 1.05, 2.2, 1.05, 0xeedbd0);
      builder.addLocalBox(LAYER.SANDSTONE, frame, sx, mansardTop + 1.68, frame.hd * 0.12, 1.28, 0.20, 1.28, 0xf0e7d4);
    }

    // Iconic forward central mansard pavilion + slender luminous sandstone Gothic-arched open bell cupola!
    const pavW = Math.min(4.9, frame.w * 0.20);
    const pavD = Math.min(5.2, frame.d * 0.32);
    const pavZ = frame.hd - pavD * 0.52 - 0.55;
    const pavRing = [
      frame.toWorld(pavW * 0.5, pavZ + pavD * 0.5),
      frame.toWorld(pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ + pavD * 0.5),
    ];
    builder.addTaperedRoof(LAYER.SLATE, pavRing, eaveY, cupolaBaseY, {
      insetBottom: -0.15, insetTop: 0.85, roofHex: 0xdce4e8, capLayer: LAYER.SANDSTONE, capHex: 0xebe2ce,
    });

    const cupW = pavW - 1.65;
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, cupolaBaseY, pavZ, cupW + 0.44, 0.26, cupW + 0.44, 0xf2ead8);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, cupolaBaseY + 0.26, pavZ, cupW, 0.92, cupW, 0xeee4d0);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, cupolaBaseY + 1.14, pavZ, cupW + 0.30, 0.18, cupW + 0.30, 0xf4ecdc);

    const belfryY0 = cupolaBaseY + 1.32;
    const belfryH = Math.max(2.35, cupolaTopY - belfryY0 - 0.95);
    const postOff = cupW * 0.40;
    for (const px of [-postOff, postOff]) for (const pz of [-postOff, postOff]) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, px, belfryY0, pavZ + pz, 0.38, belfryH, 0.38, 0xf2ead8);
    }
    // Arched Gothic belfry spandrel headers on all 4 sides leaving wide open silhouette around the bell
    const archTopH = belfryH * 0.30;
    const archY = belfryY0 + belfryH - archTopH;
    for (const s of [-1, 1]) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, 0, archY + archTopH * 0.52, pavZ + s * postOff, cupW * 0.90, archTopH * 0.48, 0.26, 0xeee5d2);
      builder.addLocalBox(LAYER.SANDSTONE, frame, s * postOff, archY + archTopH * 0.52, pavZ, 0.26, archTopH * 0.48, cupW * 0.90, 0xeee5d2);
    }
    // Historic bronze bell suspended on dark cedar yoke + soft warm night beacon
    const bellY = belfryY0 + belfryH * 0.30;
    builder.addLocalBox(LAYER.WOOD, frame, 0, bellY + 0.64, pavZ, cupW * 0.60, 0.14, 0.16, 0xc8b298);
    builder.addLocalCyl(LAYER.COPPER, frame, 0, bellY, pavZ, 0.20, 0.48, 0.64, 10, 0x7c623d, { mode: MODE.METAL });
    builder.addLocalBox(LAYER.WOOD, frame, 0, bellY + 1.05, pavZ, 0.32, 0.36, 0.32, 0xffd074, 0, { mode: MODE.GLOW });

    const capY = belfryY0 + belfryH;
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, capY, pavZ, cupW + 0.62, 0.28, cupW + 0.62, 0xf4ecdc);
    builder.addHippedRoof(LAYER.COPPER, frame, 0, capY + 0.26, pavZ, cupW + 0.22, cupW + 0.22, 1.45, {
      roofMode: MODE.METAL, overhang: 0.32, roofHex: 0xd9efe6, flatTopFrac: 0.14,
    });
    builder.addLocalCyl(LAYER.COPPER, frame, 0, capY + 1.66, pavZ, 0.04, 0.12, 0.95, 8, 0xd8b058, { mode: MODE.METAL });

    // Crisp sandstone-framed pedimented dormers on North Quad, South wings, center pavilion & sides
    const addMorrillDormer = (lx, lz, w, dh, rotY) => {
      const y0 = eaveY + 0.28;
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0, lz, w, dh, 1.55, 0xf0e7d4, rotY);
      const gz = Math.cos(rotY) * 0.78, gx = Math.sin(rotY) * 0.78;
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, lx + gx, y0 + 0.24, lz + gz, w * 0.56, dh * 0.72, 0.14, 0xffffff, rotY, { mode: MODE.GLASS, tileW: w, tileH: dh });
      builder.addLocalGable(LAYER.SANDSTONE, LAYER.SLATE, frame, lx, y0 + dh, lz, w + 0.34, 0.85, 1.75, 0xf2ead8, 0xdce4e8, rotY, MODE.MATTE);
    };
    const dZNorth = -frame.hd + mansardInset * 0.40;
    const dZSouth = frame.hd - mansardInset * 0.40;
    for (let i = -2; i <= 2; i++) addMorrillDormer(i * (frame.w * 0.18), dZNorth, 1.62, 2.15, Math.PI);
    for (const sx of [-frame.hw * 0.64, frame.hw * 0.64]) addMorrillDormer(sx, dZSouth, 2.55, 2.25, 0);
    // Prominent center south dormer right on the front face of the central mansard pavilion!
    addMorrillDormer(0, pavZ + pavD * 0.42, 1.75, 2.35, 0);
    for (const side of [-1, 1]) {
      const dx = side * (frame.hw - mansardInset * 0.40);
      const rot = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      for (const fz of [-0.52, 0, 0.52]) addMorrillDormer(dx, fz * frame.hd, 1.55, 2.08, rot);
    }

    // Crisp Victorian sandstone balustrade helper (open top/bottom rails + rhythmic balusters!)
    const addSandstoneBalustrade = (lx, y0, lz, width, rotY = 0) => {
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0 + 0.78, lz, width, 0.11, 0.15, 0xf2ead8, rotY);
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0 + 0.08, lz, width, 0.10, 0.14, 0xeee5d2, rotY);
      const n = Math.max(4, Math.round(width / 0.68));
      for (let i = 0; i <= n; i++) {
        const off = -width * 0.48 + width * 0.96 * (i / n);
        builder.addLocalBox(LAYER.SANDSTONE, frame, lx + Math.cos(rotY) * off, y0 + 0.16, lz - Math.sin(rotY) * off, 0.10, 0.64, 0.10, 0xeee5d2, rotY);
      }
    };

    // South main entrance porch + upper balustraded balcony + flanking 2nd-floor center windows + walkable stairs
    const porchW = Math.min(10.6, frame.w * 0.40), porchD = 2.7, porchZ = frame.hd - porchD * 0.25;
    const postH = porchRoofY - baseTop;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, porchZ, porchW + 0.4, baseTop - h.foundationY, porchD + 0.3, 0xdcd4c6);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, baseTop - 0.12, porchZ, porchW + 0.5, 0.18, porchD + 0.4, 0xf0e7d4);
    for (const f of [-0.45, -0.17, 0.17, 0.45]) {
      builder.addLocalBox(LAYER.STONE, frame, f * porchW, baseTop, porchZ + porchD * 0.40, 0.48, 0.92, 0.48, 0xe0d8ca);
      builder.addLocalBox(LAYER.SANDSTONE, frame, f * porchW, baseTop + 0.92, porchZ + porchD * 0.40, 0.28, postH - 0.92, 0.28, 0xf2ead8);
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, porchRoofY, porchZ, porchW + 0.45, 0.32, porchD + 0.45, 0xf2ead8);
    addSandstoneBalustrade(0, porchRoofY + 0.32, porchZ + porchD * 0.44, porchW);
    for (const s of [-1, 1]) addSandstoneBalustrade(s * porchW * 0.32, baseTop + 0.06, porchZ + porchD * 0.42, porchW * 0.28);
    builder.addLocalBox(LAYER.WOOD, frame, 0, baseTop, frame.hd - 0.65, 2.2, 3.0, 0.26, 0xba8b64);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, baseTop + 3.0, frame.hd - 0.62, 2.5, 0.24, 0.32, 0xf0e7d4);
    const [sx, sz] = frame.toWorld(0, porchZ + porchD * 0.5 + 0.9);
    builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, porchZ + porchD * 0.5, 3.2, 2.2, 6, 0xdad2c4, 1, ctx, true);

    // North Quad full-width 5-bay colonnaded veranda with crisp sandstone double-balustrades + warm lanterns + exact collider
    const verW = frame.w * 0.96, verD = 3.0, verZ = -frame.hd - verD * 0.48;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, verZ, verW + 0.4, baseTop - h.foundationY, verD + 0.3, 0xdcd4c6);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, baseTop - 0.10, verZ, verW + 0.5, 0.16, verD + 0.4, 0xf0e7d4);
    for (let i = 0; i <= 5; i++) {
      const lx = -verW * 0.48 + verW * 0.96 * (i / 5);
      builder.addLocalBox(LAYER.STONE, frame, lx, baseTop, verZ - verD * 0.40, 0.48, 1.02, 0.48, 0xe0d8ca);
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, baseTop + 1.02, verZ - verD * 0.40, 0.28, postH - 1.02, 0.28, 0xf2ead8);
      if (i < 5) {
        const mx = lx + (verW * 0.96) / 10;
        builder.addLocalBox(LAYER.WOOD, frame, mx, baseTop + postH - 0.72, verZ - verD * 0.40, 0.28, 0.42, 0.28, 0xffca68, 0, { mode: MODE.GLOW });
      }
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, porchRoofY, verZ, verW + 0.45, 0.32, verD + 0.45, 0xf2ead8);
    addSandstoneBalustrade(0, baseTop + 0.06, verZ - verD * 0.42, verW, Math.PI);
    addSandstoneBalustrade(0, porchRoofY + 0.32, verZ - verD * 0.42, verW, Math.PI);
    addLocalColliderBox(ctx, frame, 0, h.foundationY, verZ, verW, verD, baseTop);

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 2. THE QUAD — Sierra Granite Curbs, Cedar-Copper Entry Arches, Hanging Lanterns, Benches, Stalls & Calm Horse
  // --------------------------------------------------------------------------
  const realmQuad = wrapLandmark(THE_QUAD, (ctx) => {
    const areas = ctx.world?.areas || [];
    const area = areas.find((a) => a.id === 'w354410223') || resolveArea(ctx, ['the quad', 'historic quadrangle', 'quad'], ['lawn', 'garden', 'paved']);
    if (!area?.ring || area.ring.length < 3) return null;
    const builder = new RealmP2Builder('landmark:the-quad');
    const qf = analyzeFootprint(area.ring, [0.21, 0.98]);
    const walkX = Math.max(12, qf.hw - 1.4);
    const span = qf.d - 16;

    // Stone lawn curbing along both east & west Quad walkways
    for (const side of [-1, 1]) {
      const curbLx = side * (walkX - 2.05);
      const segs = 16, step = (qf.d - 8) / segs;
      for (let i = 0; i < segs; i++) {
        const lz = -qf.hd + 4 + (i + 0.5) * step;
        const [wx, wz] = qf.toWorld(curbLx, lz);
        builder.addLocalBox(LAYER.STONE, qf, curbLx, groundY(ctx, wx, wz, 0) - 0.10, lz, 0.44, 0.30, step + 0.14, 0xd6cebf);
      }
      // Corner stone plinth markers with copper cap
      for (const sz of [-1, 1]) {
        const clx = side * (walkX - 2.1), clz = sz * (qf.hd - 4.2);
        const [wx, wz] = qf.toWorld(clx, clz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox(LAYER.STONE, qf, clx, gy - 0.1, clz, 0.84, 0.88, 0.84, 0xd8d0c2);
        builder.addLocalBox(LAYER.COPPER, qf, clx, gy + 0.78, clz, 0.96, 0.16, 0.96, 0xd4ece2, 0, { mode: MODE.METAL });
      }
    }

    // Hanging copper lantern posts (feeding adoptedLamps so real warm pools illuminate the Quad!) + banners + benches
    const lampCount = 7;
    for (const side of [-1, 1]) {
      for (let i = 0; i < lampCount; i++) {
        const lz = -qf.hd + 8 + (i / (lampCount - 1)) * span;
        const lx = side * (walkX - 2.4);
        const [wx, wz] = qf.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        const rot = qf.rotY + (side > 0 ? Math.PI : 0);
        addSierraLanternPost(builder, wx, gy, wz, rot, adoptedLamps);

        if (i === 1 || i === 3 || i === 5) {
          const [bx, bz] = qf.toWorld(side * (walkX + 2.5), lz + 4.2);
          addSierraBannerPole(builder, bx, groundY(ctx, bx, bz, 0), bz, rot);
        }
        if (i % 2 === 0) {
          const [bnx, bnz] = qf.toWorld(side * (walkX + 2.3), lz - 2.6);
          addSierraBench(builder, bnx, groundY(ctx, bnx, bnz, 0), bnz, qf.rotY + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5));
        }
      }
    }

    // Twin granite-and-cedar Quad entry portal arches over the south walkways (open central vista!)
    for (const side of [-1, 1]) {
      const lx = side * walkX, lz = qf.hd - 10;
      const [ax, az] = qf.toWorld(lx, lz);
      const y = groundY(ctx, ax, az, 0);
      const hw = 2.3;
      for (const s of [-1, 1]) {
        builder.addLocalBox(LAYER.STONE, qf, lx + s * hw, y - 0.2, lz, 1.05, 1.8, 1.05, 0xdcd4c6);
        builder.addLocalBox(LAYER.WOOD, qf, lx + s * hw, y + 1.6, lz, 0.44, 3.2, 0.44, 0xe8d4be);
      }
      builder.addLocalBox(LAYER.WOOD, qf, lx, y + 4.65, lz, hw * 2 + 1.4, 0.46, 0.52, 0xe6d2ba);
      builder.addLocalGable(LAYER.WOOD, LAYER.COPPER, qf, lx, y + 5.1, lz, hw * 2 + 1.6, 1.25, 1.75, 0xdec8b0, 0xd8eee5, 0, MODE.METAL);
    }

    // Low split-rail timber lawn borders, peaceful book/tea market stalls & calm hitched riding horse
    for (const side of [-1, 1]) {
      const [fx0, fz0] = qf.toWorld(side * (walkX - 2.3), 12);
      const [fx1, fz1] = qf.toWorld(side * (walkX - 2.3), 38);
      addSplitRail(builder, ctx, fx0, fz0, fx1, fz1);
    }
    const [m1x, m1z] = qf.toWorld(-(walkX + 4.8), 22);
    addSierraMarketStall(builder, m1x, groundY(ctx, m1x, m1z, 0), m1z, qf.rotY + Math.PI * 0.5);
    const [m2x, m2z] = qf.toWorld(walkX + 4.8, 30);
    addSierraMarketStall(builder, m2x, groundY(ctx, m2x, m2z, 0), m2z, qf.rotY - Math.PI * 0.5);
    const [hx, hz] = qf.toWorld(-walkX + 5.2, 26);
    addCalmHitchedHorse(builder, hx, groundY(ctx, hx, hz, 0), hz, qf.rotY + 0.52);

    return builder.buildMesh(archMat);
  });

    // --------------------------------------------------------------------------
  // 3. MACKAY SCHOOL OF MINES + JOHN MACKAY STATUE — 1908 Classical/Georgian Revival
  //    Sierra Granite Base, Heritage Brick, Clean Verdigris Copper Hipped Roof,
  //    4-Column Dressed-Sandstone Classical Portico & Borglum Miner Statue!
  // --------------------------------------------------------------------------
  const realmMackayMines = wrapLandmark(MACKAY_MINES, (ctx) => {
    const b = resolveBuilding(ctx, MACKAY_MINES);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:mackay-mines');
    builder.setBuilding(CLASS.academic, 0.27);
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 11.1, roofH: 3.4 });
    const baseTop = h.base + 1.6;
    const eaveY = h.eave;
    const roofTop = Math.max(h.top, eaveY + 3.2);

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.26), h.foundationY, baseTop, {
      tileW: 3.6, tileH: 2.2, hex: 0xe4ddd0, aoBot: 0.68, aoTop: 0.96,
    });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop, eaveY - 0.72, {
      tileW: 5.4, tileH: (eaveY - 0.72 - baseTop) * 0.5, hex: 0xf6e6dc, aoBot: 0.80, aoTop: 0.82,
    });
    for (const [vx, vz] of frame.ring) {
      builder.addBox(LAYER.SANDSTONE, vx, baseTop, vz, 0.64, eaveY - 0.72 - baseTop, 0.64, 0xeadfce);
    }
    // Classical dressed-sandstone frieze & projecting Georgian cornice
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.18), eaveY - 0.72, eaveY - 0.28, { hex: 0xebe1cc });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.54), eaveY - 0.28, eaveY + 0.08, { hex: 0xf2ead8 });

    // Uninterrupted iconic ribbed verdigris-copper hipped roof (NO dormers on real McKim, Mead & White roof!)
    const roofInset = Math.min(4.8, Math.min(frame.w, frame.d) * 0.34);
    builder.addTaperedRoof(LAYER.COPPER, frame.ring, eaveY + 0.04, roofTop, {
      roofMode: MODE.METAL, insetBottom: -0.58, insetTop: roofInset, roofHex: 0xdcf0e7, capLayer: LAYER.COPPER, capMode: MODE.METAL, capHex: 0x528472,
    });
    builder.addLocalBox(LAYER.COPPER, frame, 0, roofTop - 0.04, 0, Math.max(4, frame.w - roofInset * 2.0), 0.34, 0.32, 0x84baa5, 0, { mode: MODE.METAL });

    // Colossal 4-column dressed Sierra sandstone Tuscan/Doric classical portico + walkable stairs + triangular stone pediment
    const portW = Math.min(15.0, frame.w * 0.42), portD = 4.6;
    const portFrontZ = frame.hd + portD, portMidZ = frame.hd + portD * 0.5;
    const podiumY = baseTop + 0.16;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, portMidZ, portW + 1.5, podiumY - h.foundationY, portD + 0.8, 0xe0d8cc);
    const [sx, sz] = frame.toWorld(0, portFrontZ + 1.3);
    builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, podiumY, portFrontZ + 0.35, portW + 1.7, 2.3, 5, 0xdad2c4, 1, ctx, true);

    const entabY = eaveY - 1.15, colH = entabY - podiumY, colZ = portFrontZ - 0.65;
    for (const f of [-0.43, -0.145, 0.145, 0.43]) {
      const lx = f * portW;
      // Square granite plinth + Attic torus base + smooth tapered sandstone shaft + echinus & abacus capital
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, podiumY, colZ, 1.44, 0.40, 1.44, 0xebe1cc);
      builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, podiumY + 0.40, colZ, 0.60, 0.68, 0.24, 14, 0xeee5d2);
      builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, podiumY + 0.64, colZ, 0.46, 0.56, Math.max(1.5, colH - 1.18), 14, 0xf0e7d4);
      builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, entabY - 0.54, colZ, 0.66, 0.47, 0.26, 14, 0xeee5d2);
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, entabY - 0.28, colZ, 1.42, 0.28, 1.42, 0xf2ead8);
    }
    // Engagement pilasters against front brick wall behind outer columns
    for (const f of [-0.43, 0.43]) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, f * portW, podiumY, frame.hd + 0.15, 1.18, colH, 0.46, 0xebe1cc);
    }
    // Classical dressed-sandstone entablature + triangular classical sandstone pediment + copper roof cover
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, entabY, portMidZ + 0.1, portW + 0.8, 1.18, portD + 0.7, 0xebe1cc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, entabY + 1.14, portMidZ + 0.12, portW + 1.2, 0.26, portD + 1.1, 0xf4ecdc);
    builder.addLocalGable(LAYER.SANDSTONE, LAYER.COPPER, frame, 0, entabY + 1.38, portMidZ + 0.1, portW + 1.0, 3.0, portD + 0.7, 0xeee5d2, 0xd8eee5, 0, MODE.METAL);
    // Sandstone classical doorway surround & warm recessed wood double doors
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, podiumY, frame.hd + 0.10, 3.3, 4.4, 0.34, 0xebe1cc);
    builder.addLocalBox(LAYER.WOOD, frame, 0, podiumY, frame.hd + 0.18, 2.45, 3.9, 0.26, 0xc89a74);

    // John Mackay bronze founder statue (Gutzon Borglum, 1908) on stepped tapered granite pedestal + pickaxe & silver ore + twin lanterns
    const poi = (ctx.world?.places || []).find((p) => p.kind === 'poi' && p.name?.toLowerCase().includes('john mackay'));
    let statLx = 0, statZ = portFrontZ + 6.4;
    if (poi && Number.isFinite(poi.x) && Number.isFinite(poi.z)) {
      const [plx, plz] = frame.toLocal(poi.x, poi.z);
      if (Math.hypot(plx, plz - portFrontZ) < 35) { statLx = plx; statZ = plz; }
    }
    const [swx, swz] = frame.toWorld(statLx, statZ);
    const gnd = groundY(ctx, swx, swz, h.base);
    const pY0 = gnd + 0.04;
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, statLx * 0.4, gnd - 0.14, (portFrontZ + statZ) * 0.5 + 0.8, 17.6, 0.22, Math.max(9.2, Math.abs(statZ - portFrontZ) + 4.6), 0xc89a84);
    for (const bx of [-3.3, 3.3]) {
      builder.addLocalCyl(LAYER.STONE, frame, statLx + bx, gnd, statZ + 1.1, 0.54, 0.80, 0.56, 6, 0xdcd4c6);
    }
    builder.addLocalBox(LAYER.STONE, frame, statLx, pY0, statZ, 2.9, 0.28, 2.9, 0xd8d0c2);
    builder.addLocalBox(LAYER.STONE, frame, statLx, pY0 + 0.28, statZ, 2.15, 0.26, 2.15, 0xe4dccd);
    const pedBaseY = pY0 + 0.54, pedH = 2.05;
    const pedRing = [
      frame.toWorld(statLx + 0.72, statZ + 0.72),
      frame.toWorld(statLx + 0.72, statZ - 0.72),
      frame.toWorld(statLx - 0.72, statZ - 0.72),
      frame.toWorld(statLx - 0.72, statZ + 0.72),
    ];
    builder.addTaperedRoof(LAYER.STONE, pedRing, pedBaseY, pedBaseY + pedH, {
      soffitLayer: null, insetBottom: 0, insetTop: 0.14, roofHex: 0xddd6c8, capLayer: LAYER.SANDSTONE, capHex: 0xeee5d2,
    });
    builder.addLocalBox(LAYER.SANDSTONE, frame, statLx, pedBaseY + pedH - 0.12, statZ, 1.56, 0.20, 1.56, 0xeee5d2);
    builder.addLocalBox(LAYER.COPPER, frame, statLx, pedBaseY + 1.08, statZ + 0.65, 0.72, 0.64, 0.08, 0x5c4c38, 0, { mode: MODE.METAL });
    // Borglum bronze miner statue: right hand raised holding silver ore, left hand gripping grounded pickaxe!
    const figY = pedBaseY + pedH + 0.1, bronze = 0x35403c;
    builder.addLocalBox(LAYER.STONE, frame, statLx, figY, statZ, 1.06, 0.18, 0.96, bronze, 0, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.STONE, frame, statLx - 0.18, figY + 0.18, statZ + 0.04, 0.11, 0.13, 1.14, 8, bronze, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.STONE, frame, statLx + 0.18, figY + 0.18, statZ - 0.03, 0.11, 0.13, 1.14, 8, bronze, { mode: MODE.METAL });
    builder.addLocalBox(LAYER.STONE, frame, statLx, figY + 1.26, statZ, 0.58, 0.84, 0.36, bronze, 0, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.STONE, frame, statLx, figY + 2.08, statZ, 0.09, 0.11, 0.14, 7, bronze, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.STONE, frame, statLx, figY + 2.20, statZ + 0.02, 0.15, 0.17, 0.34, 8, bronze, { mode: MODE.METAL });
    // Right arm bent upward holding gleaming silver-ore specimen
    builder.addLocalCyl(LAYER.STONE, frame, statLx - 0.35, figY + 1.56, statZ + 0.04, 0.08, 0.10, 0.44, 7, bronze, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.STONE, frame, statLx - 0.35, figY + 1.62, statZ + 0.22, 0.07, 0.08, 0.32, 7, bronze, { mode: MODE.METAL });
    builder.addLocalBox(LAYER.STONE, frame, statLx - 0.35, figY + 1.80, statZ + 0.32, 0.18, 0.16, 0.18, 0x8fa09c, 0.4, { mode: MODE.METAL });
    // Left arm resting on diagonal miner's pickaxe grounded at his left boot
    builder.addLocalCyl(LAYER.STONE, frame, statLx + 0.35, figY + 1.32, statZ + 0.04, 0.08, 0.10, 0.68, 7, bronze, { mode: MODE.METAL });
    const pickG = new THREE.CylinderGeometry(0.035, 0.035, 1.34, 6);
    pickG.rotateZ(0.18);
    builder.addGeometry(LAYER.STONE, MODE.METAL, pickG, bronze, { matrix: frame.localMatrix(statLx + 0.42, figY + 0.80, statZ + 0.08), tile: 2.0 });
    pickG.dispose();
    builder.addLocalBox(LAYER.STONE, frame, statLx + 0.48, figY + 0.18, statZ + 0.08, 0.58, 0.09, 0.09, bronze, 0.35, { mode: MODE.METAL });
    addLocalColliderBox(ctx, frame, statLx, pY0, statZ, 2.7, 2.7, figY + 2.5);

    for (const s of [-4.2, 4.2]) {
      const lx = statLx + s, lz = statZ + 0.9;
      const [wx, wz] = frame.toWorld(lx, lz);
      const ly = groundY(ctx, wx, wz, gnd);
      builder.addLocalBox(LAYER.STONE, frame, lx, ly, lz, 1.05, 1.25, 1.05, 0xd4ccc0);
      builder.addLocalBox(LAYER.WOOD, frame, lx, ly + 1.25, lz, 0.28, 1.85, 0.28, 0xdfccb5);
      builder.addLocalBox(LAYER.WOOD, frame, lx, ly + 2.55, lz + 0.32, 0.34, 0.46, 0.34, 0xffcb70, 0, { mode: MODE.GLOW });
      builder.addLocalBox(LAYER.COPPER, frame, lx, ly + 3.02, lz + 0.32, 0.52, 0.18, 0.52, 0xd4ece2, 0, { mode: MODE.METAL });
      const [lwx, lwz] = frame.toWorld(lx, lz + 0.32);
      adoptedLamps.push({ x: lwx, z: lwz });
    }

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 4. MANZANITA LAKE — Sierra Granite Riprap, Mossy Boulders, Cedar Overlook Pier,
  //    Graceful 3-Tier Aerating Fountains & Hunt-Clear Lakeside Benches!
  // --------------------------------------------------------------------------
  const realmLake = wrapLandmark(MANZANITA_LAKE, (ctx) => {
    const areas = ctx.world?.areas || [];
    const area = areas.find((a) => a.id === 'r3750573') || resolveArea(ctx, ['manzanita lake'], ['water']);
    if (!area?.ring || area.ring.length < 3) return null;
    const builder = new RealmP2Builder('landmark:manzanita-lake');
    const outer = ensureCCW(area.ring);
    const holes = (area.holes || []).map((h) => ensureCW(h)).filter((h) => h.length >= 3);
    const waterY = Number.isFinite(area._level) ? area._level : groundY(ctx, outer[0][0], outer[0][1], 0) + 0.15;

    const hash = (i, k) => { const v = Math.sin(i * 91.7 + k * 213.3) * 43758.5453; return v - Math.floor(v); };

    // Painted granite cobble shoreline skirt
    const bankOuter = offsetRing(outer, -2.3);
    const bankInner = offsetRing(outer, 0.55);
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      const o0 = bankOuter[i], o1 = bankOuter[j], i0 = bankInner[i], i1 = bankInner[j];
      const yo0 = Math.max(waterY + 0.42, groundY(ctx, o0[0], o0[1], waterY) + 0.12);
      const yo1 = Math.max(waterY + 0.42, groundY(ctx, o1[0], o1[1], waterY) + 0.12);
      const yi = waterY - 0.2;
      const len = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]) / 3.4;
      builder.quad(LAYER.STONE, MODE.MATTE, [o0[0], yo0, o0[1]], [i0[0], yi, i0[1]], [i1[0], yi, i1[1]], [o1[0], yo1, o1[1]],
        [0, 0], [0, 1], [len, 1], [len, 0], 0xc4bca9, 0.94, 0.72, 0.72, 0.94);
    }

    // Natural Sierra granite boulders, cedar benches & lakeside copper lanterns
    // Keep lakeside benches clear of fixed hunt pebble spots (pebble-13 at -15.41,647.33 & pebble-08 at 49.48,612.93)!
    const boulderG = new THREE.DodecahedronGeometry(1, 0); // 20 tris/boulder (lean for phones!)
    let bIdx = 0, perim = 0, propIdx = 0;
    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      const nx = -dz / len, nz = dx / len, rotY = Math.atan2(-dz, dx);
      const bCount = Math.max(1, Math.floor(len / 5.2));
      for (let k = 0; k < bCount; k++) {
        const t = (k + 0.35 + hash(bIdx, 1) * 0.35) / bCount;
        const off = 0.25 + hash(bIdx, 2) * 1.25;
        const bx = a[0] + dx * t + nx * off, bz = a[1] + dz * t + nz * off;
        const by = Math.max(waterY, groundY(ctx, bx, bz, waterY));
        const rx = 0.52 + hash(bIdx, 3) * 0.62, ry = 0.36 + hash(bIdx, 4) * 0.40, rz = 0.52 + hash(bIdx, 5) * 0.62;
        const m = new THREE.Matrix4().makeRotationY(hash(bIdx, 6) * 6.28).scale(new THREE.Vector3(rx, ry, rz)).setPosition(bx, by + ry * 0.28, bz);
        builder.addGeometry(LAYER.STONE, MODE.MATTE, boulderG, bIdx % 2 === 0 ? 0xd8cfc0 : 0xbdb5a6, { matrix: m, tile: 2.4 });
        bIdx++;
      }
      if (perim > propIdx * 28 + 10) {
        const mx = (a[0] + b[0]) * 0.5, mz = (a[1] + b[1]) * 0.5;
        const sx = mx + nx * 3.2, sz = mz + nz * 3.2;
        const gy = Math.max(waterY + 0.3, groundY(ctx, sx, sz, waterY));
        if (propIdx % 2 === 0) {
          addSierraLanternPost(builder, sx, gy, sz, rotY + Math.PI * 0.5, adoptedLamps);
          // Place benches at propIdx 4 & 8 on the opposite tangent side of their lantern so pebble-13 & pebble-08 sit wide open!
          const benchShift = (propIdx === 4 || propIdx === 8) ? -2.4 : 2.4;
          const bnx = sx + (dx / len) * benchShift, bnz = sz + (dz / len) * benchShift;
          const bgy = Math.max(waterY + 0.3, groundY(ctx, bnx, bnz, waterY));
          addSierraBench(builder, bnx, bgy, bnz, rotY + Math.PI);
        }
        propIdx++;
      }
      perim += len;
    }

    // Natural northwest island mound
    for (const hRingRaw of holes) {
      const hRing = ensureCCW(hRingRaw);
      const isFrame = analyzeFootprint(hRing, [0, 1]);
      builder.addLocalCyl(LAYER.STONE, isFrame, 0, waterY - 0.3, 0, Math.min(isFrame.hw, isFrame.hd) * 0.85, Math.min(isFrame.hw, isFrame.hd) * 1.05, 0.95, 14, 0x6b803c, { mode: MODE.SOLID });
      for (let i = 0; i < hRing.length; i += 2) {
        const [bx, bz] = hRing[i];
        const m = new THREE.Matrix4().makeRotationY(i * 1.3).scale(new THREE.Vector3(0.75, 0.45, 0.65)).setPosition(bx, waterY + 0.22, bz);
        builder.addGeometry(LAYER.STONE, MODE.MATTE, boulderG, 0xcac2b2, { matrix: m, tile: 2.2 });
      }
    }
    boulderG.dispose();

    // Weathered dark-cedar & stone shoreline overlook deck (with exact walkable collider!)
    const frame = analyzeFootprint(outer, [0, 1]);
    let bestEdge = null, bestScore = -Infinity;
    for (const edge of frame.edges) {
      const score = edge.nx * 0.65 + edge.nz * 0.75 + Math.min(edge.len, 18) * 0.1;
      if (edge.len > 6 && score > bestScore) { bestScore = score; bestEdge = edge; }
    }
    if (bestEdge) {
      const deckW = 7.4, deckD = 4.6, deckY = waterY + 0.62, rotY = bestEdge.rotY;
      const dx = bestEdge.mx - bestEdge.nx * 1.2, dz = bestEdge.mz - bestEdge.nz * 1.2;
      builder.addBox(LAYER.STONE, bestEdge.mx + bestEdge.nx * 1.1, waterY - 0.5, bestEdge.mz + bestEdge.nz * 1.1, deckW + 0.8, 1.22, 1.4, 0xd2cabd, rotY);
      builder.addBox(LAYER.WOOD, dx, deckY, dz, deckW, 0.24, deckD, 0xe0c8b0, rotY);
      const tx = bestEdge.tx, tz = bestEdge.tz;
      for (const u of [-deckW * 0.44, 0, deckW * 0.44]) for (const v of [-deckD * 0.42, deckD * 0.42]) {
        builder.addCyl(LAYER.WOOD, dx + tx * u - bestEdge.nx * v, waterY - 0.8, dz + tz * u - bestEdge.nz * v, 0.14, 0.16, 1.55, 7, 0xc8b098);
      }
      const railY = deckY + 0.92;
      const frontX = dx - bestEdge.nx * (deckD * 0.46), frontZ = dz - bestEdge.nz * (deckD * 0.46);
      builder.addBox(LAYER.WOOD, frontX, railY, frontZ, deckW, 0.12, 0.14, 0xd8c0a6, rotY);
      for (const s of [-1, 1]) {
        const sx = dx + tx * (s * deckW * 0.48), sz = dz + tz * (s * deckW * 0.48);
        builder.addBox(LAYER.WOOD, sx, railY, sz, 0.14, 0.12, deckD, 0xd8c0a6, rotY);
        const px = frontX + tx * (s * deckW * 0.48), pz = frontZ + tz * (s * deckW * 0.48);
        builder.addCyl(LAYER.WOOD, px, deckY + 0.1, pz, 0.11, 0.11, 1.35, 6, 0xd8c0a6);
        builder.addBox(LAYER.WOOD, px, deckY + 1.45, pz, 0.24, 0.34, 0.24, 0xffca68, rotY, { mode: MODE.GLOW });
        builder.addBox(LAYER.COPPER, px, deckY + 1.80, pz, 0.36, 0.14, 0.36, 0xd4ece2, rotY, { mode: MODE.METAL });
      }
      if (ctx?.addCollider) ctx.addCollider({ type: 'box', x: dx, z: dz, w: deckW, d: deckD, rot: rotY, y0: waterY - 0.5, y1: deckY + 0.24 });
    }

    // Twin central graceful 3-tier aerating water fountains + floating ducks/swans
    const [cx, cz] = polygonCentroid(outer);
    const fCands = [
      [cx + frame.rx * 4 + frame.fx * (frame.hd * 0.34), cz + frame.rz * 4 + frame.fz * (frame.hd * 0.34)],
      [cx - frame.rx * 3 - frame.fx * (frame.hd * 0.12), cz - frame.rz * 3 - frame.fz * (frame.hd * 0.12)],
      [cx, cz],
    ];
    let fPlaced = 0;
    for (const [fx, fz] of fCands) {
      if (fPlaced >= 2) break;
      if (!pointInRingXZ(fx, fz, outer) || holes.some((hr) => pointInRingXZ(fx, fz, hr))) continue;
      // Dark bronze submerged nozzle + concentric ripples + graceful tapered parabolic aerating water plume
      builder.addCyl(LAYER.COPPER, fx, waterY - 0.15, fz, 0.28, 0.38, 0.36, 8, 0x3a4042, { mode: MODE.METAL });
      builder.addCyl(LAYER.STONE, fx, waterY + 0.03, fz, 2.5, 2.75, 0.04, 16, 0xc4e0ee, { mode: MODE.SOLID, aoBot: 0.96, aoTop: 1.0, flatShade: true });
      builder.addCyl(LAYER.STONE, fx, waterY + 0.05, fz, 1.25, 1.40, 0.05, 14, 0xdff1fa, { mode: MODE.SOLID, aoBot: 0.98, aoTop: 1.0, flatShade: true });
      // Lower flared mist umbrella (flares gently then tapers back in, no flat bucket lid!)
      builder.addCyl(LAYER.STONE, fx, waterY + 0.07, fz, 0.98, 0.26, 1.35, 12, 0xd8eef8, { mode: MODE.SOLID, aoBot: 0.94, aoTop: 1.0, flatShade: true });
      builder.addCyl(LAYER.STONE, fx, waterY + 1.42, fz, 0.16, 0.98, 0.85, 12, 0xe8f5fc, { mode: MODE.SOLID, aoBot: 0.96, aoTop: 1.0, flatShade: true });
      // Slender central vertical aerating jet tapering to a feathered water-spray crest
      builder.addCyl(LAYER.STONE, fx, waterY + 0.08, fz, 0.34, 0.14, 3.25, 10, 0xeef8fd, { mode: MODE.SOLID, aoBot: 0.97, aoTop: 1.0, flatShade: true });
      builder.addCyl(LAYER.STONE, fx, waterY + 3.33, fz, 0.05, 0.34, 1.15, 10, 0xf7fbff, { mode: MODE.SOLID, aoBot: 0.98, aoTop: 1.0, flatShade: true });
      fPlaced++;
    }
    const duckRing = offsetRing(outer, 5.5);
    for (let i = 0; i < Math.min(8, duckRing.length); i++) {
      const [dx, dz] = duckRing[Math.floor((i / 8) * duckRing.length)];
      if (!pointInRingXZ(dx, dz, outer) || holes.some((hr) => pointInRingXZ(dx, dz, hr))) continue;
      const isSwan = i % 3 === 0, s = isSwan ? 1.25 : 0.82;
      builder.addBox(LAYER.STONE, dx, waterY + 0.04, dz, 0.48 * s, 0.24 * s, 0.30 * s, isSwan ? 0xf5f5f0 : 0x7b634b, i * 1.1, { mode: MODE.SOLID });
      builder.addCyl(LAYER.STONE, dx + Math.cos(i * 1.1) * 0.22 * s, waterY + 0.24 * s, dz - Math.sin(i * 1.1) * 0.22 * s, 0.07 * s, 0.09 * s, (isSwan ? 0.36 : 0.18) * s, 6, isSwan ? 0xf5f5f0 : 0x2b5d3f, { mode: MODE.SOLID });
    }

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 5. MATHEWSON-IGT KNOWLEDGE CENTER — Grand Sierra Brick-and-Granite Library,
  //    4-Arch West Arcade, Glowing Mullioned Glazing & Ribbed Copper Rotunda Domes!
  // --------------------------------------------------------------------------
  const realmKC = wrapLandmark(KNOWLEDGE_CENTER, (ctx) => {
    const b = resolveBuilding(ctx, KNOWLEDGE_CENTER);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:knowledge-center');
    builder.setBuilding(CLASS.academic, 0.33);
    const frame = analyzeFootprint(b.fp, [-0.93, 0.38]);
    const h = buildingHeights(b, { wallH: 22.0, roofH: 5.5 });

    let arcadeEdge = null;
    for (const e of frame.edges) {
      if ((e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 16) {
        if (!arcadeEdge || e.len > arcadeEdge.len) arcadeEdge = e;
      }
    }
    let arcStartLx = -frame.hw * 0.55, arcEndLx = frame.hw * 0.65, arcZ = frame.hd;
    if (arcadeEdge) {
      const la = frame.toLocal(arcadeEdge.a[0], arcadeEdge.a[1]);
      const lb = frame.toLocal(arcadeEdge.b[0], arcadeEdge.b[1]);
      arcStartLx = Math.min(la[0], lb[0]); arcEndLx = Math.max(la[0], lb[0]); arcZ = (la[1] + lb[1]) * 0.5;
    }

    const [arcMidWx, arcMidWz] = frame.toWorld((arcStartLx + arcEndLx) * 0.5, arcZ + 3.0);
    const plazaY = Math.max(h.base, groundY(ctx, arcMidWx, arcMidWz, h.base));
    const eaveY = h.eave;
    const visWallH = Math.max(15.5, eaveY - plazaY);
    const baseTop = plazaY + 2.1;
    const arcadeTopY = plazaY + Math.min(13.5, visWallH * 0.60);
    const mainTopY = Math.max(h.top, eaveY + 1.4);

    // 1. Real 77-vertex footprint: Sierra granite base, heritage kiln brick, sandstone belt & cornice, slate roof
    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.20), h.foundationY, baseTop, {
      tileW: 3.8, tileH: 2.2, hex: 0xe3dcd0, aoBot: 0.68, aoTop: 0.96,
    });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop, eaveY - 0.85, {
      tileW: 5.6, tileH: 3.9, hex: 0xf4e4da, aoBot: 0.80, aoTop: 0.82, holes: b.holes,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.26), arcadeTopY - 0.55, arcadeTopY + 0.20, { hex: 0xe4dac6 });
    builder.addRingWalls(LAYER.WOOD, offsetRing(frame.ring, -0.52), eaveY - 0.85, eaveY - 0.45, { hex: 0xe0ceb6 });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.38), eaveY - 0.45, eaveY + 0.45, {
      hex: 0xe6ddc9, capTop: true, capLayer: LAYER.SLATE, capHex: 0x566064, capTile: 5.0, holes: b.holes,
    });

    // 2. Iconic NW Circular Brick-and-Granite Rotunda + Ribbed Oxidized Verdigris-Copper Dome!
    const rotPts = frame.localRing.filter(([lx, lz]) => lx < arcStartLx + 2.0 && lz > arcZ - 5.0);
    let rotLx, rotLz, rotR;
    if (rotPts.length >= 6) {
      const minRx = Math.min(...rotPts.map((p) => p[0])), maxRx = Math.max(...rotPts.map((p) => p[0]));
      const minRz = Math.min(...rotPts.map((p) => p[1])), maxRz = Math.max(...rotPts.map((p) => p[1]));
      rotLx = (minRx + maxRx) * 0.5; rotLz = (minRz + maxRz) * 0.5;
      rotR = Math.max(7.5, Math.min(11.5, Math.max(maxRx - minRx, maxRz - minRz) * 0.52));
    } else {
      rotR = Math.min(9.4, frame.w * 0.14);
      rotLx = arcStartLx - rotR * 0.82; rotLz = arcZ + rotR * 0.35;
    }
    const rotWallTop = Math.max(eaveY + 0.5, arcadeTopY + 5.4);
    builder.addLocalCyl(LAYER.STONE, frame, rotLx, h.foundationY, rotLz, rotR + 0.30, rotR + 0.38, (baseTop - h.foundationY) + 0.3, 24, 0xe2dbd0);
    builder.addLocalCyl(LAYER.BRICK_PLAIN, frame, rotLx, baseTop + 0.3, rotLz, rotR, rotR, rotWallTop - (baseTop + 0.3), 24, 0xf2e2d8);
    builder.addLocalCyl(LAYER.SANDSTONE, frame, rotLx, rotWallTop - 0.72, rotLz, rotR + 0.52, rotR + 0.32, 0.96, 24, 0xe6dcc8);
    builder.addLocalCyl(LAYER.WOOD, frame, rotLx, rotWallTop + 0.24, rotLz, rotR * 0.88, rotR * 0.90, 0.50, 20, 0xe2cfb8);

    // Low ribbed weathered verdigris-copper rotunda dome + architectural circular lantern drum (no medieval spire!)
    const domeR = rotR * 0.85, domeH = Math.min(3.8, domeR * 0.40);
    builder.addLocalDome(LAYER.COPPER, frame, rotLx, rotWallTop + 0.68, rotLz, domeR, domeH, domeR, 18, 8, 0xd4ece2, MODE.METAL);
    builder.addLocalCyl(LAYER.COPPER, frame, rotLx, rotWallTop + 0.68 + domeH - 0.28, rotLz, domeR * 0.16, domeR * 0.24, 0.52, 12, 0x5c8c7a, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.WOOD, frame, rotLx, rotWallTop + 0.68 + domeH + 0.16, rotLz, domeR * 0.12, domeR * 0.14, 0.28, 10, 0xffd078, { mode: MODE.GLOW });

    // Curved mullioned library reading windows around the rotunda
    const lowerWinY0 = baseTop + 0.45, lowerWinH = Math.max(5.5, arcadeTopY - lowerWinY0 - 0.6);
    const upperWinY0 = arcadeTopY + 0.55, upperWinH = Math.max(2.1, rotWallTop - upperWinY0 - 1.35);
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI * 0.18 + (i / 8) * Math.PI * 1.30;
      const wx = rotLx + Math.cos(a) * (rotR + 0.04), wz = rotLz + Math.sin(a) * (rotR + 0.04);
      const rotY = -a + Math.PI * 0.5;
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, wx, lowerWinY0, wz, 2.3, lowerWinH, 0.36, 0xffffff, rotY, { mode: MODE.GLASS, tileW: 2.3, tileH: 3.2 });
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, wx, upperWinY0, wz, 2.2, upperWinH, 0.36, 0xffffff, rotY, { mode: MODE.GLASS, tileW: 2.2, tileH: upperWinH });
      builder.addLocalBox(LAYER.SANDSTONE, frame, wx, upperWinY0 - 0.16, wz, 2.5, 0.18, 0.46, 0xe8dfc8, rotY);
    }

    // 3. Grand 4-Arch Brick & Granite West Plaza Arcade + Glowing Curtain Glazing + Walkable Steps
    let maxWallZ = arcZ;
    for (const [lx, lz] of frame.localRing) if (lx >= arcStartLx + 1.0 && lx <= arcEndLx - 1.0 && lz > maxWallZ) maxWallZ = lz;
    const glassBackZ = maxWallZ + 0.55, arcFrontZ = glassBackZ + 2.65;
    const arcSpan = Math.max(20, arcEndLx - arcStartLx), arcMidX = (arcStartLx + arcEndLx) * 0.5;
    const arcBays = 4, bayW = arcSpan / arcBays, arcH = arcadeTopY - plazaY;

    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, arcMidX, plazaY - 0.4, glassBackZ, arcSpan + 0.4, arcH + 0.2, 0.38, 0xffffff, 0, { mode: MODE.GLASS, tileW: 5.2, tileH: 4.0 });
    for (let i = 0; i < arcBays; i++) {
      const bx = arcStartLx + (i + 0.5) * bayW;
      builder.addLocalArchBay(LAYER.BRICK_PLAIN, frame, bx, plazaY - 1.4, arcFrontZ, bayW, arcH - 0.5, arcH + 1.4, 1.38, 0xf2e2d8, 0xe8dfc8, 0);
      builder.addLocalBox(LAYER.WOOD, frame, bx, plazaY + arcH - 1.8, arcFrontZ - 0.8, 0.34, 0.52, 0.34, 0xffcc70, 0, { mode: MODE.GLOW });
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, arcMidX, arcadeTopY - 0.55, arcFrontZ, arcSpan + 0.9, 0.82, 1.9, 0xeae1cc);
    builder.addLocalBox(LAYER.WOOD, frame, arcMidX, arcadeTopY - 0.60, (glassBackZ + arcFrontZ) * 0.5, arcSpan, 0.65, arcFrontZ - glassBackZ + 0.8, 0xdecbb5);
    builder.addLocalStairs(LAYER.STONE, frame, arcMidX, plazaY - 1.2, plazaY + 0.85, arcFrontZ + 0.8, arcSpan * 0.78, 3.2, 6, 0xdad2c4, 1, ctx, true);

    // 4-bay upper timber-and-glass clerestory above the arcade with all 5 symmetric brick piers & sandstone caps!
    const clerY0 = arcadeTopY + 0.22, clerH = Math.max(4.5, eaveY - clerY0 - 0.35), clerZ = glassBackZ + 0.15;
    for (let i = 0; i <= arcBays; i++) {
      const px = arcStartLx + i * bayW;
      builder.addLocalBox(LAYER.BRICK_PLAIN, frame, px, clerY0, clerZ + 0.05, bayW * 0.32, clerH + 0.65, 1.0, 0xf2e2d8);
      builder.addLocalBox(LAYER.SANDSTONE, frame, px, clerY0 + clerH + 0.58, clerZ + 0.05, bayW * 0.40, 0.38, 1.15, 0xeae1cc);
    }
    for (let i = 0; i < arcBays; i++) {
      const bx = arcStartLx + (i + 0.5) * bayW;
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, bx, clerY0 + 0.35, clerZ, bayW * 0.68, clerH - 0.35, 0.38, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.5, tileH: 3.6 });
    }

    // 4. SW Square Brick Corner Archive Tower + Second Oxidized Copper Dome + Both West & South Glazed Bays
    const towerW = 10.6, towerLx = arcEndLx + towerW * 0.48, towerLz = arcFrontZ - towerW * 0.22;
    const towerTopY = Math.max(mainTopY + 1.5, eaveY + 3.8);
    builder.addLocalBox(LAYER.STONE, frame, towerLx, h.foundationY, towerLz, towerW + 0.35, baseTop - h.foundationY, towerW + 0.35, 0xe2dbd0);
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, towerLx, baseTop, towerLz, towerW, towerTopY - baseTop, towerW, 0xf2e2d8);
    builder.addLocalBox(LAYER.SANDSTONE, frame, towerLx, towerTopY - 0.75, towerLz, towerW + 0.7, 0.82, towerW + 0.7, 0xeae1cc);
    // West & South glazed reading bays with crisp sandstone sills & lintels
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, towerLx, towerTopY - 5.0, towerLz + towerW * 0.5 + 0.08, towerW * 0.48, 3.6, 0.22, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.6, tileH: 3.6 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, towerLx, towerTopY - 5.20, towerLz + towerW * 0.5 + 0.14, towerW * 0.54, 0.22, 0.34, 0xeae1cc);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, towerLx, baseTop + 2.5, towerLz + towerW * 0.5 + 0.08, towerW * 0.44, 5.0, 0.22, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.6, tileH: 3.2 });
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, towerLx + towerW * 0.5 + 0.08, towerTopY - 5.0, towerLz, 0.22, 3.6, towerW * 0.48, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.6, tileH: 3.6 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, towerLx + towerW * 0.5 + 0.14, towerTopY - 5.20, towerLz, 0.34, 0.22, towerW * 0.54, 0xeae1cc);
    const tDomeR = towerW * 0.39;
    builder.addLocalCyl(LAYER.SANDSTONE, frame, towerLx, towerTopY + 0.05, towerLz, tDomeR + 0.35, tDomeR + 0.45, 0.65, 16, 0xe8dfc8);
    builder.addLocalDome(LAYER.COPPER, frame, towerLx, towerTopY + 0.65, towerLz, tDomeR, tDomeR * 0.72, tDomeR, 14, 7, 0xd8eee5, MODE.METAL);

    // 5. Signature North Curtain-Wall Entrance facing Joe Crowley Student Union (-xLocal facade)
    let northEdge = null;
    for (const e of frame.edges) {
      // Outward normal pointing roughly -xLocal (north-northwest toward Student Union)
      const dn = -(e.nx * frame.rx + e.nz * frame.rz);
      if (dn > 0.70 && e.len > 14) {
        if (!northEdge || e.len > northEdge.len) northEdge = e;
      }
    }
    if (northEdge) {
      const ngW = Math.min(22, northEdge.len * 0.58);
      const ngH = Math.max(10, eaveY - baseTop - 1.6);
      builder.addBox(LAYER.CIVIC_GLASS, northEdge.mx + northEdge.nx * 0.16, baseTop + 0.2, northEdge.mz + northEdge.nz * 0.16, ngW, ngH, 0.28, 0xffffff, northEdge.rotY, { mode: MODE.GLASS, tileW: 4.4, tileH: 3.8 });
      builder.addBox(LAYER.SANDSTONE, northEdge.mx + northEdge.nx * 1.4, baseTop + 3.6, northEdge.mz + northEdge.nz * 1.4, ngW * 0.66, 0.38, 2.8, 0xeae1cc, northEdge.rotY);
      builder.addBox(LAYER.COPPER, northEdge.mx + northEdge.nx * 1.4, baseTop + 3.98, northEdge.mz + northEdge.nz * 1.4, ngW * 0.68, 0.22, 2.9, 0xd8eee5, northEdge.rotY, { mode: MODE.METAL });
    }

    addLocalColliderBox(ctx, frame, rotLx, h.foundationY, rotLz, rotR * 2.0, rotR * 2.0, rotWallTop);

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 6. JOE CROWLEY STUDENT UNION — 2007 Contemporary Civic Union in Sierra Materials:
  //    Red Brick + Pale Sandstone Precast Right-Wing Bays + Recessed 4th-Floor Clerestory
  //    + Sleek Flat Cantilevered Overhangs + SW Cantilevered Bay Window!
  // --------------------------------------------------------------------------
  const realmUnion = wrapLandmark(STUDENT_UNION, (ctx) => {
    const b = resolveBuilding(ctx, STUDENT_UNION);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:student-union');
    builder.setBuilding(CLASS.academic, 0.44);
    const frame = analyzeFootprint(b.fp, [-0.04, 1.00]);
    const h = buildingHeights(b, { wallH: 21.0, roofH: 3.3 });

    const southEdges = frame.edges.filter((e) => (e.nx * frame.fx + e.nz * frame.fz) > 0.78 && e.len > 6.0);
    let fMinX = -frame.hw, fMaxX = frame.hw, frontZ = frame.hd;
    if (southEdges.length) {
      const maxEdgeZ = Math.max(...southEdges.map((e) => frame.toLocal(e.mx, e.mz)[1]));
      const frontCluster = southEdges.filter((e) => frame.toLocal(e.mx, e.mz)[1] > maxEdgeZ - 8.0);
      const xs = [];
      let zSum = 0, zWt = 0;
      for (const e of frontCluster) {
        const la = frame.toLocal(e.a[0], e.a[1]), lb = frame.toLocal(e.b[0], e.b[1]);
        xs.push(la[0], lb[0]);
        zSum += ((la[1] + lb[1]) * 0.5) * e.len; zWt += e.len;
      }
      fMinX = Math.min(...xs); fMaxX = Math.max(...xs); frontZ = zWt > 0 ? zSum / zWt : maxEdgeZ;
    }
    const fMidX = (fMinX + fMaxX) * 0.5, fSpan = Math.max(24, fMaxX - fMinX);
    const [plWx, plWz] = frame.toWorld(fMidX, frontZ + 2.5);
    const [rWx, rWz] = frame.toWorld(fMaxX - 3.0, frontZ + 2.5);
    const baseY = Math.max(h.base, groundY(ctx, plWx, plWz, h.base), groundY(ctx, rWx, rWz, h.base) - 0.5);
    const eaveY = h.eave, visH = Math.max(15.5, eaveY - baseY), floorH = visH / 4.1;
    const f2Top = baseY + floorH * 2.08, f3Top = baseY + floorH * 3.08;

    // 1. Real 39-vertex footprint: granite base, 3-story brick, sandstone belt, recessed 4th-floor clerestory, flat cantilevered overhang!
    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.18), h.foundationY, baseY + 1.0, {
      tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0, aoBot: 0.68, aoTop: 0.96,
    });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseY + 1.0, f3Top, {
      tileW: 5.8, tileH: floorH, hex: 0xf4e4da, aoBot: 0.80, aoTop: 0.80, holes: b.holes,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.22), f3Top - 0.35, f3Top + 0.24, { hex: 0xeee5d2 });
    // Recessed 4th-floor glazed clerestory gallery
    builder.addRingWalls(LAYER.CIVIC_GLASS, offsetRing(frame.ring, 1.1), f3Top + 0.24, eaveY - 0.55, {
      mode: MODE.GLASS, tileW: 5.0, tileH: eaveY - f3Top, hex: 0xffffff, holes: b.holes,
    });
    // Crisp flat cantilevered sandstone-and-oxidized-copper civic roofline (matching real JCSU flat overhanging planes!)
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -1.10), eaveY - 0.56, eaveY - 0.10, { hex: 0xf0e7d4 });
    builder.addRingWalls(LAYER.COPPER, offsetRing(frame.ring, -1.20), eaveY - 0.10, eaveY + 0.30, {
      mode: MODE.METAL, hex: 0xd8eee5, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60, capTile: 5.5, holes: b.holes,
    });
    // Low flat screened rooftop mechanical penthouse (honoring real flat roof — no fake pitched hipped pavilion!)
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 0.28, -frame.hd * 0.10, frame.w * 0.34, 1.9, frame.d * 0.24, 0xd8d0c0, 0, { tileW: 5.0, tileH: 2.0 });
    builder.addLocalBox(LAYER.COPPER, frame, 0, eaveY + 2.18, -frame.hd * 0.10, frame.w * 0.35, 0.26, frame.d * 0.25, 0xb8d4c8, 0, { mode: MODE.METAL });

    // 2. Hero South Plaza Elevation: Central 4-Story Pale Sandstone & Glass Pavilion + Crisp Cantilevered Roof Plane!
    const pavW = Math.min(13.5, fSpan * 0.26), pavD = 2.5, pavZ = frontZ + pavD * 0.45;
    builder.addLocalBox(LAYER.SANDSTONE, frame, fMidX, h.foundationY, pavZ, pavW, eaveY - h.foundationY + 0.65, pavD, 0xf0e7d4);
    builder.addLocalBox(LAYER.SANDSTONE, frame, fMidX, eaveY + 0.18, pavZ + 0.35, pavW + 1.8, 0.48, pavD + 1.6, 0xf2ead8);
    builder.addLocalBox(LAYER.COPPER, frame, fMidX, eaveY + 0.66, pavZ + 0.65, pavW + 3.4, 0.44, pavD + 2.8, 0xd8eee5, 0, { mode: MODE.METAL });
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, fMidX, baseY + 0.5, pavZ + pavD * 0.5 + 0.06, pavW * 0.78, visH - 1.2, 0.18, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.2, tileH: floorH });
    builder.addLocalBox(LAYER.SANDSTONE, frame, fMidX, baseY + floorH * 0.94, pavZ + pavD * 0.5 + 1.25, pavW * 0.84, 0.30, 2.5, 0xf0e7d4);

    // Right Wing (East of pavilion): Iconic 3-Bay Pale Sandstone Precast Vertical Framing + Glazing!
    const rightStart = fMidX + pavW * 0.54, rightEnd = fMaxX - 1.2;
    const rightW = Math.max(8, rightEnd - rightStart), rightCanopyW = rightW * 0.88;
    for (let i = 0; i < 3; i++) {
      const bx = rightStart + rightCanopyW * ((i + 0.5) / 3) + 0.2;
      const bw = rightCanopyW * 0.27;
      builder.addLocalBox(LAYER.SANDSTONE, frame, bx, baseY - 0.5, frontZ + 0.10, bw, f3Top - (baseY - 0.5) - 0.35, 0.28, 0xeee5d2);
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, bx, baseY + 0.6, frontZ + 0.24, bw * 0.76, f3Top - baseY - 1.4, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: bw, tileH: floorH });
    }

    // Twin 2-Story Luminous Sandstone-Trimmed & Cedar-Soffited Plaza Canopies!
    const canopyD = 3.7, canopyZ = frontZ + canopyD * 0.5;
    const buildWingCanopy = (xStart, xEnd, cols) => {
      const spanW = Math.max(8, xEnd - xStart);
      const cw = spanW * 0.88, cx = (xStart + xEnd) * 0.5;
      builder.addLocalBox(LAYER.SANDSTONE, frame, cx, f2Top - 0.18, canopyZ, cw + 1.2, 0.38, canopyD + 0.45, 0xf2ead8);
      builder.addLocalBox(LAYER.COPPER, frame, cx, f2Top + 0.20, canopyZ, cw + 1.35, 0.20, canopyD + 0.55, 0xd8eee5, 0, { mode: MODE.METAL });
      for (let i = 0; i < cols; i++) {
        const lx = cx - cw * 0.44 + (cw * 0.88) * (i / Math.max(1, cols - 1));
        const [cwx, cwz] = frame.toWorld(lx, frontZ + canopyD - 0.35);
        const cy0 = Math.min(baseY, groundY(ctx, cwx, cwz, baseY)) - 0.4;
        builder.addLocalBox(LAYER.STONE, frame, lx, cy0, frontZ + canopyD - 0.35, 0.54, 1.3, 0.54, 0xdcd4c6);
        builder.addLocalBox(LAYER.SANDSTONE, frame, lx, cy0 + 1.3, frontZ + canopyD - 0.35, 0.34, Math.max(1.2, f2Top - (cy0 + 1.3)), 0.34, 0xf0e7d4);
        if (i < cols - 1) {
          const ml = lx + (cw * 0.88) / (2 * (cols - 1));
          builder.addLocalBox(LAYER.WOOD, frame, ml, f2Top - 0.68, frontZ + canopyD - 0.55, 0.28, 0.40, 0.28, 0xffca68, 0, { mode: MODE.GLOW });
        }
      }
    };
    buildWingCanopy(rightStart, rightEnd, 4);
    buildWingCanopy(fMinX + 1.2, fMidX - pavW * 0.54, 3);

    // Projecting Cantilevered Southwest Corner Bay Window (iconic JCSU feature!)
    builder.addLocalBox(LAYER.SANDSTONE, frame, fMinX - 0.6, baseY + floorH * 1.4, frontZ - 2.2, 2.4, floorH * 1.85, 5.0, 0xeee5d2);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, fMinX - 0.9, baseY + floorH * 1.9, frontZ - 2.2, 2.0, floorH * 0.95, 4.3, 0xffffff, 0, { mode: MODE.GLASS, tileW: 3.6, tileH: floorH });
    builder.addLocalBox(LAYER.COPPER, frame, fMinX - 0.6, baseY + floorH * 3.25, frontZ - 2.2, 2.6, 0.24, 5.2, 0xd8eee5, 0, { mode: MODE.METAL });

    // Top-floor sandstone & cedar brise-soleil sunshade louvers along the recessed 4th-floor clerestory
    const louverCount = Math.max(8, Math.round(fSpan / 4.5));
    for (let i = 0; i < louverCount; i++) {
      const lx = fMinX + 1.4 + ((fSpan - 2.8) * i) / Math.max(1, louverCount - 1);
      if (Math.abs(lx - fMidX) < pavW * 0.56) continue;
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, f3Top, frontZ + 0.18, 0.24, eaveY - f3Top, 0.26, 0xeee5d2);
      builder.addLocalBox(LAYER.SANDSTONE, frame, lx, eaveY - 0.88, frontZ + 1.20, (fSpan / louverCount) * 0.78, 0.12, 1.45, 0xeee5d2);
    }

    // Southwest retaining brick-and-stone wing wall + exact collider
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, fMinX - 4.0, h.foundationY, frontZ - 1.2, 6.5, (baseY + 2.8) - h.foundationY, 1.0, 0xf0e0d6, -0.22);
    addLocalColliderBox(ctx, frame, fMinX - 4.0, h.foundationY, frontZ - 1.2, 6.5, 1.1, baseY + 3.0, -0.22);

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 7. MACKAY STADIUM — Open-Air Sierra Stone & Timber Collegiate Stadium!
  //    Uses distance-adaptive, fwidth band-limited StadiumStandsBuilder to
  //    eliminate seat-row moire at every distance & screen size while keeping
  //    EVERY walkable stepped grandstand collider identical to 0.000 mm!
  // --------------------------------------------------------------------------
  let stadiumStandsMat = null;
  const realmStadium = wrapLandmark(MACKAY_STADIUM, (ctx) => {
    const res = resolveStadiumRing(ctx);
    if (!res) return null;
    const { ring, pressBoxBld } = res;
    const builder = new RealmP2Builder('landmark:mackay-stadium-shell');
    builder.setBuilding(CLASS.academic, 0.55);
    const standsBuilder = new StadiumStandsBuilder();
    if (!stadiumStandsMat) stadiumStandsMat = createStadiumStandsMaterial();
    const frame = analyzeFootprint(ring, [0.60, 0.80]);

    // Helper: emit a single quad with guaranteed outward winding toward target normal
    const addOrientedQuad = (layer, mode, A, B, C, D, uvA, uvB, uvC, uvD, nTarget, hex) => {
      const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2];
      const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      if (cx * nTarget[0] + cy * nTarget[1] + cz * nTarget[2] < 0) {
        builder.quad(layer, mode, A, D, C, B, uvA, uvD, uvC, uvB, hex);
      } else {
        builder.quad(layer, mode, A, B, C, D, uvA, uvB, uvC, uvD, hex);
      }
    };

    let maxFieldGnd = -Infinity;
    for (const [lx, lz] of [[0, 0], [0, 48], [0, -48], [24, 0], [-24, 0]]) {
      const [wx, wz] = frame.toWorld(lx, lz);
      const y = groundY(ctx, wx, wz, pressBoxBld ? pressBoxBld.base - 2.0 : 0);
      if (y > maxFieldGnd) maxFieldGnd = y;
    }
    const fieldY = (Number.isFinite(maxFieldGnd) ? maxFieldGnd : 0) + 0.12;
    const turfTopY = fieldY + 0.08;
    const pbTopRef = pressBoxBld && Number.isFinite(pressBoxBld.eave) ? pressBoxBld.eave : fieldY + 26;
    const h = buildingHeights(
      { base: fieldY, eave: Math.max(fieldY + 16, pbTopRef - 9), top: Math.max(fieldY + 26, pbTopRef), h: pressBoxBld ? pressBoxBld.h : 'lidar' },
      { wallH: 18, roofH: 10 },
    );

    const turfA = 0x567c38, turfB = 0x4b6e30;
    const slateBlue = 0x1e3c5c, ivory = 0xefeadd, goldPost = 0xf4c842;
    const fieldW = Math.min(50, frame.w * 0.44), fieldL = Math.min(110, frame.d * 0.68);
    const endzoneL = fieldL * (10 / 120), playL = fieldL - endzoneL * 2;
    const apronW = fieldW + 10, apronL = fieldL + 12;

    // 1. Chris Ault Field (painted turf stripes, Sierra slate-blue endzones, plain geometric midfield rings, gold goalposts)
    builder.addLocalBox(LAYER.STONE, frame, 0, fieldY - 3.6, 0, apronW, 3.64, apronL, 0x8e8679);
    addLocalColliderBox(ctx, frame, 0, fieldY - 3.6, 0, apronW + 2.4, apronL + 2.4, turfTopY);

    const bandL = playL / 10;
    for (let i = 0; i < 10; i++) {
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY - 0.04, -playL * 0.5 + (i + 0.5) * bandL, fieldW, 0.12, bandL + 0.04, i % 2 === 0 ? turfA : turfB, 0, { mode: MODE.SOLID });
    }
    for (const s of [-1, 1]) {
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY - 0.04, s * (playL * 0.5 + endzoneL * 0.5), fieldW, 0.12, endzoneL, slateBlue, 0, { mode: MODE.SOLID });
    }
    for (const sx of [-fieldW * 0.5, fieldW * 0.5]) {
      builder.addLocalBox(LAYER.STONE, frame, sx, fieldY + 0.05, 0, 0.35, 0.06, fieldL + 0.35, ivory, 0, { mode: MODE.SOLID });
    }
    for (let i = 0; i <= 10; i++) {
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY + 0.05, -playL * 0.5 + i * bandL, fieldW, 0.06, i === 5 ? 0.34 : 0.22, ivory, 0, { mode: MODE.SOLID });
    }
    for (const s of [-1, 1]) {
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY + 0.05, s * (fieldL * 0.5), fieldW, 0.06, 0.32, ivory, 0, { mode: MODE.SOLID });
    }
    builder.addLocalCyl(LAYER.STONE, frame, 0, fieldY + 0.05, 0, 3.6, 3.6, 0.05, 14, slateBlue, { mode: MODE.SOLID });
    builder.addLocalCyl(LAYER.STONE, frame, 0, fieldY + 0.06, 0, 2.6, 2.6, 0.05, 14, 0xcab892, { mode: MODE.SOLID });

    for (const s of [-1, 1]) {
      const gz = s * (fieldL * 0.5);
      builder.addLocalCyl(LAYER.STONE, frame, 0, fieldY, gz + s * 1.4, 0.14, 0.16, 3.1, 7, goldPost, { mode: MODE.SOLID });
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY + 2.95, gz + s * 0.7, 0.20, 0.20, 1.5, goldPost, 0, { mode: MODE.SOLID });
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY + 3.0, gz, 5.7, 0.18, 0.18, goldPost, 0, { mode: MODE.SOLID });
      for (const ux of [-2.82, 2.82]) builder.addLocalCyl(LAYER.STONE, frame, ux, fieldY + 3.05, gz, 0.09, 0.10, 6.2, 7, goldPost, { mode: MODE.SOLID });
    }

    // 2. Walkable Stepped Sideline Grandstands (distance-adaptive anti-aliased seating + exact <= 0.44m colliders!)
    const standL = Math.min(fieldL * 1.04, frame.d * 0.72);
    const westW = Math.max(22.5, Math.min(28, frame.hw - apronW * 0.5 + 4.5));
    const eastW = Math.max(22.5, Math.min(28, frame.hw - apronW * 0.5 + 4.5));
    const standTopH = Math.min(14.5, Math.max(11.0, h.wallH * 0.74));

    const buildGrandstand = (side, depthW, lengthL, maxH, isWest) => {
      const innerX = side * (apronW * 0.5 + 1.0);
      const concourseW = 2.6, seatingW = depthW - concourseW;
      const stepCount = Math.max(26, Math.ceil(maxH / 0.44));
      const stepRise = maxH / stepCount, stepDepth = seatingW / stepCount;
      const concourseY = turfTopY + maxH, outerX = innerX + side * depthW;
      const outerSeatX = innerX + side * seatingW;

      const aisleZs = [];
      for (let a = -3; a <= 3; a++) aisleZs.push(a * (lengthL * 0.14));
      const aisleW = 2.4, portalGap = 2.8;
      const wallBounds = [-lengthL * 0.5];
      for (const az of aisleZs) wallBounds.push(az - portalGap * 0.5, az + portalGap * 0.5);
      wallBounds.push(lengthL * 0.5);

      // Granite & slate-blue front sideline kickwall with 7 open walkable entry portals
      for (let wIdx = 0; wIdx < wallBounds.length; wIdx += 2) {
        const z0 = wallBounds[wIdx], z1 = wallBounds[wIdx + 1], segL = z1 - z0;
        if (segL < 0.6) continue;
        const zm = (z0 + z1) * 0.5;
        builder.addLocalBox(LAYER.STONE, frame, innerX - side * 0.25, fieldY - 1.5, zm, 0.54, 2.38, segL, 0xc8c0b2);
        builder.addLocalBox(LAYER.STONE, frame, innerX - side * 0.25, fieldY + 0.58, zm, 0.58, 0.30, segL, slateBlue, 0, { mode: MODE.SOLID });
        builder.addLocalBox(LAYER.SANDSTONE, frame, innerX - side * 0.25, fieldY + 0.88, zm, 0.62, 0.20, segL, 0xe8dfc8);
        addLocalColliderBox(ctx, frame, innerX - side * 0.25, fieldY - 1.5, zm, 0.5, segL, fieldY + 1.05);
      }
      for (const az of aisleZs) {
        const px = innerX - side * 0.25, padH = stepRise * 0.5;
        builder.addLocalBox(LAYER.SANDSTONE, frame, px, turfTopY - 0.1, az, 0.85, padH + 0.1, aisleW, 0xd8cfc0);
        addLocalColliderBox(ctx, frame, px, fieldY - 1.0, az, 0.95, portalGap, turfTopY + padH);
      }

      // Emit exact anti-aliased distance-adaptive stepped seating ribbon (7 sandstone aisles + cedar benches)
      standsBuilder.addStandBowl({
        frame,
        toWorldUV: (u, y, v) => {
          const [wx, wz] = frame.toWorld(innerX + side * u, v);
          return [wx, turfTopY + y, wz];
        },
        dirToWorld: (du, dy, dv) => [du * side * frame.rx + dv * frame.fx, dy, du * side * frame.rz + dv * frame.fz],
        stepCount,
        stepRise,
        stepDepth,
        lengthL,
        aisleSpacing: lengthL * 0.14,
        aisleCountHalf: 3,
        aisleW,
        isEndzone: 0,
      });

      // Solid granite undercroft cheek walls (North & South ends) + smooth recessed shadow-caster wedge
      // (casts clean macro grandstand shadow onto field with zero 33-step shadow-map acne!)
      for (const endSign of [-1, 1]) {
        const ez = endSign * (lengthL * 0.5);
        const [xIn, zIn] = frame.toWorld(innerX, ez);
        const [xOut, zOut] = frame.toWorld(outerSeatX, ez);
        const nEnd = [endSign * frame.fx, 0, endSign * frame.fz];
        const uSpan = seatingW / 4.2, vHi = (concourseY - (fieldY - 2.0)) / 2.4, vLo = (turfTopY - (fieldY - 2.0)) / 2.4;
        addOrientedQuad(
          LAYER.STONE, MODE.MATTE,
          [xIn, fieldY - 2.0, zIn], [xOut, fieldY - 2.0, zOut], [xOut, concourseY, zOut], [xIn, turfTopY, zIn],
          [0, 0], [uSpan, 0], [uSpan, vHi], [0, vLo], nEnd, 0xd6cebf,
        );
      }
      {
        const slabOff = 0.28;
        const [xIn0, zIn0] = frame.toWorld(innerX, -lengthL * 0.5);
        const [xIn1, zIn1] = frame.toWorld(innerX, lengthL * 0.5);
        const [xOut0, zOut0] = frame.toWorld(outerSeatX, -lengthL * 0.5);
        const [xOut1, zOut1] = frame.toWorld(outerSeatX, lengthL * 0.5);
        const nUp = [-side * frame.rx * 0.45, 0.89, -side * frame.rz * 0.45];
        addOrientedQuad(
          LAYER.STONE, MODE.MATTE,
          [xIn0, turfTopY - slabOff, zIn0], [xIn1, turfTopY - slabOff, zIn1],
          [xOut1, concourseY - slabOff, zOut1], [xOut0, concourseY - slabOff, zOut0],
          [0, 0], [lengthL / 6, 0], [lengthL / 6, seatingW / 6], [0, seatingW / 6], nUp, 0x9c9486,
        );
      }

      // Exact walkable box colliders for all 33 rows (millimetre-identical to main & server/hunt/stadium.js!)
      for (let i = 0; i < stepCount; i++) {
        const tx = innerX + side * (i + 0.5) * stepDepth;
        const topY = turfTopY + (i + 1) * stepRise;
        addLocalColliderBox(ctx, frame, tx + side * 0.075, fieldY - 2.0, 0, stepDepth + 0.15, lengthL, topY);
      }

      // Upper granite concourse walkway + dressed-granite exterior amphitheater arcade buttresses
      // Visual inner edge meets outerSeatX cleanly (zero coplanar overlap onto final tread); collider stays identical.
      const concX = outerX - side * (concourseW * 0.5);
      builder.addLocalBox(LAYER.STONE, frame, concX + side * 0.04, fieldY - 2.2, 0, concourseW + 0.08, concourseY - (fieldY - 2.2), lengthL, 0xd8d0c2, 0, { tileW: 5.0, tileH: 3.0 });
      addLocalColliderBox(ctx, frame, concX, fieldY - 2.2, 0, concourseW + 0.25, lengthL, concourseY);

      for (let p = 0; p <= 10; p++) {
        const pz = -lengthL * 0.48 + (lengthL * 0.96) * (p / 10);
        builder.addLocalBox(LAYER.STONE, frame, outerX + side * 0.65, fieldY - 2.2, pz, 1.5, concourseY - (fieldY - 2.2) + 0.4, 1.35, 0xcac2b2);
      }
      if (!isWest) {
        builder.addLocalBox(LAYER.STONE, frame, outerX - side * 0.18, concourseY, 0, 0.40, 1.05, lengthL, 0xd6cebf);
        builder.addLocalBox(LAYER.WOOD, frame, outerX - side * 0.18, concourseY + 1.05, 0, 0.26, 0.18, lengthL, 0xe4d0b8);
        addLocalColliderBox(ctx, frame, outerX - side * 0.18, concourseY, 0, 0.44, lengthL, concourseY + 1.25);
      }

      // 3. Iconic 3-Tier West Press Box Pavilion (bright dressed sandstone spandrels + sleek arched parapet crest!)
      if (isWest) {
        const pbL = lengthL * 0.66, pbD = Math.min(10.5, depthW * 0.45);
        const pbX = outerX - pbD * 0.5 + 0.3, pbY0 = concourseY;
        const pbH = Math.max(10.2, Math.min(12.6, (h.top - pbY0) * 0.92)), pbTop = pbY0 + pbH;

        builder.addLocalBox(LAYER.SANDSTONE, frame, pbX, pbY0 - 0.4, 0, pbD, pbH + 0.4, pbL, 0xeee5d2, 0, { tileW: 5.5, tileH: 3.5 });
        for (let p = -3; p <= 3; p++) {
          builder.addLocalBox(LAYER.STONE, frame, pbX - pbD * 0.38, fieldY - 2.2, p * (pbL * 0.145), 1.9, (pbY0 - (fieldY - 2.2)) + 0.4, 1.9, 0xd4ccbe);
        }
        const faceX = pbX + pbD * 0.5 + 0.08;
        const tierBandH = pbH / 3.4;
        for (let t = 0; t < 3; t++) {
          const gy = pbY0 + 0.9 + t * (tierBandH * 1.05);
          builder.addLocalBox(LAYER.CIVIC_GLASS, frame, faceX, gy, 0, 0.22, tierBandH * 0.62, pbL - 1.6, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.5, tileH: tierBandH * 0.62 });
          // Bright dressed sandstone horizontal suite spandrel bands (matching real Mackay Stadium Press Box!)
          builder.addLocalBox(LAYER.SANDSTONE, frame, faceX + 0.14, gy + tierBandH * 0.62, 0, 0.42, tierBandH * 0.36, pbL + 0.5, 0xf2ead8);
        }
        for (let bIdx = -3; bIdx <= 3; bIdx++) {
          builder.addLocalBox(LAYER.SANDSTONE, frame, faceX + 0.14, pbY0, bIdx * (pbL * 0.155), 0.48, pbH + 0.2, 0.80, 0xeee5d2);
        }

        // Mackay's unmistakable gently arched central sandstone crest + subtle slate-blue accent & copper coping
        const crestL = pbL * 0.36, crestSegs = 14, crestMaxH = 2.5;
        for (let i = 0; i < crestSegs; i++) {
          const u = ((i + 0.5) / crestSegs) * 2 - 1;
          const archH = Math.max(0.45, crestMaxH * (1 - u * u * 0.86));
          builder.addLocalBox(LAYER.SANDSTONE, frame, faceX + 0.18, pbTop - 0.1, u * crestL * 0.5, 0.95, archH, (crestL / crestSegs) + 0.12, 0xf2ead8);
        }
        builder.addLocalBox(LAYER.STONE, frame, faceX + 0.36, pbTop - 0.38, 0, 0.26, 0.34, pbL + 0.6, slateBlue, 0, { mode: MODE.SOLID });
        builder.addLocalBox(LAYER.COPPER, frame, faceX + 0.34, pbTop - 0.04, 0, 0.34, 0.16, pbL + 0.8, 0xd8eee5, 0, { mode: MODE.METAL });

        // Walkable Press Box observation roof deck & stone safety parapets (exact colliders preserved!)
        const roofRailH = 1.05;
        builder.addLocalBox(LAYER.SANDSTONE, frame, pbX - pbD * 0.5 + 0.22, pbTop, 0, 0.42, roofRailH, pbL, 0xe8dfc8);
        builder.addLocalBox(LAYER.SANDSTONE, frame, pbX, pbTop, pbL * 0.5 - 0.22, pbD, roofRailH, 0.42, 0xe8dfc8);
        builder.addLocalBox(LAYER.SANDSTONE, frame, pbX + pbD * 0.5 - 0.22, pbTop, 0, 0.42, roofRailH, pbL, 0xe8dfc8);
        addLocalColliderBox(ctx, frame, pbX, pbY0 - 0.4, 0, pbD, pbL, pbTop);
        addLocalColliderBox(ctx, frame, pbX - pbD * 0.5 + 0.22, pbTop, 0, 0.45, pbL, pbTop + roofRailH);
        addLocalColliderBox(ctx, frame, pbX, pbTop, pbL * 0.5 - 0.22, pbD, 0.45, pbTop + roofRailH);
        addLocalColliderBox(ctx, frame, pbX + pbD * 0.5 - 0.22, pbTop, 0, 0.45, pbL, pbTop + roofRailH);

        for (const lz of [-pbL * 0.32, pbL * 0.32]) {
          builder.addLocalCyl(LAYER.COPPER, frame, pbX - pbD * 0.22, pbTop, lz, 0.20, 0.26, 4.8, 6, 0x5c6266, { mode: MODE.METAL });
          builder.addLocalBox(LAYER.WOOD, frame, pbX - pbD * 0.22 + 0.4, pbTop + 4.4, lz, 0.7, 1.6, 4.2, 0x423830);
          builder.addLocalBox(LAYER.WOOD, frame, pbX - pbD * 0.22 + 0.85, pbTop + 4.5, lz, 0.16, 1.35, 3.8, 0xffeec2, 0, { mode: MODE.GLOW });
        }

        // Exact reachable Press-Box roof stairwell + colliders
        const stairW = 3.0, stairLx = outerX - stairW * 0.5 - 0.1;
        const stairZEnd = -pbL * 0.5, stairRun = Math.max(17.5, lengthL * 0.5 - pbL * 0.5 - 2.2);
        const stairZStart = stairZEnd - stairRun;
        const pbSteps = Math.max(24, Math.ceil(pbH / 0.44));
        const pbStepRise = pbH / pbSteps, pbStepDepth = stairRun / pbSteps;
        const landD = 3.0, landZ = stairZStart - landD * 0.5;
        builder.addLocalBox(LAYER.STONE, frame, (concX + stairLx) * 0.5, fieldY - 2.0, landZ, Math.abs(concX - stairLx) + stairW, concourseY - (fieldY - 2.0), landD, 0xd8d0c2);
        addLocalColliderBox(ctx, frame, (concX + stairLx) * 0.5, fieldY - 2.0, landZ, Math.abs(concX - stairLx) + stairW + 0.4, landD + 0.3, concourseY);
        for (let i = 0; i < pbSteps; i++) {
          const sz = stairZStart + (i + 0.5) * pbStepDepth, sy = concourseY + (i + 1) * pbStepRise;
          const sBot = concourseY + Math.max(0, (i - 2) * pbStepRise) - 0.35;
          builder.addLocalBox(LAYER.STONE, frame, stairLx, sBot, sz, stairW, sy - sBot, pbStepDepth + 0.08, 0xdad2c4);
          addLocalColliderBox(ctx, frame, stairLx, fieldY - 2.0, sz + 0.075, stairW, pbStepDepth + 0.15, sy);
        }
        builder.addLocalBox(LAYER.STONE, frame, stairLx, fieldY - 2.0, (stairZStart + stairZEnd) * 0.5, 1.2, (concourseY + pbH * 0.48) - (fieldY - 2.0), 1.2, 0xd2cabd);
      }
    };

    buildGrandstand(-1, westW, standL, standTopH, true);
    buildGrandstand(1, eastW, standL, standTopH * 0.96, false);

    // 4. Walkable North & South Endzone Seating Bowls (distance-adaptive anti-aliased + exact colliders!)
    const ezW = apronW * 0.94, ezDepth = Math.max(11, Math.min(16, frame.hd - apronL * 0.5));
    const ezH = Math.min(5.8, standTopH * 0.44), ezSteps = Math.max(13, Math.ceil(ezH / 0.44));
    const ezStepRise = ezH / ezSteps, ezStepDepth = ezDepth / ezSteps;
    const ezAisles = [-ezW * 0.28, 0, ezW * 0.28], ezPortalGap = 2.6;
    for (const s of [-1, 1]) {
      const startZ = s * (apronL * 0.5 + 1.0);
      const endZ = startZ + s * ezDepth;
      const xBounds = [-ezW * 0.5];
      for (const ax of ezAisles) xBounds.push(ax - ezPortalGap * 0.5, ax + ezPortalGap * 0.5);
      xBounds.push(ezW * 0.5);
      for (let k = 0; k < xBounds.length; k += 2) {
        const x0 = xBounds[k], x1 = xBounds[k + 1];
        if (x1 - x0 < 0.6) continue;
        builder.addLocalBox(LAYER.STONE, frame, (x0 + x1) * 0.5, fieldY - 1.0, startZ - s * 0.25, x1 - x0, 2.05, 0.48, 0xc8c0b2);
        builder.addLocalBox(LAYER.STONE, frame, (x0 + x1) * 0.5, fieldY + 0.58, startZ - s * 0.25, x1 - x0, 0.30, 0.52, slateBlue, 0, { mode: MODE.SOLID });
        addLocalColliderBox(ctx, frame, (x0 + x1) * 0.5, fieldY - 1.0, startZ - s * 0.25, x1 - x0, 0.45, fieldY + 1.05);
      }
      for (const ax of ezAisles) {
        builder.addLocalBox(LAYER.SANDSTONE, frame, ax, turfTopY - 0.1, startZ - s * 0.25, 2.2, ezStepRise * 0.5 + 0.1, 0.85, 0xd8cfc0);
        addLocalColliderBox(ctx, frame, ax, fieldY - 1.0, startZ - s * 0.25, ezPortalGap, 0.95, turfTopY + ezStepRise * 0.5);
      }
      standsBuilder.addStandBowl({
        frame,
        toWorldUV: (u, y, v) => {
          const [wx, wz] = frame.toWorld(v, startZ + s * u);
          return [wx, turfTopY + y, wz];
        },
        dirToWorld: (du, dy, dv) => [du * s * frame.fx + dv * frame.rx, dy, du * s * frame.fz + dv * frame.rz],
        stepCount: ezSteps,
        stepRise: ezStepRise,
        stepDepth: ezStepDepth,
        lengthL: ezW,
        aisleSpacing: ezW * 0.28,
        aisleCountHalf: 1,
        aisleW: 2.2,
        isEndzone: 1,
      });
      // Solid endzone back wall (inner edge flush at endZ: zero coplanar overlap and zero gap), side cheeks & shadow slab
      builder.addLocalBox(LAYER.STONE, frame, 0, fieldY - 1.5, endZ + s * 0.425, ezW, (turfTopY + ezH) - (fieldY - 1.5), 0.85, 0xd4ccbe);
      for (const sideSign of [-1, 1]) {
        const sx = sideSign * (ezW * 0.5);
        const [xIn, zIn] = frame.toWorld(sx, startZ);
        const [xOut, zOut] = frame.toWorld(sx, endZ);
        const nSide = [sideSign * frame.rx, 0, sideSign * frame.rz];
        addOrientedQuad(
          LAYER.STONE, MODE.MATTE,
          [xIn, fieldY - 1.5, zIn], [xOut, fieldY - 1.5, zOut], [xOut, turfTopY + ezH, zOut], [xIn, turfTopY, zIn],
          [0, 0], [ezDepth / 4, 0], [ezDepth / 4, ezH / 2.2], [0, 0.5], nSide, 0xd6cebf,
        );
      }
      // Exact walkable endzone step colliders (millimetre-identical to main!)
      for (let i = 0; i < ezSteps; i++) {
        const tz = startZ + s * (i + 0.5) * ezStepDepth, topY = turfTopY + (i + 1) * ezStepRise;
        addLocalColliderBox(ctx, frame, 0, fieldY - 1.5, tz + s * 0.075, ezW, ezStepDepth + 0.15, topY);
      }
    }

    // 5. Iconic North Endzone Scoreboard Tower (twin stout stone columns + dark slate-navy cabinet + arched sandstone/copper crown!)
    const sbZ = -(apronL * 0.5 + ezDepth + 2.8), sbBaseY = fieldY - 1.5, sbCabY0 = fieldY + ezH + 5.8;
    const sbW = Math.min(22.5, fieldW * 0.58), sbH = 11.2, sbD = 2.4;
    for (const cx of [-sbW * 0.24, sbW * 0.24]) {
      builder.addLocalCyl(LAYER.SANDSTONE, frame, cx, sbBaseY, sbZ, 0.96, 1.08, sbCabY0 - sbBaseY + 1.0, 12, 0xe8dfd0);
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, sbCabY0 - 4.0, sbZ, sbW * 0.56, 3.4, 1.3, 0xdcd4c6);
    builder.addLocalBox(LAYER.STONE, frame, 0, sbCabY0, sbZ, sbW, sbH, sbD, slateBlue, 0, { mode: MODE.SOLID });
    // Arched sandstone-trimmed cabinet crown echoing Mackay Stadium's arched crest
    const sbCrestSegs = 8, sbCrestW = sbW * 0.64;
    for (let i = 0; i < sbCrestSegs; i++) {
      const u = ((i + 0.5) / sbCrestSegs) * 2 - 1;
      const ah = Math.max(0.65, 2.55 * (1 - u * u * 0.78));
      builder.addLocalBox(LAYER.STONE, frame, u * sbCrestW * 0.5, sbCabY0 + sbH, sbZ, (sbCrestW / sbCrestSegs) + 0.14, ah, sbD * 0.88, slateBlue, 0, { mode: MODE.SOLID });
      builder.addLocalBox(LAYER.SANDSTONE, frame, u * sbCrestW * 0.5, sbCabY0 + sbH + ah, sbZ, (sbCrestW / sbCrestSegs) + 0.18, 0.24, sbD * 0.96, 0xeee5d2);
    }
    builder.addLocalBox(LAYER.STONE, frame, 0, sbCabY0 + 1.2, sbZ + sbD * 0.5 + 0.08, sbW * 0.86, sbH * 0.54, 0.14, 0x2c6ca8, 0, { mode: MODE.GLOW });
    builder.addLocalBox(LAYER.STONE, frame, 0, sbCabY0 + sbH * 0.72, sbZ + sbD * 0.5 + 0.08, sbW * 0.72, 1.5, 0.14, 0xffb848, 0, { mode: MODE.GLOW });
    addLocalColliderBox(ctx, frame, 0, sbBaseY, sbZ, sbW * 0.65, 3.2, sbCabY0 + sbH);

    // 6. Four Dark-Bronze Stadium Floodlight Towers
    const lightH = Math.max(32, standTopH + 18);
    for (const [lx, lz] of [
      [-apronW * 0.5 - westW - 2.0, -standL * 0.52],
      [-apronW * 0.5 - westW - 2.0, standL * 0.52],
      [apronW * 0.5 + eastW + 2.0, -standL * 0.42],
      [apronW * 0.5 + eastW + 2.0, standL * 0.42],
    ]) {
      const [wx, wz] = frame.toWorld(lx, lz);
      const gy = groundY(ctx, wx, wz, fieldY), topY = fieldY + lightH;
      builder.addLocalBox(LAYER.STONE, frame, lx, gy - 0.5, lz, 2.1, 3.2, 2.1, 0xd6cebf);
      builder.addLocalCyl(LAYER.COPPER, frame, lx, gy + 2.5, lz, 0.28, 0.58, topY - gy - 2.5, 7, 0x5c5750, { mode: MODE.METAL });
      const rotToField = lx < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      builder.addLocalBox(LAYER.WOOD, frame, lx, topY - 1.4, lz, 6.2, 2.8, 0.9, 0x423a34, rotToField);
      builder.addLocalBox(LAYER.WOOD, frame, lx - Math.sign(lx) * 0.52, topY - 1.1, lz, 5.6, 2.2, 0.18, 0xfff0c8, rotToField, { mode: MODE.GLOW });
    }

    const group = new THREE.Group();
    group.name = 'landmark:mackay-stadium';
    const shellMesh = builder.buildMesh(archMat);
    const standsMesh = buildStadiumStandsMesh(standsBuilder, stadiumStandsMat);
    if (shellMesh) group.add(shellMesh);
    if (standsMesh) group.add(standsMesh);
    group.userData.stats = {
      drawCalls: (shellMesh ? 1 : 0) + (standsMesh ? 1 : 0),
      triangles: builder.triangleCount + standsBuilder.triangleCount,
    };
    return group;
  });

  // --------------------------------------------------------------------------
  // 8. LAWLOR EVENTS CENTER — Monumental Circular Sierra Sandstone & Cedar-Ribbed
  //    Rotunda Arena + Low Oxidized-Copper Crown + Twin Grand Granite Staircases!
  // --------------------------------------------------------------------------
  const realmLawlor = wrapLandmark(LAWLOR_EVENTS_CENTER, (ctx) => {
    const b = resolveBuilding(ctx, LAWLOR_EVENTS_CENTER);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:lawlor-events-center');
    builder.setBuilding(CLASS.academic, 0.62);
    const frame = analyzeFootprint(b.fp, [0.75, 0.66]);
    const h = buildingHeights(b, { wallH: 20.0, roofH: 3.0 });

    const concourseY = h.base + Math.max(4.6, h.wallH * 0.30);
    const drumTopY = h.eave;
    const crownTopY = Math.max(h.top, drumTopY + 2.6);
    const inset = Math.min(3.4, Math.min(frame.w, frame.d) * 0.085);

    // 1. Deeply recessed Sierra granite colonnade & glowing cedar-mullioned lower concourse
    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, inset - 0.45), h.foundationY, h.base + 1.0, {
      tileW: 3.8, tileH: 2.2, hex: 0xe0d8cc, aoBot: 0.68, aoTop: 0.96,
    });
    builder.addRingWalls(LAYER.CIVIC_GLASS, offsetRing(frame.ring, inset), h.base + 1.0, concourseY + 0.4, {
      mode: MODE.GLASS, tileW: 5.0, tileH: 3.8, hex: 0xffffff,
    });
    const pierRing = offsetRing(frame.ring, inset * 0.42);
    let accum = 0;
    for (let i = 0; i < pierRing.length; i++) {
      const a = pierRing[i], c = pierRing[(i + 1) % pierRing.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz), rotY = Math.atan2(-dz, dx);
      let d = i === 0 ? 0.5 : 6.4 - (accum % 6.4);
      while (d < len) {
        const t = d / len;
        builder.addBox(LAYER.STONE, a[0] + dx * t, h.foundationY, a[1] + dz * t, 1.45, (concourseY - h.foundationY) + 0.55, 1.70, 0xd8d0c2, rotY);
        d += 6.4;
      }
      accum += len;
    }

    // 2. Massive cantilevered warm fluted Sierra Sandstone Drum + monolithic sandstone architectural ribs!
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.18), concourseY, concourseY + 0.85, { hex: 0xded5c2 });
    builder.addRingWalls(LAYER.SANDSTONE, frame.ring, concourseY + 0.85, drumTopY - 0.55, {
      tileW: 6.5, tileH: 3.8, hex: 0xeee5d4, aoBot: 0.82, aoTop: 0.96,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.28), drumTopY - 0.55, drumTopY + 0.25, { hex: 0xf4ecdc });
    builder.addRingWalls(LAYER.COPPER, offsetRing(frame.ring, -0.32), drumTopY + 0.05, drumTopY + 0.34, {
      mode: MODE.METAL, hex: 0xd0e6dc, capTop: true, capLayer: LAYER.SLATE, capHex: 0x566064, capTile: 6.0,
    });

    // Fluted pale Sierra sandstone precast vertical drum ribs (monolithic arena relief, NOT dark brown barrel staves!)
    let ribAccum = 0;
    for (const edge of frame.edges) {
      let d = 4.2 - (ribAccum % 4.2);
      while (d <= edge.len) {
        const u = -edge.len * 0.5 + d;
        const rx = edge.mx + edge.tx * u + edge.nx * 0.14, rz = edge.mz + edge.tz * u + edge.nz * 0.14;
        builder.addBox(LAYER.SANDSTONE, rx, concourseY + 0.85, rz, 0.30, drumTopY - concourseY - 1.35, 0.28, 0xd8ceba, edge.rotY);
        d += 4.2;
      }
      ribAccum += edge.len;
    }

    // 3. Low-profile stepped verdigris-copper & sandstone Arena Crown (NO pitched house roof!)
    const crownInset = Math.min(11.5, Math.min(frame.w, frame.d) * 0.24);
    builder.addTaperedRoof(LAYER.COPPER, frame.ring, drumTopY + 0.2, crownTopY, {
      roofMode: MODE.METAL, soffitLayer: null, insetBottom: 1.5, insetTop: crownInset, roofHex: 0xcce2d8, capLayer: LAYER.SLATE, capMode: MODE.MATTE, capHex: 0x566064,
    });
    builder.addLocalBox(LAYER.COPPER, frame, 0, crownTopY - 0.04, 0, frame.w * 0.26, 1.05, frame.d * 0.18, 0x7a968c, 0, { mode: MODE.METAL });

    // 4. Twin Grand Sierra Granite Approach Staircases, Entry Marquee, Stepped Handrails & Flagpoles (exact colliders!)
    const plazaW = Math.min(34, frame.w * 0.44), deckY = h.base + 2.6, deckZ = frame.hd + 2.8;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, deckZ - 1.2, plazaW, deckY - h.foundationY, 5.2, 0xdcd4c6);
    builder.addLocalBox(LAYER.WOOD, frame, 0, concourseY - 0.40, frame.hd + 0.6, plazaW * 0.62, 0.34, 3.8, 0xe2cfb8);
    builder.addLocalBox(LAYER.COPPER, frame, 0, concourseY - 0.06, frame.hd + 0.6, plazaW * 0.64, 0.28, 4.0, 0xd8eee5, 0, { mode: MODE.METAL });

    const [sx, sz] = frame.toWorld(0, deckZ + 5.2);
    const stairBotY = Math.min(h.base - 0.5, groundY(ctx, sx, sz, h.base));
    const stairW = plazaW * 0.36;
    for (const side of [-1, 1]) {
      const lx = side * (plazaW * 0.26);
      builder.addLocalStairs(LAYER.STONE, frame, lx, stairBotY - 0.3, deckY, deckZ + 1.4, stairW, 6.2, 10, 0xd8d0c2, 1, ctx, true);
      builder.addLocalBox(LAYER.STONE, frame, lx + side * (stairW * 0.5 + 0.38), stairBotY - 0.4, deckZ + 4.4, 0.72, (deckY - stairBotY) * 0.72 + 0.8, 6.6, 0xcac2b2);
      for (let r = 0; r < 4; r++) {
        const t = (r + 0.5) / 4;
        builder.addLocalCyl(LAYER.COPPER, frame, lx, deckY - (deckY - stairBotY) * t, deckZ + 1.5 + 6.0 * t, 0.05, 0.05, 1.05, 6, 0x7c7468, { mode: MODE.METAL });
      }
    }
    builder.addLocalBox(LAYER.STONE, frame, 0, stairBotY - 0.3, deckZ + 4.2, plazaW * 0.14, deckY - stairBotY + 0.2, 5.8, 0xcac2b2);
    for (const fx of [-4.2, 0, 4.2]) {
      builder.addLocalCyl(LAYER.COPPER, frame, fx, deckY, deckZ + 0.4, 0.07, 0.12, 10.5, 6, 0x8e7c5c, { mode: MODE.METAL });
    }
    addLocalColliderBox(ctx, frame, 0, h.foundationY, deckZ - 1.2, plazaW, 5.2, deckY);

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 9. FLEISCHMANN PLANETARIUM — 1963 NRHP Hyperbolic Paraboloid Saddle Observatory!
  //    Luminous pale dressed-sandstone thin-shell saddle + 24 bronze curtain-wall mullions!
  // --------------------------------------------------------------------------
  const realmPlanetarium = wrapLandmark(FLEISCHMANN_PLANETARIUM, (ctx) => {
    const b = resolveBuilding(ctx, FLEISCHMANN_PLANETARIUM);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:fleischmann-planetarium');
    builder.setBuilding(CLASS.academic, 0.71);
    const frame = analyzeFootprint(b.fp, [-0.22, 0.97]);
    const h = buildingHeights(b, { wallH: 10.5, roofH: 3.0 });

    const rz = Math.max(15.5, frame.hd * 1.04);
    const rx = Math.max(12.2, Math.min(frame.hw * 0.85, rz * 0.80));
    const [midWx, midWz] = frame.toWorld(0, 0);
    const yBase = Math.max(h.base, groundY(ctx, midWx, midWz, h.base));
    const yPeak = Math.max(h.top + 1.2, yBase + 13.5);
    const yFlank = yBase + Math.max(2.4, (yPeak - yBase) * 0.20);
    const yWaist = (yPeak + yFlank) * 0.54;
    const prowRise = yPeak - yWaist, flankDrop = yWaist - yFlank;
    const heightAt = (u, v) => yWaist + prowRise * (v * v) - flankDrop * (u * u);

    builder.addRingWalls(LAYER.STONE, frame.ring, h.foundationY - 1.0, yBase + 0.40, {
      tileW: 3.8, tileH: 2.0, hex: 0xe0d8cc, capTop: true, capLayer: LAYER.STONE, capHex: 0xc2b9a8,
    });
    // Luminous pale Sierra sandstone hyperbolic-paraboloid saddle roof (matching Hellmann's iconic pale concrete shell!)
    const shellG = buildHyparShell(frame, rx, rz, yWaist, prowRise, flankDrop, 0.52, 40, 12);
    builder.addGeometry(LAYER.SANDSTONE, MODE.MATTE, shellG, 0xf5eedc, { tile: 6.5, grad: { y0: yFlank, y1: yPeak, lo: 0.92, hi: 1.05 } });
    shellG.dispose();

    const glassRx = rx * 0.84, glassRz = rz * 0.84;
    const curtainG = buildHyparCurtain(frame, rx, rz, glassRx, glassRz, yBase + 0.42, heightAt, 36);
    builder.addGeometry(LAYER.CIVIC_GLASS, MODE.GLASS, curtainG, 0xffffff, { tile: 3.8 });
    curtainG.dispose();

    // 24 crisp dark-bronze vertical mullions & horizontal transoms rising cleanly to the curved shell soffit!
    const mullionCount = 24;
    for (let i = 0; i < mullionCount; i++) {
      const a = -(i / mullionCount) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const lx = ca * (glassRx + 0.08), lz = sa * (glassRz + 0.08);
      const u = (glassRx / rx) * ca, v = (glassRz / rz) * sa;
      const yTop = Math.max(yBase + 0.8, heightAt(u, v) - 0.55);
      const mh = yTop - (yBase + 0.42);
      if (mh < 0.4) continue;
      const localRotY = -a + Math.PI * 0.5;
      builder.addLocalBox(LAYER.WOOD, frame, lx, yBase + 0.42, lz, 0.16, mh, 0.32, 0x5c4636, localRotY, { mode: MODE.METAL });
      const aNext = -((i + 1) / mullionCount) * Math.PI * 2;
      const nx = Math.cos(aNext) * (glassRx + 0.06), nz = Math.sin(aNext) * (glassRz + 0.06);
      const yTopMin = Math.min(yTop, heightAt((glassRx / rx) * Math.cos(aNext), (glassRz / rz) * Math.sin(aNext)) - 0.60);
      const span = Math.hypot(nx - lx, nz - lz);
      const mx = (lx + nx) * 0.5, mz = (lz + nz) * 0.5;
      const segRot = Math.atan2(-(nz - lz), nx - lx);
      for (let ty = yBase + 2.4; ty < yTopMin - 0.5; ty += 2.2) {
        builder.addLocalBox(LAYER.WOOD, frame, mx, ty, mz, span + 0.05, 0.11, 0.22, 0x5c4636, segRot, { mode: MODE.METAL });
      }
    }

    for (const side of [-1, 1]) {
      const cx = side * (glassRx * 0.95);
      const wallH = Math.max(1.8, yFlank - yBase + 0.5);
      builder.addLocalBox(LAYER.STONE, frame, cx, h.foundationY - 0.5, 0, 2.3, (yBase + wallH) - (h.foundationY - 0.5), glassRz * 0.36, 0xd8d0c2);
    }
    const coreR = Math.min(glassRx, glassRz) * 0.48;
    builder.addLocalCyl(LAYER.SANDSTONE, frame, 0, yBase + 0.45, 0, coreR, coreR, Math.max(3.2, (yWaist - 1.65) - (yBase + 0.45)), 18, 0xddd4c2);
    const [kx, kz] = frame.toWorld(0, rz + 3.8);
    builder.addLocalBox(LAYER.STONE, frame, 0, groundY(ctx, kx, kz, yBase) - 0.3, rz + 3.4, rx * 0.85, 0.78, 1.05, 0xd6cebf);

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 10. PENNINGTON STUDENT ACHIEVEMENT CENTER — Brick & Mullioned Curtain-Wall Wings,
  //     2-Column Flat Cantilevered Canopy, Glazed Stair Lantern Tower & Amphitheater Steps!
  // --------------------------------------------------------------------------
  const realmPSAC = wrapLandmark(PENNINGTON_SAC, (ctx) => {
    const b = resolveBuilding(ctx, PENNINGTON_SAC);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:pennington-sac');
    builder.setBuilding(CLASS.academic, 0.77);
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const h = buildingHeights(b, { wallH: 17.0, roofH: 3.4 });

    const eastEdges = frame.edges
      .filter((e) => (e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 6.0)
      .map((e) => {
        const la = frame.toLocal(e.a[0], e.a[1]), lb = frame.toLocal(e.b[0], e.b[1]);
        return { minX: Math.min(la[0], lb[0]), maxX: Math.max(la[0], lb[0]), midX: (la[0] + lb[0]) * 0.5, lz: (la[1] + lb[1]) * 0.5 };
      })
      .sort((a, c) => c.lz - a.lz);
    const primaryEast = eastEdges[0] || { minX: -frame.hw, maxX: frame.hw, midX: 0, lz: frame.hd };
    const recessedEast = eastEdges[1] || null;
    const [entWx, entWz] = frame.toWorld(primaryEast.midX, primaryEast.lz + 3.0);
    const plazaY = Math.max(h.base, groundY(ctx, entWx, entWz, h.base));
    const mainRoofY = h.eave, visH = Math.max(13.0, mainRoofY - plazaY);
    const f1H = visH * 0.34, f2H = visH * 0.33;

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.18), h.foundationY, plazaY + 1.3, {
      tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0,
    });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, plazaY + 1.3, mainRoofY - 0.65, {
      tileW: 5.6, tileH: visH / 3, hex: 0xf4e4da, holes: b.holes,
    });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.60), mainRoofY - 0.65, mainRoofY - 0.20, { hex: 0xe8dfc8 });
    builder.addRingWalls(LAYER.COPPER, offsetRing(frame.ring, -0.72), mainRoofY - 0.20, mainRoofY + 0.28, {
      mode: MODE.METAL, hex: 0xd8eee5, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60, holes: b.holes,
    });

    const peSpan = primaryEast.maxX - primaryEast.minX, peZ = primaryEast.lz;
    const rWingW = Math.min(20, peSpan * 0.44), rWingX = primaryEast.maxX - rWingW * 0.5 - 1.2;
    const rRoofD = Math.min(24, frame.d * 0.48), rRoofZ = peZ - rRoofD * 0.5;
    builder.addHippedRoof(LAYER.COPPER, frame, rWingX, mainRoofY + 0.24, rRoofZ, rWingW, rRoofD, 3.2, {
      roofMode: MODE.METAL, overhang: 0.65, roofHex: 0xcce2d8, flatTopFrac: 0.18,
    });
    // Right Wing glazed bay + crisp horizontal sandstone spandrel bands
    const rGlassW = rWingW * 0.74;
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, rWingX, plazaY + 1.2, peZ + 0.12, rGlassW, visH - 3.0, 0.24, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.4, tileH: 3.8 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, rWingX, plazaY + f1H + 0.4, peZ + 0.20, rGlassW + 0.5, 0.72, 0.36, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, rWingX, plazaY + f1H + f2H + 0.3, peZ + 0.20, rGlassW + 0.5, 0.85, 0.36, 0xeee5d2);

    // Central cantilevered flat copper-and-sandstone canopy on twin tall stone/timber columns
    const atriumW = Math.min(18, peSpan * 0.36), atriumX = primaryEast.minX + atriumW * 0.5 + 1.5;
    const canopyY = plazaY + visH * 0.56, canopyD = 7.4, canopyZ = peZ + canopyD * 0.46;
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, atriumX, plazaY + 0.4, peZ + 0.10, atriumW * 0.86, visH * 0.72, 0.26, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.5, tileH: 3.8 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, atriumX, canopyY - 0.16, canopyZ, atriumW + 2.4, 0.44, canopyD, 0xeee5d2);
    builder.addLocalBox(LAYER.COPPER, frame, atriumX, canopyY + 0.28, canopyZ, atriumW + 2.6, 0.36, canopyD + 0.2, 0xd4ece2, 0, { mode: MODE.METAL });
    for (const sx of [-atriumW * 0.26, atriumW * 0.26]) {
      builder.addLocalBox(LAYER.STONE, frame, atriumX + sx, plazaY - 0.6, canopyZ + canopyD * 0.36, 0.92, 1.6, 0.92, 0xdcd4c6);
      builder.addLocalCyl(LAYER.SANDSTONE, frame, atriumX + sx, plazaY + 1.0, canopyZ + canopyD * 0.36, 0.36, 0.38, (canopyY - plazaY) - 1.0, 12, 0xeee5d2);
    }

    if (recessedEast) {
      const lwGlassW = Math.min(18, (recessedEast.maxX - recessedEast.minX) * 0.76);
      const lwGlassH = Math.max(7.5, mainRoofY - plazaY - 2.6);
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, recessedEast.midX, plazaY + 1.4, recessedEast.lz + 0.12, lwGlassW, lwGlassH, 0.26, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.5, tileH: 3.8 });
      builder.addLocalBox(LAYER.SANDSTONE, frame, recessedEast.midX, plazaY + 1.2 + lwGlassH * 0.5, recessedEast.lz + 0.22, lwGlassW + 0.8, 0.70, 0.44, 0xeee5d2);
      builder.addLocalBox(LAYER.SANDSTONE, frame, recessedEast.midX, mainRoofY - 0.56, recessedEast.lz + 0.85, lwGlassW + 1.6, 0.48, 2.2, 0xeee5d2);
    }

    // Iconic 3.5-story modern brick & wraparound glazed stair lantern tower + flat cantilevered overhang (NO cottage hip roof!)
    const lW = 10.2, lD = 9.5, lX = primaryEast.minX + 3.5, lZ = peZ - lD * 0.55;
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, lX, mainRoofY - 0.4, lZ, lW, 4.3, lD, 0xf2e2d8, 0, { tileW: 5.0, tileH: 3.8 });
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, lX, mainRoofY + 0.55, lZ + lD * 0.5 + 0.08, lW * 0.82, 2.6, 0.18, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.0, tileH: 2.6 });
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, lX - lW * 0.5 - 0.08, mainRoofY + 0.55, lZ, 0.18, 2.6, lD * 0.82, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.0, tileH: 2.6 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, lX, mainRoofY + 3.85, lZ, lW + 2.2, 0.30, lD + 2.2, 0xeee5d2);
    builder.addLocalBox(LAYER.COPPER, frame, lX, mainRoofY + 4.15, lZ, lW + 2.4, 0.24, lD + 2.4, 0xd4ece2, 0, { mode: MODE.METAL });

    // Terraced Sierra granite amphitheater social steps & brick planters (exact walkable colliders preserved!)
    const stairW = Math.min(peSpan * 0.94, 46), stairZ = peZ + 2.6;
    const [sx, sz] = frame.toWorld(primaryEast.midX, stairZ + 4.8);
    const lawnY = Math.min(plazaY - 0.8, groundY(ctx, sx, sz, plazaY - 1.5)), terraceTopY = plazaY + 1.15;
    builder.addLocalStairs(LAYER.STONE, frame, primaryEast.midX, lawnY - 0.3, terraceTopY, stairZ, stairW, 5.2, 5, 0xd8d0c2, 1, ctx, true);
    for (const frac of [-0.36, -0.08, 0.20, 0.44]) {
      const px = primaryEast.midX + frac * stairW, pz = stairZ + 3.2;
      builder.addLocalBox(LAYER.BRICK_PLAIN, frame, px, lawnY - 0.3, pz, 3.8, (terraceTopY - lawnY) * 0.72 + 0.72, 2.7, 0xf2e2d8);
      builder.addLocalBox(LAYER.SANDSTONE, frame, px, lawnY + (terraceTopY - lawnY) * 0.72 + 0.40, pz, 4.1, 0.22, 3.0, 0xeee5d2);
      addLocalColliderBox(ctx, frame, px, lawnY, pz, 3.9, 2.8, terraceTopY + 0.5);
    }

    return builder.buildMesh(archMat);
  });

  // --------------------------------------------------------------------------
  // 11. E. L. WIEGAND FITNESS CENTER — Curved Red-Brick Facade, Pale Sandstone-Trimmed
  //     Canopy, Double-Height Mullioned Bays & Central Projecting Roof Box Overhang!
  // --------------------------------------------------------------------------
  const realmWiegand = wrapLandmark(WIEGAND_FITNESS, (ctx) => {
    const b = resolveBuilding(ctx, WIEGAND_FITNESS);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:wiegand-fitness');
    builder.setBuilding(CLASS.academic, 0.84);
    const frame = analyzeFootprint(b.fp, [0.77, -0.64]);
    const h = buildingHeights(b, { wallH: 24.5, roofH: 1.5 });

    const frontEdges = frame.edges.filter((e) => (e.nx * frame.fx + e.nz * frame.fz) > 0.42 && e.len > 3.5);
    const centerEdge = frontEdges.reduce((best, e) => (!best || Math.abs(frame.toLocal(e.mx, e.mz)[0]) < Math.abs(frame.toLocal(best.mx, best.mz)[0]) ? e : best), null);
    let plazaY = h.base;
    if (centerEdge) plazaY = Math.max(h.base, groundY(ctx, centerEdge.mx + centerEdge.nx * 3.5, centerEdge.mz + centerEdge.nz * 3.5, h.base));
    const roofY = h.eave, canopyY = plazaY + 4.35, upperWinY0 = canopyY + 1.35, upperWinH = Math.max(7.2, roofY - upperWinY0 - 1.9);

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.18), h.foundationY, plazaY + 1.1, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, plazaY + 1.1, roofY - 0.72, { tileW: 5.8, tileH: 4.0, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.26), roofY - 0.72, roofY + 0.35, {
      hex: 0xeee5d2, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60,
    });
    // Clean flat modern rooftop mechanical enclosure (honoring real flat roof — no half-timber cottage hip!)
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, roofY + 0.25, -frame.hd * 0.12, frame.w * 0.34, 1.9, frame.d * 0.28, 0xd8d0c0, 0, { tileW: 5.0, tileH: 2.0 });
    builder.addLocalBox(LAYER.COPPER, frame, 0, roofY + 2.15, -frame.hd * 0.12, frame.w * 0.35, 0.22, frame.d * 0.29, 0xb8d4c8, 0, { mode: MODE.METAL });

    // Curved NE pale sandstone-and-copper canopy + ground-floor storefront + signature double-height training hall windows!
    for (const edge of frontEdges) {
      const cx = edge.mx + edge.nx * 1.75, cz = edge.mz + edge.nz * 1.75;
      builder.addBox(LAYER.SANDSTONE, cx, canopyY, cz, edge.len + 0.4, 0.38, 3.5, 0xf2ead8, edge.rotY);
      builder.addBox(LAYER.COPPER, cx, canopyY + 0.38, cz, edge.len + 0.5, 0.20, 3.6, 0xd4ece2, edge.rotY, { mode: MODE.METAL });
      const colCount = Math.max(1, Math.round(edge.len / 6.5));
      for (let i = 0; i < colCount; i++) {
        const u = -edge.len * 0.5 + ((i + 0.5) / colCount) * edge.len;
        const px = edge.mx + edge.tx * u + edge.nx * 3.05, pz = edge.mz + edge.tz * u + edge.nz * 3.05;
        const gy = groundY(ctx, px, pz, plazaY);
        builder.addCyl(LAYER.SANDSTONE, px, gy - 0.3, pz, 0.22, 0.24, Math.max(1.2, canopyY - gy + 0.35), 8, 0xeee5d2);
      }
      // Ground-floor continuous storefront glazing under the curved canopy
      builder.addBox(LAYER.CIVIC_GLASS, edge.mx + edge.nx * 0.12, plazaY + 0.6, edge.mz + edge.nz * 0.12, Math.max(2.0, edge.len - 1.4), Math.max(2.6, canopyY - plazaY - 0.8), 0.20, 0xffffff, edge.rotY, { mode: MODE.GLASS, tileW: 4.2, tileH: 3.4 });
      const bayCount = Math.max(1, Math.floor((edge.len - 2.0) / 6.4));
      const bayStep = (edge.len - 2.0) / bayCount;
      for (let i = 0; i < bayCount; i++) {
        const u = -edge.len * 0.5 + 1.0 + (i + 0.5) * bayStep;
        const bayW = Math.min(4.6, bayStep * 0.68);
        const bx = edge.mx + edge.tx * u + edge.nx * 0.12, bz = edge.mz + edge.tz * u + edge.nz * 0.12;
        builder.addBox(LAYER.CIVIC_GLASS, bx, upperWinY0, bz, bayW, upperWinH, 0.22, 0xffffff, edge.rotY, { mode: MODE.GLASS, tileW: 4.4, tileH: 4.0 });
        builder.addBox(LAYER.SANDSTONE, bx, upperWinY0 - 0.20, bz, bayW + 0.36, 0.22, 0.30, 0xeee5d2, edge.rotY);
        builder.addBox(LAYER.SANDSTONE, bx, upperWinY0 + upperWinH, bz, bayW + 0.36, 0.24, 0.30, 0xeee5d2, edge.rotY);
      }
    }
    if (centerEdge) {
      const ex = centerEdge.mx, ez = centerEdge.mz, rotY = centerEdge.rotY;
      builder.addBox(LAYER.CIVIC_GLASS, ex + centerEdge.nx * 0.18, plazaY + 0.3, ez + centerEdge.nz * 0.18, 7.6, roofY - plazaY - 0.8, 0.35, 0xffffff, rotY, { mode: MODE.GLASS, tileW: 3.8, tileH: 4.0 });
      // Unmistakable pale sandstone cantilevered central roof box overhang + stepped entry marquee!
      builder.addBox(LAYER.SANDSTONE, ex + centerEdge.nx * 2.8, roofY - 1.15, ez + centerEdge.nz * 2.8, 11.8, 1.90, 6.4, 0xf4ecdc, rotY);
      builder.addBox(LAYER.COPPER, ex + centerEdge.nx * 2.8, roofY + 0.75, ez + centerEdge.nz * 2.8, 12.2, 0.30, 6.8, 0xd4ece2, rotY, { mode: MODE.METAL });
      builder.addBox(LAYER.SANDSTONE, ex + centerEdge.nx * 2.3, canopyY - 0.15, ez + centerEdge.nz * 2.3, 14.0, 1.48, 4.5, 0xf2ead8, rotY);
      const localMid = frame.toLocal(ex, ez);
      const plGnd = groundY(ctx, ex + centerEdge.nx * 6.5, ez + centerEdge.nz * 6.5, plazaY);
      builder.addLocalStairs(LAYER.STONE, frame, localMid[0], Math.min(plazaY - 0.8, plGnd) - 0.2, plazaY + 0.45, localMid[1] + 4.8, 8.2, 3.6, 5, 0xd8d0c2, 1, ctx, true);
      addLocalColliderBox(ctx, frame, localMid[0], plazaY - 1.0, localMid[1] + 3.2, 16, 4.2, plazaY + 0.5);
    }

    return builder.buildMesh(archMat);
  });

  return [
    realmMorrill,
    realmQuad,
    realmMackayMines,
    realmLake,
    realmKC,
    realmUnion,
    realmStadium,
    realmLawlor,
    realmPlanetarium,
    realmPSAC,
    realmWiegand,
  ];
}
