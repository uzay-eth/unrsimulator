// The real bicycle: a commuter/hybrid bike built in code at true size (700c wheels, 1.05 m wheelbase, 73 degree
// seat tube), with round tubes, 32 laced spokes per wheel, tyres, hubs, cranks, pedals, chainring, saddle, flat
// bar with grips. Wheels and cranks turn with ground speed; the bars steer with turn rate.
// rideFor() seats a Person: pelvis on the saddle, feet on the pedals and hands on the grips by two-bone IK.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { solveTwoBone, makeContactShadow } from './person.js';

const R_WHEEL = 0.34; // tyre outer radius (700x35c)
const AXLE_Y = R_WHEEL;
const REAR = new THREE.Vector3(0, AXLE_Y, 0.53);
const FRONT = new THREE.Vector3(0, AXLE_Y, -0.52);
const BB = new THREE.Vector3(0, 0.285, 0.10);
const SEAT_CLUSTER = new THREE.Vector3(0, 0.80, 0.262);
const SADDLE = new THREE.Vector3(0, 0.985, 0.322);
const HEAD_TOP = new THREE.Vector3(0, 0.86, -0.375);
const HEAD_BOT = new THREE.Vector3(0, 0.70, -0.43);
const STEER_AXIS = new THREE.Vector3().subVectors(HEAD_TOP, HEAD_BOT).normalize();
const BAR = new THREE.Vector3(0, 0.99, -0.40);
const CRANK = 0.17;
export const BIKE_DIMS = { R_WHEEL, SADDLE, BAR, BB, CRANK };

function tube(a, b, r, seg = 10) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r, r, d.length(), seg, 1, true);
  g.translate(0, d.length() / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  g.applyQuaternion(q); g.translate(a.x, a.y, a.z);
  return g;
}
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

function wheelGeos() {
  const rubber = [], metal = [];
  const tyre = new THREE.TorusGeometry(R_WHEEL - 0.017, 0.017, 10, 48); tyre.rotateY(Math.PI / 2); rubber.push(tyre);
  const rim = new THREE.TorusGeometry(R_WHEEL - 0.04, 0.011, 6, 48); rim.rotateY(Math.PI / 2); metal.push(rim);
  const hub = new THREE.CylinderGeometry(0.022, 0.022, 0.1, 12); hub.rotateZ(Math.PI / 2); metal.push(hub);
  for (let i = 0; i < 32; i++) {
    const side = i % 2 ? 1 : -1;
    const a = (i / 32) * Math.PI * 2;
    const hubA = a + side * 0.35; // tangential lacing
    const p0 = v3(side * 0.035, Math.cos(hubA) * 0.022, Math.sin(hubA) * 0.022);
    const p1 = v3(side * 0.004, Math.cos(a) * (R_WHEEL - 0.045), Math.sin(a) * (R_WHEEL - 0.045));
    metal.push(tube(p0, p1, 0.0011, 3));
  }
  return { rubber: mergeGeometries(rubber), metal: mergeGeometries(metal) };
}

