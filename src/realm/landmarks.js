// Hand-crafted Morrill Hall, Mackay School of Mines (+ John Mackay statue),
// and Manzanita Lake shoreline treatments for Directions A, B, and C.
// Every landmark sits on its real OSM footprint and honors real lidar heights & silhouette cues.

import {
  analyzeFootprint,
  buildingHeights,
  resolveBuilding,
  resolveArea,
  groundY,
  ensureCCW,
  offsetRing,
} from '../landmarks/lib.js';
import { RealmMeshBuilder } from './mesh.js';

export const HANDCRAFTED_IDS = new Set(['w354410145', 'w1424892094', 'w354410110']);

function addStairs(builder, bucket, frame, lx, y0, y1, zStart, width, depth, steps, hex, dirSign = 1) {
  const stepH = (y1 - y0) / steps;
  const stepD = depth / steps;
  for (let i = 0; i < steps; i++) {
    const h = (steps - i) * stepH;
    const z = zStart + dirSign * (i + 0.5) * stepD;
    builder.addLocalBox(bucket, frame, lx, y0, z, width, h, stepD + 0.04, hex, 0, { tileW: 3.0, tileH: 2.0 });
  }
}

function addMackayStatue(builder, ctx, frame, portFrontZ, baseY, dir) {
  const places = ctx.world?.places || [];
  const poi = places.find((p) => p.kind === 'poi' && p.name && p.name.toLowerCase().includes('john mackay'));
  let statLx = 0;
  let statZ = portFrontZ + 6.4;
  if (poi && Number.isFinite(poi.x) && Number.isFinite(poi.z)) {
    const [plx, plz] = frame.toLocal(poi.x, poi.z);
    if (Math.hypot(plx, plz - portFrontZ) < 35) { statLx = plx; statZ = plz; }
  }
  const [swx, swz] = frame.toWorld(statLx, statZ);
  const gnd = groundY(ctx, swx, swz, baseY);
  const pY0 = gnd + 0.04;

  // Paved plaza apron connecting stairs to statue
  const apronHex = dir === 'a' ? 0xaba290 : dir === 'b' ? 0x9c5944 : 0x9e9585;
  builder.addLocalBox('stone', frame, statLx * 0.4, gnd - 0.14, (portFrontZ + statZ) * 0.5 + 0.8, 17.0, 0.24, Math.max(9.0, Math.abs(statZ - portFrontZ) + 4.4), apronHex, 0, { tileW: 3.6, tileH: 3.6 });

  // Stepped granite pedestal
  builder.addLocalBox('stone', frame, statLx, pY0, statZ, 2.9, 0.28, 2.9, 0xd8d0c2);
  builder.addLocalBox('stone', frame, statLx, pY0 + 0.28, statZ, 2.15, 0.26, 2.15, 0xe4dccd);
  const pedBaseY = pY0 + 0.54;
  const pedH = 2.05;
  builder.addLocalBox('stone', frame, statLx, pedBaseY, statZ, 1.38, pedH, 1.38, 0xd9d1c2);
  builder.addLocalBox('trim', frame, statLx, pedBaseY + pedH - 0.12, statZ, 1.62, 0.22, 1.62, 0xe8e0d0);
  // Bronze front plaque
  builder.addLocalBox('metal', frame, statLx, pedBaseY + 1.05, statZ + 0.72, 0.72, 0.64, 0.08, 0x5c4c38);

  // Bronze founder statue figure (preserving Gutzon Borglum's silhouette: standing miner with ore specimen)
  const figY = pedBaseY + pedH + 0.1;
  const bronze = 0x35403c;
  builder.addLocalBox('metal', frame, statLx, figY, statZ, 1.06, 0.18, 0.96, bronze);
  builder.addLocalCyl('metal', frame, statLx - 0.18, figY + 0.18, statZ + 0.03, 0.11, 0.13, 1.15, 8, bronze);
  builder.addLocalCyl('metal', frame, statLx + 0.18, figY + 0.18, statZ - 0.02, 0.11, 0.13, 1.15, 8, bronze);
  builder.addLocalBox('metal', frame, statLx, figY + 1.26, statZ, 0.60, 0.86, 0.36, bronze);
  builder.addLocalCyl('metal', frame, statLx - 0.36, figY + 1.54, statZ + 0.10, 0.09, 0.10, 0.52, 7, bronze);
  builder.addLocalCyl('metal', frame, statLx + 0.36, figY + 1.36, statZ + 0.04, 0.09, 0.10, 0.68, 7, bronze);
  builder.addLocalCyl('metal', frame, statLx, figY + 2.10, statZ, 0.18, 0.15, 0.34, 8, bronze);

  // Twin flanking stone lanterns (A), campus iron lamps (B), or granite-and-copper beacons (C)
  for (const sx of [-4.2, 4.2]) {
    const lx = statLx + sx;
    const lz = statZ + 0.9;
    const [wx, wz] = frame.toWorld(lx, lz);
    const ly = groundY(ctx, wx, wz, gnd);
    if (dir === 'a') {
      // Carved stone pagoda lantern
      builder.addLocalBox('stone', frame, lx, ly, lz, 1.05, 0.32, 1.05, 0xd4ccbe);
      builder.addLocalCyl('stone', frame, lx, ly + 0.32, lz, 0.24, 0.30, 1.35, 8, 0xdad2c4);
      builder.addLocalBox('stone', frame, lx, ly + 1.67, lz, 0.86, 0.16, 0.86, 0xd4ccbe);
      builder.addLocalBox('glow', frame, lx, ly + 1.83, lz, 0.52, 0.58, 0.52, 0xffcc72);
      builder.addLocalBox('stone', frame, lx, ly + 2.41, lz, 1.12, 0.22, 1.12, 0xccc4b6);
      builder.addLocalBox('roofMain', frame, lx, ly + 2.63, lz, 0.72, 0.30, 0.72, 0xc8d2cc);
    } else if (dir === 'b') {
      // Ornate dark-iron heritage plaza lamp on granite bollard
      builder.addLocalBox('stone', frame, lx, ly, lz, 0.92, 0.68, 0.92, 0xd8d0c2);
      builder.addLocalCyl('metal', frame, lx, ly + 0.68, lz, 0.08, 0.13, 2.35, 8, 0x2c3035);
      builder.addLocalBox('glow', frame, lx, ly + 3.03, lz, 0.36, 0.44, 0.36, 0xffd584);
      builder.addLocalBox('metal', frame, lx, ly + 3.47, lz, 0.48, 0.16, 0.48, 0x2c3035);
    } else {
      // Sierra granite pedestal + hanging copper lantern bracket
      builder.addLocalBox('stone', frame, lx, ly, lz, 1.05, 1.25, 1.05, 0xd4ccc0);
      builder.addLocalBox('wood', frame, lx, ly + 1.25, lz, 0.28, 1.85, 0.28, 0xdfccb5);
      builder.addLocalBox('glow', frame, lx, ly + 2.55, lz + 0.32, 0.34, 0.46, 0.34, 0xffcb70);
      builder.addLocalBox('metal', frame, lx, ly + 3.02, lz + 0.32, 0.52, 0.18, 0.52, 0x5c8b78);
    }
  }
}

