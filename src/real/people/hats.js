// Cap and beanie for the realistic people: simple meshes on the head bone, so a hat is a pick on any body and any
// haircut instead of choosing the one person who wears one. Two draws each in the
// colour pass (two material groups: crown, and visor or band); geometry is shared.
import * as THREE from 'three';
import { buildHairFins } from './hairfins.js';

// Hat shapes in a unit frame: the rim is the unit circle in the plane y = 0, the crown rises to y = 1, the front
// is -z. fitHats() scales that frame to the wearer's skull. Group 0 is the crown, group 1 the visor / the cuff.
const CROWN_POWER = { cap: 2.6, beanie: 2.25 }; // 2 is a half ball; more is the fuller crown of sewn panels
/** the crown surface: how far out (0..1) it is at height y (0..1) */
const crownRadius = (kind, y) => Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.max(0, y)), CROWN_POWER[kind])), 1 / CROWN_POWER[kind]);

/** a (cols+1) x (rows+1) grid of points as an indexed geometry; `closed` welds the normals of the first and last column */
function gridGeometry(cols, rows, at, closed = false) {
  const pos = [], idx = [], v = new THREE.Vector3();
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) { at(i / cols, j / rows, v); pos.push(v.x, v.y, v.z); }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (closed) {
    const n = g.getAttribute('normal');
    for (let j = 0; j <= rows; j++) {
      const a = j * (cols + 1), b = a + cols;
      v.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
      n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z);
    }
  }
  return g;
}

let capGeo = null, beanieGeo = null;
function capGeometry() {
  if (capGeo) return capGeo;
  // the crown: six sewn panels read as a full, slightly boxy dome that stands a little taller over the forehead
  const crown = gridGeometry(40, 10, (s, t, v) => {
    const a = s * Math.PI * 2, y = Math.sin(t * Math.PI / 2), r = crownRadius('cap', y);
    const front = Math.max(0, Math.cos(a)); // 1 straight ahead
    v.set(Math.sin(a) * r, y * (1 + 0.05 * front * (1 - y)) - 0.03 * (1 - t), -Math.cos(a) * r * (1 + 0.03 * front * y));
  }, true);
  const button = new THREE.SphereGeometry(0.075, 10, 6); button.scale(1, 0.45, 1); button.translate(0, 0.995, 0);
  // the visor: a stiff curved sheet from the front of the rim, longest straight ahead, its sides bent down
  const A = 1.12, LEN = 0.86;
  const sheet = (lift) => (s, t, v) => {
    const a = (s * 2 - 1) * A, reach = LEN * Math.pow(Math.cos(a * Math.PI / (2 * A)), 0.62);
    const x = Math.sin(a) * (0.985 + 0.05 * t), z = -Math.cos(a) * 0.985 - reach * t;
    v.set(x, 0.02 + lift - 0.13 * t - 0.11 * x * x * (0.35 + 0.65 * t), z);
  };
  // (the sheet runs to the front, so as made it faces down: that is the underside; the top is the one turned over)
  const top = gridGeometry(22, 5, sheet(0.022)), under = gridGeometry(22, 5, sheet(0));
  top.index.array.reverse(); top.computeVertexNormals();
  capGeo = mergeGeometries([[crown, button], [top, under]]);
  return capGeo;
}
function beanieGeometry() {
  if (beanieGeo) return beanieGeo;
  const ribs = 30;
  // a knitted crown gathered at the top, and a folded cuff standing off it, both ribbed
  const crown = gridGeometry(120, 10, (s, t, v) => {
    const a = s * Math.PI * 2, y = 0.3 + 0.7 * Math.sin(t * Math.PI / 2), r = crownRadius('beanie', y) * (1 + 0.012 * Math.cos(a * ribs) * (1 - t));
    v.set(Math.sin(a) * r, y, -Math.cos(a) * r);
  }, true);
  const profile = [[0.985, -0.03], [1.055, -0.02], [1.08, 0.08], [1.082, 0.22], [1.06, 0.33], [0.99, 0.35]];
  const cuff = gridGeometry(120, profile.length - 1, (s, t, v) => {
    const a = s * Math.PI * 2, k = Math.round(t * (profile.length - 1)), [r0, y] = profile[k];
    const r = r0 * (1 + (k > 0 && k < profile.length - 1 ? 0.016 * Math.cos(a * ribs) : 0));
    v.set(Math.sin(a) * r, y, -Math.cos(a) * r);
  }, true);
  beanieGeo = mergeGeometries([[crown], [cuff]]);
  return beanieGeo;
}
/** groups of geometries -> one indexed geometry with a draw group per entry */
function mergeGeometries(groups) {
  const out = new THREE.BufferGeometry();
  const pos = [], nor = [], idx = [];
  let base = 0;
  for (const [gi, list] of groups.entries()) {
    const start = idx.length;
    for (const g of list) {
      const p = g.getAttribute('position'), n = g.getAttribute('normal');
      for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); }
      if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
      else for (let i = 0; i < p.count; i++) idx.push(base + i);
      base += p.count;
      g.dispose();
    }
    out.addGroup(start, idx.length - start, gi);
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

