// Whole-map Direction C ("Sierra Timber & Stone") rule-based building system.
// - All 155 campus buildings (excluding landmarks) render at full Direction C detail,
//   with tailored archetypes for parking garages, north-campus medical/lab blocks,
//   tall residence halls, classic academic halls, and small pavilions.
// - All ~3,517 surrounding context buildings render in a simpler harmonised Sierra
//   second tier (LOD-1) with exact lidar roofs and per-class evening window lighting.
// - Spatial chunks smoothly switch between full/near detail and matched distant shells
//   with hysteresis so walking or riding produces zero silhouette or color pop.

import * as THREE from 'three';
import { roofModel, buildingClass, CLASS } from '../../world/buildings.js';
import { inside } from '../../world/roads.js';
import { NIGHT, HOUR } from '../../world/night.js';
import { groundY } from '../../landmarks/lib.js';
import { RealmP2Builder, ensureCCW, offsetRing, analyzeFootprint, hashStr } from './mesh.js';
import { LAYER } from './textures.js';
import { MODE } from './materials.js';
import {
  LOW_ZONE, CTX_INSET, CLOSE, insetRing, fittedWalls, fitStorey, band, buildStreetIndex,
  emitContextDetail, emitParkingDeck, emitCampusRoofPlant, buildPooledGeometry, createClosePool,
} from './buildings-detail.js';

const SHOP_KINDS = new Set(['retail', 'commercial']);

const SMALL_KINDS = new Set(['roof', 'kiosk', 'hut', 'pavilion', 'shelter', 'shed', 'gazebo', 'carport', 'garage', 'garages', 'storage_tank']);
const HOUSE_KINDS = new Set(['house', 'residential', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'duplex']);
const PARKING_RE = /parking\s*(complex|garage)|garage/i;
const DORM_RE = /argenta|nye hall|sierra hall|peavine hall|canada hall|great basin hall|juniper hall|living learning/i;
const LAB_MED_RE = /medical|medicine|health|molecular|whittemore|pennington|engineering|science|laboratory|\blab\b|clinic|recreation|fieldhouse|lombardi|raggio|davidson|scrugham|laxalt|cain hall|arts building|fleischmann agriculture|computer center|knpb|judicial/i;

// Hysteresis distance thresholds (metres from focus to chunk center)
const LOD_THRESH = {
  high:   { campusIn: 520, campusOut: 600, ctxIn: 310, ctxOut: 365 },
  medium: { campusIn: 430, campusOut: 500, ctxIn: 250, ctxOut: 300 },
  low:    { campusIn: 290, campusOut: 350, ctxIn: 175, ctxOut: 220 },
};

function clipPoly(pts, a, b, c) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const dp = a * p[0] + b * p[1] - c, dq = a * q[0] + b * q[1] - c;
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

function insertCreases(ring, lines, model) {
  if (!lines || !lines.length || !model.toUV) return ring;
  const out = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    out.push(p);
    const P = model.toUV(p[0], p[1]), Q = model.toUV(q[0], q[1]);
    const ts = [];
    for (const [a, b, c] of lines) {
      const dp = a * P[0] + b * P[1] - c, dq = a * Q[0] + b * Q[1] - c;
      if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) ts.push(dp / (dp - dq));
    }
    ts.sort((x, y) => x - y);
    for (const t of ts) out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}

function centroidAndArea(fp) {
  let sx = 0, sz = 0, a2 = 0;
  const n = fp.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = fp[i];
    const [x1, z1] = fp[(i + 1) % n];
    sx += x0; sz += z0;
    a2 += x0 * z1 - x1 * z0;
  }
  return { cx: sx / Math.max(1, n), cz: sz / Math.max(1, n), area: Math.abs(a2) * 0.5 };
}

function tintVariant(baseHex, seed, amt = 0.06) {
  const c = new THREE.Color(baseHex);
  c.offsetHSL((seed - 0.5) * 0.025, (seed - 0.5) * 0.06, (seed - 0.5) * amt);
  return c.getHex();
}

// Footpath spatial index for placing timber entrance canopies on campus buildings
function buildPathIndex(world) {
  const CELL = 28, g = new Map();
  for (const r of world.roads) {
    if (!['footway', 'path', 'pedestrian', 'cycleway'].includes(r.kind) || r.tunnel || r.pts.length < 2) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [x0, z0] = r.pts[i], [x1, z1] = r.pts[i + 1];
      const seg = [x0, z0, x1, z1];
      for (let ci = Math.floor(Math.min(x0, x1) / CELL); ci <= Math.floor(Math.max(x0, x1) / CELL); ci++) {
        for (let cj = Math.floor(Math.min(z0, z1) / CELL); cj <= Math.floor(Math.max(z0, z1) / CELL); cj++) {
          const k = ci + ',' + cj;
          let a = g.get(k); if (!a) g.set(k, a = []);
          a.push(seg);
        }
      }
    }
  }
  return (x, z, maxD) => {
    let best = maxD;
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const a = g.get(i + ',' + j);
      if (!a) continue;
      for (const [x0, z0, x1, z1] of a) {
        const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / L2));
        const d = Math.hypot(x - (x0 + dx * t), z - (z0 + dz * t));
        if (d < best) best = d;
      }
    }
    return best;
  };
}

function classifyCampusBuilding(b, area, cz) {
  const wallH = Math.max(2.6, b.eave - b.base);
  const name = b.name || '';
  if ((b.kind === 'parking' || PARKING_RE.test(name)) && wallH >= 7.5 && area >= 900) return 'parking';
  if (b.kind === 'dormitory' || DORM_RE.test(name) || (b.kind === 'apartments' && wallH >= 9.0)) return 'dorm';
  if (SMALL_KINDS.has(b.kind) || (wallH < 4.4 && area < 280)) return 'pavilion';
  if ((area >= 1650 && wallH >= 6.5) || (cz < -420 && area >= 720 && wallH >= 6.2) || (LAB_MED_RE.test(name) && area >= 800)) return 'lab-med';
  return 'historic-academic';
}

// Highest ground under a footprint (vertices and edge midpoints): eaves lower than LOW_ZONE above it lose their
// overhang (hunt clearance rule on sloping sites).
function maxGroundOf(ctx, ring) {
  let g = -Infinity;
  for (const rr of [ring, offsetRing(ring, -1.3)]) {
    for (let i = 0; i < rr.length; i++) {
      const a = rr[i], c = rr[(i + 1) % rr.length];
      g = Math.max(g, groundY(ctx, a[0], a[1], -Infinity), groundY(ctx, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2, -Infinity));
    }
  }
  return g;
}
// true when an oriented box's plan (shrunk 3 cm) lies inside the ring
function boxInside(ring, x, z, rotY, sx, sz) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const hx = sx * 0.5 - 0.03, hz = sz * 0.5 - 0.03;
  for (const [lx, lz] of [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]) {
    if (!inside(ring, x + lx * c + lz * s, z - lx * s + lz * c)) return false;
  }
  return true;
}