// ============================================================================
// MORRILL HALL — Directions A, B, C
// ============================================================================
function buildMorrillA(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
  const h = buildingHeights(b, { wallH: 13.7, roofH: 8.5 });
  const baseTop = h.base + 1.85;
  const mansardH = 4.2;
  const eaveY = h.eave - mansardH;
  const midY = baseTop + (eaveY - baseTop) * 0.50;
  const upperTop = eaveY + 3.8;

  // 1. Broad stepped granite gidan foundation platform
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.45), h.foundationY, baseTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xe6dfd2, aoBot: 0.68, aoTop: 0.98, capTop: true, capBucket: 'stone', capHex: 0xd0c8b8,
  });
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.58), baseTop - 0.2, baseTop + 0.08, { hex: 0xd6cfc0 });

  // 2. Two-story cinnabar-timber & warm plaster hall with mid-level eave skirt
  builder.addRingWalls('wallCivic', frame.ring, baseTop, midY, { tileW: 5.4, tileH: 3.9, hex: 0xf7ebd6, aoBot: 0.78, aoTop: 0.72 });
  builder.addCurvedEaveSkirt('roofMain', 'wood', frame.ring, midY - 0.24, midY + 1.45, {
    outsetBottom: 1.55, insetTop: 0.35, cornerLift: 0.66, roofHex: 0xe2ece8, ridgeBucket: 'trim',
  });
  builder.addRingWalls('wallCivic', offsetRing(frame.ring, 0.38), midY + 1.0, eaveY, { tileW: 5.4, tileH: 3.9, hex: 0xfbf0dc, aoBot: 0.80, aoTop: 0.74 });

  // Cinnabar corner pillars
  for (const [vx, vz] of frame.ring) {
    builder.addBox('woodAccent', vx, baseTop, vz, 0.52, eaveY - baseTop, 0.52, 0xf2d8c8);
  }

  // 3. Full-width 5-bay north Quad colonnaded timber veranda (keeps Morrill's iconic north facade!)
  const verW = frame.w * 0.96;
  const verD = 3.0;
  const verZ = -frame.hd - verD * 0.5;
  builder.addLocalBox('stone', frame, 0, h.foundationY, verZ, verW + 0.6, baseTop - h.foundationY, verD + 0.5, 0xe2dad0);
  const postH = midY - baseTop;
  for (let i = 0; i <= 5; i++) {
    const lx = -verW * 0.47 + verW * 0.94 * (i / 5);
    builder.addLocalCyl('woodAccent', frame, lx, baseTop, verZ - verD * 0.38, 0.20, 0.23, postH, 10, 0xf2d4c2);
    builder.addLocalCyl('woodAccent', frame, lx, midY + 0.4, verZ - verD * 0.38, 0.18, 0.20, eaveY - midY - 0.6, 10, 0xf2d4c2);
    // Warm hanging silk lantern between columns
    if (i < 5) {
      const mx = lx + (verW * 0.94) / 10;
      builder.addLocalBox('glow', frame, mx, baseTop + postH - 0.95, verZ - verD * 0.40, 0.34, 0.52, 0.34, 0xff7c4c);
    }
  }
  // Carved timber veranda balustrades on both decks
  for (const ry of [baseTop + 0.12, midY + 0.45]) {
    builder.addLocalBox('wood', frame, 0, ry + 0.78, verZ - verD * 0.42, verW, 0.14, 0.16, 0xdfc6b0);
    builder.addLocalBox('wood', frame, 0, ry + 0.12, verZ - verD * 0.42, verW, 0.14, 0.16, 0xdfc6b0);
    builder.addLocalBox('wood', frame, 0, ry + 0.24, verZ - verD * 0.42, verW * 0.96, 0.54, 0.08, 0x9c6c52);
  }
  // Veranda sweeping roof awning
  builder.addLocalBox('wood', frame, 0, midY - 0.1, verZ, verW + 0.5, 0.32, verD + 0.5, 0xceb298);
  builder.addPaljakRoof('roofMain', 'trim', 'wood', frame, 0, eaveY - 0.18, -0.8, frame.w + 0.4, frame.d + verD * 0.9, 5.2, {
    roofHex: 0xe4eee9, eaveOverhang: 1.9, cornerLift: 1.05, cornerFlare: 0.55,
  });

  // 5 subtle tiled roof dormers along the north Quad slope (echoing Morrill's real 5 dormers!)
  for (let i = -2; i <= 2; i++) {
    const lx = i * (frame.w * 0.175);
    builder.addLocalBox('wallCivic', frame, lx, eaveY + 0.9, -frame.hd - 0.6, 1.5, 1.8, 1.8, 0xf8eed8);
    builder.addLocalGable('trim', 'roofMain', frame, lx, eaveY + 2.7, -frame.hd - 0.6, 1.9, 0.95, 2.2, 0xd8cbb4, 0xdae6e2, Math.PI);
  }

  // 4. ICONIC MORRILL CENTRAL BELL TOWER — reimagined as an open upturned-eave timber bell pavilion!
  const belfryBaseY = eaveY + 4.8;
  const cupW = 4.2;
  const pavZ = 0.6;
  builder.addLocalBox('woodAccent', frame, 0, belfryBaseY - 0.6, pavZ, cupW + 0.6, 0.85, cupW + 0.6, 0xe8cab8);
  const bellH = 3.5;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    builder.addLocalCyl('woodAccent', frame, sx * (cupW * 0.42), belfryBaseY + 0.25, pavZ + sz * (cupW * 0.42), 0.22, 0.25, bellH, 10, 0xf4d6c4);
  }
  // Open timber rails & glowing dusk lantern core inside belfry + suspended bronze bell
  builder.addLocalBox('wood', frame, 0, belfryBaseY + 0.65, pavZ - cupW * 0.42, cupW * 0.86, 0.16, 0.16, 0xe0c8b0);
  builder.addLocalBox('wood', frame, 0, belfryBaseY + 0.65, pavZ + cupW * 0.42, cupW * 0.86, 0.16, 0.16, 0xe0c8b0);
  builder.addLocalCyl('metal', frame, 0, belfryBaseY + 1.35, pavZ, 0.24, 0.56, 0.88, 12, 0x856a42);
  builder.addLocalBox('glow', frame, 0, belfryBaseY + 2.45, pavZ, 0.42, 0.42, 0.42, 0xffc864);
  // Sweeping upturned pyramidal bell-tower crown roof + golden finial
  builder.addPaljakRoof('roofAccent', 'trim', 'wood', frame, 0, belfryBaseY + 0.25 + bellH - 0.15, pavZ, cupW + 0.2, cupW + 0.2, 2.75, {
    roofHex: 0xd9eee5, eaveOverhang: 1.35, cornerLift: 0.82, cornerFlare: 0.42,
  });
  builder.addLocalCyl('metal', frame, 0, belfryBaseY + 0.25 + bellH + 2.55, pavZ, 0.06, 0.24, 1.35, 8, 0xd8ad4a);
}

