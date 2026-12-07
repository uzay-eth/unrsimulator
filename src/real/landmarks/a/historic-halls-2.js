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

function addStoneUrn(builder, frame, lx, y0, lz, matId = 'sandstone') {
  const profile = [
    [0.24, 0.00], [0.24, 0.08], [0.14, 0.14], [0.12, 0.26],
    [0.28, 0.44], [0.32, 0.64], [0.24, 0.80], [0.28, 0.88], [0.20, 0.88],
  ];
  builder.addLocalLathe(matId, frame, lx, y0, lz, profile, 14);
}

// ============================================================================
// 5. MACKAY SCIENCE HALL (1930, F.J. DeLongchamps) — Georgian Revival red brick,
//    grand 6-column Ionic limestone portico + stepped ashlar attic parapet,
//    hipped dark slate roof, recessed multi-pane windows with stone sills & lintels!
//    Photo refs: 3162493896_.jpg, Quad_Pano_2.jpg, Uni_69.jpg
// ============================================================================
export const MACKAY_SCIENCE_REAL = {
  id: 'mackay-science',
  name: 'Mackay Science',
  replaces: ['w354410112'],
  keepCollider: true,
  find: { name: 'Mackay Science', aliases: ['Mackay Science Hall'] },
  photo: 'https://commons.wikimedia.org/wiki/File:University_of_Nevada_,_Reno,_Nevada_(3162493896).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const [x, z] = frame.toWorld(0.7, 13.5 + 12.0);
    const [tx, tz] = frame.toWorld(0.7, 11.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'mackay-science');
    // +zLocal = West-Northwest facing the Quad (3162493896_.jpg & Quad_Pano_2.jpg!)
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 15.0, roofH: 0.7 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_historic';
    const stoneMat = 'sandstone';
    const granMat  = 'granite';
    const roofMat  = 'slate';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 1.42;
    const eaveY = Math.min(h.base + Math.min(12.4, h.wallH * 0.84), h.top - 3.25);
    const wallTop = eaveY - 0.88;
    const ridgeH = Math.max(2.4, Math.min(3.35, (h.top - 0.10) - eaveY));

    // Clamp portico stub (lz > 11.1) so open 6-column Ionic portico projects proudly forward
    const bodyRing = clampRingLocalZ(frame, 11.1);
    const bodyLocal = bodyRing.map(([x, z]) => frame.toLocal(x, z));

    // 1. Pale limestone basement plinth + interior core + portico cavity AO
    builder.addFootprintExtrude(stoneMat, frame, bodyRing, foundationY, baseTop, b.holes, -0.14);
    builder.addFootprintExtrude('interior_dark', frame, bodyRing, baseTop, wallTop + 0.2, b.holes, 0.44);
    builder.addFootprintAOStrip(frame, bodyRing, h.base - 0.05, h.base + 0.85, [0.02, 0.02, 0.025, 0.48], [0.02, 0.02, 0.025, 0.0], 0.16);
    builder.addWallAOStrip(frame, -7.7, 11.1, 9.1, 11.1, baseTop + 0.06, wallTop, [0.015, 0.018, 0.024, 0.28], [0.015, 0.018, 0.024, 0.60], 0.018);

    // 2. Pierced 2-story dark collegiate brick facades (3162493896_.jpg)
    const f1Y = baseTop + 0.96;
    const f2Y = baseTop + (wallTop - baseTop) * 0.55;
    const winH = Math.min(2.85, (wallTop - baseTop) * 0.33);
    const portX = 0.7;
    const portW = 16.8;

    for (let i = 0; i < bodyLocal.length; i++) {
      const a = bodyLocal[i], c = bodyLocal[(i + 1) % bodyLocal.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      if (nz > 0.85 && Math.abs(a[1] - 11.1) < 0.5) continue; // Unified front wall below
      const ops = len >= 4.0 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.50,
        winH,
        spacing: 3.75,
        margin: 1.9,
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

    // Unified West Quad Front Wall (-26.5..+26.5 at lz = 11.1)
    const fx0 = -26.5, fx1 = 26.5;
    const frontOps = buildRegularOpenings(fx1 - fx0, {
      yFloors: [f1Y, f2Y],
      winW: 1.52,
      winH,
      spacing: 3.65,
      margin: 1.9,
      panesX: 3,
      panesY: 3,
      frameMat: ironMat,
      muntinMat: 'concrete_precast',
      sillMat: stoneMat,
      lintelMat: [null, null],
      keystone: [true, false],
      keystoneMat: stoneMat,
      glassMat,
      skipPredicate: (u) => Math.abs((fx0 + u) - portX) < portW * 0.5 + 0.5,
    });
    // Recessed main entrance doors & flanking windows inside the 6-column portico
    frontOps.push({
      u: portX - fx0, y: baseTop + 0.14, w: 2.55, h: 3.75,
      isDoor: true, glazedDoor: true,
      doorMat: 'wood_door', frameMat: stoneMat, sillMat: granMat, lintelMat: stoneMat, lintelH: 0.28, glassMat: 'glass_lit',
    });
    for (const s of [-1, 1]) {
      frontOps.push({
        u: (portX + s * 4.5) - fx0, y: f1Y, w: 1.52, h: winH,
        panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, keystone: true, keystoneMat: stoneMat, glassMat,
      });
      frontOps.push({
        u: (portX + s * 4.5) - fx0, y: f2Y, w: 1.52, h: winH,
        panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, glassMat,
      });
    }
    frontOps.push({
      u: portX - fx0, y: f2Y, w: 1.52, h: winH,
      panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, glassMat: 'glass_lit',
    });
    addPiercedWall(builder, frame, fx0, 11.1, fx1, 11.1, baseTop + 0.04, wallTop, brickMat, frontOps, { depth: 0.30 });

    // 3. Classical limestone dentil cornice & hipped dark slate roof!
    addMoldedCornice(builder, frame, bodyRing, eaveY, stoneMat, {
      friezeH: 0.44, corniceH: 0.44, proj: 0.48, holes: b.holes, dentils: true,
    });
    addHippedRoof(builder, frame, 0, eaveY + 0.04, -1.05, 53.0, 24.3, ridgeH, roofMat, {
      overhang: 0.55, ridgeAlong: 'x', flatTopFrac: 0.08, soffitMat: stoneMat,
    });

    // 4. GRAND 6-COLUMN IONIC LIMESTONE PORTICO + STEPPED ASHLAR ATTIC PARAPET (3162493896_.jpg!)
    const portD = 2.85;
    const portMidZ = 11.1 + portD * 0.5;
    const portFrontZ = 11.1 + portD;
    const [fxM, fzM] = frame.toWorld(portX, portFrontZ + 0.5);
    const frontGradeM = groundY(ctx, fxM, fzM, h.base);
    const colBaseY = Math.max(baseTop + 0.12, frontGradeM + 0.68);
    const entabY = eaveY - 1.38;
    const colH = entabY - colBaseY;

    builder.addLocalBox(granMat, frame, portX, foundationY, portMidZ, portW + 0.7, colBaseY - foundationY, portD + 0.4);
    for (let i = 0; i < 6; i++) {
      const cx = portX - portW * 0.44 + (portW * 0.88) * (i / 5);
      addClassicalColumn(builder, frame, cx, colBaseY, portFrontZ - 0.58, colH, 0.48, stoneMat, { order: 'ionic', segs: 20 });
    }
    // Engaged limestone corner pilasters against front brick wall
    for (const s of [-1, 1]) {
      builder.addLocalBox(stoneMat, frame, portX + s * (portW * 0.44), colBaseY, 11.28, 1.15, colH, 0.44);
    }
    // Deep classical entablature + stepped ashlar limestone attic parapet rising above cornice (<= lidar top)!
    builder.addLocalBox(stoneMat, frame, portX, entabY, portMidZ, portW + 0.5, 1.42, portD + 0.5);
    builder.addLocalBox(stoneMat, frame, portX, eaveY + 0.02, portMidZ, portW + 1.05, 0.28, portD + 0.92);
    const msAtticH = Math.max(1.4, Math.min(2.08, (h.top - 0.30) - (eaveY + 0.30)));
    builder.addLocalBox(stoneMat, frame, portX, eaveY + 0.30, portMidZ, portW - 0.15, msAtticH, portD + 0.14);
    builder.addLocalBox(stoneMat, frame, portX, eaveY + 0.30 + msAtticH, portMidZ, portW + 0.24, 0.22, portD + 0.38);

    // Broad granite approach stairs flanked by low stone pedestals & classic urns (3162493896_.jpg!)
    const [sx, sz] = frame.toWorld(portX, portFrontZ + 2.3);
    const sBot = groundY(ctx, sx, sz, frontGradeM);
    const stairW = portW * 0.48;
    addLocalStairs(builder, frame, portX, sBot - 0.04, colBaseY, portFrontZ + 0.12, stairW, 2.25, 5, granMat, 1, ctx, {
      withCollider: true, cheekMat: granMat, handrails: true,
    });
    for (const s of [-1, 1]) {
      addStoneUrn(builder, frame, portX + s * (stairW * 0.5 + 0.22), colBaseY + 0.34, portFrontZ + 0.35, stoneMat);
    }
    addLocalColliderBox(ctx, frame, portX, foundationY, portMidZ, portW + 0.7, portD + 0.4, colBaseY);

    return builder.build();
  },
};

// ============================================================================
// 6. PALMER ENGINEERING (1941, Russell Mills) — Jeffersonian Revival red brick,
//    hipped slate roof + NE cross-hip wing, grand 4-column Tuscan/Doric portico
//    crowned with a bold TRIANGULAR PEDIMENT facing across the Quad!
//    Photo ref: University_of_Nevada_Reno_Nevada_3162493612_.jpg
// ============================================================================
export const PALMER_ENGINEERING_REAL = {
  id: 'palmer-engineering',
  name: 'Palmer Engineering',
  replaces: ['w354410162'],
  keepCollider: true,
  find: { name: 'Palmer Engineering' },
  photo: 'https://commons.wikimedia.org/wiki/File:University_of_Nevada,_Reno,_Nevada_(3162493612).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const [x, z] = frame.toWorld(-1.4, 19.5 + 12.0);
    const [tx, tz] = frame.toWorld(-1.4, 16.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'palmer-engineering');
    // +zLocal = West-Northwest facing the Quad (3162493612_.jpg!)
    const frame = analyzeFootprint(b.fp, [-0.98, 0.21]);
    const h = buildingHeights(b, { wallH: 14.5, roofH: 0.9 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_red';
    const stoneMat = 'sandstone';
    const granMat  = 'granite';
    const roofMat  = 'slate';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 1.55;
    const eaveY = Math.min(h.base + Math.min(12.1, h.wallH * 0.84), h.top - 3.30);
    const wallTop = eaveY - 0.80;
    const ridgeH = Math.max(2.4, Math.min(3.15, (h.top - 0.10) - eaveY));

    // Clamp portico stub (lz > 16.3) so 4-column Jeffersonian pedimented portico stands open & proud!
    const bodyRing = clampRingLocalZ(frame, 16.3);
    const bodyLocal = bodyRing.map(([x, z]) => frame.toLocal(x, z));

    // 1. Stone basement plinth + interior core
    builder.addFootprintExtrude(stoneMat, frame, bodyRing, foundationY, baseTop, b.holes, -0.14);
    builder.addFootprintExtrude('interior_dark', frame, bodyRing, baseTop, wallTop + 0.2, b.holes, 0.36);

    // 2. Pierced 2-story Jeffersonian red-brick walls with keystones & limestone sills
    const f1Y = baseTop + 0.86;
    const f2Y = baseTop + (wallTop - baseTop) * 0.55;
    const winH = Math.min(2.68, (wallTop - baseTop) * 0.33);
    const portX = -1.4;
    const portW = 12.4;

    for (let i = 0; i < bodyLocal.length; i++) {
      const a = bodyLocal[i], c = bodyLocal[(i + 1) % bodyLocal.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      if (nz > 0.85 && Math.abs(a[1] - 16.3) < 0.5) continue;
      const ops = len >= 4.0 ? buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: 1.44,
        winH,
        spacing: 3.75,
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

    // Unified West Quad front wall (-24.9..+21.2 at lz = 16.3)
    const fx0 = -24.9, fx1 = 21.2;
    const frontOps = buildRegularOpenings(fx1 - fx0, {
      yFloors: [f1Y, f2Y],
      winW: 1.46,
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
      skipPredicate: (u) => Math.abs((fx0 + u) - portX) < portW * 0.5 + 0.5,
    });
    // Centered recessed dark double entry doors + flanking tall portico windows (3162493612_.jpg!)
    frontOps.push({
      u: portX - fx0, y: baseTop + 0.14, w: 2.50, h: 3.65,
      isDoor: true, glazedDoor: true,
      doorMat: 'wood_door', frameMat: stoneMat, sillMat: granMat, lintelMat: stoneMat, lintelH: 0.30, glassMat: 'glass_lit',
    });
    frontOps.push({
      u: portX - fx0, y: f2Y, w: 1.48, h: winH,
      panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, glassMat: 'glass_lit',
    });
    for (const s of [-1, 1]) {
      frontOps.push({
        u: (portX + s * 3.55) - fx0, y: f1Y, w: 1.46, h: winH,
        panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, keystone: true, keystoneMat: stoneMat, glassMat,
      });
      frontOps.push({
        u: (portX + s * 3.55) - fx0, y: f2Y, w: 1.46, h: winH,
        panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, glassMat,
      });
    }
    addPiercedWall(builder, frame, fx0, 16.3, fx1, 16.3, baseTop + 0.04, wallTop, brickMat, frontOps, { depth: 0.30 });

    // 3. Classical limestone cornice + main hipped slate roof + NE cross-hip wing!
    addMoldedCornice(builder, frame, bodyRing, eaveY, stoneMat, {
      friezeH: 0.38, corniceH: 0.42, proj: 0.46, holes: b.holes, dentils: true,
    });
    builder.addFootprintExtrude('roof_membrane', frame, bodyRing, eaveY - 0.04, eaveY + 0.08, b.holes, 0.45);
    addHippedRoof(builder, frame, -1.85, eaveY + 0.04, 6.2, 46.1, 20.2, ridgeH, roofMat, {
      overhang: 0.55, ridgeAlong: 'x', flatTopFrac: 0.06, soffitMat: stoneMat,
    });
    addHippedRoof(builder, frame, -18.35, eaveY + 0.04, -8.4, 13.1, 20.8, ridgeH * 0.74, roofMat, {
      overhang: 0.50, ridgeAlong: 'z', flatTopFrac: 0.05, soffitMat: stoneMat,
    });

    // 4. GRAND 4-COLUMN JEFFERSONIAN LIMESTONE PORTICO WITH TRIANGULAR PEDIMENT (3162493612_.jpg!)
    const portD = 3.35;
    const portMidZ = 16.3 + portD * 0.5;
    const portFrontZ = 16.3 + portD;
    const colBaseY = baseTop + 0.12;
    const entabY = eaveY - 1.28;
    const colH = entabY - colBaseY;

    builder.addLocalBox(granMat, frame, portX, foundationY, portMidZ, portW + 0.8, colBaseY - foundationY, portD + 0.4);
    for (const frac of [-0.43, -0.145, 0.145, 0.43]) {
      addClassicalColumn(builder, frame, portX + frac * portW, colBaseY, portFrontZ - 0.56, colH, 0.50, stoneMat, { order: 'doric', segs: 20 });
    }
    for (const s of [-1, 1]) {
      builder.addLocalBox(stoneMat, frame, portX + s * (portW * 0.43), colBaseY, 16.48, 1.10, colH, 0.40);
    }
    // Classical architrave, frieze & projecting cornice
    builder.addLocalBox(stoneMat, frame, portX, entabY, portMidZ, portW + 0.55, 1.32, portD + 0.5);
    builder.addLocalBox(stoneMat, frame, portX, eaveY + 0.02, portMidZ, portW + 1.12, 0.24, portD + 0.94);

    // Bold triangular Jeffersonian stone pediment + gabled slate roof tying smoothly back into main hip (<= lidar top)!
    const pedY = eaveY + 0.24;
    const pedH = Math.max(2.1, Math.min(2.85, (h.top - 0.34) - pedY));
    builder.addLocalTriPrism(stoneMat, frame, portX, pedY, portMidZ - 0.05, portW + 0.5, pedH - 0.14, portD + 0.35);
    addGabledRoof(builder, frame, portX, pedY - 0.02, 16.3 - 1.4, portW + 0.35, 6.8, pedH + 0.08, roofMat, {
      overhang: 0.42, rakeOverhang: 0.32, gableMat: null, trimMat: stoneMat, ridgeAlong: 'z', closeEnds: false,
    });

    const [sx, sz] = frame.toWorld(portX, portFrontZ + 2.4);
    const sBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, portX, sBot - 0.04, colBaseY, portFrontZ + 0.15, portW * 0.80, 2.4, 6, granMat, 1, ctx, {
      withCollider: true, cheekMat: granMat, handrails: true,
    });
    addLocalColliderBox(ctx, frame, portX, foundationY, portMidZ, portW + 0.8, portD + 0.4, colBaseY);

    return builder.build();
  },
};

// ============================================================================
// 7. CLARK ADMINISTRATION (1927, R.D. Farquhar) — Formal Classical Revival brick
//    former university library, tall rusticated limestone base, elongated upper
//    reading-room windows, hipped dark slate roof, semicircular arched portals!
// ============================================================================
export const CLARK_ADMINISTRATION_REAL = {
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
    const [x, z] = frame.toWorld(0, frame.hd + 11.5);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'clark-administration');
    // +zLocal = North-Northwest main campus short-end arched portal
    const frame = analyzeFootprint(b.fp, [-0.21, -0.98]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 2.8 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_historic';
    const stoneMat = 'sandstone';
    const granMat  = 'granite';
    const roofMat  = 'slate';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 1.88;
    const eaveY = Math.min(h.base + Math.min(12.8, h.wallH * 0.98), h.top - 2.90);
    const wallTop = eaveY - 0.84;
    const ridgeH = Math.max(2.2, Math.min(2.90, (h.top - 0.10) - eaveY));

    // 1. Tall formal limestone basement plinth with water-table belt + interior core
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, foundationY, baseTop, b.holes, -0.18);
    builder.addFootprintExtrude(granMat, frame, frame.ring, baseTop - 0.14, baseTop + 0.08, b.holes, -0.24);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, wallTop + 0.2, b.holes, 0.42);
    builder.addFootprintAOStrip(frame, frame.ring, h.base - 0.05, h.base + 0.85, [0.02, 0.02, 0.025, 0.48], [0.02, 0.02, 0.025, 0.0], 0.20);

    // 2. Pierced 2-story Classical brick walls:
    //    Tall formal 2nd-floor reading-room windows (round-arched/tall multi-pane) + 1st-floor windows!
    const f1Y = baseTop + 0.78;
    const f1H = Math.min(2.75, (wallTop - baseTop) * 0.29);
    const f2Y = baseTop + (wallTop - baseTop) * 0.48;
    const f2H = Math.min(3.85, (wallTop - f2Y) - 0.56);
    const lr = frame.localRing;

    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      const isShortEnd = Math.abs(nz) > 0.85;

      let ops;
      if (isShortEnd) {
        // Short ends: centered arched entrance doorway + tall centered 2nd-floor window + flanking bays!
        ops = [
          {
            u: len * 0.50, y: baseTop + 0.14, w: 2.35, h: 3.95,
            arch: 'round', isDoor: true, glazedDoor: true,
            doorMat: 'wood_door', frameMat: stoneMat, sillMat: granMat, hoodMat: stoneMat, hoodThick: 0.26, glassMat: 'glass_lit',
          },
          {
            u: len * 0.50, y: f2Y, w: 1.65, h: f2H,
            arch: 'round', panesX: 3, panesY: 4, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, hoodMat: stoneMat, hoodThick: 0.18, glassMat,
          },
        ];
        for (const frac of [0.20, 0.80]) {
          ops.push({
            u: len * frac, y: f1Y, w: 1.48, h: f1H,
            panesX: 3, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, lintelMat: stoneMat, glassMat,
          });
          ops.push({
            u: len * frac, y: f2Y, w: 1.54, h: f2H,
            arch: 'round', panesX: 3, panesY: 4, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, hoodMat: stoneMat, hoodThick: 0.16, glassMat,
          });
        }
      } else {
        ops = buildRegularOpenings(len, {
          yFloors: [f1Y, f2Y],
          winW: [1.50, 1.56],
          winH: [f1H, f2H],
          spacing: 4.35,
          margin: 2.2,
          arch: ['rect', 'rect'],
          panesX: 3,
          panesY: [3, 4],
          frameMat: ironMat,
          muntinMat: 'concrete_precast',
          sillMat: stoneMat,
          lintelMat: [stoneMat, stoneMat],
          glassMat,
        });
      }
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.06, wallTop, brickMat, ops, { depth: 0.36 });
    }

    // Continuous limestone stringcourse separating 1st & grand 2nd reading-room storey!
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, f2Y - 0.30, f2Y - 0.08, b.holes, -0.14);

    // 3. Classical limestone dentil cornice + hipped dark slate roof (narrow flat deck per lidar!)
    addMoldedCornice(builder, frame, frame.ring, eaveY, stoneMat, {
      friezeH: 0.42, corniceH: 0.42, proj: 0.48, holes: b.holes, dentils: true,
    });
    addHippedRoof(builder, frame, 0, eaveY + 0.04, 0, frame.w, frame.d, ridgeH, roofMat, {
      overhang: 0.52, ridgeAlong: 'z', flatTopFrac: 0.24, soffitMat: stoneMat,
    });

    // 4. Rusticated Semicircular Arched Limestone Entrance Portals & Granite Stoops on BOTH short ends!
    for (const s of [1, -1]) {
      const endZ = s * frame.hd;
      const rot = s > 0 ? 0 : Math.PI;
      addLocalArchBay(builder, frame, 0, baseTop, endZ + s * 0.26, 4.0, 4.45, 5.0, 0.56, stoneMat, granMat, rot);
      builder.addLocalBox(stoneMat, frame, 0, baseTop + 4.96, endZ + s * 0.32, 4.35, 0.24, 0.72, rot);
      // Granite stoop & wide entry stairs
      builder.addLocalBox(granMat, frame, 0, foundationY, endZ + s * 1.15, 4.4, (baseTop + 0.06) - foundationY, 2.2);
      const [sx, sz] = frame.toWorld(0, endZ + s * 4.1);
      const sBot = groundY(ctx, sx, sz, h.base);
      addLocalStairs(builder, frame, 0, sBot - 0.04, baseTop + 0.06, endZ + s * 2.15, 3.85, 2.1, 5, granMat, s, ctx, {
        withCollider: true, cheekMat: granMat, handrails: true,
      });
      addLocalColliderBox(ctx, frame, 0, foundationY, endZ + s * 1.15, 4.4, 2.2, baseTop + 0.06);
    }

    return builder.build();
  },
};

