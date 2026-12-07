// Ground textures, hand-painted cobble/earth paths, water, painterly alpha-card trees,
// and peaceful campus-town props (lanterns, banners, stalls, fences, calm hitched horse)
// for Directions A, B, and C.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createTerrain } from '../world/terrain.js';
import { inside } from '../world/roads.js';
import { analyzeFootprint, groundY } from '../landmarks/lib.js';
import { RealmMeshBuilder } from './mesh.js';
import { QUAD_CENTER } from './buildings.js';

function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function colStr(hex) {
  return '#' + new THREE.Color(hex).getHexString();
}

export const DIRECTION_PALETTES = {
  a: {
    grass: 0x627038,
    grassAlt: 0x768244,
    grassDry: 0x8f8256,
    sage: 0x69754f,
    dirt: 0x8d7652,
    path: 0x9b8969,
    asphalt: 0x5c554a,
    parking: 0x6c6559,
    concrete: 0x8d8576,
    concreteWarm: 0xa1947c,
    sandstone: 0xb09a76,
    pitch: 0x5c6e38,
    track: 0x8d5b3e,
    water: 0x2f635d,
    waterDeep: 0x204744,
    conifer: 0x2b4b34,
    bannerMain: 0x8c2a22,
    bannerTrim: 0xd9b35c,
    awningA: 0x8f3328,
    awningB: 0xe6d6b8,
    horseCoat: 0x6b3b22,
    horseMane: 0x221610,
    saddle: 0x942e24,
  },
  b: {
    grass: 0x608a3b,
    grassAlt: 0x749e48,
    grassDry: 0xb59f68,
    sage: 0x728567,
    dirt: 0x9f815c,
    path: 0xbba98d,
    asphalt: 0x54545a,
    parking: 0x656468,
    concrete: 0xaba396,
    concreteWarm: 0xc2b59f,
    sandstone: 0xc8b38e,
    pitch: 0x568a3c,
    track: 0x9e503b,
    water: 0x2e6f8c,
    waterDeep: 0x1e4f68,
    conifer: 0x295238,
    bannerMain: 0x183c6b,
    bannerTrim: 0xd8d2c4,
    awningA: 0x1d4375,
    awningB: 0xede2cc,
    horseCoat: 0x854928,
    horseMane: 0x3b2012,
    saddle: 0x1d406e,
  },
  c: {
    grass: 0x6c803c,
    grassAlt: 0x869148,
    grassDry: 0xb39a62,
    sage: 0x768262,
    dirt: 0x9c7e56,
    path: 0xb3a286,
    asphalt: 0x58534d,
    parking: 0x6a635b,
    concrete: 0x9f9688,
    concreteWarm: 0xbaa98e,
    sandstone: 0xc4ab82,
    pitch: 0x64823d,
    track: 0x9c553b,
    water: 0x2a6578,
    waterDeep: 0x1d4758,
    conifer: 0x294d3b,
    bannerMain: 0x234663,
    bannerTrim: 0xc9964a,
    awningA: 0x2e6258,
    awningB: 0xe6d6b5,
    horseCoat: 0xa4a09a,
    horseMane: 0x4b4a48,
    saddle: 0x285468,
  },
};

