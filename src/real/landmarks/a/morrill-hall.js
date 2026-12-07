import * as THREE from 'three';
import {
  RealLandmarkBuilder,
  analyzeFootprint,
  buildingHeights,
  ringGroundStats,
  groundY,
  computeEntrance,
  resolveBuilding,
  addPiercedWall,
  addMoldedCornice,
  addScrollBracket,
  addBalustrade,
  addBatteredMansard,
  addPedimentedDormer,
  addLocalStairs,
  addLocalColliderBox,
} from './arch.js';

/**
 * Build one face of Morrill Hall's iconic open Gothic pointed-arch (ogive) belfry!
 * Punches a genuine pointed Gothic arch through a solid cream-wood wall slab.
 */
function buildGothicArchPanel(width, height, depth) {
  const hw = width * 0.5;
  const openW = width * 0.56;
  const ohw = openW * 0.5;
  const springY = height * 0.14;
  const apexY = height * 0.84;
  const sillY = 0.04;

  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height);
  shape.lineTo(-hw, height);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-ohw, sillY);
  hole.lineTo(ohw, sillY);
  hole.lineTo(ohw, springY);
  // Right curved Gothic ogive rising to pointed apex
  hole.bezierCurveTo(ohw, springY + (apexY - springY) * 0.44, ohw * 0.52, apexY - (apexY - springY) * 0.18, 0, apexY);
  // Left curved Gothic ogive descending back to springY
  hole.bezierCurveTo(-ohw * 0.52, apexY - (apexY - springY) * 0.18, -ohw, springY + (apexY - springY) * 0.44, -ohw, springY);
  hole.lineTo(-ohw, sillY);
  hole.closePath();
  shape.holes.push(hole);

  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, 0, -depth * 0.5);
  return g;
}

