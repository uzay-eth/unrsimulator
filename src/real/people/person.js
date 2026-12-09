// One animated person: a clone of a Rocketbox model (shared geometry, own skeleton), its material, an
// AnimationMixer over the gender's shared clips, LOD switching, and pose layers on top of the clips:
//  - locomotion matched to ground speed: the walk and run takes are blended by speed with their strides lined up, each
//    at (close to) its own cadence, and the foot on the ground is held where it landed (two-bone IK) until it lifts,
//  - idle with the clip's own weight shifts, both feet held where they stand (a turn or a drift re-steps them),
//    emotes, sitting on the ground,
//  - a jump pose from vertical speed, and two-bone IK for riding (bike pedals and bars, horse stirrups and reins).
import * as THREE from 'three';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { createPersonMaterial, applyLook } from './material.js';
import { attachBackpack } from './backpack.js';

const BN = (s) => 'Bip01_' + s.replace(/ /g, '_');
export const BONES = {
  pelvis: BN('Pelvis'), spine: BN('Spine'), spine1: BN('Spine1'), spine2: BN('Spine2'), neck: BN('Neck'), head: BN('Head'),
  lClav: BN('L Clavicle'), lUpper: BN('L UpperArm'), lFore: BN('L Forearm'), lHand: BN('L Hand'),
  rClav: BN('R Clavicle'), rUpper: BN('R UpperArm'), rFore: BN('R Forearm'), rHand: BN('R Hand'),
  lThigh: BN('L Thigh'), lCalf: BN('L Calf'), lFoot: BN('L Foot'), lToe: BN('L Toe0'),
  rThigh: BN('R Thigh'), rCalf: BN('R Calf'), rFoot: BN('R Foot'), rToe: BN('R Toe0'),
};
for (const side of ['L', 'R']) for (const n of ['0', '01', '02', '1', '11', '12', '2', '21', '22', '3', '31', '32', '4', '41', '42']) BONES['f' + side + n] = BN(side + ' Finger' + n);

// After glTF import the Rocketbox root faces +z; the game's avatars face -z.
const FACE_FIX = Math.PI;
// scoop reach: measured on m17/f08 at the gather, wrists 0.15/0.22 m up (fingers at the ground), toes down, head up
export const SCOOP_LEAN = -1.1, SCOOP_ARM = 0.3; // lean of Spine1+Spine2, hand target ahead of the feet (m)
const _sa = new THREE.Vector3(), _sb = new THREE.Vector3(), _sc = new THREE.Vector3(), _sj = new THREE.Vector3(), _sh = new THREE.Vector3(), _st = new THREE.Vector3(), _qI = new THREE.Quaternion();

// Gaits: clips of one family (the walks, the runs) are blended by speed, stride for stride; between the families
// (a fast walk and a slow run have nothing in common) the gait changes over a short cross-fade, still in step.
const WALKS = new Set(['walk', 'walk2', 'walkslow', 'walkfast']);
// the ground speed (m/s) at which each take's planted foot does not slide, when people.json carries none
// (measured on the shipped clips by tools/gait-meta.mjs, men's pack)
const STRIDE_DEFAULT = { walk: 0.98, walk2: 1.29, walkslow: 0.8, walkfast: 1.41, run: 2.99, runfast: 5.68 };
// a walk is sped up to this share of the fastest walk take before the person breaks into a run
const WALK_STRETCH = 1.3;
// Standing on the idle take: how far each upper arm is brought in to the side (rad, [left, right] per gender), how far
// forward the arms hang, and the bend of the elbows. There is little room: the men's take holds the wrists 27 cm from
// the middle of the body and 4 cm in is where the sleeves meet the jackets; the women's take holds the left arm
// against the hip (19.7 cm, the right 22.1), so theirs goes out a little. Measured on all 16 bodies (idle.test.mjs).
export const ARM_HANG = { in: { m: [0.04, 0.02], f: [-0.03, 0] }, forward: 0.08, elbow: 0.3 };
// A hand at rest: the bend of each finger joint from the knuckle outward (rad), a little more toward the little finger,
// and how far the thumb comes in beside the index finger (share of the way). `slack`: a finger the take itself bends
// by no more than this (rad, over its three joints) gets the whole rest bend; past it the rest bend shrinks by what
// the take bends more, so a hand the take closes (a run, a phone, a cheer) is left as the take made it.
export const HAND_REST = { curl: [0.3, 0.55, 0.28], perFinger: 0.1, thumb: 0.45, slack: 0.8 };
function wrapPi(a) { return a - Math.PI * 2 * Math.round(a / (Math.PI * 2)); }

const LOOP_CLIPS = new Set(['idle', 'idle2', 'look', 'talk', 'phone', 'sit', 'dance', 'walk', 'walk2', 'walkslow', 'walkfast', 'run', 'runfast']);
const PINGPONG = new Set(['idle', 'idle2', 'talk', 'phone', 'sit', 'look']);
// 'sit' is not a clip: the Rocketbox chair-sit needs the biped root we drop, so ground sitting is posed by IK
export const EMOTES = { wave: 'wave', cheer: 'cheer', clap: 'clap', laugh: 'laugh', shrug: 'shrug', dance: 'dance', point: 'point' };

// scratch
const _target = new THREE.Vector3(), _pole = new THREE.Vector3(), _axis = new THREE.Vector3();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _k = new THREE.Vector3();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _rx = new THREE.Vector3(), _fw = new THREE.Vector3(), _upW = new THREE.Vector3(), _qT = new THREE.Quaternion();
const _lk0 = new THREE.Vector3(), _lk1 = new THREE.Vector3(), _lk2 = new THREE.Vector3(), _lk3 = new THREE.Vector3(), _lk4 = new THREE.Vector3(), _lq = new THREE.Quaternion();

function smooth01(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

let blobTex = null;
export function contactShadowTexture() {
  if (blobTex) return blobTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)'); grd.addColorStop(0.35, 'rgba(0,0,0,0.55)');
  grd.addColorStop(0.7, 'rgba(0,0,0,0.18)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  blobTex = new THREE.CanvasTexture(c);
  blobTex.colorSpace = THREE.SRGBColorSpace;
  return blobTex;
}
let blobGeo = null, blobMat = null;
export function makeContactShadow(w = 0.6, d = 0.45) {
  if (!blobGeo) { blobGeo = new THREE.PlaneGeometry(1, 1); blobGeo.rotateX(-Math.PI / 2); }
  if (!blobMat) {
    blobMat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, depthWrite: false, opacity: 0.75,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false });
  }
  const m = new THREE.Mesh(blobGeo, blobMat);
  m.scale.set(w, 1, d); m.position.y = 0.015; m.renderOrder = 1; m.name = 'contactShadow';
  m.castShadow = false; m.receiveShadow = false;
  return m;
}

/** rotate `bone` so that, in world space, it is pre-multiplied by `qWorld` */
export function rotateBoneWorld(bone, qWorld) {
  bone.getWorldQuaternion(_q1);
  _q1.premultiply(qWorld);
  bone.parent.getWorldQuaternion(_q2).invert();
  bone.quaternion.copy(_q2.multiply(_q1));
  bone.updateMatrixWorld(true);
}