// ============================================================================
// 1. Hand-Painted Ground Texture & Terrain
// ============================================================================
export function buildRealmGroundTexture(world, dir, rect, res, renderer, tracker = null) {
  const P = DIRECTION_PALETTES[dir];
  const W = Math.round((rect.maxX - rect.minX) / res);
  const H = Math.round((rect.maxZ - rect.minZ) / res);
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tx = (x) => (x - rect.minX) / res;
  const tz = (z) => (z - rect.minZ) / res;
  const traceRing = (ring) => {
    g.moveTo(tx(ring[0][0]), tz(ring[0][1]));
    for (let i = 1; i < ring.length; i++) g.lineTo(tx(ring[i][0]), tz(ring[i][1]));
    g.closePath();
  };
  const fillPoly = (a) => {
    g.beginPath();
    traceRing(a.ring || a.fp);
    for (const h of a.holes || []) traceRing(h);
    g.fill('evenodd');
  };

  // Base earthy ground
  g.fillStyle = colStr(P.grassDry);
  g.fillRect(0, 0, W, H);

  const rng = makeRng(dir === 'a' ? 501 : dir === 'b' ? 502 : 503);
  const inRect = (ring) => ring.some(([x, z]) => x > rect.minX - 60 && x < rect.maxX + 60 && z > rect.minZ - 60 && z < rect.maxZ + 60);

  // Broad painterly terrain brushwork patches (mottled dry ochre, olive moss, sage)
  const dabColors = [colStr(P.sage), colStr(P.dirt), colStr(P.grassDry), colStr(P.grassAlt)];
  const nDabs = Math.min(35000, Math.round((W * H) / 48));
  for (let i = 0; i < nDabs; i++) {
    g.fillStyle = dabColors[i % dabColors.length];
    g.globalAlpha = 0.14 + rng() * 0.22;
    const rx = (1.1 + rng() * 3.2) / res;
    const ry = rx * (0.45 + rng() * 0.8);
    g.beginPath();
    g.ellipse(rng() * W, rng() * H, rx, ry, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // Maintained campus tone
  if (world.meta.campus) {
    g.fillStyle = colStr(P.grass);
    g.globalAlpha = 0.34;
    fillPoly({ ring: world.meta.campus });
    g.globalAlpha = 1;
  }

  // OSM areas
  const order = ['scrub', 'wood', 'cemetery', 'lawn', 'garden', 'playground', 'sand', 'construction', 'paved', 'parking', 'pitch', 'track', 'water'];
  const colors = {
    scrub: P.sage, wood: P.conifer, cemetery: P.grass, lawn: P.grass, garden: P.grassAlt,
    playground: P.dirt, sand: P.sandstone, construction: P.dirt, paved: P.path,
    parking: P.parking, pitch: P.pitch, track: P.track, water: P.waterDeep,
  };
  const areas = world.areas.filter((a) => inRect(a.ring));
  const blds = world.buildings.filter((bl) => inRect(bl.fp));

  for (const k of order) {
    g.fillStyle = colStr(colors[k]);
    for (const a of areas) if (a.kind === k) fillPoly(a);
  }

  // Painterly grass dapple over lawns so the Quad feels hand-painted (not smooth plastic!)
  const lawnColors = [colStr(P.grassAlt), colStr(P.grass), colStr(P.dirt), colStr(P.conifer)];
  const nLawnDabs = Math.min(26000, Math.round((W * H) / 62));
  for (let i = 0; i < nLawnDabs; i++) {
    g.fillStyle = lawnColors[i % lawnColors.length];
    g.globalAlpha = i % 4 === 2 ? 0.08 : 0.14 + rng() * 0.14;
    const r = (0.7 + rng() * 2.1) / res;
    g.beginPath();
    g.ellipse(rng() * W, rng() * H, r, r * 0.65, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // Worn earth / sandy dirt bleed along EVERY OSM footpath (signature early-2000s MMORPG look!)
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const r of world.roads) {
    if (r.tunnel || !inRect(r.pts)) continue;
    const isFoot = ['footway', 'path', 'pedestrian', 'steps', 'cycleway'].includes(r.kind);
    const rw = (r.w || (isFoot ? 2.5 : 6)) / res;
    g.strokeStyle = colStr(P.dirt);
    g.globalAlpha = isFoot ? 0.52 : 0.42;
    g.lineWidth = rw + 3.2 / res;
    g.beginPath();
    g.moveTo(tx(r.pts[0][0]), tz(r.pts[0][1]));
    for (let i = 1; i < r.pts.length; i++) g.lineTo(tx(r.pts[i][0]), tz(r.pts[i][1]));
    g.stroke();
  }
  g.globalAlpha = 1;

  // Soft warm stone/dirt aprons + baked ambient contact shadow around every building footprint!
  for (const bl of blds) {
    g.strokeStyle = colStr(P.dirt);
    g.globalAlpha = 0.55;
    g.lineWidth = 4.5 / res;
    g.beginPath(); traceRing(bl.fp); g.stroke();

    // Baked contact ambient-occlusion shadow hugging building base
    g.strokeStyle = 'rgba(22, 16, 10, 0.34)';
    g.globalAlpha = 1;
    g.lineWidth = 2.6 / res;
    g.beginPath(); traceRing(bl.fp); g.stroke();

    g.fillStyle = colStr(P.concrete);
    fillPoly(bl);
  }
  g.globalAlpha = 1;

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  if (tracker) {
    tracker.push({ name: `ground_${W}x${H}`, width: W, height: H, vramBytes: Math.round(W * H * 4 * 1.3333) });
  }
  return tex;
}

export function createRealmTerrain(ctx, dir, renderer) {
  const P = DIRECTION_PALETTES[dir];
  const world = ctx.world;
  const tracker = [];
  const fullTex = buildRealmGroundTexture(world, dir, world.meta.bounds, 2, renderer, tracker);
  const coreRect = { minX: -420, maxX: 460, minZ: 140, maxZ: 920 };
  const coreTex = buildRealmGroundTexture(world, dir, coreRect, ctx.quality === 'high' ? 0.5 : 1, renderer, tracker);

  // Temporarily pass direction palette so far-terrain hills match the direction's mood
  const terrCtx = { ...ctx, palette: { ...ctx.palette, ...P } };
  const terrain = createTerrain(terrCtx, fullTex, { tex: coreTex, rect: coreRect });
  return { terrain, groundTracker: tracker };
}

// ============================================================================
// 2. Hand-Painted Cobble / Earth 3D Path Ribbons & Water
// ============================================================================
const ROAD_ORDER = { track: 0, path: 1, footway: 2, steps: 2, cycleway: 2, pedestrian: 3, service: 4, residential: 5, tertiary: 6, secondary: 7, primary: 8, motorway: 9, rail: 10 };

export function createRealmRoads(ctx, dir, textures) {
  const P = DIRECTION_PALETTES[dir];
  const { world, heightAt } = ctx;
  const footPos = [], footUv = [], footCol = [], footIdx = [];
  const roadPos = [], roadCol = [], roadIdx = [];

  const cRoad = new THREE.Color(P.asphalt);
  const cFoot = new THREE.Color(dir === 'a' ? 0xeae0cc : dir === 'b' ? 0xf2e8d8 : 0xefe5d4);

  const pushRibbon = (pts, w, lift, bridge, isFoot) => {
    const P2 = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const L = Math.hypot(x1 - x0, z1 - z0);
      const n = Math.max(1, Math.ceil(L / 2.5));
      for (let k = 0; k < n; k++) P2.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
    }
    P2.push(pts[pts.length - 1]);
    if (P2.length < 2) return;
    let yb0 = 0, yb1 = 0;
    if (bridge) { yb0 = heightAt(P2[0][0], P2[0][1]); yb1 = heightAt(P2[P2.length - 1][0], P2[P2.length - 1][1]); }
    let along = 0;
    const hw = w * 0.5;
    const pos = isFoot ? footPos : roadPos;
    const col = isFoot ? footCol : roadCol;
    const idx = isFoot ? footIdx : roadIdx;
    const c = isFoot ? cFoot : cRoad;

    for (let i = 0; i < P2.length; i++) {
      const [x, z] = P2[i];
      const a = P2[Math.max(0, i - 1)], bb = P2[Math.min(P2.length - 1, i + 1)];
      let dx = bb[0] - a[0], dz = bb[1] - a[1];
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      if (i > 0) along += Math.hypot(x - P2[i - 1][0], z - P2[i - 1][1]);
      const nx = -dz, nz = dx;
      const t = i / (P2.length - 1);
      const yl = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x + nx * hw, z + nz * hw);
      const yr = bridge ? yb0 + (yb1 - yb0) * t : heightAt(x - nx * hw, z - nz * hw);
      const yc = bridge ? yl : heightAt(x, z);
      const base = pos.length / 3;
      pos.push(
        x + nx * hw, Math.max(yl, yc - 0.25) + lift, z + nz * hw,
        x - nx * hw, Math.max(yr, yc - 0.25) + lift, z - nz * hw
      );
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      if (isFoot) {
        const v = along / 3.4;
        footUv.push(0, v, 1, v);
      }
      if (i > 0) idx.push(base - 2, base, base - 1, base - 1, base, base + 1);
    }
  };

  const roads = world.roads.filter((r) => !r.tunnel).sort((a, b) => (ROAD_ORDER[a.kind] ?? 0) - (ROAD_ORDER[b.kind] ?? 0));
  for (const r of roads) {
    const isFoot = ['footway', 'path', 'steps', 'pedestrian', 'track', 'cycleway'].includes(r.kind);
    const lift = isFoot ? 0.085 : 0.06 + 0.01 * (ROAD_ORDER[r.kind] ?? 0);
    const w = isFoot ? Math.max(2.9, r.w || 2.8) : (r.w || 6);
    pushRibbon(r.pts, w, lift, r.bridge, isFoot);
  }

  // Also add the Quad perimeter cobble walkways cleanly along the real Quad rectangle!
  const quadArea = world.areas.find((a) => a.id === 'w354410223');
  if (quadArea) {
    const qf = analyzeFootprint(quadArea.ring, [0.21, 0.98]);
    const walkX = Math.max(12, qf.hw - 1.4);
    for (const side of [-1, 1]) {
      pushRibbon([qf.toWorld(side * walkX, -qf.hd + 1.5), qf.toWorld(side * walkX, qf.hd - 1.5)], 3.8, 0.095, false, true);
    }
    pushRibbon([qf.toWorld(-walkX - 2, -qf.hd + 2.2), qf.toWorld(walkX + 2, -qf.hd + 2.2)], 4.0, 0.10, false, true);
    pushRibbon([qf.toWorld(-walkX - 2, qf.hd - 2.2), qf.toWorld(walkX + 2, qf.hd - 2.2)], 4.0, 0.10, false, true);
  }

  const group = new THREE.Group();
  group.name = `realm-roads-${dir}`;

  if (footPos.length) {
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(footPos, 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(footUv, 2));
    fg.setAttribute('color', new THREE.Float32BufferAttribute(footCol, 3));
    fg.setIndex(footIdx);
    const fn = new Float32Array(footPos.length);
    for (let i = 1; i < fn.length; i += 3) fn[i] = 1;
    fg.setAttribute('normal', new THREE.BufferAttribute(fn, 3));
    fg.computeBoundingSphere();
    const fm = new THREE.MeshStandardMaterial({
      map: textures.path, vertexColors: true, roughness: 0.93, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(fg, fm);
    m.receiveShadow = true;
    group.add(m);
  }

  if (roadPos.length) {
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    rg.setAttribute('color', new THREE.Float32BufferAttribute(roadCol, 3));
    rg.setIndex(roadIdx);
    const rn = new Float32Array(roadPos.length);
    for (let i = 1; i < rn.length; i += 3) rn[i] = 1;
    rg.setAttribute('normal', new THREE.BufferAttribute(rn, 3));
    rg.computeBoundingSphere();
    const rm = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.92, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(rg, rm);
    m.receiveShadow = true;
    group.add(m);
  }

  ctx.scene.add(group);
  return group;
}

export function createRealmWater(ctx, dir, textures) {
  const { world, heightAt } = ctx;
  const geos = [];
  for (const a of world.areas) {
    if (a.kind !== 'water') continue;
    const ring = a.ring;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const [x, z] of ring) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
    const hs = [];
    const step = Math.max(2, Math.min(maxx - minx, maxz - minz) / 12);
    for (let x = minx; x <= maxx; x += step) for (let z = minz; z <= maxz; z += step) if (inside(ring, x, z)) hs.push(heightAt(x, z));
    if (!hs.length) for (const [x, z] of ring) hs.push(heightAt(x, z));
    hs.sort((p, q) => p - q);
    const level = hs[Math.floor(hs.length * 0.3)] + 0.15;
    const shape = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
    for (const h of a.holes || []) shape.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, -z))));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, level, 0);
    // World-scale UV tiling for painted water ripples
    const pos = g.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = pos.getX(i) / 14;
      uvs[i * 2 + 1] = pos.getZ(i) / 14;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geos.push(g);
    a._level = level;
  }
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  const mat = new THREE.MeshStandardMaterial({
    map: textures.water,
    color: 0xffffff,
    roughness: 0.18,
    metalness: 0.16,
    transparent: true,
    opacity: 0.94,
  });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.receiveShadow = true;
  mesh.name = `realm-water-${dir}`;
  ctx.scene.add(mesh);
  return mesh;
}

