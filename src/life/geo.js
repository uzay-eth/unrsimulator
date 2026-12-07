// Hand-built low-poly animals. Model frame: forward +x, up +y, right +z, feet on y = 0, metres.
// Every vertex carries what the vertex stage needs to animate it without bones:
//   aRig   = (part id, weight along the part, tint slot, leg height of the model)
//   aPivot = the joint the part turns about
// Tint slot 0 keeps the vertex colour, 1 multiplies by the instance's first colour, 2 by its second.
import * as THREE from 'three';

class Shape {
  constructor(legH = 0) { this.pos = []; this.col = []; this.rig = []; this.piv = []; this.legH = legH; }
  // o: { part, slot, pivot: [x,y,z], w: number | (x,y,z) => number }
  add(geo, m, color, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (m) g.applyMatrix4(m);
    const p = g.attributes.position, c = new THREE.Color(color), piv = o.pivot || [0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      this.pos.push(x, y, z);
      this.col.push(c.r, c.g, c.b);
      this.rig.push(o.part || 0, typeof o.w === 'function' ? o.w(x, y, z) : (o.w ?? 0), o.slot || 0, this.legH);
      this.piv.push(piv[0], piv[1], piv[2]);
    }
    g.dispose(); if (g !== geo) geo.dispose();
    return this;
  }
  lump(cx, cy, cz, rx, ry, rz, color, o) { return this.add(new THREE.IcosahedronGeometry(1, 0), new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(cx, cy, cz), color, o); }
  gem(cx, cy, cz, rx, ry, rz, color, o) { return this.add(new THREE.OctahedronGeometry(1, 0), new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(cx, cy, cz), color, o); }
  box(cx, cy, cz, sx, sy, sz, color, o) { return this.add(new THREE.BoxGeometry(sx, sy, sz), new THREE.Matrix4().makeTranslation(cx, cy, cz), color, o); }
  // a tapered limb from a to b
  limb(a, b, r0, r1, sides, color, o) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va), L = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, L, sides, 1, false);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return this.add(g, new THREE.Matrix4().compose(va.clone().add(vb).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)), color, o);
  }
  tri(a, b, c, color, o = {}, ws = null) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
    const n0 = this.rig.length;
    this.add(g, null, color, o);
    if (ws) for (let i = 0; i < 3; i++) this.rig[n0 + i * 4 + 1] = ws[i];
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aRig', new THREE.Float32BufferAttribute(this.rig, 4));
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(this.piv, 3));
    g.computeVertexNormals();
    return g;
  }
}

const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);

// Every colour starts from the game's palette (ctx.palette), so a different look carries the animals with it.
export function lifeColors(P) {
  return {
    drakeBody: mix(P.concrete, P.trunk, 0.3), drakeHead: mix(P.conifer, 0x0d6b3f, 0.55),
    henBody: mix(P.trunk, P.grassDry, 0.5), henHead: mix(P.trunk, P.grassDry, 0.3),
    bill: mix(P.grassDry, 0xf2a21c, 0.75), leg: mix(P.track, 0xe88422, 0.6),
    gooseBody: mix(P.trunk, P.concrete, 0.45), gooseNeck: mix(P.asphalt, 0x0e1014, 0.8), gooseBreast: mix(P.concreteWarm, P.trunk, 0.2),
    white: mix(P.trim, 0xffffff, 0.3), dark: mix(P.asphalt, 0x15171b, 0.6),
    squirrelGrey: mix(P.trunk, P.asphalt, 0.4), squirrelFox: mix(P.brick, 0xc0621e, 0.5), belly: mix(P.stucco, 0xffffff, 0.35), tailTip: mix(P.trim, P.concrete, 0.3),
    bird: mix(P.trunk, P.asphalt, 0.45), birdPale: mix(P.concrete, P.trunk, 0.35), soarer: mix(P.trunk, P.brickDark, 0.4), bat: mix(P.trunk, P.concreteWarm, 0.3),
  };
}

// part ids used by the vertex stage (src/life/render.js)
export const FOWL = { BODY: 0, HEAD: 1, WING_L: 2, WING_R: 3, LEG_L: 4, LEG_R: 5 };
export const SQ = { BODY: 0, HEAD: 1, FORE: 2, HIND: 3, TAIL: 4 };
export const BIRD = { BODY: 0, WING_L: 1, WING_R: 2 };

