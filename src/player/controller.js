// Third-person character controller: walk, run, jump. The broom (src/fly) takes over the controller while flying. Frame angles: 0 = east, PI/2 = north.
import { turnToward, turnTowardOld } from './turn.js';

const G = 24;
const R = 0.34, HEIGHT = 1.75, STEP = 0.55;
const WALK = 3.6, RUN = 7.2;

function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
function damp(cur, target, rate, dt) { return target + (cur - target) * Math.exp(-rate * dt); }

export class Controller {
  constructor(ctx, collision) {
    this.ctx = ctx; this.col = collision;
    this.x = 0; this.z = 0; this.y = 0; this.vx = 0; this.vz = 0; this.vy = 0;
    this.heading = Math.PI / 2; this.mode = 'walk'; this.grounded = true; this.coyote = 0; this.jumpBuf = 0;
    this.speed = 0; this.running = false; this.t = 0; this.airTime = 0;
    this.turnRate = 0; this.brakeT = 0;
    this.speedMultiplier = 1;
    this.knockbackT = 0; this.slowUntil = 0; this.slowFactor = 1;
  }
  applyKnockback(vx, vy = 0, vz = 0, slideS = 0.42) {
    if (this.mode !== 'walk') return false;
    if (!Number.isFinite(vx) || !Number.isFinite(vz)) return false;
    this.vx = vx;
    this.vz = vz;
    if (Number.isFinite(vy) && vy > 0 && this.grounded) {
      this.vy = vy;
      this.grounded = false;
      this.coyote = 0;
    }
    this.knockbackT = Math.max(this.knockbackT, Math.max(0.05, Math.min(1.5, Number(slideS) || 0.42)));
    return true;
  }
  applySlow(factor = 0.55, durationS = 3.5) {
    if (this.mode !== 'walk') return false;
    const f = Math.max(0.25, Math.min(1, Number(factor) || 0.55));
    const d = Math.max(0, Math.min(15, Number(durationS) || 0));
    if (d <= 0) return false;
    this.slowFactor = Math.min(this.slowUntil > this.t ? this.slowFactor : 1, f);
    this.slowUntil = Math.max(this.slowUntil, this.t + d);
    return true;
  }
  place(x, z, heading) {
    const b = this.ctx.world.meta.bounds;
    x = Math.max(b.minX + 5, Math.min(b.maxX - 5, x)); z = Math.max(b.minZ + 5, Math.min(b.maxZ - 5, z));
    // find a free spot near (x,z) outside buildings
    const g = this.ctx.heightAt(x, z);
    let best = [x, z];
    if (this.col.solidAt(x, g + 1, z)) {
      outer: for (let r = 2; r < 80; r += 2) for (let a = 0; a < 16; a++) {
        const px = x + Math.cos(a * 0.3927) * r, pz = z + Math.sin(a * 0.3927) * r;
        if (!this.col.solidAt(px, this.ctx.heightAt(px, pz) + 1, pz)) { best = [px, pz]; break outer; }
      }
    }
    this.x = best[0]; this.z = best[1];
    this.y = Math.max(this.ctx.heightAt(this.x, this.z), this.col.topUnder(this.x, this.z, this.ctx.heightAt(this.x, this.z) + 0.6));
    this.vx = this.vz = this.vy = 0; this.grounded = true;
    this.knockbackT = 0; this.slowUntil = 0; this.slowFactor = 1;
    if (heading !== undefined) this.heading = heading;
  }
  ground(x, z, yref) {
    return Math.max(this.ctx.heightAt(x, z), this.col.topUnder(x, z, yref + STEP));
  }
  update(dt, input, camYaw) {
    this.t += dt;
    // the old B (bike) and R (horse) keys and buttons only queue a press: it is drained here and does nothing
    input.consumeBike?.(); input.consumeHorse?.();
    const h0 = this.heading;
    const mv = input.move();
    this.running = input.running();
    // world-space intent from camera yaw
    const fx = Math.cos(camYaw), fz = -Math.sin(camYaw);
    const rx = Math.sin(camYaw), rz = Math.cos(camYaw);
    let ix = fx * mv.y + rx * mv.x, iz = fz * mv.y + rz * mv.x;
    const il = Math.hypot(ix, iz);
    if (il > 1e-3) { ix /= il; iz /= il; }
    const h = this.ctx.heightAt;
    {
      const mult = Number.isFinite(this.speedMultiplier) ? Math.min(1.15, Math.max(0.5, this.speedMultiplier)) : 1;
      const slowF = this.slowUntil > this.t ? this.slowFactor : 1;
      const target = (this.running ? RUN : WALK) * mult * slowF * mv.analog;
      // slope: slower uphill
      let slopeF = 1;
      if (il > 1e-3) {
        const gr = (h(this.x + ix * 1.5, this.z + iz * 1.5) - h(this.x, this.z)) / 1.5;
        slopeF = gr > 0 ? Math.max(0.55, 1 - gr * 1.3) : 1;
      }
      const tvx = ix * target * slopeF, tvz = iz * target * slopeF;
      if (this.knockbackT > 0) {
        this.knockbackT = Math.max(0, this.knockbackT - dt);
        this.vx = damp(this.vx, tvx, 0.8, dt);
        this.vz = damp(this.vz, tvz, 0.8, dt);
      } else {
        const accel = this.grounded ? (il > 1e-3 ? 9 : 12) : 2.2;
        this.vx = damp(this.vx, tvx, accel, dt); this.vz = damp(this.vz, tvz, accel, dt);
      }
      if (il > 1e-3) {
        const want = Math.atan2(-iz, ix);
        // Fixed turn speed. Standing still (no intent) leaves the heading where it was.
        this.heading = this.legacyTurn ? turnTowardOld(this.heading, want, dt) : turnToward(this.heading, want, dt);
      }
    }
    // integrate horizontal + collide
    const ox = this.x, oz = this.z;
    let nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    const res = this.col.resolve(nx, nz, R, this.y + STEP, this.y + HEIGHT);
    nx = res.x; nz = res.z;
    if (res.hit) {
      // remove velocity into the wall
      let px = nx - (ox + this.vx * dt), pz = nz - (oz + this.vz * dt);
      const pl = Math.hypot(px, pz);
      if (pl > 1e-5) {
        px /= pl; pz /= pl;
        const vn = this.vx * px + this.vz * pz;
        if (vn < 0) { this.vx -= vn * px; this.vz -= vn * pz; }
      }
    }
    const b = this.ctx.world.meta.bounds;
    nx = Math.max(b.minX + 3, Math.min(b.maxX - 3, nx)); nz = Math.max(b.minZ + 3, Math.min(b.maxZ - 3, nz));
    this.x = nx; this.z = nz;
    // vertical
    if (input.consumeJump()) this.jumpBuf = 0.15;
    this.jumpBuf -= dt; this.coyote -= dt;
    const gy = this.ground(this.x, this.z, this.y);
    if (this.grounded && this.vy <= 0 && this.y - gy < 0.65 && this.y - gy > -STEP - 0.01) {
      this.y = gy; this.vy = 0; this.coyote = 0.12;
    } else {
      this.vy -= G * dt;
      this.y += this.vy * dt;
      if (this.y <= gy) { this.y = gy; if (this.vy < 0) this.vy = 0; this.grounded = true; this.coyote = 0.12; }
      else this.grounded = false;
    }
    if (this.y < gy - STEP) this.y = gy; // never end up under the ground
    if (this.jumpBuf > 0 && (this.grounded || this.coyote > 0)) {
      this.vy = 7.4; this.grounded = false; this.coyote = 0; this.jumpBuf = 0;
    }
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    this.speed = Math.hypot(this.vx, this.vz);
    let dh = this.heading - h0; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    this.turnRate = this.legacyTurn && dt > 0 ? this.turnRate + (dh / dt - this.turnRate) * Math.min(1, dt * 8) : 0;
    this.brakeT = Math.max(0, this.brakeT - dt);
  }
  setMode(mode) {
    // the only mode the controller sets itself is walk: the broom is set by src/fly, and 'bike' and 'horse' no longer exist
    if (mode !== 'walk' || mode === this.mode) return;
    this.mode = mode;
    this.knockbackT = 0;
    this.ctx.events.dispatchEvent(new CustomEvent('modechange', { detail: { mode } }));
  }
  state() {
    return { speed: this.speed, vy: this.vy, grounded: this.grounded, mode: this.mode, running: this.running, t: this.t, turnRate: this.turnRate, braking: this.brakeT > 0 };
  }
}
