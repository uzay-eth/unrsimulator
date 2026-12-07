// Smoothed third-person orbit camera with building/terrain pull-in and gentle auto-follow.
import * as THREE from 'three';
import { pitchClamp, PITCH_REST_CLASSIC } from './turn.js';

function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }

export class FollowCamera {
  constructor(camera, ctx, collision) {
    this.cam = camera; this.ctx = ctx; this.col = collision;
    this.yaw = Math.PI / 2; this.pitch = 0.32; this.dist = 6.5; this.wantDist = 6.5; this.curDist = 6.5;
    this.target = new THREE.Vector3(); this.inited = false;
    this.fixed = null; // {pos, look}
    this.classic = false;
    this.holdYaw = false; // set by the engine while a click-to-walk is on: no auto-follow behind the player
  }
  // classic MMORPG preset: higher and further back, no auto-rotate behind the player
  setClassic(on) {
    if (on === this.classic) return;
    this.classic = on;
    if (on) { this._saved = [this.wantDist, this.pitch]; this.wantDist = 14; this.pitch = PITCH_REST_CLASSIC; }
    else if (this._saved) { [this.wantDist, this.pitch] = this._saved; }
  }
  update(dt, input, player) {
    if (this.fixed) {
      this.cam.position.copy(this.fixed.pos); this.cam.lookAt(this.fixed.look); return;
    }
    const [dx, dy] = input.consumeLook();
    this.yaw = wrap(this.yaw - dx * 0.0052 - input.camTurn() * 2.2 * dt);
    this.pitch = pitchClamp(this.pitch + dy * 0.0042, this.legacy);
    const z = input.consumeZoom();
    // wheel steps are ±1; pinch sends fractional deltas: scale by magnitude so a pinch is smooth, not a jump to the limit
    if (z) this.wantDist = Math.max(2.2, Math.min(this.classic ? 40 : 28, this.wantDist * Math.pow(1.15, Math.max(-3, Math.min(3, z)))));
    // auto-follow behind the player when moving and the user is not steering the camera
    const idle = performance.now() - input.lastLookTime > 2200;
    if (!this.classic && !this.holdYaw && idle && player.speed > 1.2 && player.grounded) {
      const behind = player.heading;
      const rate = 0.7 * Math.min(1, player.speed / 6);
      this.yaw = wrap(this.yaw + wrap(behind - this.yaw) * (1 - Math.exp(-rate * dt)));
    }
    const tgt = this._tgt || (this._tgt = new THREE.Vector3());
    tgt.set(player.x, player.y + 1.45, player.z);
    if (!this.inited) { this.target.copy(tgt); this.inited = true; }
    // smooth target: fast horizontally, a little softer vertically (stairs, jumps)
    const kx = 1 - Math.exp(-14 * dt), ky = 1 - Math.exp(-8 * dt);
    this.target.x += (tgt.x - this.target.x) * kx; this.target.z += (tgt.z - this.target.z) * kx;
    this.target.y += (tgt.y - this.target.y) * ky;
    const fx = Math.cos(this.yaw), fz = -Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    // pull in when a building or the ground is in the way
    let allowed = this.wantDist;
    const step = 0.25;
    for (let d = step; ; d = Math.min(this.wantDist, d + step)) {
      const px = this.target.x - fx * cp * d, py = this.target.y + sp * d, pz = this.target.z - fz * cp * d;
      if (this.col.solidAt(px, py, pz) || py < this.ctx.heightAt(px, pz) + 0.35) { allowed = Math.max(0.08, d - step - 0.3); break; } // never past the last clear sample
      if (d >= this.wantDist) break;
    }
    this.curDist = allowed < this.curDist ? allowed : this.curDist + (allowed - this.curDist) * (1 - Math.exp(-3 * dt));
    const d = this.curDist;
    const pos = this._pos || (this._pos = new THREE.Vector3());
    pos.set(this.target.x - fx * cp * d, this.target.y + sp * d, this.target.z - fz * cp * d);
    const gy = this.ctx.heightAt(pos.x, pos.z) + 0.4;
    if (pos.y < gy) pos.y = gy;
    this.cam.position.copy(pos);
    this.cam.lookAt(this.target.x, this.target.y + 0.15, this.target.z);
  }
}
