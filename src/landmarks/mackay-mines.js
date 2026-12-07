import * as THREE from 'three';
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

export const MACKAY_MINES = {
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
    const portFrontZ = frame.hd + 4.3;
    let statLx = 0, statZ = portFrontZ + 6.4;
    const places = ctx && ctx.world && Array.isArray(ctx.world.places) ? ctx.world.places : [];
    const statuePoi = places.find(p => p.kind === 'poi' && p.name && p.name.toLowerCase().includes('john mackay'));
    if (statuePoi && Number.isFinite(statuePoi.x) && Number.isFinite(statuePoi.z)) {
      const [plx, plz] = frame.toLocal(statuePoi.x, statuePoi.z);
      if (Math.hypot(plx, plz - portFrontZ) < 35) { statLx = plx; statZ = plz; }
    }
    // Stand just south of John Mackay statue looking NNW across the statue to the 4-column classical portico!
    const [x, z] = frame.toWorld(statLx, statZ + 7.5);
    const [tx, tz] = frame.toWorld(0, frame.hd);
    return computeEntrance(ctx, x, z, tx, tz);
  },

  build(ctx) {
    const b = resolveBuilding(ctx, this);
    if (!b || !b.fp || b.fp.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'mackay-mines');
    const pal = builder.pal;
    // Main classical 4-column portico + John Mackay statue face SSE (+0.20, +0.98) directly down the Quad!
    const frame = analyzeFootprint(b.fp, [0.20, 0.98]);
    const h = buildingHeights(b, { wallH: 11.1, roofH: 3.4 });

    const brickHex = mixHex(pal.brick, pal.brickDark, 0.36); // deep heritage red brick
    const stoneHex = mixHex(pal.sandstone, pal.concreteWarm, 0.38); // warm Indiana limestone/sandstone
    const graniteHex = mixHex(pal.concrete, pal.trim, 0.35);
    const trimHex = pal.trim;
    const copperGreenHex = 0x5c9681; // bright luminous patinated verdigris green copper roof (mackay_mines_1.jpg!)
    const copperRibHex = 0x457564;
    const woodDoorHex = 0x7c4a26;
    const glassHex = pal.glassDark;
    const bronzeHex = 0x2d3532; // dark patinated Borglum bronze

    const baseTop = h.base + 1.05;
    const eaveY = h.eave;
    const roofTop = Math.max(h.top, eaveY + 2.8);

    // 1. Granite water-table base + main 2-story brick masonry shell (exact real OSM footprint)
    const baseGeom = extrudeFootprint(frame.ring, h.foundationY, baseTop, b.holes, -0.14);
    builder.add('matte', baseGeom, graniteHex);
    baseGeom?.dispose();

    const wallGeom = extrudeFootprint(frame.ring, baseTop, eaveY - 0.72, b.holes, 0);
    builder.add('matte', wallGeom, brickHex, { grad: { y0: baseTop, y1: eaveY, lo: 0.92, hi: 1.02 } });
    wallGeom?.dispose();

    // Classical limestone frieze & projecting cornice wrapping the entire roof eave
    const friezeGeom = extrudeFootprint(frame.ring, eaveY - 0.72, eaveY - 0.28, b.holes, -0.12);
    builder.add('matte', friezeGeom, stoneHex);
    friezeGeom?.dispose();

    const corniceGeom = extrudeFootprint(frame.ring, eaveY - 0.28, eaveY + 0.06, b.holes, -0.46);
    builder.add('matte', corniceGeom, tintHex(stoneHex, 1.04));
    corniceGeom?.dispose();

    // 2. Iconic Verdigris Green Patinated Copper Hipped Roof
    const roofInset = Math.min(4.8, Math.min(frame.w, frame.d) * 0.34);
    const roofGeom = buildTaperedShell(frame.ring, eaveY + 0.05, roofTop, -0.25, roofInset, true);
    builder.add('metal', roofGeom, copperGreenHex, { grad: { y0: eaveY, y1: roofTop, lo: 0.92, hi: 1.06 } });
    roofGeom?.dispose();

    // Copper ridge flashing & subtle standing-seam ribs along the long south/north slopes
    const ridgeLen = Math.max(4, frame.w - roofInset * 2.1);
    builder.addLocalBox('metal', frame, 0, roofTop - 0.04, 0, ridgeLen, 0.22, 0.28, copperRibHex);

    // 3. Monumental South Classical Portico (4 smooth Tuscan/Doric stone columns + triangular pediment)
    const portW = Math.min(14.4, frame.w * 0.40);
    const portD = 4.3;
    const portFrontZ = frame.hd + portD;
    const portMidZ = frame.hd + portD * 0.5;

    // Wide granite portico podium & 5-step monumental approach stairs
    const podiumY = baseTop + 0.12;
    builder.addLocalBox('matte', frame, 0, h.foundationY, portMidZ, portW + 1.1, podiumY - h.foundationY, portD + 0.5, graniteHex);
    const [sx, sz] = frame.toWorld(0, portFrontZ + 1.2);
    const stepBaseY = Math.min(h.base, groundY(ctx, sx, sz, h.base));
    addLocalStairs(builder, frame, 0, stepBaseY - 0.2, podiumY, portFrontZ + 0.25, portW + 1.4, 2.1, 5, graniteHex, 1, ctx, true);

    // 4 smooth colossal Tuscan/Doric columns (matching mackay_mines_1.jpg exactly!)
    const entabY = eaveY - 1.15;
    const colBaseY = podiumY;
    const colH = entabY - colBaseY;
    const colZ = portFrontZ - 0.65;
    const colFrac = [-0.43, -0.145, 0.145, 0.43];

    for (const f of colFrac) {
      const lx = f * portW;
      // Square plinth + torus Attic base
      builder.addLocalBox('matte', frame, lx, colBaseY, colZ, 1.38, 0.34, 1.38, stoneHex);
      builder.addLocalCyl('matte', frame, lx, colBaseY + 0.34, colZ, 0.60, 0.68, 0.24, 16, stoneHex);
      // Smooth tapered shaft
      builder.addLocalCyl('matte', frame, lx, colBaseY + 0.58, colZ, 0.46, 0.56, Math.max(1.5, colH - 1.12), 16, stoneHex);
      // Echinus & square abacus capital
      builder.addLocalCyl('matte', frame, lx, entabY - 0.54, colZ, 0.64, 0.47, 0.26, 16, stoneHex);
      builder.addLocalBox('matte', frame, lx, entabY - 0.28, colZ, 1.36, 0.28, 1.36, stoneHex);
    }
    // Engagement pilasters against the brick front wall behind the outer columns
    for (const f of [-0.43, 0.43]) {
      builder.addLocalBox('matte', frame, f * portW, colBaseY, frame.hd + 0.15, 1.15, colH, 0.45, stoneHex);
    }

    // Classical architrave, plain architectural frieze, and deep projecting triangular pediment
    builder.addLocalBox('matte', frame, 0, entabY, portMidZ + 0.1, portW + 0.6, 1.18, portD + 0.6, stoneHex);
    builder.addLocalBox('matte', frame, 0, entabY + 1.14, portMidZ + 0.12, portW + 1.1, 0.26, portD + 1.0, tintHex(stoneHex, 1.05));

    const pedH = Math.min(3.0, portW * 0.205);
    const pedY = entabY + 1.38;
    // Recessed pediment tympanum & proud raking cornice frame
    builder.addLocalTriPrism('matte', frame, 0, pedY, portMidZ + 0.1, portW + 0.8, pedH, portD + 0.6, stoneHex);
    builder.addLocalTriPrism('matte', frame, 0, pedY + 0.22, portFrontZ + 0.28, portW - 0.8, pedH - 0.45, 0.30, tintHex(stoneHex, 0.90));
    // Copper roof cover behind pediment
    builder.addLocalTriPrism('metal', frame, 0, pedY + 0.12, portMidZ - 0.1, portW + 0.5, pedH + 0.12, portD + 0.3, copperGreenHex);

    // Grand recessed wood double doors inside the portico
    builder.addLocalBox('matte', frame, 0, podiumY, frame.hd + 0.10, 3.1, 4.3, 0.34, stoneHex); // limestone door frame
    builder.addLocalBox('matte', frame, 0, podiumY, frame.hd + 0.18, 2.35, 3.85, 0.24, woodDoorHex); // paneled wood doors
    builder.addLocalBox('matte', frame, 0, podiumY, frame.hd + 0.24, 0.10, 3.85, 0.14, tintHex(woodDoorHex, 0.72)); // center seam

    // 4. Georgian Revival Windows: tall multi-pane 1st floor + smaller square 2nd floor
    const f1Y = baseTop + 0.55;
    const f1H = Math.min(3.2, (eaveY - baseTop) * 0.37);
    const f2Y = baseTop + (eaveY - baseTop) * 0.56;
    const f2H = Math.min(1.85, (eaveY - 0.95 - f2Y));

    // Stamp 3 exact symmetrical Georgian bays on BOTH left & right wings of the South facade (mackay_mines_1.jpg!),
    // plus rhythmic bays on East, West, and North walls!
    const wingW = Math.max(6.5, (frame.w - portW) * 0.5);
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const lx = side * (portW * 0.5 + wingW * ((i + 0.5) / 3));
        // Tall ground floor window
        builder.addLocalBox('glass', frame, lx, f1Y, frame.hd + 0.08, 1.58, f1H, 0.14, glassHex);
        builder.addLocalBox('matte', frame, lx, f1Y - 0.12, frame.hd + 0.12, 1.82, 0.15, 0.22, stoneHex);
        builder.addLocalBox('matte', frame, lx, f1Y + f1H, frame.hd + 0.12, 1.82, 0.18, 0.22, stoneHex);
        builder.addLocalBox('matte', frame, lx, f1Y + f1H * 0.48, frame.hd + 0.12, 1.58, 0.08, 0.12, trimHex);
        builder.addLocalBox('matte', frame, lx, f1Y, frame.hd + 0.12, 0.07, f1H, 0.12, trimHex);
        // Smaller square 2nd floor window directly above
        builder.addLocalBox('glass', frame, lx, f2Y, frame.hd + 0.08, 1.42, f2H, 0.14, glassHex);
        builder.addLocalBox('matte', frame, lx, f2Y - 0.12, frame.hd + 0.12, 1.66, 0.14, 0.22, stoneHex);
        builder.addLocalBox('matte', frame, lx, f2Y + f2H, frame.hd + 0.12, 1.66, 0.16, 0.22, stoneHex);
        builder.addLocalBox('matte', frame, lx, f2Y + f2H * 0.5, frame.hd + 0.12, 1.42, 0.07, 0.12, trimHex);
      }
    }
    // Flanking portico interior windows
    for (const px of [-portW * 0.29, portW * 0.29]) {
      builder.addLocalBox('glass', frame, px, f1Y + 0.2, frame.hd + 0.08, 1.65, f1H - 0.2, 0.14, glassHex);
      builder.addLocalBox('glass', frame, px, f2Y, frame.hd + 0.08, 1.45, f2H, 0.14, glassHex);
    }

    for (const edge of frame.edges) {
      const dotFront = edge.nx * frame.fx + edge.nz * frame.fz;
      if (dotFront > 0.65) continue; // South front 3+3 bays already placed
      if (edge.len > 3.0) {
        stampEdgeWindows(builder, edge, {
          yFloors: [f1Y, f2Y],
          winH: [f1H, f2H],
          winW: 1.55,
          spacing: 3.6,
          margin: 1.8,
          glassHex,
          frameHex: trimHex,
          sillHex: stoneHex,
          lintelHex: stoneHex,
          mullionV: 1,
          mullionH: 1,
        });
      }
    }

    // =========================================================================
    // 5. JOHN WILLIAM MACKAY STATUE (Gutzon Borglum, 1908) in front of portico
    // Use real OSM POI "John Mackay" (n4749931955) when present in ctx.world.places!
    // =========================================================================
    const places = ctx && ctx.world && Array.isArray(ctx.world.places) ? ctx.world.places : [];
    const statuePoi = places.find(p => p.kind === 'poi' && p.name && p.name.toLowerCase().includes('john mackay'));
    let statLx = 0;
    let statZ = portFrontZ + 6.4;
    if (statuePoi && Number.isFinite(statuePoi.x) && Number.isFinite(statuePoi.z)) {
      const [plx, plz] = frame.toLocal(statuePoi.x, statuePoi.z);
      if (Math.hypot(plx, plz - portFrontZ) < 35) {
        statLx = plx;
        statZ = plz;
      }
    }
    const [statWx, statWz] = frame.toWorld(statLx, statZ);
    const statGnd = groundY(ctx, statWx, statWz, h.base);

    // Brick-paved plaza apron beneath the statue connecting to the portico steps
    const plazaW = Math.min(18.0, portW + 4.0);
    const apronLen = Math.max(8.2, Math.abs(statZ - portFrontZ) + 4.0);
    builder.addLocalBox('matte', frame, statLx * 0.5, statGnd - 0.12, (portFrontZ + statZ) * 0.5 + 1.0, plazaW, 0.18, apronLen, mixHex(pal.brick, pal.brickDark, 0.45));

    // Two low chamfered stone bollard markers flanking the statue (visible in mackay_mines_1.jpg)
    for (const sx of [-3.3, 3.3]) {
      builder.addLocalCyl('matte', frame, statLx + sx, statGnd, statZ + 1.1, 0.55, 0.82, 0.55, 6, graniteHex);
    }

    // 2-step granite base + tapered granite pedestal + bronze relief plaque
    const pY0 = statGnd + 0.05;
    builder.addLocalBox('matte', frame, statLx, pY0, statZ, 2.7, 0.22, 2.7, graniteHex);
    builder.addLocalBox('matte', frame, statLx, pY0 + 0.22, statZ, 2.05, 0.24, 2.05, tintHex(graniteHex, 1.03));
    const pedBaseY = pY0 + 0.46;
    const pedShaftH = 2.05;
    // Tapered 4-sided granite pedestal shaft
    const pedRing = [
      frame.toWorld(statLx + 0.66, statZ + 0.66),
      frame.toWorld(statLx + 0.66, statZ - 0.66),
      frame.toWorld(statLx - 0.66, statZ - 0.66),
      frame.toWorld(statLx - 0.66, statZ + 0.66),
    ];
    const pedGeom = buildTaperedShell(pedRing, pedBaseY, pedBaseY + pedShaftH, 0, 0.12, true);
    builder.add('matte', pedGeom, tintHex(stoneHex, 0.96));
    pedGeom?.dispose();

    // Bronze globe/Western-hemisphere relief plaque on the south front of the granite pedestal
    builder.addLocalBox('metal', frame, statLx, pedBaseY + 1.12, statZ + 0.59, 0.68, 0.62, 0.08, 0x4c4236);

    // Bronze statue figure (standing miner holding silver ore in right hand & pickaxe in left hand!)
    const figY = pedBaseY + pedShaftH;
    // Rocky bronze base slab
    builder.addLocalBox('metal', frame, statLx, figY, statZ, 1.02, 0.16, 0.92, bronzeHex);
    // Boots & legs (slight contrapposto stance)
    builder.addLocalCyl('metal', frame, statLx - 0.17, figY + 0.16, statZ + 0.04, 0.11, 0.12, 1.12, 8, bronzeHex);
    builder.addLocalCyl('metal', frame, statLx + 0.17, figY + 0.16, statZ - 0.03, 0.11, 0.12, 1.12, 8, bronzeHex);
    // Pelvis & sculpted shirt torso
    builder.addLocalBox('metal', frame, statLx, figY + 1.22, statZ, 0.56, 0.82, 0.34, bronzeHex);
    // Shoulders
    builder.addLocalSphere('metal', frame, statLx - 0.30, figY + 1.94, statZ, 0.15, 0.14, 0.15, 8, 6, bronzeHex);
    builder.addLocalSphere('metal', frame, statLx + 0.30, figY + 1.94, statZ, 0.15, 0.14, 0.15, 8, 6, bronzeHex);
    // Neck & head looking proudly down the Quad
    builder.addLocalCyl('metal', frame, statLx, figY + 2.02, statZ, 0.09, 0.11, 0.16, 8, bronzeHex);
    builder.addLocalSphere('metal', frame, statLx, figY + 2.30, statZ + 0.02, 0.16, 0.20, 0.17, 10, 8, bronzeHex);
    // Right arm (viewer's left, lx < 0 when facing +z): bent upward holding silver ore specimen!
    builder.addLocalCyl('metal', frame, statLx - 0.34, figY + 1.56, statZ + 0.04, 0.08, 0.09, 0.42, 7, bronzeHex);
    builder.addLocalCyl('metal', frame, statLx - 0.34, figY + 1.58, statZ + 0.20, 0.07, 0.08, 0.34, 7, bronzeHex);
    builder.addLocalSphere('metal', frame, statLx - 0.34, figY + 1.76, statZ + 0.30, 0.09, 0.08, 0.09, 6, 5, 0x6f7b78);
    // Left arm (viewer's right, lx > 0): reaching down to grip the pickaxe handle
    builder.addLocalCyl('metal', frame, statLx + 0.34, figY + 1.32, statZ + 0.04, 0.08, 0.09, 0.64, 7, bronzeHex);
    // Iconic diagonal miner's pickaxe resting from his left hand down to the bronze base!
    const pickG = new THREE.CylinderGeometry(0.032, 0.032, 1.32, 6);
    pickG.rotateZ(0.18);
    builder.add('metal', pickG, bronzeHex, { matrix: frame.localMatrix(statLx + 0.42, figY + 0.78, statZ + 0.08) });
    pickG.dispose();
    // Curved pickaxe iron head resting at the bottom
    builder.addLocalBox('metal', frame, statLx + 0.48, figY + 0.16, statZ + 0.08, 0.56, 0.08, 0.08, bronzeHex, 0.35);

    // Collider for the statue pedestal so the player walks around or jumps onto it
    addLocalColliderBox(ctx, frame, statLx, pY0, statZ, 2.7, 2.7, figY + 2.5);

    return builder.build();
  },
};
