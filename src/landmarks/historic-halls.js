import * as THREE from 'three';
import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  addHippedRoofBox,
  addGabledRoofBox,
  buildingHeights,
  stampEdgeWindows,
  addLocalArchBay,
  addLocalStairs,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

/**
 * Clamp local-Z of a footprint ring so a projecting 1-story porch or portico stub
 * can be modeled cleanly as open columns/arches instead of a solid full-height wall.
 */
function clampRingLocalZ(frame, maxLz) {
  return frame.localRing.map(([lx, lz]) => frame.toWorld(lx, Math.min(lz, maxLz)));
}

/**
 * Helper: add a stepped historic red-brick pedimented dormer (paired windows + stone coping)
 * as seen on UNR's 1896 sister halls (Lincoln Hall & Manzanita Hall).
 */
function addBrickDormer(builder, frame, lx, y0, lz, width, height, localRotY, brickHex, trimHex, glassHex, roofHex) {
  const depth = 2.6;
  builder.addLocalBox('matte', frame, lx, y0, lz, width, height, depth, brickHex, localRotY);
  // Triangular brick gable pediment + pale stone raking coping on front face
  builder.addLocalTriPrism('matte', frame, lx, y0 + height, lz, width, height * 0.48, depth, brickHex, localRotY);
  builder.addLocalTriPrism('matte', frame, lx, y0 + height + 0.08, lz, width + 0.28, height * 0.50, 0.34, trimHex, localRotY);
  // Dark roof cheeks behind front brick parapet
  builder.addLocalTriPrism('matte', frame, lx, y0 + height + 0.06, lz, width + 0.16, height * 0.45, depth + 0.12, roofHex, localRotY);
  // Stone corner corbel blocks at dormer eave
  const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
  const fdx = sin * (depth * 0.5 + 0.05), fdz = cos * (depth * 0.5 + 0.05);
  for (const s of [-1, 1]) {
    const ox = cos * (s * (width * 0.5 + 0.08));
    const oz = -sin * (s * (width * 0.5 + 0.08));
    builder.addLocalBox('matte', frame, lx + fdx + ox, y0 + height - 0.26, lz + fdz + oz, 0.28, 0.34, 0.28, trimHex, localRotY);
  }
  // Paired dark windows on the front dormer face
  for (const s of [-0.23, 0.23]) {
    const ox = cos * (s * width);
    const oz = -sin * (s * width);
    builder.addLocalBox('glass', frame, lx + fdx + ox, y0 + 0.22, lz + fdz + oz, width * 0.32, height * 0.68, 0.14, glassHex, localRotY);
    builder.addLocalBox('matte', frame, lx + fdx + ox, y0 + 0.10, lz + fdz + oz, width * 0.38, 0.12, 0.20, trimHex, localRotY);
  }
}

/**
 * Helper: add a classical Ionic/Tuscan limestone column (base + tapered shaft + capital/volute abacus).
 */
function addClassicalColumn(builder, frame, lx, y0, lz, h, rBot, stoneHex, ionic = true) {
  const rTop = rBot * 0.86;
  builder.addLocalBox('matte', frame, lx, y0, lz, rBot * 2.5, 0.30, rBot * 2.5, stoneHex);
  builder.addLocalCyl('matte', frame, lx, y0 + 0.30, lz, rBot * 1.10, rBot * 1.18, 0.22, 12, stoneHex);
  builder.addLocalCyl('matte', frame, lx, y0 + 0.52, lz, rTop, rBot, Math.max(1.0, h - 1.02), 14, stoneHex);
  if (ionic) {
    // Ionic volute scroll block + thin abacus
    builder.addLocalBox('matte', frame, lx, y0 + h - 0.50, lz, rBot * 2.75, 0.28, rBot * 2.05, tintHex(stoneHex, 1.04));
    builder.addLocalBox('matte', frame, lx, y0 + h - 0.22, lz, rBot * 2.45, 0.22, rBot * 2.45, stoneHex);
  } else {
    builder.addLocalCyl('matte', frame, lx, y0 + h - 0.50, lz, rBot * 1.24, rTop, 0.26, 12, stoneHex);
    builder.addLocalBox('matte', frame, lx, y0 + h - 0.24, lz, rBot * 2.5, 0.24, rBot * 2.5, stoneHex);
  }
}