/** Two-bone IK in world space. Moves `upper` and `lower` so `end` reaches `target`; the middle joint bends toward `pole`. */
export function solveTwoBone(upper, lower, end, target, pole, weight = 1) {
  upper.getWorldPosition(_a); lower.getWorldPosition(_b); end.getWorldPosition(_c);
  const l1 = _a.distanceTo(_b), l2 = _b.distanceTo(_c);
  if (l1 < 1e-4 || l2 < 1e-4) return;
  _v1.copy(target).sub(_a);
  let d = _v1.length();
  if (d < 1e-5) return;
  d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
  const u = _v1.normalize();
  _v2.copy(pole).sub(_a); _v2.addScaledVector(u, -_v2.dot(u));
  if (_v2.lengthSq() < 1e-8) _v2.set(0, 0, 1).addScaledVector(u, -u.z);
  _v2.normalize();
  const ax = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - ax * ax, 0));
  _k.copy(_a).addScaledVector(u, ax).addScaledVector(_v2, h); // knee/elbow
  // upper: B -> K
  _v3.copy(_b).sub(_a).normalize(); _v4.copy(_k).sub(_a).normalize();
  _q3.setFromUnitVectors(_v3, _v4);
  if (weight < 1) _q3.slerp(_q2.identity(), 1 - weight);
  rotateBoneWorld(upper, _q3);
  // lower: C' -> T
  lower.getWorldPosition(_b); end.getWorldPosition(_c);
  _v3.copy(_c).sub(_b).normalize();
  _v4.copy(target).sub(_b); _v4.normalize();
  _q3.setFromUnitVectors(_v3, _v4);
  if (weight < 1) _q3.slerp(_q2.identity(), 1 - weight);
  rotateBoneWorld(lower, _q3);
}

