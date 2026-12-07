import * as THREE from 'three';
import {
  RealLandmarkBuilder,
  analyzeFootprint,
  buildingHeights,
  ringGroundStats,
  groundY,
  computeEntrance,
  resolveBuilding,
  clampRingLocalZ,
  addPiercedWall,
  buildRegularOpenings,
  addClassicalColumn,
  addMoldedCornice,
  addHippedRoof,
  addGabledRoof,
  addLocalArchBay,
  addLocalStairs,
  addLocalColliderBox,
} from './arch.js';

/**
 * Stepped historic red-brick pedimented dormer with paired dark windows, stone corner corbels,
 * stone raking coping, and shingled roof (Lincoln Hall & Manzanita Hall, 3161660009_.jpg & UN_RENO.jpg!).
 */
function addBrickDormer(builder, frame, lx, y0, lz, width, height, localRotY, {
  brickMat = 'brick_red',
  stoneMat = 'sandstone',
  roofMat = 'roof_shingle',
  frameMat = 'metal_dark',
  glassMat = 'glass',
  depth = 2.65,
} = {}) {
  const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
  const fz = depth * 0.5;
  const fdx = sin * fz, fdz = cos * fz;

  // Brick cheek box + triangular brick gable pediment
  builder.addLocalBox(brickMat, frame, lx, y0, lz, width, height, depth, localRotY);
  const pedH = height * 0.50;
  builder.addLocalTriPrism(brickMat, frame, lx, y0 + height, lz, width, pedH, depth, localRotY);

  // Shingled pitched dormer roof + pale stone raking front coping
  const m = frame.localMatrix(lx, y0, lz, localRotY);
  const slopeLen = Math.hypot(width * 0.5 + 0.22, pedH + 0.14);
  const slopeAng = Math.atan2(pedH + 0.08, width * 0.5 + 0.18);
  for (const s of [-1, 1]) {
    const rg = new THREE.BoxGeometry(slopeLen, 0.13, depth + 0.28);
    rg.rotateZ(-s * slopeAng);
    rg.translate(s * (width * 0.25 + 0.08), height + pedH * 0.5 + 0.10, -0.04);
    builder.add(roofMat, rg, { matrix: m });
    rg.dispose();
    const cg = new THREE.BoxGeometry(slopeLen + 0.08, 0.16, 0.30);
    cg.rotateZ(-s * slopeAng);
    cg.translate(s * (width * 0.25 + 0.08), height + pedH * 0.5 + 0.12, fz + 0.06);
    builder.add(stoneMat, cg, { matrix: m });
    cg.dispose();
  }

  // Stone corner corbel blocks at dormer eave (clearly visible on Lincoln & Manzanita in 3161660009_.jpg!)
  for (const s of [-1, 1]) {
    const ox = cos * (s * (width * 0.5 + 0.08));
    const oz = -sin * (s * (width * 0.5 + 0.08));
    builder.addLocalBox(stoneMat, frame, lx + fdx + ox, y0 + height - 0.28, lz + fdz + oz, 0.30, 0.34, 0.30, localRotY);
  }

  // Paired deeply recessed dark windows with stone sill & frames on front dormer face
  for (const s of [-0.23, 0.23]) {
    const ox = cos * (s * width);
    const oz = -sin * (s * width);
    const wx = lx + fdx + ox, wz = lz + fdz + oz;
    const winW = width * 0.32, winH = height * 0.68;
    builder.addLocalBox('interior_dark', frame, wx, y0 + 0.20, wz, winW + 0.08, winH + 0.06, 0.10, localRotY);
    builder.addLocalBox(glassMat, frame, wx + sin * 0.03, y0 + 0.23, wz + cos * 0.03, winW - 0.04, winH - 0.04, 0.04, localRotY);
    builder.addLocalBox(frameMat, frame, wx + sin * 0.055, y0 + 0.20 + winH * 0.5, wz + cos * 0.055, winW, 0.06, 0.06, localRotY);
    builder.addLocalBox(stoneMat, frame, wx + sin * 0.08, y0 + 0.08, wz + cos * 0.08, winW + 0.16, 0.13, 0.24, localRotY);
  }
}

/**
 * Stepped/corbeled historic brick dentil eave cornice (Lincoln Hall & Manzanita Hall, 3161660009_.jpg & UN_RENO.jpg!)
 */
function addBrickCorbelCornice(builder, frame, ring, eaveY, brickMat, stoneMat, holes = []) {
  builder.addFootprintExtrude(brickMat, frame, ring, eaveY - 0.44, eaveY - 0.18, holes, -0.10);
  builder.addFootprintExtrude(brickMat, frame, ring, eaveY - 0.18, eaveY + 0.06, holes, -0.26);
  builder.addFootprintExtrude(stoneMat, frame, ring, eaveY - 0.52, eaveY - 0.44, holes, -0.14);
}

/** Classic campus stone urn perched on porch cheek walls (visible at Frandsen & Mackay Science!). */
function addStoneUrn(builder, frame, lx, y0, lz, matId = 'sandstone') {
  const profile = [
    [0.24, 0.00], [0.24, 0.08], [0.14, 0.14], [0.12, 0.26],
    [0.28, 0.44], [0.32, 0.64], [0.24, 0.80], [0.28, 0.88], [0.20, 0.88],
  ];
  builder.addLocalLathe(matId, frame, lx, y0, lz, profile, 14);
}