function buildMorrillB(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
  const h = buildingHeights(b, { wallH: 13.7, roofH: 8.5 });
  const baseTop = h.base + 1.55;
  const mansardH = 4.0;
  const eaveY = h.eave - mansardH;
  const mansardTop = eaveY + mansardH;
  const porchRoofY = baseTop + (eaveY - baseTop) * 0.48;

  // 1. Hand-painted stone/brick basement + cream water-table
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.14), h.foundationY, baseTop, {
    tileW: 3.8, tileH: 2.2, hex: 0x9c604e, aoBot: 0.68, aoTop: 0.95,
  });
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.24), baseTop - 0.16, baseTop + 0.12, { hex: 0xefe7d6 });

  // 2. Main 2-story painted red brick shell (exact Morrill Hall silhouette)
  builder.addRingWalls('wallMain', frame.ring, baseTop + 0.12, eaveY - 0.5, {
    tileW: 5.2, tileH: (eaveY - 0.62 - baseTop) * 0.5, hex: 0xf8ebe0, aoBot: 0.80, aoTop: 0.84,
  });

  // 3. Classical bracketed cream cornice
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.16), eaveY - 0.5, eaveY - 0.16, { hex: 0xe6dcc8 });
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.54), eaveY - 0.16, eaveY + 0.12, { hex: 0xf2eada, capTop: true, capBucket: 'trim', capHex: 0xd9cfbc });
  for (const edge of frame.edges) {
    if (edge.len < 2.5) continue;
    const n = Math.max(2, Math.floor(edge.len / 2.2));
    for (let i = 0; i <= n; i++) {
      const u = -edge.len * 0.5 + 0.5 + (edge.len - 1.0) * (i / n);
      builder.addBox('trim', edge.mx + edge.tx * u + edge.nx * 0.24, eaveY - 0.52, edge.mz + edge.tz * u + edge.nz * 0.24, 0.18, 0.40, 0.38, 0xf2ead8, edge.rotY);
    }
  }

  // 4. Hand-painted shingled steep mansard roof + top cream rail + twin brick chimneys
  const mansardInset = Math.min(2.1, Math.min(frame.w, frame.d) * 0.13);
  builder.addTaperedRoof('roofMain', 'trim', frame.ring, eaveY + 0.08, mansardTop, {
    insetBottom: -0.34, insetTop: mansardInset, roofHex: 0xf4e4d8, capBucket: 'stone', capHex: 0x746b63,
  });
  builder.addRingWalls('trim', offsetRing(frame.ring, mansardInset - 0.22), mansardTop - 0.12, mansardTop + 0.18, { hex: 0xf0e7d6 });
  for (const sx of [-frame.hw * 0.28, frame.hw * 0.28]) {
    builder.addLocalBox('wallPlain', frame, sx, mansardTop - 0.4, frame.hd * 0.12, 1.0, 2.0, 1.0, 0xd8a898);
    builder.addLocalBox('trim', frame, sx, mansardTop + 1.56, frame.hd * 0.12, 1.2, 0.18, 1.2, 0xf0e8d8);
  }

  // 5. Five pedimented dormers facing the Quad (north) + 3 per side + south dormers
  const addDormer = (lx, lz, w, hh, rotY) => {
    builder.addLocalBox('trim', frame, lx, eaveY + 0.3, lz, w, hh, 1.5, 0xede4d3, rotY);
    builder.addLocalGable('trim', 'roofMain', frame, lx, eaveY + 0.3 + hh, lz, w + 0.36, 0.78, 1.7, 0xf4ece0, 0xe8d5c8, rotY);
    const gx = Math.sin(rotY) * 0.78, gz = Math.cos(rotY) * 0.78;
    builder.addLocalBox('glass', frame, lx + gx, eaveY + 0.55, lz + gz, w * 0.56, hh * 0.72, 0.14, 0x2f4354, rotY);
  };
  for (let i = -2; i <= 2; i++) addDormer(i * (frame.w * 0.18), -frame.hd + mansardInset * 0.42, 1.5, 2.15, Math.PI);
  for (const side of [-1, 1]) {
    for (const fz of [-0.52, 0, 0.52]) addDormer(side * (frame.hw - mansardInset * 0.42), fz * frame.hd, 1.45, 2.1, side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
  }

  // 6. Central open white Victorian bell cupola + bronze bell (signature Morrill landmark cue!)
  const cupBaseY = mansardTop + 0.2;
  const cupW = 3.5;
  const pavZ = 0.8;
  builder.addLocalBox('trim', frame, 0, cupBaseY, pavZ, cupW + 0.4, 1.15, cupW + 0.4, 0xede4d4);
  const belY = cupBaseY + 1.15;
  const belH = 2.7;
  for (const px of [-cupW * 0.4, cupW * 0.4]) for (const pz of [-cupW * 0.4, cupW * 0.4]) {
    builder.addLocalBox('trim', frame, px, belY, pavZ + pz, 0.42, belH, 0.42, 0xf2eadb);
  }
  builder.addLocalCyl('metal', frame, 0, belY + 0.95, pavZ, 0.20, 0.48, 0.65, 12, 0x765d3d);
  builder.addLocalBox('trim', frame, 0, belY + belH, pavZ, cupW + 0.65, 0.32, cupW + 0.65, 0xf4ece0);
  builder.addLocalBox('roofAccent', frame, 0, belY + belH + 0.32, pavZ, cupW * 0.82, 0.62, cupW * 0.82, 0xd4ebe2);

  // 7. Full-width 5-bay north Quad colonnaded veranda + warm porch lanterns
  const verW = frame.w * 0.96;
  const verD = 2.7;
  const verZ = -frame.hd - verD * 0.48;
  const postH = porchRoofY - baseTop;
  builder.addLocalBox('stone', frame, 0, h.foundationY, verZ, verW, baseTop - h.foundationY, verD, 0x995d4c);
  builder.addLocalBox('trim', frame, 0, baseTop - 0.12, verZ, verW + 0.24, 0.20, verD + 0.24, 0xf0e8d8);
  for (let i = 0; i <= 5; i++) {
    const lx = -verW * 0.48 + verW * 0.96 * (i / 5);
    builder.addLocalBox('trim', frame, lx, baseTop, verZ - verD * 0.42, 0.28, postH, 0.28, 0xf2eadb);
    if (i < 5) {
      const mx = lx + (verW * 0.96) / 10;
      builder.addLocalBox('glow', frame, mx, baseTop + postH - 0.65, verZ - verD * 0.40, 0.26, 0.36, 0.26, 0xffd078);
    }
  }
  // Balustrades + upper deck rail
  for (const ry of [baseTop + 0.08, porchRoofY + 0.28]) {
    builder.addLocalBox('trim', frame, 0, ry + 0.78, verZ - verD * 0.44, verW, 0.12, 0.15, 0xf2eadb);
    builder.addLocalBox('trim', frame, 0, ry + 0.10, verZ - verD * 0.44, verW, 0.12, 0.15, 0xf2eadb);
    const nP = 32;
    for (let k = 0; k <= nP; k++) {
      const px = -verW * 0.48 + verW * 0.96 * (k / nP);
      builder.addLocalBox('trim', frame, px, ry + 0.18, verZ - verD * 0.44, 0.08, 0.60, 0.08, 0xede4d4);
    }
  }
  builder.addLocalBox('trim', frame, 0, porchRoofY, verZ, verW + 0.32, 0.30, verD + 0.32, 0xf2eadb);
}

