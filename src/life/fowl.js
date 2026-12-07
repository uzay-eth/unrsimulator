// Waterfowl on the lake: ducks and geese in loose groups. Pure logic (no three.js) so it runs under node --test.
//
// Where a group WANTS to be is a closed-form function of the Reno clock and a seed made from the lake outline: a
// swimming tour through water waypoints, a landing at its own bank spot, grazing there, back into the water. Every
// client computes the same wish. Each bird then walks or swims after its own wish with a small integrator, and a
// player who runs or rides at them overrides it for a while (scatter into the water). Undisturbed birds on two
// clients therefore sit within a body length of each other; right after a scare they agree only as far as both
// clients saw the same player do the same thing.
import { h01, hash32, clamp, lerp, angDiff, headingOf } from './rng.js';
import { pushOff, pushOffTo } from './field.js';

export const FOWL_LEVELS = {
  high: { duckGroups: 5, duckSize: 7, gooseGroups: 2, gooseSize: 6 },
  medium: { duckGroups: 4, duckSize: 5, gooseGroups: 2, gooseSize: 4 },
  low: { duckGroups: 3, duckSize: 4, gooseGroups: 1, gooseSize: 4 },
};
const MAX = FOWL_LEVELS.high;
const SPEC = {
  duck: { scale: 1.3, draft: 0.13, swim: 0.7, walk: 0.55, flee: 3.6, stride: 0.26, sep: 0.7, runTrig: 10.5, rideTrig: 13, nearTrig: 2.3, spread: 1, pLand: 0.55 },
  goose: { scale: 1.12, draft: 0.245, swim: 0.8, walk: 0.7, flee: 3.2, stride: 0.38, sep: 1.0, runTrig: 8, rideTrig: 10.5, nearTrig: 1.9, spread: 1.35, pLand: 0.8 },
};
const BOULDER_BAND = 2.9;   // the landmark's riprap and boulders reach this far outside the water edge
const BANK_LIMIT = 7.5;     // nobody goes further from the water than this
const FIND_CLEAR = 3.1;     // hunt pickup reach (2.5 m) plus a body
export const RUN_SPEED = 4.6; // faster than this is running: the player walks at 3.6 m/s and runs at 7.2 (src/player/controller.js)

// the bank as the lake landmark draws it: a cobble slope from just under the surface up to the lawn
export function bankY(env, x, z) {
  const d = env.field.dist(x, z), h = env.heightAt(x, z);
  if (d > 0.5) return Math.min(h, env.waterY - 0.18);
  if (d > -2.2) {
    const t = (0.5 - d) / 2.7;
    return Math.max(h, lerp(env.waterY - 0.18, Math.max(env.waterY + 0.42, h + 0.14), t));
  }
  return h;
}

function clearOfFountains(env, x, z, r) {
  for (const f of env.fountains || []) if (Math.hypot(f.x - x, f.z - z) < f.r + r) return false;
  return true;
}
function segmentWet(env, ax, az, bx, bz, minD) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 1.5));
  for (let i = 0; i <= n; i++) {
    const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
    if (env.field.dist(x, z) < minD || !clearOfFountains(env, x, z, 1.5)) return false;
  }
  return true;
}

function candidates(env) {
  const F = env.field, [x0, z0, x1, z1] = F.bb;
  const water = [], shore = [];
  for (let x = x0; x <= x1; x += 3) for (let z = z0; z <= z1; z += 3) if (F.dist(x, z) >= 4 && clearOfFountains(env, x, z, 2.5)) water.push({ x, z });
  // bank spots: walk the outline, step out onto the lawn, keep the ones a bird can stand on and reach
  const g = { x: 0, z: 0 };
  const ring = F.ring;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 1; s < L; s += 2) {
      const ex = a[0] + ((b[0] - a[0]) * s) / L, ez = a[1] + ((b[1] - a[1]) * s) / L;
      F.grad(ex, ez, g);
      if (!g.x && !g.z) continue;
      const sx = ex - g.x * 4.6, sz = ez - g.z * 4.6, wx = ex + g.x * 5, wz = ez + g.z * 5;
      const d = F.dist(sx, sz);
      if (d > -3.6 || d < -6) continue;
      if (F.dist(wx, wz) < 2.5 || !clearOfFountains(env, wx, wz, 2)) continue;
      if (env.solid(sx, sz) || env.solid(ex - g.x * 2.5, ez - g.z * 2.5)) continue;
      if (Math.abs(env.heightAt(sx, sz) - env.waterY) > 1.5) continue;
      if (env.treeNear && env.treeNear(sx, sz, 2)) continue;
      shore.push({ x: sx, z: sz, ex: wx, ez: wz });
    }
  }
  return { water, shore };
}

