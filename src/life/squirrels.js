// Squirrels on the Quad and under the big campus trees. Pure logic (no three.js).
// Each squirrel belongs to one lidar tree. What it does undisturbed (which forage spot, when it sits up) comes from
// the Reno clock and the tree's position, so every client agrees. A player nearby makes it freeze; closer, it dashes
// to the nearest tree, goes up the far side of the trunk and waits there until the coast is clear.
import { h01, hash32, clamp, angDiff, headingOf } from './rng.js';
import { pointInRing, pushOff, pushOffTo } from './field.js';
import { RUN_SPEED } from './fowl.js';

export const SQUIRREL_LEVELS = { high: 16, medium: 10, low: 6 };
const CELL = 30, RANGE = 95, TREE_CELL = 20;
const FREEZE_R = 9.5, DASH_R = 5, FIND_CLEAR = 3.1;

// the trunk and crown as src/world/trees.js draws them
export function treeShape(h, r, type) {
  const trunkR = Math.max(0.12, Math.min(0.45, h * 0.025)) * 0.6;
  const crownH = Math.min(h * 0.62, Math.max(r * 1.6, h * 0.4));
  const crownBase = type === 1 ? h * 0.12 + 0.6 : h - crownH + 0.35;
  return { trunkR, top: clamp(crownBase, 1.6, 7) };
}