function buildMorrillC(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
  const h = buildingHeights(b, { wallH: 13.7, roofH: 8.5 });
  const baseTop = h.base + 1.8;
  const mansardH = 4.4;
  const eaveY = h.eave - mansardH;
  const mansardTop = eaveY + mansardH;
  const porchRoofY = baseTop + (eaveY - baseTop) * 0.48;

  // 1. Rugged battered Sierra granite foundation + cedar sill beam
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.34), h.foundationY, baseTop, {
    tileW: 3.6, tileH: 2.2, hex: 0xe2dbd0, aoBot: 0.66, aoTop: 0.96, capTop: true, capBucket: 'stone', capHex: 0xc9c0b0,
  });
  builder.addRingWalls('wood', offsetRing(frame.ring, -0.42), baseTop - 0.16, baseTop + 0.16, { hex: 0xe6d4be });

  // 2. Heritage kiln-brick lower story + corbeled cedar-and-plaster upper story (fusing UNR Morrill with Sierra Frontier!)
  builder.addRingWalls('wallMain', frame.ring, baseTop + 0.16, porchRoofY, {
    tileW: 5.2, tileH: porchRoofY - baseTop, hex: 0xf7eae0, aoBot: 0.78, aoTop: 0.74,
  });
  builder.addRingWalls('wood', offsetRing(frame.ring, -0.26), porchRoofY - 0.12, porchRoofY + 0.24, { hex: 0xe4d0b8 });
  builder.addRingWalls('wallCivic', offsetRing(frame.ring, -0.18), porchRoofY + 0.24, eaveY - 0.3, {
    tileW: 5.2, tileH: eaveY - porchRoofY - 0.5, hex: 0xf8f0e0, aoBot: 0.82, aoTop: 0.76,
  });
  for (const [vx, vz] of offsetRing(frame.ring, -0.18)) {
    builder.addBox('stone', vx, baseTop, vz, 0.62, porchRoofY - baseTop, 0.62, 0xe0d8ca);
    builder.addBox('wood', vx, porchRoofY, vz, 0.52, eaveY - porchRoofY, 0.52, 0xe4d0ba);
  }

  // 3. Steep Sierra slate-shingle mansard roof with copper ridge rail + heavy cedar eaves
  builder.addRingWalls('wood', offsetRing(frame.ring, -0.58), eaveY - 0.34, eaveY + 0.10, { hex: 0xdcc8b2 });
  const mansardInset = Math.min(2.3, Math.min(frame.w, frame.d) * 0.15);
  builder.addTaperedRoof('roofMain', 'wood', offsetRing(frame.ring, -0.18), eaveY + 0.06, mansardTop, {
    insetBottom: -0.78, insetTop: mansardInset, roofHex: 0xecf0f2, capBucket: 'roofAccent', capHex: 0x4f7f6e,
  });
  builder.addRingWalls('metal', offsetRing(frame.ring, mansardInset - 0.2), mansardTop - 0.1, mansardTop + 0.24, { hex: 0x82b3a0 });
  // Rugged twin granite chimneys
  for (const sx of [-frame.hw * 0.30, frame.hw * 0.30]) {
    builder.addLocalBox('stone', frame, sx, mansardTop - 0.5, frame.hd * 0.12, 1.35, 2.6, 1.35, 0xddd6c8);
    builder.addLocalBox('trim', frame, sx, mansardTop + 2.08, frame.hd * 0.12, 1.6, 0.22, 1.6, 0xeae2d2);
  }

  // 4. Five prominent half-timber gabled dormers along the Quad slope
  for (let i = -2; i <= 2; i++) {
    const lx = i * (frame.w * 0.18);
    const lz = -frame.hd + mansardInset * 0.38;
    builder.addLocalBox('wallCivic', frame, lx, eaveY + 0.25, lz, 1.75, 2.2, 1.7, 0xf8f0e2, Math.PI);
    builder.addLocalGable('wallCivic', 'roofAccent', frame, lx, eaveY + 2.45, lz, 2.15, 1.15, 2.0, 0xf4ead8, 0xd8eee5, Math.PI);
  }

  // 5. Heroic Sierra timber-and-verdigris-copper central open bell tower with warm dusk beacon!
  const cupBaseY = mansardTop + 0.2;
  const cupW = 4.0;
  const pavZ = 0.6;
  builder.addLocalBox('stone', frame, 0, cupBaseY - 0.3, pavZ, cupW + 0.5, 1.35, cupW + 0.5, 0xdcd5c8);
  const belY = cupBaseY + 1.05;
  const belH = 3.2;
  for (const px of [-cupW * 0.4, cupW * 0.4]) for (const pz of [-cupW * 0.4, cupW * 0.4]) {
    builder.addLocalBox('wood', frame, px, belY, pavZ + pz, 0.42, belH, 0.42, 0xe8d5be);
  }
  builder.addLocalCyl('metal', frame, 0, belY + 1.1, pavZ, 0.24, 0.54, 0.80, 12, 0x806640);
  builder.addLocalBox('glow', frame, 0, belY + 2.15, pavZ, 0.40, 0.46, 0.40, 0xffcc6e);
  builder.addLocalBox('wood', frame, 0, belY + belH, pavZ, cupW + 0.9, 0.32, cupW + 0.9, 0xdecbb5);
  // Peaked verdigris copper spire cap
  const spireRing = [
    frame.toWorld(cupW * 0.56, pavZ + cupW * 0.56),
    frame.toWorld(cupW * 0.56, pavZ - cupW * 0.56),
    frame.toWorld(-cupW * 0.56, pavZ - cupW * 0.56),
    frame.toWorld(-cupW * 0.56, pavZ + cupW * 0.56),
  ];
  builder.addTaperedRoof('roofAccent', 'wood', spireRing, belY + belH + 0.28, belY + belH + 2.65, {
    insetBottom: -0.35, insetTop: cupW * 0.52, roofHex: 0xd9efe6, capBucket: 'metal', capHex: 0x6ea08e,
  });
  builder.addLocalCyl('metal', frame, 0, belY + belH + 2.6, pavZ, 0.05, 0.16, 1.1, 8, 0xd4a852);

  // 6. Full-width 5-bay granite-and-cedar north Quad veranda with hanging copper lanterns
  const verW = frame.w * 0.96;
  const verD = 3.0;
  const verZ = -frame.hd - verD * 0.48;
  const postH = porchRoofY - baseTop;
  builder.addLocalBox('stone', frame, 0, h.foundationY, verZ, verW + 0.4, baseTop - h.foundationY, verD + 0.3, 0xdcd4c6);
  for (let i = 0; i <= 5; i++) {
    const lx = -verW * 0.48 + verW * 0.96 * (i / 5);
    builder.addLocalBox('stone', frame, lx, baseTop, verZ - verD * 0.40, 0.52, 1.15, 0.52, 0xdcd5c8);
    builder.addLocalBox('wood', frame, lx, baseTop + 1.15, verZ - verD * 0.40, 0.32, postH - 1.15, 0.32, 0xe8d5be);
    if (i < 5) {
      const mx = lx + (verW * 0.96) / 10;
      builder.addLocalBox('glow', frame, mx, baseTop + postH - 0.72, verZ - verD * 0.40, 0.28, 0.42, 0.28, 0xffca68);
    }
  }
  builder.addLocalBox('wood', frame, 0, porchRoofY, verZ, verW + 0.45, 0.34, verD + 0.45, 0xe4d0ba);
  builder.addLocalBox('wood', frame, 0, porchRoofY + 0.96, verZ - verD * 0.42, verW, 0.14, 0.16, 0xe4d0ba);
  builder.addLocalBox('wood', frame, 0, baseTop + 0.88, verZ - verD * 0.42, verW, 0.14, 0.16, 0xe4d0ba);
}