export const MORRILL_HALL_REAL = {
  id: 'morrill-hall',
  name: 'Morrill Hall',
  replaces: ['w354410145', 'w1424892094'],
  keepCollider: true,
  find: { name: 'Morrill Hall' },
  photo: 'https://commons.wikimedia.org/wiki/File:Morrill_Hall,_2008-11-08.JPG',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const [x, z] = frame.toWorld(0, frame.hd + 14.0);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'morrill-hall');
    // +zLocal = South-southeast main front (Morrill_Hall_2008-11-08.JPG)
    // -zLocal = North-northwest Quad veranda (3162493782_.jpg, UNR_Quad.jpg)
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    const h = buildingHeights(b, { wallH: 13.4, roofH: 11.0 });
    const gStats = ringGroundStats(ctx, frame.ring, h.base);
    const foundationY = Math.min(h.foundationY, gStats.min - 2.4);

    // Exact lidar calibration against BOTH w354410145 (base 18.08, eave 35.75, top 42.49)
    // and w1424892094 North veranda (eave 25.55), verified against Morrill_Hall_2008-11-08.JPG & 3162493782_.jpg:
    // - Main 2-story eave = 29.95 (+11.87m above base), porch roof = 24.48 (upper railing = 25.44 ~= veranda lidar 25.55)
    // - Main mansard deck = 34.20 (4.25m steep Second Empire mansard)
    // - Central pavilion mansard deck = 35.75 (= exact lidar h.eave)
    // - Open Gothic pointed-arch belfry + hanging bell + crown cap rises cleanly to 42.49 (= exact lidar h.top)!
    const lidar = b.h === 'lidar';
    const mansardH = lidar ? 4.25 : Math.min(4.4, Math.max(3.6, (h.top - h.eave) * 0.45));
    const mansardTop = lidar ? h.eave - 1.55 : h.eave + mansardH;
    const eaveY = mansardTop - mansardH;
    const baseTop = h.base + 1.65;
    const wallTop = eaveY - 0.82; // leaves space for frieze + bracketed cornice
    const porchFloorY = baseTop + 0.06;
    const porchRoofY = baseTop + (wallTop - baseTop) * 0.50;
    const postH = porchRoofY - porchFloorY;

    // Materials (T1 canonical IDs):
    // Use brick_historic (deep mottled aged 1885 russet-red brick, matching 3162493782_.jpg & T1's catalog!)
    const brickMain = 'brick_historic';
    const brickDark = 'brick_historic';
    const trimWood  = 'wood_painted';     // Cream-tan painted wood cornice, porches, dormers, cupola
    const stoneTrim = 'sandstone';        // Water-table cap, window sills, steps
    const roofMat   = 'roof_shingle';     // Warm weathered cedar wood shingles on mansard
    const metalCap  = 'roof_standing_seam';
    const bronzeMat = 'bronze_patina';
    const ironMat   = 'metal_dark';
    const glassMat  = 'glass';

    // =========================================================================
    // 1. RAISED DARK-BRICK BASEMENT PLINTH + BEVELED STONE WATER-TABLE COURSE
    // =========================================================================
    // Inset inner core behind plinth & main walls so deep 0.42m recessed windows never clip into solid core!
    builder.addFootprintExtrude(brickDark, frame, frame.ring, foundationY, baseTop - 0.04, b.holes, 0.34);
    builder.addFootprintExtrude('interior_dark', frame, frame.ring, baseTop, wallTop + 0.2, b.holes, 0.48);

    // Pierced outer basement plinth on ALL 8 edges (with recessed small segmental-arched windows on South wings & sides)
    const lr = frame.localRing;
    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const nx = -dz / len, nz = dx / len;
      const bOps = [];
      if (nz > 0.85 && len > 8.0) {
        // South projecting wing fronts: 2 small arched basement windows each (State_University_Reno_Nevada.png)
        for (const frac of [0.28, 0.72]) {
          bOps.push({
            u: len * frac, y: h.base + 0.36, w: 1.05, h: 0.90,
            arch: 'segmental', archRise: 0.14, panesX: 2, panesY: 1,
            frameMat: trimWood, sillMat: stoneTrim, glassMat,
          });
        }
      } else if (Math.abs(nx) > 0.85 && len > 12.0) {
        // East & West side elevations: 3 small arched basement windows (3161659909_.jpg)
        for (const frac of [0.20, 0.50, 0.80]) {
          bOps.push({
            u: len * frac, y: h.base + 0.36, w: 1.08, h: 0.90,
            arch: 'segmental', archRise: 0.14, panesX: 2, panesY: 1,
            frameMat: trimWood, sillMat: stoneTrim, glassMat,
          });
        }
      }
      const off = 0.08;
      addPiercedWall(
        builder, frame,
        a[0] + nx * off, a[1] + nz * off,
        c[0] + nx * off, c[1] + nz * off,
        foundationY, baseTop - 0.04,
        brickDark, bOps, { depth: 0.24 }
      );
    }

    // Projecting beveled sandstone/brick water-table belt course capping the basement plinth
    builder.addFootprintExtrude(stoneTrim, frame, frame.ring, baseTop - 0.08, baseTop + 0.08, b.holes, -0.17);
    builder.addFootprintExtrude(brickDark, frame, frame.ring, baseTop + 0.08, baseTop + 0.16, b.holes, -0.09);

    // =========================================================================
    // 2. TRUE RECESSED 2-STORY RED-BRICK WALLS (ALL 8 OSM EDGES)
    // =========================================================================
    const mainWallY0 = baseTop + 0.06;
    const doorBaseY = mainWallY0 + 0.08; // Strictly inside mainWallY0..wallTop so doors punch cleanly!
    const f1Y = baseTop + 0.72;
    const f1H = Math.min(3.12, (porchRoofY - f1Y) - 0.58);
    const f2Y = porchRoofY + 0.72;
    const f2H = Math.min(2.96, (wallTop - f2Y) - 0.52);

    for (let i = 0; i < lr.length; i++) {
      const a = lr[i], c = lr[(i + 1) % lr.length];
      const dx = c[0] - a[0], dz = c[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const nx = -dz / len, nz = dx / len;
      const openings = [];

      if (nz > 0.85 && len > 8.0) {
        // SOUTH PROJECTING FLANKING WINGS (Left & Right, ~9.5m wide each, 2 paired segmental-arched bays per floor!)
        for (const frac of [0.28, 0.72]) {
          openings.push({
            u: len * frac, y: f1Y, w: 2.02, h: f1H,
            arch: 'segmental', archRise: 0.24, paired: true, panesX: 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat,
          });
          openings.push({
            u: len * frac, y: f2Y, w: 2.02, h: f2H,
            arch: 'segmental', archRise: 0.24, paired: true, panesX: 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat,
          });
        }
      } else if (nz > 0.85 && len > 5.0 && len <= 8.0) {
        // SOUTH RECESSED CENTER SECTION (~6.82m wide):
        // 1st floor: Grand round-arched double glazed doors + flanking narrow round-arched windows
        openings.push({
          u: len * 0.50, y: doorBaseY, w: 2.12, h: Math.min(3.65, porchRoofY - doorBaseY - 0.42),
          arch: 'round', isDoor: true, glazedDoor: true,
          doorMat: trimWood, frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat: 'glass_lit',
        });
        for (const frac of [0.16, 0.84]) {
          openings.push({
            u: len * frac, y: f1Y, w: 1.02, h: f1H - 0.08,
            arch: 'round', panesX: 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.15, glassMat,
          });
        }
        // 2nd floor: Signature 1 - 2(paired) - 1 round-arched window rhythm (Morrill_Hall_2008-11-08.JPG!)
        openings.push({
          u: len * 0.50, y: f2Y - 0.04, w: 2.02, h: f2H + 0.16,
          arch: 'round', paired: true, panesX: 1, panesY: 2,
          frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.17, glassMat,
        });
        for (const frac of [0.16, 0.84]) {
          openings.push({
            u: len * frac, y: f2Y + 0.08, w: 1.00, h: f2H - 0.18,
            arch: 'round', panesX: 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.15, glassMat,
          });
        }
      } else if (nz < -0.85 && len > 18.0) {
        // NORTH QUAD ELEVATION (~25.86m wide, 5 symmetrical bays matching 3162493782_.jpg & UNR_Quad.jpg!)
        const bayCount = 5;
        const margin = 2.05;
        const step = (len - margin * 2) / bayCount;
        for (let bi = 0; bi < bayCount; bi++) {
          const u = margin + (bi + 0.5) * step;
          if (bi === 2) {
            // Center North arched veranda entrance doors
            openings.push({
              u, y: doorBaseY, w: 2.12, h: Math.min(3.60, porchRoofY - doorBaseY - 0.42),
              arch: 'round', isDoor: true, glazedDoor: true,
              doorMat: trimWood, frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat: 'glass_lit',
            });
          } else {
            openings.push({
              u, y: f1Y, w: 2.02, h: f1H,
              arch: 'segmental', archRise: 0.24, paired: true, panesX: 1, panesY: 2,
              frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat,
            });
          }
          // 5 tall paired segmental-arched 2nd-floor windows overlooking the Quad
          openings.push({
            u, y: f2Y, w: 2.02, h: f2H,
            arch: 'segmental', archRise: 0.24, paired: true, panesX: 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.16, glassMat,
          });
        }
      } else if (Math.abs(nx) > 0.85 && len > 12.0) {
        // WEST & EAST SIDE ELEVATIONS (~16.9m wide, 3 bays matching 3161659909_.jpg & 1889 photo!)
        const bayFracs = [0.20, 0.50, 0.80];
        const bayWidths = [1.96, 1.48, 1.96];
        for (let bi = 0; bi < 3; bi++) {
          const w = bayWidths[bi];
          const u = len * bayFracs[bi];
          openings.push({
            u, y: f1Y, w, h: f1H,
            arch: 'segmental', archRise: 0.22, paired: bi !== 1, panesX: bi === 1 ? 2 : 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.15, glassMat,
          });
          openings.push({
            u, y: f2Y, w, h: f2H,
            arch: 'segmental', archRise: 0.22, paired: bi !== 1, panesX: bi === 1 ? 2 : 1, panesY: 2,
            frameMat: trimWood, sillMat: stoneTrim, hoodMat: brickDark, hoodThick: 0.15, glassMat,
          });
        }
      }

      addPiercedWall(builder, frame, a[0], a[1], c[0], c[1], mainWallY0, wallTop, brickMain, openings, {
        depth: 0.42,
        includeBacking: true,
      });
    }

    // Subtle proud horizontal brick belt course wrapping the 2nd-floor sill line (leaves 1st-floor doors cleanly unobstructed!)
    builder.addFootprintExtrude(brickDark, frame, frame.ring, f2Y - 0.15, f2Y - 0.04, b.holes, -0.05);

    // =========================================================================
    // 2B. BAKED ARCHITECTURAL AO & AGED 1885 MASONRY PATINA (READS AT 40m!)
    //     - Foundation splash-back & plinth grounding around entire perimeter
    //     - Deep under-balcony / under-veranda cavity shadow on recessed 1st-floor walls
    //     - H-notch inner corner darkening & aged vertical brick weathering variation
    // =========================================================================
    // Ground-contact damp splash-back & shadow along basement plinth + beneath water-table overhang
    builder.addFootprintAOStrip(frame, frame.ring, h.base - 0.05, h.base + 1.05, [0.025, 0.022, 0.020, 0.56], [0.025, 0.022, 0.020, 0.0], 0.095);
    builder.addFootprintAOStrip(frame, frame.ring, baseTop - 0.52, baseTop - 0.08, [0.02, 0.02, 0.024, 0.0], [0.02, 0.02, 0.024, 0.46], 0.098);
    // Subtle aged masonry patina band across the brick spandrel between 1st & 2nd floor + below cornice
    builder.addFootprintAOStrip(frame, frame.ring, f2Y - 0.55, f2Y - 0.14, [0.07, 0.035, 0.025, 0.0], [0.07, 0.035, 0.025, 0.24], 0.016);
    // Deep recessed gallery shadow on the ENTIRE 1st-floor North wall behind the 3.7m-deep Quad veranda (3162493782_.jpg!)
    builder.addWallAOStrip(frame, frame.hw - 0.15, -frame.hd, -frame.hw + 0.15, -frame.hd, porchRoofY - 1.55, porchRoofY + 0.02, [0.015, 0.018, 0.025, 0.34], [0.015, 0.018, 0.025, 0.68], 0.020);
    builder.addWallAOStrip(frame, frame.hw - 0.15, -frame.hd, -frame.hw + 0.15, -frame.hd, porchFloorY, porchRoofY - 1.55, [0.015, 0.018, 0.025, 0.46], [0.015, 0.018, 0.025, 0.34], 0.020);
    // Deep recessed shadow on the South center wall behind the Victorian front porch & inside the H-notch corners!
    builder.addWallAOStrip(frame, -3.40, 7.65, 3.35, 7.65, porchRoofY - 1.45, porchRoofY + 0.02, [0.015, 0.018, 0.025, 0.36], [0.015, 0.018, 0.025, 0.68], 0.020);
    builder.addWallAOStrip(frame, -3.40, 7.65, 3.35, 7.65, porchFloorY, porchRoofY - 1.45, [0.015, 0.018, 0.025, 0.46], [0.015, 0.018, 0.025, 0.36], 0.020);
    // Subtle aged masonry weathering modulation between bays on North & South brick facades (breaks up uniform brick!)
    for (let k = 0; k < 6; k++) {
      const t0 = -frame.hw + 0.5 + (frame.w - 1.0) * (k / 6);
      const t1 = -frame.hw + 0.5 + (frame.w - 1.0) * ((k + 1) / 6);
      const aL = (k % 2 === 0) ? 0.18 : 0.04;
      const aR = ((k + 1) % 2 === 0) ? 0.18 : 0.04;
      const cL = [0.06, 0.032, 0.024, aL];
      const cR = [0.06, 0.032, 0.024, aR];
      const c0 = [0.06, 0.032, 0.024, 0.0];
      // Upper 2nd-floor brick spandrel weathering above the veranda (clearly breaks uniform wall at 40m!)
      builder.addLocalAOQuad(
        frame,
        [t1, porchRoofY + 0.45, -frame.hd - 0.014],
        [t0, porchRoofY + 0.45, -frame.hd - 0.014],
        [t0, wallTop - 0.10, -frame.hd - 0.014],
        [t1, wallTop - 0.10, -frame.hd - 0.014],
        cR, cL, c0, c0
      );
    }

    // =========================================================================
    // 3. PROJECTING VICTORIAN ITALIANATE BRACKETED CREAM EAVE CORNICE
    // =========================================================================
    addMoldedCornice(builder, frame, frame.ring, eaveY, trimWood, {
      friezeH: 0.46,
      corniceH: 0.38,
      proj: 0.56,
      holes: b.holes,
      brackets: true,
      pairedBrackets: true,
      bracketSpacing: 3.1,
    });

    // =========================================================================
    // 4. STEEP BELLCAST WOOD-SHINGLED SECOND EMPIRE MANSARD ROOF + CHIMNEYS
    // =========================================================================
    const mansardInset = Math.min(2.05, Math.min(frame.w, frame.d) * 0.13);
    addBatteredMansard(builder, frame, frame.ring, eaveY + 0.04, mansardTop, roofMat, trimWood, {
      eaveOverhang: -0.36,
      topInset: mansardInset,
      bellcastCurve: 0.26,
      deckMat: 'roof_membrane',
    });

    // Two low historic dark-brick chimneys tucked between dormers 1-2 & 4-5 on the North mansard (3162493782_.jpg!)
    // Kept low near the mansard deck so they never compete with the iconic bell cupola!
    for (const cx of [-frame.hw * 0.54, frame.hw * 0.54]) {
      const cz = -frame.hd + mansardInset * 0.62;
      builder.addLocalBox(brickDark, frame, cx, eaveY + 0.6, cz, 0.68, mansardH - 0.35, 0.68);
      builder.addLocalBox(brickDark, frame, cx, mansardTop + 0.14, cz, 0.80, 0.12, 0.80);
      builder.addLocalBox(stoneTrim, frame, cx, mansardTop + 0.26, cz, 0.84, 0.07, 0.84);
    }
    // Pair of low inner brick chimney stacks tucked neatly in the South wing-recess valleys (Morrill_Hall_2008-11-08.JPG)
    for (const cx of [-3.35, 3.35]) {
      const cz = frame.hd - mansardInset * 0.92;
      builder.addLocalBox(brickDark, frame, cx, eaveY + 0.6, cz, 0.66, mansardH - 0.40, 0.66);
      builder.addLocalBox(stoneTrim, frame, cx, mansardTop + 0.20, cz, 0.78, 0.08, 0.78);
    }

    // =========================================================================
    // 5. ICONIC CENTRAL MANSARD PAVILION TOWER & GOTHIC-ARCHED BELL CUPOLA!
    // =========================================================================
    const pavW = 4.72;
    const pavD = 5.10;
    // Anchored above the South center bay yet tall enough that the full pointed-arch belfry & hanging bell
    // stand clear above the North mansard ridge from the Quad (matching 3162493782_.jpg & UNR_Quad.jpg!)
    const pavZ = frame.hd - pavD * 0.52 - 1.25;
    const pavRing = [
      frame.toWorld( pavW * 0.5, pavZ + pavD * 0.5),
      frame.toWorld( pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ + pavD * 0.5),
    ];
    const cupolaBaseY = lidar ? h.eave : mansardTop + 1.45;
    addBatteredMansard(builder, frame, pavRing, eaveY + 0.04, cupolaBaseY, roofMat, trimWood, {
      eaveOverhang: -0.14,
      topInset: 0.72,
      bellcastCurve: 0.20,
      deckMat: trimWood,
    });

    const cupW = pavW - 1.48; // ~3.24m square cupola footprint (reads crisply from 40m on the Quad!)
    // Bracketed collar cornice supporting the square pedestal (clearly visible in Morrill_Hall_2008-11-08.JPG!)
    const collarRing = [
      frame.toWorld( cupW * 0.5, pavZ + cupW * 0.5),
      frame.toWorld( cupW * 0.5, pavZ - cupW * 0.5),
      frame.toWorld(-cupW * 0.5, pavZ - cupW * 0.5),
      frame.toWorld(-cupW * 0.5, pavZ + cupW * 0.5),
    ];
    addMoldedCornice(builder, frame, collarRing, cupolaBaseY + 0.34, trimWood, {
      friezeH: 0.16,
      corniceH: 0.18,
      proj: 0.28,
      brackets: true,
      pairedBrackets: true,
      bracketSpacing: 1.2,
    });

    // Paneled square cream wooden cupola pedestal
    const pedY0 = cupolaBaseY + 0.36;
    const pedH = 1.32;
    builder.addLocalBox(trimWood, frame, 0, pedY0, pavZ, cupW, pedH, cupW);
    // Raised corner pilasters & decorative recessed frame trims on all 4 pedestal sides
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        builder.addLocalBox(trimWood, frame, sx * (cupW * 0.5 - 0.10), pedY0, pavZ + sz * (cupW * 0.5 - 0.10), 0.26, pedH, 0.26);
      }
    }
    builder.addLocalBox(trimWood, frame, 0, pedY0 + pedH, pavZ, cupW + 0.32, 0.18, cupW + 0.32);

    // OPEN 4-SIDED GOTHIC POINTED-ARCH (OGIVE) BELFRY!
    const belfryY0 = pedY0 + pedH + 0.18;
    const capTotalH = 0.98;
    const belfryH = Math.max(3.35, Math.min(4.02, (Math.max(h.top, belfryY0 + 4.4) - belfryY0 - capTotalH - 0.02)));
    const wallThick = 0.28;
    const faceOff = cupW * 0.5 - wallThick * 0.5;
    const gothicPanel = buildGothicArchPanel(cupW, belfryH, wallThick);

    // 4 open pointed-arch faces (South, North, East, West)
    builder.add(trimWood, gothicPanel, { matrix: frame.localMatrix(0, belfryY0, pavZ + faceOff, 0) });
    builder.add(trimWood, gothicPanel, { matrix: frame.localMatrix(0, belfryY0, pavZ - faceOff, Math.PI) });
    builder.add(trimWood, gothicPanel, { matrix: frame.localMatrix( faceOff, belfryY0, pavZ,  Math.PI * 0.5) });
    builder.add(trimWood, gothicPanel, { matrix: frame.localMatrix(-faceOff, belfryY0, pavZ, -Math.PI * 0.5) });
    gothicPanel.dispose();

    // Corner belfry pilasters with molded bases & capitals
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (cupW * 0.5 - 0.08);
        const pz = pavZ + sz * (cupW * 0.5 - 0.08);
        builder.addLocalBox(trimWood, frame, px, belfryY0, pz, 0.30, belfryH, 0.30);
        builder.addLocalBox(trimWood, frame, px, belfryY0 + belfryH - 0.18, pz, 0.38, 0.18, 0.38);
      }
    }

    // AUTHENTIC LATHE-TURNED CAST-BRONZE BELL SUSPENDED INSIDE THE BELFRY!
    const bellTopY = belfryY0 + belfryH * 0.44;
    // Iron suspension yoke beam + A-frame brackets
    builder.addLocalBox(ironMat, frame, 0, bellTopY + 0.16, pavZ, cupW * 0.68, 0.13, 0.15);
    for (const sx of [-0.58, 0.58]) {
      builder.addLocalBox(ironMat, frame, sx, belfryY0 + 0.06, pavZ, 0.10, bellTopY + 0.16 - belfryY0, 0.14);
    }
    // Bell crown & Lathe-turned bronze flaring bell profile (reads unmistakably in silhouette through the Gothic arch!)
    const bellProfile = [
      [0.52, 0.00], // flared sound bow lip
      [0.49, 0.10],
      [0.38, 0.26], // waist curve
      [0.30, 0.50],
      [0.26, 0.68], // shoulder
      [0.15, 0.78], // crown
      [0.07, 0.86],
    ];
    builder.addLocalLathe(bronzeMat, frame, 0, bellTopY - 0.70, pavZ, bellProfile, 20);
    // Iron clapper ball peeking beneath bell lip
    builder.addLocalCyl(ironMat, frame, 0, bellTopY - 0.82, pavZ, 0.045, 0.10, 0.18, 10);

    // Belfry bracketed crown cornice & shallow stepped standing-seam metal cap
    const capY = belfryY0 + belfryH;
    addMoldedCornice(builder, frame, collarRing, capY + 0.42, trimWood, {
      friezeH: 0.18,
      corniceH: 0.24,
      proj: 0.42,
      dentils: true,
      brackets: true,
      pairedBrackets: true,
      bracketSpacing: 1.1,
    });
    const capRing = [
      frame.toWorld( cupW * 0.57, pavZ + cupW * 0.57),
      frame.toWorld( cupW * 0.57, pavZ - cupW * 0.57),
      frame.toWorld(-cupW * 0.57, pavZ - cupW * 0.57),
      frame.toWorld(-cupW * 0.57, pavZ + cupW * 0.57),
    ];
    addBatteredMansard(builder, frame, capRing, capY + 0.42, capY + capTotalH, metalCap, null, {
      eaveOverhang: 0,
      topInset: cupW * 0.34,
      bellcastCurve: 0.05,
      deckMat: metalCap,
    });

    // =========================================================================
    // 6. PEDIMENTED DORMER WINDOWS (MATCHING ALL 4 ELEVATION PHOTOS!)
    // =========================================================================
    const dormerY = eaveY + 0.18;
    const dormerZSouth = frame.hd - mansardInset * 0.62;
    const dormerZNorth = -frame.hd + mansardInset * 0.62;

    // South Left & Right Projecting Wings: 1 WIDE PAIRED round-arched cream pedimented dormer each!
    addPedimentedDormer(builder, frame, -8.18, dormerY, dormerZSouth, 2.95, 2.42, 0, {
      bodyMat: trimWood, trimMat: trimWood, roofMat, glassMat, depth: 2.15, paired: true, arched: true, pedH: 0.82,
    });
    addPedimentedDormer(builder, frame,  8.18, dormerY, dormerZSouth, 2.95, 2.42, 0, {
      bodyMat: trimWood, trimMat: trimWood, roofMat, glassMat, depth: 2.15, paired: true, arched: true, pedH: 0.82,
    });
    // South Central Mansard Tower: 1 TALL SINGLE round-arched pedimented dormer directly below cupola!
    addPedimentedDormer(builder, frame, 0, dormerY, pavZ + pavD * 0.36, 1.62, 2.75, 0, {
      bodyMat: trimWood, trimMat: trimWood, roofMat, glassMat, depth: 2.15, paired: false, arched: true, pedH: 0.76,
    });
    // North Quad Slope: 5 EVENLY SPACED slender tall pedimented dormers (3162493782_.jpg & UNR_Quad.jpg!)
    for (let i = -2; i <= 2; i++) {
      addPedimentedDormer(builder, frame, i * (frame.w * 0.19), dormerY, dormerZNorth, 1.40, 2.48, Math.PI, {
        bodyMat: trimWood, trimMat: trimWood, roofMat, glassMat, depth: 2.15, paired: false, arched: false, pedH: 0.70,
      });
    }
    // East & West Side Slopes: 3 EVENLY SPACED single pedimented dormers each (3161659909_.jpg!)
    for (const side of [-1, 1]) {
      const dx = side * (frame.hw - mansardInset * 0.62);
      const rot = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      for (const fz of [-0.56, 0, 0.56]) {
        addPedimentedDormer(builder, frame, dx, dormerY, fz * frame.hd, 1.48, 2.28, rot, {
          bodyMat: trimWood, trimMat: trimWood, roofMat, glassMat, depth: 2.15, paired: false, arched: false, pedH: 0.66,
        });
      }
    }

    // =========================================================================
    // 7. SOUTH FRONT VICTORIAN PORCH, PAIRED COLUMNS, SCROLL BRACKETS & STEPS
    //    (Matches Morrill_Hall_2008-11-08.JPG!)
    // =========================================================================
    const porchW = 6.82; // Exact recessed H-notch width between projecting wings
    const porchD = 2.65;
    const porchZ = 7.65 + porchD * 0.5; // flush against recessed center wall at z = 7.65
    const porchFrontZ = porchZ + porchD * 0.5;

    // Raised dark-brick porch plinth & molded stone floor deck
    builder.addLocalBox(brickDark, frame, 0, foundationY, porchZ, porchW, porchFloorY - foundationY, porchD);
    builder.addLocalBox(stoneTrim, frame, 0, porchFloorY - 0.14, porchZ, porchW + 0.18, 0.16, porchD + 0.18);

    // 4 freestanding slender chamfered cream columns in iconic PAIRS flanking center stairs + 2 end pilasters
    const sPostXs = [-3.30, -2.35, -1.32, 1.32, 2.35, 3.30];
    for (let pi = 0; pi < sPostXs.length; pi++) {
      const px = sPostXs[pi];
      const isEnd = pi === 0 || pi === sPostXs.length - 1;
      const pz = porchFrontZ - 0.22;
      // Molded pedestal base + slender chamfered shaft + necking ring + capital block
      builder.addLocalBox(trimWood, frame, px, porchFloorY, pz, 0.30, 0.68, 0.30);
      builder.addLocalBox(trimWood, frame, px, porchFloorY + 0.68, pz, 0.20, postH - 0.90, 0.20);
      builder.addLocalBox(trimWood, frame, px, porchRoofY - 0.22, pz, 0.28, 0.22, 0.28);
      builder.addBaseContactAO(frame, px, porchFloorY, pz, 0.30, 0.30, 0.34, 0.46);
      // Paired curved Victorian scroll spandrel brackets springing left & right at column head!
      if (!isEnd) {
        addScrollBracket(builder, frame, px - 0.10, porchRoofY - 0.72, pz, 0.08, 0.68, 0.42, trimWood, -Math.PI * 0.5);
        addScrollBracket(builder, frame, px + 0.10, porchRoofY - 0.72, pz, 0.08, 0.68, 0.42, trimWood,  Math.PI * 0.5);
      } else {
        const dir = pi === 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        addScrollBracket(builder, frame, px + (pi === 0 ? 0.10 : -0.10), porchRoofY - 0.72, pz, 0.08, 0.68, 0.42, trimWood, dir);
      }
    }

    // Molded porch entablature + upper 2nd-floor Victorian balustraded balcony!
    builder.addLocalBox(trimWood, frame, 0, porchRoofY, porchZ, porchW + 0.16, 0.34, porchD + 0.16);
    builder.addLocalBox(trimWood, frame, 0, porchRoofY + 0.32, porchZ, porchW + 0.34, 0.14, porchD + 0.32);
    addBalustrade(builder, frame, 0, porchRoofY + 0.46, porchFrontZ - 0.08, porchW, trimWood, {
      height: 0.96,
      newelFracs: [-0.48, -0.34, -0.19, 0.19, 0.34, 0.48],
      picketSpacing: 0.22,
    });
    // Lower porch railings on the left & right flanking bays (open center for front stairs!)
    addBalustrade(builder, frame, -2.35, porchFloorY + 0.02, porchFrontZ - 0.18, 1.90, trimWood, { height: 0.86, picketSpacing: 0.20 });
    addBalustrade(builder, frame,  2.35, porchFloorY + 0.02, porchFrontZ - 0.18, 1.90, trimWood, { height: 0.86, picketSpacing: 0.20 });

    // Concrete front steps descending from the center bay with stone cheek walls, handrails & twin porch pedestal lamps!
    const [sx, sz] = frame.toWorld(0, porchFrontZ + 2.2);
    const stairGround = groundY(ctx, sx, sz, h.base);
    addLocalStairs(builder, frame, 0, stairGround - 0.04, porchFloorY, porchFrontZ + 0.06, 2.55, 2.15, 6, stoneTrim, 1, ctx, {
      withCollider: true,
      cheekMat: stoneTrim,
      handrails: true,
    });
    // Twin historic bronze pedestal lamps flanking the top of Morrill's South porch steps (Morrill_Hall_2008-11-08.JPG!)
    for (const s of [-1, 1]) {
      const lx = s * 1.48;
      const lz = porchFrontZ + 0.30;
      const ly0 = porchFloorY + 0.14;
      builder.addLocalCyl(ironMat, frame, lx, ly0, lz, 0.045, 0.085, 0.96, 8);
      const gl = new THREE.SphereGeometry(0.15, 10, 8);
      gl.scale(1, 1.15, 1);
      builder.add('lamp_globe', gl, { matrix: frame.localMatrix(lx, ly0 + 1.06, lz, 0) });
      gl.dispose();
      const [lwx, lwz] = frame.toWorld(lx, lz);
      builder.recordLamp(lwx, ly0 + 1.06, lwz);
    }
    addLocalColliderBox(ctx, frame, 0, foundationY, porchZ, porchW, porchD, porchFloorY);

    // =========================================================================
    // 8. NORTH QUAD FULL-WIDTH 7-BAY COLONNADED VERANDA (w1424892094, 3162493782_.jpg!)
    //    Includes signature 2x4 brick basement vent louver grids & curved brackets!
    // =========================================================================
    const verW = 24.4;
    const verD = 3.72;
    const verX = 0.25;
    const verZ = -frame.hd - verD * 0.5;
    const verFrontZ = -frame.hd - verD;

    // Dark-brick veranda foundation plinth & interior dark backing for the recessed vent grids
    builder.addLocalBox(brickDark, frame, verX, foundationY, verZ + 0.14, verW - 0.06, porchFloorY - foundationY - 0.10, verD - 0.28);
    // Pierced North front foundation wall with authentic 2x4 recessed dark square ventilation grids!
    const ventOpenings = [];
    // 4 flanking bay clusters of 2 rows x 4 cols of square vents, leaving center bay solid for cellar double doors!
    const ventGroupFracs = [0.10, 0.28, 0.72, 0.90];
    for (const gf of ventGroupFracs) {
      const gx = verW * gf;
      for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 2; row++) {
          const u = gx + (col - 1.5) * 0.56;
          const vy = h.base + 0.34 + row * 0.54;
          ventOpenings.push({
            u, y: vy, w: 0.34, h: 0.34,
            arch: 'rect', sill: false, frameMat: ironMat, glassMat: 'interior_dark', panesX: 1, panesY: 1,
          });
        }
      }
    }
    // Note: North face tangent goes from +X to -X so outward normal points -Z (North)!
    addPiercedWall(
      builder, frame,
      verX + verW * 0.5, verFrontZ,
      verX - verW * 0.5, verFrontZ,
      foundationY, porchFloorY - 0.10,
      brickDark, ventOpenings, { depth: 0.22, includeBacking: true }
    );
    // Centered recessed pale-painted double cellar doors under North veranda (3162493782_.jpg)
    builder.addLocalBox(trimWood, frame, verX, h.base + 0.04, verFrontZ - 0.03, 1.72, 1.38, 0.10);
    builder.addLocalBox(ironMat, frame, verX, h.base + 0.04, verFrontZ - 0.06, 0.05, 1.38, 0.08);

    // Molded veranda floor deck
    builder.addLocalBox(stoneTrim, frame, verX, porchFloorY - 0.14, verZ, verW + 0.22, 0.16, verD + 0.22);

    // 8 slender cream columns (7 bays: 5 wide main bays + 2 narrower end bays, matching 3162493782_.jpg!)
    const nBayFracs = [-0.485, -0.375, -0.225, -0.075, 0.075, 0.225, 0.375, 0.485];
    const nColZ = verFrontZ + 0.24;
    for (let ci = 0; ci < nBayFracs.length; ci++) {
      const cx = verX + nBayFracs[ci] * verW;
      builder.addLocalBox(trimWood, frame, cx, porchFloorY, nColZ, 0.30, 0.68, 0.30);
      builder.addLocalBox(trimWood, frame, cx, porchFloorY + 0.68, nColZ, 0.20, postH - 0.90, 0.20);
      builder.addLocalBox(trimWood, frame, cx, porchRoofY - 0.22, nColZ, 0.28, 0.22, 0.28);
      builder.addBaseContactAO(frame, cx, porchFloorY, nColZ, 0.30, 0.30, 0.34, 0.46);
      if (ci > 0) {
        addScrollBracket(builder, frame, cx - 0.10, porchRoofY - 0.72, nColZ, 0.08, 0.68, 0.44, trimWood, -Math.PI * 0.5);
      }
      if (ci < nBayFracs.length - 1) {
        addScrollBracket(builder, frame, cx + 0.10, porchRoofY - 0.72, nColZ, 0.08, 0.68, 0.44, trimWood,  Math.PI * 0.5);
      }
    }
    // End return scroll brackets & side balusters on West & East ends of North veranda (3161659909_.jpg!)
    for (const side of [-1, 1]) {
      const ex = verX + side * (verW * 0.485);
      addScrollBracket(builder, frame, ex, porchRoofY - 0.72, nColZ + 0.10, 0.08, 0.68, 0.44, trimWood, 0);
      addBalustrade(builder, frame, ex, porchRoofY + 0.46, verZ, verD - 0.3, trimWood, { height: 0.96, localRotY: Math.PI * 0.5, picketSpacing: 0.22 });
      addBalustrade(builder, frame, ex, porchFloorY + 0.02, verZ + 0.45, verD - 1.3, trimWood, { height: 0.86, localRotY: Math.PI * 0.5, picketSpacing: 0.20 });
    }

    // Full-width North lower veranda balustrade + molded porch roof entablature + upper 2nd-floor balustrade!
    addBalustrade(builder, frame, verX, porchFloorY + 0.02, nColZ, verW - 0.4, trimWood, {
      height: 0.88, localRotY: Math.PI, newelFracs: nBayFracs, picketSpacing: 0.22,
    });
    // Twin historic bronze globe lamps standing along the North veranda front (3162493782_.jpg!)
    for (const s of [-1, 1]) {
      const lx = verX + s * (verW * 0.43);
      const lz = verFrontZ - 0.35;
      const [lwx, lwz] = frame.toWorld(lx, lz);
      const lgy = groundY(ctx, lwx, lwz, h.base);
      builder.addLocalCyl(ironMat, frame, lx, lgy, lz, 0.055, 0.11, 2.85, 8);
      const gl = new THREE.SphereGeometry(0.18, 10, 8);
      gl.scale(1, 1.15, 1);
      builder.add('lamp_globe', gl, { matrix: frame.localMatrix(lx, lgy + 2.98, lz, 0) });
      gl.dispose();
      builder.recordLamp(lwx, lgy + 2.98, lwz);
    }
    builder.addLocalBox(trimWood, frame, verX, porchRoofY, verZ, verW + 0.18, 0.34, verD + 0.18);
    builder.addLocalBox(trimWood, frame, verX, porchRoofY + 0.32, verZ, verW + 0.38, 0.14, verD + 0.34);
    addBalustrade(builder, frame, verX, porchRoofY + 0.46, verFrontZ + 0.12, verW, trimWood, {
      height: 0.96, localRotY: Math.PI, newelFracs: nBayFracs, picketSpacing: 0.22,
    });
    // Veranda deck collider (walkable platform)
    addLocalColliderBox(ctx, frame, verX, foundationY, verZ, verW, verD, porchFloorY);
    // Ground-contact shadow along the North veranda brick plinth & dark soffit underside of veranda balcony roof!
    builder.addWallAOStrip(frame, verX + verW * 0.5, verFrontZ, verX - verW * 0.5, verFrontZ, h.base - 0.05, h.base + 0.72, [0.02, 0.02, 0.025, 0.54], [0.02, 0.02, 0.025, 0.0], 0.016);
    builder.addWallAOStrip(frame, verX + verW * 0.5, verFrontZ, verX - verW * 0.5, verFrontZ, porchFloorY - 0.55, porchFloorY - 0.14, [0.02, 0.02, 0.025, 0.0], [0.02, 0.02, 0.025, 0.50], 0.018);
    // Darkened porch ceiling soffit visible under the North veranda beams from the Quad!
    builder.addLocalAOQuad(
      frame,
      [verX - verW * 0.49, porchRoofY - 0.015, verFrontZ + 0.10],
      [verX + verW * 0.49, porchRoofY - 0.015, verFrontZ + 0.10],
      [verX + verW * 0.49, porchRoofY - 0.015, -frame.hd - 0.04],
      [verX - verW * 0.49, porchRoofY - 0.015, -frame.hd - 0.04],
      [0.015, 0.018, 0.024, 0.44], [0.015, 0.018, 0.024, 0.44],
      [0.015, 0.018, 0.024, 0.66], [0.015, 0.018, 0.024, 0.66]
    );
    // Contact shadow along base of the 2nd-floor upper balustrade + bell cupola collar base
    builder.addWallAOStrip(frame, verX + verW * 0.5, verFrontZ + 0.12, verX - verW * 0.5, verFrontZ + 0.12, porchRoofY + 0.45, porchRoofY + 0.85, [0.02, 0.02, 0.024, 0.42], [0.02, 0.02, 0.024, 0.0], 0.12);
    builder.addFootprintAOStrip(frame, collarRing, pedY0, pedY0 + 0.45, [0.02, 0.02, 0.025, 0.46], [0.02, 0.02, 0.025, 0.0], 0.016);

    return builder.build();
  },
};
