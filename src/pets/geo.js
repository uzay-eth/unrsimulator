// Low-poly procedural 3D companion pet geometries (docs/designs/pets.md §6.1).
// Single-mesh vertex-animated models (forward +x, up +y, right +z, feet on y = 0, metres).
// Every vertex carries:
//   aRig   = (partId, weight, _, _)
//   aPivot = joint pivot (x, y, z)
// Every species stays strictly <= 450 triangles so each active pet renders in 1 draw call
// (2 for Lake Tahoe Trout: opaque animated fish + translucent floating water bowl).
import * as THREE from 'three';

export const PET_PART = Object.freeze({
  BODY: 0,
  HEAD: 1,
  TAIL: 2,
  LEG_FL: 3, // front-left / left wing / left leg
  LEG_FR: 4, // front-right / right wing / right leg
  LEG_BL: 5, // back-left
  LEG_BR: 6, // back-right
  EAR: 7,    // ears / crest / fins
});

export const PET_MAX_TRIS = 450;

class PetShape {
  constructor() {
    this.pos = [];
    this.col = [];
    this.rig = [];
    this.piv = [];
  }
  add(geo, mat4, color, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (mat4) g.applyMatrix4(mat4);
    const p = g.attributes.position;
    const c = new THREE.Color(color);
    const piv = o.pivot || [0, 0, 0];
    const part = o.part || 0;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      this.pos.push(x, y, z);
      this.col.push(c.r, c.g, c.b);
      const w = typeof o.w === 'function' ? o.w(x, y, z) : (o.w ?? 1);
      this.rig.push(part, w, 0, 0);
      this.piv.push(piv[0], piv[1], piv[2]);
    }
    if (g !== geo) g.dispose();
    geo.dispose();
    return this;
  }
  box(cx, cy, cz, sx, sy, sz, color, o) {
    return this.add(new THREE.BoxGeometry(sx, sy, sz), new THREE.Matrix4().makeTranslation(cx, cy, cz), color, o);
  }
  lump(cx, cy, cz, rx, ry, rz, color, o) {
    return this.add(new THREE.IcosahedronGeometry(1, 0), new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(cx, cy, cz), color, o);
  }
  gem(cx, cy, cz, rx, ry, rz, color, o) {
    return this.add(new THREE.OctahedronGeometry(1, 0), new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(cx, cy, cz), color, o);
  }
  cone(cx, cy, cz, r, h, sides, rotX, rotY, rotZ, color, o) {
    const m = new THREE.Matrix4();
    m.makeRotationFromEuler(new THREE.Euler(rotX || 0, rotY || 0, rotZ || 0));
    m.setPosition(cx, cy, cz);
    return this.add(new THREE.ConeGeometry(r, h, sides), m, color, o);
  }
  cyl(a, b, r0, r1, sides, color, o) {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const d = vb.clone().sub(va);
    const len = Math.max(0.001, d.length());
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    const mid = va.add(vb).multiplyScalar(0.5);
    return this.add(new THREE.CylinderGeometry(r1, r0, len, sides, 1, false), new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1)), color, o);
  }
  tri(a, b, c, color, o = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
    return this.add(g, null, color, o);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aRig', new THREE.Float32BufferAttribute(this.rig, 4));
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Wolf Pup: Nevada silver-grey wolf cub, pale chest/muzzle, dark nose/ears, Nevada blue collar + silver tag. */
export function buildWolfPupGeo() {
  const s = new PetShape();
  const coat = 0x7b8896;
  const darkCoat = 0x525d6b;
  const pale = 0xdce2e8;
  const nose = 0x1a1e24;
  const collar = 0x0d4f9c;
  const tag = 0xe4ebf2;

  // Torso, chest fluff, Nevada-blue collar + tiny silver tag
  s.lump(0.0, 0.25, 0, 0.22, 0.125, 0.115, coat);
  s.lump(0.11, 0.24, 0, 0.12, 0.115, 0.11, pale);
  s.lump(-0.13, 0.24, 0, 0.11, 0.11, 0.105, darkCoat);
  s.cyl([0.16, 0.28, 0], [0.21, 0.34, 0], 0.082, 0.075, 6, collar);
  s.gem(0.24, 0.27, 0, 0.022, 0.026, 0.014, tag);

  // Head, muzzle, nose, eyes, tall pointed wolf ears
  const neck = [0.20, 0.33, 0];
  const hd = { part: PET_PART.HEAD, pivot: neck, w: 1 };
  s.lump(0.25, 0.39, 0, 0.115, 0.105, 0.105, coat, hd);
  s.box(0.35, 0.365, 0, 0.11, 0.068, 0.078, pale, hd);
  s.box(0.41, 0.382, 0, 0.028, 0.026, 0.032, nose, hd);
  for (const side of [-1, 1]) {
    s.box(0.325, 0.42, side * 0.064, 0.02, 0.022, 0.018, nose, hd);
    s.cone(0.22, 0.515, side * 0.068, 0.042, 0.115, 4, side * 0.14, 0, -0.1, darkCoat, hd);
    s.cone(0.232, 0.505, side * 0.066, 0.022, 0.072, 3, side * 0.14, 0, -0.1, pale, hd);
  }

  // Four sturdy pup legs + pale paws
  const legs = [
    [0.13, -0.075, PET_PART.LEG_FL],
    [0.13, 0.075, PET_PART.LEG_FR],
    [-0.14, -0.075, PET_PART.LEG_BL],
    [-0.14, 0.075, PET_PART.LEG_BR],
  ];
  for (const [lx, lz, part] of legs) {
    const piv = [lx, 0.18, lz];
    s.box(lx, 0.10, lz, 0.058, 0.16, 0.056, darkCoat, { part, pivot: piv });
    s.box(lx + 0.018, 0.022, lz, 0.074, 0.042, 0.060, pale, { part, pivot: piv });
  }

  // Fluffy wagging tail with pale tip
  const tailBase = [-0.21, 0.27, 0];
  s.lump(-0.27, 0.33, 0, 0.072, 0.052, 0.052, darkCoat, { part: PET_PART.TAIL, pivot: tailBase, w: 0.55 });
  s.lump(-0.34, 0.40, 0, 0.068, 0.056, 0.056, pale, { part: PET_PART.TAIL, pivot: tailBase, w: 1 });

  return { body: s.build(), bowl: null, hoverY: 0, labelY: 0.72 };
}

/** Desert Jackrabbit: sandy Great Basin hare, huge black-tipped ears, compact haunches, white cotton tail. */
export function buildJackrabbitGeo() {
  const s = new PetShape();
  const fur = 0xc9a87a;
  const back = 0xa6855c;
  const belly = 0xf2ead9;
  const tip = 0x222024;
  const nose = 0xd48b84;

  // Compact arched body
  s.lump(0.0, 0.19, 0, 0.175, 0.115, 0.105, fur);
  s.lump(-0.07, 0.20, 0, 0.12, 0.115, 0.115, back);
  s.lump(0.05, 0.145, 0, 0.11, 0.065, 0.085, belly);

  // Head + tall black-tipped jackrabbit ears
  const neck = [0.14, 0.25, 0];
  const hd = { part: PET_PART.HEAD, pivot: neck, w: 1 };
  s.lump(0.18, 0.30, 0, 0.095, 0.085, 0.082, fur, hd);
  s.box(0.268, 0.285, 0, 0.024, 0.02, 0.028, nose, hd);
  for (const side of [-1, 1]) {
    s.box(0.23, 0.32, side * 0.056, 0.018, 0.022, 0.018, tip, hd);
    // Long two-segment jackrabbit ear with black tip
    s.cyl([0.155, 0.37, side * 0.045], [0.11, 0.54, side * 0.078], 0.028, 0.024, 4, fur, hd);
    s.cone(0.095, 0.59, side * 0.088, 0.024, 0.09, 4, side * 0.2, 0, 0.25, tip, hd);
  }

  // Front paws + long hind hopping feet
  for (const [side, part] of [[-1, PET_PART.LEG_FL], [1, PET_PART.LEG_FR]]) {
    const piv = [0.10, 0.13, side * 0.058];
    s.box(0.10, 0.068, side * 0.058, 0.042, 0.13, 0.042, fur, { part, pivot: piv });
  }
  for (const [side, part] of [[-1, PET_PART.LEG_BL], [1, PET_PART.LEG_BR]]) {
    const piv = [-0.09, 0.13, side * 0.082];
    s.lump(-0.09, 0.11, side * 0.082, 0.075, 0.068, 0.045, back, { part, pivot: piv });
    s.box(-0.03, 0.024, side * 0.082, 0.135, 0.044, 0.048, belly, { part, pivot: piv });
  }

  // Fluffy cotton tail
  s.lump(-0.185, 0.19, 0, 0.058, 0.056, 0.056, belly, { part: PET_PART.TAIL, pivot: [-0.15, 0.18, 0], w: 1 });

  return { body: s.build(), bowl: null, hoverY: 0, labelY: 0.74 };
}

/** Sage Grouse: plump high-desert gamebird, white chest ruff, golden cheek accent, fanned spiky tail. */
export function buildSageGrouseGeo() {
  const s = new PetShape();
  const sage = 0x7d8c69;
  const mottle = 0x5c664f;
  const ruff = 0xf0f2ec;
  const throat = 0x262925;
  const gold = 0xe5b842;
  const beak = 0x3b352c;
  const leg = 0x9b8662;

  // Plump grouse body + proud puffed white breast ruff + subtle golden air-sac pips
  s.lump(0.0, 0.23, 0, 0.19, 0.145, 0.145, sage);
  s.lump(0.10, 0.25, 0, 0.125, 0.12, 0.13, ruff);
  for (const side of [-1, 1]) {
    s.gem(0.185, 0.245, side * 0.058, 0.032, 0.03, 0.028, gold);
    // Folded side wings
    s.lump(-0.02, 0.24, side * 0.13, 0.13, 0.085, 0.042, mottle, {
      part: side < 0 ? PET_PART.LEG_FL : PET_PART.LEG_FR,
      pivot: [0.02, 0.28, side * 0.11],
    });
  }

  // Head, dark throat, short beak, comb
  const neck = [0.13, 0.34, 0];
  const hd = { part: PET_PART.HEAD, pivot: neck, w: 1 };
  s.lump(0.16, 0.40, 0, 0.075, 0.068, 0.065, mottle, hd);
  s.lump(0.17, 0.35, 0, 0.052, 0.048, 0.052, throat, hd);
  s.cone(0.245, 0.395, 0, 0.024, 0.062, 4, 0, 0, -Math.PI / 2, beak, hd);
  for (const side of [-1, 1]) s.box(0.20, 0.425, side * 0.044, 0.016, 0.016, 0.016, gold, hd);

  // Iconic fanned spiky grouse tail (5 spikes)
  const tailBase = [-0.15, 0.26, 0];
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.28;
    const tx = -0.25 - Math.cos(a) * 0.06;
    const ty = 0.39 - Math.abs(i) * 0.018;
    const tz = Math.sin(a) * 0.19;
    s.cone(tx, ty, tz, 0.022, 0.22, 3, a * 0.8, 0, 0.55, i % 2 === 0 ? mottle : sage, {
      part: PET_PART.TAIL, pivot: tailBase, w: 1,
    });
  }

  // Waddling legs
  for (const [side, part] of [[-1, PET_PART.LEG_BL], [1, PET_PART.LEG_BR]]) {
    const piv = [0.01, 0.11, side * 0.068];
    s.box(0.01, 0.055, side * 0.068, 0.032, 0.11, 0.032, leg, { part, pivot: piv });
    s.box(0.038, 0.012, side * 0.068, 0.082, 0.022, 0.062, leg, { part, pivot: piv });
  }

  return { body: s.build(), bowl: null, hoverY: 0, labelY: 0.68 };
}

