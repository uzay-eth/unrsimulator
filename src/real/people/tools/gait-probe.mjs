// Gait probe (no GPU): a person at a steady speed, or one one-shot standing. Per run: the knee in front of the
// hip-ankle line (cm, + = forward, a backward knee is negative), hand below shoulder (m), elbow bend (deg), pelvis.
//   node src/real/people/tools/gait-probe.mjs public/real/people m17 3.6        node ... m17 0 scoop
import * as THREE from 'three';
import fs from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
const { Person } = await import('../person.js');
const [packDir, id, spArg, oneShot] = process.argv.slice(2);
const pub = new URL('../../../../public/real/people/', import.meta.url).pathname;
const parse = async (f) => { const b = await fs.readFile(f); return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej)); };
const ix = JSON.parse(await fs.readFile(packDir + '/people.json').catch(() => fs.readFile(pub + 'people.json')));
const meta = ix.people.find((p) => p.id === id);
const [doc, anim] = await Promise.all([parse(pub + id + '.l1.glb'), parse(packDir + '/anim-' + meta.g + '.glb')]);
const clips = {}; for (const c of anim.animations) clips[c.name] = c;
const strides = {}; for (const [k, v] of Object.entries(ix.anims[meta.g])) if (v.stride) strides[k] = v.stride;
let lod1 = null; doc.scene.traverse((o) => { if (o.isSkinnedMesh) lod1 = o; });
const tex = new THREE.Texture();
const p = new Person({ id, meta, scene: doc.scene, lod0: null, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips }, { quality: 'low', strides, seed: 1, castShadow: false });
const v = Number(spArg); const dt = 1 / 60;
const B = p.bones, n = (k) => p.rig.getObjectByName(k);
const b = p.bones;
const bn = { lT: b.lThigh, lC: b.lCalf, lF: b.lFoot, rT: b.rThigh, rC: b.rCalf, rF: b.rFoot, lS: b.lUpper, lH: b.lHand, rS: b.rUpper, rH: b.rHand, pel: b.pelvis, lE: b.lFore, rE: b.rFore };
const P = (o) => o.getWorldPosition(new THREE.Vector3());
let x = 0, t = 0; const rows = [];
if (oneShot) { for (let i = 0; i < 60; i++) p.update(dt, { speed: 0, grounded: true }); p.playOneShot(oneShot, {}); }
let minKnee = 1e9, minHang = 1e9, minPel = 1e9, maxPel = -1e9, minElb = 1e9;
for (let i = 0; i < (oneShot ? 96 : 240); i++) {
  x += v * dt; p.object.position.set(0, 0, -x); p.update(dt, { speed: v, grounded: true }); t += dt; p.object.updateMatrixWorld(true);
  if (!oneShot && t < 2) continue;
  const knee = (T, C, F) => { const a = P(T), b = P(C), c = P(F); const bend = a.distanceTo(c) < a.distanceTo(b) + b.distanceTo(c) - 0.03; return bend ? ((a.z + c.z) / 2 - b.z) * 100 : 99; };
  const kl = knee(bn.lT, bn.lC, bn.lF), kr = knee(bn.rT, bn.rC, bn.rF);
  const hang = Math.min(P(bn.lS).y - P(bn.lH).y, P(bn.rS).y - P(bn.rH).y);
  // elbow: angle upper->fore vs fore->hand (deg, 0 = straight)
  const elb = (S, E, H) => { const a = P(S), b = P(E), c = P(H); return THREE.MathUtils.radToDeg(b.clone().sub(a).angleTo(c.clone().sub(b))); };
  const el = Math.min(elb(bn.lS, bn.lE, bn.lH), elb(bn.rS, bn.rE, bn.rH));
  const py = P(bn.pel).y;
  minKnee = Math.min(minKnee, kl, kr); minHang = Math.min(minHang, hang); minPel = Math.min(minPel, py); maxPel = Math.max(maxPel, py); minElb = Math.min(minElb, el);
  if (oneShot && i % 12 === 0) { const lf = Math.min(P(bn.lF).y, P(bn.rF).y), toe = Math.min(P(b.lToe).y, P(b.rToe).y), hd = Math.min(P(bn.lH).y, P(bn.rH).y); const sh = P(bn.lS), el = P(bn.lE), hh = P(bn.lH); rows.push(`sh=${sh.y.toFixed(2)} arm=${(sh.distanceTo(el) + el.distanceTo(hh)).toFixed(2)} reachDist=${sh.distanceTo(hh).toFixed(2)} t=${t.toFixed(2)} pel=${py.toFixed(2)} lowFoot=${lf.toFixed(2)} toe=${toe.toFixed(2)} lowHand=${hd.toFixed(2)}`); }
}
console.log(JSON.stringify({ id, v, oneShot, loco: p.locoName, kneeFwdMinCm: +minKnee.toFixed(1), handBelowShoulderMinM: +minHang.toFixed(2), elbowMinDeg: +minElb.toFixed(0), pelvis: [+minPel.toFixed(2), +maxPel.toFixed(2)] }));
if (rows.length) console.log(rows.join('\n'));