// ============================================================================
// 3. Painterly Early-2000s Alpha-Card Trees (real lidar positions + Quad elms)
// ============================================================================
function buildPainterlyCanopyGeo(kind) {
  // Crossed & tilted alpha-cutout cards forming a lush painterly 3D crown volume
  const cards = [];
  if (kind === 'pine') {
    const tiers = [
      { y: 0.25, r: 1.05, tilt: 0.25 },
      { y: 0.48, r: 0.88, tilt: 0.22 },
      { y: 0.70, r: 0.65, tilt: 0.18 },
      { y: 0.88, r: 0.42, tilt: 0.12 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const { y, r, tilt } = tiers[t];
      // Horizontal saucer bough + 2 vertical crossed cards
      const hCard = new THREE.PlaneGeometry(r * 2.1, r * 2.1);
      hCard.rotateX(-Math.PI * 0.5 + tilt);
      hCard.rotateY(t * 1.15);
      hCard.translate(0, y, 0);
      cards.push(hCard);
    }
    for (let k = 0; k < 3; k++) {
      const vCard = new THREE.PlaneGeometry(1.75, 0.92);
      vCard.rotateY((k / 3) * Math.PI);
      vCard.translate(0, 0.52, 0);
      cards.push(vCard);
    }
  } else {
    // Broadleaf painter cluster: 5 tilted intersecting foliage cards + crown cap
    const specs = [
      [0, 0.05, 0, 0, 0.08, 1.95],
      [0.24, -0.10, 0.18, 1.05, 0.30, 1.55],
      [-0.25, -0.06, 0.16, 2.10, -0.28, 1.55],
      [0.05, 0.22, -0.22, 0.52, 0.42, 1.48],
      [-0.12, 0.28, 0.08, 1.62, -0.35, 1.42],
    ];
    for (const [ox, oy, oz, ry, rx, sc] of specs) {
      const p = new THREE.PlaneGeometry(sc, sc);
      p.rotateX(rx);
      p.rotateY(ry);
      p.translate(ox, oy, oz);
      cards.push(p);
    }
    const top = new THREE.PlaneGeometry(1.72, 1.72);
    top.rotateX(-Math.PI * 0.46);
    top.translate(0, 0.36, 0);
    cards.push(top);
  }
  const merged = mergeGeometries(cards, false);
  for (const c of cards) c.dispose();
  return merged;
}

export function createRealmTrees(ctx, dir, textures, treesBuf) {
  const { heightAt } = ctx;
  const stride = 8;
  const n = Math.floor(treesBuf.byteLength / stride);
  const dv = new DataView(treesBuf);

  // Quad inner lawn exclusion box so the axial Morrill <-> Mackay view stays cleanly open
  const quadArea = ctx.world.areas.find((a) => a.id === 'w354410223');
  const qf = quadArea ? analyzeFootprint(quadArea.ring, [0.21, 0.98]) : null;
  const isInsideOpenQuad = (x, z) => {
    if (!qf) return false;
    const [lx, lz] = qf.toLocal(x, z);
    return Math.abs(lx) < qf.hw - 2.6 && Math.abs(lz) < qf.hd - 3.5;
  };

  // VP3 eye-level corridor clearance check (keeps the flank footpath camera view readable)
  const isBlockingFlankCam = (x, z) => Math.hypot(x - 61, z - 486) < 7.5 || Math.hypot(x - 65, z - 505) < 6.0;

  const palettes = {
    a: {
      leaf: [0x596e32, 0x6b7c38, 0x9b7e34, 0x8d522c, 0x4d622c, 0x7a823c],
      pine: [0x2a4a33, 0x32543a, 0x243f2c],
    },
    b: {
      leaf: [0x4c7c34, 0x5f8f3e, 0x8ea03e, 0xb88b35, 0x456f2e, 0x769442],
      pine: [0x285237, 0x305d40, 0x22462f],
    },
    c: {
      leaf: [0x6a7c34, 0x898f3a, 0xb88c34, 0xa8622e, 0x526b32, 0xc7a242],
      pine: [0x284d3b, 0x315945, 0x214031],
    },
  };
  const pal = palettes[dir];
  const rng = makeRng(dir === 'a' ? 701 : dir === 'b' ? 702 : 703);

  const nearLeafList = [];
  const nearPineList = [];
  const farList = [];

  for (let i = 0; i < n; i++) {
    const o = i * stride;
    const x = dv.getInt16(o, true) / 10;
    const z = dv.getInt16(o + 2, true) / 10;
    const h = dv.getUint8(o + 4) * 0.25;
    const r = dv.getUint8(o + 5) * 0.1;
    const t = dv.getUint8(o + 6);
    if (isInsideOpenQuad(x, z) || isBlockingFlankCam(x, z)) continue;
    const d = Math.hypot(x - QUAD_CENTER[0], z - QUAD_CENTER[1]);
    const y = heightAt(x, z);
    const colHex = t === 1
      ? pal.pine[Math.floor(rng() * pal.pine.length)]
      : pal.leaf[Math.floor(rng() * pal.leaf.length)];
    const rec = { x, y, z, h, r, t, col: new THREE.Color(colHex), rot: rng() * Math.PI * 2 };
    if (d < 295) {
      if (t === 1) nearPineList.push(rec);
      else nearLeafList.push(rec);
    } else {
      farList.push(rec);
    }
  }

  // Add the Quad's iconic flanking double-row elms so the historic avenue frames every direction cleanly!
  if (qf) {
    const walkX = Math.max(12, qf.hw - 1.4);
    const treeX = walkX + 3.4;
    const span = Math.max(30, qf.d - 18);
    const count = 10;
    for (const side of [-1, 1]) {
      for (let i = 0; i < count; i++) {
        const lz = -qf.hd + 9 + (i / (count - 1)) * span;
        const [wx, wz] = qf.toWorld(side * treeX, lz);
        const wy = heightAt(wx, wz);
        const h = 13.5 + ((i * 17 + (side > 0 ? 3 : 0)) % 4) * 0.8;
        const r = 4.6 + ((i * 11) % 3) * 0.45;
        const colHex = pal.leaf[(i + (side > 0 ? 2 : 0)) % pal.leaf.length];
        nearLeafList.push({ x: wx, y: wy, z: wz, h, r, t: 0, col: new THREE.Color(colHex), rot: (i * 1.9) % 6.28 });
      }
    }
  }

  const leafGeo = buildPainterlyCanopyGeo('leaf');
  const pineGeo = buildPainterlyCanopyGeo('pine');
  const trunkGeo = new THREE.CylinderGeometry(0.42, 0.78, 1, 6, 1, true);
  trunkGeo.translate(0, 0.5, 0);
  const farGeo = new THREE.SphereGeometry(1, 5, 3);

  const leafMat = new THREE.MeshStandardMaterial({
    map: textures.foliageLeaf, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.94, metalness: 0,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    map: textures.foliagePine, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.95, metalness: 0,
  });
  const trunkMat = new THREE.MeshStandardMaterial({ map: textures.bark, roughness: 0.96, metalness: 0 });
  const farMat = new THREE.MeshStandardMaterial({ roughness: 0.96, flatShading: true });

  const mkInst = (geo, mat, count, shadow, useColor = true) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    m.castShadow = shadow;
    m.receiveShadow = true;
    m.frustumCulled = false;
    if (useColor) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, count) * 3), 3);
    ctx.scene.add(m);
    return m;
  };

  const mLeaf = mkInst(leafGeo, leafMat, nearLeafList.length, true, true);
  const mPine = mkInst(pineGeo, pineMat, nearPineList.length, true, true);
  const trunkCount = nearLeafList.filter((tr) => tr.t !== 2).length + nearPineList.length;
  const mTrunk = mkInst(trunkGeo, trunkMat, trunkCount, true, false);
  const mFar = mkInst(farGeo, farMat, farList.length, false, true);

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  let kt = 0;
  nearLeafList.forEach((tr, i) => {
    q.setFromAxisAngle(up, tr.rot);
    const crownH = tr.t === 2 ? tr.h : Math.min(tr.h * 0.62, Math.max(tr.r * 1.55, tr.h * 0.44));
    sc.set(tr.r * 1.12, crownH * 0.62, tr.r * 1.12);
    ps.set(tr.x, tr.y + tr.h - crownH * 0.48, tr.z);
    m4.compose(ps, q, sc);
    mLeaf.setMatrixAt(i, m4);
    mLeaf.setColorAt(i, tr.col);
    if (tr.t !== 2 && kt < trunkCount) {
      const trRad = Math.max(0.16, Math.min(0.55, tr.h * 0.032));
      sc.set(trRad, tr.h * 0.60, trRad);
      ps.set(tr.x, tr.y - 0.25, tr.z);
      m4.compose(ps, q, sc);
      mTrunk.setMatrixAt(kt++, m4);
    }
  });
  mLeaf.count = nearLeafList.length;

  nearPineList.forEach((tr, i) => {
    q.setFromAxisAngle(up, tr.rot);
    const pr = Math.max(tr.r * 1.42, tr.h * 0.14);
    sc.set(pr, tr.h * 0.90, pr);
    ps.set(tr.x, tr.y + tr.h * 0.14, tr.z);
    m4.compose(ps, q, sc);
    mPine.setMatrixAt(i, m4);
    mPine.setColorAt(i, tr.col);
    if (kt < trunkCount) {
      const trRad = Math.max(0.16, Math.min(0.48, tr.h * 0.026));
      sc.set(trRad, tr.h * 0.36, trRad);
      ps.set(tr.x, tr.y - 0.25, tr.z);
      m4.compose(ps, q, sc);
      mTrunk.setMatrixAt(kt++, m4);
    }
  });
  mPine.count = nearPineList.length;
  mTrunk.count = kt;

  farList.forEach((tr, i) => {
    q.setFromAxisAngle(up, tr.rot);
    sc.set(tr.r, tr.h * 0.45, tr.r);
    ps.set(tr.x, tr.y + tr.h * 0.68, tr.z);
    m4.compose(ps, q, sc);
    mFar.setMatrixAt(i, m4);
    mFar.setColorAt(i, tr.col);
  });
  mFar.count = farList.length;

  for (const m of [mLeaf, mPine, mTrunk, mFar]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  return {
    meshes: [mLeaf, mPine, mTrunk, mFar],
    nearCount: nearLeafList.length + nearPineList.length,
    farCount: farList.length,
  };
}

