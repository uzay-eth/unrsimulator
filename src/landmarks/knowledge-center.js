import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
  buildingHeights,
  stampEdgeWindows,
  addLocalArchBay,
  addLocalStairs,
  addLocalColliderBox,
  computeEntrance,
  resolveBuilding,
  groundY,
  mixHex,
} from './lib.js';

export const KNOWLEDGE_CENTER = {
  id: 'knowledge-center',
  name: 'Mathewson-IGT Knowledge Center',
  replaces: ['w354410128'],
  keepCollider: true,
  find: { name: 'Mathewson-IGT Knowledge Center', aliases: ['Knowledge Center', 'MIKC'] },
  photo: 'https://commons.wikimedia.org/wiki/File:Mathewson-IGT_Knowledge_Center,_University_of_Nevada_Campus,_Reno,_Nevada.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp) return null;
    const frame = analyzeFootprint(b.fp, [-0.93, 0.38]);
    let arcadeEdge = null;
    for (const e of frame.edges) {
      if ((e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 16) {
        if (!arcadeEdge || e.len > arcadeEdge.len) arcadeEdge = e;
      }
    }
    let arcMidX = 0, arcZ = frame.hd;
    if (arcadeEdge) {
      const la = frame.toLocal(arcadeEdge.a[0], arcadeEdge.a[1]);
      const lb = frame.toLocal(arcadeEdge.b[0], arcadeEdge.b[1]);
      arcMidX = (la[0] + lb[0]) * 0.5;
      arcZ = (la[1] + lb[1]) * 0.5;
    }
    // Open West library plaza facing ENE at the grand 4-arch brick arcade & domed rotunda!
    const [x, z] = frame.toWorld(arcMidX - 4.0, arcZ + 16.5);
    const [tx, tz] = frame.toWorld(arcMidX, arcZ);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'knowledge-center');
    const pal = builder.pal;
    // Verified against real w354410128 longest West arcade wall (outN = -0.93, +0.38):
    // +zLocal = West-Southwest (plaza side), -xLocal = North (rotunda), +xLocal = South (domed corner tower).
    const frame = analyzeFootprint(b.fp, [-0.93, 0.38]);
    const h = buildingHeights(b, { wallH: 22.0, roofH: 5.5 });

    const brickHex = mixHex(pal.brick, 0x9b4834, 0.30);
    const brickDarkHex = pal.brickDark;
    const stoneHex = mixHex(pal.concreteWarm, pal.trim, 0.35);
    const trimHex = pal.trim;
    const glassHex = pal.glassDark;
    const glassBrightHex = mixHex(pal.glass, pal.glassDark, 0.35);
    const domeBronzeHex = 0x8e7c6a; // warm weathered bronze-copper dome matching knowledge_1.jpg!
    const domeRingHex = 0x6f6052;

    // Detect the real straight West arcade wall (longest edge facing +zLocal)
    let arcadeEdge = null;
    for (const e of frame.edges) {
      if ((e.nx * frame.fx + e.nz * frame.fz) > 0.75 && e.len > 16) {
        if (!arcadeEdge || e.len > arcadeEdge.len) arcadeEdge = e;
      }
    }

    let arcStartLx, arcEndLx, arcZ;
    if (arcadeEdge) {
      const la = frame.toLocal(arcadeEdge.a[0], arcadeEdge.a[1]);
      const lb = frame.toLocal(arcadeEdge.b[0], arcadeEdge.b[1]);
      arcStartLx = Math.min(la[0], lb[0]);
      arcEndLx = Math.max(la[0], lb[0]);
      arcZ = (la[1] + lb[1]) * 0.5;
    } else {
      arcStartLx = -frame.hw * 0.55;
      arcEndLx = frame.hw * 0.65;
      arcZ = frame.hd;
    }

    const [arcMidWx, arcMidWz] = frame.toWorld((arcStartLx + arcEndLx) * 0.5, arcZ + 3.0);
    const plazaY = Math.max(h.base, groundY(ctx, arcMidWx, arcMidWz, h.base));
    const eaveY = h.eave;
    const visWallH = Math.max(15.5, eaveY - plazaY);
    const baseTop = plazaY + 2.0;
    const arcadeTopY = plazaY + Math.min(13.5, visWallH * 0.60);
    const mainTopY = Math.max(h.top, eaveY + 1.4);

    // 1. REAL 77-VERTEX OSM FOOTPRINT EXTRUSION (limestone base + main brick library mass + parapet + dark gravel roof!)
    const baseGeom = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.14);
    builder.add('matte', baseGeom, stoneHex);
    baseGeom?.dispose();

    const bodyGeom = extrudeFootprint(frame.ring, baseTop, eaveY - 0.85, b.holes, 0.12);
    builder.add('matte', bodyGeom, brickHex, { grad: { y0: plazaY, y1: eaveY, lo: 0.92, hi: 1.04 } });
    bodyGeom?.dispose();

    const beltGeom = extrudeFootprint(frame.ring, arcadeTopY - 0.55, arcadeTopY + 0.18, b.holes, -0.22);
    builder.add('matte', beltGeom, stoneHex);
    beltGeom?.dispose();

    const corniceGeom = extrudeFootprint(frame.ring, eaveY - 0.85, eaveY + 0.35, b.holes, -0.35);
    builder.add('matte', corniceGeom, stoneHex);
    corniceGeom?.dispose();

    // Recessed dark-grey flat roof deck sitting cleanly ABOVE the cornice fill so you see a real dark roof framed by cream coping!
    const roofGeom = extrudeFootprint(frame.ring, eaveY + 0.25, eaveY + 0.42, b.holes, 1.0);
    builder.add('matte', roofGeom, pal.roofFlat);
    roofGeom?.dispose();

    // 2. SIGNATURE CYLINDRICAL RED-BRICK ROTUNDA WITH SLEEK WARM-BRONZE DOME (NW corner!)
    const rotPts = frame.localRing.filter(([lx, lz]) => lx < arcStartLx + 2.0 && lz > arcZ - 5.0);
    let rotLx, rotLz, rotR;
    if (rotPts.length >= 6) {
      const minRx = Math.min(...rotPts.map(p => p[0]));
      const maxRx = Math.max(...rotPts.map(p => p[0]));
      const minRz = Math.min(...rotPts.map(p => p[1]));
      const maxRz = Math.max(...rotPts.map(p => p[1]));
      rotLx = (minRx + maxRx) * 0.5;
      rotLz = (minRz + maxRz) * 0.5;
      rotR = Math.max(7.5, Math.min(11.5, Math.max(maxRx - minRx, maxRz - minRz) * 0.52));
    } else {
      rotR = Math.min(9.4, frame.w * 0.14);
      rotLx = arcStartLx - rotR * 0.82;
      rotLz = arcZ + rotR * 0.35;
    }

    const rotWallTop = Math.max(eaveY + 0.5, arcadeTopY + 5.4);
    builder.addLocalCyl('matte', frame, rotLx, h.foundationY, rotLz, rotR + 0.25, rotR + 0.32, (baseTop - h.foundationY) + 0.3, 28, stoneHex);
    builder.addLocalCyl('matte', frame, rotLx, baseTop + 0.3, rotLz, rotR, rotR, rotWallTop - (baseTop + 0.3), 28, brickHex);
    builder.addLocalCyl('matte', frame, rotLx, rotWallTop - 0.72, rotLz, rotR + 0.48, rotR + 0.30, 0.92, 28, stoneHex);
    builder.addLocalCyl('matte', frame, rotLx, rotWallTop + 0.20, rotLz, rotR * 0.86, rotR * 0.88, 0.52, 24, trimHex);

    // Smooth faceted 16-panel warm metallic bronze dome + subtle concentric lantern finial (NO spiky boxes!)
    const domeR = rotR * 0.84;
    const domeH = Math.min(4.0, domeR * 0.42);
    builder.addLocalDome('metal', frame, rotLx, rotWallTop + 0.62, rotLz, domeR, domeH, 16, 10, domeBronzeHex);
    builder.addLocalCyl('metal', frame, rotLx, rotWallTop + 0.62 + domeH - 0.28, rotLz, domeR * 0.16, domeR * 0.24, 0.45, 12, domeRingHex);

    // Tall vertical lower windows + square upper windows curving cleanly around the rotunda (knowledge_1 & knowledge_2!)
    const rotWinCount = 9;
    const lowerWinY0 = baseTop + 0.45;
    const lowerWinH = Math.max(5.5, (arcadeTopY - lowerWinY0) - 0.6);
    const upperWinY0 = arcadeTopY + 0.55;
    const upperWinH = Math.max(2.1, rotWallTop - upperWinY0 - 1.35);

    for (let i = 0; i < rotWinCount; i++) {
      const a = -Math.PI * 0.18 + (i / (rotWinCount - 1)) * Math.PI * 1.30;
      const wx = rotLx + Math.cos(a) * (rotR - 0.02);
      const wz = rotLz + Math.sin(a) * (rotR - 0.02);
      const rotY = -a + Math.PI * 0.5;
      builder.addLocalBox('glass', frame, wx, lowerWinY0, wz, 2.2, lowerWinH, 0.42, glassHex, rotY);
      builder.addLocalBox('metal', frame, wx, lowerWinY0 + lowerWinH * 0.5, wz, 2.24, 0.10, 0.46, trimHex, rotY);
      builder.addLocalBox('metal', frame, wx, lowerWinY0, wz, 0.10, lowerWinH, 0.46, trimHex, rotY);
      builder.addLocalBox('glass', frame, wx, upperWinY0, wz, 2.1, upperWinH, 0.42, glassHex, rotY);
      builder.addLocalBox('matte', frame, wx, upperWinY0 - 0.16, wz, 2.45, 0.18, 0.50, stoneHex, rotY);
    }

    // 3. GRAND 4-ARCH RED-BRICK ARCADE ALONG THE WEST PLAZA WALL (all 4 arches & all 4 clerestory bays cleanly glazed!)
    // Compute max wall Z right across the arcade span so our recessed glass sits cleanly PROUD of the brick wall!
    let maxWallZ = arcZ;
    for (const [lx, lz] of frame.localRing) {
      if (lx >= arcStartLx + 1.0 && lx <= arcEndLx - 1.0 && lz > maxWallZ) {
        maxWallZ = lz;
      }
    }
    const glassBackZ = maxWallZ + 0.55;
    const arcFrontZ = glassBackZ + 2.65;

    const arcSpan = Math.max(20, arcEndLx - arcStartLx);
    const arcMidX = (arcStartLx + arcEndLx) * 0.5;
    const arcBays = 4;
    const bayW = arcSpan / arcBays;
    const arcH = arcadeTopY - plazaY;

    // Continuous full-height recessed dark glass curtain wall cleanly visible behind ALL 4 arches!
    builder.addLocalBox('glass', frame, arcMidX, plazaY - 0.4, glassBackZ, arcSpan + 0.4, arcH + 0.2, 0.40, glassHex);
    for (let i = 0; i < arcBays; i++) {
      const bx = arcStartLx + (i + 0.5) * bayW;
      addLocalArchBay(builder, frame, bx, plazaY - 1.4, arcFrontZ, bayW, arcH - 0.5, arcH + 1.4, 1.35, brickHex, stoneHex, 0);
      builder.addLocalBox('metal', frame, bx, plazaY, glassBackZ + 0.20, 0.14, arcH - 0.8, 0.18, trimHex);
      builder.addLocalBox('metal', frame, bx, plazaY + arcH * 0.46, glassBackZ + 0.20, bayW * 0.8, 0.12, 0.18, trimHex);
    }
    // Limestone arcade entablature cornice & roof deck closing the loggia back to the library
    builder.addLocalBox('matte', frame, arcMidX, arcadeTopY - 0.55, arcFrontZ, arcSpan + 0.8, 0.78, 1.85, stoneHex);
    builder.addLocalBox('matte', frame, arcMidX, arcadeTopY - 0.60, (glassBackZ + arcFrontZ) * 0.5, arcSpan, 0.65, arcFrontZ - glassBackZ + 0.8, stoneHex);

    // Broad plaza approach steps descending cleanly from the arcade loggia
    addLocalStairs(builder, frame, arcMidX, plazaY - 1.2, plazaY + 0.85, arcFrontZ + 0.8, arcSpan * 0.78, 3.2, 6, stoneHex, 1, ctx, true);

    // Stepped upper clerestory rhythm above ALL 4 arches (all 4 gridded glass bays cleanly proud of maxWallZ!)
    const clerY0 = arcadeTopY + 0.22;
    const clerH = Math.max(4.5, eaveY - clerY0 - 0.35);
    const clerZ = glassBackZ + 0.15;
    for (let i = 0; i < arcBays; i++) {
      const bx = arcStartLx + (i + 0.5) * bayW;
      builder.addLocalBox('glass', frame, bx, clerY0 + 0.35, clerZ, bayW * 0.64, clerH - 0.35, 0.38, glassBrightHex);
      builder.addLocalBox('metal', frame, bx, clerY0 + 0.35, clerZ + 0.20, 0.12, clerH - 0.35, 0.16, trimHex);
      builder.addLocalBox('metal', frame, bx, clerY0 + clerH * 0.52, clerZ + 0.20, bayW * 0.64, 0.12, 0.16, trimHex);
      // Brick pilasters & crisp cream parapet caps between bays
      builder.addLocalBox('matte', frame, bx + bayW * 0.5, clerY0, clerZ + 0.05, bayW * 0.36, clerH + 0.65, 1.0, brickHex);
      builder.addLocalBox('matte', frame, bx + bayW * 0.5, clerY0 + clerH + 0.58, clerZ + 0.05, bayW * 0.42, 0.38, 1.15, stoneHex);
    }

    // 4. SQUARE RED-BRICK CORNER TOWER WITH SECOND SMALLER WARM-BRONZE DOME (SW corner!)
    const towerW = 10.6;
    const towerLx = arcEndLx + towerW * 0.48;
    const towerLz = arcFrontZ - towerW * 0.22;
    const towerTopY = Math.max(mainTopY + 1.5, eaveY + 3.8);

    builder.addLocalBox('matte', frame, towerLx, h.foundationY, towerLz, towerW + 0.3, baseTop - h.foundationY, towerW + 0.3, stoneHex);
    builder.addLocalBox('matte', frame, towerLx, baseTop, towerLz, towerW, towerTopY - baseTop, towerW, brickHex);
    builder.addLocalBox('matte', frame, towerLx, towerTopY - 0.75, towerLz, towerW + 0.6, 0.80, towerW + 0.6, stoneHex);
    builder.addLocalBox('glass', frame, towerLx, towerTopY - 5.0, towerLz + towerW * 0.5 + 0.08, towerW * 0.46, 3.6, 0.20, glassHex);
    builder.addLocalBox('glass', frame, towerLx, baseTop + 2.5, towerLz + towerW * 0.5 + 0.08, towerW * 0.42, 5.0, 0.20, glassHex);
    builder.addLocalBox('glass', frame, towerLx + towerW * 0.5 + 0.08, towerTopY - 5.0, towerLz, 0.20, 3.6, towerW * 0.46, glassHex);
    const tDomeR = towerW * 0.38;
    builder.addLocalCyl('matte', frame, towerLx, towerTopY + 0.05, towerLz, tDomeR + 0.35, tDomeR + 0.45, 0.65, 16, stoneHex);
    builder.addLocalDome('metal', frame, towerLx, towerTopY + 0.65, towerLz, tDomeR, tDomeR * 0.72, 16, 8, domeBronzeHex);

    // 5. Rhythmic 4-story library windows stamped flush along ALL other real OSM exterior walls
    const floors = [0.16, 0.38, 0.60, 0.80].map(t => baseTop + (eaveY - baseTop - 1.4) * t);
    for (const edge of frame.edges) {
      if (arcadeEdge && edge === arcadeEdge) continue;
      const dotFront = edge.nx * frame.fx + edge.nz * frame.fz;
      if (dotFront > 0.65 && edge.len < 12) continue;
      if (edge.len < 5.5) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: floors,
        winH: 2.6,
        winW: 2.3,
        spacing: 5.0,
        margin: 2.6,
        glassHex,
        frameHex: brickDarkHex,
        sillHex: stoneHex,
        mullionV: 1,
        mullionH: 1,
      });
    }

    addLocalColliderBox(ctx, frame, rotLx, h.foundationY, rotLz, rotR * 2.0, rotR * 2.0, rotWallTop);

    return builder.build();
  },
};