export function createSquirrels(env, opts = {}) {
  const T = env.trees;
  // index of the trees a squirrel can climb (a real trunk, tall enough)
  const index = new Map();
  const key = (i, j) => (i + 512) * 4096 + (j + 512);
  if (T) for (let i = 0; i < T.X.length; i++) {
    if (T.T[i] === 2 || T.Hh[i] < 6) continue;
    const k = key(Math.floor(T.X[i] / TREE_CELL), Math.floor(T.Z[i] / TREE_CELL));
    let a = index.get(k); if (!a) index.set(k, a = []); a.push(i);
  }
  function nearestTree(x, z, maxD, awayX, awayZ) {
    let best = -1, bs = 1e9;
    const ci = Math.floor(x / TREE_CELL), cj = Math.floor(z / TREE_CELL), n = Math.ceil(maxD / TREE_CELL);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
      const a = index.get(key(i, j)); if (!a) continue;
      for (const t of a) {
        const dx = T.X[t] - x, dz = T.Z[t] - z, d = Math.hypot(dx, dz);
        if (d > maxD) continue;
        // a tree on the other side of the player is a bad idea
        let s = d;
        if (awayX !== undefined && d > 0.5) { const toP = Math.hypot(awayX - x, awayZ - z) || 1; s += Math.max(0, (dx * (awayX - x) + dz * (awayZ - z)) / (d * toP)) * 12; }
        if (s < bs) { bs = s; best = t; }
      }
    }
    return best;
  }
  const okGround = (x, z) => !env.waterAt(x, z) && !env.solid(x, z);

  let cap = SQUIRREL_LEVELS[opts.quality] ?? SQUIRREL_LEVELS.high;
  const byId = new Map();
  const active = [];
  let lastX = 1e9, lastZ = 1e9;

  function make(id, t) {
    const x = T.X[t], z = T.Z[t], shape = treeShape(T.Hh[t], T.R[t], T.T[t]);
    const spots = [];
    for (let k = 0; k < 16 && spots.length < 4; k++) {
      const a = h01(id, k, 1) * 6.283, r = 2.2 + 6.5 * h01(id, k, 2);
      const sx = x + Math.cos(a) * r, sz = z + Math.sin(a) * r;
      if (!okGround(sx, sz) || Math.abs(env.heightAt(sx, sz) - env.heightAt(x, z)) > 1.2) continue;
      spots.push({ x: sx, z: sz });
    }
    if (spots.length < 2) return null;
    return {
      id, home: t, tree: t, spots, variant: h01(id, 3) < 0.4 ? 1 : 0, scale: 1.55 * (0.9 + 0.2 * h01(id, 4)),
      x: spots[0].x, y: env.heightAt(spots[0].x, spots[0].z), z: spots[0].z, heading: h01(id, 5) * 6.283, pitch: 0, speed: 0,
      state: 'ground', stateT: 0, phase: 0, amp: 0, pose: 0, dig: 0, flick: 0, vis: 1, climb: 0, theta: 0, calm: 0, frozen: 0, hop: 0, inited: false, shape,
    };
  }

  const forget = (s) => { s.inited = false; s.state = 'ground'; s.climb = 0; s.pitch = 0; s.speed = 0; s.tree = s.home; };
  function respawn(fx, fz) {
    lastX = fx; lastZ = fz;
    const want = [];
    const ci = Math.floor(fx / CELL), cj = Math.floor(fz / CELL), n = Math.ceil(RANGE / CELL);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
      const cx = (i + 0.5) * CELL, cz = (j + 0.5) * CELL, d = Math.hypot(cx - fx, cz - fz);
      if (d > RANGE) continue;
      if (env.campus && !pointInRing(env.campus, cx, cz)) continue;
      const onQuad = env.quad && pointInRing(env.quad, cx, cz);
      const cs = hash32(i, j, 7001);
      const count = onQuad ? 2 : h01(cs, 1) < 0.42 ? 1 : 0;
      for (let k = 0; k < count; k++) want.push({ id: hash32(cs, k, 5), cx, cz, d, cs, k });
    }
    want.sort((a, b) => a.d - b.d || a.id - b.id);
    active.length = 0;
    const keep = new Set();
    for (const q of want) {
      if (active.length >= cap) break;
      let s = byId.get(q.id);
      if (s === undefined) {
        // the cell's tree: a seeded pick among the climbable trees near the cell centre
        const t = nearestTree(q.cx + (h01(q.cs, q.k, 11) - 0.5) * CELL, q.cz + (h01(q.cs, q.k, 12) - 0.5) * CELL, CELL * 0.75);
        s = t >= 0 && okGround(T.X[t] + 0.8, T.Z[t]) ? make(q.id, t) : null;
        byId.set(q.id, s);
      }
      if (s) { active.push(s); keep.add(q.id); }
    }
    for (const [id, s] of byId) if (!keep.has(id)) { if (s) forget(s); if (byId.size > 400) byId.delete(id); }
  }

  const tgt = { x: 0, z: 0 }, here = { x: 0, z: 0 }, nearFinds = [];
  function update(dt, now, focus, threats, cond) {
    if (!T) return;
    if (Math.hypot(focus.x - lastX, focus.z - lastZ) > 12) respawn(focus.x, focus.z);
    nearFinds.length = 0;
    const fs = env.finds ? env.finds() : null;
    if (fs) for (const f of fs) if (Math.abs(f.x - focus.x) < RANGE + 10 && Math.abs(f.z - focus.z) < RANGE + 10) nearFinds.push(f);
    const wet = !!cond?.rain;
    for (const s of active) {
      // the nearest person
      let near = null, nd = 1e9;
      for (const t of threats) { const d = Math.hypot(t.x - s.x, t.z - s.z); if (d < nd) { nd = d; near = t; } }
      const tx0 = T.X[s.tree], tz0 = T.Z[s.tree], ty0 = env.heightAt(tx0, tz0);
      s.stateT += dt;
      let wantPose = 0, wantDig = 0, wantFlick = 0, want = 0, turn = 6;
      if (s.state === 'ground') {
        // clock-driven wish: one of the forage spots, changing every 12 s; some 6 s slots it sits up and looks around
        const slot = Math.floor(now / 6 + h01(s.id, 21) * 6);
        const spot = s.spots[Math.floor(h01(s.id, slot >> 1, 22) * s.spots.length)];
        const alert = h01(s.id, slot, 23) < 0.22;
        tgt.x = spot.x; tgt.z = spot.z;
        pushOffTo(tgt, nearFinds, FIND_CLEAR, okGround);
        // sitting in a hunt pickup circle: hop out of it before anything else
        here.x = s.x; here.z = s.z;
        const inCircle = s.inited && nearFinds.length > 0 && pushOff(here, nearFinds, FIND_CLEAR - 0.15);
        if (inCircle) { here.x = s.x; here.z = s.z; pushOffTo(here, nearFinds, FIND_CLEAR + 0.2, okGround); tgt.x = here.x; tgt.z = here.z; }
        if (!s.inited) { s.inited = true; s.x = tgt.x; s.z = tgt.z; s.vis = wet && h01(s.id, 24) < 0.5 ? 0 : 1; s.frozen = 0; }
        const closing = near && nd > 0.01 ? (near.vx * (s.x - near.x) + near.vz * (s.z - near.z)) / nd : 0;
        if (near && (nd < DASH_R || (nd < FREEZE_R && near.speed > RUN_SPEED && closing > 1.5))) {
          s.state = 'dash'; s.stateT = 0;
          const t = nearestTree(s.x, s.z, 32, near.x, near.z);
          s.tree = t >= 0 ? t : s.home;
          s.shape = treeShape(T.Hh[s.tree], T.R[s.tree], T.T[s.tree]);
        } else if (near && nd < FREEZE_R && s.frozen < 5 && !inCircle) {
          // noticed: up on the haunches, watching, perfectly still
          s.frozen += dt; wantPose = 1; turn = 5;
          s.heading += clamp(angDiff(headingOf(near.x - s.x, near.z - s.z), s.heading), -turn * dt, turn * dt);
        } else {
          if (!near || nd > FREEZE_R + 2) s.frozen = 0;
          const dx = tgt.x - s.x, dz = tgt.z - s.z, dist = Math.hypot(dx, dz);
          if (alert && !inCircle) { wantPose = 1; wantFlick = 1; }
          else if (dist > 0.3) {
            const diff = angDiff(headingOf(dx, dz), s.heading);
            s.heading += clamp(diff, -turn * dt, turn * dt);
            want = Math.min(2.3, dist * 2 + 0.3) * Math.max(0.2, Math.cos(diff));
          } else { wantDig = 1; wantFlick = h01(s.id, slot, 25) < 0.5 ? 1 : 0; }
        }
        s.speed += (want - s.speed) * Math.min(1, dt * 8);
        const px = s.x, pz = s.z;
        s.x += Math.cos(s.heading) * s.speed * dt; s.z -= Math.sin(s.heading) * s.speed * dt;
        if (!okGround(s.x, s.z)) { s.x = px; s.z = pz; s.heading += 9 * dt; }
        s.pitch += (0 - s.pitch) * Math.min(1, dt * 10);
        s.y = env.heightAt(s.x, s.z);
      } else if (s.state === 'dash') {
        // flat out to the trunk, arriving on the side away from the player
        const dx = tx0 - s.x, dz = tz0 - s.z, dist = Math.hypot(dx, dz), stop = s.shape.trunkR + 0.12 * s.scale;
        s.heading += clamp(angDiff(headingOf(dx, dz), s.heading), -12 * dt, 12 * dt);
        s.speed += (5.6 - s.speed) * Math.min(1, dt * 10);
        const step = Math.min(s.speed * dt, Math.max(0, dist - stop));
        s.x += Math.cos(s.heading) * step; s.z -= Math.sin(s.heading) * step;
        s.y = env.heightAt(s.x, s.z);
        if (dist - stop < 0.08 || s.stateT > 9) {
          s.state = 'climb'; s.stateT = 0; s.climb = 0; s.calm = 0;
          s.theta = Math.atan2(s.z - tz0, s.x - tx0);
        }
      } else if (s.state === 'climb' || s.state === 'cling' || s.state === 'down') {
        const rad = s.shape.trunkR * 0.9; // paws on the bark: the trunk is five-sided, its flats are 0.81 of the corner radius
        const clingH = Math.min(s.shape.top - 0.3, 2.3 + 1.2 * h01(s.id, 26));
        if (near && nd < 30) { // keep the trunk between itself and the player
          const far = Math.atan2(tz0 - near.z, tx0 - near.x);
          s.theta += clamp(angDiff(far, s.theta), -4 * dt, 4 * dt);
        }
        if (s.state === 'climb') {
          s.climb = Math.min(clingH, s.climb + 3.4 * dt); s.speed = 3.4;
          if (s.climb >= clingH) { s.state = 'cling'; s.stateT = 0; }
        } else if (s.state === 'cling') {
          s.speed = 0; wantFlick = 1;
          // someone right under the tree: up into the crown and out of sight
          const hide = near && Math.hypot(near.x - tx0, near.z - tz0) < 2.6;
          if (hide) { s.climb = Math.min(s.shape.top + 0.6, s.climb + 3 * dt); s.speed = s.climb < s.shape.top + 0.6 ? 3 : 0; }
          s.calm = !near || nd > 12 ? s.calm + dt : 0;
          if (s.calm > 4 + 3 * h01(s.id, 27)) { s.state = 'down'; s.stateT = 0; }
        } else {
          s.climb -= 2.4 * dt; s.speed = 2.4;
          if (near && nd < DASH_R + 1) { s.state = 'climb'; s.stateT = 0; }
          else if (s.climb <= 0) { s.climb = 0; s.state = 'ground'; s.stateT = 0; s.frozen = 0; }
        }
        const up = s.state !== 'down';
        s.x = tx0 + Math.cos(s.theta) * rad; s.z = tz0 + Math.sin(s.theta) * rad;
        s.y = ty0 + s.climb;
        // belly to the bark: nose up going up, nose down coming down
        const inward = headingOf(tx0 - s.x, tz0 - s.z);
        s.heading = up ? inward : inward + Math.PI;
        s.pitch += ((up ? 1.45 : -1.45) - s.pitch) * Math.min(1, dt * 14);
        const inCrown = s.climb > s.shape.top - 0.05;
        s.vis += ((inCrown ? 0 : 1) - s.vis) * Math.min(1, dt * 6);
        if (s.state === 'ground') { s.pitch = 0; s.heading = inward + Math.PI; s.vis = 1; }
      }
      if (s.state === 'ground' || s.state === 'dash') s.vis += ((wet && h01(s.id, 24) < 0.5 && s.state === 'ground' ? 0 : 1) - s.vis) * Math.min(1, dt * 2);
      // gait: bounding hops on the ground, a scurry on the bark
      s.phase = (s.phase + s.speed * dt * (6.283185307179586 / 0.5)) % 6283.185307179586; // wrapped: 32-bit floats on the GPU
      const amp = clamp(s.speed / 2.2, 0, 1.4);
      s.amp += (amp - s.amp) * Math.min(1, dt * 10);
      s.hop = s.state === 'ground' || s.state === 'dash' ? Math.abs(Math.sin(s.phase * 0.5)) * 0.07 * Math.min(1, s.amp) * s.scale : 0;
      s.pose += (wantPose - s.pose) * Math.min(1, dt * 9);
      s.dig += (wantDig - s.dig) * Math.min(1, dt * 5);
      s.flick += (wantFlick - s.flick) * Math.min(1, dt * 4);
    }
  }
  return { active, update, setQuality(q) { cap = SQUIRREL_LEVELS[q] ?? SQUIRREL_LEVELS.high; lastX = 1e9; }, reset() { lastX = 1e9; for (const s of byId.values()) if (s) forget(s); }, nearestTree };
}
