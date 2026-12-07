import * as THREE from 'three';
import {
  RealLandmarkBuilder,
  analyzeFootprint,
  resolveArea,
  resolveBuilding,
  computeEntrance,
  groundY,
  addUNRLamp,
  addUNRBench,
} from './arch.js';

/**
 * Build a continuous, terrain-conforming sloped paved ribbon (top face + sloped side skirts)
 * with exact physical meter UVs (1.0 UV = 1.0 m) so walkways hug the sloping Quad seamlessly
 * with zero stair-stepping or floating box seams.
 */
function addTerrainRibbon(builder, ctx, frame, matId, x0, z0, x1, z1, width, liftY, skirtDepth, segs) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const totalLen = Math.hypot(dx, dz);
  if (totalLen < 0.05) return;
  const tx = dx / totalLen;
  const tz = dz / totalLen;
  // Perpendicular right vector in local XZ
  const rx = -tz;
  const rz = tx;
  const hw = width * 0.5;

  const pos = [];
  const uvs = [];
  const pushTri = (a, b, c, ua, va, ub, vb, uc, vc) => {
    pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(ua, va, ub, vb, uc, vc);
  };

  // Sample terrain along both left and right edges at every station
  const stations = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const dist = t * totalLen;
    const cx = x0 + dx * t;
    const cz = z0 + dz * t;
    const lx = cx - rx * hw, lz = cz - rz * hw;
    const px = cx + rx * hw, pz = cz + rz * hw;
    const [wlx, wlz] = frame.toWorld(lx, lz);
    const [wpx, wpz] = frame.toWorld(px, pz);
    const [wcx, wcz] = frame.toWorld(cx, cz);
    const gl = groundY(ctx, wlx, wlz, 0);
    const gp = groundY(ctx, wpx, wpz, 0);
    const gc = groundY(ctx, wcx, wcz, 0);
    // Use max of local cross-section + gentle crown so center never dips under convex terrain
    const yl = Math.max(gl, gc - 0.03) + liftY;
    const yp = Math.max(gp, gc - 0.03) + liftY;
    stations.push({
      dist,
      LT: [wlx, yl, wlz],
      RT: [wpx, yp, wpz],
      LB: [wlx, yl - skirtDepth, wlz],
      RB: [wpx, yp - skirtDepth, wpz],
    });
  }

  for (let i = 0; i < segs; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    // Top face (upward +Y winding)
    pushTri(s0.LT, s0.RT, s1.RT, 0, s0.dist, width, s0.dist, width, s1.dist);
    pushTri(s0.LT, s1.RT, s1.LT, 0, s0.dist, width, s1.dist, 0, s1.dist);
    // Left curb skirt (outward -R)
    pushTri(s0.LT, s1.LT, s1.LB, s0.dist, skirtDepth, s1.dist, skirtDepth, s1.dist, 0);
    pushTri(s0.LT, s1.LB, s0.LB, s0.dist, skirtDepth, s1.dist, 0, s0.dist, 0);
    // Right curb skirt (outward +R)
    pushTri(s1.RT, s0.RT, s0.RB, s1.dist, skirtDepth, s0.dist, skirtDepth, s0.dist, 0);
    pushTri(s1.RT, s0.RB, s1.RB, s1.dist, skirtDepth, s0.dist, 0, s1.dist, 0);
  }
  // End caps
  const first = stations[0];
  const last = stations[segs];
  pushTri(first.RT, first.LT, first.LB, width, skirtDepth, 0, skirtDepth, 0, 0);
  pushTri(first.RT, first.LB, first.RB, width, skirtDepth, 0, 0, width, 0);
  pushTri(last.LT, last.RT, last.RB, 0, skirtDepth, width, skirtDepth, width, 0);
  pushTri(last.LT, last.RB, last.LB, 0, skirtDepth, width, 0, 0, 0);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  builder.add(matId, g, { skipMeterUV: true });
  g.dispose();
}