// ============================================================================
// 1. LINCOLN HALL (1896, Percy & Hamilton) — Steep cross-gabled brick hall,
//    stepped Dutch/curvilinear brick gables, brick dormers, central gable oculus,
//    rock-faced stone Romanesque arched porch, and octagonal cream cupola!
//    Photo ref: University_of_Nevada_Reno_Nevada_3161660009_.jpg
// ============================================================================
export const LINCOLN_HALL_REAL = {
  id: 'lincoln-hall',
  name: 'Lincoln Hall',
  replaces: ['w354410104'],
  keepCollider: true,
  find: { name: 'Lincoln Hall' },
  photo: 'https://commons.wikimedia.org/wiki/File:University_of_Nevada_,_Reno,_Nevada_(3161660009).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const [x, z] = frame.toWorld(0.4, frame.hd + 12.0);
    const [tx, tz] = frame.toWorld(0.4, frame.hd - 1.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'lincoln-hall');
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const h = buildingHeights(b, { wallH: 12.8, roofH: 1.0 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat  = 'brick_red';
    const brickDark = 'brick_historic';
    const stoneMat  = 'granite';
    const trimStone = 'sandstone';
    const roofMat   = 'roof_shingle';
    const creamMat  = 'wood_painted';
    const spireMat  = 'copper_patina';
    const ironMat   = 'metal_dark';
    const glassMat  = 'glass';

    const baseTop = h.base + 1.40;
    const eaveY = Math.min(h.base + 8.65, h.top - 8.05);
    const wallTop = eaveY - 0.48;
    const ridgeH = Math.max(2.9, Math.min(3.55, (h.top - 4.75) - eaveY));
    const ridgeY = eaveY + ridgeH;

    // 1. Rusticated granite basement plinth + interior core
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, foundationY, baseTop, b.holes, -0.12);
    builder.addFootprintExtrude(trimStone, frame, frame.ring, baseTop - 0.14, baseTop + 0.08, b.holes, -0.18);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, wallTop + 0.2, b.holes, 0.36);

    // 2. Pierced 2-story red-brick H-plan walls (segmental-arched 1st floor + rectangular 2nd floor, per 3161660009_.jpg!)
    const f1Y = baseTop + 0.72;
    const f2Y = baseTop + (wallTop - baseTop) * 0.53;
    const winH = Math.min(2.25, (wallTop - baseTop) * 0.33);
    const lr = frame.localRing;

    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 0.2) continue;
      const ops = len >= 3.8 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.30,
        winH,
        spacing: 3.3,
        margin: 1.5,
        arch: ['segmental', 'rect'],
        archRise: 0.18,
        panesX: 2,
        panesY: 2,
        frameMat: ironMat,
        muntinMat: 'concrete_precast',
        sillMat: trimStone,
        lintelMat: [null, trimStone],
        hoodMat: [brickDark, null],
        glassMat,
      }) : [];
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.06, wallTop, brickMat, ops, { depth: 0.28 });
    }

    // Corbeled brick dentil cornice all around
    addBrickCorbelCornice(builder, frame, frame.ring, eaveY, brickDark, trimStone, b.holes);

    // 3. Steep Cross-Gabled Roof (central W-E bar + West & East N-S wings)
    addGabledRoof(builder, frame, 0.2, eaveY, 0.2, 26.0, 14.2, ridgeH, roofMat, {
      overhang: 0.52, rakeOverhang: 0.35, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'x',
    });
    addGabledRoof(builder, frame, -14.45, eaveY, 0.0, 9.7, 21.3, ridgeH * 0.94, roofMat, {
      overhang: 0.48, rakeOverhang: 0.35, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'z',
    });
    addGabledRoof(builder, frame, 14.85, eaveY, 0.0, 9.0, 21.3, ridgeH * 0.94, roofMat, {
      overhang: 0.48, rakeOverhang: 0.35, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'z',
    });

    // Curvilinear Dutch-gable brick parapet caps & attic twin windows on the wing gables (3161660009_.jpg!)
    for (const wx of [-14.45, 14.85]) {
      for (const sz of [-1, 1]) {
        const gz = sz * 10.62;
        const rot = sz > 0 ? 0 : Math.PI;
        // Semicircular Dutch gable crest medallion at peak
        const crestG = new THREE.CylinderGeometry(1.35, 1.35, 0.44, 14, 1, false, 0, Math.PI);
        crestG.rotateZ(Math.PI * 0.5);
        crestG.rotateY(Math.PI * 0.5);
        builder.add(brickMat, crestG, { matrix: frame.localMatrix(wx, eaveY + ridgeH * 0.88, gz, rot) });
        crestG.dispose();
        // Paired gable attic windows
        for (const ox of [-0.95, 0.95]) {
          builder.addLocalBox('interior_dark', frame, wx + ox, eaveY + 0.55, gz + sz * 0.02, 0.92, 1.48, 0.14, rot);
          builder.addLocalBox(glassMat, frame, wx + ox, eaveY + 0.58, gz + sz * 0.06, 0.82, 1.40, 0.05, rot);
          builder.addLocalBox(trimStone, frame, wx + ox, eaveY + 0.43, gz + sz * 0.08, 1.12, 0.13, 0.22, rot);
        }
      }
    }

    // 4. Stepped Brick Pedimented Dormers + Central Wall-Gable with Round Louvered Oculus & Chimney Stacks (3161660009_.jpg!)
    for (const lx of [-6.0, 6.8]) {
      addBrickDormer(builder, frame, lx, eaveY - 0.15, 6.2, 3.15, 2.38, 0, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
      addBrickDormer(builder, frame, lx, eaveY - 0.15, -5.8, 3.15, 2.38, Math.PI, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
    }
    // Center South dormer & North tall brick wall-gable bay with round oculus vent & flanking brick chimney stack!
    addBrickDormer(builder, frame, 0.4, eaveY - 0.15, 6.2, 3.15, 2.38, 0, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
    addBrickDormer(builder, frame, 0.4, eaveY - 0.15, -5.8, 3.30, 2.85, Math.PI, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
    // Flanking heavy brick chimney stacks beside central bay (3161660009_.jpg)
    for (const cx of [-2.2, 3.0]) {
      builder.addLocalBox(brickDark, frame, cx, eaveY - 0.4, -6.2, 1.45, ridgeH + 1.35, 1.35);
      builder.addLocalBox(brickDark, frame, cx, ridgeY + 0.72, -6.2, 1.66, 0.24, 1.56);
      builder.addLocalBox(trimStone, frame, cx, ridgeY + 0.96, -6.2, 1.72, 0.12, 1.62);
    }

    // 5. ICONIC CENTRAL CREAM OCTAGONAL LOUVERED CUPOLA + VERDIGRIS SPIRE & WEATHERVANE (scaled to exact lidar top!)
    const cupY0 = ridgeY - 0.45;
    const cupAvail = Math.max(3.6, (h.top - 0.04) - cupY0);
    const drumBaseH = cupAvail * 0.22;
    const louverH   = cupAvail * 0.27;
    const cornH     = cupAvail * 0.05;
    const spireH    = cupAvail * 0.30;
    const vaneH     = cupAvail * 0.16;
    builder.addLocalCyl(creamMat, frame, 0.4, cupY0, 0.2, 1.38, 1.72, drumBaseH, 8);
    builder.addLocalCyl(creamMat, frame, 0.4, cupY0 + drumBaseH, 0.2, 1.34, 1.34, louverH, 8);
    // Dark louvered recessed panels around the 8 cupola faces
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI * 2) / 8 + Math.PI / 8;
      builder.addLocalBox(ironMat, frame, 0.4 + Math.sin(a) * 1.24, cupY0 + drumBaseH + louverH * 0.12, 0.2 + Math.cos(a) * 1.24, 0.62, louverH * 0.76, 0.10, a);
    }
    const cupCornY = cupY0 + drumBaseH + louverH;
    builder.addLocalCyl(creamMat, frame, 0.4, cupCornY, 0.2, 1.62, 1.42, cornH, 8);
    // Conical weathered copper/zinc spire + bronze orb & weathervane cross!
    const spireY = cupCornY + cornH;
    builder.addLocalCyl(spireMat, frame, 0.4, spireY, 0.2, 0.09, 1.48, spireH, 8);
    const vaneY = spireY + spireH;
    builder.addLocalCyl('bronze_patina', frame, 0.4, vaneY, 0.2, 0.035, 0.05, vaneH, 8);
    const orbG = new THREE.SphereGeometry(0.16, 10, 8);
    builder.add('bronze_patina', orbG, { matrix: frame.localMatrix(0.4, vaneY + vaneH * 0.25, 0.2, 0) });
    orbG.dispose();
    builder.addLocalBox('bronze_patina', frame, 0.4, vaneY + vaneH * 0.78, 0.2, 0.92, 0.05, 0.05);
    builder.addLocalBox('bronze_patina', frame, 0.4, vaneY + vaneH * 0.78, 0.2, 0.05, 0.05, 0.92);

    // 6. ONE-STORY ROMANESQUE ROCK-FACED STONE & BRICK ARCHED SOUTH PORCH (filling H-recess!)
    const porchFloorY = baseTop + 0.05;
    const porchTopY = baseTop + 4.45;
    const porchH = porchTopY - porchFloorY;
    const porchZ = 9.95;
    const porchMidX = 0.4;
    const porchW = 20.1;

    builder.addLocalBox(stoneMat, frame, porchMidX, foundationY, 8.75, porchW, porchFloorY - foundationY, 3.6);
    builder.addLocalBox(brickMat, frame, porchMidX, porchTopY - 0.36, 8.75, porchW + 0.2, 0.42, 3.7);
    builder.addLocalBox(trimStone, frame, porchMidX, porchTopY + 0.04, porchZ, porchW + 0.34, 0.64, 0.48);

    // Central wide rusticated stone Romanesque arch + 4 flanking red-brick arches
    addLocalArchBay(builder, frame, porchMidX, porchFloorY, porchZ, 5.2, porchH - 0.45, porchH + 0.72, 0.74, stoneMat, trimStone, 0);
    for (const s of [-1, 1]) {
      addLocalArchBay(builder, frame, porchMidX + s * 4.4, porchFloorY, porchZ, 3.6, porchH - 0.55, porchH, 0.54, brickMat, stoneMat, 0);
      addLocalArchBay(builder, frame, porchMidX + s * 8.0, porchFloorY, porchZ, 3.6, porchH - 0.55, porchH, 0.54, brickMat, stoneMat, 0);
    }

    const [sx, sz] = frame.toWorld(porchMidX, porchZ + 2.4);
    const stairBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, porchMidX, stairBot - 0.04, porchFloorY, porchZ + 0.36, 4.6, 2.2, 5, stoneMat, 1, ctx, {
      withCollider: true, cheekMat: stoneMat, handrails: true,
    });
    addLocalColliderBox(ctx, frame, porchMidX, foundationY, 8.75, porchW, 3.6, porchFloorY);

    return builder.build();
  },
};