function buildGroup(env, cand, kind, gi, seed, taken) {
  const sp = SPEC[kind];
  const gs = hash32(seed, gi, kind === 'duck' ? 11 : 23);
  // bank spot, apart from the other groups'
  let shore = null;
  for (let k = 0; k < 60 && cand.shore.length; k++) {
    const c = cand.shore[Math.floor(h01(gs, k, 1) * cand.shore.length)];
    if (taken.some((t) => Math.hypot(t.x - c.x, t.z - c.z) < (k < 40 ? 12 : 6))) continue;
    shore = c; break;
  }
  if (shore) taken.push(shore);
  // a tour of the open water that ends where the group lands
  let way = null;
  const end = shore ? { x: shore.ex, z: shore.ez } : null;
  for (let attempt = 0; attempt < 40 && !way && cand.water.length; attempt++) {
    const pts = [];
    let cur = cand.water[Math.floor(h01(gs, attempt, 2) * cand.water.length)];
    pts.push(cur);
    for (let k = 1; k < 5; k++) {
      let next = null;
      for (let t = 0; t < 24; t++) {
        const c = cand.water[Math.floor(h01(gs, attempt * 131 + k, 3 + t) * cand.water.length)];
        const L = Math.hypot(c.x - cur.x, c.z - cur.z);
        if (L < 10 || L > 45 || pts.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 8)) continue;
        if (!segmentWet(env, cur.x, cur.z, c.x, c.z, 1.5)) continue;
        next = c; break;
      }
      if (!next) break;
      pts.push(next); cur = next;
    }
    if (pts.length < 3) continue;
    const last = pts[pts.length - 1], back = end || pts[0];
    if (!segmentWet(env, last.x, last.z, back.x, back.z, 1.2)) continue;
    if (end && !segmentWet(env, end.x, end.z, pts[0].x, pts[0].z, 1.2)) continue;
    way = pts;
  }
  if (!way) way = [env.field.deep, env.field.deep, env.field.deep].map((p, i) => ({ x: p.x + i * 0.01, z: p.z }));
  const entry = end || way[0];
  // timeline of one cycle
  const segs = [];
  let t = 0;
  const leg = (a, b, speed, kindOf) => { const L = Math.hypot(b.x - a.x, b.z - a.z), d = Math.max(0.01, L / speed); segs.push({ t0: t, t1: t + d, a, b, kind: kindOf }); t += d; };
  const rest = (p, d, kindOf) => { segs.push({ t0: t, t1: t + d, a: p, b: p, kind: kindOf }); t += d; };
  for (let i = 0; i < way.length; i++) {
    rest(way[i], 12 + 26 * h01(gs, i, 40), 'drift');
    leg(way[i], i + 1 < way.length ? way[i + 1] : entry, 0.3, 'swim');
  }
  rest(entry, 5, 'drift');
  if (shore) {
    leg(entry, shore, 0.42, 'land');
    rest(shore, 100 + 80 * h01(gs, 5, 41), 'graze');
    leg(shore, entry, 0.42, 'land');
  }
  leg(entry, way[0], 0.3, 'swim');
  const size = kind === 'duck' ? MAX.duckSize : MAX.gooseSize;
  const members = [];
  for (let i = 0; i < size; i++) {
    const ms = hash32(gs, i, 99);
    members.push({
      kind, group: null, rank: i, seed: ms, scale: sp.scale * (0.92 + 0.16 * h01(ms, 1)), variant: kind === 'duck' ? (h01(ms, 2) < 0.55 ? 0 : 1) : 2,
      x: 0, y: 0, z: 0, heading: h01(ms, 3) * 6.283, speed: 0, swim: true, idle: false, phase: h01(ms, 4) * 6.283, amp: 0,
      flap: 0, dip: 0, sleep: 0, wake: 0, panic: 0, panicDelay: -1, fearX: 0, fearZ: 0, skitter: 0, tx: 0, tz: 0, inited: false,
    });
  }
  const G = { kind, index: gi, seed: gs, spec: sp, shore, entry, way, segs, T: t, phase: h01(gs, 6) * t, members, spookUntil: -1e9, refuge: null, refugeAt: -1e9, asleep: false };
  for (const m of members) m.group = G;
  return G;
}

