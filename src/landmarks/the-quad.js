import {
  LandmarkBuilder,
  analyzeFootprint,
  resolveArea,
  resolveBuilding,
  computeEntrance,
  groundY,
  addCampusLamp,
  addParkBench,
  addStylisedTree,
  tintHex,
  mixHex,
} from './lib.js';

export const THE_QUAD = {
  id: 'the-quad',
  name: 'The Quad',
  replaces: [],
  keepCollider: true,
  find: { name: 'The Quad', areaId: 'w354410223' },
  photo: 'https://commons.wikimedia.org/wiki/File:University_of_Nevada_Quad,_2009-11-08.JPG',

  entrance(ctx) {
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    const area = areas.find(a => a.id === 'w354410223') || resolveArea(ctx, ['the quad', 'historic quadrangle', 'quad'], ['lawn', 'garden', 'paved']);
    if (!area || !area.ring || area.ring.length < 3) return null;
    const frame = analyzeFootprint(area.ring, [0.21, 0.98]);
    // Stand on the open south Quad lawn looking NNW down the elm-lined axis toward Mackay School of Mines!
    const [x, z] = frame.toWorld(0, frame.hd - 14.0);
    const [tx, tz] = frame.toWorld(0, -frame.hd);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    // Resolve real Quad lawn area w354410223 from world.areas, OR derive span between Morrill Hall & Mackay Mines.
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    let area = areas.find(a => a.id === 'w354410223') || resolveArea(ctx, ['the quad', 'historic quadrangle', 'quad'], ['lawn', 'garden', 'paved']);
    let ring = area && area.ring && area.ring.length >= 3 ? area.ring : null;

    if (!ring) {
      const morrill = resolveBuilding(ctx, { replaces: ['w354410145'], find: { name: 'Morrill Hall' } });
      const mackay = resolveBuilding(ctx, { replaces: ['w354410110'], find: { name: 'Mackay Mines', aliases: ['Mackay School of Mines'] } });
      if (morrill && mackay) {
        const mf = analyzeFootprint(morrill.fp, [0.21, 0.98]);
        const kf = analyzeFootprint(mackay.fp, [0.21, 0.98]);
        const cx = (mf.cx + kf.cx) * 0.5;
        const zSouth = mf.cz - mf.hd - 7.0;
        const zNorth = kf.cz + kf.hd + 14.0;
        const hw = 24;
        if (zSouth > zNorth + 20) {
          ring = [
            [cx + hw, zSouth],
            [cx + hw, zNorth],
            [cx - hw, zNorth],
            [cx - hw, zSouth],
          ];
        }
      }
    }
    if (!ring) return null;

    const builder = new LandmarkBuilder(ctx, 'the-quad');
    const pal = builder.pal;
    // Align frame along the Quad's true NNW-SSE axis (+0.21, +0.98 = South toward Morrill Hall).
    const frame = analyzeFootprint(ring, [0.21, 0.98]);

    const curbHex = tintHex(pal.concreteWarm, 0.96);
    const pathHex = pal.path;
    const brickPaverHex = mixHex(pal.brick, pal.brickDark, 0.35);
    const grassEdgeHex = tintHex(pal.grass, 0.96);

    const hw = frame.hw;
    const hd = frame.hd;
    const pathW = 3.2;

    // Helper: drape segmented rectangular strip cleanly onto terrain slope so it never floats or z-fights.
    const drapeStrip = (lx, zStart, zEnd, width, thickness, hex, segs = 14) => {
      const len = zEnd - zStart;
      const step = len / segs;
      for (let i = 0; i < segs; i++) {
        const lz = zStart + (i + 0.5) * step;
        const [wx, wz] = frame.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox('matte', frame, lx, gy - 0.08, lz, width, thickness + 0.12, Math.abs(step) + 0.12, hex);
      }
    };

    const drapeCrossStrip = (lz, xStart, xEnd, depth, thickness, hex, segs = 8) => {
      const len = xEnd - xStart;
      const step = len / segs;
      for (let i = 0; i < segs; i++) {
        const lx = xStart + (i + 0.5) * step;
        const [wx, wz] = frame.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox('matte', frame, lx, gy - 0.08, lz, Math.abs(step) + 0.12, thickness + 0.12, depth, hex);
      }
    };

    // 1. Crisp Jeffersonian perimeter concrete paths & stone curbing flanking the wide open central lawn
    const walkX = Math.max(12, hw - 1.4);
    for (const side of [-1, 1]) {
      // Perimeter walkway surface
      drapeStrip(side * walkX, -hd + 2, hd - 2, pathW, 0.06, pathHex, 18);
      // Inner stone lawn curb separating path from the central green lawn
      drapeStrip(side * (walkX - pathW * 0.5 - 0.16), -hd + 3.5, hd - 3.5, 0.32, 0.16, curbHex, 18);
    }

    // North & South cross walkways + subtle central cross-path near the south third
    drapeCrossStrip(-hd + 2.2, -walkX - pathW * 0.5, walkX + pathW * 0.5, pathW + 0.6, 0.07, brickPaverHex, 10);
    drapeCrossStrip(hd - 2.2, -walkX - pathW * 0.5, walkX + pathW * 0.5, pathW + 0.4, 0.07, pathHex, 10);

    // Subtle raised lawn border plinths at the 4 corners of the inner Quad rectangle (historic stone corner markers)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * (walkX - pathW * 0.5 - 0.35);
        const lz = sz * (hd - 4.2);
        const [wx, wz] = frame.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox('matte', frame, lx, gy - 0.1, lz, 0.72, 0.78, 0.72, pal.sandstone);
        builder.addLocalBox('matte', frame, lx, gy + 0.68, lz, 0.84, 0.12, 0.84, pal.trim);
      }
    }

    // 2. Signature double rows of towering American Elms tightly lining EAST and WEST borders
    // Strictly outside the central open lawn to preserve the historic Morrill <-> Mackay vista!
    const treeSpan = Math.max(30, frame.d - 16);
    const treeCount = Math.max(6, Math.min(13, Math.round(treeSpan / 11.5)));
    const treeX = walkX + pathW * 0.5 + 1.8;

    for (const side of [-1, 1]) {
      for (let i = 0; i < treeCount; i++) {
        const t = treeCount === 1 ? 0.5 : i / (treeCount - 1);
        const lz = -hd + 8 + t * treeSpan;
        const lx = side * treeX;
        const [wx, wz] = frame.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        const seed = (side > 0 ? 100 : 200) + i * 7;
        const treeH = 14.5 + ((i * 19 + (side > 0 ? 3 : 0)) % 5) * 0.85;
        const treeR = 5.4 + ((i * 13) % 4) * 0.45;
        addStylisedTree(builder, wx, gy, wz, treeH, treeR, 'elm', seed);
      }
    }

    // 3. Historic UNR black-iron globe lampposts + wooden campus benches along both east & west paths
    const lampCount = Math.max(4, Math.min(8, Math.round(treeSpan / 19)));
    for (const side of [-1, 1]) {
      for (let i = 0; i < lampCount; i++) {
        const t = lampCount === 1 ? 0.5 : (i + 0.5) / lampCount;
        const lz = -hd + 7 + t * (frame.d - 14);
        const lampLx = side * (walkX - pathW * 0.5 - 0.45);
        const [lxW, lzW] = frame.toWorld(lampLx, lz);
        addCampusLamp(builder, lxW, groundY(ctx, lxW, lzW, 0), lzW, 4.1);

        // Place a campus bench facing inward toward the Quad lawn next to alternating lamps
        if (i % 2 === 0) {
          const benchLx = side * (walkX + pathW * 0.5 + 0.55);
          const [bxW, bzW] = frame.toWorld(benchLx, lz + 2.2);
          const rotY = frame.rotY + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
          addParkBench(builder, bxW, groundY(ctx, bxW, bzW, 0), bzW, rotY);
        }
      }
    }

    // Subtle decorative flowerbed strips at the north and south ends of the lawn
    for (const sz of [-1, 1]) {
      const lz = sz * (hd - 4.4);
      const [wx, wz] = frame.toWorld(0, lz);
      const gy = groundY(ctx, wx, wz, 0);
      builder.addLocalBox('matte', frame, 0, gy - 0.05, lz, 8.0, 0.24, 1.5, grassEdgeHex);
    }

    return builder.build();
  },
};
