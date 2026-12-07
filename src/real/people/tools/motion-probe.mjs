// Motion probe (no GPU): drives one real person through fixed scenarios in node and measures the feet.
//   node src/real/people/tools/motion-probe.mjs [personId=m17] [fps=60]   (steady-speed sliding: slip-probe.mjs)
// Prints, per scenario: planted-foot slip per step (cm), feet travel while the body stands (cm/s), and the walk
// clip's weight after a stop. Used for the before/after numbers in docs/mmo/P/.
import * as THREE from 'three';
import fs from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

globalThis.document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }) }) };
const { Person } = await import('../person.js');

const [id = 'm17', fpsArg = '60', mode = ''] = process.argv.slice(2);
const fps = Number(fpsArg);
const root = new URL('../../../../public/real/people/', import.meta.url);
const parse = async (f) => {
  const b = await fs.readFile(new URL(f, root));
  return new Promise((res, rej) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
};
const index = JSON.parse(await fs.readFile(new URL('people.json', root)));
const meta = index.people.find((p) => p.id === id);
const [doc, anim] = await Promise.all([parse(id + '.l1.glb'), parse('anim-' + meta.g + '.glb')]);
const clips = {}; for (const c of anim.animations) clips[c.name] = c;
const strides = {}; for (const [k, v] of Object.entries(index.anims[meta.g])) if (v.stride) strides[k] = v.stride;
let lod1 = null; doc.scene.traverse((o) => { if (o.isSkinnedMesh) lod1 = o; });
const tex = new THREE.Texture();
const asset = { id, meta, scene: doc.scene, lod0: null, lod1, textures: { map: tex, normalMap: null, maskMap: tex }, clips, gait: index.anims[meta.g] };

const scene = new THREE.Scene();
function makePerson() {
  const p = new Person(asset, { quality: 'low', castShadow: false, strides, seed: 1 });
  p.footLockAlways = true; // as an avatar (the player) has it
  scene.add(p.object);
  return p;
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** Run a speed profile; returns per-frame feet world positions and body position. */
function run(profile, seconds, inPlace = false) {
  const p = makePerson();
  const dt = 1 / fps;
  const frames = [];
  let x = 0, t = 0;
  // warm up standing
  for (let i = 0; i < fps * 2; i++) p.update(dt, { speed: 0, grounded: true });
  for (let i = 0; i < seconds * fps; i++, t += dt) {
    const { v, turnRate = 0, heading = 0 } = profile(t);
    if (!inPlace) x += v * dt;
    p.object.position.set(0, 0, -x); // moves toward -z (its facing)
    p.object.rotation.y = heading;
    p.update(dt, { speed: v, grounded: true, turnRate });
    p.object.updateMatrixWorld(true);
    p.bones.lFoot.getWorldPosition(_a); p.bones.rFoot.getWorldPosition(_b);
    const w = (n) => { const a = p.actions.get(n); return a ? a.getEffectiveWeight() : 0; };
    frames.push({ t, v, l: _a.clone(), r: _b.clone(), loco: p.locoName ? w(p.locoName) : 0, stop: Math.max(w('walkstop'), w('runstop')) });
  }
  frames.played = p.locoName;
  scene.remove(p.object); p.dispose();
  return frames;
}

/** Slip of the planted (lower) foot: horizontal travel while it stays the lower foot, per step, in cm. */
function slipPerStep(frames, from = 0, to = Infinity) {
  const fr = frames.filter((f) => f.t >= from && f.t <= to);
  const out = [];
  for (const foot of ['l', 'r']) {
    const minY = Math.min(...fr.map((f) => f[foot].y));
    let acc = 0, prev = null, inStance = false;
    for (const f of fr) {
      const pos = f[foot];
      const down = pos.y < minY + 0.03;
      if (down) { if (prev) acc += Math.hypot(pos.x - prev.x, pos.z - prev.z); prev = pos; inStance = true; }
      else { if (inStance) out.push(acc); acc = 0; prev = null; inStance = false; }
    }
  }
  if (out.length > 2) { out.sort((a, b) => a - b); }
  const mean = out.reduce((s, v) => s + v, 0) / Math.max(1, out.length);
  return { steps: out.length, slipCm: +(mean * 100).toFixed(1) };
}
function slipPerStepOld(frames, from = 0, to = Infinity) {
  const steps = [];
  let cur = null, acc = 0, prev = null;
  for (const f of frames) {
    if (f.t < from || f.t > to) continue;
    const foot = f.l.y < f.r.y ? 'l' : 'r';
    const pos = f[foot];
    if (cur === foot && prev) { const dx = pos.x - prev.x, dz = pos.z - prev.z; acc += Math.hypot(dx, dz); }
    else { if (cur) steps.push(acc); acc = 0; cur = foot; }
    prev = pos;
  }
  if (steps.length > 2) steps.shift(); // first partial stance
  const mean = steps.reduce((s, v) => s + v, 0) / Math.max(1, steps.length);
  return { steps: steps.length, slipCm: +(mean * 100).toFixed(1) };
}

/** Feet travel while the body is standing still (cm per second, both feet, horizontal). */
function standingFeetTravel(frames, from, to) {
  let d = 0, n = 0, prev = null;
  for (const f of frames) {
    if (f.t < from || f.t > to) continue;
    if (prev) { d += Math.hypot(f.l.x - prev.l.x, f.l.z - prev.l.z) + Math.hypot(f.r.x - prev.r.x, f.r.z - prev.r.z); n++; }
    prev = f;
  }
  return +((d / Math.max(1e-6, n / fps)) * 100).toFixed(1);
}

const out = {};
// (the takes' own speeds and stride phases are measured by gait-meta.mjs, which also writes them to people.json)
// steady gaits
for (const [name, v] of [['walk 1.3 m/s', 1.3], ['jog 3.6 m/s (player walk)', 3.6], ['run 7.2 m/s (player run)', 7.2]]) {
  out[name] = slipPerStep(run(() => ({ v }), 6), 2, 6);
}
// stop: the controller's decay after key-up (damp 12/s) from 3.6 m/s at t = 3 s, then stand
const stopProfile = (t) => ({ v: t < 3 ? 3.6 : 3.6 * Math.exp(-12 * (t - 3)) });
const stop = run(stopProfile, 8);
out['stop from 3.6: feet travel 0.5-1.5 s after key-up (cm/s)'] = standingFeetTravel(stop, 3.5, 4.5);
out['stop from 3.6: feet travel 1.5-5 s after key-up (cm/s)'] = standingFeetTravel(stop, 4.5, 8);
out['stop from 3.6: walk clip weight 0.5 s after key-up'] = +stop.find((f) => f.t >= 3.5).loco.toFixed(3);
// a residual speed that never reaches zero (stick or trackpad release, network smoothing): 0.2 m/s
const crawl = run(() => ({ v: 0.2 }), 6);
out['standing with residual 0.2 m/s: feet travel (cm/s)'] = standingFeetTravel(crawl, 2, 6);
// idle only
const idle = run(() => ({ v: 0 }), 12);
out['idle 12 s: feet travel (cm/s)'] = standingFeetTravel(idle, 0, 12);
// turning in place: heading turns at 3 rad/s, speed 0
const turn = run((t) => ({ v: 0, turnRate: 3, heading: t * 3 }), 4);
out['turn in place 3 rad/s: feet travel (cm/s)'] = standingFeetTravel(turn, 0.5, 4);
console.log(JSON.stringify({ person: id, fps, ...out }, null, 1));