// ============================================================================
// 8. JONES CENTER (1914, F.J. DeLongchamps) — Only 1-story historic brick hall
//    on the Quad: limestone plinth, bold classical entablature + low brick parapet
//    with terracotta/stone coping, arched cream limestone doorway, 3 red-brick steps!
// ============================================================================
export const JONES_CENTER_REAL = {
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
    const [x, z] = frame.toWorld(-1.85, 9.5 + 10.5);
    const [tx, tz] = frame.toWorld(-1.85, 8.5);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'jones-center');
    const frame = analyzeFootprint(b.fp, [0.98, -0.20]);
    const h = buildingHeights(b, { wallH: 7.2, roofH: 0.7 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_red';
    const stoneMat = 'sandstone';
    const roofMat  = 'roof_shingle';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass';

    const baseTop = h.base + 0.88;
    const corniceY = Math.min(h.base + Math.min(5.9, h.wallH * 0.82), h.top - 2.10);
    const parapetY = Math.min(h.base + Math.min(6.95, h.wallH * 0.96), h.top - 1.15);
    const wallTop = corniceY - 0.64;
    const ridgeH = Math.max(0.85, Math.min(1.25, (h.top - 0.08) - (parapetY - 0.20)));

    // 1. Stone plinth + interior core
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, foundationY, baseTop, b.holes, -0.12);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, parapetY, b.holes, 0.36);

    // 2. Pierced single-story red-brick facades with tall formal multi-pane windows!
    const winY = baseTop + 0.90;
    const winH = Math.min(2.95, wallTop - winY - 0.45);
    const doorX = -1.85;
    const lr = frame.localRing;

    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      let ops = [];

      if (nz > 0.85 && a[1] > 9.0 && c[1] > 9.0) {
        // East projecting pavilion front (x = -7.8..+4.1, len = 11.9m):
        // Centered classical arched doorway + flanking sidelights & tall windows!
        const doorU = doorX - a[0];
        ops.push({
          u: doorU, y: baseTop + 0.14, w: 1.95, h: 3.15,
          arch: 'round', isDoor: true, glazedDoor: true,
          doorMat: 'wood_door', frameMat: stoneMat, sillMat: stoneMat, hoodMat: stoneMat, hoodThick: 0.22, glassMat: 'glass_lit',
        });
        for (const s of [-1, 1]) {
          ops.push({
            u: doorU + s * 2.35, y: winY + 0.35, w: 0.62, h: winH * 0.72,
            panesX: 1, panesY: 3, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, lintelMat: stoneMat, glassMat,
          });
          ops.push({
            u: doorU + s * 4.25, y: winY, w: 1.56, h: winH,
            panesX: 3, panesY: 4, frameMat: ironMat, muntinMat: 'concrete_precast', sillMat: stoneMat, keystone: true, keystoneMat: stoneMat, glassMat,
          });
        }
      } else if (len >= 3.6) {
        ops = buildRegularOpenings(len, {
          yFloors: [winY],
          winW: 1.56,
          winH,
          spacing: 3.9,
          margin: 1.05,
          panesX: 3,
          panesY: 4,
          frameMat: ironMat,
          muntinMat: 'concrete_precast',
          sillMat: stoneMat,
          lintelMat: null,
          keystone: true,
          keystoneMat: stoneMat,
          glassMat,
        });
      }
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.04, wallTop, brickMat, ops, { depth: 0.30 });
    }

    // 3. Bold cream limestone classical dentil cornice + low brick parapet + stone/terracotta coping + low hipped roof!
    addMoldedCornice(builder, frame, frame.ring, corniceY, stoneMat, {
      friezeH: 0.32, corniceH: 0.34, proj: 0.44, holes: b.holes, dentils: true,
    });
    builder.addFootprintExtrude(brickMat, frame, frame.ring, corniceY + 0.04, parapetY - 0.14, b.holes, 0.02);
    builder.addFootprintExtrude(stoneMat, frame, frame.ring, parapetY - 0.14, parapetY + 0.08, b.holes, -0.10);
    addHippedRoof(builder, frame, 0, parapetY - 0.20, -0.6, 23.0, 17.2, ridgeH, roofMat, {
      overhang: 0.0, ridgeAlong: 'x', flatTopFrac: 0.16, soffitMat: stoneMat,
    });

    // 4. Classical Arched Limestone Doorway Surround with Paired Pilasters & 3 Wide Red-Brick Steps!
    const doorZ = 9.52;
    addLocalArchBay(builder, frame, doorX, baseTop, doorZ + 0.22, 3.45, 3.45, 4.20, 0.46, stoneMat, null, 0);
    for (const s of [-1, 1]) {
      builder.addLocalBox(stoneMat, frame, doorX + s * 1.32, baseTop, doorZ + 0.28, 0.48, 3.15, 0.46);
    }
    builder.addLocalBox(stoneMat, frame, doorX, baseTop + 3.10, doorZ + 0.34, 3.45, 0.24, 0.58);
    const [sx, sz] = frame.toWorld(doorX, doorZ + 1.7);
    const sBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, doorX, sBot - 0.04, baseTop, doorZ + 0.25, 3.55, 1.45, 3, 'brick_pavers', 1, ctx, {
      withCollider: true, cheekMat: stoneMat, handrails: true, nosingMat: stoneMat,
    });

    return builder.build();
  },
};