// Corner posts / quoins kept inside the footprint: a size x size box at each corner, centred `inset` metres in
// along the corner bisector and turned to the wall leaving the corner (hunt clearance rule).
function cornerPieces(builder, ring, layer, size, inset, y0, h, hex) {
  if (h <= 0.05) return;
  const inner = insetRing(ring, inset);
  if (inner === ring) return;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], c = ring[(i + 1) % ring.length];
    const rot = Math.atan2(-(c[1] - a[1]), c[0] - a[0]);
    if (boxInside(ring, inner[i][0], inner[i][1], rot, size, size)) builder.addBox(layer, inner[i][0], y0, inner[i][1], size, h, size, hex, rot);
  }
}

function addEntryCanopy(builder, frame, b, pathDist, ctx, stoneTop) {
  if (!pathDist || !b.name) return;
  let best = null;
  for (const edge of frame.edges) {
    if (edge.len < 8.0) continue;
    const ox = edge.mx + edge.nx * 2.4;
    const oz = edge.mz + edge.nz * 2.4;
    const d = pathDist(ox, oz, 24);
    if (d < 24 && (!best || d < best.d)) best = { d, edge };
  }
  if (!best) return;
  const e = best.edge;
  // Hunt clearance rule (buildings-detail.js): nothing below LOW_ZONE leaves the footprint, so the entry is a
  // cantilevered timber-and-copper hood on corbels (no posts, no step, no threshold slab on the ground).
  const groundAt = groundY(ctx, e.mx + e.nx * 0.6, e.mz + e.nz * 0.6, b.base);
  const gy = Math.max(b.base - 0.3, Math.min(b.base + 2.4, groundAt));
  const pw = Math.min(5.2, e.len * 0.3);
  // depth chosen so the hood, its gable roof and the roof's 0.32 m eave end within HOOD_REACH of the footprint:
  // hunt spots keep the generator's 0.8 m wall margin, so no hood can reach over a spot on a straight wall
  const pd = 0.76;
  // hood height from the highest ground under the hood (sloping sites)
  let gMax = groundAt;
  for (const su of [-0.5, 0, 0.5]) for (const sv of [0.1, 1.2]) {
    gMax = Math.max(gMax, groundY(ctx, e.mx + e.tx * su * (pw + 0.6) + e.nx * sv, e.mz + e.tz * su * (pw + 0.6) + e.nz * sv, groundAt));
  }
  const hy = Math.max(gy + 3.05, gMax + LOW_ZONE + 0.6);
  if (hy + 1.4 > b.eave) return; // hood and its gable would rise past the eave
  const cx = e.mx + e.nx * (pd * 0.5 - 0.30);
  const cz = e.mz + e.nz * (pd * 0.5 - 0.30);
  // Recessed warm door portal on the wall (inside the footprint, proud of the inset wall)
  builder.addBox(LAYER.WOOD, e.mx - e.nx * 0.12, gy, e.mz - e.nz * 0.12, 2.2, 2.75, 0.16, 0xc89a74, e.rotY);
  builder.addBox(LAYER.CIVIC_GLASS, e.mx - e.nx * 0.02, gy + 0.05, e.mz - e.nz * 0.02, 1.6, 2.4, 0.04, 0xd8d0c4, e.rotY, { mode: MODE.GLASS, tileW: 1.8, tileH: 2.6 });
  // Timber corbels under the hood (above the low zone)
  for (const s of [-1, 1]) {
    const px = e.mx + e.tx * (s * pw * 0.42) + e.nx * 0.05;
    const pz = e.mz + e.tz * (s * pw * 0.42) + e.nz * 0.05;
    builder.addBox(LAYER.WOOD, px, hy - 0.55, pz, 0.24, 0.55, 0.62, 0xe0ccb4, e.rotY);
  }
  builder.addBox(LAYER.WOOD, cx, hy, cz, pw + 0.4, 0.3, pd, 0xe6d2bc, e.rotY);
  // Glowing lantern hanging under the hood
  builder.addBox(LAYER.WOOD, cx, hy - 0.42, cz, 0.28, 0.38, 0.28, 0xffcd74, e.rotY, { mode: MODE.GLOW });
  const roofFrame = { toWorld: (lx, lz) => [cx + e.tx * lx + e.nx * lz, cz + e.tz * lx + e.nz * lz], rotY: e.rotY };
  builder.addLocalGable(LAYER.TIMBER_WIN, LAYER.COPPER, roofFrame, 0, hy + 0.3, 0, pw + 0.3, 1.0, pd - 0.1, 0xf2e7d2, 0xd8eee5, 0, MODE.METAL);
  void stoneTop;
}

// ============================================================================
// 1. PARKING COMPLEX ARCHETYPE (Whalen, West Stadium, Sierra Street, Downtown)
//    Open parking decks near (spandrels, dark open floors, ramp, flat stair cores), fitted arcade walls far.
// ============================================================================
function addParkingComplex(builder, b, frame, r, detailed) {
  const ring = frame.ring;
  const base = b.base;
  const y0 = Math.min(base - 2.2, b.foundationBottom ?? Infinity);
  const wallH = Math.max(7.5, b.eave - base);
  const plinthH = 1.65;
  const plinthTop = base + plinthH;
  const eaveY = base + wallH;
  const deckH = Math.max(3.2, eaveY - plinthTop);
  const levels = Math.max(2, Math.round(deckH / 3.4));
  const tileH = deckH / levels;

  builder.setBuilding(CLASS.other, r);

  if (detailed) {
    // Near: an open parking deck (lane M, weak point 3): spandrels per floor, dark open floors with ceiling
    // lights, piers, a ramp seen through the long face, flat stair cores and light poles on the top deck.
    // Everything below LOW_ZONE stays inside the footprint (the collider).
    emitParkingDeck(builder, b, frame, r, eaveY);
    builder.addFlatCap(LAYER.STONE, ring, eaveY - 0.02, 0xa69f92, 7.0, b.holes);
    return;
  }

  // Far: granite base on the footprint, fitted arcade decks, parapet and flat deck (silhouette as near)
  builder.addRingWalls(LAYER.STONE, ring, y0, plinthTop, {
    tileW: 4.0, tileH: 2.2, hex: 0xe2dbd0, aoBot: 0.68, aoTop: 0.96,
  });
  fittedWalls(builder, LAYER.GARAGE, ring, plinthTop, eaveY, {
    bayW: 4.8, storeyH: tileH, originY: plinthTop, hex: 0xf4efe6, aoBot: 0.84, aoTop: 0.94, holes: b.holes, seedU: Math.floor(r * 6),
  });
  const parapetH = 1.15;
  builder.addRingWalls(LAYER.SANDSTONE, ring, eaveY, eaveY + parapetH, {
    tileW: 4.5, tileH: 2.0, hex: 0xe2d8c5, aoBot: 0.88, aoTop: 1.0, capTop: true, capLayer: LAYER.STONE, capHex: 0xa69f92, capTile: 7.0, holes: b.holes,
  });
}