const _t = { x: 0, z: 0, dx: 1, dz: 0, moving: false, mode: 'water' };
// where the group's centre wants to be at clock time `now` (seconds)
export function groupWish(G, now, out = _t) {
  const ph = now + G.phase, n = Math.floor(ph / G.T), u = ph - n * G.T;
  const lands = !!G.shore && h01(G.seed, n, 77) < G.spec.pLand;
  let s = G.segs[G.segs.length - 1];
  for (const q of G.segs) if (u < q.t1) { s = q; break; }
  if (!lands && (s.kind === 'land' || s.kind === 'graze')) { out.x = G.entry.x; out.z = G.entry.z; out.dx = 1; out.dz = 0; out.moving = false; out.mode = 'water'; return out; }
  const f = s.t1 > s.t0 ? clamp((u - s.t0) / (s.t1 - s.t0), 0, 1) : 0;
  out.x = lerp(s.a.x, s.b.x, f); out.z = lerp(s.a.z, s.b.z, f);
  const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z);
  out.moving = L > 0.5;
  if (out.moving) { out.dx = (s.b.x - s.a.x) / L; out.dz = (s.b.z - s.a.z) / L; }
  out.mode = s.kind === 'graze' ? 'ashore' : s.kind === 'land' ? 'landing' : 'water';
  return out;
}

