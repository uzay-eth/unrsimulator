// Rule-based procedural building generators for Directions A, B, and C.
// Driven strictly by OSM/lidar Building fields (fp, holes, base, eave, top, roof, ridge, kind, campus)
// so every rule scales to all 3,665 campus+context buildings.

import * as THREE from 'three';
import { roofModel } from '../world/buildings.js';
import { RealmMeshBuilder, ensureCCW, offsetRing, analyzeFootprint, hashStr } from './mesh.js';

export const QUAD_CENTER = [139.9, 507.3];
export const PRECINCT_RADIUS = 265; // covers the Quad, both flanks, Manzanita Lake edge, and visible north/south backdrop

const SMALL_KINDS = new Set(['roof', 'kiosk', 'hut', 'pavilion', 'shelter', 'shed', 'gazebo']);

function centroidXZ(fp) {
  let sx = 0, sz = 0;
  for (const [x, z] of fp) { sx += x; sz += z; }
  return [sx / fp.length, sz / fp.length];
}

function footprintBounds(fp) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of fp) {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (z < minz) minz = z; if (z > maxz) maxz = z;
  }
  return { minx, maxx, minz, maxz, w: maxx - minx, d: maxz - minz };
}

function isSimpleRectLike(ring, frame) {
  if (ring.length < 4) return false;
  const polyArea = frame.area;
  const obbArea = frame.w * frame.d;
  return obbArea > 1 && polyArea / obbArea > 0.72;
}

/**
 * Shared textured materials for a direction's buildings and landmarks.
 * Exposes `emissiveMaterials` array so atmosphere can dial dusk/night window glow smoothly.
 */
export function createBuildingMaterials(dir, tex) {
  const emissiveMaterials = [];
  const mkStd = (opts) => {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.02, ...opts });
    if (opts.emissiveMap) emissiveMaterials.push(m);
    return m;
  };

  const stone = mkStd({ map: tex.stonePlinth, roughness: 0.94 });
  const wallMain = mkStd({
    map: tex.wallMain,
    emissiveMap: tex.wallMainEmissive || null,
    emissive: tex.wallMainEmissive ? new THREE.Color(0xffbd66) : new THREE.Color(0x000000),
    emissiveIntensity: 0,
    roughness: 0.88,
  });
  const wallCivic = mkStd({
    map: tex.wallCivic,
    emissiveMap: tex.wallCivicEmissive || null,
    emissive: tex.wallCivicEmissive ? new THREE.Color(0xffbd66) : new THREE.Color(0x000000),
    emissiveIntensity: 0,
    roughness: 0.86,
  });
  const wallPlain = mkStd({
    map: tex.wallPlain || tex.wallMain,
    roughness: 0.90,
  });
  const roofMain = mkStd({ map: tex.roofMain, roughness: 0.82, metalness: dir === 'a' ? 0.06 : 0.04 });
  const roofAccent = mkStd({ map: tex.roofAccent, roughness: dir === 'a' ? 0.76 : 0.52, metalness: dir === 'a' ? 0.08 : 0.28 });
  const wood = mkStd({ map: tex.woodDark, roughness: 0.92 });
  const woodAccent = mkStd({ map: tex.woodAccent || tex.woodDark, roughness: 0.84 });
  const trim = mkStd({ roughness: 0.84, metalness: 0.02 });
  const glass = mkStd({ roughness: 0.24, metalness: 0.05 });
  const metal = mkStd({ roughness: 0.42, metalness: 0.36 });
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true });
  glow.userData = { noShadow: true };

  return {
    materials: { stone, wallMain, wallCivic, wallPlain, roofMain, roofAccent, wood, woodAccent, trim, glass, metal, glow },
    emissiveMaterials,
  };
}