// ============================================================================
// 2. NORTH-CAMPUS LAB / MEDICAL / LARGE FLAT RESEARCH HALL ARCHETYPE
//    Preserves flat/stepped silhouette: granite plinth, brick + mullioned glass bays,
//    heavy cedar-and-copper bracketed cornice, stepped parapet & copper clerestory monitors!
// ============================================================================
function addLabMedBlock(builder, b, frame, r, detailed, pathDist, ctx) {
  const ring = frame.ring;
  const base = b.base;
  const y0 = Math.min(base - 2.4, b.foundationBottom ?? Infinity);
  const wallH = Math.max(6.2, b.eave - base);
  const plinthH = Math.min(2.2, Math.max(1.3, wallH * 0.14));
  const plinthTop = base + plinthH;
  const eaveY = base + wallH;
  const bodyH = Math.max(3.6, eaveY - plinthTop);
  const stories = Math.max(1, Math.round(bodyH / 3.85));
  const tileH = bodyH / stories;
  const uOff = Math.floor(r * 10) * 0.5;
  const wallTint = tintVariant(0xf4eae0, r, 0.05);
  const useSandstoneMix = r > 0.62;

  builder.setBuilding(CLASS.academic, r);

  // 1. Dressed Sierra granite foundation plinth on the footprint; near walls stand 0.22 m behind it (hunt rule)
  const wallRing = detailed ? insetRing(ring, 0.22) : ring;
  builder.addRingWalls(LAYER.STONE, ring, y0, plinthTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xe3dcd1, aoBot: 0.68, aoTop: 0.96,
  });
  if (detailed) band(builder, LAYER.STONE, ring, wallRing, plinthTop, plinthTop, 0xe3dcd1, { front: false, top: true });

  // 2. Main rhythmic kiln-brick or warm sandstone-and-brick wall shell, window bays fitted to each wall run
  fittedWalls(builder, useSandstoneMix ? LAYER.SANDSTONE : LAYER.BRICK_WIN, wallRing, plinthTop, eaveY - 0.5, {
    bayW: 3.1, storeyH: tileH, originY: plinthTop, hex: wallTint, aoBot: 0.80, aoTop: 0.82, seedU: uOff * 2, holes: b.holes,
  });

  // 3. Heavy overhanging cedar-and-copper cornice + granite parapet + dark slate roof deck
  const corniceOk = eaveY - 0.5 - maxGroundOf(ctx, ring) >= LOW_ZONE;
  if (detailed) band(builder, LAYER.SANDSTONE, corniceOk ? offsetRing(ring, -0.35) : ring, wallRing, eaveY - 0.5, eaveY - 0.5, 0xd8cfbc, { front: false, bottom: true });
  builder.addRingWalls(LAYER.SANDSTONE, detailed && corniceOk ? offsetRing(ring, -0.35) : ring, eaveY - 0.5, eaveY + 0.95, {
    tileW: 4.5, tileH: 2.0, hex: 0xe6ddc9, aoBot: 0.82, aoTop: 1.0, capTop: true, capLayer: LAYER.SLATE, capHex: 0x5c6468, capTile: 5.0, holes: b.holes,
  });

  // 4. Rooftop Sierra clerestory lantern monitor with shallow hipped oxidized-copper roof (same silhouette in LOD-0 & LOD-1!)
  const minSpan = Math.min(frame.w, frame.d);
  const maxSpan = Math.max(frame.w, frame.d);
  if (minSpan >= 14 && maxSpan >= 20) {
    const alongX = frame.w >= frame.d;
    const monW = alongX ? frame.w * 0.44 : Math.min(12, frame.w * 0.42);
    const monD = alongX ? Math.min(12, frame.d * 0.42) : frame.d * 0.44;
    const monH = Math.min(3.0, Math.max(1.8, wallH * 0.16));
    const roofH = Math.min(2.6, Math.min(monW, monD) * 0.22);
    builder.addLocalBox(LAYER.CIVIC_GLASS, frame, 0, eaveY + 0.85, 0, monW, monH, monD, 0xf2ece2, 0, {
      mode: MODE.GLASS, tileW: 4.6, tileH: monH,
    });
    builder.addHippedRoof(LAYER.COPPER, frame, 0, eaveY + 0.85 + monH - 0.1, 0, monW, monD, roofH, {
      roofMode: MODE.METAL, overhang: 0.72, roofHex: 0xdbf0e6, flatTopFrac: 0.12,
    });
  }

  if (!detailed) return;

  // Heavy dark cedar eaves beam + sandstone corner & mid-wall architectural pilasters + recessed glazed lab bays
  builder.addRingWalls(LAYER.WOOD, offsetRing(ring, corniceOk ? -0.52 : 0.02), eaveY - 0.48, eaveY - 0.12, { hex: 0xe0ceb8 });
  for (const edge of frame.edges) {
    if (edge.len < 10) continue;
    const bays = Math.max(2, Math.floor(edge.len / 8.5));
    const bayStep = edge.len / bays;
    for (let i = 0; i <= bays; i++) {
      const u = -edge.len * 0.5 + i * bayStep;
      // pilasters: front face on the footprint line, 0.22 m proud of the inset wall
      const uu = Math.max(-edge.len * 0.5 + 0.36, Math.min(edge.len * 0.5 - 0.36, u)); // end pilasters stay on their wall
      const px = edge.mx + edge.tx * uu - edge.nx * 0.18;
      const pz = edge.mz + edge.tz * uu - edge.nz * 0.18;
      if (boxInside(ring, px, pz, edge.rotY, 0.68, 0.36)) builder.addBox(LAYER.SANDSTONE, px, plinthTop, pz, 0.68, bodyH - 0.4, 0.36, 0xe4dac6, edge.rotY);
      // Recessed tall mullioned bronze-and-cedar lab glazing on alternating wide bays
      if (i < bays && (useSandstoneMix || i % 2 === 1) && bayStep >= 6.5) {
        const bx = edge.mx + edge.tx * (u + bayStep * 0.5) - edge.nx * 0.17;
        const bz = edge.mz + edge.tz * (u + bayStep * 0.5) - edge.nz * 0.17;
        builder.addBox(LAYER.CIVIC_GLASS, bx, plinthTop + 0.4, bz, bayStep * 0.58, bodyH - 1.3, 0.22, 0xffffff, edge.rotY, {
          mode: MODE.GLASS, tileW: 4.8, tileH,
        });
      }
    }
  }

  addEntryCanopy(builder, frame, b, pathDist, ctx, plinthTop);
}