export function createFowl(env, opts = {}) {
  const F = env.field;
  const seed = opts.seed ?? hash32(Math.round(F.centre.x * 10), Math.round(F.centre.z * 10), F.ring.length);
  const cand = candidates(env);
  const taken = [];
  const groups = [];
  for (let i = 0; i < MAX.duckGroups; i++) groups.push(buildGroup(env, cand, 'duck', i, seed, taken));
  for (let i = 0; i < MAX.gooseGroups; i++) groups.push(buildGroup(env, cand, 'goose', i, seed, taken));
  let level = FOWL_LEVELS[opts.quality] || FOWL_LEVELS.high;
  const active = []; // members drawn and simulated at this quality
  function setQuality(q) {
    level = FOWL_LEVELS[q] || FOWL_LEVELS.high;
    active.length = 0;
    for (const G of groups) {
      const on = G.index < (G.kind === 'duck' ? level.duckGroups : level.gooseGroups);
      const size = G.kind === 'duck' ? level.duckSize : level.gooseSize;
      G.active = on ? Math.min(size, G.members.length) : 0;
      for (let i = 0; i < G.active; i++) active.push(G.members[i]);
    }
  }
  setQuality(opts.quality);

  const g2 = { x: 0, z: 0 }, w = { x: 0, z: 0, dx: 1, dz: 0, moving: false, mode: 'water' };
  // finds may be a one-shot iterator (Map.values()): take the few near the lake once per update
  const nearFinds = [];
  function loadFinds() {
    nearFinds.length = 0;
    const fs = env.finds ? env.finds() : null;
    if (fs) for (const f of fs) if (F.dist(f.x, f.z) > -BANK_LIMIT - FIND_CLEAR - 1) nearFinds.push(f);
  }
  // a place on the bank a bird can stand: beyond the boulders, inside the bank limit, not in a wall
  const standable = (x, z) => { const d = F.dist(x, z); return d < -BOULDER_BAND && d > -BANK_LIMIT + 0.6 && !env.solid(x, z); };
  const pushOffFinds = (p) => pushOffTo(p, nearFinds, FIND_CLEAR, standable);
  const here = { x: 0, z: 0 };
  const tgt = { x: 0, z: 0 };
  function memberWish(m, G, c, now, sleeping, spooked) {
    const sz = G.spec.spread, i = m.rank;
    if (sleeping && G.shore) {
      const r = 0.5 * Math.sqrt(i + 0.4) * sz * 1.25, a = i * 2.4 + (G.seed % 7);
      tgt.x = G.shore.x + Math.cos(a) * r; tgt.z = G.shore.z + Math.sin(a) * r;
      pushOffFinds(tgt);
      return 'sleep';
    }
    if (!spooked && c.mode === 'ashore') {
      const slot = Math.floor((now + i * 7.3) / 22);
      for (let k = 0; k < 3; k++) {
        const a = h01(m.seed, slot, 5 + k) * 6.283, r = (0.6 + 2.4 * h01(m.seed, slot, 8 + k)) * sz;
        tgt.x = G.shore.x + Math.cos(a) * r; tgt.z = G.shore.z + Math.sin(a) * r;
        const d = F.dist(tgt.x, tgt.z);
        if (d < -BOULDER_BAND && d > -BANK_LIMIT + 0.5 && !env.solid(tgt.x, tgt.z)) { pushOffFinds(tgt); return 'ashore'; }
      }
      tgt.x = G.shore.x + Math.cos(i * 2.4) * 0.5; tgt.z = G.shore.z + Math.sin(i * 2.4) * 0.5;
      pushOffFinds(tgt);
      return 'ashore';
    }
    if (!spooked && c.mode === 'landing') { // a loose file up or down the bank
      tgt.x = c.x - c.dx * 0.5 * i * sz + c.dz * ((i % 2) - 0.5) * 0.7; tgt.z = c.z - c.dz * 0.5 * i * sz - c.dx * ((i % 2) - 0.5) * 0.7;
      const d = F.dist(tgt.x, tgt.z);
      if (d < 0.4 && d > -BOULDER_BAND) { tgt.x = c.x; tgt.z = c.z; } // do not loiter in the boulders
      if (F.dist(tgt.x, tgt.z) < 0) pushOffFinds(tgt);
      return 'landing';
    }
    // on the water: a trailing line while travelling, a loose raft while drifting
    for (let k = 0; k < 3; k++) {
      const shrink = k === 0 ? 1 : k === 1 ? 0.45 : 0;
      if (c.moving && !spooked) {
        const lat = ((i % 2) - 0.5) * (0.5 + 0.5 * h01(m.seed, 12)) * sz;
        tgt.x = c.x + (-c.dx * 0.8 * i * sz + c.dz * lat) * shrink; tgt.z = c.z + (-c.dz * 0.8 * i * sz - c.dx * lat) * shrink;
      } else {
        const r = (0.9 + 2.4 * h01(m.seed, 13)) * sz * shrink, a = h01(m.seed, 14) * 6.283 + now * (0.02 + 0.03 * h01(m.seed, 15)) * (m.seed & 1 ? 1 : -1);
        tgt.x = c.x + Math.cos(a) * r; tgt.z = c.z + Math.sin(a) * r;
      }
      if (F.dist(tgt.x, tgt.z) > 0.9 && clearOfFountains(env, tgt.x, tgt.z, 0.8)) break;
    }
    return 'water';
  }
  function pickRefuge(G, threats) {
    let best = F.deep, bs = -1;
    for (const p of [...G.way, F.deep]) {
      let near = 1e9;
      for (const t of threats) near = Math.min(near, Math.hypot(t.x - p.x, t.z - p.z));
      const s = Math.min(near, 40) + F.dist(p.x, p.z) * 0.5;
      if (s > bs) { bs = s; best = p; }
    }
    return best;
  }
  function startle(m, t, now) {
    if (m.panic > 0) return;
    m.panic = 3.5 + 2.5 * h01(m.seed, Math.floor(now), 31);
    m.fearX = t.x; m.fearZ = t.z; m.skitter = 0; m.idle = false;
    const G = m.group;
    G.spookUntil = Math.max(G.spookUntil, now + 18);
    for (let i = 0; i < G.active; i++) {
      const o = G.members[i];
      if (o === m || o.panic > 0 || o.panicDelay >= 0) continue;
      if (Math.hypot(o.x - m.x, o.z - m.z) < 8) { o.panicDelay = 0.05 + 0.4 * h01(o.seed, Math.floor(now), 32); o.fearX = t.x; o.fearZ = t.z; }
    }
  }

  // threats: [{x, z, vx, vz, speed, ride}], cond: {night 0..1}
  function update(dt, now, threats, cond) {
    const night = cond?.night ?? 0;
    loadFinds();
    for (const G of groups) {
      if (!G.active) continue;
      if (night > 0.6) G.asleep = true; else if (night < 0.4) G.asleep = false;
      const sp = G.spec;
      groupWish(G, now, w);
      // a player standing where the group would land keeps it on the water
      let spooked = now < G.spookUntil;
      const home = G.asleep || w.mode === 'ashore' || w.mode === 'landing' ? G.shore : null;
      if (home) for (const t of threats) if (Math.hypot(t.x - home.x, t.z - home.z) < 9 && (spooked || t.speed > RUN_SPEED)) { G.spookUntil = Math.max(G.spookUntil, now + 8); spooked = true; }
      if (spooked && (!G.refuge || now - G.refugeAt > 2)) { G.refuge = pickRefuge(G, threats); G.refugeAt = now; }
      if (spooked) { w.x = G.refuge.x; w.z = G.refuge.z; w.moving = false; w.mode = 'water'; }
      for (let i = 0; i < G.active; i++) {
        const m = G.members[i];
        const mode = memberWish(m, G, w, now, G.asleep && !spooked, spooked);
        m.tx = tgt.x; m.tz = tgt.z;
        if (!m.inited) { // first frame, or back in range: appear where the clock says
          m.inited = true; m.x = tgt.x; m.z = tgt.z; m.speed = 0; m.panic = 0; m.panicDelay = -1;
          m.sleep = mode === 'sleep' ? 1 : 0; m.idle = true; m.wake = 0;
        }
        // ---- fright ----
        for (const t of threats) {
          const dx = m.x - t.x, dz = m.z - t.z, d = Math.hypot(dx, dz);
          if (d > 16) continue;
          const closing = d > 1e-3 ? (t.vx * dx + t.vz * dz) / d : 0;
          const fast = t.speed > RUN_SPEED || (t.ride && t.speed > 2.2);
          if (d < sp.nearTrig || (fast && closing > 1.5 && d < (t.ride ? sp.rideTrig : sp.runTrig))) { startle(m, t, now); break; }
          if (d < 4.5 && m.panic <= 0 && !m.swim) { // a walker close by: step aside, no drama
            m.tx += (dx / (d || 1)) * (4.5 - d) * 1.6; m.tz += (dz / (d || 1)) * (4.5 - d) * 1.6;
            if (F.dist(m.tx, m.tz) < -BANK_LIMIT + 1) { m.tx = m.x; m.tz = m.z; }
          }
        }
        if (m.panicDelay >= 0) { m.panicDelay -= dt; if (m.panicDelay < 0) { m.panicDelay = -1; startle(m, { x: m.fearX, z: m.fearZ }, now); } }
        const d0 = F.dist(m.x, m.z);
        let wantFlap = 0, wantDip = 0, wantSleep = 0;
        if (m.panic > 0) {
          m.panic -= dt;
          let ax = m.x - m.fearX, az = m.z - m.fearZ;
          const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
          F.grad(m.x, m.z, g2);
          let dirx, dirz, v;
          if (!m.swim) { dirx = g2.x * 1.7 + ax * 0.5; dirz = g2.z * 1.7 + az * 0.5; v = sp.flee; wantFlap = 1; }
          else {
            m.skitter += dt;
            const shoreBias = d0 < 3 ? 1.2 : 0.25;
            dirx = ax + g2.x * shoreBias; dirz = az + g2.z * shoreBias;
            v = m.skitter < 1.5 ? sp.flee : Math.max(1.1, sp.flee - (m.skitter - 1.5) * 1.6);
            wantFlap = m.skitter < 1.7 ? 1 : 0;
          }
          const dl = Math.hypot(dirx, dirz) || 1;
          const hd = headingOf(dirx / dl, dirz / dl);
          m.heading += clamp(angDiff(hd, m.heading), -9 * dt, 9 * dt);
          m.speed += (v - m.speed) * Math.min(1, dt * 6);
          m.idle = false;
        } else {
          if (!m.swim && nearFinds.length) { // standing in a pickup circle: walk out of it first
            here.x = m.x; here.z = m.z;
            if (pushOff(here, nearFinds, FIND_CLEAR - 0.15)) { here.x = m.x; here.z = m.z; pushOffTo(here, nearFinds, FIND_CLEAR + 0.2, standable); m.tx = here.x; m.tz = here.z; m.idle = false; }
          }
          const dx = m.tx - m.x, dz = m.tz - m.z, dist = Math.hypot(dx, dz);
          if (m.idle ? dist > 0.8 : dist < 0.25) m.idle = !m.idle;
          const vmax = (m.swim ? sp.swim : sp.walk) * (dist > 6 ? 2.2 : 1);
          let want = 0;
          if (!m.idle) {
            const diff = angDiff(headingOf(dx, dz), m.heading);
            m.heading += clamp(diff, -3.2 * dt, 3.2 * dt);
            want = Math.min(vmax, dist * 1.1 + 0.1) * Math.max(0.12, Math.cos(diff));
          } else if (mode === 'sleep') {
            wantSleep = 1;
          } else if (m.swim) {
            const slot = Math.floor(now / 9 + h01(m.seed, 16) * 9);
            m.heading += clamp(angDiff(h01(m.seed, slot, 17) * 6.283, m.heading), -0.5 * dt, 0.5 * dt);
            if (h01(m.seed, Math.floor(now / 6 + h01(m.seed, 18) * 6), 19) < 0.24) wantDip = 1; // dabbling
          } else if (h01(m.seed, Math.floor(now / 5 + h01(m.seed, 20) * 5), 21) < 0.6) wantDip = 1; // grazing
          m.speed += (want - m.speed) * Math.min(1, dt * 3);
        }
        // ---- move, and stay inside the outline ----
        const px = m.x, pz = m.z;
        m.x += Math.cos(m.heading) * m.speed * dt; m.z -= Math.sin(m.heading) * m.speed * dt;
        let d1 = F.dist(m.x, m.z);
        const wishWet = F.dist(m.tx, m.tz) > 0 || m.panic > 0;
        const floor = wishWet && d0 > 0.3 ? 0.3 : -BANK_LIMIT; // swimmers bound for water do not climb out; nobody leaves the bank
        if (d1 < floor) {
          F.grad(m.x, m.z, g2);
          m.x += g2.x * (floor - d1); m.z += g2.z * (floor - d1);
          d1 = F.dist(m.x, m.z);
          if (d1 < floor - 0.5) { m.x = px; m.z = pz; d1 = d0; }
        }
        if (d1 < 0 && env.solid(m.x, m.z)) { m.x = px; m.z = pz; m.heading += 1.2 * dt * 8; }
        // personal space
        for (let k = 0; k < G.active; k++) {
          const o = G.members[k];
          if (o === m) continue;
          const ex = m.x - o.x, ez = m.z - o.z, e = Math.hypot(ex, ez);
          if (e < sp.sep && e > 1e-4) { const push = (sp.sep - e) * 0.5; m.x += (ex / e) * push; m.z += (ez / e) * push; }
        }
        for (const f of env.fountains || []) { // slide round the fountain spray, never through it
          const ex = m.x - f.x, ez = m.z - f.z, e = Math.hypot(ex, ez), keep = f.r + 0.3;
          if (e < keep && e > 1e-4) { m.x = f.x + (ex / e) * keep; m.z = f.z + (ez / e) * keep; }
        }
        // ---- pose ----
        const gy = bankY(env, m.x, m.z);
        m.swim = gy < env.waterY - 0.06;
        const bob = Math.sin(now * 1.7 + (m.seed % 100)) * 0.012;
        m.y = m.swim ? env.waterY - sp.draft * m.scale + bob : gy;
        m.phase = (m.phase + (m.speed * dt * 6.283185307179586) / (sp.stride * 2)) % 6283.185307179586; // wrapped: 32-bit floats on the GPU
        const amp = m.swim ? 0 : clamp(m.speed / 0.45, 0, 1.3);
        m.amp += (amp - m.amp) * Math.min(1, dt * 8);
        m.flap += (wantFlap - m.flap) * Math.min(1, dt * 7);
        m.dip += (wantDip - m.dip) * Math.min(1, dt * 3);
        m.sleep += ((m.speed < 0.05 ? wantSleep : 0) - m.sleep) * Math.min(1, dt * 1.2);
        // the wake: grows with speed, wide and splashy while skittering away
        const wake = m.swim && F.dist(m.x, m.z) > 0.6 ? clamp((m.speed - 0.12) / 0.5, 0, 1) * (0.8 + 0.9 * m.flap + Math.max(0, m.speed - 0.8) * 0.5) : 0;
        m.wake += (wake - m.wake) * Math.min(1, dt * 3);
      }
    }
  }
  // forget positions (used when the lake comes back into range after a long absence)
  function reset() { for (const G of groups) { G.spookUntil = -1e9; G.refuge = null; G.refugeAt = -1e9; for (const m of G.members) m.inited = false; } }
  return { groups, active, update, setQuality, reset, get level() { return level; } };
}
