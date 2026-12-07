// The real horse: Microsoft Rocketbox "Horse_Brown_Saddle_01" (MIT, rigged, saddled), animated in code.
// Gaits by ground speed: walk (4-beat), trot (diagonal pairs), canter and gallop, with stride frequency set from
// speed so hooves do not skate; body bob and pitch, head nod, tail swing, a short rear on hard stops.
// The rider (a Person) is seated through rideFor(): pelvis on the saddle, two-bone IK to stirrups and reins.
import * as THREE from 'three';
import { loadGLB, loadTex, mountsBase, texturesToGpu } from './assets.js';
import { rotateBoneWorld, solveTwoBone, makeContactShadow } from './person.js';

const HN = (s) => 'horse_' + s.replace(/ /g, '_');
const LEGS = {
  LF: [HN('L UpperArm'), HN('L Forearm'), HN('L Hand'), HN('L Finger0')],
  RF: [HN('R UpperArm'), HN('R Forearm'), HN('R Hand'), HN('R Finger0')],
  LH: [HN('L Thigh'), HN('L Calf'), HN('L Foot'), HN('L Toe0')],
  RH: [HN('R Thigh'), HN('R Calf'), HN('R Foot'), HN('R Toe0')],
};
// phase offsets (fraction of a stride) per gait; stride length (m) sets the beat from speed
const GAITS = {
  stand: { off: { LH: 0, LF: 0.25, RH: 0.5, RF: 0.75 }, stride: 1.6, amp: 0.0, knee: 0.0, bob: 0.0, pitch: 0.0, nod: 0.02 },
  walk: { off: { LH: 0, LF: 0.25, RH: 0.5, RF: 0.75 }, stride: 1.7, amp: 0.30, knee: 0.75, bob: 0.018, pitch: 0.01, nod: 0.07 },
  trot: { off: { LF: 0, RH: 0, RF: 0.5, LH: 0.5 }, stride: 2.6, amp: 0.42, knee: 1.05, bob: 0.045, pitch: 0.015, nod: 0.04 },
  canter: { off: { LH: 0, RH: 0.28, LF: 0.28, RF: 0.55 }, stride: 3.6, amp: 0.55, knee: 1.15, bob: 0.07, pitch: 0.06, nod: 0.10 },
  gallop: { off: { LH: 0, RH: 0.1, LF: 0.5, RF: 0.62 }, stride: 5.0, amp: 0.68, knee: 1.25, bob: 0.08, pitch: 0.07, nod: 0.12 },
};
function gaitFor(v) { return v < 0.15 ? 'stand' : v < 2.4 ? 'walk' : v < 5.2 ? 'trot' : v < 9.5 ? 'canter' : 'gallop'; }

let assetP = null;
function loadHorse(ctx) {
  if (assetP) return assetP;
  const job = {
    x: ctx.getPlayer?.().x, z: ctx.getPlayer?.().z,
    load: async (tier) => {
      const B = mountsBase();
      const loads = await Promise.allSettled([
        loadGLB(B + 'horse.glb'), loadTex(B + (tier === 'high' ? 'horse.c2.webp' : 'horse.c1.webp'), {}, ctx), loadTex(B + 'reins.c.webp', {}, ctx),
      ]);
      const failed = loads.find((r) => r.status === 'rejected');
      if (failed) {
        for (const i of [1, 2]) if (loads[i].status === 'fulfilled') loads[i].value?.dispose?.();
        throw failed.reason;
      }
      const [doc, map, reins] = loads.map((r) => r.value);
      await texturesToGpu(ctx, [map, reins]);
      return { doc, map, reins };
    },
  };
  assetP = ctx.real?.loader ? ctx.real.loader.enqueue(job) : job.load(ctx.quality || 'high');
  assetP.catch(() => { assetP = null; });
  return assetP;
}

const _q = new THREE.Quaternion(), _ax = new THREE.Vector3(), _up = new THREE.Vector3();
const _t = new THREE.Vector3(), _pole = new THREE.Vector3(), _s = new THREE.Vector3();

