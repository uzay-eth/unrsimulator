import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildTaperedShell,
  buildingHeights,
  stampEdgeWindows,
  addLocalStairs,
  addLocalColliderBox,
  addCampusLamp,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

export const PENNINGTON_SAC = {
  id: 'pennington-sac',
  name: 'William N. Pennington Student Achievement Center',
  // Replace both main L-wing w404106339 AND its tucked central atrium wing w1430715275 so no grey prism blocks the atrium!
  replaces: ['w404106339', 'w1430715275'],
  keepCollider: true,
  find: { name: 'Pennington Student Achievement Center', aliases: ['William N Pennington', 'PSAC'] },
  photo: 'https://www.unr.edu/global/images/around-campus/PSAC_spring.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const eastEdges = frame.edges
      .filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 6.0)
      .map(e => {
        const la = frame.toLocal(e.a[0], e.a[1]);
        const lb = frame.toLocal(e.b[0], e.b[1]);
        return { minX: Math.min(la[0], lb[0]), maxX: Math.max(la[0], lb[0]), lz: (la[1] + lb[1]) * 0.5 };
      })
      .sort((a, c) => c.lz - a.lz);
    const primaryEast = eastEdges[0] || { minX: -frame.hw, maxX: frame.hw, lz: frame.hd };
    const peSpan = primaryEast.maxX - primaryEast.minX;
    const atriumW = Math.min(18, peSpan * 0.36);
    const atriumX = primaryEast.minX + atriumW * 0.5 + 1.5;
    // Open East campus plaza in front of amphitheater steps (~peZ + 7.8), facing WNW at the 2-column canopy!
    const [x, z] = frame.toWorld(atriumX, primaryEast.lz + 16.0);
    const [tx, tz] = frame.toWorld(atriumX, primaryEast.lz);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'pennington-sac');
    const pal = builder.pal;
    // Verified against PSAC_spring.jpg + real w404106339 L/U courtyard notch:
    // Front (+zLocal) = East-Southeast (+0.98, -0.21) facing central campus;
    // Right (+xLocal) = North wing (projects forward), Left (-xLocal) = South wing (recessed courtyard!).
    const frame = analyzeFootprint(b.fp, [0.98, -0.21]);
    const h = buildingHeights(b, { wallH: 17.0, roofH: 3.4 });

    const brickHex = mixHex(pal.brick, 0x914433, 0.26);
    const metalPewterHex = 0x747b82;                          // clean architectural pewter-grey fascia & canopy (PSAC_spring.jpg!)
    const metalSilverHex = 0xbac1c8;                          // crisp silver aluminum spandrel frames & columns
    const concreteHex = mixHex(pal.concrete, pal.trim, 0.50); // pale concrete amphitheater social steps
    const stoneCopingHex = pal.trim;
    const glassHex = mixHex(pal.glass, 0x5c89a8, 0.35);       // luminous sky-reflective curtain wall glazing

    // Identify real East-Southeast front edges on w404106339!
    // On w404106339: North wing front edge (~46.6m) sits near lz = +frame.hd,
    // while South recessed courtyard edge (~25.9m) sits recessed further back around lz = 0..+5!
    const eastEdges = frame.edges
      .filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 6.0)
      .map(e => {
        const la = frame.toLocal(e.a[0], e.a[1]);
        const lb = frame.toLocal(e.b[0], e.b[1]);
        return {
          edge: e,
          minX: Math.min(la[0], lb[0]),
          maxX: Math.max(la[0], lb[0]),
          midX: (la[0] + lb[0]) * 0.5,
          lz: (la[1] + lb[1]) * 0.5,
        };
      })
      .sort((a, c) => c.lz - a.lz);

    const primaryEast = eastEdges[0] || { edge: null, minX: -frame.hw, maxX: frame.hw, midX: 0, lz: frame.hd };
    const recessedEast = eastEdges.length > 1 ? eastEdges[1] : null;

    // Sample actual campus ground height along the East entrance plaza so steps & canopy sit flush on terrain!
    const [entWx, entWz] = frame.toWorld(primaryEast.midX, primaryEast.lz + 3.0);
    const plazaY = Math.max(h.base, groundY(ctx, entWx, entWz, h.base));
    const eaveY = h.eave;
    const visH = Math.max(13.0, eaveY - plazaY);
    const mainRoofY = eaveY;
    const f1H = visH * 0.34;
    const f2H = visH * 0.33;

    // 1. REAL 20-VERTEX OSM FOOTPRINT EXTRUSION (exact L/U courtyard massing of w404106339!)
    const plinthGeom = extrudeFootprint(frame.ring, h.foundationY, plazaY + 1.2, b.holes, -0.10);
    builder.add('matte', plinthGeom, tintHex(concreteHex, 0.90));
    plinthGeom?.dispose();

    const bodyGeom = extrudeFootprint(frame.ring, plazaY + 1.2, mainRoofY - 0.65, b.holes, 0);
    builder.add('matte', bodyGeom, brickHex, { grad: { y0: plazaY, y1: mainRoofY, lo: 0.92, hi: 1.04 } });
    bodyGeom?.dispose();

    // Sleek overhanging architectural pewter-metal roof fascia + recessed dark gravel roof well
    const fasciaGeom = extrudeFootprint(frame.ring, mainRoofY - 0.65, mainRoofY + 0.18, b.holes, -0.65);
    builder.add('metal', fasciaGeom, metalPewterHex);
    fasciaGeom?.dispose();

    const roofWell = extrudeFootprint(frame.ring, mainRoofY + 0.05, mainRoofY + 0.22, b.holes, 0.9);
    builder.add('matte', roofWell, pal.roofFlat);
    roofWell?.dispose();

    // 2. HERO EAST-SOUTHEAST MAIN ELEVATION FLUSH ON REAL WALLS (PSAC_spring.jpg!)
    // Split the primary front facade cleanly into:
    //   - North/Right Glazed Wing (+x half of primaryEast) topped with standing-seam metal hipped roof
    //   - Central Recessed Atrium + 2-Column Flat Pewter Cantilevered Canopy!
    //   - South/Left Corner-Glazed Wing flushed to the REAL recessed wall edge (ZERO floating glass!)
    const peSpan = primaryEast.maxX - primaryEast.minX;
    const peZ = primaryEast.lz;

    // 2a. Right Wing (North end of primaryEast): Standing-Seam Metal Hipped Roof + Tall Gridded Glass Curtain Wall!
    const rWingW = Math.min(20, peSpan * 0.44);
    const rWingX = primaryEast.maxX - rWingW * 0.5 - 1.2;
    const rRoofD = Math.min(24, frame.d * 0.48);
    const rRoofZ = peZ - rRoofD * 0.5;
    const rRoofRing = [
      frame.toWorld(rWingX + rWingW * 0.52, peZ + 0.4),
      frame.toWorld(rWingX + rWingW * 0.52, rRoofZ - rRoofD * 0.5),
      frame.toWorld(rWingX - rWingW * 0.52, rRoofZ - rRoofD * 0.5),
      frame.toWorld(rWingX - rWingW * 0.52, peZ + 0.4),
    ];
    const hipGeom = buildTaperedShell(rRoofRing, mainRoofY + 0.18, mainRoofY + 3.4, 0, Math.min(4.2, rWingW * 0.24), true);
    builder.add('metal', hipGeom, metalPewterHex);
    hipGeom?.dispose();

    // Tall modern curtain wall + crisp silver metal spandrels on Right Wing front
    const rGlassW = rWingW * 0.74;
    builder.addLocalBox('glass', frame, rWingX, plazaY + 1.1, peZ + 0.10, rGlassW, visH - 3.2, 0.22, glassHex);
    builder.addLocalBox('metal', frame, rWingX, plazaY + f1H + 0.4, peZ + 0.18, rGlassW + 0.5, 0.72, 0.34, metalSilverHex);
    builder.addLocalBox('metal', frame, rWingX, plazaY + f1H + f2H + 0.3, peZ + 0.18, rGlassW + 0.5, 0.85, 0.34, metalSilverHex);
    for (let i = -2; i <= 2; i++) {
      builder.addLocalBox('metal', frame, rWingX + i * (rGlassW * 0.22), plazaY + 1.1, peZ + 0.20, 0.11, visH - 3.2, 0.18, metalSilverHex);
    }

    // 2b. Central Entrance Atrium & Iconic 2-Column Flat Cantilevered Canopy (PSAC_spring.jpg center!)
    const atriumW = Math.min(18, peSpan * 0.36);
    const atriumX = primaryEast.minX + atriumW * 0.5 + 1.5;
    const canopyY = plazaY + visH * 0.56;
    const canopyD = 7.4;
    const canopyZ = peZ + canopyD * 0.46;

    // Double-height entrance atrium glazing behind the canopy
    builder.addLocalBox('glass', frame, atriumX, plazaY + 0.4, peZ + 0.08, atriumW * 0.86, visH * 0.72, 0.24, glassHex);
    for (let i = -2; i <= 2; i++) {
      builder.addLocalBox('metal', frame, atriumX + i * (atriumW * 0.18), plazaY + 0.4, peZ + 0.18, 0.12, visH * 0.72, 0.18, metalPewterHex);
    }
    // Bold flat pewter cantilevered entry canopy + two signature tall cylindrical silver columns!
    builder.addLocalBox('metal', frame, atriumX, canopyY, canopyZ, atriumW + 2.4, 0.78, canopyD, metalPewterHex);
    builder.addLocalBox('metal', frame, atriumX, canopyY - 0.08, canopyZ + canopyD * 0.5, atriumW + 2.5, 0.14, 0.18, metalSilverHex);
    for (const sx of [-atriumW * 0.26, atriumW * 0.26]) {
      builder.addLocalCyl('metal', frame, atriumX + sx, plazaY - 0.6, canopyZ + canopyD * 0.36, 0.36, 0.38, (canopyY - plazaY) + 0.65, 12, metalSilverHex);
    }

    // 2c. Left (South) Wing FLUSH on its REAL recessed OSM edge (ZERO floating geometry!)
    if (recessedEast) {
      const lwSpan = recessedEast.maxX - recessedEast.minX;
      const lwX = recessedEast.midX;
      const lwZ = recessedEast.lz;
      const [lwWx, lwWz] = frame.toWorld(lwX, lwZ + 2.0);
      const lwGnd = Math.max(h.base, groundY(ctx, lwWx, lwWz, plazaY));
      const lwGlassW = Math.min(18, lwSpan * 0.76);
      const lwGlassH = Math.max(7.5, mainRoofY - lwGnd - 2.6);
      // Stacked twin-story corner glass bays with bold silver projecting spandrels & cantilevered roof eave!
      builder.addLocalBox('glass', frame, lwX, lwGnd + 1.4, lwZ + 0.10, lwGlassW, lwGlassH, 0.24, glassHex);
      builder.addLocalBox('metal', frame, lwX, lwGnd + 1.2, lwZ + 0.20, lwGlassW + 0.8, 0.65, 0.45, metalSilverHex);
      builder.addLocalBox('metal', frame, lwX, lwGnd + 1.2 + lwGlassH * 0.50, lwZ + 0.20, lwGlassW + 0.8, 0.72, 0.45, metalSilverHex);
      builder.addLocalBox('metal', frame, lwX, mainRoofY - 0.58, lwZ + 0.85, lwGlassW + 1.6, 0.52, 2.2, metalSilverHex);
      for (let i = -3; i <= 3; i++) {
        builder.addLocalBox('metal', frame, lwX + i * (lwGlassW * 0.15), lwGnd + 1.4, lwZ + 0.20, 0.10, lwGlassH, 0.18, metalSilverHex);
      }
    }

    // 3. RAISED 3.5-STORY GLAZED STAIR LANTERN TOWER (PSAC_spring.jpg center-left!)
    const lanternW = 10.2;
    const lanternD = 9.5;
    const lanternX = primaryEast.minX + 3.5;
    const lanternZ = peZ - lanternD * 0.55;
    const lanternTop = mainRoofY + 3.9;
    builder.addLocalBox('matte', frame, lanternX, mainRoofY - 0.4, lanternZ, lanternW, 4.3, lanternD, brickHex);
    builder.addLocalBox('glass', frame, lanternX, mainRoofY + 0.55, lanternZ + lanternD * 0.5 + 0.08, lanternW * 0.82, 2.6, 0.18, glassHex);
    builder.addLocalBox('glass', frame, lanternX - lanternW * 0.5 - 0.08, mainRoofY + 0.55, lanternZ, 0.18, 2.6, lanternD * 0.82, glassHex);
    builder.addLocalBox('metal', frame, lanternX, lanternTop, lanternZ, lanternW + 2.4, 0.46, lanternD + 2.4, metalPewterHex);

    // 4. WIDE TERRACED PALE-CONCRETE AMPHITHEATER SOCIAL STEPS & BRICK PLANTERS (PSAC_spring.jpg foreground!)
    const stairW = Math.min(peSpan * 0.94, 46);
    const stairZ = peZ + 2.6;
    const [sx, sz] = frame.toWorld(primaryEast.midX, stairZ + 4.8);
    const lawnY = Math.min(plazaY - 0.8, groundY(ctx, sx, sz, plazaY - 1.5));
    const terraceTopY = plazaY + 1.15;

    addLocalStairs(builder, frame, primaryEast.midX, lawnY - 0.3, terraceTopY, stairZ, stairW, 5.2, 5, concreteHex, 1, ctx, true);

    for (const frac of [-0.36, -0.08, 0.20, 0.44]) {
      const px = primaryEast.midX + frac * stairW;
      const pz = stairZ + 3.2;
      builder.addLocalBox('matte', frame, px, lawnY - 0.3, pz, 3.8, (terraceTopY - lawnY) * 0.72 + 0.72, 2.7, brickHex);
      builder.addLocalBox('matte', frame, px, lawnY + (terraceTopY - lawnY) * 0.72 + 0.40, pz, 4.1, 0.22, 3.0, stoneCopingHex);
      addLocalColliderBox(ctx, frame, px, lawnY, pz, 3.9, 2.8, terraceTopY + 0.5);
    }

    // Twin classic UNR black globe lampposts flanking the central entrance stairs (PSAC_spring.jpg!)
    for (const lx of [atriumX - atriumW * 0.36, atriumX + atriumW * 0.36]) {
      const [wx, wz] = frame.toWorld(lx, stairZ + 5.8);
      addCampusLamp(builder, wx, groundY(ctx, wx, wz, lawnY), wz, 4.5);
    }

    // 5. Stamp crisp contemporary windows across ALL other exterior walls (West/North/South)
    const winFloors = [plazaY + 2.0, plazaY + f1H + 1.6, plazaY + f1H + f2H + 1.2].filter(y => y < mainRoofY - 2.4);
    for (const edge of frame.edges) {
      if ((primaryEast.edge && edge === primaryEast.edge) || (recessedEast && edge === recessedEast.edge)) continue;
      if (edge.len < 4.2) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: winFloors,
        winH: Math.min(2.8, f2H * 0.64),
        winW: 2.5,
        spacing: 5.0,
        margin: 2.2,
        glassHex,
        frameHex: metalSilverHex,
        sillHex: metalPewterHex,
        mullionV: 2,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};