/** Lake Tahoe Trout: vivid Sierra cutthroat trout swimming inside a translucent floating water bowl. */
export function buildTahoeTroutGeo() {
  // Opaque swimming fish (local origin = bowl center; swims in a circle via vertex shader)
  const f = new PetShape();
  const emerald = 0x2b7e6c;
  const silver = 0xd6e8ef;
  const stripe = 0xe86438;
  const fin = 0xf0a66e;
  const eye = 0x121820;

  // Trout body (offset slightly from center so orbiting looks lively)
  f.lump(0.0, 0.0, 0.075, 0.115, 0.052, 0.044, emerald, { part: PET_PART.BODY, pivot: [0, 0, 0.075] });
  f.lump(0.01, -0.014, 0.075, 0.095, 0.034, 0.042, silver, { part: PET_PART.BODY, pivot: [0, 0, 0.075] });
  f.box(0.02, 0.0, 0.075, 0.13, 0.018, 0.088, stripe, { part: PET_PART.BODY, pivot: [0, 0, 0.075] });
  // Dorsal fin + eyes
  f.tri([0.02, 0.046, 0.075], [-0.055, 0.044, 0.075], [-0.035, 0.095, 0.075], fin, { part: PET_PART.BODY, pivot: [0, 0, 0.075] });
  for (const side of [-1, 1]) {
    f.box(0.082, 0.012, 0.075 + side * 0.032, 0.016, 0.016, 0.016, eye, { part: PET_PART.BODY, pivot: [0, 0, 0.075] });
  }
  // Forked swishing tail fin
  const tp = [-0.105, 0.0, 0.075];
  f.tri(tp, [-0.185, 0.055, 0.075], [-0.16, 0.0, 0.075], fin, { part: PET_PART.TAIL, pivot: tp, w: 1 });
  f.tri(tp, [-0.16, 0.0, 0.075], [-0.185, -0.055, 0.075], fin, { part: PET_PART.TAIL, pivot: tp, w: 1 });

  // Translucent floating glass bowl + crystal rim + inner water disc
  const b = new PetShape();
  const glass = 0x7fd8f0;
  const water = 0x2c9ec4;
  const rim = 0xc8f2ff;
  // Bowl shell (low-poly sphere flattened at top & bottom)
  b.add(new THREE.IcosahedronGeometry(0.24, 1), new THREE.Matrix4().makeScale(1.0, 0.86, 1.0), glass);
  // Water meniscus disc inside
  b.add(new THREE.CylinderGeometry(0.21, 0.21, 0.02, 10, 1, false), new THREE.Matrix4().makeTranslation(0, 0.08, 0), water);
  // Floating collar rim ring
  b.add(new THREE.CylinderGeometry(0.155, 0.175, 0.038, 10, 1, true), new THREE.Matrix4().makeTranslation(0, 0.20, 0), rim);

  return { body: f.build(), bowl: b.build(), hoverY: 0.88, labelY: 0.36 };
}