export class Person {
  /**
   * @param asset  loaded person asset
   * @param opts   { look: null|{skin,hair,top,bottom,shoes}, castShadow, idleClip, walkClip, seed }
   */
  constructor(asset, opts = {}) {
    this.asset = asset;
    this.g = asset.meta.g;
    this.object = new THREE.Group();
    this.object.name = 'RealPerson:' + asset.id;
    this.rig = skeletonClone(asset.scene);
    this.rig.rotation.y = FACE_FIX;
    this.object.add(this.rig);
    this.material = createPersonMaterial(asset, opts.look || null, opts.quality || 'high');
    this.meshes = [];
    this.rig.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.material = this.material;
        o.castShadow = opts.castShadow !== false;
        o.receiveShadow = true;
        o.frustumCulled = false; // skinned bounds are the bind pose; the group is culled by distance instead
        this.meshes.push(o);
      }
    });
    this.lod0 = this.meshes.find((m) => m.name.startsWith('lod0')) || null;
    this.lod1 = this.meshes.find((m) => m.name.startsWith('lod1')) || null;
    if (!this.lod0) { this.lod0 = this.lod1 || this.meshes[0]; this.lod1 = null; } // phone tier ships LOD1 only
    this.extras = []; // meshes that live and hide with LOD0 (hair fins)
    this.lod = -1; this.setLOD(0);
    this.bones = {};
    for (const [k, n] of Object.entries(BONES)) this.bones[k] = this.rig.getObjectByName(n);
    this.restPelvis = this.bones.pelvis ? this.bones.pelvis.position.clone() : null;
    // Every bone goes back to what the clips left it at before the clips are applied again. three.js does not rewrite
    // a track whose value is the same as the frame before (two equal keys in a take, a frame of no time, a take held
    // at one spot), and a pose layer on a bone that was not rewritten would be laid on top of itself.
    this.poseBones = [];
    this.rig.traverse((o) => { if (o.isBone) this.poseBones.push(o); });
    this.poseSaved = this.poseBones.map((b) => b.quaternion.clone());
    this.pelvisSaved = new THREE.Vector3();
    this.poseKept = false;
    // hand sockets at the palm (between the wrist and the middle-finger knuckle), children of the hand bones
    this.sockets = {};
    for (const [side, hand, mid] of [['right', 'rHand', 'fR2'], ['left', 'lHand', 'fL2']]) {
      const h = this.bones[hand], m = this.bones[mid];
      if (!h) continue;
      const sock = new THREE.Object3D(); sock.name = 'socket:' + side;
      const at = new THREE.Vector3();
      h.getWorldPosition(at);
      if (m) at.lerp(m.getWorldPosition(new THREE.Vector3()), 0.6);
      h.worldToLocal(at);
      sock.position.copy(at);
      h.add(sock);
      this.sockets[side] = sock;
    }
    this.oneShot = null; // { name, t, dur, opts, fired }
    this.restHands = this.measureRestHands();
    // standing heights of ankle and toe in the bind pose (object at the origin), for groundFeet()
    this.object.updateWorldMatrix(true, true);
    {
      const B = this.bones, a = new THREE.Vector3(), b = new THREE.Vector3();
      if (B.lFoot && B.rFoot && B.lToe && B.rToe) {
        this.rest = {
          ankle: Math.min(B.lFoot.getWorldPosition(a).y, B.rFoot.getWorldPosition(b).y),
          toe: Math.min(B.lToe.getWorldPosition(a).y, B.rToe.getWorldPosition(b).y),
        };
      }
    }
    if (opts.backpack != null && this.bones.spine2) {
      this.backpack = attachBackpack(this.object, this.bones.spine2, opts.backpack, this.g === 'f' ? 0.075 : 0.095, this.lod0);
      this.backpack.castShadow = opts.castShadow !== false;
    }
    this.shadow = opts.shadow === false ? null : makeContactShadow();
    if (this.shadow) this.object.add(this.shadow);

    this.mixer = new THREE.AnimationMixer(this.rig);
    this.actions = new Map();
    this.clips = asset.clips;
    this.strides = (opts.strides) || {};
    this.idleName = opts.idleClip && this.clips[opts.idleClip] ? opts.idleClip : 'idle';
    this.walkName = opts.walkClip && this.clips[opts.walkClip] ? opts.walkClip : 'walk';
    this.seed = opts.seed || 0;
    this.locoName = null;
    this.phase = (this.seed * 0.618) % 1; // where the stride is (0..1; 0 = left foot furthest forward)
    // per clip { stride, phase } from people.json (assets.js puts the gender's table on the asset)
    this.gait = opts.gait || asset.gait || {};
    this.ladder = null; this.family = 0; this.gaitW = new Map(); this.gaitRate = 1;
    // planted feet: held where they land. On for people drawn at full detail; an avatar (the player, other players)
    // sets footLockAlways, since phones draw it with the far-detail mesh
    this.footLock = opts.footLock !== false; this.footLockAlways = false;
    this.feet = [0, 1].map(() => ({ on: false, w: 0, px: 0, pz: 0, dx: 0, dz: 0, toe: false, yaw: 0, step: null }));
    {
      const B = this.bones, L = [[B.lThigh, B.lCalf, B.lFoot, B.lToe], [B.rThigh, B.rCalf, B.rFoot, B.rToe]];
      this.legs = L.every((leg) => leg.every(Boolean)) ? L : null; // a body without a whole leg chain is not held
    }
    this.footPose = [0, 1].map(() => ({ ap: null, tp: null, c: null, toeC: false, down: false }));
    this.gaitNow = { a: null, b: null, w: 0, rate: 1 };
    this.standW = 0; this.stepCool = 0; this.vPrev = 0; this.lean = 0; this.bank = 0;
    this.wIdle = 1; this.wAir = 0; this.wEmote = 0; this.emoteName = null; this.emoteT = 0;
    this.wSit = 0;
    this.ride = null; // {kind:'bike'|'horse', ...} set by the avatar each frame
    const idle = this.action(this.idleName);
    idle.play(); idle.time = (this.seed * 3.7) % idle.getClip().duration;
  }

  setLOD(l) {
    if (l === this.lod) return;
    this.lod = l;
    if (this.lod0) this.lod0.visible = l === 0 || !this.lod1;
    if (this.lod1) this.lod1.visible = l === 1;
    if (this.extras) for (const x of this.extras) x.visible = !!this.lod0?.visible;
  }

  setLook(look) { applyLook(this.material, look); }

  action(name) {
    let a = this.actions.get(name);
    if (a) return a;
    const clip = this.clips[name];
    if (!clip) return null;
    a = this.mixer.clipAction(clip);
    if (PINGPONG.has(name)) a.setLoop(THREE.LoopPingPong, Infinity);
    else if (LOOP_CLIPS.has(name)) a.setLoop(THREE.LoopRepeat, Infinity);
    else { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    a.enabled = true;
    a.setEffectiveWeight(0);
    this.actions.set(name, a);
    return a;
  }

  /** The ground speed (m/s) at which this take's planted foot does not slide. */
  strideOf(name) {
    const s = this.strides[name] ?? this.gait[name]?.stride;
    return s && s > 0.2 ? s : STRIDE_DEFAULT[name] || 1;
  }

  /** Where in the take's loop (0..1) the left foot is furthest forward. */
  phaseOf(name) { return this.gait[name]?.phase || 0; }

  /** This person's gaits, slowest first: [{ n, s (m/s), fam (0 walk, 1 run), dur }]. */
  gaits() {
    if (this.ladder) return this.ladder;
    const L = [];
    for (const n of [this.walkName, 'walkfast', 'run', 'runfast']) {
      if (!(this.clips[n]?.duration > 0) || L.some((e) => e.n === n)) continue;
      L.push({ n, s: this.strideOf(n), fam: WALKS.has(n) ? 0 : 1, dur: this.clips[n].duration });
    }
    L.sort((a, b) => a.fam - b.fam || a.s - b.s);
    // a faster take of the same family that is not really faster is left out (the blend needs rising speeds)
    this.ladder = L.filter((e, i) => i === 0 || L[i - 1].fam !== e.fam || e.s > L[i - 1].s * 1.04);
    this.walks = this.ladder.filter((e) => e.fam === 0); this.runs = this.ladder.filter((e) => e.fam === 1);
    return this.ladder;
  }

  /**
   * The gait for ground speed v: { a, b, w, rate }: take `a` blended with the next faster take `b` of the same family
   * by `w` (b may be null), played at `rate` times the takes' own cadence. Inside a family the blend follows the
   * speed and the cadence stays the takes' own; only below the slowest and above the fastest take, and where a walk
   * stretches toward a run, does the playback rate move. The object returned is reused by the next call; null for a
   * body without a walk or run take.
   */
  gaitFor(v) {
    this.gaits();
    const walks = this.walks, runs = this.runs, G = this.gaitNow;
    if (!walks.length && !runs.length) return null;
    if (!walks.length || !runs.length) this.family = walks.length ? 0 : 1;
    else {
      const top = walks[walks.length - 1].s * WALK_STRETCH; // break into a run above this, back to a walk below it
      if (this.family === 0 && v > top * 1.06) this.family = 1;
      else if (this.family === 1 && v < top * 0.94) this.family = 0;
    }
    const F = this.family === 0 ? walks : runs;
    G.b = null; G.w = 0;
    if (v <= F[0].s) { G.a = F[0]; G.rate = Math.max(v / F[0].s, 0.15); return G; }
    for (let i = 0; i + 1 < F.length; i++) {
      if (v <= F[i + 1].s) { G.a = F[i]; G.b = F[i + 1]; G.w = (v - F[i].s) / (F[i + 1].s - F[i].s); G.rate = 1; return G; }
    }
    G.a = F[F.length - 1]; G.rate = Math.min(v / G.a.s, 1.5);
    return G;
  }

  /** The take that carries most of the gait right now (kept for tools and tests). */
  pickLoco(v) { const g = this.gaitFor(v); return !g ? null : g.b && g.w > 0.5 ? g.b.n : g.a.n; }

  /**
   * state: { speed, vy, grounded, emote, emoteT, sit } ; dt seconds
   */
  update(dt, state) {
    this._dt = dt;
    const v = Math.max(0, state.speed || 0);
    const grounded = state.grounded !== false;
    const k = 1 - Math.exp(-dt * 8);
    const riding = !!this.ride;
    const calm = !riding && grounded && v <= 0.5;
    const emote = calm && state.emote && this.clips[EMOTES[state.emote]] ? EMOTES[state.emote] : null;
    const sitting = calm && state.emote === 'sit';

    // --- the gait: which takes, how much of each, where in the stride ---
    const g = riding ? null : this.gaitFor(v);
    if (g) {
      // the stride advances at the blended takes' own cadence times the rate
      const dur = g.b ? g.a.dur + (g.b.dur - g.a.dur) * g.w : g.a.dur;
      this.gaitRate = g.rate;
      this.phase = (this.phase + dt * g.rate / dur) % 1;
      // each take's share moves toward its target (a change of family cross-fades over about 0.25 s; inside a family
      // the shares follow the speed), then the shares are normalised
      const kg = Math.min(1, dt * 7);
      let sum = 0;
      for (const e of this.gaits()) {
        const target = e === g.a ? 1 - g.w : e === g.b ? g.w : 0;
        let w = this.gaitW.get(e.n) ?? (this.locoName ? 0 : target);
        w += (target - w) * kg;
        if (w < 0.004 && target === 0) w = 0;
        this.gaitW.set(e.n, w); sum += w;
      }
      let best = null, bestW = 0;
      for (const e of this.gaits()) {
        const w = sum > 1e-6 ? this.gaitW.get(e.n) / sum : 0;
        this.gaitW.set(e.n, w);
        if (w > bestW) { bestW = w; best = e.n; }
      }
      this.locoName = best || g.a.n;
    }

    // --- weights ---
    // below 0.3 m/s a person stands (a residual drift from a stick, a trackpad or network smoothing is not a walk)
    const idleTarget = riding ? 1 : (v < 0.3 ? 1 : v < 0.7 ? 1 - (v - 0.3) / 0.4 : 0);
    this.wIdle += (idleTarget - this.wIdle) * k;
    this.wEmote += ((emote ? 1 : 0) - this.wEmote) * (1 - Math.exp(-dt * 5));
    this.wAir += ((riding || grounded ? 0 : 1) - this.wAir) * (1 - Math.exp(-dt * (grounded ? 10 : 7)));

    if (emote && emote !== this.emoteName) {
      if (this.emoteName) this.action(this.emoteName)?.setEffectiveWeight(0);
      const a = this.action(emote);
      a.reset(); a.play();
      this.emoteName = emote;
    }
    if (emote) {
      const a = this.action(emote);
      const dur = a.getClip().duration;
      const t = Number.isFinite(state.emoteT) ? state.emoteT : (this.emoteT += dt);
      a.time = LOOP_CLIPS.has(emote) ? t % dur : Math.min(t, dur - 0.01);
      a.paused = false;
    } else {
      this.emoteT = 0;
      if (this.wEmote < 0.02 && this.emoteName) { this.action(this.emoteName).setEffectiveWeight(0); this.action(this.emoteName).stop(); this.emoteName = null; }
    }
    const we = this.wEmote;
    const baseW = 1 - we;
    const idleA = this.action(this.idleName);
    // what the turn take and a crouch leave of the idle and the gait
    const keep = riding ? 0 : this.transitions();
    idleA.setEffectiveWeight(riding ? 1 : this.wIdle * baseW * keep);
    const wl = (1 - this.wIdle) * baseW * keep;
    this.wLoco = wl;
    for (const e of this.gaits()) {
      const w = wl * (this.gaitW.get(e.n) || 0);
      const a = this.actions.get(e.n) || (w > 0.001 ? this.action(e.n) : null);
      if (!a) continue;
      // (isScheduled, not isRunning: a take held at time scale 0 never counts as running)
      if (w <= 0.001) { if (a.isScheduled()) { a.setEffectiveWeight(0); a.stop(); } continue; }
      if (!a.isScheduled()) { a.reset(); a.play(); }
      // the take does not run on its own clock: it is put where the stride is, so every take is in step
      a.setEffectiveTimeScale(0);
      a.time = ((this.phase + this.phaseOf(e.n)) % 1) * e.dur;
      a.setEffectiveWeight(w);
    }
    if (this.emoteName) this.action(this.emoteName).setEffectiveWeight(we);

    // The pose layers below move bones the clips have set, so every frame starts from what the clips left: each
    // bone's turn and the pelvis's place as they were after the clips were applied last (the clips move the pelvis
    // too; the mixer rewrites neither where a value has not changed).
    const PB = this.poseBones, PS = this.poseSaved, pelvis = this.bones.pelvis;
    if (this.poseKept) {
      for (let i = 0; i < PB.length; i++) PB[i].quaternion.copy(PS[i]);
      if (pelvis) pelvis.position.copy(this.pelvisSaved);
    } else if (this.restPelvis) pelvis.position.copy(this.restPelvis);
    this.mixer.update(dt);
    for (let i = 0; i < PB.length; i++) PS[i].copy(PB[i].quaternion);
    if (pelvis) this.pelvisSaved.copy(pelvis.position);
    this.poseKept = true;
    // world matrices are only refreshed at render time; pose layers mix world and local maths, so refresh now
    this.object.updateWorldMatrix(true, false);
    this.rig.updateMatrixWorld(true);

    // --- pose layers ---
    this.wSit += ((sitting ? 1 : 0) - this.wSit) * (1 - Math.exp(-dt * 4));
    const wRelax = riding ? 0 : this.wIdle * (1 - we) * (1 - this.wSit) * (1 - this.wAir);
    // (a person drawn at no size has no way back from world to bone space, and nothing to see: no pose layers)
    if (this.object.getWorldScale(_v3).y > 1e-4) {
      if (wRelax > 0.02) this.poseRelax(wRelax);
      // standing, the lower foot is put on the ground every frame; walking and running, a foot is only kept from
      // going under it: the takes carry their own rise and fall, and a run its moment with both feet off the ground
      if (!riding) this.groundFeet((1 - this.wAir) * (1 - this.wSit), Math.max(this.wIdle, we));
      this.poseLean(dt, v, state, riding || !grounded ? 0 : (1 - this.wIdle) * (1 - we) * (1 - this.wSit));
      const scooping = this.oneShot?.name === 'scoop';
      this.lockFeet(dt, v, !riding && grounded && !emote && !scooping && this.wSit < 0.05 && this.wAir < 0.3 && we < 0.05);
      if (this.wSit > 0.01) this.poseGroundSit(this.wSit);
      if (this.wAir > 0.01) this.poseAir(this.wAir, state.vy || 0);
    }
    if (riding && this.ride.apply) this.ride.apply(this);
    this.updateOneShot(dt, v);
    this.stepFade(dt);
    const handsBusy = this.emoteName === 'wave' || this.emoteName === 'clap' || this.emoteName === 'point';
    // fingers close on bars and reins only; posing idle hands read as clenched fists (pass-2 cold reader)
    if (riding && !handsBusy && this.lod === 0) this.poseHands(1, 1);
    // off a saddle the hands are at rest: fingers a little bent, the thumb in. A waving, clapping or pointing hand is
    // the take's own, and so are the hands of the other standing takes (a phone held, a hand on the hip) while the
    // person stands. Not for the far crowd, whose fingers are smaller than a pixel.
    else if (!riding && (this.lod === 0 || this.footLockAlways)) {
      const plain = this.idleName === 'idle' || this.idleName === 'idle2';
      this.restHandsPose((handsBusy ? 1 - this.wEmote : 1) * (plain ? 1 : 1 - this.wIdle));
    }
    if (this.shadow?.visible) {
      this.bones.lFoot.getWorldPosition(_a); this.bones.rFoot.getWorldPosition(_b);
      _a.add(_b).multiplyScalar(0.5); this.object.worldToLocal(_a);
      this.shadow.position.set(_a.x, 0.015, _a.z + 0.03);
      const spread = Math.min(0.5, _b.distanceTo(this.bones.lFoot.getWorldPosition(_c)) * 0.5);
      this.shadow.scale.set(0.55 + spread * 0.3, 1, 0.42 + spread * 0.9);
      if (this.wSit > 0.5) this.shadow.scale.set(0.8, 1, 1.0);
    }
  }

  /** Fade the person in (materials go transparent for the fade only). */
  // The cut-out threshold (hair cards) scales with the opacity, so the body shows from the first faded frame instead
  // of being discarded below alphaTest; the backpack and contact shadow use shared opaque materials, so they wait
  // until the body is mostly in (Neon: a backpack floated over an invisible body at Play-ready).
  fadeIn(sec = 0.35) {
    if (this.fade) this.stepFade(this.fade.dur); // restore before starting again
    const mats = this.fadeMaterials();
    const held = [this.backpack, this.hat, this.shadow].filter((o) => o && o.visible);
    for (const o of held) o.visible = false;
    // the sun's shadow pass ignores opacity: no cast shadow until the body is mostly in
    const casting = this.meshes.filter((m) => m.castShadow);
    for (const m of casting) m.castShadow = false;
    // alpha-to-coverage turns alpha into coverage (solid at any opacity) and the hair fins write their own alpha:
    // both are off until the fade ends
    this.fade = { t: 0, dur: sec, alphaTest: mats.map((m) => m.alphaTest), a2c: mats.map((m) => m.alphaToCoverage), held, casting };
    for (const m of mats) { m.transparent = true; m.opacity = 0; m.alphaTest = m.alphaTest ? 1e-3 : 0; m.alphaToCoverage = false; m.needsUpdate = true; }
    for (const x of this.extras) x.material.visible = false;
  }

  fadeMaterials() { return [this.material, ...this.extras.map((x) => x.material)]; }

  stepFade(dt) {
    if (!this.fade) return;
    this.fade.t += dt;
    const a = Math.min(1, this.fade.t / this.fade.dur);
    const mats = this.fadeMaterials(), at = this.fade.alphaTest;
    mats.forEach((m, i) => { m.opacity = a; if (at[i]) m.alphaTest = Math.max(1e-3, at[i] * a); });
    if (a >= 0.6 && (this.fade.held.length || this.fade.casting.length)) {
      for (const o of this.fade.held) o.visible = true;
      for (const m of this.fade.casting) m.castShadow = true;
      this.fade.held = []; this.fade.casting = [];
    }
    if (a >= 1) {
      mats.forEach((m, i) => { m.transparent = false; m.opacity = 1; m.alphaTest = at[i]; m.alphaToCoverage = this.fade.a2c[i]; m.needsUpdate = true; });
      for (const x of this.extras) x.material.visible = true;
      this.fade = null;
    }
  }

  /**
   * One-shot actions for other modules (docs/mmo/P/PEOPLE-API.md).
   * throw: overarm, right hand, upper body only (made in code: Rocketbox has no throwing take), 0.9 s, release at 0.42 s.
   * scoop: Rocketbox crouch-and-gather take, full body, 1.6 s, hands at the ground at 0.8 s.
   */
  playOneShot(name, opts = {}) {
    // a new one-shot replaces the running one: a running scoop take is stopped, not left clamped at its last pose
    if (this.oneShot?.name === 'scoop' && (name === 'throw' || name === 'scoop')) { const s = this.action('scoop'); s.setEffectiveWeight(0); s.stop(); }
    if (name === 'throw') { this.oneShot = { name, t: 0, dur: 0.9, opts, fired: false }; return 0.9; }
    if (name === 'scoop' && this.clips.scoop) {
      const a = this.action('scoop');
      a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.reset(); a.play(); a.setEffectiveWeight(0);
      this.oneShot = { name, t: 0, dur: 1.6, opts, fired: false };
      return 1.6;
    }
    return 0;
  }

  updateOneShot(dt, v) {
    const o = this.oneShot;
    if (!o) return;
    o.t += dt;
    const env = Math.min(1, o.t / 0.12) * (1 - smooth01(o.dur - 0.15, o.dur, o.t));
    if (o.name === 'scoop') {
      const a = this.action('scoop');
      const cancel = v > 1.5;
      if (!cancel && !o.fired && o.t >= 0.8) { o.fired = true; o.opts.onGather?.(); }
      // weight is applied for the next mixer pass; the clip carries the whole body while it plays
      a.setEffectiveWeight(cancel ? 0 : Math.min(1, o.t / 0.25) * (1 - smooth01(o.dur - 0.3, o.dur, o.t)));
      // the Rocketbox crouch gestures at knee height: lean in and reach so both hands touch the ground at the gather
      const reach = cancel ? 0 : smooth01(0.3, 0.75, o.t) * (1 - smooth01(0.95, 1.3, o.t));
      if (reach > 0) {
        const right = this.axis(1, 0, 0, _rx);
        // Spine1/Spine2 only: the thighs hang off Bip01 Spine, bending it would lift the feet
        this.bend(this.bones.spine1, right, SCOOP_LEAN * 0.6 * reach);
        this.bend(this.bones.spine2, right, SCOOP_LEAN * 0.4 * reach);
        // both hands to a point on the ground in front of the feet (two passes of upper arm then forearm aim)
        const B = this.bones;
        this.object.updateMatrixWorld(true);
        B.lFoot.getWorldPosition(_sa); B.rFoot.getWorldPosition(_sb);
        _sa.add(_sb).multiplyScalar(0.5);
        _sb.set(0, 0, -1).applyQuaternion(this.object.getWorldQuaternion(_q2)).multiplyScalar(SCOOP_ARM);
        for (const [up, fo, ha, side] of [[B.lUpper, B.lFore, B.lHand, 1], [B.rUpper, B.rFore, B.rHand, -1]]) {
          if (!up || !fo || !ha) continue;
          _st.copy(_sa).add(_sb); _st.y = this.object.getWorldPosition(_sh).y + 0.04; // the ground under the person
          _st.addScaledVector(this.axis(1, 0, 0, _rx), 0.12 * side);
          for (let pass = 0; pass < 4; pass++) for (const j of [fo, up]) {
            j.updateWorldMatrix(true, true);
            j.getWorldPosition(_sj); ha.getWorldPosition(_sh);
            _q3.setFromUnitVectors(_sh.sub(_sj).normalize(), _sc.copy(_st).sub(_sj).normalize());
            _q3.slerp(_qI, 1 - reach);
            rotateBoneWorld(j, _q3);
          }
        }
      }
      if (cancel || o.t >= o.dur) { a.setEffectiveWeight(0); a.stop(); this.oneShot = null; o.opts.onDone?.(); }
      return;
    }
    // throw: keyframed world-axis bends on the upper body over the clip's pose
    const k = o.t / o.dur;
    const key = (pts) => { // [[k, value], ...] piecewise smooth
      for (let i = 1; i < pts.length; i++) if (k <= pts[i][0]) { const [k0, v0] = pts[i - 1], [k1, v1] = pts[i]; return v0 + (v1 - v0) * smooth01(k0, k1, k); }
      return pts[pts.length - 1][1];
    };
    const B = this.bones;
    const right = this.axis(1, 0, 0, _rx), up = _upW.set(0, 1, 0);
    this.bend(B.spine, up, key([[0, 0], [0.42, -0.42], [0.66, 0.38], [1, 0]]) * env);
    this.bend(B.spine1, right, key([[0, 0], [0.42, 0.1], [0.66, -0.28], [1, 0]]) * env);
    // the shoulder keeps turning the same way: back and up (wind-up), over the head (release), down in front
    // (follow-through), round to rest; the elbow cocks behind the head and straightens through the release
    const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2)); // a full turn is rest: fade the short way
    this.bend(B.rUpper, right, wrap(key([[0, 0], [0.42, -2.5], [0.52, -3.5], [0.75, -5.2], [1, -Math.PI * 2]])) * env);
    // the forearm cocks up behind the head in the wind-up (hand above the elbow), then whips through the release
    this.bend(B.rFore, right, key([[0, 0], [0.42, -1.5], [0.52, 0.2], [0.75, 0.35], [1, 0]]) * env);
    this.bend(B.lUpper, right, key([[0, 0], [0.42, -0.95], [0.66, 0.3], [1, 0]]) * env);
    if (!o.fired && o.t >= 0.42) { o.fired = true; o.opts.onRelease?.(); }
    if (o.t >= o.dur) { this.oneShot = null; o.opts.onDone?.(); }
  }

  /**
   * What a one-shot that takes the whole body (the scoop's crouch) leaves of the idle and the gait.
   * (Rocketbox's walk and run stop takes decelerate over several steps and its turn takes are whole 90 degree turns;
   * the game body stops in about 0.3 s and turns as fast as the player steers, so in place they read as walking on
   * the spot. A stop is the gait slowing with the body into the idle, a turn on the spot is the feet re-stepping:
   * see lockFeet.)
   */
  transitions() {
    const wsc = this.oneShot?.name === 'scoop' ? this.action('scoop').getEffectiveWeight() : 0; // the crouch takes the body
    return 1 - wsc;
  }

  // character-space axis (x right, y up, z back) -> world
  axis(x, y, z, out) {
    this.object.getWorldQuaternion(_q2);
    return out.set(x, y, z).applyQuaternion(_q2).normalize();
  }

  bend(bone, ax, angle) {
    if (!bone || Math.abs(angle) < 1e-4) return;
    _q3.setFromAxisAngle(ax, angle);
    rotateBoneWorld(bone, _q3);
  }

  /** two small bends about two world axes as one turn (their rotation vectors added: exact to the product of the angles) */
  bend2(bone, ax1, a1, ax2, a2) {
    const angle = Math.hypot(a1, a2); // the two axes are at right angles
    if (!bone || angle < 1e-4) return;
    _v3.copy(ax1).multiplyScalar(a1).addScaledVector(ax2, a2).divideScalar(angle);
    _q3.setFromAxisAngle(_v3, angle);
    rotateBoneWorld(bone, _q3);
  }

  /**
   * Feet on the ground: the biped root's own up-down motion is not in our clips, so after the clips are applied the
   * pelvis is moved until the lower foot (ankle or toe, whichever is closer to its standing height) touches y = 0.
   */
  groundFeet(w, pull = 1) {
    if (w < 0.01 || !this.rest) return;
    const B = this.bones;
    this.object.getWorldPosition(_v2);
    const sc = this.object.getWorldScale(_v3).y;
    if (!(sc > 1e-4)) return; // drawn at no size: nothing to put on the ground
    const ankle = Math.min(B.lFoot.getWorldPosition(_a).y, B.rFoot.getWorldPosition(_b).y) - _v2.y;
    const toe = Math.min(B.lToe.getWorldPosition(_a).y, B.rToe.getWorldPosition(_b).y) - _v2.y;
    let off = Math.min(ankle / sc - this.rest.ankle, toe / sc - this.rest.toe);
    if (off > 0) off *= pull; // above the ground: brought down only as far as `pull` says (1 standing, 0 in a gait)
    if (Math.abs(off) < 1e-4) return;
    B.pelvis.getWorldPosition(_v1);
    _v1.y -= off * sc * w;
    this.placePelvis(_v1);
  }

  /** Into the acceleration and into the turn: the upper body leans a little forward starting off, back stopping, and banks on a curve. */
  poseLean(dt, v, state, w) {
    const acc = dt > 0 ? (v - this.vPrev) / dt : 0;
    this.vPrev = v;
    const kl = Math.min(1, dt * 6);
    this.lean += (Math.max(-0.1, Math.min(0.14, acc * 0.014)) * w - this.lean) * kl;
    const tr = Number.isFinite(state.turnRate) ? state.turnRate : 0;
    this.bank += (Math.max(-0.16, Math.min(0.16, tr * v * 0.012)) * w - this.bank) * kl;
    if (Math.abs(this.lean) < 1e-3 && Math.abs(this.bank) < 1e-3) return;
    const B = this.bones, right = this.axis(1, 0, 0, _rx), fwd = this.axis(0, 0, -1, _fw);
    // Spine1 and Spine2 only: the thighs hang off Bip01 Spine, bending it would swing the legs with the chest
    this.bend(B.spine1, right, -this.lean * 0.6); this.bend(B.spine2, right, -this.lean * 0.4);
    this.bend(B.spine1, fwd, -this.bank * 0.6); this.bend(B.spine2, fwd, -this.bank * 0.4);
  }

  /**
   * Planted feet. Walking or running, a foot that comes down is held at the spot where it landed until it lifts
   * again: the take's foot travels back under the body at the take's own speed, the body moves at the game's, and
   * the difference (which is what reads as sliding) is taken up by the leg (two-bone IK on thigh and calf; the foot
   * keeps the take's own roll from heel to toe, and turns with the ground, not with the body). Standing, both feet
   * stay where they are while the hips shift over them; when the body has turned or drifted too far from a foot
   * (a turn on the spot, the last stride of a stop) that foot takes a short step to where it belongs, one foot at a time.
   */
  lockFeet(dt, v, active) {
    const legs = this.legs;
    if (!this.rest || !legs) return;
    const on = active && this.footLock && (this.footLockAlways || this.lod === 0);
    const F = this.feet;
    if (!on && !F[0].on && !F[1].on && F[0].w < 0.01 && F[1].w < 0.01) return;
    this.standW += ((on && v < 0.3 ? 1 : 0) - this.standW) * Math.min(1, dt * 10);
    const standing = on && this.standW > 0.5;
    this.object.getWorldPosition(_v2);
    const sc = this.object.getWorldScale(_v3).y, oy = _v2.y;
    if (!(sc > 1e-4)) return;
    const yaw = Math.atan2(this.object.matrixWorld.elements[8], this.object.matrixWorld.elements[10]);
    this.stepCool = Math.max(0, this.stepCool - dt);
    // pass 1: where each foot is in the pose, and whether it is on the ground
    const pose = this.footPose;
    for (let i = 0; i < 2; i++) {
      const [, , foot, toe] = legs[i], f = F[i];
      const ap = foot.getWorldPosition(i ? _lk1 : _lk0), tp = toe.getWorldPosition(i ? _lk3 : _lk2);
      const ay = (ap.y - oy) / sc - this.rest.ankle, ty = (tp.y - oy) / sc - this.rest.toe;
      // the contact point: the toe joint once the heel is up (with a little hold so it does not flicker), else the ankle
      const toeC = ty < ay - (f.toe ? 0.004 : 0.016);
      const h = Math.min(ay, ty);
      const P = pose[i];
      P.ap = ap; P.tp = tp; P.toeC = toeC; P.down = standing || h < (f.on ? 0.035 : 0.02); P.c = toeC ? tp : ap;
    }
    for (let i = 0; i < 2; i++) {
      const f = F[i], P = pose[i], other = F[1 - i];
      const [thigh, calf, foot] = legs[i];
      if (on && P.down && !f.on) { // landed: held from here
        f.on = true; f.toe = P.toeC; f.px = P.c.x + f.dx * f.w; f.pz = P.c.z + f.dz * f.w; f.yaw = yaw; f.step = null;
      }
      if (f.on) {
        if (f.toe !== P.toeC) { // heel to toe (or back): the hold moves to the new contact point without a jump
          // (the way from the old contact to the new one is the pose's, turned as far as the held foot is turned)
          const old = f.toe ? P.tp : P.ap;
          _v4.copy(P.c).sub(old);
          _k.copy(_v4).applyAxisAngle(_upW.set(0, 1, 0), wrapPi(f.yaw - yaw));
          f.px += _k.x; f.pz += _k.z; f.toe = P.toeC;
          if (f.step) { // a step under way starts from the same point of the foot
            _k.copy(_v4).applyAxisAngle(_upW, -f.step.turned);
            f.step.x += _k.x; f.step.z += _k.z;
          }
        }
        let dx = f.px - P.c.x, dz = f.pz - P.c.z, d = Math.hypot(dx, dz);
        const turned = wrapPi(yaw - f.yaw);
        if (standing) {
          // carried somewhere else (a teleport, also in the middle of a step): the foot is there at once, no step
          if (d > 0.6 * sc || (f.step && Math.hypot(f.step.x - P.c.x, f.step.z - P.c.z) > 0.6 * sc)) {
            f.px = P.c.x; f.pz = P.c.z; f.yaw = yaw; f.step = null; f.lift = 0;
          } else if (f.step) {
            // a step: from where the foot stood to where the pose has it now, lifted on the way
            const st = f.step; st.t += dt;
            const u = Math.min(1, st.t / st.T), e = u * u * (3 - 2 * u);
            f.px = st.x + (P.c.x - st.x) * e; f.pz = st.z + (P.c.z - st.z) * e;
            f.yaw = yaw - st.turned * (1 - e);
            f.lift = Math.sin(Math.PI * u) ** 2 * st.h; // leaves and meets the ground without speed (a foot set down, not dropped)
            if (u >= 1) { f.step = null; f.lift = 0; this.stepCool = 0.06; }
          } else if ((d > 0.11 * sc || Math.abs(turned) > 0.45) && !other.step && this.stepCool <= 0) {
            // of two feet that both need a step the one further from where it belongs goes first (a foot that needs
            // none never keeps the other waiting); a bigger correction is a quicker, higher step
            const od = other.on ? Math.hypot(other.px - pose[1 - i].c.x, other.pz - pose[1 - i].c.z) : 0;
            const ot = other.on ? Math.abs(wrapPi(yaw - other.yaw)) : 0;
            const otherFirst = (od > 0.11 * sc || ot > 0.45) && od + ot * 0.2 > d + Math.abs(turned) * 0.2;
            if (!otherFirst) f.step = { t: 0, T: Math.max(0.14, 0.26 - d * 0.4 - Math.abs(turned) * 0.05), x: f.px, z: f.pz, turned, h: 0.035 + Math.min(0.05, d * 0.25) };
          }
          dx = f.px - P.c.x; dz = f.pz - P.c.z;
        } else {
          f.step = null; f.lift = 0;
          // lifted, or further from the pose than the leg can follow: let go
          if (!on || !P.down || d > 0.3 * sc || Math.abs(turned) > 0.9) f.on = false;
        }
        if (f.on) { f.dx = dx; f.dz = dz; f.turn = wrapPi(f.yaw - yaw); }
      }
      // the hold eases in over two frames and out over about 0.1 s (the offset it had fades with it)
      f.w += ((f.on ? 1 : 0) - f.w) * Math.min(1, dt * (f.on ? 30 : 11));
      if (!f.on && f.w < 0.01) { f.w = 0; f.dx = f.dz = 0; f.turn = 0; f.lift = 0; continue; }
      if (f.w * (Math.abs(f.dx) + Math.abs(f.dz) + Math.abs(f.turn || 0) + (f.lift || 0)) < 1e-4) continue;
      // the ankle goes where the hold wants it; the knee keeps bending the way it bends in the pose
      foot.getWorldQuaternion(_lq);
      calf.getWorldPosition(_lk4);
      _target.set(P.ap.x + f.dx * f.w, P.ap.y + (f.lift || 0) * f.w * sc, P.ap.z + f.dz * f.w);
      _q3.setFromAxisAngle(_upW.set(0, 1, 0), (f.turn || 0) * f.w);
      if (f.toe && f.turn) {
        // held on the toe and turned about the ankle below: the ankle gives way so the toe stays on its spot
        _v4.copy(P.tp).sub(P.ap); _k.copy(_v4).applyQuaternion(_q3);
        _target.x -= _k.x - _v4.x; _target.z -= _k.z - _v4.z;
      }
      thigh.getWorldPosition(_a);
      _pole.copy(_lk4).sub(_a).add(_lk4).addScaledVector(this.axis(0, 0, -1, _fw), 0.25 * sc); // through the knee, forward
      solveTwoBone(thigh, calf, foot, _target, _pole);
      // the foot keeps the pose's own roll and pitch, turned back by as much as the body has turned since it landed
      _lq.premultiply(_q3.setFromAxisAngle(_upW.set(0, 1, 0), (f.turn || 0) * f.w));
      calf.getWorldQuaternion(_q2).invert();
      foot.quaternion.copy(_q2.multiply(_lq));
      foot.updateMatrixWorld(true);
    }
  }

  /**
   * Standing at rest the way people do: weight on one leg (contrapposto), the other knee soft and the hip dropped
   * on that side, shoulders countering, elbows a little bent; the weight moves to the other leg every few seconds.
   */
  poseRelax(w) {
    const B = this.bones;
    this._relaxT = (this._relaxT || (this.seed % 17)) + (this._dt || 1 / 60);
    const swap = Math.sin(this._relaxT * 0.28 + this.seed);
    const side = Math.max(-1, Math.min(1, swap * 2.2)); // -1 weight on left .. +1 weight on right
    const right = this.axis(1, 0, 0, _rx), fwd = this.axis(0, 0, -1, _fw);
    const soft = (b, s) => (side * s > 0 ? Math.abs(side) : 0);
    // pelvis shifts over the standing leg and drops on the free side; the spine counters
    this.bend(B.pelvis, fwd, 0.1 * side * w);
    this.bend(B.spine, fwd, -0.07 * side * w);
    this.bend(B.spine2, fwd, -0.03 * side * w);
    B.pelvis.getWorldPosition(_v1); _v1.addScaledVector(right, 0.05 * side * w); this.placePelvis(_v1);
    // free leg: knee forward and bent, heel light
    for (const [th, ca, s] of [[B.lThigh, B.lCalf, 1], [B.rThigh, B.rCalf, -1]]) {
      const k = soft(th, s) * w;
      this.bend(th, right, 0.16 * k);
      this.bend(ca, right, -0.42 * k);
    }
    // elbows: relaxed, not locked
    this.bend(B.lFore, right, (ARM_HANG.elbow + 0.08 * side) * w);
    this.bend(B.rFore, right, (ARM_HANG.elbow - 0.08 * side) * w);
    // the head tilts toward the free side
    this.bend(B.head, fwd, 0.05 * side * w);
    // alive: breathing in the chest, a slow look around, a little sway in the arms
    const t = this._relaxT, up = _upW.set(0, 1, 0);
    const breath = Math.sin(t * 1.7) * 0.022 * w;
    this.bend(B.spine1, right, -breath);
    this.bend(B.lClav, fwd, breath * 0.6); this.bend(B.rClav, fwd, -breath * 0.6);
    const look = (Math.sin(t * 0.23 + this.seed) * 0.26 + Math.sin(t * 0.61 + this.seed * 0.3) * 0.09) * w;
    this.bend(B.neck, up, look * 0.4); this.bend(B.head, up, look * 0.6);
    this.bend(B.head, right, Math.sin(t * 0.37 + this.seed) * 0.05 * w);
    // the arms hang a little forward of the body and sway; on the idle take they are also brought in to the sides
    // (the other standing takes, a talk, a phone, a look around, hold the arms where they mean them). One turn per
    // arm: the forward part about the axis to the right, the inward part about the forward axis.
    const sway = Math.sin(t * 0.9 + this.seed) * 0.03 * w;
    const armIn = this.idleName === 'idle' || this.idleName === 'idle2' ? ARM_HANG.in[this.g] ?? ARM_HANG.in.m : null;
    this.bend2(B.lUpper, right, ARM_HANG.forward * w + sway, fwd, armIn ? -armIn[0] * w : 0);
    this.bend2(B.rUpper, right, ARM_HANG.forward * w - sway * 0.8, fwd, armIn ? armIn[1] * w : 0);
  }

  /**
   * A hand at rest, as one fixed turn per finger bone in the bone's own frame: worked out once on the bind pose (the
   * rig is still in it when a Person is built), so a frame costs one quaternion product per finger bone. The joints
   * bend toward the palm, whose outward side is known from the wrist, the index knuckle and the little finger's.
   */
  measureRestHands() {
    const out = [], B = this.bones, V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
    for (const side of ['L', 'R']) {
      const hand = B[side === 'L' ? 'lHand' : 'rHand'], index = B['f' + side + '1'], little = B['f' + side + '4'];
      if (!hand || !index || !little) continue;
      const wrist = hand.getWorldPosition(V());
      const palm = index.getWorldPosition(V()).sub(wrist).cross(little.getWorldPosition(V()).sub(wrist)).normalize();
      if (side === 'L') palm.negate(); // out of the palm on either hand
      for (let f = 1; f <= 4; f++) {
        const chain = [B['f' + side + f], B['f' + side + f + '1'], B['f' + side + f + '2']];
        if (!chain[0] || !chain[1]) continue;
        const finger = (side === 'L' ? 0 : 4) + f - 1;
        for (let j = 0; j < 3; j++) {
          const bone = chain[j];
          if (!bone) continue;
          const at = bone.getWorldPosition(V());
          const dir = chain[j + 1] ? chain[j + 1].getWorldPosition(V()).sub(at) : at.clone().sub(chain[j - 1].getWorldPosition(V()));
          const axis = dir.normalize().cross(palm); // a turn about it brings the finger toward the palm
          if (axis.lengthSq() < 1e-6) continue;
          axis.normalize().applyQuaternion(bone.getWorldQuaternion(Q()).invert());
          // [bone, its rest turn, the finger (0 to 7), the turn's axis, the bind pose's turn undone]
          out.push([bone, Q().setFromAxisAngle(axis, HAND_REST.curl[j] * (1 + (f - 2) * HAND_REST.perFinger)), finger, axis, bone.quaternion.clone().invert()]);
        }
      }
      // the rig's thumb splays out sideways: part of the way in beside the index finger
      const t0 = B['f' + side + '0'], tip = B['f' + side + '02'], i1 = B['f' + side + '11'];
      if (t0 && tip && i1) {
        const at = t0.getWorldPosition(V()), from = tip.getWorldPosition(V());
        const to = from.clone().lerp(i1.getWorldPosition(V()), 0.5).sub(at).normalize();
        const turn = Q().slerp(Q().setFromUnitVectors(from.sub(at).normalize(), to), HAND_REST.thumb);
        const w = t0.getWorldQuaternion(Q());
        out.push([t0, w.clone().invert().multiply(turn).multiply(w), side === 'L' ? 8 : 9]);
      }
    }
    // the whole rest bend of each finger (rad over its joints)
    this.restBend = new Float32Array(10);
    for (const e of out) if (e[3]) this.restBend[e[2]] += 2 * Math.acos(Math.min(1, Math.abs(e[1].w)));
    this.restShare = new Float32Array(10);
    return out;
  }

  /**
   * The rest bend, laid on what the frame's pose left in the finger bones. A finger gets as much of it as the pose
   * has not bent already: the pose's own bend toward the palm is read off each joint (its turn from the bind pose
   * about the rest bend's axis); past HAND_REST.slack the rest bend shrinks by the excess, and a closed hand gets none.
   * The thumb follows the fingers of its hand.
   */
  restHandsPose(w) {
    if (w < 0.001) return;
    const R = this.restHands, S = this.restShare, T = this.restBend;
    S.fill(0);
    for (let i = 0; i < R.length; i++) {
      const e = R[i], a = e[3];
      if (!a) continue;
      const d = _qT.copy(e[4]).multiply(e[0].quaternion);
      S[e[2]] += wrapPi(2 * Math.atan2(d.x * a.x + d.y * a.y + d.z * a.z, d.w)); // (a joint turns less than half a turn)
    }
    for (let f = 0; f < 8; f++) S[f] = T[f] > 0 ? Math.max(0, Math.min(1, 1 - (S[f] - HAND_REST.slack) / T[f])) : 0;
    S[8] = (S[0] + S[1] + S[2] + S[3]) / 4; S[9] = (S[4] + S[5] + S[6] + S[7]) / 4;
    for (let i = 0; i < R.length; i++) {
      const e = R[i], k = w * S[e[2]];
      if (k > 0.999) e[0].quaternion.multiply(e[1]);
      else if (k > 0.001) e[0].quaternion.multiply(_qT.identity().slerp(e[1], k));
    }
  }

  /**
   * Relaxed hands: fingers curl toward the palm (the side the thumb sits on), more at the middle joints and
   * toward the little finger, so hands read as hands and not mittens. grip=1 closes them around a bar or reins.
   */
  poseHands(w, grip = 0) {
    for (const side of ['L', 'R']) {
      const thumbTip = this.bones['f' + side + '02'];
      if (!thumbTip) continue;
      // the rig's rest thumb splays out sideways; bring it halfway in beside the index finger
      const t0 = this.bones['f' + side + '0'], idx1 = this.bones['f' + side + '11'];
      if (t0 && idx1) {
        t0.getWorldPosition(_a); thumbTip.getWorldPosition(_b); idx1.getWorldPosition(_c);
        _v1.copy(_b).sub(_a).normalize();
        _v2.copy(_b).lerp(_c, 0.5).sub(_a).normalize();
        _q3.setFromUnitVectors(_v1, _v2);
        _qT.identity().slerp(_q3, 0.55 * w);
        rotateBoneWorld(t0, _qT);
      }
      thumbTip.getWorldPosition(_c);
      for (let f = 1; f <= 4; f++) {
        const chain = [this.bones['f' + side + f], this.bones['f' + side + f + '1'], this.bones['f' + side + f + '2']];
        if (!chain[0] || !chain[1]) continue;
        for (let j = 0; j < chain.length; j++) {
          const b = chain[j]; if (!b) continue;
          const child = chain[j + 1] || null;
          b.getWorldPosition(_a);
          if (child) child.getWorldPosition(_b); else { _b.copy(_a).sub(chain[j - 1].getWorldPosition(_v3)).add(_a); }
          _v1.copy(_b).sub(_a).normalize(); // finger direction
          _v2.copy(_c).sub(_a); _v2.addScaledVector(_v1, -_v2.dot(_v1)); // toward the thumb = palm side
          if (_v2.lengthSq() < 1e-8) continue;
          _v2.normalize();
          _v4.crossVectors(_v1, _v2).normalize();
          const base = [0.05, 0.1, 0.06][j] * (1 + (f - 1) * 0.15);
          const ang = (base + grip * [0.7, 0.8, 0.5][j]) * w;
          _q3.setFromAxisAngle(_v4, ang);
          rotateBoneWorld(b, _q3);
        }
      }
    }
  }


  /** a point in this person's own frame (x right, y up, z back, metres) -> world */
  local(x, y, z, out) {
    return this.object.localToWorld(out.set(x, y, z));
  }

  /** Sit on the grass: pelvis down, legs out in front with soft knees, leaning back on the hands. */
  poseGroundSit(w) {
    const B = this.bones;
    const pel = B.pelvis;
    if (this.benchH != null) return this.poseBenchSit(w, this.benchH);
    pel.getWorldPosition(_v1);
    this.local(0, 0.1, 0.04, _v4);
    _v1.lerp(_v4, w);
    this.placePelvis(_v1);
    const right = this.axis(1, 0, 0, new THREE.Vector3());
    this.bend(B.spine, right, -0.04 * w);
    this.bend(B.spine1, right, -0.1 * w);
    this.bend(B.head, right, -0.1 * w);
    const t = new THREE.Vector3(), pole = new THREE.Vector3();
    for (const s of [-1, 1]) {
      this.local(s * 0.15, 0.08, -0.52, t); this.local(s * 0.3, 1.2, -0.25, pole);
      solveTwoBone(s < 0 ? B.lThigh : B.rThigh, s < 0 ? B.lCalf : B.rCalf, s < 0 ? B.lFoot : B.rFoot, t, pole, w);
      this.local(s * 0.27, 0.02, 0.1, t); this.local(s * 0.7, 0.5, 0.35, pole);
      solveTwoBone(s < 0 ? B.lUpper : B.rUpper, s < 0 ? B.lFore : B.rFore, s < 0 ? B.lHand : B.rHand, t, pole, w);
    }
  }

  /** Sit on a bench of seat height h behind the avatar: thighs level, shins down, feet flat, hands on the thighs. */
  poseBenchSit(w, h) {
    const B = this.bones;
    B.pelvis.getWorldPosition(_v1);
    this.local(0, h + 0.1, 0.32, _v4);
    _v1.lerp(_v4, w);
    this.placePelvis(_v1);
    const right = this.axis(1, 0, 0, new THREE.Vector3());
    this.bend(B.spine, right, -0.06 * w);
    const t = new THREE.Vector3(), pole = new THREE.Vector3();
    for (const s of [-1, 1]) {
      this.local(s * 0.14, 0.085, -0.1, t); this.local(s * 0.22, h + 0.4, -1.2, pole);
      solveTwoBone(s < 0 ? B.lThigh : B.rThigh, s < 0 ? B.lCalf : B.rCalf, s < 0 ? B.lFoot : B.rFoot, t, pole, w);
      this.local(s * 0.17, h + 0.2, -0.1, t); this.local(s * 0.6, h + 0.35, 0.35, pole);
      solveTwoBone(s < 0 ? B.lUpper : B.rUpper, s < 0 ? B.lFore : B.rFore, s < 0 ? B.lHand : B.rHand, t, pole, w);
    }
  }

  /** Airborne: knees tuck while rising, legs reach for the ground while falling; arms lift for balance. */
  poseAir(w, vy) {
    const B = this.bones;
    const rise = Math.min(Math.max(vy / 4, -1), 1);
    const tuck = (0.55 + 0.35 * Math.max(rise, 0) - 0.25 * Math.max(-rise, 0)) * w;
    const right = this.axis(1, 0, 0, new THREE.Vector3());
    this.bend(B.lThigh, right, -tuck * 0.9);
    this.bend(B.rThigh, right, -tuck * 0.55);
    this.bend(B.lCalf, right, tuck * 1.3);
    this.bend(B.rCalf, right, tuck * 0.9);
    const fwd = this.axis(0, 0, -1, new THREE.Vector3());
    this.bend(B.lUpper, fwd, -0.45 * w);
    this.bend(B.rUpper, fwd, 0.45 * w);
    this.bend(B.spine1, right, -0.12 * w);
  }

  /** world position of a named bone */
  bonePos(key, out) { return this.bones[key].getWorldPosition(out); }

  // Called after animation and flight banking so each contact point is in mount space.
  poseBroom(avatar, metrics) {
    const b = this.bones;
    const target = (x, y, z) => avatar.localToWorld(_target.set(x, y, z));
    if (this.shadow) this.shadow.visible = false;
    this.placePelvis(target(0, metrics.seatY + 0.075, metrics.seatZ));
    const right = this.axis(1, 0, 0, _axis);
    this.bend(b.spine, right, -0.65);
    this.bend(b.spine1, right, -0.25);
    this.bend(b.neck, right, 0.4);
    for (const side of [-1, 1]) {
      const left = side < 0;
      avatar.localToWorld(_pole.set(side * 0.32, metrics.seatY, -0.8));
      solveTwoBone(left ? b.lThigh : b.rThigh, left ? b.lCalf : b.rCalf, left ? b.lFoot : b.rFoot,
        target(side * metrics.stirrupX, metrics.stirrupY + 0.07, metrics.stirrupZ), _pole);
      avatar.localToWorld(_pole.set(side * 0.52, metrics.seatY + 0.1, 0.3));
      solveTwoBone(left ? b.lUpper : b.rUpper, left ? b.lFore : b.rFore, left ? b.lHand : b.rHand,
        target(...(left ? metrics.handFront : metrics.handBack)), _pole);
    }
    return true;
  }

  /** put the pelvis at a world point (for riding) */
  placePelvis(worldPos) {
    const pel = this.bones.pelvis;
    _v1.copy(worldPos);
    pel.parent.worldToLocal(_v1);
    pel.position.copy(_v1);
    pel.updateMatrixWorld(true);
  }

  dispose() {
    for (const x of this.extras) x.material.dispose(); // fin geometry is cached per model and shared
    const skels = new Set(); for (const m of this.meshes) if (m.skeleton) skels.add(m.skeleton);
    for (const sk of skels) sk.dispose(); // the cloned skeletons' bone textures
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.rig);
    this.material.dispose();
    this.object.removeFromParent();
  }
}
