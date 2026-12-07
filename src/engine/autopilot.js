// Click/tap-to-move for the Adventurer look (docs/BRIEF-M2-E.md §E2): A* on a 2 m grid around building colliders and
// water, string-pulled into straight legs, walked by feeding a virtual stick into the normal controller.
import * as THREE from 'three';

const CELL = 2;
const MAX_RANGE = 400;

class Heap { // binary min-heap of [f, idx]
  constructor() { this.f = []; this.i = []; }
  get size() { return this.f.length; }
  push(f, i) {
    const F = this.f, I = this.i; let k = F.length; F.push(f); I.push(i);
    while (k > 0) { const p = (k - 1) >> 1; if (F[p] <= f) break; F[k] = F[p]; I[k] = I[p]; k = p; }
    F[k] = f; I[k] = i;
  }
  pop() {
    const F = this.f, I = this.i, top = I[0], lf = F.pop(), li = I.pop(), n = F.length;
    if (n) {
      let k = 0;
      for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && F[c + 1] < F[c]) c++; if (F[c] >= lf) break; F[k] = F[c]; I[k] = I[c]; k = c; }
      F[k] = lf; I[k] = li;
    }
    return top;
  }
}

export class Autopilot {
  constructor(ctx, collision) {
    this.ctx = ctx; this.col = collision;
    this.path = null; this.goal = null; this.followId = null; this.stuckT = 0; this.lastProg = null; this.replanT = 0;
    const g = new THREE.RingGeometry(0.55, 0.8, 32); g.rotateX(-Math.PI / 2);
    this.marker = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.85, depthWrite: false }));
    this.marker.visible = false; this.marker.renderOrder = 5; this.marker.name = 'moveto-marker';
    ctx.scene.add(this.marker);
    this.t = 0;
  }
  get active() { return !!this.path; }
  blocked(x, z) {
    const b = this.ctx.world.meta.bounds;
    if (x < b.minX + 4 || x > b.maxX - 4 || z < b.minZ + 4 || z > b.maxZ - 4) return true;
    const g = this.ctx.heightAt(x, z);
    return this.col.solidAt(x, g + 1.0, z) || this.ctx.waterAt(x, z);
  }
  // free cell near (x, z) by a small spiral search
  free(x, z) {
    if (!this.blocked(x, z)) return [x, z];
    for (let r = CELL; r < 60; r += CELL) for (let a = 0; a < 16; a++) {
      const px = x + Math.cos(a * 0.3927) * r, pz = z + Math.sin(a * 0.3927) * r;
      if (!this.blocked(px, pz)) return [px, pz];
    }
    return null;
  }
  plan(sx, sz, tx, tz) {
    const d = Math.hypot(tx - sx, tz - sz);
    if (d > MAX_RANGE) { tx = sx + ((tx - sx) / d) * MAX_RANGE; tz = sz + ((tz - sz) / d) * MAX_RANGE; }
    const goal = this.free(tx, tz);
    if (!goal) return null;
    [tx, tz] = goal;
    const pad = 60;
    const x0 = Math.min(sx, tx) - pad, z0 = Math.min(sz, tz) - pad;
    const nx = Math.ceil((Math.max(sx, tx) + pad - x0) / CELL), nz = Math.ceil((Math.max(sz, tz) + pad - z0) / CELL);
    const N = nx * nz;
    const blockedCache = new Int8Array(N); // 0 unknown, 1 free, 2 blocked
    const isBlocked = (i) => {
      let v = blockedCache[i];
      if (!v) { v = this.blocked(x0 + (i % nx + 0.5) * CELL, z0 + (Math.floor(i / nx) + 0.5) * CELL) ? 2 : 1; blockedCache[i] = v; }
      return v === 2;
    };
    const idx = (x, z) => Math.min(nz - 1, Math.max(0, Math.floor((z - z0) / CELL))) * nx + Math.min(nx - 1, Math.max(0, Math.floor((x - x0) / CELL)));
    const s = idx(sx, sz);
    let t = idx(tx, tz);
    // the goal point may be free while its 2 m cell centre is not (next to a wall): use the nearest free cell centre
    if (isBlocked(t)) {
      const tcx0 = t % nx, tcz0 = Math.floor(t / nx);
      let best = -1;
      for (let r = 1; r <= 12 && best < 0; r++) for (let dz = -r; dz <= r && best < 0; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const ex = tcx0 + dx, ez = tcz0 + dz;
        if (ex < 0 || ez < 0 || ex >= nx || ez >= nz) continue;
        const n = ez * nx + ex;
        if (!isBlocked(n)) { best = n; break; }
      }
      if (best < 0) return null;
      t = best; tx = x0 + (t % nx + 0.5) * CELL; tz = z0 + (Math.floor(t / nx) + 0.5) * CELL;
    }
    if (s === t) return [[tx, tz]];
    const gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const tcx = t % nx, tcz = Math.floor(t / nx);
    const hf = (i) => { const dx = Math.abs(i % nx - tcx), dz = Math.abs(Math.floor(i / nx) - tcz); return (dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz)); };
    const heap = new Heap();
    gs[s] = 0; heap.push(hf(s), s);
    let found = false, iters = 0;
    while (heap.size && iters++ < 120000) {
      const c = heap.pop();
      if (closed[c]) continue;
      closed[c] = 1;
      if (c === t) { found = true; break; }
      const cx = c % nx, cz = Math.floor(c / nx);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const ex = cx + dx, ez = cz + dz;
        if (ex < 0 || ez < 0 || ex >= nx || ez >= nz) continue;
        const n = ez * nx + ex;
        if (closed[n] || isBlocked(n)) continue;
        if (dx && dz && (isBlocked(cz * nx + ex) || isBlocked(ez * nx + cx))) continue; // no corner cutting
        const ng = gs[c] + (dx && dz ? Math.SQRT2 : 1);
        if (ng < gs[n]) { gs[n] = ng; from[n] = c; heap.push(ng + hf(n), n); }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let c = t; c !== -1 && c !== s; c = from[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => [x0 + (c % nx + 0.5) * CELL, z0 + (Math.floor(c / nx) + 0.5) * CELL]);
    if (pts.length) pts[pts.length - 1] = [tx, tz];
    // string pulling: keep a point only when the straight line from the last kept one is blocked
    const clear = (a, b) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(L / 1);
      for (let k = 1; k < n; k++) { const u = k / n; if (this.blocked(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)) return false; }
      return true;
    };
    const out = [];
    let a = [sx, sz];
    for (let k = 0; k < pts.length; k++) {
      const next = pts[k + 1];
      if (!next || !clear(a, next)) { out.push(pts[k]); a = pts[k]; }
    }
    return out.length ? out : [[tx, tz]];
  }
  moveTo(x, z, player, replan = false) {
    if (!replan) this.replans = 0;
    const path = this.plan(player.x, player.z, x, z);
    if (!path) { this.cancel(); return false; }
    this.path = path; this.goal = path[path.length - 1]; this.stuckT = 0; this.lastProg = null;
    this.marker.position.set(this.goal[0], this.ctx.heightAt(this.goal[0], this.goal[1]) + 0.06, this.goal[1]);
    this.marker.visible = !this.followId;
    this.ctx.events.dispatchEvent(new CustomEvent('moveto', { detail: { x: this.goal[0], z: this.goal[1] } }));
    return true;
  }
  follow(id) { this.followId = id; this.replanT = 0; this.ctx.events.dispatchEvent(new CustomEvent('follow', { detail: id == null ? null : { id } })); }
  cancel() {
    const had = this.path || this.followId != null;
    this.path = null; this.goal = null; this.marker.visible = false;
    if (this.followId != null) this.follow(null);
    if (had) this.ctx.events.dispatchEvent(new CustomEvent('moveto', { detail: null }));
  }
  // per frame before the controller: returns an input proxy (or null when idle)
  input(dt, realInput, player, camYaw, targetPos) {
    this.t += dt;
    if (this.marker.visible) { const s = 1 + Math.sin(this.t * 5) * 0.08; this.marker.scale.set(s, 1, s); }
    if ((this.path || this.followId != null) && realInput.move().analog > 0.05) { this.cancel(); return null; } // any stick or key input cancels
    if (this.followId != null) {
      if (!targetPos) { this.cancel(); return null; }
      this.replanT -= dt;
      const d = Math.hypot(targetPos.x - player.x, targetPos.z - player.z);
      if (d < 3) { this.path = null; return null; } // close enough: wait for them
      if (this.replanT <= 0 || !this.path) { this.replanT = 1.2; const f = this.followId; this.moveTo(targetPos.x, targetPos.z, player, true); this.followId = f; this.marker.visible = false; }
    }
    if (!this.path) return null;
    const m = realInput.move();
    if (m.analog > 0.05) { this.cancel(); return null; } // any stick or key input cancels
    let wp = this.path[0];
    const reach = player.mode === 'walk' ? 1.4 : 3;
    while (wp && Math.hypot(wp[0] - player.x, wp[1] - player.z) < reach) { this.path.shift(); wp = this.path[0]; }
    if (!wp) { const f = this.followId; this.path = null; this.marker.visible = false; if (f == null) this.cancel(); return null; }
    // stuck detection: no progress for 2 s → replan once, then give up
    const prog = Math.hypot(wp[0] - player.x, wp[1] - player.z);
    if (this.lastProg != null && prog > this.lastProg - 0.2 * dt * 10) this.stuckT += dt; else this.stuckT = 0;
    this.lastProg = prog;
    if (this.stuckT > 2) { // replan once, then give up
      this.stuckT = 0;
      if (this.replans >= 1 && this.followId == null) { this.cancel(); return null; }
      this.replans++;
      const f = this.followId;
      if (!this.moveTo(this.goal[0], this.goal[1], player, true)) return null;
      this.followId = f;
    }
    let dx = wp[0] - player.x, dz = wp[1] - player.z;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const fx = Math.cos(camYaw), fz = -Math.sin(camYaw), rx = Math.sin(camYaw), rz = Math.cos(camYaw);
    const remaining = this.path.reduce((s, p, i) => s + Math.hypot(p[0] - (i ? this.path[i - 1][0] : player.x), p[1] - (i ? this.path[i - 1][1] : player.z)), 0);
    const mv = { x: dx * rx + dz * rz, y: dx * fx + dz * fz, analog: 1 };
    return {
      move: () => mv, running: () => remaining > 30 || realInput.running(),
      consumeJump: () => realInput.consumeJump(), consumeBike: () => realInput.consumeBike(), consumeHorse: () => realInput.consumeHorse?.(),
    };
  }
}
