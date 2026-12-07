import * as THREE from 'three';
import {
  LandmarkBuilder,
  ensureCCW,
  ensureCW,
  offsetRing,
  polygonCentroid,
  analyzeFootprint,
  resolveArea,
  computeEntrance,
  groundY,
  addCampusLamp,
  addParkBench,
  addStylisedTree,
  tintHex,
  mixHex,
} from './lib.js';

function pointInRingXZ(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    const intersect = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export const MANZANITA_LAKE = {
  id: 'manzanita-lake',
  name: 'Manzanita Lake',
  replaces: [],
  keepCollider: true,
  find: { name: 'Manzanita Lake', areaId: 'r3750573' },
  photo: 'https://commons.wikimedia.org/wiki/File:UN_RENO.jpg',

  entrance(ctx) {
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    const area = areas.find(a => a.id === 'r3750573') || resolveArea(ctx, ['manzanita lake'], ['water']);
    if (!area || !area.ring || area.ring.length < 3) return null;
    const outer = ensureCCW(area.ring);
    const frame = analyzeFootprint(outer, [0, 1]);
    const [cx, cz] = polygonCentroid(outer);
    let bestEdge = null, bestScore = -Infinity;
    for (const edge of frame.edges) {
      const score = edge.nx * 0.65 + edge.nz * 0.75 + Math.min(edge.len, 18) * 0.1;
      if (edge.len > 6 && score > bestScore) { bestScore = score; bestEdge = edge; }
    }
    if (!bestEdge) return computeEntrance(ctx, cx + frame.hw + 8, cz + 10, cx, cz);
    // Stand cleanly on the walkable SE shoreline bank behind the timber overlook pier, facing across the lake & fountains!
    const x = bestEdge.mx + bestEdge.nx * 6.0;
    const z = bestEdge.mz + bestEdge.nz * 6.0;
    return computeEntrance(ctx, x, z, cx, cz);
  },

  build(ctx) {
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    const area = areas.find(a => a.id === 'r3750573') || resolveArea(ctx, ['manzanita lake'], ['water']);
    if (!area || !area.ring || area.ring.length < 3) return null;

    const builder = new LandmarkBuilder(ctx, 'manzanita-lake');
    const pal = builder.pal;

    const outer = ensureCCW(area.ring);
    const holes = (area.holes || []).map(h => ensureCW(h)).filter(h => h.length >= 3);

    // Use exact water surface elevation computed by engine's createWater (area._level),
    // or match its exact 30th-percentile interior height formula when running in sandbox!
    let waterY;
    if (Number.isFinite(area._level)) {
      waterY = area._level;
    } else {
      let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      for (const [x, z] of outer) {
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (z < minz) minz = z; if (z > maxz) maxz = z;
      }
      const hs = [];
      const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
      for (let x = minx; x <= maxx; x += step) {
        for (let z = minz; z <= maxz; z += step) {
          if (pointInRingXZ(x, z, outer)) hs.push(groundY(ctx, x, z, 0));
        }
      }
      if (!hs.length) for (const [x, z] of outer) hs.push(groundY(ctx, x, z, 0));
      hs.sort((p, q) => p - q);
      waterY = hs[Math.floor(hs.length * 0.3)] + 0.15;
    }

    const cobbleHex = mixHex(pal.concrete, 0x9b968e, 0.55);   // river-cobble riprap slope (manzanita_1.jpg!)
    const boulderA = mixHex(pal.concreteWarm, 0xb8a890, 0.5); // pale Sierra granite boulders
    const boulderB = mixHex(pal.concrete, 0x8f8a82, 0.5);
    const woodHex = 0x7c5838;                                 // weathered timber overlook deck/bridge
    const woodDarkHex = 0x5c3e26;
    const ironHex = 0x2c3034;

    const hash = (i, k) => {
      const v = Math.sin(i * 91.7 + k * 213.3) * 43758.5453;
      return v - Math.floor(v);
    };

    // 1. SLOPED RIVER-COBBLE RIPRAP SHORELINE & GRANITE BOULDERS ALONG OUTER BANK (matching manzanita_1 & manzanita_2!)
    const bankOuter = offsetRing(outer, -2.2); // slightly outside water edge onto lawn bank
    const bankInner = offsetRing(outer, 0.5);  // dipping just into shallow water edge
    const ripPos = [];
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      const o0 = bankOuter[i], o1 = bankOuter[j];
      const i0 = bankInner[i], i1 = bankInner[j];
      const yo0 = Math.max(waterY + 0.42, groundY(ctx, o0[0], o0[1], waterY) + 0.14);
      const yo1 = Math.max(waterY + 0.42, groundY(ctx, o1[0], o1[1], waterY) + 0.14);
      const yi = waterY - 0.18;
      // Upward-facing sloped riprap skirt along the water's edge
      ripPos.push(
        o0[0], yo0, o0[1],
        i1[0], yi, i1[1],
        o1[0], yo1, o1[1],
        o0[0], yo0, o0[1],
        i0[0], yi, i0[1],
        i1[0], yi, i1[1]
      );
    }
    const ripGeom = new THREE.BufferGeometry();
    ripGeom.setAttribute('position', new THREE.Float32BufferAttribute(ripPos, 3));
    ripGeom.computeVertexNormals();
    builder.add('matte', ripGeom, cobbleHex);
    ripGeom.dispose();

    // Cluster natural pale Sierra granite boulders, campus lampposts, benches & weeping willows around the perimeter!
    let perimDist = 0;
    let boulderIdx = 0;
    let propIdx = 0;
    const boulderG = new THREE.DodecahedronGeometry(1, 1);

    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.3) continue;
      // Outward normal (away from water onto shore) for CCW ring is (-dz/len, dx/len)
      const nx = -dz / len, nz = dx / len;
      const rotY = Math.atan2(-dz, dx);

      // Granite boulders every ~3.8m along the water's edge
      const bCount = Math.max(1, Math.floor(len / 3.8));
      for (let k = 0; k < bCount; k++) {
        const t = (k + 0.3 + hash(boulderIdx, 1) * 0.4) / bCount;
        const off = 0.25 + hash(boulderIdx, 2) * 1.3;
        const bx = a[0] + dx * t + nx * off;
        const bz = a[1] + dz * t + nz * off;
        const by = Math.max(waterY, groundY(ctx, bx, bz, waterY));
        const rx = 0.48 + hash(boulderIdx, 3) * 0.65;
        const ry = 0.34 + hash(boulderIdx, 4) * 0.42;
        const rz = 0.48 + hash(boulderIdx, 5) * 0.65;
        const m = new THREE.Matrix4()
          .makeRotationY(hash(boulderIdx, 6) * Math.PI * 2)
          .scale(new THREE.Vector3(rx, ry, rz))
          .setPosition(bx, by + ry * 0.32, bz);
        builder.add('matte', boulderG, boulderIdx % 2 === 0 ? boulderA : boulderB, { matrix: m });
        boulderIdx++;
      }

      // Lakeside weeping willows, evergreens, globe lampposts, and park benches spaced naturally along the shore!
      if (perimDist > propIdx * 24 + 8) {
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[1] + b[1]) * 0.5;
        const shoreX = mx + nx * 3.6;
        const shoreZ = mz + nz * 3.6;
        const gy = Math.max(waterY + 0.3, groundY(ctx, shoreX, shoreZ, waterY));

        if (propIdx % 3 === 0) {
          // Graceful weeping willow overhanging the water's edge (signature of Manzanita Lake!)
          addStylisedTree(builder, mx + nx * 2.9, gy, mz + nz * 2.9, 9.8 + hash(propIdx, 7) * 3.2, 4.6 + hash(propIdx, 8) * 1.4, 'willow', propIdx + 17);
        } else if (propIdx % 3 === 1) {
          // Campus lamppost + bench facing the lake!
          addCampusLamp(builder, mx + nx * 3.0, gy, mz + nz * 3.0, 3.9);
          addParkBench(builder, mx + nx * 3.4 + (dx / len) * 2.2, gy, mz + nz * 3.4 + (dz / len) * 2.2, rotY + Math.PI);
        } else {
          // Lakeside conifer or elm accent (manzanita_1.jpg)
          addStylisedTree(builder, mx + nx * 4.4, gy, mz + nz * 4.4, 11.0 + hash(propIdx, 9) * 3.5, 3.8, propIdx % 2 === 0 ? 'conifer' : 'elm', propIdx + 41);
        }
        propIdx++;
      }
      perimDist += len;
    }

    // 2. NATURAL ISLAND IN THE NORTHWEST LOBE (real OSM hole in r3750573!)
    for (let hi = 0; hi < holes.length; hi++) {
      const hRing = ensureCCW(holes[hi]); // convert island ring to CCW for outward island normals
      const [icx, icz] = polygonCentroid(hRing);
      const iy = Math.max(waterY + 0.45, groundY(ctx, icx, icz, waterY + 0.5));
      // Raised lush grassy island mound ringed with boulders
      const isFrame = analyzeFootprint(hRing, [0, 1]);
      builder.addLocalCyl('matte', isFrame, 0, waterY - 0.3, 0, Math.min(isFrame.hw, isFrame.hd) * 0.85, Math.min(isFrame.hw, isFrame.hd) * 1.05, 0.95, 16, pal.grass);
      for (let i = 0; i < hRing.length; i++) {
        const [bx, bz] = hRing[i];
        const m = new THREE.Matrix4()
          .makeRotationY(i * 1.3)
          .scale(new THREE.Vector3(0.75, 0.45, 0.65))
          .setPosition(bx, waterY + 0.22, bz);
        builder.add('matte', boulderG, i % 2 === 0 ? boulderA : boulderB, { matrix: m });
      }
      // Graceful weeping willow & duck shelter shrubs on the island!
      addStylisedTree(builder, icx, iy, icz, 10.5, 4.8, 'willow', 99 + hi);
      addStylisedTree(builder, icx + 2.5, iy, icz - 1.5, 6.2, 2.5, 'conifer', 111 + hi);
    }

    // 3. TIMBER-AND-STONE SHORELINE OVERLOOK DECK / BRIDGE PIER (on the East/South Manzanita Bowl bank!)
    const frame = analyzeFootprint(outer, [0, 1]);
    // Pick a clean accessible spot on the South-East bank facing the main open water basin
    let bestEdge = null;
    let bestScore = -Infinity;
    for (const edge of frame.edges) {
      // South-east bank edge pointing away from water (+x/+z outward normal)
      const score = edge.nx * 0.65 + edge.nz * 0.75 + Math.min(edge.len, 18) * 0.1;
      if (edge.len > 6 && score > bestScore) {
        bestScore = score;
        bestEdge = edge;
      }
    }
    if (bestEdge) {
      const deckW = 7.4;
      const deckD = 4.6;
      // Project deck slightly out over the water (-nx, -nz is INTO the lake!)
      const dx = bestEdge.mx - bestEdge.nx * 1.2;
      const dz = bestEdge.mz - bestEdge.nz * 1.2;
      const deckY = waterY + 0.62;
      const rotY = bestEdge.rotY;

      // Stone abutment wall on bank side + wooden timber pilings dipping into water
      builder.addBox('matte', bestEdge.mx + bestEdge.nx * 1.1, waterY - 0.5, bestEdge.mz + bestEdge.nz * 1.1, deckW + 0.8, 1.22, 1.4, boulderB, rotY);
      builder.addBox('matte', dx, deckY, dz, deckW, 0.22, deckD, woodHex, rotY);
      // Support pilings
      const tx = bestEdge.tx, tz = bestEdge.tz;
      for (const u of [-deckW * 0.44, 0, deckW * 0.44]) {
        for (const v of [-deckD * 0.42, deckD * 0.42]) {
          const px = dx + tx * u - bestEdge.nx * v;
          const pz = dz + tz * u - bestEdge.nz * v;
          builder.addWorldCyl('matte', px, waterY - 0.8, pz, 0.14, 0.16, 1.55, 7, woodDarkHex);
        }
      }
      // Low timber & iron viewing railings around the 3 lakeside edges
      const railY = deckY + 0.92;
      const frontX = dx - bestEdge.nx * (deckD * 0.46);
      const frontZ = dz - bestEdge.nz * (deckD * 0.46);
      builder.addBox('matte', frontX, railY, frontZ, deckW, 0.12, 0.14, woodDarkHex, rotY);
      builder.addBox('metal', frontX, deckY + 0.52, frontZ, deckW, 0.06, 0.06, ironHex, rotY);
      for (const s of [-1, 1]) {
        const sx = dx + tx * (s * deckW * 0.48);
        const sz = dz + tz * (s * deckW * 0.48);
        builder.addBox('matte', sx, railY, sz, 0.14, 0.12, deckD, woodDarkHex, rotY);
        builder.addWorldCyl('matte', frontX + tx * (s * deckW * 0.48), deckY + 0.1, frontZ + tz * (s * deckW * 0.48), 0.10, 0.10, 0.95, 6, woodDarkHex);
      }
      if (ctx && typeof ctx.addCollider === 'function') {
        ctx.addCollider({ type: 'box', x: dx, z: dz, w: deckW, d: deckD, rot: rotY, y0: waterY - 0.5, y1: deckY + 0.22 });
      }
    }

    // 4. TWO ICONIC CENTRAL AERATING WATER FOUNTAINS (seen in BOTH manzanita_1.jpg & manzanita_2.jpg!)
    // Sample candidate water points strictly inside the outer polygon and OUTSIDE any island hole!
    const [cx, cz] = polygonCentroid(outer);
    const fountainCandidates = [
      [cx + frame.rx * 4 + frame.fx * (frame.hd * 0.34), cz + frame.rz * 4 + frame.fz * (frame.hd * 0.34)],
      [cx - frame.rx * 3 - frame.fx * (frame.hd * 0.12), cz - frame.rz * 3 - frame.fz * (frame.hd * 0.12)],
      [cx, cz],
    ];
    let fountainsPlaced = 0;
    for (const [fx, fz] of fountainCandidates) {
      if (fountainsPlaced >= 2) break;
      if (!pointInRingXZ(fx, fz, outer)) continue;
      if (holes.some(hr => pointInRingXZ(fx, fz, hr))) continue;

      // Dark submerged nozzle housing + white aerated foam ring at water surface
      builder.addWorldCyl('metal', fx, waterY - 0.2, fz, 0.35, 0.45, 0.42, 8, ironHex);
      builder.addWorldCyl('glow', fx, waterY + 0.04, fz, 3.4, 3.6, 0.06, 18, 0xeaf6ff, { flatColor: true });
      // Graceful tall flared aerating water spray plumes (matching manzanita_1.jpg & manzanita_2.jpg!)
      builder.addWorldCyl('glow', fx, waterY + 0.08, fz, 2.8, 0.28, 5.2, 16, 0xf0f9ff, { flatColor: true });
      builder.addWorldCyl('glow', fx, waterY + 0.08, fz, 1.5, 0.18, 6.6, 12, 0xffffff, { flatColor: true });
      builder.addWorldCyl('glow', fx, waterY + 0.08, fz, 3.8, 0.65, 2.8, 16, 0xd8eefc, { flatColor: true });
      fountainsPlaced++;
    }

    // 5. STYLISED FLOATING DUCKS & SWANS (famous Manzanita Lake residents!)
    const duckRing = offsetRing(outer, 5.5);
    for (let i = 0; i < Math.min(8, duckRing.length); i++) {
      const idx = Math.floor((i / 8) * duckRing.length);
      const [dx, dz] = duckRing[idx];
      if (!pointInRingXZ(dx, dz, outer) || holes.some(hr => pointInRingXZ(dx, dz, hr))) continue;
      const isSwan = i % 3 === 0;
      const bodyHex = isSwan ? 0xf5f5f2 : 0x7b634b;
      const headHex = isSwan ? 0xf5f5f2 : 0x2b5d3f; // mallard green head or white swan!
      const s = isSwan ? 1.25 : 0.82;
      builder.addBox('matte', dx, waterY + 0.04, dz, 0.48 * s, 0.24 * s, 0.30 * s, bodyHex, i * 1.1);
      builder.addWorldCyl('matte', dx + Math.cos(i * 1.1) * 0.22 * s, waterY + 0.24 * s, dz - Math.sin(i * 1.1) * 0.22 * s, 0.07 * s, 0.09 * s, (isSwan ? 0.36 : 0.18) * s, 6, headHex);
    }

    boulderG.dispose();
    return builder.build();
  },
};