// ============================================================================
// 4. Non-Combat Fantasy-Town Props & Peaceful Saddled Horse
// ============================================================================
function addLanternPost(builder, x, y, z, rotY, dir, lanternPositions) {
  if (dir === 'a') {
    // Tall dark-timber arm post with hanging glowing red-gold silk paper lantern
    builder.addBox('stone', x, y - 0.15, z, 0.56, 0.55, 0.56, 0xcfc7b8, rotY);
    builder.addBox('wood', x, y + 0.4, z, 0.22, 3.85, 0.22, 0xe8d4be, rotY);
    // Curved crossbar arm reaching toward the path
    const ax = x + Math.cos(rotY) * 0.52, az = z - Math.sin(rotY) * 0.52;
    builder.addBox('wood', ax, y + 4.05, az, 1.25, 0.16, 0.18, 0xe8d4be, rotY);
    // Small tiled hood + silk lantern
    const lx = x + Math.cos(rotY) * 0.96, lz = z - Math.sin(rotY) * 0.96;
    builder.addBox('roofMain', lx, y + 3.86, lz, 0.64, 0.22, 0.64, 0xdce6e2, rotY);
    builder.addCyl('glow', lx, y + 3.16, lz, 0.22, 0.22, 0.64, 8, 0xff8c48);
    builder.addCyl('woodAccent', lx, y + 3.04, lz, 0.14, 0.14, 0.14, 8, 0xe0a288);
    lanternPositions.push([lx, y + 3.45, lz, 0xff8a3d]);
  } else if (dir === 'b') {
    // Classic wrought-iron & timber fantasy campus lantern post with warm amber globe
    builder.addBox('stone', x, y - 0.15, z, 0.54, 0.68, 0.54, 0xd8d0c2, rotY);
    builder.addCyl('metal', x, y + 0.52, z, 0.09, 0.14, 3.45, 8, 0x2d3238);
    const lx = x + Math.cos(rotY) * 0.48, lz = z - Math.sin(rotY) * 0.48;
    builder.addBox('metal', x + Math.cos(rotY) * 0.26, y + 3.84, z - Math.sin(rotY) * 0.26, 0.62, 0.09, 0.09, 0x2d3238, rotY);
    builder.addBox('metal', lx, y + 3.68, lz, 0.44, 0.16, 0.44, 0x2d3238, rotY);
    builder.addBox('glow', lx, y + 3.16, lz, 0.30, 0.50, 0.30, 0xffd275, rotY);
    builder.addBox('metal', lx, y + 3.06, lz, 0.36, 0.10, 0.36, 0x2d3238, rotY);
    lanternPositions.push([lx, y + 3.4, lz, 0xffc862]);
  } else {
    // Rugged granite pier + cedar timber arm + hanging verdigris-copper lantern
    builder.addBox('stone', x, y - 0.15, z, 0.62, 1.05, 0.62, 0xd8d0c4, rotY);
    builder.addBox('wood', x, y + 0.90, z, 0.24, 3.15, 0.24, 0xe8d4be, rotY);
    const ax = x + Math.cos(rotY) * 0.45, az = z - Math.sin(rotY) * 0.45;
    builder.addBox('wood', ax, y + 3.88, az, 1.05, 0.18, 0.18, 0xe8d4be, rotY);
    const lx = x + Math.cos(rotY) * 0.84, lz = z - Math.sin(rotY) * 0.84;
    builder.addBox('metal', lx, y + 3.68, lz, 0.50, 0.22, 0.50, 0x629684, rotY);
    builder.addBox('glow', lx, y + 3.12, lz, 0.32, 0.52, 0.32, 0xffc862, rotY);
    builder.addBox('metal', lx, y + 3.02, lz, 0.38, 0.10, 0.38, 0x4c7868, rotY);
    lanternPositions.push([lx, y + 3.38, lz, 0xffbc52]);
  }
}