// ============================================================================
// MACKAY SCHOOL OF MINES (+ JOHN MACKAY STATUE) — Directions A, B, C
// ============================================================================
function buildMackayA(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
  const h = buildingHeights(b, { wallH: 11.1, roofH: 4.2 });
  const baseTop = h.base + 1.55;
  const eaveY = h.eave;

  // 1. Wide carved granite terrace plinth
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.45), h.foundationY, baseTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xe4ddd0, aoBot: 0.68, aoTop: 0.98, capTop: true, capBucket: 'stone', capHex: 0xd0c8b8,
  });

  // 2. Main Imperial Scholar Hall walls (cinnabar timber + warm plaster + dancheong frieze)
  builder.addRingWalls('wallCivic', frame.ring, baseTop, eaveY, {
    tileW: 5.8, tileH: (eaveY - baseTop) * 0.5, hex: 0xf8eedb, aoBot: 0.78, aoTop: 0.74,
  });
  for (const [vx, vz] of frame.ring) {
    builder.addBox('woodAccent', vx, baseTop, vz, 0.54, eaveY - baseTop, 0.54, 0xf2d4c2);
  }

  // 3. Broad sweeping verdigris-jade glazed giwa hipped roof (honoring Mackay's green roof cue!)
  builder.addPaljakRoof('roofAccent', 'trim', 'wood', frame, 0, eaveY - 0.2, 0, frame.w + 0.6, frame.d + 0.6, 5.2, {
    roofHex: 0xdcf0e6, eaveOverhang: 2.1, cornerLift: 1.1, cornerFlare: 0.58,
  });

  // 4. Monumental 4-pillar front cinnabar colonnade & sweeping portico gable
  const portW = Math.min(15.2, frame.w * 0.42);
  const portD = 4.6;
  const portFrontZ = frame.hd + portD;
  const portMidZ = frame.hd + portD * 0.5;
  const podiumY = baseTop + 0.14;
  builder.addLocalBox('stone', frame, 0, h.foundationY, portMidZ, portW + 1.6, podiumY - h.foundationY, portD + 0.8, 0xe4ddd0);
  const [sx, sz] = frame.toWorld(0, portFrontZ + 1.4);
  const stepGnd = Math.min(h.base, groundY(ctx, sx, sz, h.base));
  addStairs(builder, 'stone', frame, 0, stepGnd - 0.2, podiumY, portFrontZ + 0.4, portW + 1.8, 2.4, 5, 0xdcd4c6, 1);

  const entabY = eaveY - 0.95;
  const colH = entabY - podiumY;
  for (const f of [-0.43, -0.145, 0.145, 0.43]) {
    const lx = f * portW;
    builder.addLocalCyl('stone', frame, lx, podiumY, portFrontZ - 0.65, 0.56, 0.68, 0.65, 12, 0xe6dfd2);
    builder.addLocalCyl('woodAccent', frame, lx, podiumY + 0.65, portFrontZ - 0.65, 0.42, 0.48, colH - 0.65, 12, 0xf2d2c0);
  }
  // Ornate dancheong architrave & sweeping front pavilion roof over the 4-pillar portico
  builder.addLocalBox('woodAccent', frame, 0, entabY, portMidZ + 0.1, portW + 0.9, 1.05, portD + 0.6, 0xeac4b0);
  builder.addPaljakRoof('roofAccent', 'trim', 'wood', frame, 0, entabY + 0.95, portMidZ + 0.2, portW + 0.6, portD + 1.2, 3.1, {
    roofHex: 0xdcf0e6, eaveOverhang: 1.4, cornerLift: 0.76, cornerFlare: 0.38,
  });
  // Grand timber double entrance doors
  builder.addLocalBox('wood', frame, 0, podiumY, frame.hd + 0.16, 3.4, 4.4, 0.32, 0xdfb89c);

  addMackayStatue(builder, ctx, frame, portFrontZ, h.base, 'a');
}