/** Campus Raven: glossy obsidian-violet bird that glides & beats wings at shoulder height. */
export function buildRavenGeo() {
  const s = new PetShape();
  const obsidian = 0x252236;
  const violet = 0x453b6b;
  const beak = 0x16161c;
  const eye = 0xe8d58b;

  // Sleek torso & head
  s.lump(0.0, 0.0, 0, 0.16, 0.082, 0.078, obsidian);
  s.lump(0.06, 0.02, 0, 0.095, 0.072, 0.07, violet);
  const neck = [0.12, 0.04, 0];
  const hd = { part: PET_PART.HEAD, pivot: neck, w: 1 };
  s.lump(0.18, 0.075, 0, 0.068, 0.062, 0.058, obsidian, hd);
  s.cone(0.275, 0.065, 0, 0.028, 0.11, 4, 0, 0, -Math.PI / 2 - 0.12, beak, hd);
  for (const side of [-1, 1]) s.box(0.21, 0.092, side * 0.042, 0.016, 0.016, 0.016, eye, hd);

  // Wedge tail
  const tp = [-0.12, 0.0, 0];
  s.tri(tp, [-0.31, 0.02, -0.075], [-0.31, 0.02, 0.075], violet, { part: PET_PART.TAIL, pivot: tp, w: 1 });
  s.tri(tp, [-0.31, 0.02, 0.075], [-0.31, 0.02, -0.075], obsidian, { part: PET_PART.TAIL, pivot: tp, w: 1 });

  // Swept double-sided raven wings (beat via LEG_FL / LEG_FR vertex shader)
  for (const [side, part] of [[-1, PET_PART.LEG_FL], [1, PET_PART.LEG_FR]]) {
    const piv = [0.02, 0.045, side * 0.065];
    const z = (v) => side * v;
    const A = [0.10, 0.045, z(0.065)];
    const B = [-0.09, 0.035, z(0.065)];
    const C = [-0.07, 0.055, z(0.24)];
    const D = [0.08, 0.055, z(0.23)];
    const E = [-0.04, 0.045, z(0.42)];
    const wFn = (_x, _y, vz) => Math.min(1, Math.abs(vz - piv[2]) / 0.36);
    const o = { part, pivot: piv, w: wFn };
    // Upper & lower faces for crisp double-sided visibility
    s.tri(A, B, C, obsidian, o); s.tri(A, C, B, violet, o);
    s.tri(A, C, D, violet, o); s.tri(A, D, C, obsidian, o);
    s.tri(D, C, E, obsidian, o); s.tri(D, E, C, violet, o);
  }

  return { body: s.build(), bowl: null, hoverY: 1.22, labelY: 0.28 };
}