// One builder for the duck and the goose: the same bird at two sizes with a different neck and markings.
export function buildFowl(C, goose) {
  const k = goose ? 1.5 : 1;                 // body size
  const leg = goose ? 0.2 : 0.1;
  const s = new Shape(leg);
  const W = 0xffffff;
  const by = leg + 0.125 * k;                // body centre height
  // body (tint 1), paler breast, tail
  s.lump(0, by, 0, 0.25 * k, 0.13 * k, 0.15 * k, W, { slot: 1 });
  if (goose) {
    s.lump(0.13 * k, by - 0.01, 0, 0.13 * k, 0.115 * k, 0.135 * k, C.gooseBreast);
    s.lump(-0.2 * k, by + 0.005, 0, 0.09 * k, 0.085 * k, 0.11 * k, C.white);       // white rump
    s.add(new THREE.ConeGeometry(0.055 * k, 0.16 * k, 4), new THREE.Matrix4().makeRotationZ(1.15).setPosition(-0.29 * k, by + 0.03 * k, 0), C.dark);
  } else {
    s.add(new THREE.ConeGeometry(0.06, 0.15, 4), new THREE.Matrix4().makeRotationZ(1.0).setPosition(-0.27, by + 0.045, 0), 0xcfcfcf, { slot: 1 });
  }
  // wings: built spread along z from the shoulder; the vertex stage folds them back along the body at rest
  for (const side of [-1, 1]) {
    const piv = [0.03 * k, by + 0.06 * k, side * 0.1 * k];
    const g = new THREE.BoxGeometry(0.19 * k, 0.022 * k, 0.3 * k);
    s.add(g, new THREE.Matrix4().makeTranslation(piv[0] - 0.02 * k, piv[1], piv[2] + side * 0.15 * k), 0xa9a9a9,
      { part: side < 0 ? FOWL.WING_L : FOWL.WING_R, pivot: piv, slot: 1 });
  }
  // neck and head (tint 2), bill
  const nb = goose ? [0.2 * k, by + 0.05 * k, 0] : [0.19, by + 0.05, 0];
  const nt = goose ? [0.29 * k, by + 0.37 * k, 0] : [0.23, by + 0.17, 0];
  const head = { part: FOWL.HEAD, pivot: nb, slot: 2 };
  const wy = (x, y) => Math.min(1, Math.max(0, (y - nb[1]) / (nt[1] - nb[1])));
  s.limb(nb, nt, 0.05 * k, 0.036 * k, 5, W, { ...head, w: wy });
  s.lump(nt[0] + 0.02 * k, nt[1] + 0.03 * k, 0, 0.072 * k * (goose ? 0.85 : 1), 0.058 * k * (goose ? 0.8 : 1), 0.055 * k * (goose ? 0.8 : 1), W, { ...head, w: 1 });
  if (goose) s.lump(nt[0] + 0.012 * k, nt[1] + 0.018 * k, 0, 0.036 * k, 0.034 * k, 0.052 * k, C.white, { part: FOWL.HEAD, pivot: nb, w: 1 }); // cheek patch
  s.box(nt[0] + (goose ? 0.1 : 0.105) * k, nt[1] + 0.02 * k, 0, 0.09 * k * (goose ? 0.8 : 1), 0.024 * k, 0.05 * k * (goose ? 0.75 : 1), goose ? C.dark : C.bill, { part: FOWL.HEAD, pivot: nb, w: 1 });
  // legs and feet
  for (const side of [-1, 1]) {
    const piv = [-0.02 * k, leg, side * 0.06 * k], o = { part: side < 0 ? FOWL.LEG_L : FOWL.LEG_R, pivot: piv };
    const col = goose ? C.dark : C.leg;
    s.box(piv[0], leg / 2, piv[2], 0.022 * k, leg, 0.022 * k, col, o);
    s.box(piv[0] + 0.03 * k, 0.008, piv[2], 0.085 * k, 0.016, 0.06 * k, col, o);
  }
  return s.build();
}

