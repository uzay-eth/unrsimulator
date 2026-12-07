// Hand-crafted Direction C ("Sierra Timber & Stone") builders for landmarks 12..21:
// All 9 Historic Halls (Lincoln, Manzanita, Mackay Science, Frandsen Humanities,
// Palmer Engineering, Clark Administration, Jones Center, Thompson Building,
// Virginia Street Gym) + Church Fine Arts (Neutra stepped wings, 23.4 m flat-top
// Redfield stagehouse tower & 3-tier Harrah glass atrium).
// Each builds into 1 single draw call via RealmP2Builder + shared archMat while
// honoring real lidar eave/ridge heights, authentic silhouettes, porticos, cupolas,
// dormers, and exact existing walkable stairs/colliders.

import * as THREE from 'three';
import {
  analyzeFootprint,
  buildingHeights,
  resolveBuilding,
  groundY,
  offsetRing,
  addLocalColliderBox,
} from '../../landmarks/lib.js';
import { HISTORIC_HALLS } from '../../landmarks/historic-halls.js';
import { CHURCH_FINE_ARTS } from '../../landmarks/church-fine-arts.js';
import { CLASS } from '../../world/buildings.js';
import { RealmP2Builder } from './mesh.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';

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

function clampRingLocalZ(frame, maxLz) {
  return frame.localRing.map(([lx, lz]) => frame.toWorld(lx, Math.min(lz, maxLz)));
}

/**
 * Classical dressed-sandstone column (Attic base, tapered shaft, Ionic volute or Tuscan capital).
 */
function addSierraClassicalColumn(builder, frame, lx, y0, lz, h, rBot, ionic = true) {
  const rTop = rBot * 0.85;
  builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0, lz, rBot * 2.55, 0.34, rBot * 2.55, 0xebe1cc);
  builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, y0 + 0.34, lz, rBot * 1.08, rBot * 1.16, 0.22, 12, 0xeee5d2);
  builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, y0 + 0.56, lz, rTop, rBot, Math.max(1.2, h - 1.08), 12, 0xf0e7d4);
  if (ionic) {
    builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0 + h - 0.52, lz, rBot * 2.75, 0.28, rBot * 2.05, 0xf4ecdc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0 + h - 0.24, lz, rBot * 2.48, 0.24, rBot * 2.48, 0xeee5d2);
  } else {
    builder.addLocalCyl(LAYER.SANDSTONE, frame, lx, y0 + h - 0.52, lz, rBot * 1.24, rTop, 0.28, 12, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, lx, y0 + h - 0.24, lz, rBot * 2.52, 0.24, rBot * 2.52, 0xf2ead8);
  }
}

function addGabledWingRoof(builder, wallLayer, roofLayer, roofMode, frame, lx, y0, lz, w, d, roofH, ridgeAlong, wallHex = 0xf2e2d8, roofHex = 0xeef2f3) {
  const localRot = ridgeAlong === 'x' ? Math.PI * 0.5 : 0;
  const L = ridgeAlong === 'z' ? d : w;
  const S = ridgeAlong === 'z' ? w : d;
  builder.addLocalGable(wallLayer, roofLayer, frame, lx, y0, lz, S + 0.4, roofH, L + 0.5, wallHex, roofHex, localRot, roofMode);
}

/**
 * Stepped historic red-brick pedimented dormer with sandstone coping & paired glazed openings
 * (signature feature of UNR's 1896 sister halls: Lincoln Hall & Manzanita Hall).
 */
function addHistoricBrickDormer(builder, frame, lx, y0, lz, w, h, localRotY) {
  const depth = 2.4;
  builder.addLocalBox(LAYER.BRICK_PLAIN, frame, lx, y0, lz, w, h, depth, 0xf2e2d8, localRotY, { tileW: 3.6, tileH: 2.2 });
  builder.addLocalGable(LAYER.BRICK_PLAIN, LAYER.SLATE, frame, lx, y0 + h, lz, w + 0.24, h * 0.46, depth + 0.16, 0xf2e2d8, 0xe8eef0, localRotY, MODE.MATTE);
  const c = Math.cos(localRotY), s = Math.sin(localRotY);
  const fdx = s * (depth * 0.5 + 0.06), fdz = c * (depth * 0.5 + 0.06);
  builder.addLocalBox(LAYER.CIVIC_GLASS, frame, lx + fdx, y0 + 0.22, lz + fdz, w * 0.68, h * 0.66, 0.14, 0xffffff, localRotY, { mode: MODE.GLASS, tileW: w * 0.68, tileH: h * 0.66 });
  builder.addLocalBox(LAYER.SANDSTONE, frame, lx + fdx, y0 + 0.08, lz + fdz, w * 0.82, 0.16, 0.22, 0xeee5d2, localRotY);
}

/**
 * Helper: triangular prism on a local Z-facing gable (for Virginia Street Gym's triangular louver vents).
 */
function addLocalTriVent(builder, layer, mode, frame, lx, y0, lz, width, height, depth, hex) {
  const hw = width * 0.5, hd = depth * 0.5;
  const P = (u, y, v) => { const [wx, wz] = frame.toWorld(lx + u, lz + v); return [wx, y0 + y, wz]; };
  const fL = P(-hw, 0, hd), fR = P(hw, 0, hd), fT = P(0, height, hd);
  const bL = P(-hw, 0, -hd), bR = P(hw, 0, -hd), bT = P(0, height, -hd);
  builder.tri(layer, mode, fL, fR, fT, [0, 0], [1, 0], [0.5, 1], hex);
  builder.tri(layer, mode, bR, bL, bT, [0, 0], [1, 0], [0.5, 1], hex);
  builder.quad(layer, mode, fL, fT, bT, bL, [0, 0], [1, 0], [1, 0.2], [0, 0.2], hex);
  builder.quad(layer, mode, fT, fR, bR, bT, [0, 0], [1, 0], [1, 0.2], [0, 0.2], hex);
}

