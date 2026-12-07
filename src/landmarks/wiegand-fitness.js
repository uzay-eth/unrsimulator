import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildingHeights,
  stampEdgeWindows,
  addLocalStairs,
  addLocalColliderBox,
  addCampusLamp,
  computeEntrance,
  resolveBuilding,
  groundY,
  mixHex,
} from './lib.js';

export const WIEGAND_FITNESS = {
  id: 'wiegand-fitness',
  name: 'E. L. Wiegand Fitness Center',
  replaces: ['w499407239'],
  keepCollider: true,
  find: { name: 'E. L. Wiegand Fitness Center', aliases: ['Wiegand Fitness', 'Fitness Center'] },
  photo: 'https://www.unr.edu/global/images/around-campus/elwiegand-fitness-center.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.77, -0.64]);
    const frontEdges = frame.edges
      .filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.42 && e.len > 3.5);
    const centerEdge = frontEdges.reduce((best, e) => {
      if (!best) return e;
      return Math.abs(frame.toLocal(e.mx, e.mz)[0]) < Math.abs(frame.toLocal(best.mx, best.mz)[0]) ? e : best;
    }, null);
    if (centerEdge) {
      // Open NE campus plaza clear of terraced entry stairs (~8.5 m), facing SW at the curved glass entrance & white canopy!
      const x = centerEdge.mx + centerEdge.nx * 14.5;
      const z = centerEdge.mz + centerEdge.nz * 14.5;
      return computeEntrance(ctx, x, z, centerEdge.mx, centerEdge.mz);
    }
    const [x, z] = frame.toWorld(0, frame.hd + 14.0);
    const [tx, tz] = frame.toWorld(0, frame.hd);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'wiegand-fitness');
    const pal = builder.pal;
    // Verified against elwiegand-fitness-center.jpg + real w499407239 footprint:
    // Curved main campus entrance facade faces NORTHEAST (+0.77, -0.64) toward Student Union & Knowledge Center!
    const frame = analyzeFootprint(b.fp, [0.77, -0.64]);
    const h = buildingHeights(b, { wallH: 24.5, roofH: 1.5 });

    const brickHex = mixHex(pal.brick, 0x9b4534, 0.25);
    const stoneTrimHex = pal.concreteWarm;
    const canopyWhiteHex = 0xf0f3f6;                         // crisp bright white/silver canopies (wiegand_2.jpg!)
    const metalPanelHex = 0xc5ccd4;                          // bright silver aluminum mullions & composite accents
    const concreteHex = mixHex(pal.concrete, pal.trim, 0.35);
    const glassBlueHex = mixHex(pal.glass, 0x3b7ab0, 0.45);  // iconic bright blue-tinted fitness curtain wall (wiegand_1.jpg!)

    // Collect exterior edges along the curved Northeast main entrance facade
    const frontEdges = frame.edges
      .filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.42 && e.len > 3.5)
      .sort((a, c) => frame.toLocal(a.mx, a.mz)[0] - frame.toLocal(c.mx, c.mz)[0]);

    const centerEdge = frontEdges.reduce((best, e) => {
      if (!best) return e;
      return Math.abs(frame.toLocal(e.mx, e.mz)[0]) < Math.abs(frame.toLocal(best.mx, best.mz)[0]) ? e : best;
    }, null);

    // Sample ACTUAL campus plaza ground level right in front of the Northeast main entrance!
    // (The Reno hillside slopes ~4.5m up from Virginia St on the SW to the main entrance plaza on the NE!)
    let plazaY = h.base;
    if (centerEdge) {
      const gx = centerEdge.mx + centerEdge.nx * 3.5;
      const gz = centerEdge.mz + centerEdge.nz * 3.5;
      plazaY = Math.max(h.base, groundY(ctx, gx, gz, h.base));
    }
    const roofY = h.eave;
    const canopyY = plazaY + 4.35; // Crisp 1-story pedestrian clearance ABOVE the real Northeast plaza ground!
    const upperWinY0 = canopyY + 1.35;
    const upperWinH = Math.max(7.2, roofY - upperWinY0 - 1.9);

    // 1. REAL 29-VERTEX OSM FOOTPRINT EXTRUSION (exact curved campus facade!)
    const plinthGeom = extrudeFootprint(frame.ring, h.foundationY, plazaY + 1.0, b.holes, -0.10);
    builder.add('matte', plinthGeom, stoneTrimHex);
    plinthGeom?.dispose();

    const bodyGeom = extrudeFootprint(frame.ring, plazaY + 1.0, roofY - 0.72, b.holes, 0);
    builder.add('matte', bodyGeom, brickHex, { grad: { y0: plazaY, y1: roofY, lo: 0.92, hi: 1.04 } });
    bodyGeom?.dispose();

    // Stone belt course & crisp roof parapet coping + clean recessed dark roof deck
    const beltGeom = extrudeFootprint(frame.ring, canopyY - 0.25, canopyY + 0.18, b.holes, -0.16);
    builder.add('matte', beltGeom, stoneTrimHex);
    beltGeom?.dispose();

    const copingGeom = extrudeFootprint(frame.ring, roofY - 0.72, roofY + 0.28, b.holes, -0.22);
    builder.add('matte', copingGeom, stoneTrimHex);
    copingGeom?.dispose();

    const roofDeck = extrudeFootprint(frame.ring, roofY + 0.05, roofY + 0.22, [], 1.2);
    builder.add('matte', roofDeck, pal.roofFlat);
    roofDeck?.dispose();

    // Clean simple rooftop mechanical enclosure (box inside core — NEVER offsetRing with huge inset on concave footprint!)
    builder.addLocalBox('metal', frame, 0, roofY + 0.22, -frame.hd * 0.12, frame.w * 0.34, 1.9, frame.d * 0.28, metalPanelHex);

    // 2. HERO CURVED NORTHEAST ENTRANCE FACADE (matching wiegand_1.jpg & wiegand_2.jpg!)
    for (const edge of frontEdges) {
      // Continuous crisp white/silver cantilevered horizontal canopy projecting ~3.4m out from the curved facade
      const cx = edge.mx + edge.nx * 1.75;
      const cz = edge.mz + edge.nz * 1.75;
      builder.addBox('metal', cx, canopyY, cz, edge.len + 0.4, 0.56, 3.5, canopyWhiteHex, edge.rotY);

      // Slender round silver columns along the outer lip reaching cleanly down to local ground
      const colCount = Math.max(1, Math.round(edge.len / 6.5));
      for (let i = 0; i < colCount; i++) {
        const u = -edge.len * 0.5 + ((i + 0.5) / colCount) * edge.len;
        const px = edge.mx + edge.tx * u + edge.nx * 3.05;
        const pz = edge.mz + edge.tz * u + edge.nz * 3.05;
        const gy = groundY(ctx, px, pz, plazaY);
        builder.addWorldCyl('metal', px, gy - 0.3, pz, 0.22, 0.22, Math.max(1.2, (canopyY - gy) + 0.35), 10, metalPanelHex);
      }

      // Ground-floor glass storefront bays underneath the canopy
      stampEdgeWindows(builder, edge, {
        yFloors: [plazaY + 0.6],
        winH: Math.max(2.6, canopyY - plazaY - 0.9),
        winW: 2.8,
        spacing: 4.5,
        margin: 1.5,
        glassHex: glassBlueHex,
        frameHex: metalPanelHex,
        mullionV: 1,
        mullionH: 1,
        outOffset: 0.08,
      });

      // SIGNATURE RHYTHMIC DOUBLE-HEIGHT PAIRED BLUE-GLASS BAYS ABOVE THE CANOPY!
      const bayCount = Math.max(1, Math.floor((edge.len - 2.0) / 6.4));
      const bayStep = (edge.len - 2.0) / bayCount;
      for (let i = 0; i < bayCount; i++) {
        const u = -edge.len * 0.5 + 1.0 + (i + 0.5) * bayStep;
        const bx = edge.mx + edge.tx * u + edge.nx * 0.10;
        const bz = edge.mz + edge.tz * u + edge.nz * 0.10;
        const bayW = Math.min(4.6, bayStep * 0.68);
        builder.addBox('glass', bx, upperWinY0, bz, bayW, upperWinH, 0.18, glassBlueHex, edge.rotY);
        for (const mu of [-bayW * 0.5, 0, bayW * 0.5]) {
          builder.addBox('metal', bx + edge.tx * mu + edge.nx * 0.08, upperWinY0, bz + edge.tz * mu + edge.nz * 0.08, 0.18, upperWinH, 0.24, metalPanelHex, edge.rotY);
        }
        for (let t = 1; t <= 4; t++) {
          const ty = upperWinY0 + (upperWinH * t) / 5;
          builder.addBox('metal', bx + edge.nx * 0.06, ty, bz + edge.nz * 0.06, bayW, 0.12, 0.20, metalPanelHex, edge.rotY);
        }
        builder.addBox('matte', bx + edge.nx * 0.10, upperWinY0 - 0.18, bz + edge.nz * 0.10, bayW + 0.35, 0.20, 0.26, stoneTrimHex, edge.rotY);
        builder.addBox('matte', bx + edge.nx * 0.10, upperWinY0 + upperWinH, bz + edge.nz * 0.10, bayW + 0.35, 0.22, 0.26, stoneTrimHex, edge.rotY);
      }
    }

    // 3. CENTRAL HERO VERTICAL GLASS ATRIUM SLOT & PROJECTING WHITE CANTILEVERED ROOF BOX (wiegand_2.jpg!)
    if (centerEdge) {
      const ex = centerEdge.mx;
      const ez = centerEdge.mz;
      const rotY = centerEdge.rotY;
      builder.addBox('glass', ex + centerEdge.nx * 0.16, plazaY + 0.3, ez + centerEdge.nz * 0.16, 7.6, roofY - plazaY - 0.8, 0.35, glassBlueHex, rotY);
      for (const mu of [-2.4, 0, 2.4]) {
        builder.addBox('metal', ex + centerEdge.tx * mu + centerEdge.nx * 0.30, plazaY + 0.3, ez + centerEdge.tz * mu + centerEdge.nz * 0.30, 0.18, roofY - plazaY - 0.8, 0.26, canopyWhiteHex, rotY);
      }
      // UNMISTAKABLE PROJECTING BRIGHT-WHITE CANTILEVERED ROOF BOX OVERHANG!
      builder.addBox('matte', ex + centerEdge.nx * 2.8, roofY - 1.15, ez + centerEdge.nz * 2.8, 11.8, 1.95, 6.4, canopyWhiteHex, rotY);
      // Taller stepped white entrance marquee fascia over the central glass doors (wiegand_1 & wiegand_2!)
      builder.addBox('matte', ex + centerEdge.nx * 2.3, canopyY - 0.15, ez + centerEdge.nz * 2.3, 14.0, 1.50, 4.5, canopyWhiteHex, rotY);

      // Smooth pale-concrete terraced entrance stairs & low concrete retaining walls (wiegand_2.jpg!)
      const plX = ex + centerEdge.nx * 6.5;
      const plZ = ez + centerEdge.nz * 6.5;
      const plGnd = groundY(ctx, plX, plZ, plazaY);
      const localMid = frame.toLocal(ex, ez);
      addLocalStairs(builder, frame, localMid[0], Math.min(plazaY - 0.8, plGnd) - 0.2, plazaY + 0.45, localMid[1] + 4.8, 8.2, 3.6, 5, concreteHex, 1, ctx, true);

      for (const s of [-1, 1]) {
        const wx = ex + centerEdge.tx * (s * 9.5) + centerEdge.nx * 6.2;
        const wz = ez + centerEdge.tz * (s * 9.5) + centerEdge.nz * 6.2;
        const wy = groundY(ctx, wx, wz, plazaY);
        builder.addBox('matte', wx, wy - 0.3, wz, 9.5, 1.65, 0.78, concreteHex, rotY);
        addCampusLamp(builder, ex + centerEdge.tx * (s * 7.0) + centerEdge.nx * 5.4, wy, ez + centerEdge.tz * (s * 7.0) + centerEdge.nz * 5.4, 4.5);
      }
      addLocalColliderBox(ctx, frame, localMid[0], plazaY - 1.0, localMid[1] + 3.2, 16, 4.2, plazaY + 0.5);
    }

    // 4. Virginia Street (SW) & Side Elevations: Rhythmic fitness windows on ALL remaining exterior walls
    const sideFloors = [h.base + 3.5, plazaY + 2.0, canopyY + 2.6, canopyY + (roofY - canopyY) * 0.56].filter(y => y < roofY - 2.6);
    for (const edge of frame.edges) {
      if (frontEdges.includes(edge)) continue;
      if (edge.len < 5.0) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: sideFloors,
        winH: 3.0,
        winW: 3.1,
        spacing: 6.0,
        margin: 2.5,
        glassHex: glassBlueHex,
        frameHex: metalPanelHex,
        sillHex: stoneTrimHex,
        mullionV: 2,
        mullionH: 1,
      });
    }

    return builder.build();
  },
};