function addBannerPole(builder, x, y, z, rotY, dir) {
  const P = DIRECTION_PALETTES[dir];
  builder.addBox('stone', x, y - 0.15, z, 0.52, 0.48, 0.52, 0xd2cabd, rotY);
  builder.addCyl('wood', x, y + 0.32, z, 0.08, 0.11, 5.4, 8, 0xdecbb5);
  builder.addCyl('metal', x, y + 5.72, z, 0.04, 0.14, 0.35, 8, 0xd6ae54);
  // Horizontal banner crossbar + vertical swallowtail cloth pennant (abstract heraldry, no marks/logos!)
  const bx = x + Math.cos(rotY) * 0.52, bz = z - Math.sin(rotY) * 0.52;
  builder.addBox('wood', bx, y + 5.22, bz, 1.15, 0.10, 0.10, 0xdecbb5, rotY);
  builder.addBox('trim', bx, y + 3.05, bz, 0.88, 2.15, 0.06, P.bannerMain, rotY);
  // Decorative gold/silver trim band & geometric diamond accent
  builder.addBox('trim', bx, y + 3.12, bz, 0.90, 0.14, 0.08, P.bannerTrim, rotY);
  builder.addBox('trim', bx, y + 4.92, bz, 0.90, 0.14, 0.08, P.bannerTrim, rotY);
  builder.addBox('trim', bx, y + 3.92, bz, 0.32, 0.46, 0.09, P.bannerTrim, rotY);
}