// ============================================================================
// 3. RESIDENCE HALL / ALPINE LODGE TOWER ARCHETYPE
//    (Argenta 30.7m, Nye 25.1m, Sierra 22.4m, Peavine 21.7m, Great Basin, Canada, Juniper)
//    Granite base, warm brick lower stories, corbeled cedar half-timber upper lodge
//    stories, mansard slate/copper roof crown, dormers, & warm dorm night schedule!
// ============================================================================
function addResidenceHall(builder, b, frame, r, detailed, pathDist, ctx) {
  const ring = frame.ring;
  const base = b.base;
  const y0 = Math.min(base - 2.4, b.foundationBottom ?? Infinity);
  const wallH = Math.max(8.5, b.eave - base);
  const plinthH = Math.min(2.2, Math.max(1.4, wallH * 0.10));
  const plinthTop = base + plinthH;
  const eaveY = base + wallH;
  const splitY = plinthTop + (eaveY - plinthTop) * 0.54;
  const uOff = Math.floor(r * 12) * 0.5;
  const brickTint = tintVariant(0xf4e8dc, r, 0.05);
  const timberTint = tintVariant(0xf7efe0, r, 0.04);
  const useCopper = r < 0.38;
  const roofLayer = useCopper ? LAYER.COPPER : LAYER.SLATE;
  const roofMode = useCopper ? MODE.METAL : MODE.MATTE;
  const roofHex = useCopper ? 0xdcf0e7 : 0xedf2f4;

  builder.setBuilding(CLASS.dorm, r);

  // 1. Battered Sierra granite plinth on the footprint; near lower walls stand 0.26 m behind it (hunt rule)
  const lowRing = detailed ? insetRing(ring, 0.26) : ring;
  builder.addRingWalls(LAYER.STONE, ring, y0, plinthTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xe3dcd0, aoBot: 0.68, aoTop: 0.96,
  });
  if (detailed) band(builder, LAYER.STONE, ring, lowRing, plinthTop, plinthTop, 0xe3dcd0, { front: false, top: true });

  // 2. Lower warm kiln-brick residential stories + upper corbeled half-timber alpine lodge stories (jettied out
  //    to the footprint line above the low zone), window bays fitted to each wall run
  const lowH = splitY - plinthTop;
  const lowStories = Math.max(1, Math.round(lowH / 3.4));
  fittedWalls(builder, LAYER.BRICK_WIN, lowRing, plinthTop, splitY, {
    bayW: 2.8, storeyH: lowH / lowStories, originY: plinthTop, hex: brickTint, aoBot: 0.80, aoTop: 0.78, seedU: uOff * 2, holes: b.holes,
  });

  const upperRing = ring;
  if (detailed) {
    const jetOk = splitY - 0.14 - maxGroundOf(ctx, ring) >= LOW_ZONE;
    band(builder, LAYER.WOOD, offsetRing(ring, jetOk ? -0.12 : 0), lowRing, splitY - 0.14, splitY + 0.28, 0xe6d4be, { bottom: true });
  }
  const hiH = eaveY - splitY;
  const hiStories = Math.max(1, Math.round(hiH / 3.4));
  fittedWalls(builder, LAYER.TIMBER_WIN, upperRing, splitY + (detailed ? 0.24 : 0), eaveY, {
    bayW: 2.8, storeyH: hiH / hiStories, originY: splitY + (detailed ? 0.24 : 0), hex: timberTint, aoBot: 0.82, aoTop: 0.76, seedU: uOff * 2 + 1, holes: b.holes,
  });

  // 3. Proportional Sierra mansard/hipped crown (capped to 3.4..4.8 m so 30 m towers stay stately!)
  const minSpan = Math.min(frame.w, frame.d);
  const roofRise = Math.max(3.2, Math.min(4.8, minSpan * 0.22));
  const roofInset = Math.min(minSpan * 0.28, Math.max(2.2, roofRise * 0.78));
  const eaveClear = eaveY - 0.06 - maxGroundOf(ctx, ring) >= LOW_ZONE;
  builder.addTaperedRoof(roofLayer, upperRing, eaveY - 0.06, eaveY + roofRise, {
    roofMode,
    soffitLayer: detailed && eaveClear ? LAYER.WOOD : null,
    insetBottom: !eaveClear ? 0.0 : detailed ? -0.78 : -0.25,
    insetTop: roofInset,
    roofHex,
    capHex: useCopper ? 0x528270 : 0x465055,
  });

  if (!detailed) return;

  // Heavy granite lower corner quoins (inside the footprint) & cedar upper corner timber posts + eave beam
  cornerPieces(builder, ring, LAYER.STONE, 0.44, 0.32, plinthTop, splitY - plinthTop, 0xe0d8ca);
  const py0 = Math.max(splitY, maxGroundOf(ctx, ring) + LOW_ZONE);
  if (eaveY - py0 > 0.3) for (const [vx, vz] of ring) builder.addBox(LAYER.WOOD, vx, py0, vz, 0.52, eaveY - py0, 0.52, 0xe8d5be);
  const beamOk = eaveY - 0.36 - maxGroundOf(ctx, ring) >= LOW_ZONE;
  builder.addRingWalls(LAYER.WOOD, offsetRing(upperRing, beamOk ? -0.40 : 0.02), eaveY - 0.36, eaveY + 0.08, { hex: 0xdecbb5 });

  // Half-timber gabled dormers along long roof edges + twin stone chimneys
  for (const edge of frame.edges) {
    if (edge.len < 13.0) continue;
    const nDorm = Math.min(4, Math.max(1, Math.floor((edge.len - 5) / 9.5)));
    const step = (edge.len - 6) / nDorm;
    for (let i = 0; i < nDorm; i++) {
      const u = -edge.len * 0.5 + 3 + (i + 0.5) * step;
      const wx = edge.mx + edge.tx * u - edge.nx * 1.1;
      const wz = edge.mz + edge.tz * u - edge.nz * 1.1;
      const dFrame = { toWorld: (lx, lz) => [wx + edge.tx * lx + edge.nx * lz, wz + edge.tz * lx + edge.nz * lz], rotY: edge.rotY };
      builder.addLocalBox(LAYER.TIMBER_WIN, dFrame, 0, eaveY + 0.3, 0, 2.0, 2.0, 2.1, 0xf6eedf, 0, { tileW: 4.0, tileH: 2.4 });
      builder.addLocalGable(LAYER.TIMBER_WIN, roofLayer, dFrame, 0, eaveY + 2.3, 0, 2.25, 1.1, 2.3, 0xf2e7d2, roofHex, 0, roofMode);
    }
  }
  const chOff = Math.min(frame.hw * 0.42, 8);
  builder.addLocalBox(LAYER.STONE, frame, chOff, eaveY + roofRise - 0.8, 0, 1.4, 2.8, 1.4, 0xdad2c4);
  builder.addLocalBox(LAYER.SANDSTONE, frame, chOff, eaveY + roofRise + 1.95, 0, 1.65, 0.24, 1.65, 0xe8dfd0);

  addEntryCanopy(builder, frame, b, pathDist, ctx, plinthTop);
}