// The skull under the hair, relative to the head joint, standing (x right, y up, z back; metres): the top of the
// head, half the width where a hat band sits, and how far the forehead and the back of the head are from the joint.
// These are the middle of the shipped bodies whose head mesh is the scalp itself (the shaved men; the women whose
// hair is cards lying on the scalp). A body's own head is used as far as it stays near them: on some bodies the
// "head" mesh is a solid volume of hair (the curly m04 is 4 cm bigger all round), and a hat fitted to that perches.
const SKULL = { m: { top: 0.221, hw: 0.085, zf: -0.115, zb: 0.082 }, f: { top: 0.212, hw: 0.08, zf: -0.112, zb: 0.083 } };
// where each hat sits: `drop` the rim's centre below the top of the skull, `tilt` the rim's pitch (front up, back
// down), `pad` the cloth and the hair under it, `slack` the room above the skull
const WEAR = {
  cap: { drop: 0.08, tilt: 0.17, pad: 0.008, slack: 0.004 },
  beanie: { drop: 0.088, tilt: 0.1, pad: 0.01, slack: 0.012 },
  // WARDROBE: skull fit entries for seasonal and UNR hats (Santa hat, Snowflake Beanie, Reindeer Antlers, UNR Cap).
  'santa-hat': { drop: 0.094, tilt: 0.12, pad: 0.011, slack: 0.010 },
  'snow-beanie': { drop: 0.090, tilt: 0.1, pad: 0.01, slack: 0.012 },
  antlers: { drop: 0.085, tilt: 0.0, pad: 0.006, slack: 0.003 },
  'unr-cap': { drop: 0.082, tilt: 0.16, pad: 0.010, slack: 0.008 },
  // QUADFUN: skull fit entries for Claw Machine keepsake hats (Tiny Paper Crown, Quad Propeller Cap, Reno Artist Beret).
  'claw-crown': { drop: 0.068, tilt: 0.04, pad: 0.008, slack: 0.006 },
  'claw-propeller': { drop: 0.084, tilt: 0.12, pad: 0.010, slack: 0.010 },
  'claw-beret': { drop: 0.088, tilt: 0.14, pad: 0.011, slack: 0.012 },
  'frost-crown': { drop: 0.068, tilt: 0.04, pad: 0.008, slack: 0.006 },
};
const PRESS = 0.9;      // hair under a hat is pressed to this share of the hat's size
const PRESS_BELOW = 0.4, PRESS_FULL = 0.06; // and eases out to its own shape this far under the rim (in hat heights)
const SHADE = { cap: 0.6, beanie: 0.82 }; // the visor / the cuff against the crown

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const skulls = new WeakMap(); // geometry -> the measured head
const pressed = new WeakMap(); // geometry -> { cap, beanie } geometries with the hair pressed under that hat
const _v = new THREE.Vector3(), _m = new THREE.Matrix4();

const _hs = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Vector3();
/**
 * The head joint's own frame -> the standing frame around the joint (x right, y up, z back, metres, the joint at the
 * origin). The joint's bind orientation is its standing orientation; its size comes from the live bone (the rig is in
 * centimetres, and no clip scales a bone), so this is the same in every pose. The size is the product of the scales
 * from the joint up to the person, not a quotient of world sizes: a person drawn at no size still gets a hat that fits.
 */
function jointToStanding(person, mesh, out = new THREE.Matrix4()) {
  const head = person.bones.head, hi = mesh.skeleton.bones.indexOf(head);
  person.rig.updateMatrix();
  out.copy(mesh.skeleton.boneInverses[hi]).invert().premultiply(person.rig.matrix).decompose(_p, _q, _hs);
  _hs.set(1, 1, 1);
  for (let o = head; o && o !== person.object; o = o.parent) _hs.multiply(o.scale);
  return out.compose(_p.set(0, 0, 0), _q, _hs);
}
/** the mesh's own vertex frame -> the standing frame around the head joint (true for what moves with the head) */
function meshToStanding(person, mesh, out = new THREE.Matrix4()) {
  const hi = mesh.skeleton.bones.indexOf(person.bones.head);
  return jointToStanding(person, mesh, out).multiply(mesh.skeleton.boneInverses[hi]).multiply(mesh.bindMatrix);
}
const plainGeometry = (mesh) => mesh.userData.hatPlain || mesh.geometry;