function addMarketStall(builder, x, y, z, rotY, dir) {
  const P = DIRECTION_PALETTES[dir];
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
  // Timber frame counter & corner posts
  builder.addBox('wood', x, y - 0.1, z, 4.2, 0.98, 1.9, 0xdfc9b0, rotY);
  for (const lx of [-2.0, 2.0]) for (const lz of [-0.88, 0.88]) {
    const [px, pz] = W(lx, lz);
    builder.addBox('wood', px, y, pz, 0.18, lz > 0 ? 2.55 : 3.05, 0.18, 0xdcc5ac, rotY);
  }
  // Striped cloth awning (5 stripes)
  for (let i = -2; i <= 2; i++) {
    const [ax, az] = W(i * 0.88, 0);
    builder.addBox('trim', ax, y + 2.75, az, 0.88, 0.16, 2.45, i % 2 === 0 ? P.awningA : P.awningB, rotY);
  }
  // Peaceful campus wares on counter: stacked books, scroll cylinders, ceramic tea/coffee vessels, wooden crates
  const [b1x, b1z] = W(-1.2, 0.1);
  builder.addBox('trim', b1x, y + 0.90, b1z, 0.72, 0.36, 0.56, 0x8d4232, rotY + 0.2);
  builder.addBox('trim', b1x, y + 1.26, b1z, 0.62, 0.22, 0.48, 0x2b4c73, rotY - 0.15);
  const [b2x, b2z] = W(0.2, 0.0);
  builder.addBox('trim', b2x, y + 0.90, b2z, 0.95, 0.18, 0.62, 0xece1c8, rotY);
  const [b3x, b3z] = W(1.25, 0.12);
  builder.addCyl('trim', b3x, y + 0.90, b3z, 0.16, 0.22, 0.44, 8, 0x8b6a4e);
  const [cx, cz] = W(2.55, 0.25);
  builder.addBox('wood', cx, y - 0.05, cz, 0.82, 0.72, 0.82, 0xd8bfa2, rotY + 0.3);
}

function addHitchedHorse(builder, x, y, z, rotY, dir) {
  const P = DIRECTION_PALETTES[dir];
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const W = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];

  // Timber hitching rail + wooden water trough right beside the horse!
  const [h1x, h1z] = W(-1.5, 1.35);
  const [h2x, h2z] = W(1.5, 1.35);
  builder.addBox('wood', h1x, y - 0.15, h1z, 0.20, 1.32, 0.20, 0xdfc8ae, rotY);
  builder.addBox('wood', h2x, y - 0.15, h2z, 0.20, 1.32, 0.20, 0xdfc8ae, rotY);
  const [hmX, hmZ] = W(0, 1.35);
  builder.addBox('wood', hmX, y + 1.02, hmZ, 3.3, 0.14, 0.14, 0xe6d2bc, rotY);
  // Water trough beside the post
  const [trX, trZ] = W(2.05, 1.35);
  builder.addBox('wood', trX, y - 0.05, trZ, 1.25, 0.56, 0.68, 0xd6be9e, rotY);
  builder.addBox('trim', trX, y + 0.48, trZ, 1.05, 0.06, 0.48, P.water, rotY);

  // Calm saddled riding horse (standing peacefully, facing the hitching rail!)
  const coat = P.horseCoat;
  const mane = P.horseMane;
  const saddle = P.saddle;
  // Barrel torso
  builder.addBox('trim', x, y + 0.96, z, 0.66, 0.64, 1.48, coat, rotY);
  // Saddle blanket & leather saddle
  builder.addBox('trim', x, y + 1.18, z - 0.04, 0.72, 0.46, 0.72, saddle, rotY);
  builder.addBox('wood', x, y + 1.56, z - 0.04, 0.54, 0.18, 0.54, 0x5c361e, rotY);
  // 4 slender legs + dark hooves
  for (const lx of [-0.22, 0.22]) for (const lz of [-0.54, 0.54]) {
    const [px, pz] = W(lx, lz);
    builder.addBox('trim', px, y + 0.14, pz, 0.15, 0.88, 0.16, coat, rotY);
    builder.addBox('trim', px, y - 0.04, pz, 0.17, 0.18, 0.18, mane, rotY);
  }
  // Arched neck, head, muzzle, ears & dark flowing mane/tail
  const [nx, nz] = W(0, 0.72);
  builder.addBox('trim', nx, y + 1.36, nz, 0.34, 0.66, 0.40, coat, rotY);
  const [mnx, mnz] = W(0, 0.52);
  builder.addBox('trim', mnx, y + 1.44, mnz, 0.12, 0.64, 0.18, mane, rotY);
  const [hx, hz] = W(0, 0.96);
  builder.addBox('trim', hx, y + 1.84, hz, 0.28, 0.28, 0.56, coat, rotY);
  // Ears
  for (const ex of [-0.10, 0.10]) {
    const [eax, eaz] = W(ex, 0.80);
    builder.addBox('trim', eax, y + 2.10, eaz, 0.07, 0.16, 0.08, coat, rotY);
  }
  // Flowing tail
  const [tx, tz] = W(0, -0.84);
  builder.addBox('trim', tx, y + 0.72, tz, 0.14, 0.78, 0.18, mane, rotY);
}