// ============================================================================
// DIRECTION A: East Asian Medieval-Fantasy Town (Rule-Based)
// ============================================================================
function addBuildingA(builder, b) {
  const ring = ensureCCW(b.fp);
  if (ring.length < 3) return;
  const r = hashStr(b.id);
  const frame = analyzeFootprint(ring, [0.21, 0.98]);
  const base = b.base;
  const y0 = base - 2.4;
  const wallH = Math.max(3.2, b.eave - base);
  const isPavilion = SMALL_KINDS.has(b.kind) || wallH < 4.5;
  const isCivic = Boolean(b.name) && (wallH >= 13.0 || r < 0.28);
  const wallBucket = isCivic ? 'wallCivic' : 'wallMain';
  const roofBucket = isCivic && r < 0.22 ? 'roofAccent' : 'roofMain';
  const wallTint = isCivic ? 0xf5ead8 : (r < 0.5 ? 0xf7efe0 : 0xebe0cc);
  const roofTint = roofBucket === 'roofAccent' ? 0xdbeee4 : (r < 0.5 ? 0xeef3f0 : 0xdde5e4);
  const woodBucket = isCivic ? 'woodAccent' : 'wood';

  // Special case: open 4-pillar resting pavilion (small roof/shelter footprints)
  if (isPavilion) {
    const plinthTop = base + 0.85;
    builder.addRingWalls('stone', offsetRing(ring, -0.35), y0, plinthTop, { tileW: 3.5, tileH: 2.2, capTop: true, capBucket: 'stone', capHex: 0xc2b9a8 });
    const postH = Math.max(3.0, wallH - 0.8);
    for (const [vx, vz] of offsetRing(ring, 0.35)) {
      builder.addCyl(woodBucket, vx, plinthTop, vz, 0.22, 0.25, postH, 8, 0xf2e4d4);
    }
    builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, plinthTop + postH - 0.15, 0, frame.w, frame.d, Math.max(2.4, Math.min(frame.w, frame.d) * 0.42), {
      roofHex: roofTint,
      eaveOverhang: 1.5,
      cornerLift: 0.78,
    });
    return;
  }

  // 1. Stepped cut-granite gidan foundation plinth
  const plinthH = wallH >= 15 ? 2.1 : wallH >= 10 ? 1.45 : 1.15;
  const plinthTop = base + plinthH;
  const plinthRing = offsetRing(ring, -0.32);
  builder.addRingWalls('stone', plinthRing, y0, plinthTop, {
    tileW: 3.8, tileH: 2.2, hex: 0xeae4d8, aoBot: 0.70, aoTop: 0.96, capTop: true, capBucket: 'stone', capHex: 0xd0c8b8,
  });
  // Top granite coping trim band
  builder.addRingWalls('trim', offsetRing(ring, -0.42), plinthTop - 0.18, plinthTop + 0.06, {
    hex: 0xcfc7b8, aoBot: 0.85, aoTop: 1.0,
  });

  // Determine architectural tier count by real lidar height
  const tiers = wallH >= 16.5 ? 3 : wallH >= 10.5 ? 2 : 1;
  const rectLike = isSimpleRectLike(ring, frame);
  const uOff = Math.floor(r * 12) * 0.5;

  if (tiers === 1) {
    // 1-tier traditional hanok / town hall
    const eaveY = base + wallH;
    builder.addRingWalls(wallBucket, ring, plinthTop, eaveY, {
      tileW: 5.8, tileH: Math.max(3.4, (eaveY - plinthTop) / Math.max(1, Math.round((eaveY - plinthTop) / 3.8))),
      hex: wallTint, aoBot: 0.80, aoTop: 0.76, uOffset: uOff, holes: b.holes,
    });
    // Corner timber columns proud of wall corners
    for (const [vx, vz] of ring) {
      builder.addBox(woodBucket, vx, plinthTop, vz, 0.42, eaveY - plinthTop, 0.42, 0xf2e4d6);
    }
    // Sweeping concave roof
    const roofRise = Math.max(3.0, Math.min(6.2, Math.min(frame.w, frame.d) * 0.28 + (b.top - b.eave) * 0.5));
    if (rectLike) {
      builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, eaveY - 0.18, 0, frame.w, frame.d, roofRise, {
        roofHex: roofTint, eaveOverhang: 1.75, cornerLift: 0.85, cornerFlare: 0.48,
      });
    } else {
      builder.addCurvedEaveSkirt(roofBucket, 'wood', ring, eaveY - 0.25, eaveY + 2.4, {
        outsetBottom: 1.75, insetTop: Math.min(2.2, Math.min(frame.w, frame.d) * 0.14), cornerLift: 0.82, roofHex: roofTint, ridgeBucket: 'trim',
      });
      builder.addFlatCap(roofBucket, offsetRing(ring, Math.min(2.2, Math.min(frame.w, frame.d) * 0.14)), eaveY + 2.4, 0x525d58, 4.0);
      builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, eaveY + 2.2, 0, frame.w * 0.68, frame.d * 0.68, roofRise * 0.78, {
        roofHex: roofTint, eaveOverhang: 1.35, cornerLift: 0.68,
      });
    }
  } else if (tiers === 2) {
    // 2-tier guild / scholar hall with mid-story projecting curved eave skirt + veranda feel
    const midY = plinthTop + (b.eave - plinthTop) * 0.48;
    const topWallY = b.eave;
    builder.addRingWalls(wallBucket, ring, plinthTop, midY, {
      tileW: 6.0, tileH: 3.8, hex: wallTint, aoBot: 0.78, aoTop: 0.72, uOffset: uOff, holes: b.holes,
    });
    for (const [vx, vz] of ring) {
      builder.addBox(woodBucket, vx, plinthTop, vz, 0.48, midY - plinthTop, 0.48, 0xf2e4d6);
    }
    // Lower sweeping curved eave skirt wrapping the exact footprint
    builder.addCurvedEaveSkirt(roofBucket, 'wood', ring, midY - 0.28, midY + 1.55, {
      outsetBottom: 1.55, insetTop: 0.55, cornerLift: 0.68, cornerFlare: 0.36, roofHex: roofTint, ridgeBucket: 'trim',
    });

    // Inset second tier
    const upperRing = offsetRing(ring, 0.62);
    builder.addRingWalls(wallBucket, upperRing, midY + 1.1, topWallY, {
      tileW: 5.8, tileH: 3.8, hex: 0xfbf3e3, aoBot: 0.82, aoTop: 0.74, uOffset: uOff + 0.5,
    });
    const roofRise = Math.max(3.6, Math.min(6.8, Math.min(frame.w, frame.d) * 0.26));
    if (rectLike) {
      builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, topWallY - 0.2, 0, Math.max(4, frame.w - 1.25), Math.max(4, frame.d - 1.25), roofRise, {
        roofHex: roofTint, eaveOverhang: 1.85, cornerLift: 0.92, cornerFlare: 0.50,
      });
    } else {
      builder.addCurvedEaveSkirt(roofBucket, 'wood', upperRing, topWallY - 0.25, topWallY + 2.5, {
        outsetBottom: 1.80, insetTop: 2.0, cornerLift: 0.88, roofHex: roofTint, ridgeBucket: 'trim',
      });
      builder.addFlatCap(roofBucket, offsetRing(upperRing, 2.0), topWallY + 2.5, 0x4c5854, 4.0);
      builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, topWallY + 2.35, 0, frame.w * 0.62, frame.d * 0.62, roofRise * 0.82, {
        roofHex: roofTint, eaveOverhang: 1.45, cornerLift: 0.74,
      });
    }
  } else {
    // 3-tier grand tower / academy citadel for tall campus buildings (>= 16.5 m)
    const span = b.eave - plinthTop;
    const y1 = plinthTop + span * 0.36;
    const y2 = plinthTop + span * 0.72;
    const y3 = b.eave;

    // Tier 1
    builder.addRingWalls(wallBucket, ring, plinthTop, y1, { tileW: 6.2, tileH: 3.9, hex: wallTint, aoBot: 0.78, aoTop: 0.72, uOffset: uOff });
    builder.addCurvedEaveSkirt(roofBucket, 'wood', ring, y1 - 0.3, y1 + 1.5, {
      outsetBottom: 1.55, insetTop: 0.55, cornerLift: 0.68, roofHex: roofTint, ridgeBucket: 'trim',
    });

    // Tier 2
    const r2 = offsetRing(ring, 0.58);
    builder.addRingWalls(wallBucket, r2, y1 + 1.0, y2, { tileW: 6.0, tileH: 3.9, hex: 0xf7eedc, aoBot: 0.82, aoTop: 0.72, uOffset: uOff + 0.4 });
    builder.addCurvedEaveSkirt(roofBucket, 'wood', r2, y2 - 0.3, y2 + 1.5, {
      outsetBottom: 1.65, insetTop: 0.70, cornerLift: 0.74, roofHex: roofTint, ridgeBucket: 'trim',
    });

    // Tier 3 + Grand Pagoda Crown
    const r3 = offsetRing(ring, 1.25);
    builder.addRingWalls('wallCivic', r3, y2 + 1.0, y3, { tileW: 5.8, tileH: 3.8, hex: 0xfaeed6, aoBot: 0.84, aoTop: 0.74, uOffset: uOff + 0.8 });
    builder.addCurvedEaveSkirt(roofBucket, 'wood', r3, y3 - 0.25, y3 + 2.4, {
      outsetBottom: 1.85, insetTop: 1.8, cornerLift: 0.90, roofHex: roofTint, ridgeBucket: 'trim',
    });
    builder.addFlatCap(roofBucket, offsetRing(r3, 1.8), y3 + 2.4, 0x45534e, 4.0);
    builder.addPaljakRoof(roofBucket, 'trim', 'wood', frame, 0, y3 + 2.2, 0, Math.max(5, frame.w * 0.56), Math.max(5, frame.d * 0.56), Math.min(6.2, Math.max(3.6, Math.min(frame.w, frame.d) * 0.22)), {
      roofHex: roofTint, eaveOverhang: 1.45, cornerLift: 0.76,
    });
  }

  // Ground-floor porch awning over the main facade facing the Quad for named flank buildings
  if (b.name && frame.w >= 10 && frame.d >= 8) {
    const [cx, cz] = centroidXZ(ring);
    const toQ = [QUAD_CENTER[0] - cx, QUAD_CENTER[1] - cz];
    const qFrame = analyzeFootprint(ring, toQ);
    const porchW = Math.min(7.5, qFrame.w * 0.36);
    const porchD = 2.6;
    const porchZ = qFrame.hd + porchD * 0.5;
    const porchH = Math.min(4.2, wallH * 0.42);
    builder.addLocalBox('stone', qFrame, 0, y0, porchZ, porchW + 0.6, plinthTop - y0, porchD + 0.4, 0xdcd4c6);
    for (const sx of [-porchW * 0.44, porchW * 0.44]) {
      builder.addLocalCyl(woodBucket, qFrame, sx, plinthTop, porchZ + porchD * 0.34, 0.19, 0.22, porchH, 8, 0xf2e4d4);
    }
    builder.addPaljakRoof(roofBucket, 'trim', 'wood', qFrame, 0, plinthTop + porchH - 0.15, porchZ, porchW + 0.4, porchD + 0.6, 1.65, {
      roofHex: roofTint, eaveOverhang: 0.75, cornerLift: 0.42, cornerFlare: 0.22,
    });
  }
}

