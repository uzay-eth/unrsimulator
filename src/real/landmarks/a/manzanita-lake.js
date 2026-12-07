import * as THREE from 'three';
import {
  RealLandmarkBuilder,
  ensureCCW,
  ensureCW,
  offsetRing,
  polygonCentroid,
  analyzeFootprint,
  resolveArea,
  computeEntrance,
  groundY,
  addUNRLamp,
  addUNRBench,
} from './arch.js';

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

/** Build a sculpted organic Sierra granite boulder geometry with smooth variation. */
function makeBoulderGeometry(seed, detail = 2) {
  const g = new THREE.IcosahedronGeometry(1.0, detail);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n1 = Math.sin(x * 3.1 + seed * 1.7) * Math.cos(z * 2.9 - seed * 2.3);
    const n2 = Math.sin(y * 4.2 + x * 2.5 + seed * 0.9);
    const scale = 1.0 + 0.16 * n1 + 0.08 * n2;
    // Slightly flatten bottom so boulder seats naturally into shore cobbles
    const yFlat = y < -0.35 ? -0.35 + (y + 0.35) * 0.35 : y;
    pos.setXYZ(i, x * scale, yFlat * scale, z * scale);
  }
  g.computeVertexNormals();
  return g;
}

export const MANZANITA_LAKE_REAL = {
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
    const x = bestEdge.mx + bestEdge.nx * 6.0;
    const z = bestEdge.mz + bestEdge.nz * 6.0;
    return computeEntrance(ctx, x, z, cx, cz);
  },

  build(ctx) {
    const areas = ctx && ctx.world && Array.isArray(ctx.world.areas) ? ctx.world.areas : [];
    const area = areas.find(a => a.id === 'r3750573') || resolveArea(ctx, ['manzanita lake'], ['water']);
    if (!area || !area.ring || area.ring.length < 3) return null;

    const builder = new RealLandmarkBuilder(ctx, 'manzanita-lake');
    const outer = ensureCCW(area.ring);
    const holes = (area.holes || []).map(h => ensureCW(h)).filter(h => h.length >= 3);

    // Match exact water elevation computed by engine / T5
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

    const hash = (i, k) => {
      const v = Math.sin(i * 91.7 + k * 213.3) * 43758.5453;
      return v - Math.floor(v);
    };

    // 1. SLOPED RIVER-COBBLE RIPRAP SHORELINE APRON (UN_RENO.jpg!)
    const bankOuter = offsetRing(outer, -2.0);
    const bankInner = offsetRing(outer, 0.55);
    const ripPos = [];
    for (let i = 0; i < outer.length; i++) {
      const j = (i + 1) % outer.length;
      const o0 = bankOuter[i], o1 = bankOuter[j];
      const i0 = bankInner[i], i1 = bankInner[j];
      const yo0 = Math.max(waterY + 0.38, groundY(ctx, o0[0], o0[1], waterY) + 0.10);
      const yo1 = Math.max(waterY + 0.38, groundY(ctx, o1[0], o1[1], waterY) + 0.10);
      const yi = waterY - 0.22;
      // Upward-facing (+Y) CCW winding from above: outer bank (o0->o1) slopes down into inner shore (i0->i1)
      ripPos.push(
        o0[0], yo0, o0[1],
        o1[0], yo1, o1[1],
        i1[0], yi, i1[1],
        o0[0], yo0, o0[1],
        i1[0], yi, i1[1],
        i0[0], yi, i0[1]
      );
    }
    const ripGeom = new THREE.BufferGeometry();
    ripGeom.setAttribute('position', new THREE.Float32BufferAttribute(ripPos, 3));
    ripGeom.computeVertexNormals();
    builder.add('gravel', ripGeom);
    ripGeom.dispose();

    // 2. SCULPTED PALE SIERRA GRANITE BOULDERS + WEST SEAWALL RAILING + LAMPS & BENCHES
    //    (Note: Water surface, animated spray fountain, and weeping willows are built by T5!)
    const bDetail = (ctx && ctx.quality === 'low') ? 1 : 2;
    const boulderVariants = [makeBoulderGeometry(1.1, bDetail), makeBoulderGeometry(4.7, bDetail), makeBoulderGeometry(9.3, bDetail)];
    let perimDist = 0;
    let boulderIdx = 0;
    let propIdx = 0;

    for (let i = 0; i < outer.length; i++) {
      const a = outer[i], b = outer[(i + 1) % outer.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.35) continue;
      const nx = -dz / len, nz = dx / len;
      const rotY = Math.atan2(-dz, dx);

      // Along the West (Virginia Street) edge (nx < -0.55): low concrete seawall & wrought-iron fence
      // (clearly visible in Fountain_on_Manzinita_Lake.jpg!)
      if (nx < -0.55 && len > 2.0) {
        const mx = (a[0] + b[0]) * 0.5 + nx * 0.35;
        const mz = (a[1] + b[1]) * 0.5 + nz * 0.35;
        const gy = Math.max(waterY + 0.45, groundY(ctx, mx, mz, waterY + 0.45));
        builder.addBox('concrete', mx, waterY - 0.35, mz, len + 0.15, (gy - waterY) + 0.58, 0.46, rotY);
        builder.addBox('sandstone', mx, gy + 0.22, mz, len + 0.18, 0.12, 0.58, rotY);
        // Dark wrought-iron lakeside handrail above seawall
        const postCount = Math.max(2, Math.floor(len / 2.6));
        for (let pk = 0; pk <= postCount; pk++) {
          const t = pk / postCount;
          const px = a[0] + dx * t + nx * 0.48;
          const pz = a[1] + dz * t + nz * 0.48;
          builder.addBox('metal_dark', px, gy + 0.32, pz, 0.06, 0.92, 0.06, rotY);
        }
        builder.addBox('metal_dark', mx + nx * 0.13, gy + 1.18, mz + nz * 0.13, len, 0.06, 0.06, rotY);
        builder.addBox('metal_dark', mx + nx * 0.13, gy + 0.72, mz + nz * 0.13, len, 0.04, 0.04, rotY);
      } else {
        // Sculpted pale Sierra granite boulders bordering the grassy/cobble shoreline (UN_RENO.jpg!)
        const bCount = Math.max(1, Math.floor(len / 3.4));
        for (let k = 0; k < bCount; k++) {
          const t = (k + 0.25 + hash(boulderIdx, 1) * 0.5) / bCount;
          const off = 0.25 + hash(boulderIdx, 2) * 1.15;
          const bx = a[0] + dx * t + nx * off;
          const bz = a[1] + dz * t + nz * off;
          const by = Math.max(waterY + 0.04, groundY(ctx, bx, bz, waterY));
          const rx = 0.46 + hash(boulderIdx, 3) * 0.58;
          const ry = 0.32 + hash(boulderIdx, 4) * 0.36;
          const rz = 0.46 + hash(boulderIdx, 5) * 0.58;
          const m = new THREE.Matrix4()
            .makeRotationY(hash(boulderIdx, 6) * Math.PI * 2)
            .scale(new THREE.Vector3(rx, ry, rz))
            .setPosition(bx, by + ry * 0.25, bz);
          const bg = boulderVariants[boulderIdx % boulderVariants.length];
          builder.add(boulderIdx % 2 === 0 ? 'granite' : 'stone_riprap', bg, { matrix: m });
          boulderIdx++;
        }
      }

      // Lakeside fluted UNR campus lampposts & slatted wood benches spaced cleanly along the upper bank
      if (perimDist > propIdx * 28 + 10) {
        const mx = (a[0] + b[0]) * 0.5;
        const mz = (a[1] + b[1]) * 0.5;
        const lampX = mx + nx * 3.1, lampZ = mz + nz * 3.1;
        const gy = Math.max(waterY + 0.35, groundY(ctx, lampX, lampZ, waterY));
        addUNRLamp(builder, lampX, gy, lampZ, 4.05);
        if (propIdx % 2 === 0) {
          const bx = mx + nx * 3.4 + (dx / len) * 2.4;
          const bz = mz + nz * 3.4 + (dz / len) * 2.4;
          const bgy = Math.max(waterY + 0.35, groundY(ctx, bx, bz, waterY));
          addUNRBench(builder, bx, bgy, bz, rotY + Math.PI);
        }
        propIdx++;
      }
      perimDist += len;
    }

    // 3. NATURAL BOULDER-RINGED ISLAND IN NORTHWEST LOBE (OSM hole in r3750573)
    for (let hi = 0; hi < holes.length; hi++) {
      const hRing = ensureCCW(holes[hi]);
      const isFrame = analyzeFootprint(hRing, [0, 1]);
      builder.addLocalCyl('lawn', isFrame, 0, waterY - 0.35, 0, Math.min(isFrame.hw, isFrame.hd) * 0.82, Math.min(isFrame.hw, isFrame.hd) * 1.02, 0.92, 18);
      for (let i = 0; i < hRing.length; i++) {
        const [bx, bz] = hRing[i];
        const m = new THREE.Matrix4()
          .makeRotationY(i * 1.4)
          .scale(new THREE.Vector3(0.68, 0.42, 0.62))
          .setPosition(bx, waterY + 0.16, bz);
        builder.add('stone_riprap', boulderVariants[i % boulderVariants.length], { matrix: m });
      }
    }

    // 4. SE WEATHERED-TIMBER & STONE SHORELINE OVERLOOK DECK / PIER
    const frame = analyzeFootprint(outer, [0, 1]);
    let bestEdge = null;
    let bestScore = -Infinity;
    for (const edge of frame.edges) {
      const score = edge.nx * 0.65 + edge.nz * 0.75 + Math.min(edge.len, 18) * 0.1;
      if (edge.len > 6 && score > bestScore) {
        bestScore = score;
        bestEdge = edge;
      }
    }
    if (bestEdge) {
      const deckW = 7.4;
      const deckD = 4.5;
      const dx = bestEdge.mx - bestEdge.nx * 1.25;
      const dz = bestEdge.mz - bestEdge.nz * 1.25;
      const deckY = waterY + 0.62;
      const rotY = bestEdge.rotY;
      const tx = bestEdge.tx, tz = bestEdge.tz;

      // Cut-granite shore abutment wall + heavy weathered-timber deck planks
      builder.addBox('granite', bestEdge.mx + bestEdge.nx * 1.05, waterY - 0.6, bestEdge.mz + bestEdge.nz * 1.05, deckW + 0.9, 1.32, 1.45, rotY);
      builder.addBox('sandstone', bestEdge.mx + bestEdge.nx * 1.05, deckY + 0.10, bestEdge.mz + bestEdge.nz * 1.05, deckW + 1.05, 0.12, 1.56, rotY);
      builder.addBox('wood', dx, deckY, dz, deckW, 0.20, deckD, rotY);
      // Heavy fascia rim joists around deck perimeter
      builder.addBox('wood_door', dx - bestEdge.nx * (deckD * 0.48), deckY - 0.16, dz - bestEdge.nz * (deckD * 0.48), deckW + 0.12, 0.34, 0.16, rotY);
      for (const s of [-1, 1]) {
        builder.addBox('wood_door', dx + tx * (s * deckW * 0.49), deckY - 0.16, dz + tz * (s * deckW * 0.49), 0.16, 0.34, deckD + 0.08, rotY);
      }

      // Timber support pilings driven into the lakebed
      for (const u of [-deckW * 0.44, -deckW * 0.15, deckW * 0.15, deckW * 0.44]) {
        for (const v of [-deckD * 0.42, deckD * 0.42]) {
          const px = dx + tx * u - bestEdge.nx * v;
          const pz = dz + tz * u - bestEdge.nz * v;
          builder.addWorldCyl('wood_door', px, waterY - 0.9, pz, 0.14, 0.16, 1.65, 10);
        }
      }

      // Timber top rail + cast-iron balusters around the 3 lakeside edges
      const railY = deckY + 0.96;
      const frontX = dx - bestEdge.nx * (deckD * 0.46);
      const frontZ = dz - bestEdge.nz * (deckD * 0.46);
      builder.addBox('wood_door', frontX, railY, frontZ, deckW + 0.12, 0.10, 0.16, rotY);
      builder.addBox('metal_dark', frontX, deckY + 0.54, frontZ, deckW, 0.05, 0.05, rotY);
      builder.addBox('metal_dark', frontX, deckY + 0.24, frontZ, deckW, 0.05, 0.05, rotY);
      for (let i = 0; i <= 10; i++) {
        const u = -deckW * 0.48 + (deckW * 0.96) * (i / 10);
        const isPost = i === 0 || i === 5 || i === 10;
        builder.addBox(isPost ? 'wood_door' : 'metal_dark', frontX + tx * u, deckY + 0.16, frontZ + tz * u, isPost ? 0.14 : 0.04, 0.84, isPost ? 0.14 : 0.04, rotY);
      }
      for (const s of [-1, 1]) {
        const sx = dx + tx * (s * deckW * 0.48);
        const sz = dz + tz * (s * deckW * 0.48);
        builder.addBox('wood_door', sx, railY, sz, 0.16, 0.10, deckD, rotY);
        builder.addBox('metal_dark', sx, deckY + 0.54, sz, 0.05, 0.05, deckD, rotY);
        builder.addBox('metal_dark', sx, deckY + 0.24, sz, 0.05, 0.05, deckD, rotY);
        for (const v of [-0.46, 0, 0.46]) {
          builder.addBox('wood_door', sx - bestEdge.nx * (v * deckD), deckY + 0.16, sz - bestEdge.nz * (v * deckD), 0.14, 0.84, 0.14, rotY);
        }
      }

      if (ctx && typeof ctx.addCollider === 'function') {
        ctx.addCollider({ type: 'box', x: dx, z: dz, w: deckW, d: deckD, rot: rotY, y0: waterY - 0.5, y1: deckY + 0.20 });
      }
    }

    for (const bg of boulderVariants) bg.dispose();
    return builder.build();
  },
};