export function buildSquirrel(C) {
  const s = new Shape(0);
  const W = 0xffffff;
  const hip = [-0.06, 0.06, 0];
  s.lump(0.005, 0.078, 0, 0.105, 0.058, 0.055, W, { slot: 1 });
  s.lump(-0.05, 0.072, 0, 0.068, 0.068, 0.066, 0xe8e8e8, { slot: 1 });
  s.lump(0.035, 0.052, 0, 0.075, 0.036, 0.044, C.belly);
  const neck = [0.085, 0.09, 0], hd = { part: SQ.HEAD, pivot: neck };
  s.lump(0.128, 0.108, 0, 0.052, 0.043, 0.041, W, { ...hd, slot: 1 });
  for (const side of [-1, 1]) s.add(new THREE.ConeGeometry(0.016, 0.04, 4), new THREE.Matrix4().makeTranslation(0.112, 0.158, side * 0.026), 0xd8d8d8, { ...hd, slot: 1 });
  s.box(0.176, 0.1, 0, 0.014, 0.014, 0.018, C.dark, hd);
  for (const side of [-1, 1]) {
    s.box(0.072, 0.03, side * 0.036, 0.022, 0.06, 0.02, 0xd0d0d0, { part: SQ.FORE, pivot: [0.072, 0.06, 0], slot: 1 });
    s.box(-0.035, 0.016, side * 0.052, 0.07, 0.032, 0.026, 0xd0d0d0, { part: SQ.HIND, pivot: [-0.05, 0.05, 0], slot: 1 });
  }
  // the tail: overlapping bushy lumps that arch up over the back, each turning a little more than the last
  const base = [-0.1, 0.075, 0], tl = { part: SQ.TAIL, pivot: base, slot: 1 };
  s.lump(-0.125, 0.115, 0, 0.04, 0.06, 0.04, 0xd9d9d9, { ...tl, w: 0.25 });
  s.lump(-0.145, 0.185, 0, 0.05, 0.068, 0.05, 0xf2f2f2, { ...tl, w: 0.5 });
  s.lump(-0.14, 0.258, 0, 0.054, 0.066, 0.054, 0xffffff, { ...tl, w: 0.75 });
  s.lump(-0.105, 0.318, 0, 0.048, 0.054, 0.048, C.tailTip, { part: SQ.TAIL, pivot: base, w: 1 });
  s.hip = hip;
  return s.build();
}

// perching bird, soaring bird and bat share this one shape at different sizes, colours and wing beats
export function buildBird() {
  const s = new Shape(0);
  const W = 0xffffff;
  s.lump(0, 0.055, 0, 0.1, 0.046, 0.046, W, { slot: 1 });
  s.gem(0.098, 0.088, 0, 0.038, 0.034, 0.033, 0xe6e6e6, { slot: 1 });
  s.add(new THREE.ConeGeometry(0.012, 0.045, 3), new THREE.Matrix4().makeRotationZ(-Math.PI / 2).setPosition(0.15, 0.084, 0), 0x3a3a3a);
  s.tri([-0.07, 0.055, 0], [-0.21, 0.05, -0.042], [-0.21, 0.05, 0.042], 0xbdbdbd, { slot: 1 });
  for (const side of [-1, 1]) {
    const z = (v) => side * v, piv = [0.01, 0.075, z(0.034)], o = { part: side < 0 ? BIRD.WING_L : BIRD.WING_R, pivot: piv, slot: 1 };
    const A = [0.065, 0.075, z(0.034)], B = [-0.055, 0.075, z(0.034)], Cc = [-0.05, 0.075, z(0.13)], D = [0.05, 0.075, z(0.13)], E = [-0.02, 0.075, z(0.22)];
    s.tri(A, B, Cc, 0xcfcfcf, o, [0, 0, 0.55]);
    s.tri(A, Cc, D, 0xcfcfcf, o, [0, 0.55, 0.55]);
    s.tri(D, Cc, E, 0xa8a8a8, o, [0.55, 0.55, 1]);
  }
  return s.build();
}

// the V a swimming bird leaves on the water: two thin flat blades trailing from the breast (4 triangles)
export function buildWake(C) {
  const s = new Shape(0);
  for (const side of [-1, 1]) {
    const z = (v) => side * v;
    s.tri([0.3, 0, z(0.02)], [-0.9, 0, z(0.5)], [-0.9, 0, z(0.36)], C.white);
    s.tri([0.3, 0, z(0.02)], [-0.35, 0, z(0.2)], [-0.35, 0, z(0.12)], C.white);
  }
  return s.build();
}