// ============================================================================
// 4. STANDARD CAMPUS ACADEMIC HALL / PAVILION (Signature Direction C!)
// ============================================================================
function addAcademicHall(builder, b, frame, r, detailed, pathDist, ctx, isPavilion) {
  const ring = frame.ring;
  const base = b.base;
  const y0 = Math.min(base - 2.4, b.foundationBottom ?? Infinity);
  const wallH = Math.max(3.0, b.eave - base);
  const useCopper = r < 0.34 || b.roof === 'hipped';
  const roofLayer = useCopper ? LAYER.COPPER : LAYER.SLATE;
  const roofMode = useCopper ? MODE.METAL : MODE.MATTE;
  const roofHex = useCopper ? 0xdcf0e7 : 0xeef2f3;

  builder.setBuilding(buildingClass(b), r);

  if (isPavilion) {
    const plinthTop = base + 0.72;
    builder.addRingWalls(LAYER.STONE, ring, y0, plinthTop, {
      tileW: 3.5, tileH: 2.0, hex: 0xe0d8ca, capTop: true, capLayer: LAYER.STONE, capHex: 0xc2b9a8,
    });
    const postH = Math.max(2.6, wallH - 0.7);
    if (detailed) {
      for (const [vx, vz] of offsetRing(ring, 0.25)) {
        builder.addBox(LAYER.WOOD, vx, plinthTop, vz, 0.32, postH, 0.32, 0xe8d5be);
      }
    }
    const rise = Math.max(1.8, Math.min(3.2, Math.min(frame.w, frame.d) * 0.32));
    const pavClear = plinthTop + postH - 0.1 - maxGroundOf(ctx, ring) >= LOW_ZONE;
    builder.addTaperedRoof(roofLayer, ring, plinthTop + postH - 0.1, plinthTop + postH + rise, {
      roofMode, insetBottom: pavClear ? -0.7 : 0.0, insetTop: Math.min(frame.w, frame.d) * 0.40, roofHex,
      soffitLayer: pavClear ? LAYER.WOOD : null,
    });
    return;
  }

  const plinthH = wallH >= 13 ? 1.85 : wallH >= 8 ? 1.45 : 1.10;
  const plinthTop = base + plinthH;
  const eaveY = base + wallH;
  const remH = Math.max(2.4, eaveY - plinthTop);
  const uOff = Math.floor(r * 10) * 0.5;

  // 1. Rugged Sierra granite foundation plinth on the footprint; near walls stand 0.26 m behind it (hunt rule)
  const lowRing = detailed ? insetRing(ring, 0.26) : ring;
  builder.addRingWalls(LAYER.STONE, ring, y0, plinthTop, {
    tileW: 3.6, tileH: 2.2, hex: 0xe3dcd0, aoBot: 0.68, aoTop: 0.96,
  });
  if (detailed) band(builder, LAYER.STONE, ring, lowRing, plinthTop, plinthTop, 0xe3dcd0, { front: false, top: true });

  // 2. Brick lower + corbeled half-timber upper (for taller halls, jettied out to the footprint line above the
  //    low zone) or brick/half-timber single body; window bays fitted to each wall run
  let upperRing = ring;
  let midY = eaveY;
  if (remH >= 6.8) {
    midY = plinthTop + remH * 0.52;
    const sLow = Math.max(3.3, (midY - plinthTop) / Math.max(1, Math.round((midY - plinthTop) / 3.6)));
    fittedWalls(builder, LAYER.BRICK_WIN, lowRing, plinthTop, midY, {
      bayW: 2.9, storeyH: sLow, originY: plinthTop, hex: tintVariant(0xf6eae0, r, 0.05), aoBot: 0.80, aoTop: 0.76, seedU: uOff * 2, holes: b.holes,
    });
    upperRing = ring;
    if (detailed) {
      const jetOk = midY - 0.12 - maxGroundOf(ctx, ring) >= LOW_ZONE;
      band(builder, LAYER.WOOD, offsetRing(ring, jetOk ? -0.1 : 0), lowRing, midY - 0.12, midY + 0.26, 0xe4d0b8, { bottom: true });
    }
    const y0u = midY + (detailed ? 0.24 : 0);
    fittedWalls(builder, LAYER.TIMBER_WIN, upperRing, y0u, eaveY, {
      bayW: 2.9, storeyH: Math.max(3.3, (eaveY - midY) / Math.max(1, Math.round((eaveY - midY) / 3.6))), originY: y0u,
      hex: tintVariant(0xf7efe0, r, 0.04), aoBot: 0.82, aoTop: 0.76, seedU: uOff * 2 + 1, holes: b.holes,
    });
  } else {
    const layer = r < 0.52 ? LAYER.BRICK_WIN : LAYER.TIMBER_WIN;
    if (detailed && lowRing !== ring) band(builder, LAYER.WOOD, ring, lowRing, eaveY - 0.07, eaveY - 0.07, 0xd2beaa, { front: false, bottom: true });
    fittedWalls(builder, layer, lowRing, plinthTop, eaveY, {
      bayW: 2.9, storeyH: Math.max(3.3, remH / Math.max(1, Math.round(remH / 3.6))), originY: plinthTop,
      hex: tintVariant(0xf5ecdf, r, 0.05), aoBot: 0.80, aoTop: 0.76, seedU: uOff * 2, holes: b.holes,
    });
  }

  // 3. Steep Sierra slate or oxidized-copper hipped/tapered roof crown (matched silhouette in LOD-0 & LOD-1!)
  const minSpan = Math.min(frame.w, frame.d);
  const roofRise = Math.max(2.8, Math.min(5.6, minSpan * 0.25 + (b.top - b.eave) * 0.4));
  const roofInset = Math.min(minSpan * 0.34, Math.max(2.2, roofRise * 0.88));
  const eaveClear = eaveY - 0.06 - maxGroundOf(ctx, ring) >= LOW_ZONE;
  builder.addTaperedRoof(roofLayer, upperRing, eaveY - 0.06, eaveY + roofRise, {
    roofMode,
    soffitLayer: detailed && eaveClear ? LAYER.WOOD : null,
    insetBottom: !eaveClear ? 0.0 : detailed ? -0.82 : -0.25,
    insetTop: roofInset,
    roofHex,
    capHex: useCopper ? 0x50806e : 0x454f54,
  });

  if (!detailed) return;

  // Heavy dark cedar corner posts (inside the footprint below the jetty, on it above) + eave beam + copper ridge
  // + chimney + roof dormers + entry canopy
  cornerPieces(builder, ring, LAYER.WOOD, 0.42, 0.30, plinthTop, midY - plinthTop, 0xe8d5c0);
  if (midY < eaveY - 0.3) {
    const py0 = Math.max(midY, maxGroundOf(ctx, ring) + LOW_ZONE);
    if (eaveY - py0 > 0.3) for (const [vx, vz] of upperRing) builder.addBox(LAYER.WOOD, vx, py0, vz, 0.46, eaveY - py0, 0.46, 0xe8d5c0);
  }
  const beamOk = eaveY - 0.34 - maxGroundOf(ctx, ring) >= LOW_ZONE;
  builder.addRingWalls(LAYER.WOOD, offsetRing(upperRing, beamOk ? -0.32 : 0.02), eaveY - 0.34, eaveY + 0.08, { hex: 0xdecbb5 });

  const alongX = frame.w >= frame.d;
  const ridgeLen = Math.max(2.5, (alongX ? frame.w : frame.d) - roofInset * 2.1);
  if (minSpan >= 7.5) {
    builder.addLocalBox(LAYER.COPPER, frame, 0, eaveY + roofRise - 0.04, 0, alongX ? ridgeLen : 0.40, 0.42, alongX ? 0.40 : ridgeLen, 0x9ac4b2, 0, { mode: MODE.METAL });
    const chU = (alongX ? 1 : 0) * Math.min(frame.hw * 0.44, ridgeLen * 0.36);
    const chV = (alongX ? 0 : 1) * Math.min(frame.hd * 0.44, ridgeLen * 0.36);
    builder.addLocalBox(LAYER.STONE, frame, chU, eaveY + roofRise - 1.0, chV, 1.3, 2.9, 1.3, 0xd8d0c2);
    builder.addLocalBox(LAYER.SANDSTONE, frame, chU, eaveY + roofRise + 1.85, chV, 1.55, 0.22, 1.55, 0xe8dfd0);
  }

  for (const edge of frame.edges) {
    if (edge.len < 13.0) continue;
    const nDorm = Math.min(3, Math.max(1, Math.floor((edge.len - 5) / 9.5)));
    const step = (edge.len - 6) / nDorm;
    for (let i = 0; i < nDorm; i++) {
      const u = -edge.len * 0.5 + 3 + (i + 0.5) * step;
      const wx = edge.mx + edge.tx * u - edge.nx * 1.1;
      const wz = edge.mz + edge.tz * u - edge.nz * 1.1;
      const dFrame = { toWorld: (lx, lz) => [wx + edge.tx * lx + edge.nx * lz, wz + edge.tz * lx + edge.nz * lz], rotY: edge.rotY };
      builder.addLocalBox(LAYER.TIMBER_WIN, dFrame, 0, eaveY + 0.3, 0, 1.9, 1.9, 2.1, 0xf6eedf, 0, { tileW: 3.8, tileH: 2.3 });
      builder.addLocalGable(LAYER.TIMBER_WIN, roofLayer, dFrame, 0, eaveY + 2.2, 0, 2.15, 1.08, 2.25, 0xf2e7d2, roofHex, 0, roofMode);
    }
  }

  addEntryCanopy(builder, frame, b, pathDist, ctx, plinthTop);
}