function addSplitRailFence(builder, ctx, x0, z0, x1, z1, dir) {
  const dist = Math.hypot(x1 - x0, z1 - z0);
  const segs = Math.max(1, Math.round(dist / 3.2));
  const rotY = Math.atan2(-(z1 - z0), x1 - x0);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
    const y = groundY(ctx, x, z, 0);
    builder.addBox('wood', x, y - 0.12, z, 0.18, 1.05, 0.18, 0xdfc8ae, rotY);
    if (i < segs) {
      const mx = x0 + (x1 - x0) * ((i + 0.5) / segs);
      const mz = z0 + (z1 - z0) * ((i + 0.5) / segs);
      const my = groundY(ctx, mx, mz, 0);
      const slen = dist / segs + 0.08;
      builder.addBox('wood', mx, my + 0.72, mz, slen, 0.11, 0.10, 0xe4ceb6, rotY);
      builder.addBox('wood', mx, my + 0.36, mz, slen, 0.11, 0.10, 0xd8c0a6, rotY);
    }
  }
}

function addQuadArch(builder, frame, lx, lz, y, width, dir) {
  const postH = 4.6;
  const hw = width * 0.5;
  if (dir === 'a') {
    // Traditional wooden village gate archway with curved tiled cap roof
    for (const s of [-1, 1]) {
      builder.addLocalBox('stone', frame, lx + s * hw, y - 0.2, lz, 0.85, 0.85, 0.85, 0xdcd4c6);
      builder.addLocalCyl('woodAccent', frame, lx + s * hw, y + 0.65, lz, 0.26, 0.30, postH, 10, 0xf2d2c0);
    }
    builder.addLocalBox('woodAccent', frame, lx, y + postH + 0.2, lz, width + 1.8, 0.44, 0.42, 0xf0ccba);
    builder.addLocalBox('woodAccent', frame, lx, y + postH - 0.55, lz, width + 0.8, 0.28, 0.30, 0xe6c0ac);
    builder.addPaljakRoof('roofMain', 'trim', 'wood', frame, lx, y + postH + 0.55, lz, width + 1.4, 1.8, 1.55, {
      roofHex: 0xdfe8e4, eaveOverhang: 0.72, cornerLift: 0.54, cornerFlare: 0.26,
    });
  } else if (dir === 'b') {
    // Heritage brick-and-limestone twin entry piers with glowing iron globes
    for (const s of [-1, 1]) {
      builder.addLocalBox('stone', frame, lx + s * hw, y - 0.2, lz, 1.05, 0.7, 1.05, 0xdcd4c4);
      builder.addLocalBox('wallPlain', frame, lx + s * hw, y + 0.5, lz, 0.86, 2.35, 0.86, 0xead8ce);
      builder.addLocalBox('trim', frame, lx + s * hw, y + 2.85, lz, 1.08, 0.24, 1.08, 0xf0e7d6);
      builder.addLocalBox('glow', frame, lx + s * hw, y + 3.12, lz, 0.38, 0.46, 0.38, 0xffd584);
    }
  } else {
    // Rugged Sierra granite & cedar timber portal arch with copper cap
    for (const s of [-1, 1]) {
      builder.addLocalBox('stone', frame, lx + s * hw, y - 0.2, lz, 1.05, 1.8, 1.05, 0xdcd4c6);
      builder.addLocalBox('wood', frame, lx + s * hw, y + 1.6, lz, 0.44, 3.2, 0.44, 0xe8d4be);
    }
    builder.addLocalBox('wood', frame, lx, y + 4.65, lz, width + 1.4, 0.46, 0.52, 0xe6d2ba);
    builder.addLocalGable('wood', 'roofAccent', frame, lx, y + 5.1, lz, width + 1.6, 1.25, 1.75, 0xdec8b0, 0xd8eee5);
  }
}