function buildMackayB(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
  const h = buildingHeights(b, { wallH: 11.1, roofH: 3.8 });
  const baseTop = h.base + 1.15;
  const eaveY = h.eave;
  const roofTop = Math.max(h.top, eaveY + 3.4);

  // 1. Hand-painted granite water-table base + deep heritage red brick shell
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.18), h.foundationY, baseTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xe6dfd2, aoBot: 0.70, aoTop: 0.98,
  });
  builder.addRingWalls('wallMain', frame.ring, baseTop, eaveY - 0.72, {
    tileW: 5.4, tileH: (eaveY - 0.72 - baseTop) * 0.5, hex: 0xf4e4da, aoBot: 0.80, aoTop: 0.84,
  });
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.16), eaveY - 0.72, eaveY - 0.26, { hex: 0xe2d7c2 });
  builder.addRingWalls('trim', offsetRing(frame.ring, -0.52), eaveY - 0.26, eaveY + 0.08, { hex: 0xeee5d2 });

  // 2. Iconic hand-painted ribbed verdigris copper hipped roof
  const roofInset = Math.min(5.0, Math.min(frame.w, frame.d) * 0.34);
  builder.addTaperedRoof('roofAccent', 'trim', frame.ring, eaveY + 0.06, roofTop, {
    insetBottom: -0.35, insetTop: roofInset, roofHex: 0xdfeee6, capBucket: 'roofAccent', capHex: 0x5c8f7d,
  });
  builder.addLocalBox('metal', frame, 0, roofTop - 0.04, 0, Math.max(4, frame.w - roofInset * 2.1), 0.26, 0.32, 0x6ca18d);

  // 3. Classical 4-column portico + granite steps + pediment
  const portW = Math.min(14.6, frame.w * 0.40);
  const portD = 4.4;
  const portFrontZ = frame.hd + portD;
  const portMidZ = frame.hd + portD * 0.5;
  const podiumY = baseTop + 0.14;
  builder.addLocalBox('stone', frame, 0, h.foundationY, portMidZ, portW + 1.2, podiumY - h.foundationY, portD + 0.6, 0xe4ddd0);
  const [sx, sz] = frame.toWorld(0, portFrontZ + 1.2);
  addStairs(builder, 'stone', frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, podiumY, portFrontZ + 0.3, portW + 1.5, 2.2, 5, 0xded6c8, 1);

  const entabY = eaveY - 1.15;
  const colH = entabY - podiumY;
  const colZ = portFrontZ - 0.65;
  for (const f of [-0.43, -0.145, 0.145, 0.43]) {
    const lx = f * portW;
    builder.addLocalBox('stone', frame, lx, podiumY, colZ, 1.44, 0.38, 1.44, 0xe4dac8);
    builder.addLocalCyl('trim', frame, lx, podiumY + 0.38, colZ, 0.48, 0.58, colH - 0.74, 14, 0xeadfcd);
    builder.addLocalBox('stone', frame, lx, entabY - 0.36, colZ, 1.42, 0.36, 1.42, 0xe8dfc9);
  }
  builder.addLocalBox('stone', frame, 0, entabY, portMidZ + 0.1, portW + 0.7, 1.24, portD + 0.7, 0xe6dcc8);
  builder.addLocalGable('stone', 'roofAccent', frame, 0, entabY + 1.24, portMidZ + 0.1, portW + 0.9, 3.05, portD + 0.7, 0xe4dac6, 0xdfeee6);
  builder.addLocalBox('wood', frame, 0, podiumY, frame.hd + 0.16, 2.8, 4.1, 0.26, 0x9b6540);

  addMackayStatue(builder, ctx, frame, portFrontZ, h.base, 'b');
}