// ============================================================================
// 2. MANZANITA HALL (1896, Percy & Hamilton) — Steep cross-gabled brick hall
//    overlooking Manzanita Lake (UN_RENO.jpg!): rusticated stone plinth,
//    corbeled brick cornice, 2 cross-gabled east wings with semicircular arch
//    attic louvers & paired gable windows, 4 brick dormers, 3-arch south porch!
// ============================================================================
export const MANZANITA_HALL_REAL = {
  id: 'manzanita-hall',
  name: 'Manzanita Hall',
  replaces: ['w354410123'],
  keepCollider: true,
  find: { name: 'Manzanita Hall' },
  photo: 'https://commons.wikimedia.org/wiki/File:UN_RENO.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const [x, z] = frame.toWorld(-3.2, frame.hd + 11.0);
    const [tx, tz] = frame.toWorld(-3.2, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'manzanita-hall');
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 13.3, roofH: 0.7 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat  = 'brick_red';
    const brickDark = 'brick_historic';
    const stoneMat  = 'granite';
    const trimStone = 'sandstone';
    const roofMat   = 'roof_shingle';
    const ironMat   = 'metal_dark';
    const glassMat  = 'glass';

    const baseTop = h.base + 1.55;
    const porchTopY = baseTop + 4.20;
    const eaveY = Math.min(h.base + 9.2, h.top - 3.65);
    const wallTop = eaveY - 0.44;
    const ridgeH = Math.max(2.8, Math.min(3.45, (h.top - 0.18) - eaveY));

    // Clamp 1-story South 3-arch porch stub (lz > 21.7) so main walls rise cleanly above porch deck!
    const upperRing = clampRingLocalZ(frame, 21.7);
    const upperLocal = upperRing.map(([x, z]) => frame.toLocal(x, z));

    // 1. Tall rusticated grey granite basement plinth (prominent in UN_RENO.jpg!) + interior core
    builder.addFootprintExtrude(stoneMat, frame, upperRing, foundationY, baseTop, b.holes, -0.12);
    builder.addFootprintExtrude(trimStone, frame, upperRing, baseTop - 0.14, baseTop + 0.08, b.holes, -0.18);
    builder.addFootprintExtrude('interior_dark', frame, upperRing, baseTop, wallTop + 0.2, b.holes, 0.36);

    // 2. Pierced 2-story warm red-brick walls with recessed dark double-hung windows
    const f1Y = baseTop + 0.72;
    const f2Y = baseTop + (wallTop - baseTop) * 0.53;
    const winH = Math.min(2.25, (wallTop - baseTop) * 0.32);

    for (let i = 0; i < upperLocal.length; i++) {
      const a = upperLocal[i], c = upperLocal[(i + 1) % upperLocal.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 0.25) continue;
      const ops = len >= 3.6 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.28,
        winH,
        spacing: 3.55,
        margin: 1.45,
        panesX: 2,
        panesY: 2,
        frameMat: ironMat,
        muntinMat: 'concrete_precast',
        sillMat: trimStone,
        lintelMat: trimStone,
        glassMat,
      }) : [];
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.06, wallTop, brickMat, ops, { depth: 0.28 });
    }

    addBrickCorbelCornice(builder, frame, upperRing, eaveY, brickDark, trimStone, b.holes);

    // 3. Steep Cross-Gabled Roof (main N-S spine + SE & NE East cross-gables overlooking Manzanita Lake!)
    addGabledRoof(builder, frame, -3.4, eaveY, -1.8, 12.0, 47.0, ridgeH, roofMat, {
      overhang: 0.48, rakeOverhang: 0.30, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'z',
    });
    addGabledRoof(builder, frame, 4.1, eaveY, 15.95, 13.6, 11.6, ridgeH * 0.95, roofMat, {
      overhang: 0.45, rakeOverhang: 0.30, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'x',
    });
    addGabledRoof(builder, frame, 4.1, eaveY, -21.05, 13.6, 8.6, ridgeH * 0.86, roofMat, {
      overhang: 0.45, rakeOverhang: 0.30, gableMat: brickMat, trimMat: trimStone, ridgeAlong: 'x',
    });

    // Helper for Manzanita's signature gable-end motif: twin attic windows + semicircular dark fanlight arch (UN_RENO.jpg!)
    const addGableEndDetails = (gx, gz, localRotY, fanR = 0.88) => {
      const cos = Math.cos(localRotY), sin = Math.sin(localRotY);
      const fx = sin * 0.08, fz = cos * 0.08;
      for (const s of [-0.92, 0.92]) {
        const ox = cos * s, oz = -sin * s;
        builder.addLocalBox('interior_dark', frame, gx + ox + fx * 0.5, eaveY + 0.42, gz + oz + fz * 0.5, 0.96, 1.48, 0.14, localRotY);
        builder.addLocalBox(glassMat, frame, gx + ox + fx, eaveY + 0.46, gz + oz + fz, 0.86, 1.38, 0.04, localRotY);
      }
      builder.addLocalBox(trimStone, frame, gx + fx * 1.2, eaveY + 0.30, gz + fz * 1.2, 3.15, 0.14, 0.24, localRotY);
      // Semicircular dark louvered attic fanlight arch with stone sill
      const fanG = new THREE.CylinderGeometry(fanR, fanR, 0.22, 14, 1, false, 0, Math.PI);
      fanG.rotateZ(Math.PI * 0.5);
      fanG.rotateY(Math.PI * 0.5);
      builder.add(ironMat, fanG, { matrix: frame.localMatrix(gx + fx * 0.6, eaveY + 2.28, gz + fz * 0.6, localRotY) });
      fanG.dispose();
      builder.addLocalBox(trimStone, frame, gx + fx * 1.1, eaveY + 2.18, gz + fz * 1.1, fanR * 2.15, 0.14, 0.22, localRotY);
    };
    // South main gable + BOTH East lake-facing cross-wing gables (directly matching UN_RENO.jpg!)
    addGableEndDetails(-3.4, 21.74, 0, 0.88);
    addGableEndDetails(10.84, 15.95, Math.PI * 0.5, 0.85);
    addGableEndDetails(10.84, -21.05, Math.PI * 0.5, 0.78);

    // 4 Brick Pedimented Dormers grouped 2+2 along the East lake-facing central roof slope (UN_RENO.jpg!)
    for (const lz of [-9.0, -4.4, 1.4, 6.0]) {
      addBrickDormer(builder, frame, 1.8, eaveY - 0.15, lz, 2.65, 2.05, Math.PI * 0.5, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
    }
    // West slope dormers + SE south-facing dormer
    for (const lz of [-8.0, 0.0, 7.5]) {
      addBrickDormer(builder, frame, -8.5, eaveY - 0.15, lz, 2.85, 2.15, -Math.PI * 0.5, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });
    }
    addBrickDormer(builder, frame, 6.2, eaveY - 0.15, 21.1, 2.8, 2.15, 0, { brickMat, stoneMat: trimStone, roofMat, frameMat: ironMat, glassMat });

    // Brick chimney stack on West flank (capped cleanly within lidar top!)
    const chimTopY = Math.min(eaveY + ridgeH + 0.12, h.top - 0.24);
    builder.addLocalBox(brickDark, frame, -10.2, baseTop, 16.5, 1.45, chimTopY - baseTop, 2.15);
    builder.addLocalBox(trimStone, frame, -10.2, chimTopY, 16.5, 1.72, 0.20, 2.42);

    // 4. One-Story 3-Arch Brick & Rusticated-Stone South Entrance Porch (lz 21.7..25.3, lx -8.7..+2.2)
    const porchMidX = -3.25;
    const porchW = 10.9;
    const porchD = 3.6;
    const porchZ = 25.1;
    const porchFloorY = baseTop + 0.05;
    const porchH = porchTopY - porchFloorY;

    builder.addLocalBox(stoneMat, frame, porchMidX, foundationY, 23.5, porchW, porchFloorY - foundationY, porchD);
    builder.addLocalBox(brickMat, frame, porchMidX, porchTopY - 0.35, 23.5, porchW + 0.20, 0.42, porchD + 0.20);
    builder.addLocalBox(trimStone, frame, porchMidX, porchTopY + 0.05, porchZ, porchW + 0.30, 0.55, 0.46);
    const bayW = porchW / 3;
    for (let i = 0; i < 3; i++) {
      const bx = porchMidX - porchW * 0.5 + (i + 0.5) * bayW;
      addLocalArchBay(builder, frame, bx, porchFloorY, porchZ, bayW, porchH - 0.55, porchH, 0.54, brickMat, stoneMat, 0);
    }
    const [sx, sz] = frame.toWorld(porchMidX + 1.2, porchZ + 2.6);
    const stairBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, porchMidX + 1.2, stairBot - 0.04, porchFloorY, porchZ + 0.30, 3.6, 2.4, 6, stoneMat, 1, ctx, {
      withCollider: true, cheekMat: stoneMat, handrails: true,
    });
    addLocalColliderBox(ctx, frame, porchMidX, foundationY, 23.5, porchW, porchD, porchFloorY);

    return builder.build();
  },
};