let shared = null;
function sharedParts() {
  if (shared) return shared;
  const frame = [];
  const R = 0.017;
  for (const s of [-1, 1]) {
    frame.push(tube(v3(s * 0.02, BB.y, BB.z), v3(s * 0.062, REAR.y, REAR.z), 0.009)); // chainstays
    frame.push(tube(v3(s * 0.016, SEAT_CLUSTER.y - 0.02, SEAT_CLUSTER.z), v3(s * 0.062, REAR.y, REAR.z), 0.008)); // seatstays
  }
  frame.push(tube(BB, SEAT_CLUSTER, R)); // seat tube
  frame.push(tube(v3(0, SEAT_CLUSTER.y - 0.01, SEAT_CLUSTER.z), HEAD_TOP.clone().add(v3(0, -0.03, 0)), R)); // top tube
  frame.push(tube(BB, HEAD_BOT.clone().add(v3(0, 0.02, 0)), 0.021)); // down tube
  frame.push(tube(HEAD_BOT, HEAD_TOP, 0.022)); // head tube
  const bbShell = new THREE.CylinderGeometry(0.022, 0.022, 0.075, 12); bbShell.rotateZ(Math.PI / 2); bbShell.translate(BB.x, BB.y, BB.z); frame.push(bbShell);
  const metal = [];
  metal.push(tube(SEAT_CLUSTER, SADDLE.clone().add(v3(0, -0.03, -0.01)), 0.0135)); // seat post
  // steering assembly (rotates about the head tube): fork, stem, bar, grips — built around HEAD_BOT
  const steerFrame = [], steerRubber = [], steerMetal = [];
  for (const s of [-1, 1]) steerFrame.push(tube(v3(s * 0.03, HEAD_BOT.y - 0.02, HEAD_BOT.z + 0.005), v3(s * 0.05, FRONT.y, FRONT.z), 0.011));
  const crown = new THREE.BoxGeometry(0.08, 0.03, 0.04); crown.translate(HEAD_BOT.x, HEAD_BOT.y - 0.02, HEAD_BOT.z); steerFrame.push(crown);
  steerMetal.push(tube(HEAD_TOP, HEAD_TOP.clone().add(v3(0, 0.07, 0)), 0.0145)); // steerer + spacers
  steerMetal.push(tube(HEAD_TOP.clone().add(v3(0, 0.07, 0)), BAR.clone(), 0.016)); // stem
  steerMetal.push(tube(v3(-0.29, BAR.y, BAR.z + 0.02), v3(0.29, BAR.y, BAR.z + 0.02), 0.0115)); // flat bar
  for (const s of [-1, 1]) {
    steerRubber.push(tube(v3(s * 0.18, BAR.y, BAR.z + 0.02), v3(s * 0.295, BAR.y, BAR.z + 0.02), 0.0165)); // grips
    const lever = new THREE.BoxGeometry(0.11, 0.008, 0.02); lever.translate(s * 0.2, BAR.y + 0.004, BAR.z - 0.03); steerMetal.push(lever);
  }
  // saddle: shaped from a squashed sphere, narrow nose
  const sad = new THREE.SphereGeometry(1, 16, 8);
  const p = sad.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const back = (z + 1) / 2; // 0 nose .. 1 back
    p.setXYZ(i, x * (0.035 + 0.055 * back * back), y * 0.03 + (y > 0 ? 0.0 : -0.005), z * 0.135);
  }
  sad.computeVertexNormals(); sad.translate(SADDLE.x, SADDLE.y, SADDLE.z);
  const rubber = [sad];
  // drivetrain: chainring + chain run (static)
  const ring = new THREE.TorusGeometry(0.095, 0.004, 4, 40); ring.rotateY(Math.PI / 2); ring.translate(0.045, BB.y, BB.z); metal.push(ring);
  const cog = new THREE.TorusGeometry(0.04, 0.004, 4, 24); cog.rotateY(Math.PI / 2); cog.translate(0.045, REAR.y, REAR.z); metal.push(cog);
  metal.push(tube(v3(0.045, BB.y + 0.095, BB.z), v3(0.045, REAR.y + 0.04, REAR.z), 0.003, 4));
  metal.push(tube(v3(0.045, BB.y - 0.095, BB.z), v3(0.045, REAR.y - 0.04, REAR.z), 0.003, 4));
  // crank arms + pedals in their own geometry (rotates about the BB axis); built at the origin
  const crank = [];
  for (const s of [-1, 1]) {
    const ang = s < 0 ? Math.PI : 0;
    const end = v3(s * 0.075, Math.cos(ang) * -CRANK, Math.sin(ang) * CRANK);
    const arm = tube(v3(s * 0.05, 0, 0), end, 0.009, 6); crank.push(arm);
    const pedal = new THREE.BoxGeometry(0.095, 0.018, 0.065); pedal.translate(end.x + s * 0.055, end.y, end.z); crank.push(pedal);
  }
  const spindle = new THREE.CylinderGeometry(0.01, 0.01, 0.16, 8); spindle.rotateZ(Math.PI / 2); crank.push(spindle);
  const w = wheelGeos();
  shared = {
    frame: mergeGeometries(frame), metal: mergeGeometries(metal), rubber: mergeGeometries(rubber),
    steerFrame: mergeGeometries(steerFrame), steerMetal: mergeGeometries(steerMetal), steerRubber: mergeGeometries(steerRubber),
    crank: mergeGeometries(crank), wheelRubber: w.rubber, wheelMetal: w.metal,
    mats: {
      metal: new THREE.MeshStandardMaterial({ color: 0xb9bcc0, metalness: 0.9, roughness: 0.32 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x232527, metalness: 0.5, roughness: 0.45 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x161616, metalness: 0.0, roughness: 0.88 }),
    },
  };
  return shared;
}

const frameMats = new Map();
function frameMaterial(hex) {
  if (!frameMats.has(hex)) frameMats.set(hex, new THREE.MeshStandardMaterial({ color: hex, metalness: 0.55, roughness: 0.3 }));
  return frameMats.get(hex);
}
const _t = new THREE.Vector3(), _pole = new THREE.Vector3(), _ax = new THREE.Vector3();

