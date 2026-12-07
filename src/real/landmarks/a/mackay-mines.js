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
  addLocalStairs,
  addLocalColliderBox,
} from './arch.js';

/**
 * Sculpted John William Mackay Bronze Statue (Gutzon Borglum, 1908)
 * Matched to John_William_Mackay_statue.jpg & Mackay_School_of_Mines_2008-11-08.JPG:
 * - Red-brick paver plaza apron & two low chamfered octagonal granite bollards
 * - 2-step granite base + tapered granite pedestal with Greek-key frieze band & bronze hemisphere relief plaque
 * - Sculpted bronze standing miner on rocky bronze plinth: tall boots, trousers, belted rolled-sleeve shirt,
 *   contrapposto stance, right hand raised holding silver ore specimen, left hand resting on miner's pickaxe!
 */
function addJohnMackayStatue(builder, frame, statLx, statZ, statGnd, ctx) {
  const stoneMat = 'sandstone';
  const granMat  = 'granite';
  const bronze   = 'bronze_patina';

  // Flanking chamfered octagonal pale granite frustum markers (clearly visible in Mackay_School_of_Mines_2008-11-08.JPG)
  for (const sx of [-3.35, 3.35]) {
    builder.addLocalCyl(granMat, frame, statLx + sx, statGnd - 0.12, statZ + 0.85, 0.48, 0.82, 0.56, 8);
  }

  // 2-step granite platform
  const pY0 = statGnd + 0.02;
  builder.addLocalBox(granMat, frame, statLx, pY0 - 0.25, statZ, 2.95, 0.46, 2.95);
  builder.addLocalBox(granMat, frame, statLx, pY0 + 0.21, statZ, 2.25, 0.24, 2.25);

  // Molded pedestal base + tapered granite shaft (4-sided frustum rotated 45 deg so faces align squarely!)
  const pedBaseY = pY0 + 0.45;
  const pedShaftH = 2.08;
  builder.addLocalBox(granMat, frame, statLx, pedBaseY, statZ, 1.62, 0.16, 1.62);
  const shaftG = new THREE.CylinderGeometry(0.76, 0.94, pedShaftH, 4);
  shaftG.rotateY(Math.PI * 0.25);
  builder.add(stoneMat, shaftG, { matrix: frame.localMatrix(statLx, pedBaseY + 0.16 + pedShaftH * 0.5, statZ, 0) });
  shaftG.dispose();

  // Molded cornice cap & carved Greek-key shoulder band at top of granite pedestal
  const capY = pedBaseY + 0.16 + pedShaftH;
  builder.addLocalBox(granMat, frame, statLx, capY - 0.34, statZ, 1.18, 0.32, 1.18);
  builder.addLocalBox(granMat, frame, statLx, capY - 0.04, statZ, 1.26, 0.12, 1.26);

  // Bronze Western-hemisphere relief plaque on South front of granite pedestal (John_William_Mackay_statue.jpg)
  const plaqueY = capY - 0.54;
  builder.addLocalBox(bronze, frame, statLx, plaqueY, statZ + 0.58, 0.64, 0.62, 0.07);
  builder.addLocalBox(bronze, frame, statLx, plaqueY + 0.04, statZ + 0.62, 0.54, 0.52, 0.04);
  // Subtle raised bronze hemisphere medallion inside plaque frame
  const globeG = new THREE.SphereGeometry(0.22, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
  globeG.rotateX(Math.PI * 0.5);
  globeG.scale(1, 1, 0.28);
  builder.add(bronze, globeG, { matrix: frame.localMatrix(statLx, plaqueY + 0.31, statZ + 0.63, 0) });
  globeG.dispose();

  // Sculpted bronze craggy base rock slab
  const figY = capY + 0.08;
  const rockG = new THREE.DodecahedronGeometry(0.62, 1);
  rockG.scale(0.95, 0.26, 0.85);
  builder.add(bronze, rockG, { matrix: frame.localMatrix(statLx, figY + 0.10, statZ, 0.3) });
  rockG.dispose();

  // Smooth Lathe-sculpted legs & miner's boots (natural contrapposto stride: weight on left, right knee slightly bent forward!)
  const bootProfile = [
    [0.105, 0.00], [0.115, 0.08], [0.095, 0.42], [0.116, 0.62], // tall leather miner boot cuff
    [0.136, 0.72], [0.130, 1.05], [0.142, 1.18], // flared canvas trousers
  ];
  // Left supporting leg (straight vertical)
  builder.addLocalLathe(bronze, frame, statLx + 0.16, figY + 0.16, statZ - 0.04, bootProfile, 14);
  // Right forward-stepping leg (slight contrapposto forward knee & relaxed stride)
  const rLegG = new THREE.LatheGeometry(bootProfile.map(([r, y]) => new THREE.Vector2(r, y)), 14);
  rLegG.rotateX(0.08);
  rLegG.rotateZ(-0.04);
  builder.add(bronze, rLegG, { matrix: frame.localMatrix(statLx - 0.16, figY + 0.16, statZ + 0.06, 0) });
  rLegG.dispose();
  // Sculpted boot toes pointing outward naturally
  for (const [bx, bz, rot] of [[-0.17, 0.17, -0.22], [0.17, 0.04, 0.24]]) {
    const fg = new THREE.SphereGeometry(0.096, 10, 8);
    fg.scale(0.88, 0.60, 1.62);
    builder.add(bronze, fg, { matrix: frame.localMatrix(statLx + bx, figY + 0.22, statZ + bz, rot) });
    fg.dispose();
  }

  // Sculpted belted torso, open-collar miner's shirt lapels, rolled cuffs & waist belt buckle!
  const torsoProfile = [
    [0.215, 0.00], // hips
    [0.235, 0.16],
    [0.192, 0.28], // cinch waist
    [0.218, 0.34], // leather belt ridge
    [0.248, 0.56], // chest
    [0.268, 0.76], // broad upper chest
    [0.155, 0.86], // open shirt collar
    [0.102, 0.94], // neck base
  ];
  const torsoG = new THREE.LatheGeometry(torsoProfile.map(([r, y]) => new THREE.Vector2(r, y)), 16);
  torsoG.scale(1.18, 1.0, 0.74);
  builder.add(bronze, torsoG, { matrix: frame.localMatrix(statLx, figY + 1.24, statZ, -0.06) });
  torsoG.dispose();
  // Open shirt collar V-lapels + brass/bronze waist belt buckle
  for (const s of [-1, 1]) {
    builder.addLocalBox(bronze, frame, statLx + s * 0.10, figY + 1.98, statZ + 0.15, 0.09, 0.16, 0.05, s * 0.35);
  }
  builder.addLocalBox(bronze, frame, statLx, figY + 1.54, statZ + 0.17, 0.10, 0.08, 0.05);

  // Natural sculpted shoulders blending smoothly into rolled-sleeve shirt arms
  for (const s of [-1, 1]) {
    const shG = new THREE.SphereGeometry(0.112, 10, 8);
    shG.scale(1.18, 0.78, 0.88);
    builder.add(bronze, shG, { matrix: frame.localMatrix(statLx + s * 0.21, figY + 1.94, statZ + 0.01, 0) });
    shG.dispose();
  }

  // Neck & sculpted Borglum portrait head: turned slightly toward Quad, brow ridge, nose, Victorian mustache & jaw beard!
  builder.addLocalCyl(bronze, frame, statLx, figY + 2.08, statZ + 0.01, 0.084, 0.098, 0.16, 12);
  const headRot = -0.18; // gaze turned slightly toward campus
  const headG = new THREE.SphereGeometry(0.148, 14, 12);
  headG.scale(0.90, 1.16, 1.02);
  builder.add(bronze, headG, { matrix: frame.localMatrix(statLx, figY + 2.34, statZ + 0.02, headRot) });
  headG.dispose();
  // Sculpted brow ridge, nose bridge, drooping Victorian mustache & chin jaw
  builder.addLocalBox(bronze, frame, statLx - 0.02, figY + 2.36, statZ + 0.140, 0.13, 0.034, 0.044, headRot); // brow
  builder.addLocalBox(bronze, frame, statLx - 0.025, figY + 2.31, statZ + 0.158, 0.034, 0.064, 0.042, headRot); // nose
  builder.addLocalBox(bronze, frame, statLx - 0.025, figY + 2.265, statZ + 0.152, 0.110, 0.036, 0.040, headRot); // mustache
  builder.addLocalBox(bronze, frame, statLx - 0.02, figY + 2.20, statZ + 0.120, 0.105, 0.070, 0.075, headRot); // strong jaw
  // Sculpted parted hair crown volume
  const hairG = new THREE.SphereGeometry(0.152, 12, 10);
  hairG.scale(0.98, 0.88, 1.08);
  builder.add(bronze, hairG, { matrix: frame.localMatrix(statLx + 0.01, figY + 2.42, statZ - 0.02, headRot) });
  hairG.dispose();

  // Right arm (viewer's left, lx < 0): rolled sleeve + bent elbow holding a faceted silver ore specimen!
  const rUpper = new THREE.CylinderGeometry(0.080, 0.094, 0.42, 10);
  rUpper.rotateZ(-0.28);
  builder.add(bronze, rUpper, { matrix: frame.localMatrix(statLx - 0.28, figY + 1.76, statZ + 0.04, 0) });
  rUpper.dispose();
  // Elbow cuff & bent forearm extending forward-upward
  const rElb = new THREE.SphereGeometry(0.070, 8, 8);
  builder.add(bronze, rElb, { matrix: frame.localMatrix(statLx - 0.34, figY + 1.58, statZ + 0.06, 0) });
  rElb.dispose();
  const rFore = new THREE.CylinderGeometry(0.054, 0.068, 0.38, 10);
  rFore.rotateX(1.12);
  rFore.rotateZ(0.14);
  builder.add(bronze, rFore, { matrix: frame.localMatrix(statLx - 0.33, figY + 1.65, statZ + 0.22, 0) });
  rFore.dispose();
  // Cupped bronze hand & faceted bronze Comstock silver ore specimen nestled in palm
  const rHand = new THREE.SphereGeometry(0.056, 8, 8);
  builder.add(bronze, rHand, { matrix: frame.localMatrix(statLx - 0.32, figY + 1.73, statZ + 0.36, 0) });
  rHand.dispose();
  const oreG = new THREE.DodecahedronGeometry(0.088, 0);
  oreG.scale(1.18, 0.85, 0.88);
  builder.add(bronze, oreG, { matrix: frame.localMatrix(statLx - 0.32, figY + 1.79, statZ + 0.39, 0.6) });
  oreG.dispose();

  // Left arm (viewer's right, lx > 0): reaching down cleanly to grip miner's pickaxe!
  const lUpper = new THREE.CylinderGeometry(0.078, 0.092, 0.42, 10);
  lUpper.rotateZ(0.22);
  builder.add(bronze, lUpper, { matrix: frame.localMatrix(statLx + 0.27, figY + 1.77, statZ + 0.03, 0) });
  lUpper.dispose();
  const lElb = new THREE.SphereGeometry(0.068, 8, 8);
  builder.add(bronze, lElb, { matrix: frame.localMatrix(statLx + 0.32, figY + 1.58, statZ + 0.05, 0) });
  lElb.dispose();
  const lFore = new THREE.CylinderGeometry(0.054, 0.066, 0.38, 10);
  lFore.rotateZ(-0.08);
  builder.add(bronze, lFore, { matrix: frame.localMatrix(statLx + 0.34, figY + 1.40, statZ + 0.06, 0) });
  lFore.dispose();
  const lHand = new THREE.SphereGeometry(0.058, 8, 8);
  builder.add(bronze, lHand, { matrix: frame.localMatrix(statLx + 0.35, figY + 1.22, statZ + 0.07, 0) });
  lHand.dispose();

  // Iconic diagonal miner's pickaxe gripped by left hand with curved double-pointed head resting on plinth!
  const pickShaft = new THREE.CylinderGeometry(0.030, 0.034, 1.28, 8);
  pickShaft.rotateZ(0.12);
  builder.add(bronze, pickShaft, { matrix: frame.localMatrix(statLx + 0.41, figY + 0.78, statZ + 0.08, 0) });
  pickShaft.dispose();
  // Curved arched double-pointed pickaxe blades resting clearly against the rocky plinth
  for (const s of [-1, 1]) {
    const blade = new THREE.CylinderGeometry(0.010, 0.046, 0.34, 6);
    blade.rotateZ(s * (Math.PI * 0.5 + 0.22));
    builder.add(bronze, blade, { matrix: frame.localMatrix(statLx + 0.48 + s * 0.16, figY + 0.20, statZ + 0.09, 0.22) });
    blade.dispose();
  }
  builder.addLocalBox(bronze, frame, statLx + 0.48, figY + 0.18, statZ + 0.09, 0.12, 0.09, 0.10, 0.22);

  // Walkable/blocking pedestal collider + ground contact shadow around pedestal base
  builder.addBaseContactAO(frame, statLx, pY0 + 0.21, statZ, 2.25, 2.25, 0.45, 0.44);
  addLocalColliderBox(ctx, frame, statLx, pY0 - 0.2, statZ, 2.8, 2.8, figY + 2.6);
}

export const MACKAY_MINES_REAL = {
  id: 'mackay-mines',
  name: 'Mackay School of Mines & John Mackay Statue',
  replaces: ['w354410110'],
  keepCollider: true,
  find: { name: 'Mackay Mines', aliases: ['Mackay School of Mines'] },
  photo: 'https://commons.wikimedia.org/wiki/File:Mackay_School_of_Mines,_2008-11-08.JPG',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const [x, z] = frame.toWorld(0, frame.hd + 14.5);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'mackay-mines');
    // +zLocal = South-southeast main Quad portico & statue elevation
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 11.1, roofH: 3.2 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    // Exact OSM footprint & lidar calibration:
    // w354410110 portico stub ends at lz = +19.55, lidar eave = 30.29, top = 30.94.
    // Clamp main brick wall back to lz = 16.45 so the open 4-column portico (depth 3.05m) sits
    // strictly inside the mapped portico footprint (lz <= 19.55) and roof/pediment stay <= lidar top (30.94m)!
    const frontWallZ = 16.45;
    const bodyRing = clampRingLocalZ(frame, frontWallZ);
    const bodyLocal = bodyRing.map(([x, z]) => frame.toLocal(x, z));

    const brickMat   = 'brick_historic';
    const stoneMat   = 'sandstone';
    const granMat    = 'granite';
    const trimWood   = 'wood_painted';
    const copperMat  = 'copper_patina';
    const doorMat    = 'wood_door';
    const ironMat    = 'metal_dark';
    const glassMat   = 'glass';
    const paverMat   = 'brick_pavers';

    const baseTop = h.base + 0.98;
    const roofTop = h.top - 0.04;
    const eaveY = Math.min(h.eave - 1.45, roofTop - 2.25);
    const wallTop = eaveY - 0.80;

    // =========================================================================
    // 1. GRANITE WATER-TABLE PLINTH + INNER LIGHT-TIGHT CORE
    // =========================================================================
    builder.addFootprintExtrude(granMat, frame, bodyRing, foundationY, baseTop, b.holes, -0.14);
    builder.addFootprintExtrude(stoneMat, frame, bodyRing, baseTop - 0.14, baseTop + 0.08, b.holes, -0.20);
    builder.addFootprintExtrude('interior_dark', frame, bodyRing, baseTop, wallTop + 0.2, b.holes, 0.46);
    // Ground-contact plinth shadow & deep portico cavity shadow behind the 4 colossal columns!
    builder.addFootprintAOStrip(frame, bodyRing, h.base - 0.05, h.base + 0.85, [0.02, 0.02, 0.025, 0.50], [0.02, 0.02, 0.025, 0.0], 0.16);
    builder.addWallAOStrip(frame, -5.46, frontWallZ, 5.30, frontWallZ, baseTop + 0.08, wallTop, [0.015, 0.018, 0.024, 0.28], [0.015, 0.018, 0.024, 0.62], 0.018);

    // =========================================================================
    // 2. TRUE RECESSED 2-STORY GEORGIAN REVIVAL BRICK FACADES
    //    - 1st floor: Tall 12-over-12 cream-sash multi-pane windows with
    //      projecting limestone sills & proud limestone central KEYSTONES!
    //    - 2nd floor: Shorter square 6-over-6 windows directly above + brick belt!
    // =========================================================================
    const f1Y = baseTop + 0.62;
    const f1H = Math.min(3.45, (wallTop - baseTop) * 0.44);
    const f2Y = baseTop + (wallTop - baseTop) * 0.63;
    const f2H = Math.min(1.92, wallTop - f2Y - 0.56);
    // Exact OSM portico stub bounds for w354410110: lx in [-5.586, +5.430], lz up to +19.543.
    const portCenterX = -0.08;
    const portW = 10.68; // center ± 5.34 => [-5.42, +5.26], podium 10.80 => [-5.48, +5.32] strictly inside OSM stub!

    // Continuous subtle brick belt stringcourse directly beneath 2nd-floor sills (visible in 3162493646_.jpg!)
    builder.addFootprintExtrude(brickMat, frame, bodyRing, f2Y - 0.34, f2Y - 0.16, b.holes, -0.06);

    // Simplify consecutive collinear points along the clamped South front wall so South is one clean 34.55m wall!
    const southPts = [];
    for (let i = 0; i < bodyLocal.length; i++) {
      const a = bodyLocal[i], c = bodyLocal[(i + 1) % bodyLocal.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const nx = -dz / len, nz = dx / len;
      if (nz > 0.85 && Math.abs(a[1] - frontWallZ) < 0.35 && Math.abs(c[1] - frontWallZ) < 0.35) {
        southPts.push(a, c);
        continue;
      }
      const ops = buildRegularOpenings(len, {
        yFloors: [f1Y, f2Y],
        winW: [1.62, 1.48],
        winH: [f1H, f2H],
        spacing: 3.75,
        margin: 1.9,
        panesX: [3, 3],
        panesY: [4, 2],
        frameMat: trimWood,
        sillMat: stoneMat,
        lintelMat: [null, null],
        keystone: [true, false],
        keystoneMat: stoneMat,
        glassMat,
      });
      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], baseTop + 0.06, wallTop, brickMat, ops, { depth: 0.30 });
    }
    void southPts;

    // Exact South Quad Facade (x = -17.27 .. +17.28 at z = frontWallZ):
    // 3 symmetrical bays Left Wing + 3 bays inside Portico (window, grand oak double door, window) + 3 bays Right Wing!
    const southX0 = -17.27, southX1 = 17.28;
    const southOps = [];
    const portLeftX = portCenterX - portW * 0.5;
    const portRightX = portCenterX + portW * 0.5;
    const wingWLeft = portLeftX - southX0;
    const wingWRight = southX1 - portRightX;

    for (let i = 0; i < 3; i++) {
      for (const lx of [
        southX0 + wingWLeft * ((i + 0.5) / 3),
        portRightX + wingWRight * ((i + 0.5) / 3),
      ]) {
        const u = lx - southX0;
        // Tall 12-over-12 ground-floor Georgian window with central limestone keystone!
        southOps.push({
          u, y: f1Y, w: 1.66, h: f1H,
          panesX: 3, panesY: 4, frameMat: trimWood, sillMat: stoneMat,
          keystone: true, keystoneMat: stoneMat, glassMat,
        });
        // Square 6-over-6 second-floor window directly aligned above!
        southOps.push({
          u, y: f2Y, w: 1.50, h: f2H,
          panesX: 3, panesY: 2, frameMat: trimWood, sillMat: stoneMat, glassMat,
        });
      }
    }
    // Inside the 4-column portico:
    // Center grand 6-panel warm oak double doors in molded limestone surround (Mackay_School_of_Mines_2008-11-08.JPG)
    const centerU = portCenterX - southX0;
    southOps.push({
      u: centerU, y: baseTop + 0.14, w: 2.36, h: Math.min(3.95, f1Y + f1H - baseTop - 0.05),
      isDoor: true, glazedDoor: false, transomH: 0.0,
      doorMat, frameMat: stoneMat, sillMat: granMat, lintelMat: stoneMat, lintelH: 0.28, glassMat: 'glass_lit',
    });
    // Center 2nd-floor window directly above the oak doors behind the chandelier
    southOps.push({
      u: centerU, y: f2Y, w: 1.48, h: f2H,
      panesX: 3, panesY: 2, frameMat: trimWood, sillMat: stoneMat, glassMat: 'glass_lit',
    });
    // Flanking left & right tall 12-over-12 windows + upper 6-over-6 windows inside the portico!
    for (const dx of [-3.10, 3.10]) {
      const u = (portCenterX + dx) - southX0;
      southOps.push({
        u, y: f1Y, w: 1.54, h: f1H,
        panesX: 3, panesY: 4, frameMat: trimWood, sillMat: stoneMat,
        keystone: true, keystoneMat: stoneMat, glassMat,
      });
      southOps.push({
        u, y: f2Y, w: 1.42, h: f2H,
        panesX: 3, panesY: 2, frameMat: trimWood, sillMat: stoneMat, glassMat,
      });
    }
    addPiercedWall(builder, frame, southX0, frontWallZ, southX1, frontWallZ, baseTop + 0.06, wallTop, brickMat, southOps, {
      depth: 0.40,
      includeBacking: true,
    });

    // Molded limestone door pediment surround framing the recessed warm oak double doors
    const doorSurroundY = baseTop + 0.14;
    const doorSurroundH = Math.min(3.95, f1Y + f1H - baseTop - 0.05);
    builder.addLocalBox(stoneMat, frame, portCenterX - 1.30, doorSurroundY, frontWallZ + 0.10, 0.26, doorSurroundH + 0.22, 0.24);
    builder.addLocalBox(stoneMat, frame, portCenterX + 1.30, doorSurroundY, frontWallZ + 0.10, 0.26, doorSurroundH + 0.22, 0.24);
    builder.addLocalBox(stoneMat, frame, portCenterX, doorSurroundY + doorSurroundH + 0.18, frontWallZ + 0.14, 3.10, 0.24, 0.34);

    // =========================================================================
    // 3. CLASSICAL LIMESTONE CORNICE & VERDIGRIS GREEN COPPER HIPPED ROOF
    // =========================================================================
    addMoldedCornice(builder, frame, bodyRing, eaveY, stoneMat, {
      friezeH: 0.44,
      corniceH: 0.42,
      proj: 0.50,
      holes: b.holes,
      dentils: true,
    });
    // Green patinated copper gutter fascia ribbon crowning the limestone cornice (Mackay_School_of_Mines_2008-11-08.JPG)
    builder.addFootprintExtrude(copperMat, frame, bodyRing, eaveY + 0.04, eaveY + 0.24, b.holes, -0.54);

    // Iconic verdigris green patinated standing-seam copper hipped roof!
    const roofD = frontWallZ - (-frame.hd); // ~36.0m
    const roofMidZ = (frontWallZ + (-frame.hd)) * 0.5;
    addHippedRoof(builder, frame, 0, eaveY + 0.16, roofMidZ, frame.w, roofD, Math.max(1.5, roofTop - (eaveY + 0.16)), copperMat, {
      overhang: 0.48,
      ridgeAlong: 'x',
      flatTopFrac: 0.14,
      soffitMat: stoneMat,
      deckMat: 'roof_membrane',
    });

    // =========================================================================
    // 4. MONUMENTAL SOUTH 4-COLUMN TUSCAN/DORIC LIMESTONE PORTICO (Uni_15.jpg!)
    //    4 colossal smooth columns + 2 engaged corner pilasters + dentil cornice
    //    + triangular pediment + hanging 3-globe bronze lantern chandelier!
    // =========================================================================
    const portD = 3.00; // 16.45 + 3.00 = 19.45 <= exact OSM portico edge 19.543!
    const portFrontZ = frontWallZ + portD;
    const portMidZ = frontWallZ + portD * 0.5;
    const podiumY = baseTop + 0.12;
    const podiumW = 10.80; // portCenterX ± 5.40 => [-5.48, +5.32] strictly inside OSM stub [-5.586, +5.430]!
    const entabY = eaveY - 1.18;
    const colH = entabY - podiumY;
    const colR = 0.48; // plinth/abacus half-width r*1.28 = 0.614m
    const colZ = portFrontZ - 0.66; // front edge = 18.79 + 0.614 = 19.404 <= 19.543!

    // Granite portico podium (all 4 corners strictly inside OSM stub polygon) & 5-step approach stairs
    builder.addLocalBox(granMat, frame, portCenterX, foundationY, portMidZ, podiumW, podiumY - foundationY, portD + 0.08);
    const [sx, sz] = frame.toWorld(portCenterX, portFrontZ + 2.1);
    const stepBot = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, portCenterX, stepBot - 0.04, podiumY, portFrontZ + 0.04, podiumW, 2.05, 5, granMat, 1, ctx, {
      withCollider: true,
      handrails: false,
    });
    addLocalColliderBox(ctx, frame, portCenterX, foundationY, portMidZ, podiumW, portD + 0.08, podiumY);

    // 4 Colossal Lathe-turned smooth limestone Tuscan/Doric columns (all plinths & abaci strictly inside OSM stub!)
    const colFracs = [-0.43, -0.145, 0.145, 0.43];
    for (const f of colFracs) {
      addClassicalColumn(builder, frame, portCenterX + f * portW, podiumY, colZ, colH, colR, stoneMat, { order: 'doric', segs: 20 });
    }
    // 2 Engaged limestone corner pilasters against the brick front wall behind the outer columns (3162493646_.jpg)
    for (const s of [-1, 1]) {
      const px = portCenterX + s * (portW * 0.43);
      builder.addLocalBox(stoneMat, frame, px, podiumY, frontWallZ + 0.22, 1.02, colH, 0.44);
      builder.addLocalBox(stoneMat, frame, px, entabY - 0.30, frontWallZ + 0.26, 1.18, 0.30, 0.54);
    }

    // Stepped classical architrave, carved frieze band, deep dentil cornice & triangular pediment!
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY, portMidZ + 0.02, podiumW, 0.30, portD + 0.06);
    // Coffered limestone portico soffit beams visible when looking up under the portico (Uni_15.jpg!)
    for (const f of [-0.43, -0.145, 0.145, 0.43]) {
      builder.addLocalBox(stoneMat, frame, portCenterX + f * portW, entabY - 0.14, portMidZ, 0.48, 0.18, portD + 0.06);
    }
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY + 0.30, portMidZ + 0.04, portW + 0.08, 0.62, portD + 0.10); // frieze
    // Subtle recessed carved frieze border molding
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY + 0.30, portFrontZ + 0.07, portW + 0.14, 0.08, 0.08);
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY + 0.86, portFrontZ + 0.07, portW + 0.14, 0.08, 0.08);
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY + 0.92, portMidZ + 0.06, portW + 0.48, 0.22, portD + 0.22); // corona
    builder.addLocalBox(stoneMat, frame, portCenterX, entabY + 1.12, portMidZ + 0.08, portW + 0.72, 0.22, portD + 0.30); // cymatium

    // Triangular pediment with deeply recessed ashlar tympanum & crisp raking cornice moldings (capped <= lidar top!)
    const pedY = entabY + 1.34;
    const pedH = Math.max(1.45, Math.min(2.00, (h.top - 0.44) - pedY));
    // Recessed tympanum face
    builder.addLocalTriPrism(stoneMat, frame, portCenterX, pedY, portMidZ - 0.04, portW + 0.16, pedH - 0.14, portD + 0.08);
    // Deep overhanging raking stone cornice slopes framing the recessed tympanum (Uni_15.jpg!)
    const rakeLen = Math.hypot(portW * 0.5 + 0.46, pedH + 0.14);
    const rakeAng = Math.atan2(pedH + 0.08, portW * 0.5 + 0.42);
    const pedMatrix = frame.localMatrix(portCenterX, pedY, portMidZ + 0.08, 0);
    for (const s of [-1, 1]) {
      const rg = new THREE.BoxGeometry(rakeLen, 0.28, portD + 0.36);
      rg.rotateZ(-s * rakeAng);
      rg.translate(s * (portW * 0.25 + 0.20), pedH * 0.5 + 0.04, 0);
      builder.add(stoneMat, rg, { matrix: pedMatrix });
      rg.dispose();
      // Verdigris copper pediment roof flashing on top
      const cg = new THREE.BoxGeometry(rakeLen - 0.1, 0.10, portD + 0.20);
      cg.rotateZ(-s * rakeAng);
      cg.translate(s * (portW * 0.25 + 0.18), pedH * 0.5 + 0.20, -0.10);
      builder.add(copperMat, cg, { matrix: pedMatrix });
      cg.dispose();
    }

    // Hanging 3-Globe Dark-Bronze Portico Chandelier Lantern (clearly visible in Uni_15.jpg!)
    const chanY = entabY - 1.55;
    const chanZ = portMidZ + 0.15;
    builder.addLocalCyl(ironMat, frame, portCenterX, chanY + 0.30, chanZ, 0.025, 0.025, 1.28, 6);
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI * 2) / 3 + Math.PI / 6;
      const gx = portCenterX + Math.cos(a) * 0.42;
      const gz = chanZ + Math.sin(a) * 0.42;
      builder.addLocalBox(ironMat, frame, portCenterX + Math.cos(a) * 0.21, chanY + 0.22, chanZ + Math.sin(a) * 0.21, 0.42, 0.05, 0.05, -a);
      const gl = new THREE.SphereGeometry(0.18, 10, 8);
      builder.add('lamp_globe', gl, { matrix: frame.localMatrix(gx, chanY + 0.05, gz, 0) });
      gl.dispose();
    }

    // =========================================================================
    // 5. RED-BRICK PLAZA APRON & JOHN WILLIAM MACKAY STATUE (1908, Borglum)
    // =========================================================================
    // Position statue directly centered in front of the portico steps on the red-brick plaza
    // matching Mackay_School_of_Mines_2008-11-08.JPG (~5.2m south of portico columns)!
    const statLx = portCenterX;
    const statZ = portFrontZ + 5.25;
    const [statWx, statWz] = frame.toWorld(statLx, statZ);
    const statGnd = groundY(ctx, statWx, statWz, h.base);

    // Terrain-conforming red-brick paver plaza apron connecting portico steps around the statue
    const plazaW = Math.min(19.5, portW + 8.5);
    const plazaD = 10.5;
    const pZ0 = portFrontZ - 0.10;
    const pZ1 = portFrontZ + plazaD * 0.96;
    const nxP = 8, nzP = 4;
    const pPos = [];
    const samplePt = (ix, iz) => {
      const lx = portCenterX - plazaW * 0.5 + (plazaW * ix) / nxP;
      const lz = pZ0 + ((pZ1 - pZ0) * iz) / nzP;
      const [wx, wz] = frame.toWorld(lx, lz);
      return [wx, groundY(ctx, wx, wz, h.base) + 0.055, wz];
    };
    for (let ix = 0; ix < nxP; ix++) {
      for (let iz = 0; iz < nzP; iz++) {
        const a = samplePt(ix, iz), bPt = samplePt(ix + 1, iz);
        const c = samplePt(ix + 1, iz + 1), d = samplePt(ix, iz + 1);
        // Upward (+Y) CCW winding in XZ
        pPos.push(a[0], a[1], a[2], d[0], d[1], d[2], c[0], c[1], c[2]);
        pPos.push(a[0], a[1], a[2], c[0], c[1], c[2], bPt[0], bPt[1], bPt[2]);
      }
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(pPos, 3));
    pGeo.computeVertexNormals();
    builder.add(paverMat, pGeo);
    pGeo.dispose();
    // Terrain-conforming pale granite border curb framing the South edge of the brick plaza
    for (let ix = 0; ix < nxP; ix++) {
      const lxMid = portCenterX - plazaW * 0.5 + (plazaW * (ix + 0.5)) / nxP;
      const [cx, cz] = frame.toWorld(lxMid, pZ1 + 0.14);
      const cy = groundY(ctx, cx, cz, h.base);
      builder.addLocalBox(granMat, frame, lxMid, cy - 0.12, pZ1 + 0.14, (plazaW / nxP) + 0.08, 0.21, 0.30);
    }

    addJohnMackayStatue(builder, frame, statLx, statZ, statGnd, ctx);

    return builder.build();
  },
};