// ============================================================================
// 5. SURROUNDING 3,517 CONTEXT BUILDINGS (Simpler Sierra Tier 2, Single-Pass Base + Additive Near Detail)
//    Base walls & lidar roofModel(b) emit ONCE into the permanent static vertex range, while
//    near-tier parapets & cedar eave fascias emit into per-chunk additive LOD ranges so distance
//    switching produces literally ZERO silhouette/color pop AND halves cold-load build time!
// ============================================================================
function addContextBase(builder, b, r, campusRing, heightAt) {
  const ring = ensureCCW(b.fp);
  if (ring.length < 3) return null;
  const wallH = Math.max(2.2, b.eave - b.base);
  const y0 = Math.min(b.base - 1.6, b.foundationBottom ?? Infinity);
  const cls = buildingClass(b);
  builder.setBuilding(cls, r);

  const isGarage = (b.kind === 'parking' || PARKING_RE.test(b.name || '')) && wallH >= 7.5;
  const isSmall = SMALL_KINDS.has(b.kind) || wallH < 2.8;
  const isHouse = HOUSE_KINDS.has(b.kind) || (b.kind === 'yes' && wallH < 7.5);
  const r2 = hashStr(b.id + 'r');

  // bay width and storey height per kind (lane M): houses have narrower bays and lower storeys
  let wallLayer, bayW = 3.0, storeyT = 3.4, wallHex = 0xeee5d6;
  if (isGarage) {
    wallLayer = LAYER.GARAGE; bayW = 4.75; storeyT = 3.1; wallHex = 0xe8e2d8;
  } else if (isSmall) {
    wallLayer = r < 0.5 ? LAYER.STONE : LAYER.WOOD; bayW = 2.1; storeyT = 3.0; wallHex = 0xdad0be;
  } else if (isHouse) {
    wallLayer = r < 0.56 ? LAYER.TIMBER_WIN : r < 0.84 ? LAYER.BRICK_WIN : LAYER.SANDSTONE;
    bayW = 2.5 + hashStr(b.id + 'b') * 0.5; storeyT = 3.0;
    wallHex = tintVariant(wallLayer === LAYER.BRICK_WIN ? 0xebd9cc : 0xefe5d4, r, 0.08);
  } else {
    wallLayer = r < 0.45 ? LAYER.BRICK_WIN : r < 0.76 ? LAYER.SANDSTONE : LAYER.TIMBER_WIN;
    bayW = 2.8 + hashStr(b.id + 'b') * 0.6; storeyT = SHOP_KINDS.has(b.kind) || b.kind === 'office' ? 3.5 : 3.3;
    wallHex = tintVariant(wallLayer === LAYER.BRICK_WIN ? 0xe8d6c8 : 0xeae0cf, r, 0.07);
  }
  // storey grid starts at the highest ground along the walls (sloped plots: no half-buried window row)
  let gTop = -Infinity;
  for (const [x, z] of ring) gTop = Math.max(gTop, heightAt(x, z));
  const originY = Math.min(b.eave - 2.6, Math.max(b.base, gTop - 0.15));
  const storeyH = fitStorey(Math.max(2.6, b.eave - originY), storeyT);

  const model = roofModel(b);
  const roofLayer = (model.regions && r2 < 0.14) ? LAYER.COPPER : LAYER.SLATE;
  const roofMode = roofLayer === LAYER.COPPER ? MODE.METAL : MODE.MATTE;
  const roofHex = roofLayer === LAYER.COPPER ? 0xcce2d8 : (r2 < 0.55 ? 0xd8dedf : 0xc6b4a4);

  // walls stand CTX_INSET inside the footprint (the close-detail base course sits on the footprint line);
  // roofs keep the full footprint, so every roof overhangs its walls a little
  const inner = (isSmall || wallH < 2.8) ? ring : insetRing(ring, CTX_INSET);
  if (wallLayer === LAYER.STONE || wallLayer === LAYER.WOOD || wallLayer === LAYER.SANDSTONE) {
    builder.addRingWalls(wallLayer, model.lines.length ? insertCreases(inner, model.lines, model) : inner, y0, b.eave, {
      tileW: 4.2, tileH: 3.0, hex: wallHex, aoBot: 0.72, aoTop: 0.90, uOffset: Math.floor(r * 8) * 0.5,
      holes: b.holes, topFn: model.regions ? model.h : null,
    });
  } else {
    fittedWalls(builder, wallLayer, inner, y0, b.eave, {
      bayW, storeyH, originY, hex: wallHex, aoBot: 0.72, aoTop: 0.90, seedU: Math.floor(r * 8),
      holes: b.holes, topFn: model.regions ? model.h : null, lines: model.lines, model,
    });
  }

  if (!model.regions) {
    builder.addFlatCap(roofLayer, ring, b.eave, roofHex, 5.5, b.holes, false, roofMode);
  } else {
    const uvRing = ring.map(([x, z]) => model.toUV(x, z));
    for (const reg of model.regions) {
      let pts = uvRing;
      for (const [a, bb, c] of reg) {
        pts = clipPoly(pts, a, bb, c);
        if (pts.length < 3) break;
      }
      if (pts.length < 3) continue;
      const rRing = pts.map(([U, V]) => model.fromUV(U, V));
      builder.addFlatCap(roofLayer, rRing, model.h, roofHex, 3.8, null, false, roofMode);
    }
  }

  // Return lightweight descriptor only if this context building qualifies for additive near-tier detail
  const needParapet = !model.regions && !isSmall && wallH >= 5.5 && ring.length <= 20;
  const needFascia = !isSmall && !isHouse && wallH >= 8.0 && ring.length <= 16;
  const near = (needParapet || needFascia) ? { ring, eave: b.eave, cls, r, needParapet, needFascia } : null;
  // close-detail spec (lane M), emitted lazily near the player
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of ring) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  const close = {
    b, ring, inner, cls, r, isHouse, isSmall, isGarage, isShop: SHOP_KINDS.has(b.kind), campusRing,
    flat: !model.regions, hasParapet: needParapet, model: model.regions ? model : null,
    roofLayer, roofMode, roofHex, wallLayer, wallHex, storeyH, originY, storeys: Math.max(1, Math.round((b.eave - originY) / storeyH)),
    area: Math.abs(signedArea(ring)), bbox: [minX, minZ, maxX, maxZ], gMin: b.base,
  };
  return { near, close };
}

function signedArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}

function addContextDetail(builder, item) {
  builder.setBuilding(item.cls, item.r);
  if (item.needParapet) {
    builder.addRingWalls(LAYER.SANDSTONE, item.ring, item.eave, item.eave + 0.55, {
      tileW: 5.0, tileH: 2.0, hex: 0xddd3c0, aoBot: 0.88, aoTop: 1.0,
    });
  }
  if (item.needFascia) {
    builder.addRingWalls(LAYER.WOOD, offsetRing(item.ring, -0.18), item.eave - 0.34, item.eave + 0.04, { hex: 0xdccab4 });
  }
}

/**
 * Build the whole-map Direction C buildings system into ONE single BufferGeometry / THREE.Mesh
 * (1 draw call total, matching classic's 1 building draw call!) with a dynamic Uint32Array index
 * buffer that switches 38 spatial chunks cleanly across hysteresis LOD bands while walking/riding.
 */
export function createRealmBuildingsP2(ctx, archMat, hidden, extraPropsFn = null) {
  const t0 = performance.now();
  const { world } = ctx;
  const pathDist = buildPathIndex(world);

  const masterB = new RealmP2Builder('realm-buildings');
  const campusGroups = new Map();
  const CTX_CELL = 560;
  const ctxGroups = new Map();

  const getGroup = (map, key, isCampus) => {
    let g = map.get(key);
    if (!g) {
      g = { key, isCampus, items: [], minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      map.set(key, g);
    }
    return g;
  };

  const counts = { campus: 0, parking: 0, labMed: 0, dorm: 0, academic: 0, pavilion: 0, context: 0 };
  const closeSpecs = [];
  const streetDist = buildStreetIndex(world);

  // Pass 1: Emit all permanent static geometry (skyline + optional campus props + 3,517 context base shells)
  for (const s of world.meta.skyline || []) {
    let base = Infinity;
    for (const [x, z] of s.fp) base = Math.min(base, ctx.heightAt(x, z));
    const r = hashStr(s.id);
    masterB.setBuilding(CLASS.other, r);
    const ring = ensureCCW(s.fp);
    masterB.addRingWalls(r < 0.5 ? LAYER.SANDSTONE : LAYER.BRICK_WIN, ring, base - 2, base + s.height, {
      tileW: 8.5, tileH: 4.0, hex: 0xd8cfc0, aoBot: 0.78, aoTop: 0.94, capTop: true, capLayer: LAYER.SLATE, capHex: 0x62686c,
    });
  }

  let propsTris = 0;
  if (typeof extraPropsFn === 'function') {
    propsTris = extraPropsFn(ctx, masterB) || 0;
  }

  for (const b of world.buildings) {
    if (hidden.has(b.id)) continue;
    if (!b.fp || b.fp.length < 3) continue;
    const { cx, cz, area } = centroidAndArea(b.fp);
    const r = hashStr(b.id);

    if (b.campus) {
      const qk = (cx < 0 ? 'w' : 'e') + (cz < -150 ? 'n' : 's');
      const g = getGroup(campusGroups, qk, true);
      if (cx < g.minX) g.minX = cx; if (cx > g.maxX) g.maxX = cx;
      if (cz < g.minZ) g.minZ = cz; if (cz > g.maxZ) g.maxZ = cz;
      counts.campus++;
      const ring = ensureCCW(b.fp);
      const frame = analyzeFootprint(ring, [0.21, 0.98]);
      const type = classifyCampusBuilding(b, area, cz);
      if (type === 'parking') counts.parking++;
      else if (type === 'lab-med') counts.labMed++;
      else if (type === 'dorm') counts.dorm++;
      else if (type === 'pavilion') counts.pavilion++;
      else counts.academic++;
      g.items.push({ b, frame, r, type });
      if (type === 'lab-med') {
        // close tier: rooftop plant on the flat roof (parapet top), clear of the clerestory monitor
        const wallH = Math.max(6.2, b.eave - b.base);
        const minSpan = Math.min(frame.w, frame.d), maxSpan = Math.max(frame.w, frame.d);
        const alongX = frame.w >= frame.d;
        const mon = minSpan >= 14 && maxSpan >= 20
          ? { w: alongX ? frame.w * 0.44 : Math.min(12, frame.w * 0.42), d: alongX ? Math.min(12, frame.d * 0.42) : frame.d * 0.44 }
          : null;
        const spec = { b, ring, frame, roofY: b.base + wallH + 0.95, mon, cls: CLASS.academic, r };
        if (frame.area >= 250) closeSpecs.push({ cx, cz, emit: (B) => emitCampusRoofPlant(B, spec) });
      }
    } else {
      const gx = Math.floor(cx / CTX_CELL);
      const gz = Math.floor(cz / CTX_CELL);
      const g = getGroup(ctxGroups, `${gx}_${gz}`, false);
      if (cx < g.minX) g.minX = cx; if (cx > g.maxX) g.maxX = cx;
      if (cz < g.minZ) g.minZ = cz; if (cz > g.maxZ) g.maxZ = cz;
      counts.context++;
      const det = addContextBase(masterB, b, r, world.meta.campus, ctx.heightAt);
      if (det?.near) g.items.push(det.near);
      if (det?.close) {
        const spec = det.close;
        closeSpecs.push({ cx, cz, emit: (B) => emitContextDetail(B, spec, streetDist, ctx.heightAt) });
      }
    }
  }
  const staticVerts = masterB.vertexCount;

  // Pass 2: Emit contiguous vertex slices for campus quadrants (near + matched far) & Tier-2 additive near details
  const chunks = [];
  let campusNearVerts = 0, campusFarVerts = 0, ctxDetailVerts = 0;

  const emitCampusItem = (item, detailed) => {
    const { b, frame, r, type } = item;
    if (type === 'parking') addParkingComplex(masterB, b, frame, r, detailed);
    else if (type === 'lab-med') addLabMedBlock(masterB, b, frame, r, detailed, detailed ? pathDist : null, ctx);
    else if (type === 'dorm') addResidenceHall(masterB, b, frame, r, detailed, detailed ? pathDist : null, ctx);
    else if (type === 'pavilion') addAcademicHall(masterB, b, frame, r, detailed, null, ctx, true);
    else addAcademicHall(masterB, b, frame, r, detailed, detailed ? pathDist : null, ctx, false);
  };

  for (const g of campusGroups.values()) {
    const nearStart = masterB.vertexCount;
    for (const item of g.items) emitCampusItem(item, true);
    const nearLen = masterB.vertexCount - nearStart;

    const farStart = masterB.vertexCount;
    for (const item of g.items) emitCampusItem(item, false);
    const farLen = masterB.vertexCount - farStart;

    campusNearVerts += nearLen;
    campusFarVerts += farLen;
    chunks.push({
      key: g.key,
      isCampus: true,
      minX: g.minX, maxX: g.maxX, minZ: g.minZ, maxZ: g.maxZ,
      nearStart, nearLen, farStart, farLen,
      isNear: true,
    });
  }

  for (const g of ctxGroups.values()) {
    const detailStart = masterB.vertexCount;
    for (const det of g.items) addContextDetail(masterB, det);
    const detailLen = masterB.vertexCount - detailStart;
    ctxDetailVerts += detailLen;
    chunks.push({
      key: g.key,
      isCampus: false,
      minX: g.minX, maxX: g.maxX, minZ: g.minZ, maxZ: g.maxZ,
      detailStart, detailLen,
      isNear: false,
    });
  }

  // Build ONE unified BufferGeometry + ONE preallocated dynamic Uint32Array index buffer (1 draw call total!)
  // Lane M: the geometry ends with a fixed pool for close detail near the player (filled lazily per cell).
  let quality = ctx.quality || 'high';
  const poolVerts = (CLOSE[quality] || CLOSE.medium).poolTris * 3;
  const { geo, V0 } = buildPooledGeometry(masterB, poolVerts);
  const maxIndices = staticVerts + ctxDetailVerts + chunks.reduce((s, ch) => s + (ch.isCampus ? Math.max(ch.nearLen, ch.farLen) : 0), 0);
  const dynIdx = new Uint32Array(Math.max(3, maxIndices + poolVerts));
  const idxAttr = new THREE.BufferAttribute(dynIdx, 1);
  idxAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setIndex(idxAttr);

  let activeIndices = 0;
  let baseK = 0;
  let poolUsed = 0;
  let fullPending = false;
  function writePoolIndices(partial) {
    for (let v = 0; v < poolUsed; v++) dynIdx[baseK + v] = V0 + v;
    activeIndices = baseK + poolUsed;
    if (partial && !fullPending) {
      idxAttr.clearUpdateRanges();
      idxAttr.addUpdateRange(baseK, Math.max(1, poolUsed));
    }
    idxAttr.needsUpdate = true;
    geo.setDrawRange(0, activeIndices);
  }
  function rebuildActiveIndices() {
    let k = 0;
    for (let v = 0; v < staticVerts; v++) dynIdx[k++] = v;
    for (const ch of chunks) {
      if (ch.isCampus) {
        const s = ch.isNear ? ch.nearStart : ch.farStart;
        const e = s + (ch.isNear ? ch.nearLen : ch.farLen);
        for (let v = s; v < e; v++) dynIdx[k++] = v;
      } else if (ch.isNear && ch.detailLen > 0) {
        const s = ch.detailStart, e = s + ch.detailLen;
        for (let v = s; v < e; v++) dynIdx[k++] = v;
      }
    }
    baseK = k;
    idxAttr.clearUpdateRanges();
    fullPending = true; // cleared after the next upload (mesh.onBeforeRender runs after geometry upload)
    writePoolIndices(false);
  }
  rebuildActiveIndices();
  const closePool = createClosePool({
    geo, V0, poolVerts, specs: closeSpecs, quality,
    onPoolChanged(used) { poolUsed = used; writePoolIndices(true); },
  });

  const mesh = new THREE.Mesh(geo, archMat);
  mesh.name = 'realm-buildings';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  // Refresh Milestone 2's shared HOUR uniform twice a second (matching src/world/buildings.js contract!)
  let lastHour = -1e9;
  mesh.onBeforeRender = () => {
    fullPending = false;
    const now = performance.now();
    if (now - lastHour > 500) {
      lastHour = now;
      HOUR.value = ctx.renoHours();
    }
  };

  let lastX = 1e9, lastZ = 1e9;

  function update(px, pz, force = false) {
    if (!force && Math.hypot(px - lastX, pz - lastZ) < 12) return;
    lastX = px; lastZ = pz;
    const th = LOD_THRESH[quality] || LOD_THRESH.medium;
    let changed = false;
    for (const ch of chunks) {
      const dx = px < ch.minX ? ch.minX - px : px > ch.maxX ? px - ch.maxX : 0;
      const dz = pz < ch.minZ ? ch.minZ - pz : pz > ch.maxZ ? pz - ch.maxZ : 0;
      const dist = Math.hypot(dx, dz);
      const dIn = ch.isCampus ? th.campusIn : th.ctxIn;
      const dOut = ch.isCampus ? th.campusOut : th.ctxOut;
      if (!ch.isNear && dist <= dIn) { ch.isNear = true; changed = true; }
      else if (ch.isNear && dist >= dOut) { ch.isNear = false; changed = true; }
    }
    // pool first: its partial index upload must never replace a pending full upload after a chunk switch
    closePool.update(px, pz);
    if (changed) rebuildActiveIndices();
  }

  function getLodSummary() {
    let campusNear = 0, ctxNear = 0;
    for (const ch of chunks) {
      if (ch.isCampus) { if (ch.isNear) campusNear++; }
      else if (ch.isNear) ctxNear++;
    }
    return {
      campusNear,
      campusTotal: campusGroups.size,
      ctxNear,
      ctxTotal: ctxGroups.size,
      activeTris: (activeIndices / 3) | 0,
      ...closePool.summary(),
    };
  }

  const onQuality = (e) => {
    const qn = e?.detail?.quality ?? ctx.quality;
    if (qn === quality) return;
    quality = qn;
    closePool.setQuality(qn);
    if (lastX < 1e8) update(lastX, lastZ, true);
  };
  ctx.events?.addEventListener?.('quality', onQuality);

  ctx.scene.add(mesh);

  return {
    mesh,
    nightUniform: NIGHT,
    update,
    getLodSummary,
    // evidence tools: emit every building's close detail into one builder (docs/night/c-buildings/check.mjs)
    emitAllClose(B) { for (const sp of closeSpecs) sp.emit(B); },
    dispose() {
      ctx.events?.removeEventListener?.('quality', onQuality);
      ctx.scene.remove(mesh);
      geo.dispose();
    },
    stats: {
      counts,
      chunkCount: chunks.length,
      campusChunks: campusGroups.size,
      ctxChunks: ctxGroups.size,
      totalNearTris: Math.round((staticVerts + campusNearVerts + ctxDetailVerts) / 3),
      totalFarTris: Math.round((staticVerts + campusFarVerts) / 3),
      propsTris,
      buildMs: Math.round(performance.now() - t0),
    },
  };
}