// ============================================================================
// DIRECTION B: Painted Heritage UNR (Rule-Based Real Silhouettes + Hand-Painted Craft)
// ============================================================================
function addBuildingB(builder, b) {
  const ring = ensureCCW(b.fp);
  if (ring.length < 3) return;
  const r = hashStr(b.id);
  const frame = analyzeFootprint(ring, [0.21, 0.98]);
  const base = b.base;
  const y0 = base - 2.4;
  const wallH = Math.max(3.0, b.eave - base);
  const uOff = Math.floor(r * 10) * 0.5;

  // Choose heritage UNR material from real campus conventions (brick majority, warm sandstone secondary)
  const useSandstone = r > 0.74 || (b.name || '').toLowerCase().includes('math') || (b.name || '').toLowerCase().includes('student');
  const wallBucket = useSandstone ? 'wallCivic' : 'wallMain';
  const wallTint = useSandstone ? 0xf6eedf : (r < 0.35 ? 0xf5ece4 : r < 0.68 ? 0xe8d9ce : 0xfceee3);

  // Small open shelter / memorial pavilion
  if (SMALL_KINDS.has(b.kind) || wallH < 4.2) {
    builder.addRingWalls('stone', offsetRing(ring, -0.2), y0, base + 0.7, { tileW: 3.5, tileH: 2.0, capTop: true, capBucket: 'stone', capHex: 0xd0c6b2 });
    const postH = Math.max(2.8, wallH - 0.7);
    for (const [vx, vz] of offsetRing(ring, 0.3)) {
      builder.addBox('trim', vx, base + 0.7, vz, 0.34, postH, 0.34, 0xe8dfd0);
    }
    builder.addTaperedRoof('roofAccent', 'trim', ring, base + 0.7 + postH, base + 0.7 + postH + 1.8, { insetBottom: -0.55, insetTop: Math.min(2.2, frame.w * 0.35), roofHex: 0xdfeee6 });
    return;
  }

  // 1. Hand-painted weathered limestone plinth + molded water-table belt
  const plinthH = Math.min(1.6, Math.max(0.95, wallH * 0.12));
  const plinthTop = base + plinthH;
  builder.addRingWalls('stone', offsetRing(ring, -0.18), y0, plinthTop, {
    tileW: 4.0, tileH: 2.2, hex: 0xe6dfd0, aoBot: 0.72, aoTop: 0.96, capTop: true, capBucket: 'trim', capHex: 0xd9cfc0,
  });
  builder.addRingWalls('trim', offsetRing(ring, -0.26), plinthTop - 0.16, plinthTop + 0.08, { hex: 0xeae1cf });

  // 2. Main hand-painted brick or sandstone masonry wall shell (preserving exact OSM footprint & lidar eave!)
  const eaveY = base + wallH;
  const storyH = 3.7;
  builder.addRingWalls(wallBucket, ring, plinthTop, eaveY - 0.45, {
    tileW: 6.2, tileH: storyH, hex: wallTint, aoBot: 0.80, aoTop: 0.84, uOffset: uOff, holes: b.holes,
  });

  // Chunky stone corner pilasters / quoins on campus buildings for early-2000s painted silhouette relief
  if (b.campus && ring.length <= 20) {
    for (const [vx, vz] of ring) {
      builder.addBox('stone', vx, plinthTop, vz, 0.56, eaveY - plinthTop - 0.45, 0.56, 0xeee5d5, 0, { tileW: 2.2, tileH: 2.2 });
    }
  }

  // 3. Projecting cream classical cornice & frieze around the eave
  builder.addRingWalls('trim', offsetRing(ring, -0.14), eaveY - 0.48, eaveY - 0.14, { hex: 0xe4dac6, aoBot: 0.80, aoTop: 0.96 });
  builder.addRingWalls('trim', offsetRing(ring, -0.44), eaveY - 0.14, eaveY + 0.16, { hex: 0xf0e7d6, aoBot: 0.74, aoTop: 1.0, capTop: true, capBucket: 'trim', capHex: 0xd9cfbc });

  // 4. Real lidar roof form rendered with hand-painted shingles / copper / sculpted brick parapet
  const model = roofModel(b);
  const pitched = model.regions != null && (b.top - b.eave) > 0.6;
  if (pitched) {
    const roofRise = Math.max(2.2, Math.min(5.5, b.top - b.eave));
    const insetTop = Math.min(Math.min(frame.w, frame.d) * 0.44, Math.max(2.4, roofRise * 1.45));
    const roofB = r < 0.24 ? 'roofAccent' : 'roofMain';
    builder.addTaperedRoof(roofB, 'trim', ring, eaveY + 0.10, eaveY + roofRise, {
      insetBottom: -0.62,
      insetTop,
      roofHex: roofB === 'roofAccent' ? 0xd9eee5 : 0xf4e8df,
      capBucket: roofB,
      capHex: roofB === 'roofAccent' ? 0x5c8b78 : 0x6f4a3c,
    });
    // Timber/stone ridge cap beam along the crown
    if (frame.w > 8 && frame.d > 6) {
      const alongX = frame.w >= frame.d;
      const rLen = Math.max(2, (alongX ? frame.w : frame.d) - insetTop * 2.1);
      builder.addLocalBox('trim', frame, 0, eaveY + roofRise - 0.06, 0, alongX ? rLen : 0.42, 0.34, alongX ? 0.42 : rLen, 0xdfd5c2);
    }
  } else {
    // Flat / complex real UNR roof: sculpted brick parapet wall + limestone coping + painted mechanical penthouse
    const parH = Math.min(1.05, Math.max(0.65, wallH * 0.08));
    builder.addRingWalls('wallPlain', ring, eaveY + 0.16, eaveY + 0.16 + parH, {
      tileW: 5.5, tileH: 3.0, hex: wallTint, aoBot: 0.85, aoTop: 1.0,
    });
    builder.addRingWalls('trim', offsetRing(ring, -0.14), eaveY + 0.16 + parH, eaveY + 0.36 + parH, {
      hex: 0xebe2d0, capTop: true, capBucket: 'stone', capHex: 0x8d877d,
    });
    // Recessed tar/gravel roof deck inside parapet
    builder.addFlatCap('stone', offsetRing(ring, 0.55), eaveY + 0.28, 0x807b72, 6.0, b.holes);
    // Modest brick & copper-capped rooftop stairwell/mechanical housing (breaks up boxy flat silhouettes)
    if (frame.w >= 14 && frame.d >= 10) {
      const pw = Math.min(7.2, frame.w * 0.26);
      const pd = Math.min(5.4, frame.d * 0.26);
      builder.addLocalBox('wallPlain', frame, frame.hw * 0.12, eaveY + 0.28, -frame.hd * 0.1, pw, 1.9, pd, wallTint);
      builder.addLocalBox('roofAccent', frame, frame.hw * 0.12, eaveY + 2.18, -frame.hd * 0.1, pw + 0.45, 0.28, pd + 0.45, 0xd4ebe2);
    }
  }

  // Subtle painted stone portico/canopy on named flank buildings facing the Quad
  if (b.name && frame.w >= 12 && frame.d >= 9) {
    const [cx, cz] = centroidXZ(ring);
    const qFrame = analyzeFootprint(ring, [QUAD_CENTER[0] - cx, QUAD_CENTER[1] - cz]);
    const pw = Math.min(6.4, qFrame.w * 0.30);
    const pd = 2.2;
    const pz = qFrame.hd + pd * 0.5;
    const ph = Math.min(4.0, wallH * 0.44);
    builder.addLocalBox('stone', qFrame, 0, y0, pz, pw + 0.5, plinthTop - y0, pd + 0.4, 0xdfd6c6);
    for (const sx of [-pw * 0.42, pw * 0.42]) {
      builder.addLocalCyl('trim', qFrame, sx, plinthTop, pz + pd * 0.32, 0.22, 0.24, ph, 10, 0xf2eadc);
    }
    builder.addLocalBox('trim', qFrame, 0, plinthTop + ph, pz, pw + 0.6, 0.48, pd + 0.5, 0xeee5d4);
    builder.addLocalGable('trim', 'roofMain', qFrame, 0, plinthTop + ph + 0.48, pz, pw + 0.4, 1.35, pd + 0.3, 0xeae0ce, 0xebd9cd);
  }
}