// ============================================================================
// 1. LINCOLN HALL (1896, Percy & Hamilton) — Steep cross-gabled roof, brick dormers,
//    rock-faced stone Romanesque arched porch, and octagonal cream cupola!
// ============================================================================
export const LINCOLN_HALL = {
  id: 'lincoln-hall',
  name: 'Lincoln Hall',
  replaces: ['w354410104'],
  keepCollider: true,
  find: { name: 'Lincoln Hall' },
  photo: 'https://www.unr.edu/global/images/around-campus/lincoln-hall.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const [x, z] = frame.toWorld(0.4, frame.hd + 11.0);
    const [tx, tz] = frame.toWorld(0.4, frame.hd - 1.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'lincoln-hall');
    const pal = builder.pal;
    // South-Southeast (+0.21, +0.98) = main rock-faced stone arched porch between H-wings
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const h = buildingHeights(b, { wallH: 12.8, roofH: 1.0 });

    const brickHex = mixHex(pal.brick, 0xa84c35, 0.35);
    const stoneHex = mixHex(pal.concrete, 0xb8b2a6, 0.45);
    const roofHex = 0x523f37; // deep brown historic wood/composition shingle roof (lincoln-hall.jpg)
    const creamHex = mixHex(pal.trim, 0xeae2cc, 0.45);
    const spireHex = 0x8ea396; // pale weathered verdigris-zinc cupola roof
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave is ~9.7 m above base, steep cross-gabled ridge peaks ~14.0 m, cupola ~20.3 m!
    const baseTop = h.base + 1.45;
    const eaveY = h.base + Math.min(9.8, Math.max(8.8, h.wallH * 0.76));
    const ridgeH = Math.max(4.1, Math.min(4.8, (Math.max(h.top, h.base + 14.0) - eaveY)));
    const ridgeY = eaveY + ridgeH;

    // 1. Rusticated grey stone basement plinth + main H-plan red-brick masonry walls
    const plinth = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.10);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(frame.ring, baseTop, eaveY - 0.35, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.93, hi: 1.03 } });
    walls?.dispose();

    // Corbeled brick cornice frieze + stone eave belt
    const cornice = extrudeFootprint(frame.ring, eaveY - 0.35, eaveY + 0.08, b.holes, -0.26);
    builder.add('matte', cornice, tintHex(brickHex, 0.88));
    cornice?.dispose();

    // 2. Steep Cross-Gabled Roof (central W-E bar + West & East N-S cross-gabled wings!)
    addGabledRoofBox(builder, frame, 0.2, eaveY, 0.2, 26.0, 14.2, ridgeH, {
      overhang: 0.55, rakeOverhang: 0.35, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'x',
    });
    // West cross-gable wing (-19.2..-9.7, -10.6..+10.6)
    addGabledRoofBox(builder, frame, -14.45, eaveY, 0.0, 9.7, 21.3, ridgeH * 0.94, {
      overhang: 0.50, rakeOverhang: 0.35, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'z',
    });
    // East cross-gable wing (+10.5..+19.2, -10.6..+10.6)
    addGabledRoofBox(builder, frame, 14.85, eaveY, 0.0, 9.0, 21.3, ridgeH * 0.94, {
      overhang: 0.50, rakeOverhang: 0.35, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'z',
    });

    // 3. Iconic Stepped Brick Pedimented Dormers along both South & North slopes (lincoln-hall.jpg!)
    for (const lx of [-6.0, 0.4, 6.8]) {
      addBrickDormer(builder, frame, lx, eaveY - 0.15, 6.2, 3.1, 2.35, 0, brickHex, stoneHex, glassHex, roofHex);
      addBrickDormer(builder, frame, lx, eaveY - 0.15, -5.8, 3.1, 2.35, Math.PI, brickHex, stoneHex, glassHex, roofHex);
    }

    // 4. Iconic Central Cream Octagonal Louvered Cupola + Spire & Gold Weathervane (lincoln-hall.jpg!)
    const cupY0 = ridgeY - 0.55;
    builder.addLocalCyl('matte', frame, 0.4, cupY0, 0.2, 1.50, 1.85, 1.85, 8, creamHex); // flared base
    builder.addLocalCyl('matte', frame, 0.4, cupY0 + 1.85, 0.2, 1.48, 1.48, 2.05, 8, tintHex(creamHex, 0.88)); // louvered lantern
    builder.addLocalCyl('matte', frame, 0.4, cupY0 + 3.85, 0.2, 1.72, 1.56, 0.26, 8, creamHex); // cornice ring
    builder.addLocalCyl('metal', frame, 0.4, cupY0 + 4.10, 0.2, 0.12, 1.60, 2.35, 8, spireHex); // conical spire
    builder.addLocalCyl('metal', frame, 0.4, cupY0 + 6.40, 0.2, 0.05, 0.06, 1.45, 6, 0xc8a44a); // weathervane mast
    builder.addLocalSphere('metal', frame, 0.4, cupY0 + 6.60, 0.2, 0.22, 0.22, 0.22, 8, 6, 0xc8a44a); // gold orb

    // 5. One-Story Romanesque Rock-Faced Stone & Brick Arched South Porch (filling H-recess lx -9.7..+10.5, lz +7.0..+10.6)
    const porchFloorY = baseTop + 0.05;
    const porchTopY = baseTop + 4.45;
    const porchH = porchTopY - porchFloorY;
    const porchZ = 9.95;
    const porchMidX = 0.4;
    const porchW = 20.1;

    builder.addLocalBox('matte', frame, porchMidX, h.foundationY, 8.75, porchW, porchFloorY - h.foundationY, 3.6, stoneHex);
    // Flat terrace deck roof over porch + stone coping parapet
    builder.addLocalBox('matte', frame, porchMidX, porchTopY - 0.35, 8.75, porchW + 0.2, 0.42, 3.7, brickHex);
    builder.addLocalBox('matte', frame, porchMidX, porchTopY + 0.05, porchZ, porchW + 0.3, 0.65, 0.48, stoneHex);

    // Central wide rusticated-stone entrance arch + proud flanking stone piers + stone frieze block!
    addLocalArchBay(builder, frame, porchMidX, porchFloorY, porchZ, 5.2, porchH - 0.45, porchH + 0.72, 0.72, stoneHex, tintHex(stoneHex, 0.92), 0);
    // Flanking red-brick semicircular arches (2 on each side of the central stone portal)
    for (const s of [-1, 1]) {
      addLocalArchBay(builder, frame, porchMidX + s * 4.4, porchFloorY, porchZ, 3.6, porchH - 0.55, porchH, 0.52, brickHex, stoneHex, 0);
      addLocalArchBay(builder, frame, porchMidX + s * 8.0, porchFloorY, porchZ, 3.6, porchH - 0.55, porchH, 0.52, brickHex, stoneHex, 0);
    }
    // Wide concrete approach stairs descending from the central stone arch
    const [sx, sz] = frame.toWorld(porchMidX, porchZ + 1.8);
    const stairBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, porchMidX, stairBot - 0.2, porchFloorY, porchZ + 0.36, 4.6, 2.2, 5, stoneHex, 1, ctx, true);
    addLocalColliderBox(ctx, frame, porchMidX, h.foundationY, 8.75, porchW, 3.6, porchFloorY);

    // 6. 2-story historic dark windows stamped flush across exterior walls
    const f1Y = baseTop + 0.65;
    const f2Y = baseTop + (eaveY - baseTop) * 0.53;
    const winH = Math.min(2.15, (eaveY - baseTop) * 0.30);
    for (const edge of frame.edges) {
      if (edge.len < 4.0) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.25,
        spacing: 3.4,
        margin: 1.6,
        glassHex,
        frameHex: 0x3a322c,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 2. MANZANITA HALL (1896, Percy & Hamilton) — Steep cross-gabled brick hall
//    overlooking Manzanita Lake, brick end gables, arched attic louver, 3-arch porch!
// ============================================================================
export const MANZANITA_HALL = {
  id: 'manzanita-hall',
  name: 'Manzanita Hall',
  replaces: ['w354410123'],
  keepCollider: true,
  find: { name: 'Manzanita Hall' },
  photo: 'https://www.unr.edu/global/images/around-campus/ManzanitaHall-2.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const [x, z] = frame.toWorld(-3.2, frame.hd + 10.5);
    const [tx, tz] = frame.toWorld(-3.2, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'manzanita-hall');
    const pal = builder.pal;
    // South-Southeast (+0.20, +0.98) = main brick end gable & 3-arch porch (ManzanitaHall-2.jpg!)
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 13.3, roofH: 0.7 });

    const brickHex = mixHex(pal.brick, 0xb85e46, 0.35); // warm salmon-red historic brick
    const stoneHex = mixHex(pal.concrete, 0xb9b1a3, 0.45);
    const roofHex = 0x574139; // dark brown shingled gable roof
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave = base + 10.0 m, steep ridge = base + 14.0 m, south 1-story porch = base + 6.4 m!
    const baseTop = h.base + 1.55;
    const porchTopY = baseTop + 4.35;
    const eaveY = h.base + Math.min(10.1, Math.max(9.2, h.wallH * 0.75));
    const ridgeH = Math.max(3.9, Math.min(4.6, (Math.max(h.top, h.base + 14.0) - eaveY)));

    // Clipped upper ring: keeps the real footprint while stopping the 1-story south porch stub (lz > 21.7) at porchTopY!
    const upperRing = clampRingLocalZ(frame, 21.7);

    // 1. Rusticated stone basement plinth + main brick masonry shell
    const plinth = extrudeFootprint(upperRing, h.foundationY, baseTop, b.holes, -0.10);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(upperRing, baseTop, eaveY - 0.30, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.93, hi: 1.03 } });
    walls?.dispose();

    const cornice = extrudeFootprint(upperRing, eaveY - 0.30, eaveY + 0.06, b.holes, -0.22);
    builder.add('matte', cornice, tintHex(brickHex, 0.88));
    cornice?.dispose();

    // 2. Steep Cross-Gabled Roof matching real lidar ridges (main N-S spine + SE & NE East cross-gables!)
    // Main N-S gable spine (lx -9.2..+2.2, lz -25.3..+21.7)
    addGabledRoofBox(builder, frame, -3.4, eaveY, -1.8, 12.0, 47.0, ridgeH, {
      overhang: 0.50, rakeOverhang: 0.30, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'z',
    });
    // SE cross-gabled wing facing Manzanita Lake (lx -2.5..+10.8, lz +10.2..+21.7, lidar peak 13.8 m!)
    addGabledRoofBox(builder, frame, 4.1, eaveY, 15.95, 13.6, 11.6, ridgeH * 0.95, {
      overhang: 0.45, rakeOverhang: 0.30, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'x',
    });
    // NE cross-gabled wing (lx -2.5..+10.8, lz -25.3..-16.8)
    addGabledRoofBox(builder, frame, 4.1, eaveY, -21.05, 13.6, 8.6, ridgeH * 0.82, {
      overhang: 0.45, rakeOverhang: 0.30, roofHex, gableHex: brickHex, trimHex: stoneHex, ridgeAlong: 'x',
    });

    // Signature South Gable End details (ManzanitaHall-2.jpg!): paired upper gable windows + arched attic louver!
    builder.addLocalBox('glass', frame, -4.3, eaveY + 0.45, 21.80, 0.95, 1.45, 0.14, glassHex);
    builder.addLocalBox('glass', frame, -2.5, eaveY + 0.45, 21.80, 0.95, 1.45, 0.14, glassHex);
    builder.addLocalBox('matte', frame, -3.4, eaveY + 0.32, 21.82, 3.2, 0.14, 0.22, stoneHex);
    // Semicircular dark louvered attic fanlight upright on the South gable face (ManzanitaHall-2.jpg!)
    const fanG = new THREE.CylinderGeometry(0.88, 0.88, 0.22, 14, 1, false, 0, Math.PI);
    fanG.rotateZ(Math.PI * 0.5);
    fanG.rotateY(Math.PI * 0.5);
    builder.add('matte', fanG, 0x3b312a, { matrix: frame.localMatrix(-3.4, eaveY + 2.28, 21.74) });
    fanG.dispose();
    builder.addLocalBox('matte', frame, -3.4, eaveY + 2.20, 21.80, 1.92, 0.14, 0.22, stoneHex);

    // Tall signature brick chimney on the West side (visible left of ManzanitaHall-2.jpg!)
    builder.addLocalBox('matte', frame, -10.2, baseTop, 16.5, 1.45, (eaveY + ridgeH + 1.8) - baseTop, 2.2, brickHex);
    builder.addLocalBox('matte', frame, -10.2, eaveY + ridgeH + 1.75, 16.5, 1.72, 0.24, 2.48, stoneHex);

    // Stepped brick dormers along the East (lake-facing) & West roof slopes
    for (const lz of [-8.0, 0.0, 7.5]) {
      addBrickDormer(builder, frame, -8.5, eaveY - 0.15, lz, 2.9, 2.15, -Math.PI * 0.5, brickHex, stoneHex, glassHex, roofHex);
      addBrickDormer(builder, frame, 1.8, eaveY - 0.15, lz, 2.9, 2.15, Math.PI * 0.5, brickHex, stoneHex, glassHex, roofHex);
    }
    // Iconic SE cross-wing dormer facing South (visible right of ManzanitaHall-2.jpg!)
    addBrickDormer(builder, frame, 6.2, eaveY - 0.15, 21.1, 2.8, 2.15, 0, brickHex, stoneHex, glassHex, roofHex);

    // 3. One-Story 3-Arch Brick & Rusticated-Stone South Entrance Porch (lz +21.7..+25.3, lx -8.7..+2.2)
    const porchMidX = -3.25;
    const porchW = 10.9;
    const porchD = 3.6;
    const porchZ = 25.1;
    const porchFloorY = baseTop + 0.05;
    const porchH = porchTopY - porchFloorY;

    builder.addLocalBox('matte', frame, porchMidX, h.foundationY, 23.5, porchW, porchFloorY - h.foundationY, porchD, stoneHex);
    builder.addLocalBox('matte', frame, porchMidX, porchTopY - 0.35, 23.5, porchW + 0.18, 0.42, porchD + 0.18, brickHex);
    builder.addLocalBox('matte', frame, porchMidX, porchTopY + 0.05, porchZ, porchW + 0.28, 0.55, 0.44, stoneHex);
    // 3 semicircular red-brick arches resting on stout rusticated stone piers
    const bayW = porchW / 3;
    for (let i = 0; i < 3; i++) {
      const bx = porchMidX - porchW * 0.5 + (i + 0.5) * bayW;
      addLocalArchBay(builder, frame, bx, porchFloorY, porchZ, bayW, porchH - 0.55, porchH, 0.52, brickHex, stoneHex, 0);
    }
    // Wide concrete approach stairs descending on the right-center bay (matching ManzanitaHall-2.jpg!)
    const [sx, sz] = frame.toWorld(porchMidX + 1.2, porchZ + 1.8);
    const stairBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, porchMidX + 1.2, stairBot - 0.2, porchFloorY, porchZ + 0.3, 3.6, 2.4, 6, stoneHex, 1, ctx, true);
    addLocalColliderBox(ctx, frame, porchMidX, h.foundationY, 23.5, porchW, porchD, porchFloorY);

    // 4. 2-story historic dark windows on exterior walls
    const f1Y = baseTop + 0.65;
    const f2Y = baseTop + (eaveY - baseTop) * 0.53;
    const winH = Math.min(2.15, (eaveY - baseTop) * 0.30);
    for (const edge of frame.edges) {
      if (edge.len < 4.0) continue;
      if (frame.toLocal(edge.mx, edge.mz)[1] > 21.8) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.25,
        spacing: 3.6,
        margin: 1.5,
        glassHex,
        frameHex: 0x3a322c,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 3. MACKAY SCIENCE (1930, F.J. DeLongchamps) — Georgian Revival red brick,
//    hipped slate roof, grand 6-column Ionic limestone portico facing the Quad!
// ============================================================================
export const MACKAY_SCIENCE = {
  id: 'mackay-science',
  name: 'Mackay Science',
  replaces: ['w354410112'],
  keepCollider: true,
  find: { name: 'Mackay Science', aliases: ['Mackay Science Hall'] },
  photo: 'https://www.unr.edu/global/images/around-campus/mackay-science.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const [x, z] = frame.toWorld(0.7, 13.5 + 11.0);
    const [tx, tz] = frame.toWorld(0.7, 11.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'mackay-science');
    const pal = builder.pal;
    // West-Northwest (-0.98, +0.21) = 6-column Ionic portico facing the Quad
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 15.0, roofH: 0.7 });

    const brickHex = mixHex(pal.brick, pal.brickDark, 0.32);
    const stoneHex = mixHex(pal.concreteWarm, pal.trim, 0.30);
    const roofHex = 0x565452; // dark charcoal slate hipped roof
    const glassHex = pal.glassDark;

    // Lidar truth: perimeter eave = base + 12.4 m, hipped ridge = base + 15.9 m!
    const baseTop = h.base + 1.35;
    const eaveY = h.base + Math.min(12.4, h.wallH * 0.84);
    const ridgeH = Math.max(3.4, Math.max(h.top, h.base + 15.9) - eaveY);

    // Clamp portico stub (lz > 11.1) so the open 6-column Ionic portico projects cleanly in front
    const bodyRing = clampRingLocalZ(frame, 11.1);
    const plinth = extrudeFootprint(bodyRing, h.foundationY, baseTop, b.holes, -0.14);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(bodyRing, baseTop, eaveY - 0.85, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    // Classical limestone frieze & projecting dentil cornice
    const frieze = extrudeFootprint(bodyRing, eaveY - 0.85, eaveY - 0.30, b.holes, -0.12);
    builder.add('matte', frieze, stoneHex);
    frieze?.dispose();
    const cornice = extrudeFootprint(bodyRing, eaveY - 0.30, eaveY + 0.08, b.holes, -0.48);
    builder.add('matte', cornice, tintHex(stoneHex, 1.05));
    cornice?.dispose();

    // Crisp hipped slate roof matching lidar slopes (53.0 m x 24.3 m main block centered at lz = -1.05)
    addHippedRoofBox(builder, frame, 0, eaveY + 0.04, -1.05, 53.0, 24.3, ridgeH, {
      overhang: 0.55, roofHex, ridgeAlong: 'x', flatTopFrac: 0.08, soffitHex: stoneHex,
    });

    // Grand 6-Column Ionic Limestone Portico (lx -7.6..+9.0, center +0.7, lz 11.1..13.5, mackay-science.jpg!)
    const portX = 0.7;
    const portW = 16.8;
    const portD = 2.6;
    const portZ = 11.1 + portD;
    const colBaseY = baseTop + 0.12;
    const entabY = eaveY - 1.35;
    const colH = entabY - colBaseY;

    builder.addLocalBox('matte', frame, portX, h.foundationY, 11.1 + portD * 0.5, portW + 0.6, colBaseY - h.foundationY, portD + 0.4, stoneHex);
    for (let i = 0; i < 6; i++) {
      const cx = portX - portW * 0.44 + (portW * 0.88) * (i / 5);
      addClassicalColumn(builder, frame, cx, colBaseY, portZ - 0.55, colH, 0.46, stoneHex, true);
    }
    // Classical entablature + proud stepped limestone attic parapet rising above eave!
    builder.addLocalBox('matte', frame, portX, entabY, 11.1 + portD * 0.5, portW + 0.5, 1.42, portD + 0.5, stoneHex);
    builder.addLocalBox('matte', frame, portX, eaveY + 0.05, 11.1 + portD * 0.5, portW + 1.0, 0.28, portD + 0.9, tintHex(stoneHex, 1.05));
    builder.addLocalBox('matte', frame, portX, eaveY + 0.32, 11.1 + portD * 0.5, portW - 0.2, 2.05, portD + 0.1, tintHex(stoneHex, 0.98));
    builder.addLocalBox('matte', frame, portX, eaveY + 2.35, 11.1 + portD * 0.5, portW + 0.2, 0.22, portD + 0.35, tintHex(stoneHex, 1.05));
    // Recessed entry doorway behind portico + wide granite steps
    builder.addLocalBox('matte', frame, portX, colBaseY, 11.18, 2.8, 3.6, 0.24, stoneHex);
    builder.addLocalBox('glass', frame, portX, colBaseY + 0.1, 11.24, 2.1, 3.1, 0.14, glassHex);
    const [sx, sz] = frame.toWorld(portX, portZ + 1.2);
    const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, portX, sBot - 0.2, colBaseY, portZ + 0.1, portW * 0.52, 2.2, 5, stoneHex, 1, ctx, true);

    // 2-story Georgian multi-pane windows with pale limestone sills & keystones
    const f1Y = baseTop + 0.95;
    const f2Y = baseTop + (eaveY - baseTop) * 0.54;
    const winH = Math.min(2.85, (eaveY - baseTop) * 0.30);
    for (const edge of frame.edges) {
      if (edge.len < 4.5) continue;
      if (frame.toLocal(edge.mx, edge.mz)[1] > 11.5) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.45,
        spacing: 3.8,
        margin: 2.0,
        glassHex,
        frameHex: 0x353230,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 4. FRANDSEN HUMANITIES (1918, W.O. Lewis) — Dark-brick Classical Revival,
//    hipped shingled roof, iconic 2-column-in-antis limestone portico facing Quad!
// ============================================================================
export const FRANDSEN_HUMANITIES = {
  id: 'frandsen-humanities',
  name: 'Frandsen Humanities',
  replaces: ['w354410067'],
  keepCollider: true,
  find: { name: 'Frandsen Humanities' },
  photo: 'https://www.unr.edu/global/images/around-campus/fransdenhumanities.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const [x, z] = frame.toWorld(0, frame.hd + 11.0);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'frandsen-humanities');
    const pal = builder.pal;
    // East-Northeast (+0.98, -0.20) = main 2-column-in-antis limestone portico facing Quad / Wolf Pack Way
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 13.8, roofH: 2.2 });

    const brickHex = mixHex(pal.brick, pal.brickDark, 0.42);
    const stoneHex = mixHex(pal.sandstone, pal.concreteWarm, 0.42);
    const roofHex = 0x524c48; // dark weathered charcoal-brown shingle roof (frandsen-humanities.jpg)
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave = base + 13.3 m, hipped roof with narrow flat deck = base + 16.0 m!
    const baseTop = h.base + 1.55;
    const eaveY = h.base + Math.min(13.3, h.wallH * 0.96);
    const ridgeH = Math.max(2.7, Math.max(h.top, h.base + 16.0) - eaveY);

    const plinth = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.14);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(frame.ring, baseTop, eaveY - 0.85, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    const cornice = extrudeFootprint(frame.ring, eaveY - 0.85, eaveY + 0.08, b.holes, -0.42);
    builder.add('matte', cornice, stoneHex);
    cornice?.dispose();

    // Hipped shingled roof with narrow flat ridge deck matching lidar 16.0 m plateau + slim brick chimney!
    addHippedRoofBox(builder, frame, 0, eaveY + 0.04, 0.8, 56.3, 18.2, ridgeH, {
      overhang: 0.55, roofHex, ridgeAlong: 'x', flatTopFrac: 0.20, soffitHex: stoneHex,
    });
    builder.addLocalBox('matte', frame, 14.0, eaveY + 1.2, 2.5, 1.2, 3.6, 1.2, brickHex); // iconic roof chimney (frandsen-commons.jpg)
    builder.addLocalBox('matte', frame, 14.0, eaveY + 4.75, 2.5, 1.38, 0.18, 1.38, stoneHex);

    // Signature 2-Column-in-Antis Classical Limestone Portico on East Front (frandsen-humanities.jpg!)
    const portW = 12.6;
    const portD = 2.6;
    const portZ = frame.hd + portD * 0.5;
    const colBaseY = baseTop + 0.12;
    const entabY = eaveY - 1.45;
    const colH = entabY - colBaseY;

    builder.addLocalBox('matte', frame, 0, h.foundationY, portZ, portW + 0.6, colBaseY - h.foundationY, portD + 0.4, stoneHex);
    // Flanking broad limestone antae pilasters + 2 central smooth round Ionic columns
    for (const s of [-1, 1]) {
      builder.addLocalBox('matte', frame, s * (portW * 0.43), colBaseY, frame.hd + portD - 0.55, 1.55, colH, 1.25, stoneHex);
      addClassicalColumn(builder, frame, s * (portW * 0.155), colBaseY, frame.hd + portD - 0.55, colH, 0.52, stoneHex, true);
    }
    // Deep classical frieze & raised stepped limestone attic parapet rising above eave!
    builder.addLocalBox('matte', frame, 0, entabY, portZ, portW + 0.4, 1.50, portD + 0.45, stoneHex);
    builder.addLocalBox('matte', frame, 0, eaveY + 0.05, portZ, portW + 0.9, 0.28, portD + 0.85, tintHex(stoneHex, 1.04));
    builder.addLocalBox('matte', frame, 0, eaveY + 0.32, portZ, portW + 0.1, 2.25, portD + 0.15, stoneHex);
    builder.addLocalBox('matte', frame, 0, eaveY + 2.55, portZ, portW + 0.4, 0.24, portD + 0.45, tintHex(stoneHex, 1.05));
    // Wide granite approach steps + recessed doorway
    builder.addLocalBox('glass', frame, 0, colBaseY + 0.08, frame.hd + 0.12, 2.2, 3.2, 0.18, glassHex);
    const [sx, sz] = frame.toWorld(0, frame.hd + portD + 1.2);
    const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, 0, sBot - 0.2, colBaseY, frame.hd + portD + 0.1, portW * 0.72, 2.4, 6, stoneHex, 1, ctx, true);

    // 2-story tall dark windows on exterior walls
    const f1Y = baseTop + 1.05;
    const f2Y = baseTop + (eaveY - baseTop) * 0.54;
    const winH = Math.min(3.0, (eaveY - baseTop) * 0.30);
    for (const edge of frame.edges) {
      if (edge.len < 4.0) continue;
      if ((edge.nx * frame.fx + edge.nz * frame.fz) > 0.7 && Math.abs(frame.toLocal(edge.mx, edge.mz)[0]) < 6.5) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.48,
        spacing: 4.0,
        margin: 1.8,
        glassHex,
        frameHex: 0x35312e,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 5. PALMER ENGINEERING (1941, Russell Mills) — Jeffersonian Revival red brick,
//    hipped slate roof + NE cross-hipped wing, 4-column triangular pediment portico!
// ============================================================================
export const PALMER_ENGINEERING = {
  id: 'palmer-engineering',
  name: 'Palmer Engineering',
  replaces: ['w354410162'],
  keepCollider: true,
  find: { name: 'Palmer Engineering' },
  photo: 'https://www.unr.edu/global/images/around-campus/palmerengineering.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const [x, z] = frame.toWorld(-1.4, 19.4 + 11.5);
    const [tx, tz] = frame.toWorld(-1.4, 16.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'palmer-engineering');
    const pal = builder.pal;
    // West-Northwest (-0.98, +0.21) = 4-column Jeffersonian pedimented portico (palmerengineering.jpg!)
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 14.5, roofH: 0.9 });

    const brickHex = mixHex(pal.brick, 0x9b4634, 0.28);
    const stoneHex = mixHex(pal.trim, pal.concreteWarm, 0.36);
    const roofHex = 0x56595e; // dark slate hipped roof
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave = base + 12.1 m, hipped ridge = base + 15.5 m, NE cross-hip = base + 14.5 m!
    const baseTop = h.base + 1.60;
    const eaveY = h.base + Math.min(12.1, h.wallH * 0.84);
    const ridgeH = Math.max(3.4, Math.max(h.top, h.base + 15.5) - eaveY);

    // Clamp portico stub (lz > 16.3) back so the open 4-column Jeffersonian portico stands proud
    const bodyRing = clampRingLocalZ(frame, 16.3);
    const plinth = extrudeFootprint(bodyRing, h.foundationY, baseTop, b.holes, -0.14);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(bodyRing, baseTop, eaveY - 0.72, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    const cornice = extrudeFootprint(bodyRing, eaveY - 0.72, eaveY + 0.08, b.holes, -0.45);
    builder.add('matte', cornice, stoneHex);
    cornice?.dispose();

    // Dark slate base cap inside cornice so tiny rear alcoves blend cleanly under the hipped roofs
    const rearCap = extrudeFootprint(bodyRing, eaveY - 0.04, eaveY + 0.10, b.holes, 0.40);
    builder.add('matte', rearCap, roofHex);
    rearCap?.dispose();

    // Hipped roof over main bar (lx -24.9..+21.2, lz -3.9..+16.3) + NE cross-hip wing (lx -24.9..-11.8, lz -18.8..+2.0)
    addHippedRoofBox(builder, frame, -1.85, eaveY + 0.04, 6.2, 46.1, 20.2, ridgeH, {
      overhang: 0.55, roofHex, ridgeAlong: 'x', flatTopFrac: 0.06, soffitHex: stoneHex,
    });
    addHippedRoofBox(builder, frame, -18.35, eaveY + 0.04, -8.4, 13.1, 20.8, ridgeH * 0.74, {
      overhang: 0.50, roofHex, ridgeAlong: 'z', flatTopFrac: 0.05, soffitHex: stoneHex,
    });

    // Grand 4-Column Jeffersonian Limestone Portico with Triangular Pediment (lx -1.4, lz 16.3..19.5, palmerengineering.jpg!)
    const portX = -1.4;
    const portW = 12.4;
    const portD = 3.2;
    const portZ = 16.3 + portD;
    const colBaseY = baseTop + 0.12;
    const entabY = eaveY - 1.25;
    const colH = entabY - colBaseY;

    builder.addLocalBox('matte', frame, portX, h.foundationY, 16.3 + portD * 0.5, portW + 0.8, colBaseY - h.foundationY, portD + 0.4, stoneHex);
    for (const frac of [-0.43, -0.145, 0.145, 0.43]) {
      addClassicalColumn(builder, frame, portX + frac * portW, colBaseY, portZ - 0.55, colH, 0.48, stoneHex, false);
    }
    // Classical entablature + bold triangular Jeffersonian pediment + gable roof tying into hip!
    builder.addLocalBox('matte', frame, portX, entabY, 16.3 + portD * 0.5, portW + 0.6, 1.32, portD + 0.5, stoneHex);
    builder.addLocalBox('matte', frame, portX, eaveY + 0.04, 16.3 + portD * 0.5, portW + 1.1, 0.24, portD + 0.9, tintHex(stoneHex, 1.05));
    const pedH = 2.85;
    builder.addLocalTriPrism('matte', frame, portX, eaveY + 0.26, 16.3 + portD * 0.5, portW + 0.9, pedH, portD + 0.55, stoneHex);
    builder.addLocalTriPrism('matte', frame, portX, eaveY + 0.46, portZ + 0.26, portW - 0.8, pedH - 0.45, 0.26, tintHex(stoneHex, 0.92));
    // Roof ridge connecting pediment back into the main hipped roof
    addGabledRoofBox(builder, frame, portX, eaveY + 0.22, 16.3 - 1.5, portW + 0.2, 6.2, pedH + 0.05, {
      overhang: 0.35, rakeOverhang: 0.25, roofHex, gableHex: null, ridgeAlong: 'z', closeEnds: false,
    });

    // Recessed entry doorway + broad approach concrete stairs
    builder.addLocalBox('matte', frame, portX, colBaseY, 16.38, 2.8, 3.6, 0.24, stoneHex);
    builder.addLocalBox('glass', frame, portX, colBaseY + 0.08, 16.44, 2.1, 3.1, 0.14, glassHex);
    const [sx, sz] = frame.toWorld(portX, portZ + 1.2);
    const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, portX, sBot - 0.2, colBaseY, portZ + 0.15, portW * 0.82, 2.4, 6, stoneHex, 1, ctx, true);

    // 2-story dark multi-pane windows with pale sills & keystones
    const f1Y = baseTop + 0.85;
    const f2Y = baseTop + (eaveY - baseTop) * 0.54;
    const winH = Math.min(2.65, (eaveY - baseTop) * 0.30);
    for (const edge of frame.edges) {
      if (edge.len < 4.5) continue;
      if (frame.toLocal(edge.mx, edge.mz)[1] > 16.5) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.42,
        spacing: 3.8,
        margin: 1.8,
        glassHex,
        frameHex: 0x343230,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 6. CLARK ADMINISTRATION (1927, R.D. Farquhar) — Formal Classical Revival brick
//    former library, tall limestone base, hipped slate roof, rusticated arched ends!
// ============================================================================
export const CLARK_ADMINISTRATION = {
  id: 'clark-administration',
  name: 'Clark Administration',
  replaces: ['w354410043'],
  keepCollider: true,
  find: { name: 'Clark Administration' },
  photo: 'https://www.unr.edu/global/images/around-campus/clarkadministration.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.21, -0.98]);
    const [x, z] = frame.toWorld(0, frame.hd + 10.5);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'clark-administration');
    const pal = builder.pal;
    // North-Northwest (-0.21, -0.98) = main campus short-end rusticated arched entrance (clarkadministration.jpg!)
    const frame = analyzeFootprint(b.fp, [-0.21, -0.98]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 2.8 });

    const brickHex = mixHex(pal.brick, 0x8e4234, 0.35);
    const stoneHex = mixHex(pal.trim, pal.concreteWarm, 0.38);
    const roofHex = 0x565456; // dark slate hipped roof
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave = base + 12.8 m, hipped roof with narrow flat deck = base + 15.8 m!
    const baseTop = h.base + 1.85;
    const eaveY = h.base + Math.min(12.8, h.wallH * 0.98);
    const ridgeH = Math.max(3.0, Math.max(h.top, h.base + 15.8) - eaveY);

    const plinth = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.18);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(frame.ring, baseTop, eaveY - 0.72, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    const cornice = extrudeFootprint(frame.ring, eaveY - 0.72, eaveY + 0.08, b.holes, -0.45);
    builder.add('matte', cornice, stoneHex);
    cornice?.dispose();

    // Hipped slate roof rising cleanly behind the classical cornice (16.2 m x 46.3 m, flatTopFrac 0.24 per lidar!)
    addHippedRoofBox(builder, frame, 0, eaveY + 0.04, 0, frame.w, frame.d, ridgeH, {
      overhang: 0.50, roofHex, ridgeAlong: 'z', flatTopFrac: 0.24, soffitHex: stoneHex,
    });

    // Signature Rusticated Limestone Semicircular Arched Entrance Portals on BOTH short ends (clarkadministration.jpg!)
    for (const s of [1, -1]) {
      const endZ = s * frame.hd;
      const rot = s > 0 ? 0 : Math.PI;
      // Rusticated arched limestone surround + centered 2nd-floor window directly above portal (clarkadministration.jpg!)
      addLocalArchBay(builder, frame, 0, baseTop, endZ + s * 0.24, 3.8, 4.4, 4.9, 0.56, stoneHex, null, rot);
      builder.addLocalBox('glass', frame, 0, baseTop + 0.1, endZ + s * 0.06, 2.2, 3.6, 0.18, glassHex, rot);
      const topWinY = baseTop + (eaveY - baseTop) * 0.48;
      const topWinH = Math.min(3.8, (eaveY - baseTop) * 0.36);
      builder.addLocalBox('glass', frame, 0, topWinY, endZ + s * 0.06, 1.55, topWinH, 0.14, glassHex, rot);
      builder.addLocalBox('matte', frame, 0, topWinY - 0.12, endZ + s * 0.10, 1.80, 0.14, 0.22, stoneHex, rot);
      builder.addLocalBox('matte', frame, 0, topWinY + topWinH, endZ + s * 0.10, 1.84, 0.22, 0.22, stoneHex, rot);
      // Wide granite entry stoop & steps
      builder.addLocalBox('matte', frame, 0, h.foundationY, endZ + s * 1.1, 4.2, (baseTop + 0.06) - h.foundationY, 2.1, stoneHex);
      const [sx, sz] = frame.toWorld(0, endZ + s * 3.0);
      const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
      addLocalStairs(builder, frame, 0, sBot - 0.2, baseTop + 0.06, endZ + s * 2.1, 3.8, 2.0, 5, stoneHex, s, ctx, true);
    }

    // Tall formal 2-story windows (elongated upper reading-room windows per clarkadministration.jpg!)
    const f1Y = baseTop + 0.75;
    const f2Y = baseTop + (eaveY - baseTop) * 0.48;
    const f1H = Math.min(2.8, (eaveY - baseTop) * 0.27);
    const f2H = Math.min(3.8, (eaveY - baseTop) * 0.36);
    for (const edge of frame.edges) {
      if (edge.len < 4.0) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH: [f1H, f2H],
        winW: 1.55,
        spacing: 4.5,
        margin: 2.2,
        glassHex,
        frameHex: 0x3b3530,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 2,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 7. JONES CENTER / JONES VISITOR CENTER (1914, F.J. DeLongchamps) — Only 1-story
//    building on the historic Quad: red brick, limestone cornice + brick parapet,
//    low hipped roof, arched limestone doorway & 3 red-brick steps!
// ============================================================================
export const JONES_CENTER = {
  id: 'jones-center',
  name: 'Jones Center',
  replaces: ['w354410085'],
  keepCollider: true,
  find: { name: 'Jones Center', aliases: ['Jones Visitor Center'] },
  photo: 'https://www.unr.edu/global/images/around-campus/jonescenter.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const [x, z] = frame.toWorld(-1.85, 9.5 + 10.0);
    const [tx, tz] = frame.toWorld(-1.85, 8.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'jones-center');
    const pal = builder.pal;
    // East-Northeast (+0.98, -0.20) = projecting classical pavilion facing the Quad (jonescenter.jpg!)
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 7.2, roofH: 0.7 });

    const brickHex = mixHex(pal.brick, 0x9c4936, 0.28);
    const stoneHex = mixHex(pal.trim, pal.concreteWarm, 0.32);
    const roofHex = 0x5c4a42; // weathered slate-brown low hipped roof
    const copingHex = 0x8d3e30; // terracotta/red coping atop brick parapet (jonescenter.jpg!)
    const glassHex = pal.glassDark;

    // Lidar truth: cornice = base + 5.8 m, brick parapet = base + 6.9 m, low hipped roof = base + 8.1 m!
    const baseTop = h.base + 0.85;
    const corniceY = h.base + Math.min(5.9, h.wallH * 0.82);
    const parapetY = h.base + Math.min(6.9, h.wallH * 0.96);
    const ridgeH = Math.max(1.4, Math.max(h.top + 0.8, h.base + 8.2) - (parapetY - 0.2));

    const plinth = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.10);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(frame.ring, baseTop, corniceY - 0.48, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: parapetY, lo: 0.93, hi: 1.03 } });
    walls?.dispose();

    // Bold cream limestone classical entablature & projecting cornice
    const cornice = extrudeFootprint(frame.ring, corniceY - 0.48, corniceY + 0.06, b.holes, -0.40);
    builder.add('matte', cornice, stoneHex);
    cornice?.dispose();

    // Low brick parapet + terracotta coping strip above cornice (jonescenter.jpg!)
    const parapet = extrudeFootprint(frame.ring, corniceY + 0.06, parapetY - 0.14, b.holes, 0.02);
    builder.add('matte', parapet, brickHex);
    parapet?.dispose();

    const coping = extrudeFootprint(frame.ring, parapetY - 0.14, parapetY + 0.06, b.holes, -0.08);
    builder.add('matte', coping, copingHex);
    coping?.dispose();

    // Low-pitched hipped roof rising softly behind the brick parapet (honoring lidar 6.9 -> 8.1 m!)
    addHippedRoofBox(builder, frame, 0, parapetY - 0.20, -0.6, 23.0, 17.2, ridgeH, {
      overhang: 0.0, roofHex, ridgeAlong: 'x', flatTopFrac: 0.14,
    });

    // Signature Arched Cream Limestone Classical Doorway on East Pavilion (lx = -1.85, lz = +9.5, jonescenter.jpg!)
    const doorX = -1.85;
    const doorZ = 9.52;
    // Arched classical limestone surround reaching cleanly from plinth up to semicircular hood + paired Doric pilasters
    addLocalArchBay(builder, frame, doorX, baseTop, doorZ + 0.18, 3.25, 3.45, 4.15, 0.44, stoneHex, null, 0);
    for (const s of [-1, 1]) {
      builder.addLocalBox('matte', frame, doorX + s * 1.24, baseTop, doorZ + 0.24, 0.46, 3.15, 0.42, tintHex(stoneHex, 1.03));
    }
    builder.addLocalBox('matte', frame, doorX, baseTop + 3.10, doorZ + 0.28, 3.2, 0.24, 0.56, tintHex(stoneHex, 1.05));
    builder.addLocalBox('glass', frame, doorX, baseTop + 0.08, doorZ + 0.06, 1.75, 2.95, 0.14, glassHex);
    builder.addLocalBox('matte', frame, doorX, baseTop + 0.08, doorZ + 0.12, 0.09, 2.95, 0.12, stoneHex);
    // 3 wide red-brick entry steps + limestone cheek bench (jonescenter.jpg!)
    const [sx, sz] = frame.toWorld(doorX, doorZ + 1.4);
    const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, doorX, sBot - 0.15, baseTop, doorZ + 0.25, 3.4, 1.4, 3, tintHex(brickHex, 0.90), 1, ctx, true);

    // Tall single-story dark windows flanking doorway & wrapping all sides
    const winY = baseTop + 0.95;
    const winH = Math.min(2.9, corniceY - winY - 0.85);
    for (const edge of frame.edges) {
      if (edge.len < 4.5) continue;
      if (frame.toLocal(edge.mx, edge.mz)[1] > 9.0) {
        // Flanking tall windows & narrow sidelights on East front pavilion
        for (const s of [-1, 1]) {
          builder.addLocalBox('glass', frame, doorX + s * 2.15, winY + 0.4, doorZ + 0.06, 0.55, winH * 0.68, 0.12, glassHex);
          builder.addLocalBox('glass', frame, doorX + s * 4.2, winY, doorZ + 0.06, 1.55, winH, 0.12, glassHex);
          builder.addLocalBox('matte', frame, doorX + s * 4.2, winY - 0.12, doorZ + 0.08, 1.78, 0.14, 0.20, stoneHex);
        }
        continue;
      }
      stampEdgeWindows(builder, edge, {
        yFloors: [winY],
        winH,
        winW: 1.55,
        spacing: 4.0,
        margin: 2.0,
        glassHex,
        frameHex: 0x353230,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 8. THOMPSON BUILDING (1920, F.J. DeLongchamps) — Georgian Revival red brick,
//    hipped slate roof, grand 4-column Ionic limestone portico + ashlar attic!
// ============================================================================
export const THOMPSON_BUILDING = {
  id: 'thompson-building',
  name: 'Thompson Building',
  replaces: ['w354410224'],
  keepCollider: true,
  find: { name: 'Thompson Building' },
  photo: 'https://www.unr.edu/global/images/around-campus/thompsonbuilding.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const [x, z] = frame.toWorld(0, 11.2 + 11.0);
    const [tx, tz] = frame.toWorld(0, 9.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'thompson-building');
    const pal = builder.pal;
    // East-Northeast (+0.98, -0.21) = 4-column Ionic portico facing Wolf Pack Way / Quad (thompsonbuilding.jpg!)
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const h = buildingHeights(b, { wallH: 9.7, roofH: 3.0 });

    const brickHex = mixHex(pal.brick, pal.brickDark, 0.30);
    const stoneHex = mixHex(pal.trim, pal.concreteWarm, 0.25); // crisp pale cream limestone (thompsonbuilding.jpg)
    const roofHex = 0x545254; // dark slate hipped roof
    const glassHex = pal.glassDark;

    // Lidar truth: wall eave = base + 10.4 m, hipped ridge = base + 12.9 m!
    const baseTop = h.base + 1.05;
    const eaveY = Math.max(h.eave, h.base + 10.4);
    const ridgeH = Math.max(2.5, Math.max(h.top, h.base + 12.9) - eaveY);

    // Clamp portico stub (lz > 9.0) so open 4-column Ionic portico stands proud at lz 9.0..11.2
    const bodyRing = clampRingLocalZ(frame, 9.0);
    const plinth = extrudeFootprint(bodyRing, h.foundationY, baseTop, b.holes, -0.12);
    builder.add('matte', plinth, stoneHex);
    plinth?.dispose();

    const walls = extrudeFootprint(bodyRing, baseTop, eaveY - 0.72, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    const cornice = extrudeFootprint(bodyRing, eaveY - 0.72, eaveY + 0.08, b.holes, -0.45);
    builder.add('matte', cornice, stoneHex);
    cornice?.dispose();

    // Dark slate base cap inside cornice so tiny rear alcoves blend cleanly under the hipped roofs
    const rearCap = extrudeFootprint(bodyRing, eaveY - 0.04, eaveY + 0.10, b.holes, 0.40);
    builder.add('matte', rearCap, roofHex);
    rearCap?.dispose();

    // Clean hipped slate roof over 50.5 m x 19.1 m main block (centered at lz = -0.55)
    addHippedRoofBox(builder, frame, 0, eaveY + 0.04, -0.55, 50.5, 19.1, ridgeH, {
      overhang: 0.55, roofHex, ridgeAlong: 'x', flatTopFrac: 0.06, soffitHex: stoneHex,
    });

    // Grand 4-Column Ionic Limestone Portico + Stepped Ashlar Attic Parapet (thompsonbuilding.jpg!)
    const portW = 12.2;
    const portD = 2.4;
    const portZ = 9.0 + portD;
    const colBaseY = baseTop + 0.08;
    const entabY = eaveY - 1.25;
    const colH = entabY - colBaseY;

    builder.addLocalBox('matte', frame, 0, h.foundationY, 9.0 + portD * 0.5, portW + 0.6, colBaseY - h.foundationY, portD + 0.4, tintHex(brickHex, 0.88));
    for (const frac of [-0.43, -0.145, 0.145, 0.43]) {
      addClassicalColumn(builder, frame, frac * portW, colBaseY, portZ - 0.52, colH, 0.46, stoneHex, true);
    }
    builder.addLocalBox('matte', frame, 0, entabY, 9.0 + portD * 0.5, portW + 0.5, 1.30, portD + 0.5, stoneHex);
    builder.addLocalBox('matte', frame, 0, eaveY + 0.04, 9.0 + portD * 0.5, portW + 1.0, 0.26, portD + 0.9, tintHex(stoneHex, 1.05));
    // Tall stepped ashlar limestone attic block (iconic silhouette of Thompson Building!)
    builder.addLocalBox('matte', frame, 0, eaveY + 0.30, 9.0 + portD * 0.5, portW - 0.2, 1.85, portD + 0.1, stoneHex);
    builder.addLocalBox('matte', frame, 0, eaveY + 2.15, 9.0 + portD * 0.5, portW * 0.84, 0.45, portD - 0.2, tintHex(stoneHex, 1.03));
    // Recessed entry doorway + 4 wide red-brick steps (thompsonbuilding.jpg!)
    builder.addLocalBox('matte', frame, 0, colBaseY, 9.08, 2.8, 3.5, 0.22, stoneHex);
    builder.addLocalBox('glass', frame, 0, colBaseY + 0.08, 9.14, 2.0, 3.0, 0.14, glassHex);
    const [sx, sz] = frame.toWorld(0, portZ + 1.1);
    const sBot = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, 0, sBot - 0.15, colBaseY, portZ + 0.12, portW + 0.8, 1.8, 4, tintHex(brickHex, 0.88), 1, ctx, true);

    // 2-story dark multi-pane windows with pale limestone sills & keystones
    const f1Y = baseTop + 0.85;
    const f2Y = baseTop + (eaveY - baseTop) * 0.53;
    const winH = Math.min(2.45, (eaveY - baseTop) * 0.31);
    for (const edge of frame.edges) {
      if (edge.len < 4.5) continue;
      if (frame.toLocal(edge.mx, edge.mz)[1] > 9.3) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH,
        winW: 1.42,
        spacing: 3.8,
        margin: 1.8,
        glassHex,
        frameHex: 0x343230,
        sillHex: stoneHex,
        lintelHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};

// ============================================================================
// 9. VIRGINIA STREET GYM (1945, F.J. DeLongchamps) — Art Deco / PWA Moderne
//    ribbed concrete & red-brick gym with clear-span gabled truss roof + louvered gables!
// ============================================================================
export const VIRGINIA_STREET_GYM = {
  id: 'virginia-street-gym',
  name: 'Virginia Street Gym',
  replaces: ['w34047396'],
  keepCollider: true,
  find: { name: 'Virginia Street Gym' },
  photo: 'https://www.unr.edu/global/images/around-campus/virginiastreetgym.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.03, 1.00]);
    const [x, z] = frame.toWorld(0, frame.hd + 12.0);
    const [tx, tz] = frame.toWorld(0, frame.hd - 2.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'virginia-street-gym');
    const pal = builder.pal;
    // South (-0.03, +1.00) = iconic Art Deco ribbed concrete facade facing College Dr (virginiastreetgym.jpg!)
    const frame = analyzeFootprint(b.fp, [-0.03, 1.00]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 6.5 });

    const brickHex = mixHex(pal.brick, 0x8e4234, 0.35);
    const concHex = mixHex(pal.concrete, pal.concreteWarm, 0.50); // Art Deco architectural concrete
    const concLightHex = tintHex(concHex, 1.06);
    const roofHex = 0x5c6066; // weathered dark grey gymnasium gable roof
    const louverHex = 0x2d3238;
    const glassHex = pal.glassDark;

    // Lidar truth: outer wall parapet = base + 13.8 m, central N-S clear-span gable ridge = base + 19.6 m!
    const eaveY = h.base + Math.max(13.1, Math.min(13.9, h.wallH + 0.6));
    const ridgeH = Math.max(5.5, Math.max(h.top, h.base + 19.6) - eaveY);

    // 1. Main 38.7 m x 52.2 m red-brick perimeter envelope + crisp concrete top parapet coping
    const walls = extrudeFootprint(frame.ring, h.foundationY, eaveY - 0.65, b.holes, 0);
    builder.add('matte', walls, brickHex, { grad: { y0: h.base, y1: eaveY, lo: 0.92, hi: 1.03 } });
    walls?.dispose();

    const parapet = extrudeFootprint(frame.ring, eaveY - 0.65, eaveY + 0.25, b.holes, -0.22);
    builder.add('matte', parapet, concHex);
    parapet?.dispose();

    const flatDeck = extrudeFootprint(frame.ring, eaveY + 0.05, eaveY + 0.20, [], 1.0);
    builder.add('matte', flatDeck, pal.roofFlat);
    flatDeck?.dispose();

    // 2. Clear-Span Low-Pitched GABLED Gymnasium Roof (recessed behind outer lobbies, N-S ridge per lidar!)
    const gableW = Math.min(33.5, frame.w - 4.2);
    const gableD = Math.min(38.0, frame.d - 12.5);
    addGabledRoofBox(builder, frame, 0, eaveY + 0.15, 0, gableW, gableD, ridgeH, {
      overhang: 0.45, rakeOverhang: 0.45, roofHex, gableHex: concHex, trimHex: concLightHex, ridgeAlong: 'z',
    });
    // Iconic Triangular Dark Horizontal Louver Vents on BOTH South & North Gable Ends (virginiastreetgym.jpg!)
    for (const s of [-1, 1]) {
      const gz = s * (gableD * 0.5 + 0.10);
      builder.addLocalTriPrism('metal', frame, 0, eaveY + 0.75, gz, gableW * 0.56, ridgeH * 0.66, 0.26, louverHex);
      // Vertical steel mullions slicing the triangular gable vent (matching photo!)
      for (const mx of [-gableW * 0.14, 0, gableW * 0.14]) {
        const mh = ridgeH * 0.66 * (1 - Math.abs(mx) / (gableW * 0.28));
        builder.addLocalBox('matte', frame, mx, eaveY + 0.75, gz + s * 0.14, 0.26, mh, 0.18, concLightHex);
      }
    }

    // 3. Signature Art Deco / PWA Moderne Ribbed Concrete South Main Facade (virginiastreetgym.jpg!)
    const decoW = Math.min(25.5, frame.w * 0.66);
    const decoY0 = h.base + 4.4;
    const decoH = (eaveY - 0.55) - decoY0;
    const frontZ = frame.hd;
    // Recessed concrete main panel + proud vertical pilasters dividing 8 bays
    builder.addLocalBox('matte', frame, 0, decoY0, frontZ + 0.14, decoW, decoH, 0.34, concHex);
    const bays = 8;
    for (let i = 0; i <= bays; i++) {
      const px = -decoW * 0.5 + (decoW * i) / bays;
      builder.addLocalBox('matte', frame, px, decoY0, frontZ + 0.36, 0.52, decoH + 0.2, 0.48, concLightHex);
    }
    // Upper recessed clerestory frieze panel strip along top of the 8 bays
    builder.addLocalBox('matte', frame, 0, eaveY - 2.35, frontZ + 0.24, decoW - 0.5, 1.25, 0.24, tintHex(concLightHex, 1.04));
    // Speedline / Streamline ribbed horizontal cantilevered entrance canopy!
    const canopyY = h.base + 4.1;
    const canopyW = decoW * 0.44;
    for (let r = 0; r < 3; r++) {
      builder.addLocalBox('matte', frame, -decoW * 0.12, canopyY + r * 0.30, frontZ + 1.15, canopyW + 0.2, 0.18, 2.3, concLightHex);
    }
    // Ground-floor glass-block / lobby glazing + recessed entry doors below canopy
    builder.addLocalBox('glass', frame, 0, h.base + 0.9, frontZ + 0.10, decoW * 0.78, 2.8, 0.18, glassHex);

    // Matching vertical Art Deco concrete pilaster bays on East & West side walls (visible right side of photo!)
    for (const side of [-1, 1]) {
      const sx = side * frame.hw;
      const sidePanelD = frame.d * 0.62;
      builder.addLocalBox('matte', frame, sx + side * 0.14, decoY0 + 0.6, 0, 0.32, decoH - 0.6, sidePanelD, concHex);
      for (let i = 0; i <= 8; i++) {
        const pz = -sidePanelD * 0.5 + (sidePanelD * i) / 8;
        builder.addLocalBox('matte', frame, sx + side * 0.34, decoY0 + 0.6, pz, 0.44, decoH - 0.5, 0.52, concLightHex);
      }
      // Continuous horizontal Streamline belt below side ribs
      builder.addLocalBox('matte', frame, sx + side * 0.26, decoY0 - 0.25, 0, 0.48, 0.85, sidePanelD + 0.6, concLightHex);
    }

    // Approach steps along South facade
    const [ex, ez] = frame.toWorld(0, frontZ + 2.2);
    const sBot = Math.min(h.base, groundY(ctx, ex, ez, h.base));
    addLocalStairs(builder, frame, -decoW * 0.12, sBot - 0.2, h.base + 0.9, frontZ + 0.3, canopyW, 1.8, 3, concHex, 1, ctx, true);

    return builder.build();
  },
};

export const HISTORIC_HALLS = [
  LINCOLN_HALL,
  MANZANITA_HALL,
  MACKAY_SCIENCE,
  FRANDSEN_HUMANITIES,
  PALMER_ENGINEERING,
  CLARK_ADMINISTRATION,
  JONES_CENTER,
  THOMPSON_BUILDING,
  VIRGINIA_STREET_GYM,
];