export const THE_QUAD_REAL = {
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
    const [x, z] = frame.toWorld(0, frame.hd - 14.0);
    const [tx, tz] = frame.toWorld(0, -frame.hd);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    const area = areas.find(a => a.id === 'w354410223') || resolveArea(ctx, ['the quad', 'historic quadrangle', 'quad'], ['lawn', 'garden', 'paved']);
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
          ring = [[cx + hw, zSouth], [cx + hw, zNorth], [cx - hw, zNorth], [cx - hw, zSouth]];
        }
      }
    }
    if (!ring) return null;

    const builder = new RealLandmarkBuilder(ctx, 'the-quad');
    // Align along true Quad NNW-SSE axis (+z = South toward Morrill Hall, -z = North toward Mackay Mines)
    const frame = analyzeFootprint(ring, [0.21, 0.98]);
    const hw = frame.hw;
    const hd = frame.hd;
    const pathW = 3.25;
    const walkX = Math.max(12, hw - 1.5);

    // 1. Continuous Terrain-Conforming Brushed Concrete Perimeter Walkways + Brick Bands (Unr_campus.JPG!)
    const zMin = -hd + 2.0;
    const zMax =  hd - 2.0;
    const bandCount = Math.max(6, Math.round((zMax - zMin) / 7.2));

    for (const side of [-1, 1]) {
      const wx = side * walkX;
      addTerrainRibbon(builder, ctx, frame, 'sidewalk_concrete', wx, zMin, wx, zMax, pathW, 0.032, 0.22, 32);
      // Flush granite edge border separating walkway from lawn (matching east-quad-photosphere-2019.jpg!)
      const curbX = side * (walkX - pathW * 0.5 - 0.11);
      addTerrainRibbon(builder, ctx, frame, 'granite', curbX, zMin + 1.5, curbX, zMax - 1.5, 0.22, 0.038, 0.24, 32);

      // Flush sloped transverse red-brick paver cross-bands every ~7m along both Quad walkways (Unr_campus.JPG!)
      for (let bi = 0; bi <= bandCount; bi++) {
        const lz = zMin + 1.8 + (zMax - zMin - 3.6) * (bi / bandCount);
        addTerrainRibbon(builder, ctx, frame, 'brick_pavers', wx, lz - 0.56, wx, lz + 0.56, pathW + 0.04, 0.040, 0.16, 2);
      }
    }

    // North brick-paver promenade (tying into Mackay Statue terrace) & South concrete promenade (by Morrill)
    addTerrainRibbon(builder, ctx, frame, 'brick_pavers', -walkX - pathW * 0.5, -hd + 2.2, walkX + pathW * 0.5, -hd + 2.2, pathW + 0.7, 0.042, 0.24, 20);
    addTerrainRibbon(builder, ctx, frame, 'sidewalk_concrete', -walkX - pathW * 0.5, hd - 2.2, walkX + pathW * 0.5, hd - 2.2, pathW + 0.4, 0.042, 0.24, 20);

    // Subtle historic cut-sandstone low corner plinth markers at the 4 Quad lawn corners
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * (walkX - pathW * 0.5 - 0.45);
        const lz = sz * (hd - 4.4);
        const [wx, wz] = frame.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox('granite', frame, lx, gy - 0.15, lz, 0.76, 0.22, 0.76);
        builder.addLocalBox('sandstone', frame, lx, gy + 0.07, lz, 0.64, 0.58, 0.64);
        builder.addLocalBox('granite', frame, lx, gy + 0.65, lz, 0.78, 0.11, 0.78);
      }
    }

    // 2. Classic UNR Fluted Cast-Iron Acorn-Globe Lampposts + Slatted Wood-and-Iron Benches
    //    (Note: Trees are built by T5 from trees.bin with real bark & leaf cards!)
    const walkSpan = Math.max(30, frame.d - 16);
    const lampCount = Math.max(5, Math.min(9, Math.round(walkSpan / 17.5)));
    for (const side of [-1, 1]) {
      for (let i = 0; i < lampCount; i++) {
        const t = lampCount === 1 ? 0.5 : (i + 0.5) / lampCount;
        const lz = -hd + 7.5 + t * (frame.d - 15);
        // Place lamppost cleanly on inner lawn-side margin of the perimeter walkway (Unr_campus.JPG!)
        const lampLx = side * (walkX - pathW * 0.5 - 0.62);
        const [lxW, lzW] = frame.toWorld(lampLx, lz);
        addUNRLamp(builder, lxW, groundY(ctx, lxW, lzW, 0), lzW, 4.25);

        // Place brick bench pad + slatted wood/iron campus bench on outer walkway edge facing the Quad lawn
        if (i % 2 === 0) {
          const benchLx = side * (walkX + pathW * 0.5 + 0.72);
          const benchLz = lz + 2.4;
          const [bxW, bzW] = frame.toWorld(benchLx, benchLz);
          const bgy = groundY(ctx, bxW, bzW, 0);
          builder.addLocalBox('brick_pavers', frame, benchLx, bgy - 0.08, benchLz, 1.35, 0.13, 2.45);
          const rotY = frame.rotY + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
          addUNRBench(builder, bxW, bgy + 0.04, bzW, rotY);
        }
      }
    }

    // 3. Historic Sierra-Profile Granite Memorial Bench Alcove near South-West Quad edge (3162493930_.jpg!)
    //    (Placed cleanly outside the south walkway edge, clear of open lawn & hunt spots)
    const memLx = -walkX + 2.6;
    const memLz = hd - 5.4;
    const [mxW, mzW] = frame.toWorld(memLx, memLz);
    const mgy = groundY(ctx, mxW, mzW, 0);
    // Brick seating pad
    builder.addLocalBox('brick_pavers', frame, memLx, mgy - 0.08, memLz, 5.4, 0.12, 3.6);
    // Low granite memorial backdrop slab + two curved/angled granite benches
    builder.addLocalBox('granite', frame, memLx, mgy + 0.02, memLz + 1.15, 4.4, 1.18, 0.28);
    builder.addLocalBox('granite', frame, memLx, mgy + 1.18, memLz + 1.15, 2.2, 0.36, 0.28);
    for (const s of [-1, 1]) {
      const bx = memLx + s * 1.45;
      const bz = memLz - 0.45;
      builder.addLocalBox('granite', frame, bx, mgy + 0.02, bz, 1.65, 0.42, 0.48, s * 0.25);
      builder.addLocalBox('granite', frame, bx, mgy + 0.44, bz, 1.78, 0.10, 0.58, s * 0.25);
    }

    return builder.build();
  },
};