// ============================================================================
// DIRECTION C: Sierra Timber-and-Stone Frontier Guild Town (Original Proposal)
// ============================================================================
function addBuildingC(builder, b) {
  const ring = ensureCCW(b.fp);
  if (ring.length < 3) return;
  const r = hashStr(b.id);
  const frame = analyzeFootprint(ring, [0.21, 0.98]);
  const base = b.base;
  const y0 = base - 2.4;
  const wallH = Math.max(3.4, b.eave - base);
  const uOff = Math.floor(r * 11) * 0.5;

  // Small shelter / memorial -> open granite-and-cedar mountain pavilion with copper pyramid roof
  if (SMALL_KINDS.has(b.kind) || wallH < 4.4) {
    builder.addRingWalls('stone', offsetRing(ring, -0.28), y0, base + 0.9, { tileW: 3.4, tileH: 2.2, capTop: true, capBucket: 'stone', capHex: 0xbcb3a4 });
    const postH = Math.max(3.0, wallH - 0.9);
    for (const [vx, vz] of offsetRing(ring, 0.32)) {
      builder.addBox('wood', vx, base + 0.9, vz, 0.38, postH, 0.38, 0xeedcc8);
    }
    builder.addTaperedRoof('roofAccent', 'wood', ring, base + 0.9 + postH, base + 0.9 + postH + 2.3, {
      insetBottom: -0.75, insetTop: Math.min(2.0, frame.w * 0.4), roofHex: 0xdfeee8,
    });
    return;
  }

  // 1. Rugged battered Sierra granite lower story / heavy stone masonry base
  const stoneH = wallH >= 14 ? 3.2 : wallH >= 9 ? 2.1 : 1.5;
  const stoneTop = base + stoneH;
  builder.addRingWalls('stone', offsetRing(ring, -0.26), y0, stoneTop, {
    tileW: 3.8, tileH: 2.3, hex: 0xddd6c9, aoBot: 0.68, aoTop: 0.94, capTop: true, capBucket: 'stone', capHex: 0xc2b9a8,
  });
  // Heavy cedar timber sill beam separating granite base from brick/timber stories
  builder.addRingWalls('wood', offsetRing(ring, -0.34), stoneTop - 0.14, stoneTop + 0.20, { hex: 0xe6d4c0 });

  // 2. Story division: kiln-brick UNR mid-story + corbeled overhanging cedar half-timber upper story!
  const eaveY = base + wallH;
  const remH = Math.max(2.4, eaveY - stoneTop);
  let upperRing = ring;

  if (remH >= 6.8) {
    // Tall/mid campus hall: red kiln-brick mid-story (UNR heritage!) + overhanging timber-plaster gallery story above
    const midY = stoneTop + remH * 0.56;
    builder.addRingWalls('wallMain', ring, stoneTop + 0.2, midY, {
      tileW: 6.0, tileH: 3.7, hex: r < 0.5 ? 0xf6ece4 : 0xebd8cc, aoBot: 0.80, aoTop: 0.72, uOffset: uOff, holes: b.holes,
    });
    // Corbeled overhanging timber floor band (+0.28m projection!)
    upperRing = offsetRing(ring, -0.28);
    builder.addRingWalls('wood', offsetRing(ring, -0.38), midY - 0.15, midY + 0.28, {
      hex: 0xe6d3be, aoBot: 0.66, aoTop: 0.95, capTop: true, capBucket: 'wood', capHex: 0x5c422c,
    });
    // Timber corbel knee brackets under the overhang along long edges
    for (const edge of frame.edges) {
      if (edge.len < 5.0) continue;
      const cnt = Math.min(8, Math.max(2, Math.floor(edge.len / 4.2)));
      for (let i = 1; i < cnt; i++) {
        const u = -edge.len * 0.5 + (edge.len * i) / cnt;
        const bx = edge.mx + edge.tx * u + edge.nx * 0.18;
        const bz = edge.mz + edge.tz * u + edge.nz * 0.18;
        builder.addBox('wood', bx, midY - 0.68, bz, 0.24, 0.58, 0.42, 0xdcc7b0, edge.rotY);
      }
    }
    // Half-timber cream-plaster & cedar upper gallery story
    builder.addRingWalls('wallCivic', upperRing, midY + 0.28, eaveY, {
      tileW: 5.8, tileH: 3.6, hex: 0xf7efe0, aoBot: 0.82, aoTop: 0.76, uOffset: uOff + 0.4,
    });
  } else {
    // Low 1-2 story hall (Ross Hall, Jones Center, Orvis): red kiln-brick OR warm half-timber directly above granite base
    const bkt = r < 0.52 ? 'wallMain' : 'wallCivic';
    builder.addRingWalls(bkt, ring, stoneTop + 0.2, eaveY, {
      tileW: 5.8, tileH: Math.max(3.4, remH / Math.max(1, Math.round(remH / 3.6))),
      hex: 0xf5ecdf, aoBot: 0.80, aoTop: 0.76, uOffset: uOff, holes: b.holes,
    });
  }

  // Heavy dark cedar corner timber posts rising cleanly up to the eaves
  for (const [vx, vz] of upperRing) {
    builder.addBox('wood', vx, stoneTop + 0.2, vz, 0.48, eaveY - (stoneTop + 0.2), 0.48, 0xe8d5c0);
  }
  // Projecting cedar fascia beam right under the steep shingle roof
  builder.addRingWalls('wood', offsetRing(upperRing, -0.30), eaveY - 0.34, eaveY + 0.08, { hex: 0xdecbb5, aoBot: 0.70, aoTop: 0.92 });

  // 3. Steep frontier guild-hall roof crown (applies to EVERY footprint so flat boxes gain storybook silhouettes!)
  const useCopper = r < 0.32 || b.roof === 'hipped';
  const roofB = useCopper ? 'roofAccent' : 'roofMain';
  const roofHex = useCopper ? 0xdbf0e7 : 0xeef2f3;
  const minSpan = Math.min(frame.w, frame.d);
  const roofRise = Math.max(3.2, Math.min(6.4, minSpan * 0.27 + (b.top - b.eave) * 0.45));
  const roofInset = Math.min(minSpan * 0.34, Math.max(2.6, roofRise * 0.92));

  builder.addTaperedRoof(roofB, 'wood', upperRing, eaveY - 0.06, eaveY + roofRise, {
    insetBottom: -0.95,
    insetTop: roofInset,
    roofHex,
    capBucket: useCopper ? 'roofAccent' : 'roofMain',
    capHex: useCopper ? 0x528070 : 0x454f54,
  });

  // Copper ridge cresting beam + tall Sierra granite-and-brick hearth chimney stack!
  const alongX = frame.w >= frame.d;
  const ridgeLen = Math.max(3.0, (alongX ? frame.w : frame.d) - roofInset * 2.1);
  if (minSpan >= 7.5) {
    builder.addLocalBox('metal', frame, 0, eaveY + roofRise - 0.04, 0, alongX ? ridgeLen : 0.42, 0.44, alongX ? 0.42 : ridgeLen, 0x8ab8a4);
    // Stone chimney stack rising near one end of the ridge
    const chU = (alongX ? 1 : 0) * Math.min(frame.hw * 0.45, ridgeLen * 0.38);
    const chV = (alongX ? 0 : 1) * Math.min(frame.hd * 0.45, ridgeLen * 0.38);
    builder.addLocalBox('stone', frame, chU, eaveY + roofRise - 1.2, chV, 1.35, 3.2, 1.35, 0xd8d0c2);
    builder.addLocalBox('trim', frame, chU, eaveY + roofRise + 1.92, chV, 1.62, 0.24, 1.62, 0xe8dfd0);
  }

  // Pitched timber-and-plaster roof dormers along the longest facades (signature storybook RPG detail!)
  for (const edge of frame.edges) {
    if (edge.len < 12.0) continue;
    const nDorm = Math.min(4, Math.max(1, Math.floor((edge.len - 5) / 8.5)));
    const step = (edge.len - 6) / nDorm;
    for (let i = 0; i < nDorm; i++) {
      const u = -edge.len * 0.5 + 3 + (i + 0.5) * step;
      const wx = edge.mx + edge.tx * u - edge.nx * 1.15;
      const wz = edge.mz + edge.tz * u - edge.nz * 1.15;
      const dFrame = {
        toWorld: (lx, lz) => [wx + edge.tx * lx + edge.nx * lz, wz + edge.tz * lx + edge.nz * lz],
        rotY: edge.rotY,
      };
      builder.addLocalBox('wallCivic', dFrame, 0, eaveY + 0.35, 0, 2.0, 2.0, 2.2, 0xf6eedf);
      builder.addLocalGable('wallCivic', roofB, dFrame, 0, eaveY + 2.35, 0, 2.2, 1.15, 2.4, 0xf2e7d2, roofHex);
    }
  }

  // Covered stone-and-timber entrance arcade facing the Quad on named flank halls
  if (b.name && frame.w >= 11 && frame.d >= 8) {
    const [cx, cz] = centroidXZ(ring);
    const qFrame = analyzeFootprint(ring, [QUAD_CENTER[0] - cx, QUAD_CENTER[1] - cz]);
    const pw = Math.min(7.2, qFrame.w * 0.34);
    const pd = 2.6;
    const pz = qFrame.hd + pd * 0.5;
    const ph = Math.min(4.2, wallH * 0.44);
    builder.addLocalBox('stone', qFrame, 0, y0, pz, pw + 0.7, stoneTop - y0, pd + 0.5, 0xd8d0c2);
    for (const sx of [-pw * 0.43, pw * 0.43]) {
      builder.addLocalBox('stone', qFrame, sx, stoneTop, pz + pd * 0.32, 0.52, 1.2, 0.52, 0xd8d0c2);
      builder.addLocalBox('wood', qFrame, sx, stoneTop + 1.2, pz + pd * 0.32, 0.34, Math.max(1.2, ph - 1.2), 0.34, 0xe8d5c0);
    }
    builder.addLocalBox('wood', qFrame, 0, stoneTop + ph, pz, pw + 0.6, 0.34, pd + 0.5, 0xe6d2bc);
    builder.addLocalGable('wallCivic', roofB, qFrame, 0, stoneTop + ph + 0.34, pz, pw + 0.5, 1.7, pd + 0.45, 0xf4e8d2, roofHex);
  }
}

