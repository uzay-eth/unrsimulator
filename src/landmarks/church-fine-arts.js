import {
  LandmarkBuilder,
  analyzeFootprint,
  extrudeFootprint,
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

// ============================================================================
// CHURCH FINE ARTS (1960, Richard Neutra + 1980s Nightingale Hall + Harrah Music Wing)
// Stepped mid-century massing from real 2025 lidar: 8.7m low galleries, 11.2-14.0m
// music/concert wings, soaring 23.4m Redfield Proscenium fly tower, and the
// iconic 3-tier stepped glass Harrah Music Wing entrance pavilion on Virginia St!
// ============================================================================
export const CHURCH_FINE_ARTS = {
  id: 'church-fine-arts',
  name: 'Church Fine Arts',
  replaces: ['r5295041'],
  keepCollider: true,
  find: { name: 'Church Fine Arts', aliases: ['J.E. Church Fine Arts', 'Nightingale Concert Hall', 'Redfield Proscenium Theatre'] },
  photo: 'https://www.unr.edu/global/images/around-campus/churchfinearts.jpg',

  entrance(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b) return null;
    // West (-1.00, -0.03) = Virginia St front & Harrah Music Wing stepped glass atrium
    const frame = analyzeFootprint(b.fp, [-1.00, -0.03]);
    const [x, z] = frame.toWorld(-8.5, 34.9 + 12.0);
    const [tx, tz] = frame.toWorld(-10.0, 22.0);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'church-fine-arts');
    const pal = builder.pal;
    // Verified local frame on r5295041:
    // +zLocal = West (-1.00, -0.03) toward N. Virginia St; -zLocal = East toward University Arts Building;
    // +xLocal = South (+0.03, +1.00) toward Virginia St Gym; -xLocal = North toward Whalen Parking.
    const frame = analyzeFootprint(b.fp, [-1.00, -0.03]);
    const h = buildingHeights(b, { wallH: 12.4, roofH: 10.6 });

    const buffBrickHex = mixHex(pal.sandstone, pal.brick, 0.44); // warm golden-tan Neutra mid-century brick (churchfinearts.jpg!)
    const warmBrickHex = mixHex(buffBrickHex, pal.brick, 0.28);
    const concHex = mixHex(pal.concrete, pal.trim, 0.42);        // crisp pale concrete plinths & Neutra roof fascias
    const towerHex = 0x5c534e;                                   // dark architectural bronze-taupe fly tower cladding
    const roofHex = pal.roofFlat;
    const frameMetalHex = 0xa89f92;                              // warm anodized aluminum curtain-wall frames
    const glassHex = mixHex(pal.glass, 0x5886ad, 0.42);          // luminous modern curtain-wall glass

    const baseTop = h.base + 1.45;
    const lowWingY = h.base + 8.7;
    const musicWingY = h.base + 11.2;
    const recitalWingY = h.base + 11.9;
    const mainWingY = Math.max(h.eave, h.base + 12.7);
    const concertWingY = h.base + 14.0;
    const flyTopY = Math.max(h.top, h.base + 23.4);

    // Helper: add a clean stepped modernist wing block with pale concrete coping & recessed dark gravel roof
    const addWing = (x0, x1, z0, z1, y0, yTop, wallHex) => {
      const cx = (x0 + x1) * 0.5;
      const cz = (z0 + z1) * 0.5;
      const w = x1 - x0;
      const d = z1 - z0;
      if (w < 1.0 || d < 1.0 || yTop <= y0 + 0.3) return;
      builder.addLocalBox('matte', frame, cx, y0, cz, w, (yTop - 0.45) - y0, d, wallHex, 0, {
        grad: { y0: h.base, y1: yTop, lo: 0.93, hi: 1.03 },
      });
      // Crisp Neutra overhanging pale concrete roof fascia + dark membrane roof deck
      builder.addLocalBox('matte', frame, cx, yTop - 0.45, cz, w + 0.36, 0.50, d + 0.36, concHex);
      builder.addLocalBox('matte', frame, cx, yTop - 0.02, cz, Math.max(0.5, w - 0.8), 0.12, Math.max(0.5, d - 0.8), roofHex);
    };

    // 1. REAL 36-VERTEX FOOTPRINT WITH COURTYARD HOLE extruded cleanly to the South low-gallery datum (8.7 m)
    // Clamp the West stepped-glass bay (lz > 29.4) so the 3-tier glass atrium reads cleanly instead of solid brick!
    const baseRing = frame.localRing.map(([lx, lz]) => frame.toWorld(lx, Math.min(lz, 29.4)));
    const plinth = extrudeFootprint(baseRing, h.foundationY, baseTop, b.holes, -0.12);
    builder.add('matte', plinth, concHex);
    plinth?.dispose();

    const lowShell = extrudeFootprint(baseRing, baseTop, lowWingY - 0.42, b.holes, 0);
    builder.add('matte', lowShell, buffBrickHex, { grad: { y0: baseTop, y1: lowWingY, lo: 0.93, hi: 1.03 } });
    lowShell?.dispose();

    const lowFascia = extrudeFootprint(baseRing, lowWingY - 0.42, lowWingY + 0.06, b.holes, -0.24);
    builder.add('matte', lowFascia, concHex);
    lowFascia?.dispose();

    const lowRoof = extrudeFootprint(baseRing, lowWingY - 0.04, lowWingY + 0.08, b.holes, 0.75);
    builder.add('matte', lowRoof, roofHex);
    lowRoof?.dispose();

    // 2. STEPPED MID-HEIGHT WINGS FROM REAL 2025 LIDAR (all strictly within real OSM footprint & clearing courtyard hole!)
    // 2a. Nightingale Concert Hall (North wing, lidar 14.0 m)
    addWing(-60.5, -45.0, -19.2, 6.0, lowWingY - 0.2, concertWingY, warmBrickHex);
    // 2b. North-West Neutra academic & theatre support wing (lidar 12.7 m, seamlessly surrounding fly tower base!)
    addWing(-45.5, -15.0, -19.2, 29.2, lowWingY - 0.2, mainWingY, buffBrickHex);
    // 2c. North-East & East-of-courtyard wings (lidar 12.7 m, clearing courtyard hole lx -6..+14.1, lz -20.6..-4.0)
    addWing(-30.0, -18.5, -19.2, -4.8, lowWingY - 0.2, mainWingY, buffBrickHex);
    addWing(-26.0, -6.2, -19.2, 3.6, lowWingY - 0.2, mainWingY, buffBrickHex);
    addWing(-18.5, 7.5, -34.7, -20.8, lowWingY - 0.2, mainWingY, buffBrickHex);
    // 2d. Proscenium auditorium & stagehouse shoulder directly south of the fly tower (lidar 14.0 m!)
    addWing(-15.0, -1.5, 3.5, 22.5, lowWingY - 0.2, concertWingY, warmBrickHex);
    // 2e. Central-West Harrah Music Wing fronting Virginia St (lidar 11.2 m, right side of churchfinearts.jpg!)
    addWing(-18.5, 42.0, 10.0, 29.3, lowWingY - 0.2, musicWingY, buffBrickHex);
    // 2f. South-East recital & studio wings (lidar 11.9 m & 10.7 m)
    addWing(14.4, 41.8, -30.9, 2.0, lowWingY - 0.2, recitalWingY, buffBrickHex);
    addWing(41.8, 60.5, -30.9, 1.8, lowWingY - 0.2, h.base + 10.7, buffBrickHex);

    // 3. THE ICONIC REDFIELD PROSCENIUM FLY TOWER (soaring 23.4 m stagehouse, +11 m above roof!)
    // Exact lidar position: world x -79..-56, z 160..171 => local x -26.0..-15.0, local z +3.5..+24.5!
    const ftX = -20.5;
    const ftZ = 14.0;
    const ftW = 11.0;
    const ftD = 21.0;
    const ftY0 = lowWingY - 0.6;
    const ftH = flyTopY - ftY0;

    builder.addLocalBox('matte', frame, ftX, ftY0, ftZ, ftW, ftH - 0.55, ftD, towerHex, 0, {
      grad: { y0: ftY0, y1: flyTopY, lo: 0.90, hi: 1.04 },
    });
    // Crisp architectural concrete parapet cap + dark roof + subtle stagehouse rigging penthouse
    builder.addLocalBox('matte', frame, ftX, flyTopY - 0.55, ftZ, ftW + 0.45, 0.62, ftD + 0.45, concHex);
    builder.addLocalBox('matte', frame, ftX, flyTopY + 0.04, ftZ, ftW - 1.2, 0.14, ftD - 1.2, roofHex);
    builder.addLocalBox('metal', frame, ftX, flyTopY + 0.14, ftZ, ftW * 0.48, 1.15, ftD * 0.42, 0x45494e);
    // Subtle vertical concrete/metal architectural control seams on the monolithic tower flanks
    for (const sz of [-6.0, 0, 6.0]) {
      builder.addLocalBox('metal', frame, ftX - ftW * 0.5 - 0.05, ftY0 + 1.0, ftZ + sz, 0.12, ftH - 2.0, 0.18, 0x433d3a);
      builder.addLocalBox('metal', frame, ftX + ftW * 0.5 + 0.05, ftY0 + 1.0, ftZ + sz, 0.12, ftH - 2.0, 0.18, 0x433d3a);
    }
    addLocalColliderBox(ctx, frame, ftX, ftY0, ftZ, ftW, ftD, flyTopY);

    // 4. SIGNATURE 3-TIER STEPPED GLASS HARRAH MUSIC WING ATRIUM ON WEST BAY v00..v02 (churchfinearts.jpg!)
    // Footprint stub: local x -19.3..+1.7, local z +29.4..+34.9 (21 m wide x 5.5 m deep, right in front of fly tower!)
    const atrX = -8.8;
    const [plWx, plWz] = frame.toWorld(atrX, 36.2);
    const plazaY = Math.max(h.base, groundY(ctx, plWx, plWz, h.base));
    const tiers = [
      { w: 18.6, d: 5.4, z0: 29.4, y0: plazaY, y1: Math.max(plazaY + 6.6, h.base + 7.6) },
      { w: 13.4, d: 4.2, z0: 29.4, y0: Math.max(plazaY + 6.6, h.base + 7.6), y1: Math.max(plazaY + 9.6, h.base + 10.8) },
      { w: 8.6,  d: 3.1, z0: 29.4, y0: Math.max(plazaY + 9.6, h.base + 10.8), y1: Math.max(plazaY + 12.2, h.base + 13.5) },
    ];
    // Concrete lobby base plinth under stepped atrium
    builder.addLocalBox('matte', frame, atrX, h.foundationY, 32.1, 19.2, (plazaY + 0.35) - h.foundationY, 5.8, concHex);
    for (let t = 0; t < tiers.length; t++) {
      const tr = tiers[t];
      const cz = tr.z0 + tr.d * 0.5;
      const th = tr.y1 - tr.y0;
      // Glazed atrium cube
      builder.addLocalBox('glass', frame, atrX, tr.y0, cz, tr.w, th - 0.24, tr.d, glassHex);
      // Crisp anodized bronze-silver top frame fascia & vertical curtain-wall mullions
      builder.addLocalBox('metal', frame, atrX, tr.y1 - 0.24, cz, tr.w + 0.28, 0.28, tr.d + 0.28, frameMetalHex);
      const cols = Math.max(3, Math.round(tr.w / 3.2));
      for (let c = 0; c <= cols; c++) {
        const mx = atrX - tr.w * 0.5 + (tr.w * c) / cols;
        builder.addLocalBox('metal', frame, mx, tr.y0, tr.z0 + tr.d + 0.04, 0.14, th, 0.18, frameMetalHex);
      }
      // Mid-height horizontal transom bar
      builder.addLocalBox('metal', frame, atrX, tr.y0 + th * 0.5, tr.z0 + tr.d + 0.04, tr.w + 0.08, 0.12, 0.18, frameMetalHex);
    }
    // Cantilevered flat metal entrance canopies over glass double doors + approach plaza steps (churchfinearts.jpg!)
    builder.addLocalBox('metal', frame, atrX + 2.8, plazaY + 3.0, 35.4, 7.2, 0.20, 1.8, frameMetalHex);
    const [sx, sz] = frame.toWorld(atrX, 37.0);
    const sBot = Math.min(plazaY - 0.5, groundY(ctx, sx, sz, plazaY));
    addLocalStairs(builder, frame, atrX, sBot - 0.2, plazaY + 0.35, 35.0, 12.0, 2.2, 4, concHex, 1, ctx, true);

    // 5. Mid-century horizontal ribbon windows & aluminum mullions along the main academic exterior walls
    const f1Y = baseTop + 1.1;
    const f2Y = baseTop + 4.9;
    for (const edge of frame.edges) {
      if (edge.len < 6.0) continue;
      const [emx, emz] = frame.toLocal(edge.mx, edge.mz);
      // Skip the Harrah Music Wing atrium stub & its immediate solid brick title wall
      if (emz > 28.5 && emx > -20 && emx < 22) continue;
      stampEdgeWindows(builder, edge, {
        yFloors: [f1Y, f2Y],
        winH: 2.05,
        winW: 2.4,
        spacing: 4.8,
        margin: 2.2,
        glassHex,
        frameHex: frameMetalHex,
        sillHex: concHex,
        mullionV: 1,
        mullionH: 0,
      });
    }

    return builder.build();
  },
};
