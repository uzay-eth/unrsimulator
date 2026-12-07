import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildingHeights,
  stampEdgeWindows,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  groundY,
  tintHex,
  mixHex,
} from './lib.js';

export const STUDENT_UNION = {
  id: 'student-union',
  name: 'Joe Crowley Student Union',
  replaces: ['w354410080'],
  keepCollider: true,
  find: { name: 'Joe Crowley Student Union', aliases: ['Student Union', 'JCSU'] },
  photo: 'https://commons.wikimedia.org/wiki/File:Joe_Crowley_Student_Union,_University_of_Nevada,_Reno,_Nevada_(11142462945).jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [-0.04, 1.00]);
    const southEdges = frame.edges.filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.78 && e.len > 6.0);
    let fMidX = 0, frontZ = frame.hd;
    if (southEdges.length) {
      const maxEdgeZ = Math.max(...southEdges.map(e => frame.toLocal(e.mx, e.mz)[1]));
      const frontCluster = southEdges.filter(e => frame.toLocal(e.mx, e.mz)[1] > maxEdgeZ - 8.0);
      const xs = [];
      let zSum = 0, zWt = 0;
      for (const e of frontCluster) {
        const la = frame.toLocal(e.a[0], e.a[1]);
        const lb = frame.toLocal(e.b[0], e.b[1]);
        xs.push(la[0], lb[0]);
        zSum += ((la[1] + lb[1]) * 0.5) * e.len;
        zWt += e.len;
      }
      fMidX = (Math.min(...xs) + Math.max(...xs)) * 0.5;
      frontZ = zWt > 0 ? zSum / zWt : maxEdgeZ;
    }
    // Open South plaza facing North directly at the central cream & glass entrance pavilion & silver canopies!
    const [x, z] = frame.toWorld(fMidX, frontZ + 14.5);
    const [tx, tz] = frame.toWorld(fMidX, frontZ);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'student-union');
    const pal = builder.pal;
    // Verified against real w354410080 longest South edge (outN = -0.04, +1.00) facing Knowledge Center plaza!
    const frame = analyzeFootprint(b.fp, [-0.04, 1.00]);
    const h = buildingHeights(b, { wallH: 21.0, roofH: 3.3 });

    const brickHex = mixHex(pal.brick, 0x9b4632, 0.25);
    const creamHex = mixHex(pal.trim, pal.concreteWarm, 0.18); // bright architectural limestone/precast
    const silverHex = 0xdce2e8;                                // crisp bright silver-white steel canopies & roof overhangs!
    const silverDarkHex = 0x8f98a2;
    const glassHex = pal.glassDark;
    const glassLightHex = mixHex(pal.glass, pal.glassDark, 0.35);
    const trimHex = pal.trim;

    const southEdges = frame.edges.filter(e => (e.nx * frame.fx + e.nz * frame.fz) > 0.78 && e.len > 6.0);
    let fMinX = -frame.hw, fMaxX = frame.hw, frontZ = frame.hd;
    if (southEdges.length) {
      const maxEdgeZ = Math.max(...southEdges.map(e => frame.toLocal(e.mx, e.mz)[1]));
      const frontCluster = southEdges.filter(e => frame.toLocal(e.mx, e.mz)[1] > maxEdgeZ - 8.0);
      const xs = [];
      let zSum = 0, zWt = 0;
      for (const e of frontCluster) {
        const la = frame.toLocal(e.a[0], e.a[1]);
        const lb = frame.toLocal(e.b[0], e.b[1]);
        xs.push(la[0], lb[0]);
        zSum += ((la[1] + lb[1]) * 0.5) * e.len;
        zWt += e.len;
      }
      fMinX = Math.min(...xs);
      fMaxX = Math.max(...xs);
      frontZ = zWt > 0 ? zSum / zWt : maxEdgeZ;
    }
    const fMidX = (fMinX + fMaxX) * 0.5;
    const fSpan = Math.max(24, fMaxX - fMinX);

    // Sample actual Reno hillside ground elevation across the South entrance plaza
    const [plWx, plWz] = frame.toWorld(fMidX, frontZ + 2.5);
    const [rWx, rWz] = frame.toWorld(fMaxX - 3.0, frontZ + 2.5);
    const baseY = Math.max(h.base, groundY(ctx, plWx, plWz, h.base), groundY(ctx, rWx, rWz, h.base) - 0.5);
    const eaveY = h.eave;
    const visH = Math.max(15.5, eaveY - baseY);
    const floorH = visH / 4.1;
    const f2Top = baseY + floorH * 2.08;
    const f3Top = baseY + floorH * 3.08;

    // 1. REAL 39-VERTEX OSM FOOTPRINT EXTRUSION (main 3-story brick mass + cream belt + 4th-floor clerestory!)
    const baseGeom = extrudeFootprint(frame.ring, h.foundationY, baseY + 0.8, b.holes, -0.10);
    builder.add('matte', baseGeom, tintHex(pal.concrete, 0.94));
    baseGeom?.dispose();

    const bodyGeom = extrudeFootprint(frame.ring, baseY + 0.8, f3Top, b.holes, 0);
    builder.add('matte', bodyGeom, brickHex, { grad: { y0: baseY, y1: f3Top, lo: 0.93, hi: 1.04 } });
    bodyGeom?.dispose();

    const bandGeom = extrudeFootprint(frame.ring, f3Top - 0.35, f3Top + 0.22, b.holes, -0.18);
    builder.add('matte', bandGeom, creamHex);
    bandGeom?.dispose();

    // Recessed 4th-Floor Glazed Clerestory Band + bright silver overhanging roof fascia!
    const f4WallGeom = extrudeFootprint(frame.ring, f3Top + 0.22, eaveY - 0.52, b.holes, 1.15);
    builder.add('glass', f4WallGeom, mixHex(pal.unrSilver, pal.glass, 0.55)); // silver panels and glass, not a black slab (review)
    f4WallGeom?.dispose();

    const roofOverhang = extrudeFootprint(frame.ring, eaveY - 0.52, eaveY + 0.26, b.holes, -1.15);
    builder.add('metal', roofOverhang, silverHex);
    roofOverhang?.dispose();

    // Clean recessed dark gravel roof deck + simple interior box mechanical penthouse (NEVER large offsetRing on concave fp!)
    const roofWell = extrudeFootprint(frame.ring, eaveY + 0.14, eaveY + 0.30, [], 1.1);
    builder.add('matte', roofWell, pal.roofFlat);
    roofWell?.dispose();

    builder.addLocalBox('metal', frame, 0, eaveY + 0.30, -frame.hd * 0.10, frame.w * 0.36, 2.2, frame.d * 0.26, silverDarkHex);

    // 2. HERO SOUTH PLAZA ELEVATION ANCHORED FLUSH TO THE REAL SOUTH WALL (student_union_1.jpg!)
    // 2a. Central Projecting 4-Story Cream Precast & Glass Pavilion
    const pavW = Math.min(13.5, fSpan * 0.26);
    const pavD = 2.4;
    const pavZ = frontZ + pavD * 0.45;
    builder.addLocalBox('matte', frame, fMidX, h.foundationY, pavZ, pavW, eaveY - h.foundationY + 0.65, pavD, creamHex);
    builder.addLocalBox('metal', frame, fMidX, eaveY + 0.65, pavZ + 0.65, pavW + 3.4, 0.52, pavD + 2.8, silverHex);
    builder.addLocalBox('matte', frame, fMidX, eaveY + 0.18, pavZ + 0.25, pavW + 1.1, 0.48, pavD + 1.2, creamHex);

    for (let fl = 0; fl < 4; fl++) {
      const fy = baseY + 0.42 + fl * floorH;
      const wh = fl === 0 ? floorH * 0.78 : floorH * 0.66;
      for (const sx of [-pavW * 0.24, pavW * 0.24]) {
        builder.addLocalBox('glass', frame, fMidX + sx, fy, pavZ + pavD * 0.5 + 0.05, pavW * 0.36, wh, 0.14, glassLightHex);
        builder.addLocalBox('metal', frame, fMidX + sx, fy, pavZ + pavD * 0.5 + 0.10, 0.09, wh, 0.10, trimHex);
        builder.addLocalBox('metal', frame, fMidX + sx, fy + wh * 0.55, pavZ + pavD * 0.5 + 0.10, pavW * 0.36, 0.09, 0.10, trimHex);
      }
    }
    builder.addLocalBox('metal', frame, fMidX, baseY + floorH * 0.92, pavZ + pavD * 0.5 + 1.2, pavW * 0.82, 0.28, 2.4, silverHex);

    // 2b. RIGHT WING (East of pavilion): Cream Precast Vertical Bays + 2-Story Cantilevered Columned Canopy!
    const rightStart = fMidX + pavW * 0.54;
    const rightEnd = fMaxX - 1.2;
    const rightW = Math.max(8, rightEnd - rightStart);
    const rightCanopyW = rightW * 0.88;
    const rightCanopyX = rightStart + rightCanopyW * 0.5 + 0.3;
    const canopyD = 3.6;
    const canopyZ = frontZ + canopyD * 0.5;

    for (let i = 0; i < 3; i++) {
      const bx = rightStart + rightCanopyW * ((i + 0.5) / 3) + 0.2;
      const bw = rightCanopyW * 0.26;
      builder.addLocalBox('matte', frame, bx, baseY - 0.5, frontZ + 0.08, bw, f3Top - (baseY - 0.5) - 0.45, 0.24, creamHex);
      for (let fl = 0; fl < 3; fl++) {
        const fy = baseY + 0.48 + fl * floorH;
        builder.addLocalBox('glass', frame, bx, fy, frontZ + 0.18, bw * 0.80, floorH * 0.58, 0.14, glassHex);
      }
    }
    builder.addLocalBox('metal', frame, rightCanopyX, f2Top - 0.15, canopyZ, rightCanopyW + 1.2, 0.44, canopyD + 0.4, silverHex);
    for (let i = 0; i < 4; i++) {
      const cx = rightCanopyX - rightCanopyW * 0.45 + (rightCanopyW * 0.90) * (i / 3);
      const [cwx, cwz] = frame.toWorld(cx, frontZ + canopyD - 0.35);
      const cy0 = Math.min(baseY, groundY(ctx, cwx, cwz, baseY)) - 0.4;
      builder.addLocalBox('matte', frame, cx, cy0, frontZ + canopyD - 0.35, 0.32, f2Top - cy0 + 0.1, 0.32, trimHex);
    }

    // 2c. LEFT WING (West of pavilion): Red-Brick Bays + Twin 2-Story Cantilevered Columned Canopy!
    const leftEnd = fMidX - pavW * 0.54;
    const leftStart = fMinX + 1.2;
    const leftW = Math.max(8, leftEnd - leftStart);
    const leftCanopyW = leftW * 0.84;
    const leftCanopyX = leftEnd - leftCanopyW * 0.5 - 0.3;

    for (let i = 0; i < 2; i++) {
      const bx = leftCanopyX + (i === 0 ? -leftCanopyW * 0.25 : leftCanopyW * 0.25);
      for (let fl = 0; fl < 3; fl++) {
        const fy = baseY + 0.52 + fl * floorH;
        builder.addLocalBox('glass', frame, bx, fy, frontZ + 0.08, leftCanopyW * 0.34, floorH * 0.58, 0.16, glassHex);
        builder.addLocalBox('matte', frame, bx, fy + floorH * 0.58, frontZ + 0.12, leftCanopyW * 0.38, 0.18, 0.24, silverHex);
      }
    }
    builder.addLocalBox('metal', frame, leftCanopyX, f2Top - 0.15, canopyZ, leftCanopyW + 1.2, 0.44, canopyD + 0.4, silverHex);
    for (let i = 0; i < 3; i++) {
      const cx = leftCanopyX - leftCanopyW * 0.42 + (leftCanopyW * 0.84) * (i / 2);
      const [cwx, cwz] = frame.toWorld(cx, frontZ + canopyD - 0.35);
      const cy0 = Math.min(baseY, groundY(ctx, cwx, cwz, baseY)) - 0.4;
      builder.addLocalBox('matte', frame, cx, cy0, frontZ + canopyD - 0.35, 0.32, f2Top - cy0 + 0.1, 0.32, trimHex);
    }

    // 2d. Projecting Silver-Clad Cantilevered Corner Bay Window on Southwest end!
    builder.addLocalBox('metal', frame, fMinX - 0.6, baseY + floorH * 1.4, frontZ - 2.2, 2.4, floorH * 1.85, 5.0, silverHex);
    builder.addLocalBox('glass', frame, fMinX - 0.9, baseY + floorH * 2.1, frontZ - 2.2, 2.0, floorH * 0.72, 4.2, glassHex);

    // 2e. Top-Floor Metal Brise-Soleil Sunshade Louvers & Vertical Roof Struts along the South front!
    const louverCount = Math.max(8, Math.round(fSpan / 4.2));
    for (let i = 0; i < louverCount; i++) {
      const lx = fMinX + 1.2 + ((fSpan - 2.4) * i) / Math.max(1, louverCount - 1);
      if (Math.abs(lx - fMidX) < pavW * 0.56) continue;
      builder.addLocalBox('metal', frame, lx, f3Top, frontZ + 0.18, 0.22, eaveY - f3Top, 0.26, silverHex);
      builder.addLocalBox('metal', frame, lx, eaveY - 0.95, frontZ + 1.25, (fSpan / louverCount) * 0.82, 0.10, 1.5, silverHex);
    }
    builder.addLocalBox('metal', frame, (rightStart + rightEnd) * 0.5, f3Top + 0.22, frontZ + 0.10, rightW, 1.05, 0.14, silverDarkHex);
    builder.addLocalBox('metal', frame, (leftStart + leftEnd) * 0.5, f3Top + 0.22, frontZ + 0.10, leftW, 1.05, 0.14, silverDarkHex);

    // 3. Stamp rhythmic 3-story contemporary windows + horizontal silver shading fins on ALL other exterior walls >= 3.2m!
    const sideFloors = [0, 1, 2].map(f => baseY + 1.1 + f * floorH);
    for (const edge of frame.edges) {
      if (southEdges.includes(edge) && frame.toLocal(edge.mx, edge.mz)[1] > frontZ - 5.0) continue;
      if (edge.len < 3.2) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: sideFloors,
        winH: floorH * 0.54,
        winW: Math.min(2.4, edge.len * 0.45),
        spacing: 4.8,
        margin: 1.4,
        glassHex,
        frameHex: silverHex,
        lintelHex: silverHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    // Subtle hillside retaining wing wall on southwest corner
    builder.addLocalBox('matte', frame, fMinX - 4.0, h.foundationY, frontZ - 1.2, 6.5, (baseY + 2.8) - h.foundationY, 1.0, brickHex, -0.22);
    addLocalColliderBox(ctx, frame, fMinX - 4.0, h.foundationY, frontZ - 1.2, 6.5, 1.1, baseY + 3.0, -0.22);

    return builder.build();
  },
};