export class RealHorse {
  constructor(ctx, look) {
    this.ctx = ctx;
    this.object = new THREE.Group();
    this.object.name = 'RealHorse';
    this.body = new THREE.Group(); // bob / pitch / roll
    this.object.add(this.body);
    this.shadow = makeContactShadow(1.1, 2.6);
    this.object.add(this.shadow);
    this.ready = false;
    this.phase = 0; this.gait = 'stand'; this.off = { ...GAITS.stand.off }; this.mix = { ...GAITS.stand };
    this.rear = 0; this.roll = 0; this.t = 0;
    loadHorse(ctx).then((a) => this._build(a)).catch((e) => console.warn('[real/people] horse failed', e?.message || e));
  }

  _build({ doc, map, reins }) {
    const root = doc.scene.clone(true);
    // SkeletonUtils-free: the horse is single-instance per rider, so rebind its skin to the cloned bones
    const bones = new Map();
    root.traverse((o) => { if (o.isBone) bones.set(o.name, o); });
    const matBody = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0.0 });
    const matReins = new THREE.MeshStandardMaterial({ map: reins, roughness: 0.55, metalness: 0.05 });
    root.traverse((o) => {
      if (o.isSkinnedMesh) {
        const sk = o.skeleton;
        o.bind(new THREE.Skeleton(sk.bones.map((b) => bones.get(b.name)), sk.boneInverses), o.bindMatrix);
        const isReins = (o.material?.name || '').includes('reins');
        o.material = isReins ? matReins : matBody;
        o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      }
    });
    root.rotation.y = Math.PI; // glTF +z forward -> game -z
    this.root = root;
    this.bones = bones;
    // centre the saddle over the avatar origin
    this.body.add(root);
    root.updateMatrixWorld(true);
    const spine = bones.get(HN('Spine'));
    const spine1 = bones.get(HN('Spine1'));
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    spine.getWorldPosition(a); spine1.getWorldPosition(b);
    this.object.updateMatrixWorld(true);
    this.object.worldToLocal(a); this.object.worldToLocal(b);
    const seatZ = a.z * 0.45 + b.z * 0.55;
    root.position.z -= seatZ;
    this.seatLocal = new THREE.Vector3(0, Math.max(a.y, b.y) + 0.12, 0.0);
    this.rest = new Map();
    for (const [k, bone] of bones) this.rest.set(k, bone.quaternion.clone());
    this.mats = [matBody, matReins];
    this.ready = true;
  }

  setLook() { /* the photographed saddle stays; see MAPPING.md */ }

  update(dt, state) {
    if (!this.ready) return;
    const v = Math.max(0, Number(state.speed) || 0);
    this.t += dt;
    const want = gaitFor(v);
    if (want !== this.gait) this.gait = want;
    const G = GAITS[this.gait];
    const k = 1 - Math.exp(-dt * 4);
    for (const leg of Object.keys(this.off)) {
      // move each offset along the shorter way round the cycle
      let d = G.off[leg] - this.off[leg]; d -= Math.round(d);
      this.off[leg] += d * k;
    }
    for (const key of ['amp', 'knee', 'bob', 'pitch', 'nod', 'stride']) this.mix[key] += (G[key] - this.mix[key]) * k;
    const freq = v > 0.1 ? v / this.mix.stride : 0;
    this.phase = (this.phase + freq * dt) % 1;
    this.rear += ((state.braking ? 1 : 0) - this.rear) * (1 - Math.exp(-dt * 6));
    const turn = Number.isFinite(state.turnRate) ? state.turnRate : 0;
    this.roll += (Math.max(-0.12, Math.min(0.12, -turn * v * 0.012)) - this.roll) * k;

    // restore rest pose, then add gait
    for (const [kname, bone] of this.bones) bone.quaternion.copy(this.rest.get(kname));
    this.root.updateMatrixWorld(true);
    const P = this.phase * Math.PI * 2;
    const twoBeat = this.gait === 'trot' || this.gait === 'walk';
    this.body.position.y = -Math.abs(Math.sin(twoBeat ? P * 2 : P)) * this.mix.bob + this.mix.bob * 0.5;
    this.body.rotation.x = Math.sin(P) * this.mix.pitch + this.rear * 0.22;
    this.body.rotation.z = this.roll;
    this.body.updateWorldMatrix(true, true);
    this.object.getWorldQuaternion(_q);
    _ax.set(1, 0, 0).applyQuaternion(_q).normalize(); // lateral axis (positive swings a leg forward)
    for (const [leg, names] of Object.entries(LEGS)) {
      const front = leg[1] === 'F';
      const ph = (this.phase + this.off[leg]) * Math.PI * 2;
      const swing = Math.sin(ph) * this.mix.amp; // forward when positive
      const lift = Math.max(0, Math.cos(ph)); // swing phase: leg travelling forward
      const knee = lift * lift * this.mix.knee;
      const rearHind = !front ? this.rear * 0.5 : -this.rear * 0.25;
      const [upper, mid, lower, hoof] = names.map((n) => this.bones.get(n));
      if (upper) rotateBoneWorld(upper, _q.setFromAxisAngle(_ax, swing * 0.8 + rearHind));
      if (front) {
        if (lower) rotateBoneWorld(lower, _q.setFromAxisAngle(_ax, -knee * 1.1));
        if (hoof) rotateBoneWorld(hoof, _q.setFromAxisAngle(_ax, -knee * 0.6));
      } else {
        if (mid) rotateBoneWorld(mid, _q.setFromAxisAngle(_ax, knee * 0.5));
        if (lower) rotateBoneWorld(lower, _q.setFromAxisAngle(_ax, -knee * 0.8));
        if (hoof) rotateBoneWorld(hoof, _q.setFromAxisAngle(_ax, -knee * 0.5));
      }
    }
    // head and neck nod with the beat (twice per stride at walk/trot), a slow look around at a stand
    const neck = this.bones.get(HN('Neck1')); const head = this.bones.get(HN('Head'));
    const nod = Math.sin(twoBeat ? P * 2 : P + 0.6) * this.mix.nod;
    if (neck) rotateBoneWorld(neck, _q.setFromAxisAngle(_ax, nod - this.rear * 0.25));
    _up.set(0, 1, 0);
    if (head) rotateBoneWorld(head, _q.setFromAxisAngle(_up, v < 0.2 ? Math.sin(this.t * 0.4) * 0.12 : -turn * 0.08));
    // the rig's rest tail sticks straight back: let it hang, lifting a little with speed, and swish
    const lift = Math.min(1, v / 10);
    for (const [i, n] of ['Tail', 'Tail1', 'Tail2', 'Tail3'].entries()) {
      const tb = this.bones.get(HN(n));
      if (!tb) continue;
      rotateBoneWorld(tb, _q.setFromAxisAngle(_ax, [0.95, 0.35, 0.15, 0.1][i] * (1 - 0.55 * lift)));
      rotateBoneWorld(tb, _q.setFromAxisAngle(_up, Math.sin(this.t * 1.3 + i * 0.6) * 0.06 * (1 + v * 0.05)));
    }
  }

  /** Riding layer for a Person: pelvis on the saddle, feet in stirrups, hands on the reins. */
  rideFor(person) {
    if (!this.ready) return null;
    const self = this;
    return {
      apply(p) {
        self.body.updateWorldMatrix(true, false);
        const seat = _s.copy(self.seatLocal);
        self.body.localToWorld(seat);
        p.placePelvis(seat);
        const B = p.bones;
        const v = Math.min(1, (self.mix.amp || 0) / 0.6);
        p.bend(B.spine, p.axis(1, 0, 0, _ax), -(0.05 + 0.25 * v));
        for (const side of [-1, 1]) {
          // stirrup: below and slightly ahead of the hip
          _t.set(side * 0.3, self.seatLocal.y - 0.68, -0.12); self.body.localToWorld(_t);
          _pole.set(side * 0.45, self.seatLocal.y - 0.2, -1.2); self.body.localToWorld(_pole);
          solveTwoBone(side < 0 ? B.lThigh : B.rThigh, side < 0 ? B.lCalf : B.rCalf, side < 0 ? B.lFoot : B.rFoot, _t, _pole);
          _t.set(side * 0.1, self.seatLocal.y + 0.07, -0.33); self.body.localToWorld(_t);
          _pole.set(side * 0.45, self.seatLocal.y - 0.25, 0.35); self.body.localToWorld(_pole);
          solveTwoBone(side < 0 ? B.lUpper : B.rUpper, side < 0 ? B.lFore : B.rFore, side < 0 ? B.lHand : B.rHand, _t, _pole);
        }
      },
    };
  }

  dispose() {
    this.object.removeFromParent();
    this.mats?.forEach((m) => m.dispose());
  }
}
