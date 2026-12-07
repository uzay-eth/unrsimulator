import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildTaperedShell,
  buildingHeights,
  stampEdgeWindows,
  addLocalStairs,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

export const MORRILL_HALL = {
  id: 'morrill-hall',
  name: 'Morrill Hall',
  // Replace both main building w354410145 AND its north Quad veranda building:part w1424892094!
  replaces: ['w354410145', 'w1424892094'],
  keepCollider: true,
  find: { name: 'Morrill Hall' },
  photo: 'https://commons.wikimedia.org/wiki/File:Morrill_Hall,_2008-11-08.JPG',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    // Iconic South front porch & central bell cupola elevation
    const [x, z] = frame.toWorld(0, frame.hd + 12.5);
    const [tx, tz] = frame.toWorld(0, frame.hd - 1.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'morrill-hall');
    const pal = builder.pal;
    // South-southeast (+0.21, +0.98) = main H-notched front with projecting wings & porch (morrill_1.jpg).
    // North-northwest (-0.21, -0.98) = full-width 5-bay veranda facing the Quad (morrill_2.jpg).
    const frame = analyzeFootprint(b.fp, [0.21, 0.98]);
    // Photo-verified proportions relative to real ~26m x 17m footprint when h === 'none';
    // honors real lidar eave/top automatically once lidar tile arrives!
    const photoWallH = Math.max(9.6, frame.w * 0.38);
    const photoRoofH = Math.max(8.2, frame.w * 0.32);
    const h = buildingHeights(b, { wallH: photoWallH, roofH: photoRoofH });

    const brickHex = mixHex(pal.brick, 0xc0806a, 0.45); // lighter salmon brick per photo (review)
    const brickBaseHex = tintHex(pal.brickDark, 0.92);
    const trimHex = pal.trim;
    const creamHex = tintHex(pal.trim, 0.94);
    const mansardHex = mixHex(pal.roofTile, pal.sandstone, 0.44);
    const mansardDarkHex = tintHex(mansardHex, 0.85);
    const glassHex = pal.glassDark;
    const woodDoorHex = 0x7a5032;
    const metalHex = pal.roofMetal;

    const baseTop = h.base + 1.55;
    // Lidar note (lead, after review): the lidar "eave" of Morrill Hall is the flat deck on top of the mansard
    // (most roof returns sit there), so with lidar the mansard ends at h.eave instead of starting there.
    const lidar = b.h === 'lidar';
    const mansardH = lidar ? 4.0 : Math.min(4.4, Math.max(3.2, (h.top - h.eave) * 0.46));
    const eaveY = lidar ? h.eave - mansardH : h.eave;
    const mansardTop = eaveY + mansardH;
    const cupolaBaseY = mansardTop + 0.45;
    const cupolaTopY = Math.max(h.top, cupolaBaseY + 4.5);

    // 1. Raised brick basement plinth + stone water-table belt course (exact OSM footprint)
    const baseGeom = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.10);
    builder.add('matte', baseGeom, brickBaseHex);
    baseGeom?.dispose();

    const beltGeom = extrudeFootprint(frame.ring, baseTop - 0.14, baseTop + 0.12, b.holes, -0.18);
    builder.add('matte', beltGeom, trimHex);
    beltGeom?.dispose();

    // 2. Main 2-story brick masonry shell
    const wallGeom = extrudeFootprint(frame.ring, baseTop + 0.12, eaveY - 0.50, b.holes, 0);
    builder.add('matte', wallGeom, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.93, hi: 1.03 } });
    wallGeom?.dispose();

    // 3. Projecting Victorian bracketed cream cornice at eave
    const friezeGeom = extrudeFootprint(frame.ring, eaveY - 0.50, eaveY - 0.16, b.holes, -0.14);
    builder.add('matte', friezeGeom, creamHex);
    friezeGeom?.dispose();

    const corniceGeom = extrudeFootprint(frame.ring, eaveY - 0.16, eaveY + 0.10, b.holes, -0.52);
    builder.add('matte', corniceGeom, trimHex);
    corniceGeom?.dispose();

    for (const edge of frame.edges) {
      if (edge.len < 2.2) continue;
      const count = Math.max(2, Math.floor(edge.len / 2.2));
      for (let i = 0; i <= count; i++) {
        const u = -edge.len * 0.5 + 0.45 + (edge.len - 0.9) * (i / count);
        const bx = edge.mx + edge.tx * u + edge.nx * 0.24;
        const bz = edge.mz + edge.tz * u + edge.nz * 0.24;
        builder.addBox('matte', bx, eaveY - 0.52, bz, 0.16, 0.40, 0.36, trimHex, edge.rotY);
      }
    }

    // 4. Steep Second Empire wood-shingled mansard roof + top cornice rail
    const mansardInset = Math.min(2.0, Math.min(frame.w, frame.d) * 0.13);
    const mansardGeom = buildTaperedShell(frame.ring, eaveY + 0.08, mansardTop, -0.32, mansardInset, true);
    builder.add('matte', mansardGeom, mansardHex, { grad: { y0: eaveY, y1: mansardTop, lo: 0.90, hi: 1.05 } });
    mansardGeom?.dispose();

    const roofRailGeom = extrudeFootprint(frame.ring, mansardTop - 0.14, mansardTop + 0.14, [], mansardInset - 0.20);
    builder.add('matte', roofRailGeom, trimHex);
    roofRailGeom?.dispose();

    // Twin small red-brick chimneys flanking the center pavilion
    for (const sx of [-frame.hw * 0.27, frame.hw * 0.27]) {
      builder.addLocalBox('matte', frame, sx, mansardTop - 0.6, frame.hd * 0.12, 0.9, 1.85, 0.9, brickBaseHex);
      builder.addLocalBox('matte', frame, sx, mansardTop + 1.20, frame.hd * 0.12, 1.06, 0.16, 1.06, trimHex);
    }

    // 5. ICONIC CENTRAL MANSARD PAVILION + GOTHIC-ARCHED BELL CUPOLA (morrill_1.jpg!)
    // Positioned forward on the south-center roof slope so the steep mansard tower & center dormer rise proudly right above the front porch!
    const pavW = Math.min(4.9, frame.w * 0.20);
    const pavD = Math.min(5.2, frame.d * 0.32);
    const pavZ = frame.hd - pavD * 0.52 - 0.55;
    const pavRing = [
      frame.toWorld(pavW * 0.5, pavZ + pavD * 0.5),
      frame.toWorld(pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ - pavD * 0.5),
      frame.toWorld(-pavW * 0.5, pavZ + pavD * 0.5),
    ];
    const pavGeom = buildTaperedShell(pavRing, eaveY, cupolaBaseY, -0.15, 0.85, true);
    builder.add('matte', pavGeom, mansardDarkHex);
    pavGeom?.dispose();

    const cupW = pavW - 1.65;
    builder.addLocalBox('matte', frame, 0, cupolaBaseY, pavZ, cupW + 0.42, 0.26, cupW + 0.42, trimHex);
    builder.addLocalBox('matte', frame, 0, cupolaBaseY + 0.26, pavZ, cupW, 0.95, cupW, creamHex);
    builder.addLocalBox('matte', frame, 0, cupolaBaseY + 1.16, pavZ, cupW + 0.28, 0.18, cupW + 0.28, trimHex);

    const belfryY0 = cupolaBaseY + 1.34;
    const belfryH = Math.max(2.15, cupolaTopY - belfryY0 - 0.78);
    const postOff = cupW * 0.39;
    const postW = 0.42;
    for (const px of [-postOff, postOff]) {
      for (const pz of [-postOff, postOff]) {
        builder.addLocalBox('matte', frame, px, belfryY0, pavZ + pz, postW, belfryH, postW, creamHex);
      }
    }
    const archTopH = belfryH * 0.34;
    const archY = belfryY0 + belfryH - archTopH;
    for (const s of [-1, 1]) {
      builder.addLocalBox('matte', frame, 0, archY + archTopH * 0.48, pavZ + s * postOff, cupW * 0.88, archTopH * 0.52, 0.28, creamHex);
      builder.addLocalBox('matte', frame, s * postOff, archY + archTopH * 0.48, pavZ, 0.28, archTopH * 0.52, cupW * 0.88, creamHex);
      builder.addLocalBox('matte', frame, -postOff * 0.52, archY, pavZ + s * postOff, 0.38, archTopH * 0.58, 0.24, trimHex);
      builder.addLocalBox('matte', frame, postOff * 0.52, archY, pavZ + s * postOff, 0.38, archTopH * 0.58, 0.24, trimHex);
    }

    // Historic bronze bell suspended inside the open belfry!
    const bellY = belfryY0 + belfryH * 0.34;
    builder.addLocalBox('metal', frame, 0, bellY + 0.58, pavZ, cupW * 0.58, 0.14, 0.16, 0x3a322c);
    builder.addLocalCyl('metal', frame, 0, bellY, pavZ, 0.18, 0.44, 0.56, 12, 0x6b5538);

    const capY = belfryY0 + belfryH;
    builder.addLocalBox('matte', frame, 0, capY, pavZ, cupW + 0.58, 0.28, cupW + 0.58, trimHex);
    const capRing = [
      frame.toWorld(cupW * 0.56, pavZ + cupW * 0.56),
      frame.toWorld(cupW * 0.56, pavZ - cupW * 0.56),
      frame.toWorld(-cupW * 0.56, pavZ - cupW * 0.56),
      frame.toWorld(-cupW * 0.56, pavZ + cupW * 0.56),
    ];
    const capRoof = buildTaperedShell(capRing, capY + 0.28, capY + 0.82, 0, cupW * 0.28, true);
    builder.add('metal', capRoof, metalHex);
    capRoof?.dispose();

    // 6. Pedimented Dormer Windows projecting crisply from the mansard slopes
    const addDormer = (lx, lz, width, height, localRotY, paired = false) => {
      const y0 = eaveY + 0.32;
      builder.addLocalBox('matte', frame, lx, y0, lz, width, height, 1.45, creamHex, localRotY);
      builder.addLocalTriPrism('matte', frame, lx, y0 + height, lz, width + 0.38, 0.74, 1.65, trimHex, localRotY);
      const gz = Math.cos(localRotY) * 0.73;
      const gx = Math.sin(localRotY) * 0.73;
      if (paired) {
        for (const off of [-width * 0.21, width * 0.21]) {
          const ox = Math.cos(localRotY) * off;
          const oz = -Math.sin(localRotY) * off;
          builder.addLocalBox('glass', frame, lx + gx + ox, y0 + 0.22, lz + gz + oz, width * 0.32, height * 0.74, 0.14, glassHex, localRotY);
        }
      } else {
        builder.addLocalBox('glass', frame, lx + gx, y0 + 0.22, lz + gz, width * 0.56, height * 0.74, 0.14, glassHex, localRotY);
      }
    };

    const dormerZSouth = frame.hd - mansardInset * 0.42;
    const dormerZNorth = -frame.hd + mansardInset * 0.42;
    addDormer(-frame.hw * 0.64, dormerZSouth, 2.6, 2.25, 0, true);
    addDormer(frame.hw * 0.64, dormerZSouth, 2.6, 2.25, 0, true);
    // Prominent center south dormer right on the front face of the central mansard pavilion!
    addDormer(0, pavZ + pavD * 0.42, 1.65, 2.45, 0, false);

    // North Quad side: 5 evenly spaced single pedimented dormers (morrill_2.jpg)
    for (let i = -2; i <= 2; i++) {
      addDormer(i * (frame.w * 0.18), dormerZNorth, 1.45, 2.15, Math.PI, false);
    }
    for (const side of [-1, 1]) {
      const dx = side * (frame.hw - mansardInset * 0.42);
      const rot = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      for (const fz of [-0.54, 0, 0.54]) {
        addDormer(dx, fz * frame.hd, 1.45, 2.10, rot, false);
      }
    }

    // Helper for crisp Victorian balustraded porch railings (top rail + bottom rail + pickets!)
    const addBalustrade = (lx, y0, lz, width, rotY = 0) => {
      builder.addLocalBox('matte', frame, lx, y0 + 0.76, lz, width, 0.10, 0.14, trimHex, rotY);
      builder.addLocalBox('matte', frame, lx, y0 + 0.08, lz, width, 0.10, 0.14, trimHex, rotY);
      const n = Math.max(3, Math.round(width / 0.36));
      for (let i = 0; i <= n; i++) {
        const off = -width * 0.48 + width * 0.96 * (i / n);
        builder.addLocalBox('matte', frame, lx + Math.cos(rotY) * off, y0 + 0.16, lz - Math.sin(rotY) * off, 0.07, 0.62, 0.07, creamHex, rotY);
      }
    };

    // 7. South Front Porch & Balustraded Balcony (between flanking wings, morrill_1.jpg)
    const porchW = Math.min(10.6, frame.w * 0.40);
    const porchD = 2.6;
    const porchZ = frame.hd - porchD * 0.35;
    const porchFloorY = baseTop + 0.08;
    const porchRoofY = baseTop + (eaveY - baseTop) * 0.48;
    const postH = porchRoofY - porchFloorY;

    builder.addLocalBox('matte', frame, 0, h.foundationY, porchZ, porchW, porchFloorY - h.foundationY, porchD, brickBaseHex);
    builder.addLocalBox('matte', frame, 0, porchFloorY - 0.12, porchZ, porchW + 0.16, 0.18, porchD + 0.16, trimHex);
    for (const frac of [-0.46, -0.17, 0.17, 0.46]) {
      builder.addLocalBox('matte', frame, frac * porchW, porchFloorY, porchZ + porchD * 0.42, 0.24, postH, 0.24, trimHex);
    }
    builder.addLocalBox('matte', frame, 0, porchRoofY, porchZ, porchW + 0.28, 0.28, porchD + 0.28, trimHex);
    addBalustrade(0, porchRoofY + 0.28, porchZ + porchD * 0.46, porchW);
    for (const s of [-1, 1]) {
      addBalustrade(s * porchW * 0.32, porchFloorY + 0.06, porchZ + porchD * 0.44, porchW * 0.30);
    }
    // Center paneled wood double entrance doors + flanking 2nd-floor arched windows in the recessed center bay (morrill_1.jpg!)
    builder.addLocalBox('matte', frame, 0, porchFloorY, frame.hd - 0.72, 2.0, 2.95, 0.24, woodDoorHex);
    builder.addLocalBox('matte', frame, 0, porchFloorY + 2.95, frame.hd - 0.72, 2.25, 0.22, 0.28, trimHex);
    for (const s of [-1, 1]) {
      builder.addLocalBox('glass', frame, s * 2.45, porchRoofY + 0.55, frame.hd - 0.72, 0.95, 2.35, 0.16, glassHex);
      builder.addLocalBox('matte', frame, s * 2.45, porchRoofY + 0.43, frame.hd - 0.68, 1.15, 0.14, 0.22, trimHex);
    }

    const [sx, sz] = frame.toWorld(0, porchZ + porchD * 0.5 + 0.9);
    const stairGround = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, 0, stairGround - 0.2, porchFloorY, porchZ + porchD * 0.5, 3.0, 2.2, 6, trimHex, 1, ctx, true);

    // 8. North Quad Full-Width 5-Bay Colonnaded Veranda with open picket balustrades (morrill_2.jpg!)
    const verW = frame.w * 0.96;
    const verD = 2.6;
    const verZ = -frame.hd - verD * 0.46;
    builder.addLocalBox('matte', frame, 0, h.foundationY, verZ, verW, porchFloorY - h.foundationY, verD, brickBaseHex);
    builder.addLocalBox('matte', frame, 0, porchFloorY - 0.10, verZ, verW + 0.20, 0.16, verD + 0.20, trimHex);
    for (let i = -4; i <= 4; i++) {
      if (i === 0) {
        builder.addLocalBox('matte', frame, 0, h.base + 0.05, verZ - verD * 0.51, 1.5, 1.25, 0.14, trimHex);
      } else {
        builder.addLocalBox('glass', frame, i * (verW * 0.10), h.base + 0.45, verZ - verD * 0.51, 0.95, 0.65, 0.12, glassHex);
      }
    }
    for (let i = 0; i <= 5; i++) {
      const lx = -verW * 0.48 + (verW * 0.96) * (i / 5);
      builder.addLocalBox('matte', frame, lx, porchFloorY, verZ - verD * 0.42, 0.24, postH, 0.24, trimHex);
    }
    addBalustrade(0, porchFloorY + 0.06, verZ - verD * 0.44, verW, Math.PI);
    builder.addLocalBox('matte', frame, 0, porchRoofY, verZ, verW + 0.28, 0.28, verD + 0.28, trimHex);
    addBalustrade(0, porchRoofY + 0.28, verZ - verD * 0.46, verW, Math.PI);
    addLocalColliderBox(ctx, frame, 0, h.foundationY, verZ, verW, verD, porchFloorY);

    // 9. Tall Victorian windows stamped flush on all real exterior walls
    const f1Y = baseTop + 0.55;
    const f2Y = porchRoofY + 0.45;
    const f1H = Math.min(2.65, (porchRoofY - f1Y) - 0.35);
    const f2H = Math.min(2.55, (eaveY - 0.65 - f2Y) - 0.25);

    for (const edge of frame.edges) {
      if (edge.len < 2.8) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH: [f1H, f2H],
        winW: 1.38,
        spacing: 3.1,
        margin: 1.4,
        glassHex,
        frameHex: trimHex,
        sillHex: trimHex,
        lintelHex: creamHex,
        mullionV: 1,
        mullionH: 1,
        outOffset: 0.06,
      });
    }

    return builder.build();
  },
};