function buildMackayC(builder, ctx, b) {
  const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
  const h = buildingHeights(b, { wallH: 11.1, roofH: 4.4 });
  const baseTop = h.base + 1.6;
  const eaveY = h.eave;
  const roofTop = Math.max(h.top, eaveY + 4.3);

  // 1. Rugged Sierra granite base + kiln-brick wings + cedar cornice brackets
  builder.addRingWalls('stone', offsetRing(frame.ring, -0.30), h.foundationY, baseTop, {
    tileW: 3.6, tileH: 2.2, hex: 0xe2dbd0, aoBot: 0.66, aoTop: 0.96,
  });
  builder.addRingWalls('wallMain', frame.ring, baseTop, eaveY - 0.65, {
    tileW: 5.4, tileH: (eaveY - 0.65 - baseTop) * 0.5, hex: 0xf4e4da, aoBot: 0.78, aoTop: 0.80,
  });
  for (const [vx, vz] of frame.ring) {
    builder.addBox('stone', vx, baseTop, vz, 0.72, eaveY - baseTop, 0.72, 0xe2dad0);
  }
  builder.addRingWalls('wood', offsetRing(frame.ring, -0.58), eaveY - 0.55, eaveY + 0.10, { hex: 0xdecbb5 });

  // 2. Steep ribbed verdigris copper hipped guild roof + dormer gables + copper ridge cresting
  const roofInset = Math.min(4.8, Math.min(frame.w, frame.d) * 0.34);
  builder.addTaperedRoof('roofAccent', 'wood', frame.ring, eaveY + 0.04, roofTop, {
    insetBottom: -0.82, insetTop: roofInset, roofHex: 0xdcf0e7, capBucket: 'roofAccent', capHex: 0x508270,
  });
  builder.addLocalBox('metal', frame, 0, roofTop - 0.04, 0, Math.max(4, frame.w - roofInset * 2.0), 0.45, 0.38, 0x7db39e);
  // Flanking copper-roofed dormers on Mackay's wings
  for (const sx of [-frame.hw * 0.66, frame.hw * 0.66]) {
    builder.addLocalBox('wallCivic', frame, sx, eaveY + 0.35, frame.hd - 1.2, 2.0, 2.0, 2.1, 0xf6eedf);
    builder.addLocalGable('wallCivic', 'roofAccent', frame, sx, eaveY + 2.35, frame.hd - 1.2, 2.35, 1.15, 2.35, 0xf2e7d2, 0xd8eee5);
  }

  // 3. Colossal dressed Sierra granite 4-column portico + cedar-framed pediment
  const portW = Math.min(15.0, frame.w * 0.42);
  const portD = 4.6;
  const portFrontZ = frame.hd + portD;
  const portMidZ = frame.hd + portD * 0.5;
  const podiumY = baseTop + 0.16;
  builder.addLocalBox('stone', frame, 0, h.foundationY, portMidZ, portW + 1.5, podiumY - h.foundationY, portD + 0.8, 0xe0d8cc);
  const [sx, sz] = frame.toWorld(0, portFrontZ + 1.3);
  addStairs(builder, 'stone', frame, 0, Math.min(h.base, groundY(ctx, sx, sz, h.base)) - 0.2, podiumY, portFrontZ + 0.35, portW + 1.7, 2.3, 5, 0xdad2c4, 1);

  const entabY = eaveY - 1.0;
  const colH = entabY - podiumY;
  const colZ = portFrontZ - 0.65;
  for (const f of [-0.43, -0.145, 0.145, 0.43]) {
    const lx = f * portW;
    builder.addLocalBox('stone', frame, lx, podiumY, colZ, 1.52, 0.95, 1.52, 0xddd6c8);
    builder.addLocalCyl('stone', frame, lx, podiumY + 0.95, colZ, 0.46, 0.56, colH - 1.35, 12, 0xe6dfd2);
    builder.addLocalBox('wood', frame, lx, entabY - 0.40, colZ, 1.48, 0.40, 1.48, 0xe2cfb8);
  }
  builder.addLocalBox('stone', frame, 0, entabY, portMidZ + 0.1, portW + 0.8, 1.25, portD + 0.7, 0xded6c8);
  builder.addLocalGable('wallCivic', 'roofAccent', frame, 0, entabY + 1.25, portMidZ + 0.1, portW + 1.1, 3.3, portD + 0.8, 0xf2e8d6, 0xd8eee5);
  builder.addLocalBox('wood', frame, 0, podiumY, frame.hd + 0.18, 3.0, 4.3, 0.32, 0xc89a74);

  addMackayStatue(builder, ctx, frame, portFrontZ, h.base, 'c');
}