/** The wearer's skull for a hat (see SKULL), measured on the head mesh in the bind pose; no pose is read. */
export function measureSkull(person) {
  const mesh = person.lod0, head = person.bones.head;
  if (!mesh?.skeleton) return null;
  const hi = mesh.skeleton.bones.indexOf(head);
  if (hi < 0) return null;
  const geo = plainGeometry(mesh);
  let s = skulls.get(geo);
  if (!s) {
    const pos = geo.getAttribute('position'), uv = geo.getAttribute('uv'), si = geo.getAttribute('skinIndex'), sw = geo.getAttribute('skinWeight');
    const M = meshToStanding(person, mesh), pts = [];
    let top = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (uv.getX(i) > 0.75) continue; // the hair cards have the last quarter of the atlas
      let w = 0; for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === hi) w += sw.getComponent(i, k);
      if (w < 0.5) continue;
      _v.fromBufferAttribute(pos, i).applyMatrix4(M);
      pts.push(_v.x, _v.y, _v.z); if (_v.y > top) top = _v.y;
    }
    const T = SKULL[person.asset.meta.g === 'f' ? 'f' : 'm'];
    s = { ...T, own: null };
    if (pts.length) {
      s.top = clamp(top, T.top - 0.012, T.top + 0.008);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < pts.length; i += 3) {
        if (pts[i + 1] < s.top - 0.075 || pts[i + 1] > s.top - 0.045) continue; // the band a hat sits on
        x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 2]); z1 = Math.max(z1, pts[i + 2]);
      }
      if (x1 > x0) {
        s.own = { top, hw: (x1 - x0) / 2, zf: z0, zb: z1 };
        s.hw = clamp(s.own.hw, T.hw - 0.008, T.hw + 0.005);
        s.zf = clamp(z0, T.zf - 0.02, T.zf + 0.012);
        s.zb = clamp(z1, T.zb - 0.01, T.zb + 0.012);
      }
    }
    skulls.set(geo, s);
  }
  return s;
}

/**
 * Where a cap and a beanie sit on this person's skull. Measured on the bind pose of the mesh, so it can be called in
 * any pose (avatar.js calls it once, right after placing the body); a hat pick reuses the fit.
 */
export function fitHats(person) {
  const head = person.bones.head, mesh = person.lod0;
  if (!head || !mesh?.skeleton) return null;
  person.object.updateWorldMatrix(true, true);
  const sk = measureSkull(person);
  if (!sk) return null;
  // standing frame around the joint -> the joint's own frame, where the hat is parented
  const toHead = jointToStanding(person, mesh).invert();
  const fits = {};
  for (const [kind, w] of Object.entries(WEAR)) {
    const size = new THREE.Vector3(sk.hw + w.pad, w.drop + w.pad + w.slack, (sk.zb - sk.zf) / 2 + w.pad);
    const at = new THREE.Vector3(0, sk.top - w.drop, (sk.zf + sk.zb) / 2);
    const frame = new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromAxisAngle(_v.set(1, 0, 0), w.tilt), size);
    const fit = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(), frame };
    new THREE.Matrix4().multiplyMatrices(toHead, frame).decompose(fit.position, fit.quaternion, fit.scale);
    fits[kind] = fit;
  }
  person.hatFits = fits;
  return fits;
}

/**
 * The mesh's geometry with the hair pressed under a hat: every point above the rim is brought inside the hat, and
 * the hair just under the rim eases back out to its own shape, as hair does under a cap. Shares every attribute
 * but the positions with the plain geometry; the plain geometry itself when nothing sticks out.
 */
function pressedGeometry(person, mesh, kind) {
  const geo = plainGeometry(mesh);
  let set = pressed.get(geo);
  if (!set) pressed.set(geo, set = {});
  if (set[kind]) return set[kind];
  const toHat = new THREE.Matrix4().copy(person.hatFits[kind].frame).invert().multiply(meshToStanding(person, mesh, _m));
  const back = new THREE.Matrix4().copy(toHat).invert();
  const src = geo.getAttribute('position'), out = new Float32Array(src.count * 3);
  let moved = 0;
  for (let i = 0; i < src.count; i++) {
    _v.fromBufferAttribute(src, i);
    const x0 = _v.x, y0 = _v.y, z0 = _v.z;
    _v.applyMatrix4(toHat);
    const flat = Math.hypot(_v.x, _v.z);
    let did = false;
    if (_v.y > -PRESS_BELOW && flat < 2.4) {
      if (_v.y >= 0) {
        const e = _v.length();
        if (e > PRESS) { _v.multiplyScalar(PRESS / e); did = true; }
      } else if (flat > PRESS) {
        // fully in for the first stretch under the rim, then eased out: a long strand that starts above the rim
        // must not cross the rim outside the hat
        let k = clamp((_v.y + PRESS_BELOW) / (PRESS_BELOW - PRESS_FULL), 0, 1); k = k * k * (3 - 2 * k);
        const s = 1 + (PRESS / flat - 1) * k;
        _v.x *= s; _v.z *= s; did = true;
      }
    }
    if (did) { _v.applyMatrix4(back); moved++; } else _v.set(x0, y0, z0);
    out[i * 3] = _v.x; out[i * 3 + 1] = _v.y; out[i * 3 + 2] = _v.z;
  }
  if (!moved) return (set[kind] = geo);
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(geo.attributes)) g.setAttribute(name, name === 'position' ? new THREE.BufferAttribute(out, 3) : a);
  g.setIndex(geo.index);
  for (const gr of geo.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.boundingBox = geo.boundingBox?.clone() ?? null; g.boundingSphere = geo.boundingSphere?.clone() ?? null; // its own: the plain mesh's must not change with it
  g.userData.pressedFor = kind; g.userData.moved = moved;
  return (set[kind] = g);
}