export class RealBike {
  constructor(ctx, look) {
    const S = sharedParts();
    this.object = new THREE.Group(); this.object.name = 'RealBike';
    const frameHex = 0x1d3f6e; // Nevada blue paint, matching the classic bike's role; no marks or logos
    const fm = frameMaterial(frameHex);
    const mesh = (g, m) => { const o = new THREE.Mesh(g, m); o.castShadow = true; o.receiveShadow = true; return o; };
    this.object.add(mesh(S.frame, fm), mesh(S.metal, S.mats.metal), mesh(S.rubber, S.mats.rubber));
    this.steer = new THREE.Group();
    this.steer.position.copy(HEAD_BOT);
    const sg = new THREE.Group(); sg.position.copy(HEAD_BOT).negate();
    sg.add(mesh(S.steerFrame, fm), mesh(S.steerMetal, S.mats.dark), mesh(S.steerRubber, S.mats.rubber));
    this.steer.add(sg);
    this.object.add(this.steer);
    this.front = new THREE.Group(); this.front.add(mesh(S.wheelRubber, S.mats.rubber), mesh(S.wheelMetal, S.mats.metal));
    this.front.position.copy(FRONT).sub(HEAD_BOT); sg.add(this.front); this.front.position.copy(FRONT);
    this.rear = new THREE.Group(); this.rear.add(mesh(S.wheelRubber, S.mats.rubber), mesh(S.wheelMetal, S.mats.metal));
    this.rear.position.copy(REAR); this.object.add(this.rear);
    this.crank = new THREE.Group(); this.crank.add(mesh(S.crank, S.mats.dark)); this.crank.position.copy(BB); this.object.add(this.crank);
    this.shadow = makeContactShadow(0.45, 1.5); this.object.add(this.shadow);
    this.wheelA = 0; this.steerA = 0; this.lean = 0;
  }

  setLook() {}

  update(dt, state) {
    const v = Math.max(0, Number(state.speed) || 0);
    this.wheelA -= (v * dt) / R_WHEEL;
    this.front.rotation.x = this.wheelA; this.rear.rotation.x = this.wheelA;
    this.crank.rotation.x = this.wheelA / 2.6; // gear ratio
    const turn = Number.isFinite(state.turnRate) ? state.turnRate : 0;
    const target = Math.max(-0.35, Math.min(0.35, turn * 0.22 / (1 + v * 0.15)));
    this.steerA += (target - this.steerA) * (1 - Math.exp(-dt * 8));
    this.steer.quaternion.setFromAxisAngle(STEER_AXIS, this.steerA);
  }

  /** pedal centre in bike space for side -1 (left) / +1 (right) */
  pedal(side, out) {
    const a = this.crank.rotation.x + (side < 0 ? Math.PI : 0);
    return out.set(side * 0.13, BB.y - Math.cos(a) * CRANK, BB.z + Math.sin(a) * CRANK);
  }

  rideFor() {
    const self = this;
    return {
      apply(p) {
        self.object.updateWorldMatrix(true, true);
        const B = p.bones;
        _t.copy(SADDLE).add(_ax.set(0, 0.035, -0.01)); self.object.localToWorld(_t);
        p.placePelvis(_t);
        p.bend(B.spine, p.axis(1, 0, 0, _ax), -0.5);
        p.bend(B.spine1, p.axis(1, 0, 0, _ax), -0.12);
        p.bend(B.neck, p.axis(1, 0, 0, _ax), 0.3);
        for (const side of [-1, 1]) {
          self.pedal(side, _t); _t.y += 0.07; _t.z += 0.02; self.object.localToWorld(_t);
          _pole.set(side * 0.18, 1.3, -1.2); self.object.localToWorld(_pole);
          solveTwoBone(side < 0 ? B.lThigh : B.rThigh, side < 0 ? B.lCalf : B.rCalf, side < 0 ? B.lFoot : B.rFoot, _t, _pole);
          _t.set(side * 0.25, BAR.y + 0.03, BAR.z + 0.03);
          _t.sub(HEAD_BOT).applyAxisAngle(STEER_AXIS, self.steerA).add(HEAD_BOT); self.object.localToWorld(_t);
          _pole.set(side * 0.55, 0.75, 0.45); self.object.localToWorld(_pole);
          solveTwoBone(side < 0 ? B.lUpper : B.rUpper, side < 0 ? B.lFore : B.rFore, side < 0 ? B.lHand : B.rHand, _t, _pole);
        }
      },
    };
  }

  dispose() { this.object.removeFromParent(); }
}