// ============================================================================
// MANZANITA LAKE SHORELINE EDGE (painted boulder/cobble bank)
// ============================================================================
function buildLakeShore(builder, ctx, dir) {
  const area = (ctx.world?.areas || []).find((a) => a.id === 'r3750573') || resolveArea(ctx, ['manzanita lake'], ['water']);
  if (!area || !area.ring || area.ring.length < 3) return;
  const outer = ensureCCW(area.ring);
  const waterY = Number.isFinite(area._level) ? area._level : groundY(ctx, outer[0][0], outer[0][1], 0) + 0.1;
  const bankOuter = offsetRing(outer, -2.4);
  const bankInner = offsetRing(outer, 0.55);
  const shoreHex = dir === 'a' ? 0xb4ae9c : dir === 'b' ? 0xc4baaa : 0xbcb4a4;

  for (let i = 0; i < outer.length; i++) {
    const j = (i + 1) % outer.length;
    const o0 = bankOuter[i], o1 = bankOuter[j];
    const i0 = bankInner[i], i1 = bankInner[j];
    const yo0 = Math.max(waterY + 0.42, groundY(ctx, o0[0], o0[1], waterY) + 0.12);
    const yo1 = Math.max(waterY + 0.42, groundY(ctx, o1[0], o1[1], waterY) + 0.12);
    const yi = waterY - 0.2;
    const len = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]) / 3.5;
    builder.quad('stone', [o0[0], yo0, o0[1]], [i0[0], yi, i0[1]], [i1[0], yi, i1[1]], [o1[0], yo1, o1[1]], [0, 0], [0, 1], [len, 1], [len, 0], shoreHex, 0.94, 0.72, 0.72, 0.94);
  }
}

export function createRealmLandmarks(ctx, dir, materials) {
  const builder = new RealmMeshBuilder(materials, `realm-landmarks-${dir}`);
  const morrill = resolveBuilding(ctx, { replaces: ['w354410145'], find: { name: 'Morrill Hall' } });
  const mackay = resolveBuilding(ctx, { replaces: ['w354410110'], find: { name: 'Mackay Mines', aliases: ['Mackay School of Mines'] } });

  if (morrill) {
    if (dir === 'a') buildMorrillA(builder, ctx, morrill);
    else if (dir === 'b') buildMorrillB(builder, ctx, morrill);
    else buildMorrillC(builder, ctx, morrill);
  }
  if (mackay) {
    if (dir === 'a') buildMackayA(builder, ctx, mackay);
    else if (dir === 'b') buildMackayB(builder, ctx, mackay);
    else buildMackayC(builder, ctx, mackay);
  }
  buildLakeShore(builder, ctx, dir);

  const group = builder.build({ castShadow: true, receiveShadow: true });
  ctx.scene.add(group);
  return { group, stats: group.userData.stats };
}