/** the body's meshes (and the hair fins) drawn with the hair pressed under `kind`, or plain again for no hat */
// WARDROBE: exported so seasonal hats reuse skull hair pressing and restoration safely.
export function wearGeometry(person, kind) {
  if (!person?.meshes || !person?.bones?.head) return;
  if (kind && !person.hatFits?.[kind]) return;
  for (const mesh of person.meshes) {
    if (!mesh.isSkinnedMesh || !mesh.geometry.getAttribute('skinIndex')) continue;
    if (!mesh.skeleton || mesh.skeleton.bones.indexOf(person.bones.head) < 0) continue; // nothing of it moves with the head
    const plain = plainGeometry(mesh);
    const g = kind ? pressedGeometry(person, mesh, kind) : plain;
    if (g !== plain) mesh.userData.hatPlain = plain;
    if (mesh.geometry !== g) mesh.geometry = g;
  }
  const fins = person.extras?.find((x) => x.name === 'hairFins'), lod0 = person.lod0;
  if (fins && lod0) {
    const plain = plainGeometry(lod0);
    plain.computeBoundingBox();
    const bb = plain.boundingBox, ext = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
    const fg = buildHairFins(lod0.geometry, 0.007 * ext / (person.asset.meta.height || 1.75));
    if (fg && fins.geometry !== fg) fins.geometry = fg;
  }
}

/**
 * Put `kind` ('cap' | 'beanie' | 'none') on the person's head in `colour`. The same kind only changes colour; a new
 * hat uses the skull fit (fitHats), presses the hair under it and stays hidden while the body is still fading in.
 */
export function setHat(person, kind, colour = 0x1e5288) {
  const cur = person.hat;
  if (cur && cur.userData.kind === kind) { cur.material[0].color.setHex(colour); cur.material[1].color.setHex(colour).multiplyScalar(SHADE[kind]); return cur; }
  if (cur) {
    if (person.fade?.held) person.fade.held = person.fade.held.filter((h) => h !== cur);
    cur.removeFromParent(); for (const m of cur.material) m.dispose(); person.hat = null;
  }
  const head = person.bones.head;
  const fit = (kind === 'cap' || kind === 'beanie') && head ? (person.hatFits || fitHats(person))?.[kind] : null;
  wearGeometry(person, fit ? kind : null);
  if (!fit) return null;
  const mat = new THREE.MeshStandardMaterial({ color: colour, roughness: kind === 'beanie' ? 0.95 : 0.78, metalness: 0, side: THREE.DoubleSide });
  const second = new THREE.MeshStandardMaterial({ color: new THREE.Color(colour).multiplyScalar(SHADE[kind]), roughness: kind === 'beanie' ? 0.95 : 0.62, metalness: 0, side: THREE.DoubleSide });
  const hat = new THREE.Mesh(kind === 'cap' ? capGeometry() : beanieGeometry(), [mat, second]);
  hat.name = 'real:hat'; hat.castShadow = true; hat.userData.kind = kind;
  hat.position.copy(fit.position); hat.quaternion.copy(fit.quaternion); hat.scale.copy(fit.scale);
  head.add(hat);
  person.hat = hat;
  if (person.fade?.held) { hat.visible = false; person.fade.held.push(hat); }
  return hat;
}

/** For tests and tools: how far outside the crown of the worn hat a world point is, in hat sizes (<= 0: under it or below its rim). */
export function outsideHat(person, worldPoint) {
  const hat = person.hat;
  if (!hat) return 0;
  _v.copy(worldPoint).applyMatrix4(_m.copy(hat.matrixWorld).invert());
  return _v.y > 0.02 ? Math.hypot(_v.x, _v.z) - crownRadius(hat.userData.kind, _v.y) : 0;
}