// ============================================================================
// 3. FRANDSEN HUMANITIES (1918, W.O. Lewis) — Dark mottled brick Classical Revival,
//    signature 2-columns-in-antis Ionic limestone portico, stepped ashlar attic,
//    flanking stone urns, globe wall sconces, recessed basement windows & chimney!
//    Photo ref: Frandsen_Humanities_Building_...3161659939_.jpg
// ============================================================================
export const FRANDSEN_HUMANITIES_REAL = {
  id: 'frandsen-humanities',
  name: 'Frandsen Humanities',
  replaces: ['w354410067'],
  keepCollider: true,
  find: { name: 'Frandsen Humanities' },
  photo: 'https://commons.wikimedia.org/wiki/File:Frandsen_Humanities_Building,_University_of_Nevada_,_Reno,_Nevada_(3161659939).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const [x, z] = frame.toWorld(0, frame.hd + 12.0);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'frandsen-humanities');
    // +zLocal = East-Northeast facing Quad / Wolf Pack Way (3161659939_.jpg!)
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 13.8, roofH: 2.2 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_historic';
    const stoneMat = 'sandstone';
    const granMat  = 'granite';
    const roofMat  = 'roof_shingle';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 1.55;
    const eaveY = Math.min(h.eave - 0.50, h.top - 2.60);
    const wallTop = eaveY - 0.86;
    const ridgeH = Math.max(2.0, Math.min(2.45, (h.top - 0.10) - eaveY));

    // 1. Dark brick raised basement plinth + sandstone water-table cap + interior core
    builder.addFootprintExtrude(brickMat, frame, frame.ring, foundationY, baseTop - 0.14, b.holes, -0.10);
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, baseTop - 0.14, baseTop + 0.08, b.holes, -0.18);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, wallTop + 0.2, b.holes, 0.44);
    builder.addFootprintAOStrip(frame, frame.ring, h.base - 0.05, h.base + 0.85, [0.02, 0.02, 0.025, 0.50], [0.02, 0.02, 0.025, 0.0], 0.12);
    builder.addWallAOStrip(frame, -6.3, frame.hd, 6.3, frame.hd, baseTop + 0.06, wallTop, [0.015, 0.018, 0.024, 0.30], [0.015, 0.018, 0.024, 0.62], 0.018);

    // 2. Pierced 2-story dark collegiate brick facades (tall dark 6-over-6 windows with sandstone sills!)
    const f1Y = baseTop + 1.02;
    const f2Y = baseTop + (wallTop - baseTop) * 0.55;
    const winH = Math.min(3.05, (wallTop - baseTop) * 0.34);
    const portW = 12.6;
    const lr = frame.localRing;

    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      const isEastFront = nz > 0.85;
      const ops = len >= 3.8 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.52,
        winH,
        spacing: 3.65,
        margin: 1.85,
        panesX: 3,
        panesY: 4,
        frameMat: ironMat,
        muntinMat: ironMat,
        sillMat: stoneMat,
        lintelMat: null,
        glassMat,
        skipPredicate: (u) => {
          if (!isEastFront) return false;
          const lx = a[0] + (dx / len) * u;
          return Math.abs(lx) < portW * 0.5 + 0.8;
        },
      }) : [];
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.06, wallTop, brickMat, ops, { depth: 0.38 });
    }

    // 3. Classical sandstone dentil cornice & hipped shingled roof + signature roof chimney (3161659939_.jpg!)
    addMoldedCornice(builder, frame, frame.ring, eaveY, stoneMat, {
      friezeH: 0.42, corniceH: 0.42, proj: 0.46, holes: b.holes, dentils: true,
    });
    addHippedRoof(builder, frame, 0, eaveY + 0.04, 0.8, 56.3, 18.2, ridgeH, roofMat, {
      overhang: 0.52, ridgeAlong: 'x', flatTopFrac: 0.20, soffitMat: stoneMat,
    });
    // Iconic slender brick roof chimney (left/south slope in 3161659939_.jpg, capped strictly <= lidar top)
    const frChimTop = h.top - 0.22;
    builder.addLocalBox(brickMat, frame, 14.2, eaveY + 0.8, 2.5, 1.18, Math.max(1.2, frChimTop - (eaveY + 0.8)), 1.18);
    builder.addLocalBox(stoneMat, frame, 14.2, frChimTop, 2.5, 1.38, 0.18, 1.38);

    // 4. SIGNATURE 2-COLUMNS-IN-ANTIS IONIC LIMESTONE PORTICO (3161659939_.jpg!)
    const portD = 2.85;
    const portZ = frame.hd + portD * 0.5;
    const portFrontZ = frame.hd + portD;
    const [fx, fz] = frame.toWorld(0, portFrontZ + 0.5);
    const frontGrade = groundY(ctx, fx, fz, h.base);
    const colBaseY = Math.max(baseTop + 0.12, frontGrade + 0.65);
    const entabY = eaveY - 1.50;
    const colH = entabY - colBaseY;

    builder.addLocalBox(stoneMat, frame, 0, foundationY, portZ, portW + 0.6, colBaseY - foundationY, portD + 0.4);
    // Flanking broad smooth limestone antae pilasters + 2 central sculpted Ionic limestone columns!
    for (const s of [-1, 1]) {
      builder.addLocalBox(stoneMat, frame, s * (portW * 0.425), colBaseY, portFrontZ - 0.62, 1.65, colH, 1.25);
      builder.addLocalBox(stoneMat, frame, s * (portW * 0.425), entabY - 0.34, portFrontZ - 0.62, 1.86, 0.34, 1.44);
      addClassicalColumn(builder, frame, s * (portW * 0.155), colBaseY, portFrontZ - 0.62, colH, 0.54, stoneMat, { order: 'ionic', segs: 20 });
    }
    // Classical architrave, FRANDSEN frieze, projecting cornice & stepped ashlar limestone attic parapet (<= lidar top)!
    builder.addLocalBox(stoneMat, frame, 0, entabY, portZ, portW + 0.45, 1.52, portD + 0.48);
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.02, portZ, portW + 0.96, 0.26, portD + 0.88);
    const frAtticH = Math.max(1.4, Math.min(2.10, (h.top - 0.30) - (eaveY + 0.28)));
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.28, portZ, portW + 0.10, frAtticH, portD + 0.16);
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.28 + frAtticH, portZ, portW + 0.44, 0.22, portD + 0.48);

    // Recessed glazed double doors + twin glowing warm globe wall sconces inside portico (3161659939_.jpg!)
    builder.addLocalBox(stoneMat, frame, 0, colBaseY, frame.hd + 0.08, 2.85, 3.65, 0.24);
    builder.addLocalBox('glass_lit', frame, 0, colBaseY + 0.08, frame.hd + 0.16, 2.15, 3.25, 0.12);
    builder.addLocalBox(ironMat, frame, 0, colBaseY + 0.08, frame.hd + 0.20, 0.08, 3.25, 0.08);
    for (const s of [-1, 1]) {
      const gx = s * 1.95;
      const gOrb = new THREE.SphereGeometry(0.17, 10, 8);
      builder.add('lamp_globe', gOrb, { matrix: frame.localMatrix(gx, colBaseY + 2.55, frame.hd + 0.30, 0) });
      gOrb.dispose();
    }

    // Approach granite stairs flanked by brick cheek pedestals topped with classic stone urns (3161659939_.jpg!)
    const [sx, sz] = frame.toWorld(0, portFrontZ + 2.2);
    const sBot = groundY(ctx, sx, sz, frontGrade);
    const stairW = portW * 0.56;
    addLocalStairs(builder, frame, 0, sBot - 0.05, colBaseY, portFrontZ + 0.10, stairW, 2.35, 6, granMat, 1, ctx, {
      withCollider: true, handrails: true,
    });
    for (const s of [-1, 1]) {
      const ux = s * (stairW * 0.5 + 0.72);
      const uz = portFrontZ + 0.95;
      builder.addLocalBox(brickMat, frame, ux, sBot - 0.55, uz, 1.35, (colBaseY - sBot) + 0.72, 1.55);
      builder.addLocalBox(stoneMat, frame, ux, colBaseY + 0.16, uz, 1.48, 0.14, 1.68);
      addStoneUrn(builder, frame, ux, colBaseY + 0.30, uz, stoneMat);
    }
    addLocalColliderBox(ctx, frame, 0, foundationY, portZ, portW + 0.6, portD + 0.4, colBaseY);

    return builder.build();
  },
};