/** Bighorn Lamb (Rare): Nevada's state animal — warm cream wool, curved gold horns, dark hooves. */
export function buildBighornLambGeo() {
  const s = new PetShape();
  const wool = 0xe8dcc2;
  const warm = 0xd2be97;
  const muzzle = 0x5c4c3e;
  const hoof = 0x26211e;
  const gold = 0xe4b84a;
  const goldHi = 0xf7d87c;

  // Woolly torso + fluffy crest
  s.lump(0.0, 0.27, 0, 0.22, 0.145, 0.13, wool);
  s.lump(0.11, 0.28, 0, 0.125, 0.125, 0.12, warm);
  s.lump(-0.12, 0.275, 0, 0.12, 0.125, 0.115, wool);

  // Head + sculpted curving gold bighorn horns!
  const neck = [0.19, 0.35, 0];
  const hd = { part: PET_PART.HEAD, pivot: neck, w: 1 };
  s.lump(0.25, 0.42, 0, 0.10, 0.095, 0.088, warm, hd);
  s.box(0.34, 0.39, 0, 0.085, 0.062, 0.068, muzzle, hd);
  for (const side of [-1, 1]) {
    s.box(0.31, 0.435, side * 0.056, 0.018, 0.02, 0.018, hoof, hd);
    // Ear
    s.box(0.20, 0.445, side * 0.098, 0.036, 0.026, 0.056, warm, hd);
    // 3-segment curled golden bighorn horn
    s.cyl([0.23, 0.49, side * 0.045], [0.17, 0.56, side * 0.11], 0.032, 0.026, 5, gold, hd);
    s.cyl([0.17, 0.56, side * 0.11], [0.14, 0.48, side * 0.155], 0.026, 0.020, 5, goldHi, hd);
    s.cyl([0.14, 0.48, side * 0.155], [0.21, 0.45, side * 0.135], 0.020, 0.012, 4, gold, hd);
  }

  // Nimble legs with dark hooves
  const legs = [
    [0.12, -0.075, PET_PART.LEG_FL],
    [0.12, 0.075, PET_PART.LEG_FR],
    [-0.13, -0.075, PET_PART.LEG_BL],
    [-0.13, 0.075, PET_PART.LEG_BR],
  ];
  for (const [lx, lz, part] of legs) {
    const piv = [lx, 0.19, lz];
    s.box(lx, 0.11, lz, 0.048, 0.16, 0.048, warm, { part, pivot: piv });
    s.box(lx + 0.008, 0.024, lz, 0.052, 0.046, 0.052, hoof, { part, pivot: piv });
  }

  // Short fluffy lamb tail
  s.lump(-0.22, 0.30, 0, 0.055, 0.048, 0.045, wool, { part: PET_PART.TAIL, pivot: [-0.19, 0.29, 0], w: 1 });

  return { body: s.build(), bowl: null, hoverY: 0, labelY: 0.78 };
}

const BUILDERS = Object.freeze({
  'wolf-pup': buildWolfPupGeo,
  'jackrabbit': buildJackrabbitGeo,
  'sage-grouse': buildSageGrouseGeo,
  'tahoe-trout': buildTahoeTroutGeo,
  'raven': buildRavenGeo,
  'bighorn-lamb': buildBighornLambGeo,
});

/** Build procedural geometry bundle `{ body, bowl, hoverY, labelY }` for a pet species. */
export function buildPetGeo(species) {
  const fn = BUILDERS[species] || BUILDERS['wolf-pup'];
  return fn();
}

/** Count triangles in a BufferGeometry. */
export function geoTriCount(geo) {
  if (!geo) return 0;
  if (geo.index) return Math.floor(geo.index.count / 3);
  return Math.floor((geo.attributes?.position?.count || 0) / 3);
}