// ============================================================================
// 9. VIRGINIA STREET GYM (1945, F.J. DeLongchamps) — Art Deco / PWA Moderne
//    ribbed architectural concrete & red-brick gym with clear-span gabled truss
//    roof, triangular steel-mullioned louver gable vents, & Streamline canopy!
// ============================================================================
export const VIRGINIA_STREET_GYM_REAL = {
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
    const [x, z] = frame.toWorld(0, frame.hd + 13.0);
    const [tx, tz] = frame.toWorld(0, frame.hd - 2.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'virginia-street-gym');
    // +zLocal = South iconic Art Deco ribbed concrete facade facing College Dr
    const frame = analyzeFootprint(b.fp, [-0.03, 1.00]);
    const h = buildingHeights(b, { wallH: 13.1, roofH: 6.5 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    const brickMat = 'brick_historic';
    const concMat  = 'board_concrete';
    const concTrim = 'concrete_precast';
    const roofMat  = 'roof_standing_seam';
    const ironMat  = 'metal_dark';
    const glassMat = 'glass_curtain';

    const eaveY = Math.min(h.base + Math.max(13.1, Math.min(13.9, h.wallH + 0.6)), h.top - 5.95);
    const ridgeH = Math.max(4.8, Math.min(5.95, (h.top - 0.42) - (eaveY + 0.16)));
    const decoW = Math.min(25.5, frame.w * 0.66);
    // Sample uphill hillside grade across the South Streamline entrance so lobby doors & steps sit cleanly above ground!
    const doorCx = -decoW * 0.12;
    let canGrade = h.base;
    for (const ox of [-2.8, 0, 2.8]) {
      const [gwx, gwz] = frame.toWorld(doorCx + ox, frame.hd + 1.6);
      canGrade = Math.max(canGrade, groundY(ctx, gwx, gwz, h.base));
    }
    const baseTop = Math.max(h.base + 1.05, canGrade + 0.52);

    // 1. Concrete base plinth + inner core + pierced red-brick perimeter envelope
    builder.addFootprintExtrude(concMat, frame, frame.ring, foundationY, baseTop, b.holes, -0.10);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, eaveY - 0.5, b.holes, 0.36);

    const lr = frame.localRing;
    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      let ops = [];

      if (nz > 0.85) {
        // South front: recessed ground-floor Art Deco lobby glazing & double doors under Streamline canopy
        ops = [
          {
            u: len * 0.50 - decoW * 0.12, y: baseTop + 0.12, w: 3.4, h: 2.70,
            isDoor: true, glazedDoor: true, doorMat: ironMat, frameMat: concTrim, sillMat: concTrim, glassMat: 'glass_lit',
          },
          {
            u: len * 0.50 + decoW * 0.20, y: baseTop + 0.38, w: 6.2, h: 2.25,
            panesX: 5, panesY: 2, frameMat: ironMat, sillMat: concTrim, lintelMat: concTrim, glassMat,
          },
          {
            u: len * 0.50 - decoW * 0.36, y: baseTop + 0.38, w: 3.2, h: 2.25,
            panesX: 3, panesY: 2, frameMat: ironMat, sillMat: concTrim, lintelMat: concTrim, glassMat,
          },
        ];
      } else if (nz < -0.85) {
        ops = buildRegularOpenings(len, {
          yFloors: [baseTop + 1.0, baseTop + 5.6],
          winW: 2.2,
          winH: [2.2, 2.8],
          spacing: 5.5,
          margin: 3.0,
          panesX: 3,
          panesY: 3,
          frameMat: ironMat,
          sillMat: concTrim,
          lintelMat: concTrim,
          glassMat,
        });
      }
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop, eaveY - 0.65, brickMat, ops, { depth: 0.30 });
    }

    // Stepped Art Deco precast concrete top parapet coping & flat roof perimeter deck
    builder.addFootprintExtrude(concMat, frame, frame.ring, eaveY - 0.65, eaveY + 0.18, b.holes, -0.18);
    builder.addFootprintExtrude(concTrim, frame, frame.ring, eaveY + 0.18, eaveY + 0.36, b.holes, -0.28);
    builder.addFootprintExtrude('roof_membrane', frame, frame.ring, eaveY + 0.04, eaveY + 0.20, [], 0.95);

    // 2. Clear-Span Low-Pitched GABLED Gymnasium Truss Roof (N-S ridge per lidar +19.6m!)
    const gableW = Math.min(33.5, frame.w - 4.2);
    const gableD = Math.min(38.0, frame.d - 12.5);
    addGabledRoof(builder, frame, 0, eaveY + 0.16, 0, gableW, gableD, ridgeH, roofMat, {
      overhang: 0.48, rakeOverhang: 0.45, gableMat: concMat, trimMat: concTrim, ridgeAlong: 'z',
    });

    // Iconic Triangular Dark Horizontal Louver Vents with Vertical Concrete Mullions on South & North Gables!
    for (const s of [-1, 1]) {
      const gz = s * (gableD * 0.5 + 0.10);
      builder.addLocalTriPrism(ironMat, frame, 0, eaveY + 0.72, gz, gableW * 0.58, ridgeH * 0.68, 0.28);
      for (const mx of [-gableW * 0.16, -gableW * 0.055, gableW * 0.055, gableW * 0.16]) {
        const mh = ridgeH * 0.68 * Math.max(0.1, 1 - Math.abs(mx) / (gableW * 0.29));
        builder.addLocalBox(concTrim, frame, mx, eaveY + 0.72, gz + s * 0.14, 0.26, mh, 0.22);
      }
    }

    // 3. Signature Art Deco / PWA Moderne Ribbed Fluted Concrete South Main Facade!
    const decoY0 = baseTop + 3.25;
    const decoH = (eaveY - 0.52) - decoY0;
    const frontZ = frame.hd;

    builder.addLocalBox(concMat, frame, 0, decoY0, frontZ + 0.14, decoW, decoH, 0.34);
    const bays = 8;
    for (let i = 0; i <= bays; i++) {
      const px = -decoW * 0.5 + (decoW * i) / bays;
      // Stepped Art Deco fluted pilaster fin!
      builder.addLocalBox(concTrim, frame, px, decoY0, frontZ + 0.36, 0.54, decoH + 0.24, 0.48);
      builder.addLocalBox(concTrim, frame, px, decoY0 + 0.4, frontZ + 0.54, 0.26, decoH - 0.2, 0.22);
      if (i < bays) {
        // Tall recessed narrow Art Deco stair/gym vertical glazing slots between pilasters
        const bx = px + (decoW / bays) * 0.5;
        builder.addLocalBox(ironMat, frame, bx, decoY0 + 1.05, frontZ + 0.32, 1.12, decoH - 3.3, 0.09);
        builder.addLocalBox(glassMat, frame, bx, decoY0 + 1.12, frontZ + 0.35, 0.96, decoH - 3.45, 0.05);
        builder.addLocalBox(ironMat, frame, bx, decoY0 + 1.12 + (decoH - 3.45) * 0.5, frontZ + 0.38, 0.98, 0.08, 0.06);
      }
    }
    // Upper recessed clerestory frieze panel & stepped Streamline horizontal cantilevered entrance canopy!
    builder.addLocalBox(concTrim, frame, 0, eaveY - 2.35, frontZ + 0.28, decoW - 0.4, 1.25, 0.26);
    const canopyY = baseTop + 2.95;
    const canopyW = decoW * 0.46;
    for (let r = 0; r < 3; r++) {
      builder.addLocalBox(concTrim, frame, -decoW * 0.12, canopyY + r * 0.26, frontZ + 1.22, canopyW + 0.24 - r * 0.16, 0.17, 2.45 - r * 0.10);
    }

    // Matching vertical Art Deco fluted concrete pilaster bays on East & West side elevations!
    for (const side of [-1, 1]) {
      const sx = side * frame.hw;
      const sidePanelD = frame.d * 0.64;
      builder.addLocalBox(concMat, frame, sx + side * 0.14, decoY0 + 0.45, 0, 0.32, decoH - 0.45, sidePanelD);
      for (let i = 0; i <= 8; i++) {
        const pz = -sidePanelD * 0.5 + (sidePanelD * i) / 8;
        builder.addLocalBox(concTrim, frame, sx + side * 0.34, decoY0 + 0.45, pz, 0.46, decoH - 0.35, 0.52);
        if (i < 8) {
          const gz = pz + (sidePanelD / 8) * 0.5;
          builder.addLocalBox(glassMat, frame, sx + side * 0.33, decoY0 + 1.25, gz, 0.06, decoH - 2.6, 1.25);
        }
      }
      // Continuous horizontal Streamline belt band below side ribs
      builder.addLocalBox(concTrim, frame, sx + side * 0.26, decoY0 - 0.28, 0, 0.50, 0.86, sidePanelD + 0.65);
    }

    // Approach concrete steps & handrails centered under the South cantilevered canopy (clean on cross-slope!)
    const stairW = Math.min(5.6, canopyW * 0.56);
    const [ex, ez] = frame.toWorld(doorCx, frontZ + 2.2);
    const sBot = Math.min(baseTop - 0.42, groundY(ctx, ex, ez, canGrade) - 0.04);
    builder.addLocalBox(concTrim, frame, doorCx, sBot - 0.65, frontZ + 0.35, stairW + 0.84, (baseTop - sBot) + 0.65, 0.72);
    addLocalStairs(builder, frame, doorCx, sBot, baseTop, frontZ + 0.68, stairW, 1.65, 4, concTrim, 1, ctx, {
      withCollider: true, cheekMat: concTrim, handrails: true, skirt: 0.95,
    });

    return builder.build();
  },
};