// ============================================================================
// 4. THOMPSON BUILDING (1920, F.J. DeLongchamps) — Georgian Revival red brick,
//    grand 4-column Ionic limestone portico + engaged corner pilasters + dentil
//    cornice + stepped ashlar limestone attic + 4 wide RED-BRICK entry steps +
//    limestone KEYSTONE 1st-floor windows!
//    Photo ref: Thompson_Building_...3161659989_.jpg
// ============================================================================
export const THOMPSON_BUILDING_REAL = {
  id: 'thompson-building',
  name: 'Thompson Building',
  replaces: ['w354410224'],
  keepCollider: true,
  find: { name: 'Thompson Building' },
  photo: 'https://commons.wikimedia.org/wiki/File:Thompson_Building,_University_of_Nevada_,_Reno,_Nevada_(3161659989).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const [x, z] = frame.toWorld(0, 11.4 + 11.5);
    const [tx, tz] = frame.toWorld(0, 9.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'thompson-building');
    // +zLocal = East-Northeast facing Quad / Wolf Pack Way (3161659989_.jpg!)
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const h = buildingHeights(b, { wallH: 9.7, roofH: 3.0 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_historic';
    const stoneMat = 'sandstone';
    const roofMat  = 'slate';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 1.05;
    const eaveY = Math.min(Math.max(h.eave, h.base + 9.7), h.top - 2.65);
    const wallTop = eaveY - 0.80;
    const ridgeH = Math.max(2.0, Math.min(2.55, (h.top - 0.10) - eaveY));

    // Clamp portico stub (lz > 9.0) so open 4-column Ionic portico projects cleanly in front!
    const bodyRing = clampRingLocalZ(frame, 9.0);
    const bodyLocal = bodyRing.map(([x, z]) => frame.toLocal(x, z));

    // 1. Limestone water-table plinth + interior core
    builder.addFootprintExtrude(stoneMat, frame, bodyRing, foundationY, baseTop, b.holes, -0.14);
    builder.addFootprintExtrude('interior_dark', frame, bodyRing, baseTop, wallTop + 0.2, b.holes, 0.36);

    // 2. Pierced 2-story dark red-brick walls with 1st-floor LIMESTONE KEYSTONES (3161659989_.jpg!)
    const f1Y = baseTop + 0.82;
    const f2Y = baseTop + (wallTop - baseTop) * 0.54;
    const winH = Math.min(2.50, (wallTop - baseTop) * 0.34);
    const portW = 12.2;

    for (let i = 0; i < bodyLocal.length; i++) {
      const a = bodyLocal[i], c = bodyLocal[(i + 1) % bodyLocal.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      const isFront = nz > 0.85 && Math.abs(a[1] - 9.0) < 0.5;
      if (isFront) continue; // Handled below as one clean 50.5m pierced East front wall
      const ops = len >= 3.8 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.46,
        winH,
        spacing: 3.7,
        margin: 1.8,
        panesX: 3,
        panesY: 3,
        frameMat: ironMat,
        muntinMat: 'concrete_precast',
        sillMat: stoneMat,
        lintelMat: [null, null],
        keystone: [true, false],
        keystoneMat: stoneMat,
        glassMat,
      }) : [];
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.04, wallTop, brickMat, ops, { depth: 0.30 });
    }

    // Unified East Quad front wall at lz = 9.0 (-25.26 .. +25.23) with crisp 1st-floor limestone keystones!
    const frontX0 = -25.26, frontX1 = 25.23;
    const frontLen = frontX1 - frontX0;
    const frontOps = buildRegularOpenings(frontLen, {
      yFloors: [f1Y, f2Y],
      winW: 1.48,
      winH,
      spacing: 3.65,
      margin: 1.85,
      panesX: 3,
      panesY: 3,
      frameMat: ironMat,
      muntinMat: 'concrete_precast',
      sillMat: stoneMat,
      lintelMat: [null, null],
      keystone: [true, false],
      keystoneMat: stoneMat,
      glassMat,
      skipPredicate: (u) => Math.abs((frontX0 + u)) < portW * 0.5 + 0.6,
    });
    // Recessed entry doorway + flanking windows inside the Ionic portico
    frontOps.push({
      u: -frontX0, y: baseTop + 0.14, w: 2.35, h: 3.45,
      isDoor: true, glazedDoor: true,
      doorMat: 'wood_door', frameMat: stoneMat, sillMat: stoneMat, lintelMat: stoneMat, lintelH: 0.24, glassMat: 'glass_lit',
    });
    frontOps.push({
      u: -frontX0, y: f2Y, w: 1.48, h: winH,
      panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, glassMat: 'glass_lit',
    });
    addPiercedWall(builder, frame, frontX0, 9.0, frontX1, 9.0, baseTop + 0.04, wallTop, brickMat, frontOps, { depth: 0.30 });

    // 3. Classical limestone dentil cornice wrapping entire building + hipped dark slate roof!
    addMoldedCornice(builder, frame, bodyRing, eaveY, stoneMat, {
      friezeH: 0.38, corniceH: 0.42, proj: 0.46, holes: b.holes, dentils: true,
    });
    addHippedRoof(builder, frame, 0, eaveY + 0.04, -0.55, 50.5, 19.1, ridgeH, roofMat, {
      overhang: 0.52, ridgeAlong: 'x', flatTopFrac: 0.08, soffitMat: stoneMat,
    });

    // 4. GRAND 4-COLUMN IONIC LIMESTONE PORTICO + ENGAGED PILASTERS + STEPPED ASHLAR ATTIC (3161659989_.jpg!)
    const portD = 2.65;
    const portMidZ = 9.0 + portD * 0.5;
    const portFrontZ = 9.0 + portD;
    const colBaseY = baseTop + 0.08;
    const entabY = eaveY - 1.28;
    const colH = entabY - colBaseY;

    // Red-brick portico podium & 4 wide RED-BRICK entry steps with iron rails (unmistakable in 3161659989_.jpg!)
    builder.addLocalBox(brickMat, frame, 0, foundationY, portMidZ, portW + 0.6, colBaseY - foundationY, portD + 0.4);
    for (const frac of [-0.43, -0.145, 0.145, 0.43]) {
      addClassicalColumn(builder, frame, frac * portW, colBaseY, portFrontZ - 0.56, colH, 0.48, stoneMat, { order: 'ionic', segs: 20 });
    }
    // Square engaged limestone pilasters behind the outer Ionic columns (visible in 3161659989_.jpg!)
    for (const s of [-1, 1]) {
      builder.addLocalBox(stoneMat, frame, s * (portW * 0.43), colBaseY, 9.20, 1.15, colH, 0.42);
      builder.addLocalBox(stoneMat, frame, s * (portW * 0.43), entabY - 0.28, 9.26, 1.32, 0.28, 0.52);
    }

    // Stepped dentil entablature + tall stepped pale ashlar limestone attic parapet (capped <= lidar top!)
    builder.addLocalBox(stoneMat, frame, 0, entabY, portMidZ, portW + 0.5, 1.32, portD + 0.5);
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.02, portMidZ, portW + 1.05, 0.26, portD + 0.92);
    const thAtticH = Math.max(1.2, Math.min(1.88, (h.top - 0.54) - (eaveY + 0.28)));
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.28, portMidZ, portW - 0.15, thAtticH, portD + 0.14);
    builder.addLocalBox(stoneMat, frame, 0, eaveY + 0.28 + thAtticH, portMidZ, portW * 0.84, 0.44, portD - 0.16);

    const [sx, sz] = frame.toWorld(0, portFrontZ + 1.9);
    const sBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, 0, sBot - 0.04, colBaseY, portFrontZ + 0.12, portW + 0.8, 1.9, 4, 'brick_pavers', 1, ctx, {
      withCollider: true, handrails: true, nosingMat: stoneMat,
    });
    addLocalColliderBox(ctx, frame, 0, foundationY, portMidZ, portW + 0.6, portD + 0.4, colBaseY);

    return builder.build();
  },
};
