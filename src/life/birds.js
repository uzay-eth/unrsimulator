// Small birds on roof edges and lamp posts, a few large birds circling high by day, bats round the lamps at night.
// Pure logic (no three.js). Which perch is occupied in which two-minute slot, where the high birds circle and how the
// bats flutter are all functions of the Reno clock and of the place, so clients agree; a flock lifting off because
// somebody walked past is local to the clients that see that somebody.
import { h01, hash32, clamp, lerp, smooth, angDiff, headingOf } from './rng.js';
import { pointInRing } from './field.js';

export const BIRD_LEVELS = {
  high: { flocks: 8, singles: 8, soarers: 3, bats: 8 },
  medium: { flocks: 5, singles: 5, soarers: 2, bats: 5 },
  low: { flocks: 3, singles: 3, soarers: 1, bats: 3 },
};
const ROOF_RANGE = 125, LAMP_RANGE = 85, SLOT_S = 120;
const FLUSH_ROOF = 13, FLUSH_LAMP = 7;
const WRAP = 6283.185307179586; // 1000 turns: phases stay small enough for 32-bit floats on the GPU

export function createBirds(env, opts = {}) {
  let level = BIRD_LEVELS[opts.quality] || BIRD_LEVELS.high;
  const flocks = new Map(); // id -> flock (state survives while it stays in range)
  let active = [];
  let lastX = 1e9, lastZ = 1e9, lampSig = -1;
  const soar = [], bats = [];
  let soarVis = 0, batVis = 0;
  const out = [];

  function roofSite(b) {
    const seed = b.seed;
    if (h01(seed, 1) >= 0.55) return null;
    const fp = b.fp, edges = [];
    for (let i = 0; i < fp.length; i++) {
      const a = fp[i], c = fp[(i + 1) % fp.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L >= 5) edges.push([a, c, L]);
    }
    if (!edges.length) return null;
    const [a, c, L] = edges[Math.floor(h01(seed, 2) * edges.length)];
    const ux = (c[0] - a[0]) / L, uz = (c[1] - a[1]) / L;
    let nx = -uz, nz = ux; // inward normal: whichever side is inside the footprint
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    if (!pointInRing(fp, mx + nx * 0.4, mz + nz * 0.4)) { nx = -nx; nz = -nz; }
    const n = 3 + Math.floor(h01(seed, 3) * 5);
    const along = (0.25 + 0.5 * h01(seed, 4)) * L;
    const run = Math.min(L - 1, n * 0.5);
    return { id: seed, kind: 'roof', seed, x: a[0] + ux * along + nx * 0.14, y: b.perchY, z: a[1] + uz * along + nz * 0.14, ux, uz, nx, nz, n, gap: run / n, flushR: FLUSH_ROOF };
  }
  function lampSite(l) {
    const seed = hash32(Math.round(l.x * 2), Math.round(l.z * 2), 4242);
    if (h01(seed, 1) >= 0.24) return null;
    return { id: seed, kind: 'lamp', seed, x: l.x, y: l.y, z: l.z, ux: 1, uz: 0, nx: 0, nz: 1, n: 1, gap: 0, flushR: FLUSH_LAMP };
  }
  function makeFlock(site) {
    const birds = [];
    for (let i = 0; i < site.n; i++) {
      const bs = hash32(site.seed, i, 77), off = (i - (site.n - 1) / 2) * site.gap + (h01(bs, 1) - 0.5) * 0.12;
      const px = site.x + site.ux * off, pz = site.z + site.uz * off;
      // most face out over the edge, a few along it
      const outward = headingOf(-site.nx, -site.nz) + (h01(bs, 2) - 0.5) * 1.2 + (h01(bs, 3) < 0.2 ? 1.57 : 0);
      birds.push({
        seed: bs, px, py: site.y, pz, ph: outward, x: px, y: site.y, z: pz, heading: outward, pitch: 0, roll: 0, pose: 0, phase: h01(bs, 4) * 6.283, amp: 0,
        scale: 1.5 * (0.9 + 0.2 * h01(bs, 5)), variant: 0, vis: 0, s: 0, delay: 0, r: 8 + 5 * h01(bs, 6), th0: h01(bs, 7) * 6.283, lift: 5.5 + 2.5 * h01(bs, 8),
      });
    }
    return { ...site, birds, state: 'away', t: 0, dir: h01(site.seed, 9) < 0.5 ? 1 : -1, grow: 0 };
  }

  function reselect(fx, fz) {
    lastX = fx; lastZ = fz;
    const roofs = [], lamps = [];
    for (const b of env.buildings || []) {
      const d = Math.hypot(b.cx - fx, b.cz - fz) - b.r;
      if (d > ROOF_RANGE) continue;
      const s = roofSite(b);
      if (s) roofs.push([Math.max(0, d), s]);
    }
    for (const l of env.lamps ? env.lamps() : []) {
      const d = Math.hypot(l.x - fx, l.z - fz);
      if (d > LAMP_RANGE) continue;
      const s = lampSite(l);
      if (s) lamps.push([d, s]);
    }
    const pick = (list, cap) => list.sort((a, b) => a[0] - b[0] || a[1].id - b[1].id).slice(0, cap).map((q) => q[1]);
    const sites = [...pick(roofs, level.flocks), ...pick(lamps, level.singles)];
    const keep = new Set(sites.map((s) => s.id));
    for (const id of [...flocks.keys()]) if (!keep.has(id)) flocks.delete(id);
    active = sites.map((s) => { let f = flocks.get(s.id); if (!f) { f = makeFlock(s); f.fresh = true; flocks.set(s.id, f); } return f; });
    // bats: a share of the lamps in range (wing phase kept across reselects)
    const beat = new Map(); for (const b of bats) beat.set(b.seed, b.phase); for (const b of soar) beat.set(b.seed, b.phase);
    bats.length = 0;
    for (const l of env.lamps ? env.lamps() : []) {
      const d = Math.hypot(l.x - fx, l.z - fz);
      if (d > 75) continue;
      const seed = hash32(Math.round(l.x * 2), Math.round(l.z * 2), 9191);
      if (h01(seed, 1) < 0.45) bats.push({ d, seed, lx: l.x, ly: l.y, lz: l.z, x: l.x, y: l.y, z: l.z, heading: 0, pitch: 0, roll: 0, pose: 1, phase: beat.get(seed) || 0, amp: 1, scale: 1.1, variant: 2, vis: 0 });
    }
    bats.sort((a, b) => a.d - b.d || a.seed - b.seed);
    bats.length = Math.min(bats.length, level.bats);
    // high birds: one per 420 m cell around the place, nearest first
    soar.length = 0;
    const C = 420, ci = Math.floor(fx / C), cj = Math.floor(fz / C);
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
      const seed = hash32(i, j, 31337);
      if (h01(seed, 1) >= 0.75) continue;
      const cx = (i + 0.5) * C + (h01(seed, 2) - 0.5) * 240, cz = (j + 0.5) * C + (h01(seed, 3) - 0.5) * 240;
      soar.push({ d: Math.hypot(cx - fx, cz - fz), seed, cx, cz, p0: h01(seed, 4) * 6.283, x: cx, y: 0, z: cz, heading: 0, pitch: 0, roll: 0, pose: 1, phase: beat.get(seed) || 0, amp: 0.1, scale: 7, variant: 1, vis: 0 });
    }
    soar.sort((a, b) => a.d - b.d || a.seed - b.seed);
    soar.length = Math.min(soar.length, level.soarers);
  }

  function circle(f, b, now, o) {
    const r = b.r + f.grow, th = b.th0 + (f.dir * 7.5 * now) / b.r;
    o.x = f.x - f.nx * 3 + Math.cos(th) * r; o.z = f.z - f.nz * 3 + Math.sin(th) * r;
    o.y = f.y + b.lift + Math.sin(th * 2 + b.th0) * 0.8 + f.grow * 0.25;
  }
  const c = { x: 0, y: 0, z: 0 };

  // threats: [{x, z, speed}], cond: {night, rain, storm}
  function update(dt, now, focus, threats, cond) {
    const night = cond?.night ?? 0, rain = !!cond?.rain, storm = !!cond?.storm;
    const sig = env.lampSig ? env.lampSig() : 0;
    if (Math.hypot(focus.x - lastX, focus.z - lastZ) > 15 || sig !== lampSig) { lampSig = sig; reselect(focus.x, focus.z); }
    out.length = 0;
    const slot = Math.floor(now / SLOT_S);
    const share = night > 0.5 ? 0 : rain ? 0.3 : 0.65;
    for (const f of active) {
      const present = h01(f.seed, slot, 5) < share;
      if (f.fresh) { // first sight: already there (or not), no fly-in
        f.fresh = false; f.state = present ? 'perched' : 'away';
        for (const b of f.birds) { b.s = 0; b.vis = present ? 1 : 0; b.x = b.px; b.y = b.py; b.z = b.pz; b.heading = b.ph; b.pose = 0; }
      }
      f.t += dt;
      let near = 1e9, moving = false;
      for (const t of threats) { const d = Math.hypot(t.x - f.x, t.z - f.z); if (d < near) { near = d; moving = t.speed > 0.5; } }
      let goal = 0, visGoal = 1;
      switch (f.state) {
        case 'away':
          visGoal = 0; goal = 1;
          if (present && !storm) { f.state = 'arriving'; f.t = 0; f.grow = 0; for (const b of f.birds) { b.s = 1; b.delay = 0; } }
          break;
        case 'arriving': goal = 1; if (f.t > 4) { f.state = 'landing'; f.t = 0; for (const b of f.birds) b.delay = h01(b.seed, slot, 11) * 0.8; } break;
        case 'landing': goal = 0; if (f.birds.every((b) => b.s <= 0)) { f.state = 'perched'; f.t = 0; } break;
        case 'perched':
          goal = 0;
          if (!storm && near < f.flushR && moving) { f.state = 'flushed'; f.t = 0; for (const b of f.birds) b.delay = h01(b.seed, Math.floor(now), 12) * 0.3; }
          else if (!storm && !present) { f.state = 'leaving'; f.t = 0; for (const b of f.birds) b.delay = h01(b.seed, slot, 13) * 0.5; }
          break;
        case 'flushed':
          goal = 1;
          if (f.t > 6 && near > f.flushR + 8) { f.state = present && !storm ? 'landing' : 'leaving'; f.t = 0; for (const b of f.birds) b.delay = h01(b.seed, Math.floor(now), 14) * 0.9; }
          break;
        case 'leaving':
          goal = 1; f.grow += dt * 9;
          if (f.t > 2) visGoal = 0;
          if (f.t > 4.5) { f.state = 'away'; f.t = 0; f.grow = 0; }
          break;
      }
      for (const b of f.birds) {
        if (b.delay > 0) b.delay -= dt;
        else if (goal > b.s) b.s = Math.min(1, b.s + dt / 1.5);
        else if (goal < b.s) b.s = Math.max(0, b.s - dt / 2.3);
        b.vis += (visGoal - b.vis) * Math.min(1, dt * 2.5);
        if (b.vis < 0.02 && visGoal === 0) continue;
        const px = b.x, py = b.y, pz = b.z;
        if (b.s <= 0) {
          // perched: look about, peck now and then
          const ps = Math.floor(now / 3.5 + h01(b.seed, 15) * 3.5);
          const look = b.ph + (h01(b.seed, ps, 16) - 0.5) * 1.3;
          b.heading += clamp(angDiff(look, b.heading), -5 * dt, 5 * dt);
          const peck = h01(b.seed, Math.floor(now / 1.3), 17) < 0.25 ? -0.55 : rain ? -0.15 : 0;
          b.pitch += (peck - b.pitch) * Math.min(1, dt * 9);
          b.x = b.px; b.y = b.py; b.z = b.pz; b.roll = 0; b.amp = 0;
          b.pose += (0 - b.pose) * Math.min(1, dt * 10);
        } else {
          circle(f, b, now, c);
          const e = smooth(b.s);
          b.x = lerp(b.px, c.x, e); b.z = lerp(b.pz, c.z, e);
          b.y = lerp(b.py, c.y, e) + Math.sin(Math.PI * e) * 1.3;
          const dx = b.x - px, dy = b.y - py, dz = b.z - pz, sp = Math.hypot(dx, dz);
          if (sp > 1e-4 && dt > 0) {
            const hd = headingOf(dx, dz), turn = angDiff(hd, b.heading);
            b.heading += clamp(turn, -8 * dt, 8 * dt);
            b.roll += (clamp(-turn * 2.2, -0.7, 0.7) - b.roll) * Math.min(1, dt * 5);
            b.pitch += (clamp(Math.atan2(dy, sp), -0.6, 0.8) - b.pitch) * Math.min(1, dt * 6);
          }
          const busy = b.s < 1;
          const glide = !busy && Math.sin(now * 0.9 + (b.seed % 50)) > 0.72;
          b.amp += ((glide ? 0.12 : 1) - b.amp) * Math.min(1, dt * 6);
          b.phase = (b.phase + dt * 6.283 * (busy ? 7 : 5)) % WRAP;
          b.pose += (1 - b.pose) * Math.min(1, dt * 12);
        }
        out.push(b);
      }
    }
    // ---- high circling birds: day, dry ----
    soarVis += ((night < 0.3 && !rain && !storm ? 1 : 0) - soarVis) * Math.min(1, dt * 0.4);
    if (soarVis > 0.02) for (const s of soar) {
      const r = 28 + 26 * h01(s.seed, 5), dir = h01(s.seed, 6) < 0.5 ? 1 : -1;
      const cx = s.cx + Math.sin(now * 0.004 + s.p0) * 40, cz = s.cz + Math.cos(now * 0.0031 + s.p0) * 40;
      const th = h01(s.seed, 7) * 6.283 + (dir * 8.5 * now) / r;
      s.x = cx + Math.cos(th) * r; s.z = cz + Math.sin(th) * r;
      s.y = env.heightAt(cx, cz) + 40 + 24 * h01(s.seed, 8) + Math.sin(now * 0.05 + s.p0) * 4;
      s.heading = headingOf(-Math.sin(th) * dir, Math.cos(th) * dir);
      s.roll = 0.32 * dir;
      const burst = h01(s.seed, Math.floor(now / 11 + s.p0), 9) < 0.3 && (now / 11 + s.p0) % 1 < 0.25;
      s.amp += ((burst ? 0.85 : 0.08) - s.amp) * Math.min(1, dt * 4);
      s.phase = (s.phase + dt * 6.283 * 2.6) % WRAP; // wing beat only: the path above depends on the clock alone
      s.vis = soarVis;
      out.push(s);
    }
    // ---- bats: night, dry ----
    batVis += ((night > 0.6 && !rain && !storm ? 1 : 0) - batVis) * Math.min(1, dt * 0.6);
    if (batVis > 0.02) for (const b of bats) {
      const p1 = h01(b.seed, 2) * 6.283, p2 = h01(b.seed, 3) * 6.283, p3 = h01(b.seed, 4) * 6.283, dir = h01(b.seed, 5) < 0.5 ? 1 : -1;
      const at = (t, o) => {
        const R = 2.4 + 1.4 * Math.sin(0.7 * t + p1) + 0.8 * Math.sin(1.9 * t + p3);
        o.x = b.lx + Math.cos(dir * 1.9 * t + p2) * R; o.z = b.lz + Math.sin(dir * 1.9 * t + p2) * R;
        o.y = b.ly + 0.5 + 0.9 * Math.sin(2.7 * t + p3) + 0.35 * Math.sin(6.1 * t + p1);
      };
      at(now - 0.05, c);
      const qx = c.x, qy = c.y, qz = c.z;
      at(now, c);
      b.x = c.x; b.y = c.y; b.z = c.z;
      b.heading = headingOf(c.x - qx, c.z - qz);
      b.pitch = clamp(Math.atan2(c.y - qy, Math.hypot(c.x - qx, c.z - qz)), -0.7, 0.7);
      b.roll = 0.35 * dir;
      b.phase = (b.phase + dt * 6.283 * 11) % WRAP;
      b.vis = batVis;
      out.push(b);
    }
    return out;
  }
  return {
    update, out, flocks: () => active, soarers: soar, bats,
    setQuality(q) { level = BIRD_LEVELS[q] || BIRD_LEVELS.high; lastX = 1e9; },
    reset() { lastX = 1e9; flocks.clear(); },
  };
}