export function createHallRealmLandmarks(archMat) {
  const byId = Object.fromEntries(HISTORIC_HALLS.map((l) => [l.id, l]));

  // 12. LINCOLN HALL (1896 — Steep Cross-Gabled Red Brick, 6 Brick Dormers, Romanesque
  //     Arched Stone-and-Brick Porch & Iconic Octagonal Cream/Sandstone Louvered Cupola + Spire!)
  const realmLincoln = wrapLandmark(byId['lincoln-hall'], (ctx) => {
    const b = resolveBuilding(ctx, byId['lincoln-hall']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:lincoln-hall');
    builder.setBuilding(CLASS.dorm, 0.12);
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const h = buildingHeights(b, { wallH: 12.8, roofH: 1.0 });
    // Lidar truth: wall eave ~9.7 m above base, steep cross-gabled ridge ~14.0 m, cupola ~20.3 m!
    const baseTop = h.base + 1.5;
    const eaveY = h.base + Math.min(9.8, Math.max(8.8, h.wallH * 0.76));
    const ridgeH = Math.max(4.1, Math.min(4.8, Math.max(h.top, h.base + 14.0) - eaveY));
    const ridgeY = eaveY + ridgeH;

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.22), h.foundationY, baseTop, { tileW: 3.6, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop, eaveY - 0.35, { tileW: 5.0, tileH: (eaveY - baseTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.34), eaveY - 0.35, eaveY + 0.10, { hex: 0xebe1cc });
    for (const [vx, vz] of frame.ring) builder.addBox(LAYER.STONE, vx, baseTop, vz, 0.50, eaveY - baseTop, 0.50, 0xe0d8ca);

    // Steep cross-gabled slate roof with authentic red-brick gable ends
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, 0.2, eaveY, 0.2, 26.0, 14.2, ridgeH, 'x');
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, -14.45, eaveY, 0.0, 9.7, 21.3, ridgeH * 0.94, 'z');
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, 14.85, eaveY, 0.0, 9.0, 21.3, ridgeH * 0.94, 'z');

    // 6 signature stepped red-brick pedimented dormers (3 South + 3 North slopes)
    for (const lx of [-6.0, 0.4, 6.8]) {
      addHistoricBrickDormer(builder, frame, lx, eaveY - 0.12, 6.2, 3.0, 2.30, 0);
      addHistoricBrickDormer(builder, frame, lx, eaveY - 0.12, -5.8, 3.0, 2.30, Math.PI);
    }

    // Iconic Central Octagonal Dressed-Sandstone Louvered Cupola + Verdigris Copper Spire & Gold Weathervane!
    const cupY0 = ridgeY - 0.55;
    builder.addLocalCyl(LAYER.SANDSTONE, frame, 0.4, cupY0, 0.2, 1.52, 1.88, 1.85, 8, 0xf2ead8);
    builder.addLocalCyl(LAYER.WOOD, frame, 0.4, cupY0 + 1.85, 0.2, 1.48, 1.48, 2.05, 8, 0xd8c6ae);
    builder.addLocalCyl(LAYER.SANDSTONE, frame, 0.4, cupY0 + 3.85, 0.2, 1.74, 1.58, 0.26, 8, 0xf4ecdc);
    builder.addLocalCyl(LAYER.COPPER, frame, 0.4, cupY0 + 4.10, 0.2, 0.12, 1.62, 2.38, 8, 0xd8eee5, { mode: MODE.METAL });
    builder.addLocalCyl(LAYER.COPPER, frame, 0.4, cupY0 + 6.40, 0.2, 0.05, 0.06, 1.45, 6, 0xd6b054, { mode: MODE.METAL });
    builder.addLocalBox(LAYER.COPPER, frame, 0.4, cupY0 + 6.60, 0.2, 0.36, 0.36, 0.36, 0xdcb65a, Math.PI * 0.25, { mode: MODE.METAL });

    // Arched Romanesque Sierra stone-and-brick south porch + stone coping parapet + exact walkable steps
    const porchZ = 9.2, porchH = 4.1;
    builder.addLocalBox(LAYER.STONE, frame, 0.4, h.foundationY, 8.2, 20.0, baseTop - h.foundationY, 3.0, 0xdcd4c6);
    builder.addLocalArchBay(LAYER.STONE, frame, 0.4, baseTop, porchZ, 5.2, porchH - 0.45, porchH + 0.72, 0.76, 0xe8dfd0, 0xd8d0c2, 0);
    for (const s of [-1, 1]) {
      builder.addLocalArchBay(LAYER.BRICK_PLAIN, frame, 0.4 + s * 4.4, baseTop, porchZ, 3.6, porchH - 0.55, porchH, 0.56, 0xf2e2d8, 0xe8dfc8, 0);
      builder.addLocalArchBay(LAYER.BRICK_PLAIN, frame, 0.4 + s * 8.0, baseTop, porchZ, 3.6, porchH - 0.55, porchH, 0.56, 0xf2e2d8, 0xe8dfc8, 0);
    }
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, 0.4, baseTop + porchH - 0.25, porchZ - 1.2, 20.0, 0.36, 3.0, 0xf0e0d6);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0.4, baseTop + porchH + 0.10, porchZ, 20.2, 0.55, 0.48, 0xeee5d2);
    const [sx, sz] = frame.toWorld(0, porchZ + 1.6);
    builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, porchZ + 0.4, 5.0, 2.0, 5, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 13. MANZANITA HALL (1896 — Sister Brick Hall overlooking Manzanita Lake: Steep Cross-Gables,
  //     7 Stepped Brick Dormers, South Brick Gable with Semicircular Attic Fanlight, Tall West
  //     Chimney & Authentic 3-Arch Stone-and-Brick South Porch!)
  const realmManzanita = wrapLandmark(byId['manzanita-hall'], (ctx) => {
    const b = resolveBuilding(ctx, byId['manzanita-hall']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:manzanita-hall');
    builder.setBuilding(CLASS.dorm, 0.19);
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 13.3, roofH: 0.7 });
    // Lidar truth: wall eave = base + 10.0 m, steep cross-gabled ridge = base + 14.0 m!
    const baseTop = h.base + 1.5;
    const eaveY = h.base + Math.min(10.1, Math.max(9.2, h.wallH * 0.75));
    const ridgeH = Math.max(3.9, Math.min(4.6, Math.max(h.top, h.base + 14.0) - eaveY));
    const upperRing = clampRingLocalZ(frame, 21.7);

    // Keep granite plinth tight (-0.14) matching classic clearance near crane-10
    builder.addRingWalls(LAYER.STONE, offsetRing(upperRing, -0.14), h.foundationY, baseTop, { tileW: 3.6, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, upperRing, baseTop, eaveY - 0.35, { tileW: 5.0, tileH: (eaveY - baseTop) * 0.5, hex: 0xf6e6dc, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(upperRing, -0.32), eaveY - 0.35, eaveY + 0.08, { hex: 0xebe1cc });

    // Steep cross-gabled slate roofs with historic red-brick gable ends (matching Manzanita Lake vista!)
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, -3.4, eaveY, -1.8, 12.0, 47.0, ridgeH, 'z');
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, 4.1, eaveY, 15.95, 13.6, 11.6, ridgeH * 0.95, 'x');
    addGabledWingRoof(builder, LAYER.BRICK_PLAIN, LAYER.SLATE, MODE.MATTE, frame, 4.1, eaveY, -21.05, 13.6, 8.6, ridgeH * 0.82, 'x');

    // Signature South Brick Gable End details: paired upper gable windows + semicircular dark attic fanlight!
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, -4.3, eaveY + 0.45, 21.95, 0.95, 1.45, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 1.8, tileH: 1.5 });
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, -2.5, eaveY + 0.45, 21.95, 0.95, 1.45, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 1.8, tileH: 1.5 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, -3.4, eaveY + 0.32, 21.98, 3.2, 0.15, 0.24, 0xeee5d2);
    const fanG = new THREE.CylinderGeometry(0.88, 0.88, 0.22, 12, 1, false, 0, Math.PI);
    fanG.rotateZ(Math.PI * 0.5);
    fanG.rotateY(Math.PI * 0.5);
    builder.addGeometry(LAYER.WOOD, MODE.MATTE, fanG, 0x726050, { matrix: frame.localMatrix(-3.4, eaveY + 2.28, 21.94), tile: 2.0 });
    fanG.dispose();
    builder.addLocalBox(LAYER.SANDSTONE, frame, -3.4, eaveY + 2.20, 21.98, 1.92, 0.15, 0.24, 0xeee5d2);

    // Tall signature West red-brick chimney + sandstone cap
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, -10.2, baseTop, 16.5, 1.45, (eaveY + ridgeH + 1.8) - baseTop, 2.2, 0xf2e2d8);
    builder.addLocalBox(LAYER.SANDSTONE, frame, -10.2, eaveY + ridgeH + 1.75, 16.5, 1.72, 0.24, 2.48, 0xeee5d2);

    // 7 iconic stepped red-brick pedimented dormers (3 East lake-facing + 3 West + 1 SE cross-wing!)
    for (const lz of [-8.0, 0.0, 7.5]) {
      addHistoricBrickDormer(builder, frame, -8.5, eaveY - 0.12, lz, 2.8, 2.10, -Math.PI * 0.5);
      addHistoricBrickDormer(builder, frame, 1.8, eaveY - 0.12, lz, 2.8, 2.10, Math.PI * 0.5);
    }
    addHistoricBrickDormer(builder, frame, 6.2, eaveY - 0.12, 21.1, 2.7, 2.10, 0);

    // Authentic 3-arch brick & rusticated-stone south porch (matching real OSM porch stub & exact stairs collider!)
    const porchMidX = -3.25, porchW = 10.9, porchZ = 23.0, porchH = 4.0;
    builder.addLocalBox(LAYER.STONE, frame, porchMidX, h.foundationY, 22.3, porchW, baseTop - h.foundationY, 2.6, 0xdcd4c6);
    const bayW = porchW / 3;
    for (let i = 0; i < 3; i++) {
      const bx = porchMidX - porchW * 0.5 + (i + 0.5) * bayW;
      builder.addLocalArchBay(LAYER.BRICK_PLAIN, frame, bx, baseTop, porchZ, bayW, porchH - 0.55, porchH, 0.56, 0xf2e2d8, 0xe8dfc8, 0);
    }
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, porchMidX, baseTop + porchH - 0.25, 22.3, porchW + 0.2, 0.36, 2.7, 0xf0e0d6);
    builder.addLocalBox(LAYER.SANDSTONE, frame, porchMidX, baseTop + porchH + 0.10, porchZ, porchW + 0.3, 0.52, 0.46, 0xeee5d2);
    const [sx, sz] = frame.toWorld(-2.5, 24.4);
    builder.addLocalStairs(LAYER.STONE, frame, -2.5, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, 23.2, 4.4, 1.9, 5, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 14. MACKAY SCIENCE HALL (1930, DeLongchamps — Georgian Revival Brick, Dark Sierra Slate
  //     Hipped Roof & Grand 6-Column Ionic Dressed-Sandstone Portico + Stepped Attic Parapet!)
  const realmMackaySci = wrapLandmark(byId['mackay-science'], (ctx) => {
    const b = resolveBuilding(ctx, byId['mackay-science']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:mackay-science');
    builder.setBuilding(CLASS.academic, 0.25);
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 15.0, roofH: 0.7 });
    // Lidar truth: perimeter eave = base + 12.4 m, hipped slate ridge = base + 15.9 m!
    const baseTop = h.base + 1.45;
    const eaveY = h.base + Math.min(12.4, h.wallH * 0.84);
    const ridgeH = Math.max(3.4, Math.max(h.top, h.base + 15.9) - eaveY);
    const bodyRing = clampRingLocalZ(frame, 11.1);

    builder.addRingWalls(LAYER.STONE, offsetRing(bodyRing, -0.20), h.foundationY, baseTop, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, bodyRing, baseTop, eaveY - 0.82, { tileW: 5.5, tileH: (eaveY - 0.82 - baseTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(bodyRing, -0.46), eaveY - 0.82, eaveY + 0.08, { hex: 0xeee5d2 });
    // Dark Sierra slate hipped roof (distinguishing Mackay Science cleanly from Mackay School of Mines' green copper roof!)
    builder.addHippedRoof(LAYER.SLATE, frame, 0, eaveY + 0.04, -1.05, 53.0, 24.3, ridgeH, { overhang: 0.58, roofHex: 0xe8eef0, flatTopFrac: 0.08 });

    // Authentic 6-Column Ionic Dressed-Sandstone Portico + Proud Stepped Limestone Attic Parapet!
    const portX = 0.7, portW = 16.4, portD = 3.0, portZ = 11.1 + portD, entabY = eaveY - 1.32;
    builder.addLocalBox(LAYER.STONE, frame, portX, h.foundationY, 11.1 + portD * 0.5, portW + 0.8, baseTop - h.foundationY, portD + 0.6, 0xdcd4c6);
    for (let i = 0; i < 6; i++) {
      const cx = portX - portW * 0.44 + (portW * 0.88) * (i / 5);
      addSierraClassicalColumn(builder, frame, cx, baseTop, portZ - 0.55, entabY - baseTop, 0.46, true);
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, entabY, 11.1 + portD * 0.5, portW + 0.6, 1.38, portD + 0.5, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, eaveY + 0.05, 11.1 + portD * 0.5, portW + 1.1, 0.28, portD + 0.9, 0xf4ecdc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, eaveY + 0.33, 11.1 + portD * 0.5, portW - 0.2, 2.05, portD + 0.15, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, eaveY + 2.36, 11.1 + portD * 0.5, portW + 0.2, 0.24, portD + 0.40, 0xf4ecdc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, baseTop, 11.18, 2.9, 3.6, 0.24, 0xeee5d2);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, portX, baseTop + 0.1, 11.24, 2.1, 3.1, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.1, tileH: 3.1 });
    // Keep exact existing stair collider coordinates (lx=0, portW_orig*0.85=12.07, portZ+0.2=14.3)
    const [sx, sz] = frame.toWorld(0, portZ + 1.4);
    builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, portZ + 0.2, 14.2 * 0.85, 2.0, 5, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 15. FRANDSEN HUMANITIES (1918 — Classical Revival Brick, Slate Hipped Roof + Chimney
  //     & Iconic 2-Column-in-Antis Dressed-Sandstone Portico + Stepped Attic Parapet!)
  const realmFrandsen = wrapLandmark(byId['frandsen-humanities'], (ctx) => {
    const b = resolveBuilding(ctx, byId['frandsen-humanities']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:frandsen-humanities');
    builder.setBuilding(CLASS.academic, 0.31);
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 13.8, roofH: 2.2 });
    const baseTop = h.base + 1.35;
    const eaveY = h.base + Math.min(13.3, h.wallH * 0.96);
    const ridgeH = Math.max(2.7, Math.max(h.top, h.base + 16.0) - eaveY);

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.20), h.foundationY, baseTop, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop, eaveY - 0.82, { tileW: 5.4, tileH: (eaveY - 0.82 - baseTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.45), eaveY - 0.82, eaveY + 0.08, { hex: 0xeee5d2 });
    builder.addHippedRoof(LAYER.SLATE, frame, 0, eaveY + 0.04, 0.8, 56.3, 18.2, ridgeH, { overhang: 0.58, roofHex: 0xe8eef0, flatTopFrac: 0.20 });
    // Iconic slim brick roof chimney
    builder.addLocalBox(LAYER.BRICK_PLAIN, frame, 14.0, eaveY + 1.0, 2.5, 1.25, 3.7, 1.25, 0xf0dfd4);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 14.0, eaveY + 4.70, 2.5, 1.48, 0.20, 1.48, 0xeee5d2);

    // Authentic 2-Column-in-Antis Classical Sandstone Portico (broad square antae + 2 round Ionic columns + stepped attic!)
    const portW = 13.4, portD = 3.2, portZ = frame.hd + portD, entabY = eaveY - 1.38;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, frame.hd + portD * 0.5, portW + 0.8, baseTop - h.foundationY, portD + 0.6, 0xdcd4c6);
    for (const s of [-1, 1]) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, s * (portW * 0.42), baseTop, portZ - 0.58, 1.60, entabY - baseTop, 1.28, 0xeee5d2);
      addSierraClassicalColumn(builder, frame, s * (portW * 0.155), baseTop, portZ - 0.58, entabY - baseTop, 0.52, true);
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, entabY, frame.hd + portD * 0.5, portW + 0.5, 1.45, portD + 0.5, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 0.05, frame.hd + portD * 0.5, portW + 1.0, 0.28, portD + 0.9, 0xf4ecdc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 0.33, frame.hd + portD * 0.5, portW + 0.1, 2.25, portD + 0.18, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 2.56, frame.hd + portD * 0.5, portW + 0.4, 0.24, portD + 0.48, 0xf4ecdc);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, baseTop + 0.08, frame.hd + 0.12, 2.3, 3.3, 0.18, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.3, tileH: 3.3 });
    const [sx, sz] = frame.toWorld(0, portZ + 1.4);
    builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, portZ + 0.2, portW * 0.8, 2.0, 5, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 16. PALMER ENGINEERING (1941 — Jeffersonian Revival Brick, Hipped Slate Roof + NE Cross-Hip
  //     & 4-Column Tuscan Dressed-Sandstone Portico with Classical Triangular Stone Pediment!)
  const realmPalmer = wrapLandmark(byId['palmer-engineering'], (ctx) => {
    const b = resolveBuilding(ctx, byId['palmer-engineering']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:palmer-engineering');
    builder.setBuilding(CLASS.academic, 0.38);
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 14.5, roofH: 0.9 });
    // Lidar truth: wall eave = base + 12.1 m, hipped ridge = base + 15.5 m!
    const baseTop = h.base + 1.35;
    const eaveY = h.base + Math.min(12.1, h.wallH * 0.84);
    const ridgeH = Math.max(3.4, Math.max(h.top, h.base + 15.5) - eaveY);
    const bodyRing = clampRingLocalZ(frame, 16.3);

    builder.addRingWalls(LAYER.STONE, offsetRing(bodyRing, -0.20), h.foundationY, baseTop, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, bodyRing, baseTop, eaveY - 0.72, { tileW: 5.4, tileH: (eaveY - 0.72 - baseTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(bodyRing, -0.44), eaveY - 0.72, eaveY + 0.08, { hex: 0xeee5d2, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60 });
    builder.addHippedRoof(LAYER.SLATE, frame, -1.85, eaveY + 0.04, 6.2, 46.1, 20.2, ridgeH, { overhang: 0.58, roofHex: 0xe8eef0, flatTopFrac: 0.06 });
    builder.addHippedRoof(LAYER.SLATE, frame, -18.35, eaveY + 0.04, -8.4, 13.1, 20.8, ridgeH * 0.74, { overhang: 0.52, roofHex: 0xe8eef0, flatTopFrac: 0.05 });

    // 4-Column Jeffersonian Tuscan Sandstone Portico + Triangular Stone Pediment + Slate Ridge Return
    const portX = -1.85, portW = 12.6, portD = 2.9, portZ = 16.3 + portD, entabY = eaveY - 1.22;
    builder.addLocalBox(LAYER.STONE, frame, portX, h.foundationY, 16.3 + portD * 0.5, portW + 0.8, baseTop - h.foundationY, portD + 0.5, 0xdcd4c6);
    for (const f of [-0.42, -0.145, 0.145, 0.42]) addSierraClassicalColumn(builder, frame, portX + f * portW, baseTop, portZ - 0.55, entabY - baseTop, 0.48, false);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, entabY, 16.3 + portD * 0.5, portW + 0.7, 1.28, portD + 0.55, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, eaveY + 0.04, 16.3 + portD * 0.5, portW + 1.1, 0.24, portD + 0.90, 0xf4ecdc);
    builder.addLocalGable(LAYER.SANDSTONE, LAYER.SLATE, frame, portX, eaveY + 0.26, 16.3 + portD * 0.5 - 1.2, portW + 0.9, 2.85, portD + 3.0, 0xeee5d2, 0xe8eef0, 0, MODE.MATTE);
    builder.addLocalBox(LAYER.SANDSTONE, frame, portX, baseTop, 16.38, 2.9, 3.6, 0.24, 0xeee5d2);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, portX, baseTop + 0.08, 16.44, 2.1, 3.1, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.1, tileH: 3.1 });
    const [sx, sz] = frame.toWorld(portX, portZ + 1.3);
    builder.addLocalStairs(LAYER.STONE, frame, portX, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, portZ + 0.2, portW * 0.8, 1.9, 5, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 17. CLARK ADMINISTRATION (1927 — Former Library: Tall Granite Base, Formal Brick,
  //     Rusticated Sandstone Arched End Portals + Tall Centered 2nd-Floor Reading Windows!)
  const realmClark = wrapLandmark(byId['clark-administration'], (ctx) => {
    const b = resolveBuilding(ctx, byId['clark-administration']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:clark-administration');
    builder.setBuilding(CLASS.academic, 0.43);
    const frame = analyzeFootprint(b.fp, [-0.21, -0.98]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 2.8 });
    const baseTop = h.base + 1.35; // keep exact stair top collider height
    const wallPlinthTop = h.base + 1.85;
    const eaveY = h.base + Math.min(12.8, h.wallH * 0.98);
    const ridgeH = Math.max(3.0, Math.max(h.top, h.base + 15.8) - eaveY);

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.20), h.foundationY, wallPlinthTop, { tileW: 3.8, tileH: 2.2, hex: 0xe4ddd0 });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.24), wallPlinthTop - 0.14, wallPlinthTop + 0.10, { hex: 0xeee5d2 });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, wallPlinthTop + 0.10, eaveY - 0.72, { tileW: 5.4, tileH: (eaveY - 0.72 - wallPlinthTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.45), eaveY - 0.72, eaveY + 0.08, { hex: 0xeee5d2 });
    builder.addHippedRoof(LAYER.SLATE, frame, 0, eaveY + 0.04, 0, frame.w, frame.d, ridgeH, { overhang: 0.55, roofHex: 0xe8eef0, flatTopFrac: 0.24 });

    const topWinY = wallPlinthTop + (eaveY - wallPlinthTop) * 0.46;
    const topWinH = Math.min(3.8, (eaveY - wallPlinthTop) * 0.36);
    for (const s of [-1, 1]) {
      const endZ = s * frame.hd, rot = s > 0 ? 0 : Math.PI;
      builder.addLocalArchBay(LAYER.SANDSTONE, frame, 0, baseTop, endZ + s * 0.26, 4.0, 4.4, 5.0, 0.62, 0xeee5d2, null, rot);
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, baseTop + 0.08, endZ + s * 0.10, 2.3, 3.6, 0.20, 0xffffff, rot, { mode: MODE.GLASS, tileW: 2.3, tileH: 3.6 });
      // Elongated 2nd-floor reading-room window centered above each arched portal
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, topWinY, endZ + s * 0.08, 1.65, topWinH, 0.18, 0xffffff, rot, { mode: MODE.GLASS, tileW: 1.7, tileH: topWinH });
      builder.addLocalBox(LAYER.SANDSTONE, frame, 0, topWinY - 0.14, endZ + s * 0.12, 1.92, 0.16, 0.24, 0xeee5d2, rot);
      builder.addLocalBox(LAYER.SANDSTONE, frame, 0, topWinY + topWinH, endZ + s * 0.12, 1.98, 0.24, 0.24, 0xeee5d2, rot);
      const [sx, sz] = frame.toWorld(0, endZ + s * 1.4);
      builder.addLocalStairs(LAYER.STONE, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, baseTop, endZ + s * 0.35, 4.2, 1.8, 4, 0xd8d0c2, s, ctx, true);
    }

    return builder.buildMesh(archMat);
  });

  // 18. JONES CENTER (1914, DeLongchamps — Only 1-Story Building on the Historic Quad:
  //     Red Brick, Sandstone Cornice + Brick Parapet, Low Hipped Slate Roof & Arched Doric Doorway!)
  const realmJones = wrapLandmark(byId['jones-center'], (ctx) => {
    const b = resolveBuilding(ctx, byId['jones-center']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:jones-center');
    builder.setBuilding(CLASS.academic, 0.51);
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 7.2, roofH: 1.5 });
    const baseTop = h.base + 0.90, corniceY = h.base + Math.min(5.9, h.wallH * 0.82), parapetY = h.base + Math.min(6.9, h.wallH * 0.96);
    const ridgeH = Math.max(1.5, Math.max(h.top + 0.8, h.base + 8.3) - (parapetY - 0.2));

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.16), h.foundationY, baseTop, { tileW: 3.6, tileH: 2.0, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, frame.ring, baseTop, corniceY - 0.48, { tileW: 5.0, tileH: corniceY - baseTop - 0.48, hex: 0xf4e4da });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.40), corniceY - 0.48, corniceY + 0.08, { hex: 0xeee5d2 });
    builder.addRingWalls(LAYER.BRICK_PLAIN, frame.ring, corniceY + 0.08, parapetY - 0.14, { hex: 0xf2e2d8 });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.10), parapetY - 0.14, parapetY + 0.08, { hex: 0xe2cfc0 });
    builder.addHippedRoof(LAYER.SLATE, frame, 0, parapetY - 0.18, -0.6, 23.0, 17.2, ridgeH, { overhang: 0.1, roofHex: 0xe8eef0, flatTopFrac: 0.14 });

    // Arched sandstone classical doorway + paired Doric pilasters + entablature hood + flanking sidelights
    const doorX = -1.85, doorZ = 9.52;
    builder.addLocalArchBay(LAYER.SANDSTONE, frame, doorX, baseTop, doorZ + 0.18, 3.3, 3.45, 4.15, 0.48, 0xeee5d2, null, 0);
    for (const s of [-1, 1]) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, doorX + s * 1.25, baseTop, doorZ + 0.26, 0.46, 3.15, 0.42, 0xf2ead8);
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, doorX + s * 2.20, baseTop + 1.15, doorZ + 0.08, 0.62, 2.0, 0.14, 0xffffff, 0, { mode: MODE.GLASS, tileW: 1.4, tileH: 2.0 });
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, doorX, baseTop + 3.10, doorZ + 0.28, 3.25, 0.24, 0.56, 0xf4ecdc);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, doorX, baseTop + 0.08, doorZ + 0.08, 1.80, 2.95, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 1.8, tileH: 3.0 });
    const [sx, sz] = frame.toWorld(doorX, doorZ + 1.4);
    builder.addLocalStairs(LAYER.BRICK_PLAIN, frame, doorX, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.15, baseTop, doorZ + 0.25, 3.4, 1.4, 3, 0xe8d4ca, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 19. THOMPSON BUILDING (1920, DeLongchamps — Georgian Brick + 4-Column Ionic Sandstone
  //     Portico + Iconic Stepped Ashlar Sandstone Attic Parapet + Dark Slate Hipped Roof!)
  const realmThompson = wrapLandmark(byId['thompson-building'], (ctx) => {
    const b = resolveBuilding(ctx, byId['thompson-building']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:thompson-building');
    builder.setBuilding(CLASS.academic, 0.59);
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const h = buildingHeights(b, { wallH: 9.7, roofH: 3.0 });
    const baseTop = h.base + 1.05, eaveY = Math.max(h.eave, h.base + 10.4), ridgeH = Math.max(2.6, Math.max(h.top, h.base + 13.0) - eaveY);
    const bodyRing = clampRingLocalZ(frame, 9.0);

    builder.addRingWalls(LAYER.STONE, offsetRing(bodyRing, -0.18), h.foundationY, baseTop, { tileW: 3.6, tileH: 2.0, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_WIN, bodyRing, baseTop, eaveY - 0.72, { tileW: 5.2, tileH: (eaveY - 0.72 - baseTop) * 0.5, hex: 0xf4e4da, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(bodyRing, -0.45), eaveY - 0.72, eaveY + 0.08, { hex: 0xeee5d2, capTop: true, capLayer: LAYER.SLATE, capHex: 0x505a5e });
    builder.addHippedRoof(LAYER.SLATE, frame, 0, eaveY + 0.04, -0.55, 50.5, 19.1, ridgeH, { overhang: 0.58, roofHex: 0xe8eef0, flatTopFrac: 0.06 });

    const portW = 12.2, portD = 2.4, portZ = 9.0 + portD, colBaseY = baseTop + 0.08, entabY = eaveY - 1.25;
    builder.addLocalBox(LAYER.STONE, frame, 0, h.foundationY, 9.0 + portD * 0.5, portW + 0.6, colBaseY - h.foundationY, portD + 0.4, 0xd8d0c2);
    for (const f of [-0.43, -0.145, 0.145, 0.43]) addSierraClassicalColumn(builder, frame, f * portW, colBaseY, portZ - 0.52, entabY - colBaseY, 0.46, true);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, entabY, 9.0 + portD * 0.5, portW + 0.6, 1.30, portD + 0.5, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 0.04, 9.0 + portD * 0.5, portW + 1.0, 0.26, portD + 0.9, 0xf4ecdc);
    // Tall stepped ashlar sandstone attic crown (iconic Thompson Building silhouette!)
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 0.30, 9.0 + portD * 0.5, portW - 0.2, 1.85, portD + 0.1, 0xeee5d2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY + 2.15, 9.0 + portD * 0.5, portW * 0.84, 0.45, portD - 0.15, 0xf4ecdc);
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, colBaseY, 9.08, 2.9, 3.5, 0.22, 0xeee5d2);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, colBaseY + 0.08, 9.14, 2.0, 3.0, 0.16, 0xffffff, 0, { mode: MODE.GLASS, tileW: 2.0, tileH: 3.0 });
    const [sx, sz] = frame.toWorld(0, portZ + 1.1);
    builder.addLocalStairs(LAYER.BRICK_PLAIN, frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.15, colBaseY, portZ + 0.12, portW + 0.8, 1.8, 4, 0xe6d2c8, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 20. VIRGINIA STREET GYM (1945, DeLongchamps — Art Deco / PWA Moderne Ribbed Sandstone
  //     & Brick, Clear-Span Slate Gable Roof + Iconic Triangular Louvered Gable Vents & Side Pilasters!)
  const realmVSG = wrapLandmark(byId['virginia-street-gym'], (ctx) => {
    const b = resolveBuilding(ctx, byId['virginia-street-gym']);
    if (!b?.fp) return null;
    const builder = new RealmP2Builder('landmark:virginia-street-gym');
    builder.setBuilding(CLASS.academic, 0.68);
    const frame = analyzeFootprint(b.fp, [-0.03, 1.00]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 6.5 });
    const eaveY = h.base + Math.max(13.1, Math.min(13.9, h.wallH + 0.6));
    const ridgeH = Math.max(5.5, Math.max(h.top, h.base + 19.6) - eaveY);

    builder.addRingWalls(LAYER.STONE, offsetRing(frame.ring, -0.18), h.foundationY, h.base + 1.4, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.BRICK_PLAIN, frame.ring, h.base + 1.4, eaveY - 0.65, { tileW: 5.5, tileH: 3.6, hex: 0xf0e0d6, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(frame.ring, -0.26), eaveY - 0.65, eaveY + 0.28, { hex: 0xeee5d2, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60 });

    const gableW = Math.min(33.5, frame.w - 4.2), gableD = Math.min(38.0, frame.d - 12.5);
    addGabledWingRoof(builder, LAYER.SANDSTONE, LAYER.SLATE, MODE.MATTE, frame, 0, eaveY + 0.15, 0, gableW, gableD, ridgeH, 'z', 0xeee5d2, 0xe8eef0);
    // Iconic triangular dark louvered gable vents with vertical sandstone mullions on South & North gable ends!
    for (const s of [-1, 1]) {
      const gz = s * (gableD * 0.5 + 0.26);
      addLocalTriVent(builder, LAYER.WOOD, MODE.METAL, frame, 0, eaveY + 0.75, gz, gableW * 0.54, ridgeH * 0.64, 0.26, 0x363b40);
      for (const mx of [-gableW * 0.14, 0, gableW * 0.14]) {
        const mh = ridgeH * 0.64 * (1 - Math.abs(mx) / (gableW * 0.27));
        builder.addLocalBox(LAYER.SANDSTONE, frame, mx, eaveY + 0.75, gz + s * 0.14, 0.28, mh, 0.18, 0xf2ead8);
      }
    }

    // Ribbed Art Deco sandstone South front pavilion + 3-tier Streamline ribbed canopy + mullioned lobby
    const decoW = Math.min(25.5, frame.w * 0.66), decoY0 = h.base + 4.4, decoH = (eaveY - 0.55) - decoY0, frontZ = frame.hd;
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, decoY0, frontZ + 0.14, decoW, decoH, 0.34, 0xe8dfc8);
    for (let i = 0; i <= 8; i++) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, -decoW * 0.5 + (decoW * i) / 8, decoY0, frontZ + 0.36, 0.52, decoH + 0.2, 0.48, 0xf4ecdc);
    }
    builder.addLocalBox(LAYER.SANDSTONE, frame, 0, eaveY - 2.35, frontZ + 0.26, decoW - 0.5, 1.25, 0.24, 0xf2ead8);
    const canopyY = h.base + 4.1, canopyW = decoW * 0.44;
    for (let r = 0; r < 3; r++) {
      builder.addLocalBox(LAYER.SANDSTONE, frame, -decoW * 0.12, canopyY + r * 0.30, frontZ + 1.15, canopyW + 0.25, 0.19, 2.35, 0xf4ecdc);
    }
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, h.base + 0.9, frontZ + 0.12, decoW * 0.78, 2.8, 0.20, 0xffffff, 0, { mode: MODE.GLASS, tileW: 4.0, tileH: 2.8 });

    // Matching Art Deco vertical ribbed sandstone pilaster bays & horizontal streamline belt on East & West side walls!
    for (const side of [-1, 1]) {
      const sx = side * frame.hw, sidePanelD = frame.d * 0.62;
      builder.addLocalBox(LAYER.SANDSTONE, frame, sx + side * 0.14, decoY0 + 0.6, 0, 0.32, decoH - 0.6, sidePanelD, 0xe8dfc8);
      for (let i = 0; i <= 8; i++) {
        builder.addLocalBox(LAYER.SANDSTONE, frame, sx + side * 0.34, decoY0 + 0.6, -sidePanelD * 0.5 + (sidePanelD * i) / 8, 0.44, decoH - 0.5, 0.52, 0xf4ecdc);
      }
      builder.addLocalBox(LAYER.SANDSTONE, frame, sx + side * 0.26, decoY0 - 0.25, 0, 0.48, 0.85, sidePanelD + 0.6, 0xf2ead8);
    }

    const [ex, ez] = frame.toWorld(0, frontZ + 2.2);
    builder.addLocalStairs(LAYER.STONE, frame, -decoW * 0.12, Math.min(h.base, groundY(ctx, ex, ez, h.base)) - 0.2, h.base + 0.9, frontZ + 0.3, canopyW, 1.8, 3, 0xd8d0c2, 1, ctx, true);

    return builder.buildMesh(archMat);
  });

  // 21. CHURCH FINE ARTS (1960, Richard Neutra — Stepped Lidar Wings, Monolithic Flat-Topped
  //     23.4 m Redfield Proscenium Fly Tower & 3-Tier Stepped Harrah Glass Music Atrium!)
  const realmCFA = wrapLandmark(CHURCH_FINE_ARTS, (ctx) => {
    const b = resolveBuilding(ctx, CHURCH_FINE_ARTS);
    if (!b?.fp || b.fp.length < 3) return null;
    const builder = new RealmP2Builder('landmark:church-fine-arts');
    builder.setBuilding(CLASS.academic, 0.89);
    const frame = analyzeFootprint(b.fp, [-1.00, -0.03]);
    const h = buildingHeights(b, { wallH: 12.4, roofH: 10.6 });

    const baseTop = h.base + 1.45, lowWingY = h.base + 8.7, musicWingY = h.base + 11.2;
    const recitalWingY = h.base + 11.9, mainWingY = Math.max(h.eave, h.base + 12.7);
    const concertWingY = h.base + 14.0, flyTopY = Math.max(h.top, h.base + 23.4);

    const addWing = (x0, x1, z0, z1, y0, yTop, layer, hex) => {
      const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5, w = x1 - x0, d = z1 - z0;
      if (w < 1.0 || d < 1.0 || yTop <= y0 + 0.3) return;
      builder.addLocalBox(layer, frame, cx, y0, cz, w, (yTop - 0.45) - y0, d, hex, 0, { tileW: 5.8, tileH: 3.8 });
      // Crisp Neutra overhanging pale sandstone roof fascia + dark slate membrane roof cap
      builder.addLocalBox(LAYER.SANDSTONE, frame, cx, yTop - 0.45, cz, w + 0.42, 0.48, d + 0.42, 0xf0e7d4);
      builder.addLocalBox(LAYER.SLATE, frame, cx, yTop - 0.02, cz, Math.max(0.5, w - 0.7), 0.14, Math.max(0.5, d - 0.7), 0x525c60);
    };

    const baseRing = clampRingLocalZ(frame, 29.4);
    builder.addRingWalls(LAYER.STONE, offsetRing(baseRing, -0.18), h.foundationY, baseTop, { tileW: 3.8, tileH: 2.2, hex: 0xe2dbd0 });
    builder.addRingWalls(LAYER.SANDSTONE, baseRing, baseTop, lowWingY - 0.42, { tileW: 5.8, tileH: 3.6, hex: 0xe6d6bc, holes: b.holes });
    builder.addRingWalls(LAYER.SANDSTONE, offsetRing(baseRing, -0.28), lowWingY - 0.42, lowWingY + 0.08, { hex: 0xf0e7d4, capTop: true, capLayer: LAYER.SLATE, capHex: 0x525c60, holes: b.holes });

    // Stepped real-lidar wings in warm sandstone & kiln brick
    addWing(-60.5, -45.0, -19.2, 6.0, lowWingY - 0.2, concertWingY, LAYER.BRICK_WIN, 0xf2e2d8);
    addWing(-45.5, -15.0, -19.2, 29.2, lowWingY - 0.2, mainWingY, LAYER.SANDSTONE, 0xe8dac2);
    addWing(-30.0, -18.5, -19.2, -4.8, lowWingY - 0.2, mainWingY, LAYER.SANDSTONE, 0xe8dac2);
    addWing(-26.0, -6.2, -19.2, 3.6, lowWingY - 0.2, mainWingY, LAYER.SANDSTONE, 0xe8dac2);
    addWing(-18.5, 7.5, -34.7, -20.8, lowWingY - 0.2, mainWingY, LAYER.SANDSTONE, 0xe8dac2);
    addWing(-15.0, -1.5, 3.5, 22.5, lowWingY - 0.2, concertWingY, LAYER.BRICK_WIN, 0xf2e2d8);
    addWing(-18.5, 42.0, 10.0, 29.3, lowWingY - 0.2, musicWingY, LAYER.BRICK_WIN, 0xf2e2d8);
    addWing(14.4, 41.8, -30.9, 2.0, lowWingY - 0.2, recitalWingY, LAYER.SANDSTONE, 0xe8dac2);
    addWing(41.8, 60.5, -30.9, 1.8, lowWingY - 0.2, h.base + 10.7, LAYER.SANDSTONE, 0xe8dac2);

    // Soaring 23.4 m Redfield Proscenium Fly Tower — crisp monolithic FLAT-TOPPED stagehouse (NO hipped roof!)
    const ftX = -20.5, ftZ = 14.0, ftW = 11.0, ftD = 21.0, ftY0 = lowWingY - 0.6, ftH = flyTopY - ftY0;
    builder.addLocalBox(LAYER.STONE, frame, ftX, ftY0, ftZ, ftW, ftH - 0.55, ftD, 0x988e84, 0, { tileW: 4.8, tileH: 3.2 });
    builder.addLocalBox(LAYER.SANDSTONE, frame, ftX, flyTopY - 0.55, ftZ, ftW + 0.52, 0.60, ftD + 0.52, 0xf0e7d4);
    builder.addLocalBox(LAYER.SLATE, frame, ftX, flyTopY + 0.04, ftZ, ftW - 1.0, 0.14, ftD - 1.0, 0x4c5458);
    builder.addLocalBox(LAYER.COPPER, frame, ftX, flyTopY + 0.14, ftZ, ftW * 0.46, 1.15, ftD * 0.40, 0x62726c, 0, { mode: MODE.METAL });
    for (const sz of [-6.0, 0, 6.0]) {
      builder.addLocalBox(LAYER.WOOD, frame, ftX - ftW * 0.5 - 0.08, ftY0 + 1.0, ftZ + sz, 0.18, ftH - 2.0, 0.24, 0x826d5a);
      builder.addLocalBox(LAYER.WOOD, frame, ftX + ftW * 0.5 + 0.08, ftY0 + 1.0, ftZ + sz, 0.18, ftH - 2.0, 0.24, 0x826d5a);
    }
    addLocalColliderBox(ctx, frame, ftX, ftY0, ftZ, ftW, ftD, flyTopY);

    // Iconic 3-Tier Stepped Harrah Music Wing Glass Atrium facing N. Virginia St + stone lobby base + entry canopy!
    const atrX = -8.8;
    const [plWx, plWz] = frame.toWorld(atrX, 36.2);
    const plazaY = Math.max(h.base, groundY(ctx, plWx, plWz, h.base));
    const tiers = [
      { w: 18.6, d: 5.4, z0: 29.4, y0: plazaY, y1: Math.max(plazaY + 6.6, h.base + 7.6) },
      { w: 13.4, d: 4.2, z0: 29.4, y0: Math.max(plazaY + 6.6, h.base + 7.6), y1: Math.max(plazaY + 9.6, h.base + 10.8) },
      { w: 8.6,  d: 3.1, z0: 29.4, y0: Math.max(plazaY + 9.6, h.base + 10.8), y1: Math.max(plazaY + 12.2, h.base + 13.5) },
    ];
    builder.addLocalBox(LAYER.STONE, frame, atrX, h.foundationY, 32.1, 19.2, (plazaY + 0.35) - h.foundationY, 5.8, 0xdcd4c6);
    for (const t of tiers) {
      const cz = t.z0 + t.d * 0.5, th = t.y1 - t.y0;
      builder.addLocalBox(LAYER.CIVIC_GLASS, frame, atrX, t.y0, cz, t.w, th - 0.22, t.d, 0xffffff, 0, { mode: MODE.GLASS, tileW: 3.8, tileH: 3.4 });
      builder.addLocalBox(LAYER.SANDSTONE, frame, atrX, t.y1 - 0.22, cz, t.w + 0.42, 0.26, t.d + 0.42, 0xf0e7d4);
      builder.addLocalBox(LAYER.COPPER, frame, atrX, t.y1 + 0.04, cz, t.w + 0.48, 0.14, t.d + 0.48, 0xd4ece2, 0, { mode: MODE.METAL });
      const cols = Math.max(3, Math.round(t.w / 3.4));
      for (let c = 0; c <= cols; c++) {
        const mx = atrX - t.w * 0.5 + (t.w * c) / cols;
        builder.addLocalBox(LAYER.SANDSTONE, frame, mx, t.y0, t.z0 + t.d + 0.04, 0.16, th, 0.20, 0xe8dfc8);
      }
    }
    // Cantilevered flat entrance canopy over front glass doors
    builder.addLocalBox(LAYER.SANDSTONE, frame, atrX + 2.8, plazaY + 3.0, 35.4, 7.2, 0.22, 1.85, 0xf0e7d4);
    addLocalColliderBox(ctx, frame, atrX, plazaY - 1.0, 32.1, 18.6, 5.4, tiers[0].y1);

    return builder.buildMesh(archMat);
  });

  return [
    realmLincoln,
    realmManzanita,
    realmMackaySci,
    realmFrandsen,
    realmPalmer,
    realmClark,
    realmJones,
    realmThompson,
    realmVSG,
    realmCFA,
  ];
}