export function createRealmProps(ctx, dir, materials) {
  const builder = new RealmMeshBuilder(materials, `realm-props-${dir}`);
  const lanternPositions = [];

  const quadArea = ctx.world.areas.find((a) => a.id === 'w354410223');
  const qf = quadArea ? analyzeFootprint(quadArea.ring, [0.21, 0.98]) : null;

  if (qf) {
    const walkX = Math.max(12, qf.hw - 1.4);
    const span = qf.d - 16;

    // 1. Stone lawn curbing along both east and west Quad walkways (keeps real Quad framing crisp)
    for (const side of [-1, 1]) {
      const curbLx = side * (walkX - 2.05);
      const segs = 16;
      const step = (qf.d - 8) / segs;
      for (let i = 0; i < segs; i++) {
        const lz = -qf.hd + 4 + (i + 0.5) * step;
        const [wx, wz] = qf.toWorld(curbLx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        builder.addLocalBox('stone', qf, curbLx, gy - 0.10, lz, 0.42, 0.30, step + 0.14, 0xd4ccbe);
      }
    }

    // 2. Lantern posts + fluttering banners along both sides of the Quad
    const lampCount = 7;
    for (const side of [-1, 1]) {
      for (let i = 0; i < lampCount; i++) {
        const lz = -qf.hd + 8 + (i / (lampCount - 1)) * span;
        const lx = side * (walkX - 2.4);
        const [wx, wz] = qf.toWorld(lx, lz);
        const gy = groundY(ctx, wx, wz, 0);
        const rot = qf.rotY + (side > 0 ? Math.PI : 0);
        addLanternPost(builder, wx, gy, wz, rot, dir, lanternPositions);

        if (i === 1 || i === 3 || i === 5) {
          const blx = side * (walkX + 2.5);
          const [bx, bz] = qf.toWorld(blx, lz + 4.2);
          addBannerPole(builder, bx, groundY(ctx, bx, bz, 0), bz, qf.rotY + (side > 0 ? Math.PI : 0), dir);
        }
      }
    }

    // 3. Quad entry gateway markers flanking the twin perimeter walkways (preserving central vista!)
    for (const side of [-1, 1]) {
      const [ax, az] = qf.toWorld(side * walkX, qf.hd - 10);
      addQuadArch(builder, qf, side * walkX, qf.hd - 10, groundY(ctx, ax, az, 0), 4.6, dir);
    }

    // 4. Low split-rail wooden garden fences bordering sections of the Quad lawn
    for (const side of [-1, 1]) {
      const [fx0, fz0] = qf.toWorld(side * (walkX - 2.3), 12);
      const [fx1, fz1] = qf.toWorld(side * (walkX - 2.3), 38);
      addSplitRailFence(builder, ctx, fx0, fz0, fx1, fz1, dir);
    }

    // 5. Peaceful campus market stalls near the Quad's west & east path aprons
    const [m1x, m1z] = qf.toWorld(-(walkX + 4.8), 22);
    addMarketStall(builder, m1x, groundY(ctx, m1x, m1z, 0), m1z, qf.rotY + Math.PI * 0.5, dir);
    const [m2x, m2z] = qf.toWorld(walkX + 4.8, 30);
    addMarketStall(builder, m2x, groundY(ctx, m2x, m2z, 0), m2z, qf.rotY - Math.PI * 0.5, dir);

    // 6. Peaceful saddled riding horse hitched along the right (west) edge of the Quad in view of VP1!
    const [hx, hz] = qf.toWorld(-walkX + 5.2, 26);
    addHitchedHorse(builder, hx, groundY(ctx, hx, hz, 0), hz, qf.rotY + 0.52, dir);
  }

  // 7. Street dressing along the VP3 eye-level west flank corridor (Ross Hall / Jones <-> Thompson / Frandsen)
  const flankPoints = [
    [57.2, 483, 0.22],
    [65.6, 488, Math.PI + 0.22],
    [61.5, 504, 0.22],
    [70.2, 510, Math.PI + 0.22],
    [66.2, 528, 0.22],
    [74.5, 534, Math.PI + 0.22],
  ];
  for (const [fx, fz, frot] of flankPoints) {
    addLanternPost(builder, fx, groundY(ctx, fx, fz, 0), fz, frot, dir, lanternPositions);
  }
  // Banner poles, wooden stall & split-rail fence along the flank walkway
  addBannerPole(builder, 67.8, groundY(ctx, 67.8, 496, 0), 496, Math.PI + 0.2, dir);
  addBannerPole(builder, 59.5, groundY(ctx, 59.5, 514, 0), 514, 0.2, dir);
  addMarketStall(builder, 56.2, groundY(ctx, 56.2, 497, 0), 497, 1.38, dir);
  addSplitRailFence(builder, ctx, 68.0, 494, 71.2, 508, dir);

  // Carved wooden notice board with pinned parchment flyers along the flank path
  const nby = groundY(ctx, 67.4, 490.5, 0);
  builder.addBox('wood', 67.4, nby, 490.5, 1.85, 2.25, 0.18, 0xdcc5ac, -0.3);
  builder.addBox('wood', 67.4, nby + 1.02, 490.5, 1.56, 1.02, 0.22, 0x7d583c, -0.3);
  const cnb = Math.cos(-0.3), snb = Math.sin(-0.3);
  const pin = (u, dy, w, h, hex) => {
    builder.addBox('trim', 67.4 + u * cnb - 0.12 * snb, nby + dy, 490.5 - u * snb - 0.12 * cnb, w, h, 0.04, hex, -0.3);
  };
  pin(-0.44, 1.46, 0.42, 0.44, 0xeae0c6);
  pin(0.06, 1.38, 0.46, 0.50, 0xdfc99e);
  pin(0.50, 1.50, 0.36, 0.38, 0xcad6dc);
  pin(-0.32, 1.10, 0.38, 0.28, 0xd8c8a8);
  builder.addBox('roofMain', 67.4, nby + 2.20, 490.5, 2.15, 0.28, 0.65, 0xd8e4e0, -0.3);

  const group = builder.build({ castShadow: true, receiveShadow: true });
  ctx.scene.add(group);

  // Soft additive lantern glow halos (1 Points draw call; intensity dialed up at dusk!)
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = 64; haloCanvas.height = 64;
  const hctx = haloCanvas.getContext('2d');
  const hg = hctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  hg.addColorStop(0, 'rgba(255,235,175,1)');
  hg.addColorStop(0.38, 'rgba(255,175,80,0.55)');
  hg.addColorStop(1, 'rgba(255,120,30,0)');
  hctx.fillStyle = hg;
  hctx.fillRect(0, 0, 64, 64);
  const haloTex = new THREE.CanvasTexture(haloCanvas);

  const hPos = new Float32Array(lanternPositions.length * 3);
  const hCol = new Float32Array(lanternPositions.length * 3);
  const cTmp = new THREE.Color();
  lanternPositions.forEach(([x, y, z, hex], i) => {
    hPos[i * 3] = x; hPos[i * 3 + 1] = y; hPos[i * 3 + 2] = z;
    cTmp.setHex(hex);
    hCol[i * 3] = cTmp.r; hCol[i * 3 + 1] = cTmp.g; hCol[i * 3 + 2] = cTmp.b;
  });
  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.BufferAttribute(hPos, 3));
  hGeo.setAttribute('color', new THREE.BufferAttribute(hCol, 3));
  const haloMat = new THREE.PointsMaterial({
    map: haloTex,
    size: 4.5,
    vertexColors: true,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halos = new THREE.Points(hGeo, haloMat);
  halos.name = `lantern-halos-${dir}`;
  ctx.scene.add(halos);

  return {
    group,
    haloMat,
    stats: group.userData.stats,
  };
}