// ============================================================================
// Lightweight harmonised distant context buildings outside the Quad precinct
// ============================================================================
function buildDistantBuildings(ctx, dir, hiddenIds, precinctIds) {
  const { world } = ctx;
  const pos = [], nrm = [], col = [];
  const tmpC = new THREE.Color();

  const palettes = {
    a: { walls: [0xc6b99f, 0xb8a88d, 0x9f765f, 0xbfb298], roofs: [0x3d4b49, 0x455652, 0x3b4943] },
    b: { walls: [0x9b4b38, 0x8b3e2e, 0xc4b396, 0xb5a68e], roofs: [0x6e4b3d, 0x5c7c6e, 0x736d65] },
    c: { walls: [0x994935, 0xcabca0, 0x8e8679, 0xa85b42], roofs: [0x475357, 0x4d7768, 0x574c45] },
  };
  const pal = palettes[dir] || palettes.b;

  const pushTri = (a, b, c, hex) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    tmpC.setHex(hex);
    const s = ny > 0.5 ? 1.0 : 0.92;
    pos.push(...a, ...b, ...c);
    for (let k = 0; k < 3; k++) { nrm.push(nx, ny, nz); col.push(tmpC.r * s, tmpC.g * s, tmpC.b * s); }
  };

  let count = 0;
  for (const b of world.buildings) {
    if (hiddenIds.has(b.id) || precinctIds.has(b.id)) continue;
    const r = hashStr(b.id);
    const wc = pal.walls[Math.floor(r * pal.walls.length)];
    const rc = pal.roofs[Math.floor(hashStr(b.id + 'r') * pal.roofs.length)];
    const y0 = b.base - 1.5;
    const y1 = b.eave;
    const ring = b.fp;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      pushTri([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], wc);
      pushTri([p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], wc);
    }
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    let faces;
    try { faces = THREE.ShapeUtils.triangulateShape(contour, []); } catch { faces = []; }
    for (const [i, j, k] of faces) {
      let A = [contour[i].x, y1, contour[i].y], B = [contour[j].x, y1, contour[j].y], C = [contour[k].x, y1, contour[k].y];
      if ((B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]) < 0) { const t = B; B = C; C = t; }
      pushTri(A, B, C, rc);
    }
    count++;
  }

  // Distant downtown Reno skyline (warm muted silhouette so it harmonises with each direction)
  for (const s of world.meta.skyline || []) {
    let base = Infinity;
    for (const [x, z] of s.fp) base = Math.min(base, ctx.heightAt(x, z));
    const y0 = base - 2, y1 = base + s.height;
    const wc = pal.walls[Math.floor(hashStr(s.id) * pal.walls.length)];
    for (let i = 0; i < s.fp.length; i++) {
      const p = s.fp[i], q = s.fp[(i + 1) % s.fp.length];
      pushTri([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], wc);
      pushTri([p[0], y0, p[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], wc);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `distant-buildings-${dir}`;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  ctx.scene.add(mesh);
  return { mesh, count, triangles: Math.round(pos.length / 9), drawCalls: 1 };
}

/**
 * Build rule-based buildings for the Quad precinct + harmonised distant campus context.
 */
export function createRealmBuildings(ctx, dir, textures, hiddenIds) {
  const { materials, emissiveMaterials } = createBuildingMaterials(dir, textures);
  const builder = new RealmMeshBuilder(materials, `realm-buildings-${dir}`);
  const precinctIds = new Set();
  const precinctList = [];

  for (const b of ctx.world.buildings) {
    if (hiddenIds.has(b.id)) continue;
    const [cx, cz] = centroidXZ(b.fp);
    const dist = Math.hypot(cx - QUAD_CENTER[0], cz - QUAD_CENTER[1]);
    if (dist > PRECINCT_RADIUS) continue;
    precinctIds.add(b.id);
    precinctList.push({ id: b.id, name: b.name || '(unnamed)', roof: b.roof, wallH: +(b.eave - b.base).toFixed(1) });
    if (dir === 'a') addBuildingA(builder, b);
    else if (dir === 'b') addBuildingB(builder, b);
    else addBuildingC(builder, b);
  }

  const group = builder.build({ castShadow: true, receiveShadow: true });
  ctx.scene.add(group);

  const distant = buildDistantBuildings(ctx, dir, hiddenIds, precinctIds);

  return {
    group,
    materials,
    emissiveMaterials,
    precinctIds,
    stats: {
      precinctCount: precinctList.length,
      precinctDrawCalls: group.userData.stats.drawCalls,
      precinctTriangles: group.userData.stats.triangles,
      avgTrisPerBuilding: precinctList.length ? Math.round(group.userData.stats.triangles / precinctList.length) : 0,
      distantCount: distant.count,
      distantTriangles: distant.triangles,
      distantDrawCalls: distant.drawCalls,
    },
  };
}
