// server/hunt/vertical.js: the rise, fall and air rules on their own (review N2/N3, docs/hunt/review-hunt-neon-2.md),
// and honest play with the real client controller (src/player/controller.js) on the real stadium colliders
// (src/landmarks/mackay-stadium.js), sampled at 10 Hz like the client sends, against the server's surface.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { campus } from '../ambient/sim/index.js';
import { VerticalGuard, AIR_M } from './vertical.js';
import { defaultGeometry } from './geometry.js';
import { stadiumSurface, stadiumTopAt, stadiumStands } from './stadium.js';
import { spots } from './testkit.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const C = campus();
const world = JSON.parse(readFileSync(path.join(ROOT, 'public/data/world.json'), 'utf8'));
const T = spots();
const S = stadiumSurface(world, C.heightAt);
const stands = stadiumStands(world, C.heightAt);
const groundAt = T.groundAt;
const geo = await defaultGeometry();

// local stadium frame -> world (toLocal is a rotation + translation)
function worldOf(lx, lz) {
  const o = S.toLocal(0, 0), ex = S.toLocal(1, 0), ez = S.toLocal(0, 1);
  const a = ex[0] - o[0], b = ez[0] - o[0], c = ex[1] - o[1], d = ez[1] - o[1];
  const det = a * d - b * c, rx = lx - o[0], rz = lz - o[1];
  return [(d * rx - b * rz) / det, (-c * rx + a * rz) / det];
}

/** feed [t, x, y, z] states to a guard anchored at the first -> the step results. onSurface: the first state is a
 * support the player reached legitimately (a test that starts on the stand, as if it had climbed there) */
function run(states, { onSurface = false } = {}) {
  const g = new VerticalGuard(geo);
  const [t0, x0, y0, z0] = states[0];
  if (onSurface) g.anchor(t0, null, { sup: { t: t0, y: y0, floor: geo.floorAt(x0, z0, y0) }, prev: { t: t0, x: x0, y: y0, z: z0, above: 0, supported: true } });
  else g.anchor(t0, { x: x0, y: y0, z: z0 });
  return states.slice(1).map(([t, x, y, z]) => g.step(t, { x, y, z }));
}
const any = (rs, k) => rs.some((r) => r[k]);

// the west stand's middle: local x of the field edge, the top row, a point on the turf in front
const west = stands.find((s) => s.side === 'west');
const [fx, fz] = west.at(0);
const [flx, flz] = S.toLocal(fx, fz);
const turfY = stadiumTopAt(S, ...worldOf(0, flz));

test('N2: the +2.6 m / 100 ms elevator inside the stand is a jump; the -12.8 m one-packet drop is a jump; 2.8 m over the turf is in the air', () => {
  // under the top row at turf height (inside the stand's solid), then straight up 2.6 m per state to the top row
  const st = [[0, fx, turfY, fz]];
  for (let i = 1; i <= 5; i++) st.push([i * 100, fx, Math.min(west.y, turfY + 2.6 * i), fz]);
  const up = run(st);
  assert.ok(any(up, 'foul'), `rise ${up.map((r) => r.rise.toFixed(1))}`);
  assert.equal(up[0].foul, 'inside', 'under the top row at turf height is inside the stand');
  // slower, 0.6 m per 100 ms on the spot: still more than 3 m in a second
  const slow = [[0, fx, turfY, fz]];
  for (let i = 1; i <= 10; i++) slow.push([i * 100, fx, turfY + 0.6 * i, fz]);
  assert.ok(any(run(slow), 'foul'));
  // rising beside a wall while moving fast along it (the surface does not rise): no climb is explained
  const [bx, bz] = worldOf(flx - 40, flz);
  const g0 = C.heightAt(bx, bz);
  const side = [[0, bx, g0, bz]];
  for (let i = 1; i <= 8; i++) side.push([i * 100, bx, g0 + 1.2 * i, bz + 1.7 * i]);
  assert.ok(run(side).some((r) => r.foul === 'rise'), 'a rise beside the stand while running along it');
  // on the top row, -12.8 m in one packet
  const drop = run([[0, fx, west.y, fz], [100, fx, west.y, fz + 0.5], [200, fx, west.y - 12.8, fz + 0.5]], { onSurface: true });
  assert.ok(drop[1].fallFoul, `fall ${drop[1].fall}`);
  // 2.8 m above the turf, and above a lower row of the stand
  assert.ok(turfY + 2.8 - groundAt(...worldOf(0, flz)) > AIR_M);
  const [rx, rz] = worldOf(flx - Math.sign(flx) * 6, flz); // ~6 m into the stand from its top: lower rows
  assert.ok(groundAt(rx, rz) < west.y - 2.5, `a lower row ${groundAt(rx, rz)} vs top ${west.y}`);
  const skim = run([[0, rx, groundAt(rx, rz) + 2.8, rz], [100, rx + 1, groundAt(rx, rz) + 2.8, rz]]);
  assert.ok(skim[0].above > AIR_M, '2.8 m above a lower row is in the air');
  assert.equal(skim[0].foul, 'rise', 'and higher than a jump from where it was placed');
});

test('N3: a 4 s silent hover at +15 m then a one-packet landing is a foul; dips every 1.5 s do not reset the air time', () => {
  const s = T.spots.find((x) => x.tier === 'common');
  // in the air from the anchor (a teleport landing 15 m up), no states for 4 s, then on the ground in one packet
  const hov = run([[0, s.x, s.y + 15, s.z], [4000, s.x + 20, C.heightAt(s.x + 20, s.z), s.z]]);
  assert.ok(hov[0].airFoul && hov[0].airMs >= 4000, `air ${hov[0].airMs} ms`);
  assert.ok(hov[0].above <= AIR_M, 'it landed');
  // +4 m, dipping to +2.4 m (under AIR_M) for one packet every 1.5 s
  const st = [[0, s.x, s.y + 4, s.z]];
  for (let t = 100; t <= 5000; t += 100) st.push([t, s.x, s.y + (t % 1500 === 0 ? 2.4 : 4), s.z]);
  const dips = run(st);
  const at = dips.findIndex((r) => r.airFoul || r.foul);
  assert.ok(at >= 0 && at < 25, `foul at state ${at}`);
  // >= 1 s on the surface resets it
  const rest = run([[0, s.x, s.y + 4, s.z], [1500, s.x, s.y, s.z], [2000, s.x, s.y, s.z], [2600, s.x, s.y, s.z], [2700, s.x, s.y + 4, s.z], [3700, s.x, s.y + 4, s.z]]);
  assert.equal(rest[2].airMs, 0, 'reset after 1 s on the ground');
  assert.ok(!rest.at(-1).airFoul);
});

// ---------------------------------------------------------------- honest play with the real controller
async function clientWorld() {
  const { MACKAY_STADIUM } = await import(path.join(ROOT, 'src/landmarks/mackay-stadium.js'));
  const { Collision } = await import(path.join(ROOT, 'src/engine/collision.js'));
  const { Controller } = await import(path.join(ROOT, 'src/player/controller.js'));
  const byId = new Map(world.buildings.map((b) => [b.id, b]));
  const col = new Collision();
  const ctx = {
    world, heightAt: C.heightAt, building: (id) => byId.get(id) || null, addCollider: (c) => col.add(c), palette: {}, materials: {},
    findPlace: (t) => world.places.find((p) => p.name.toLowerCase().includes(String(t).toLowerCase())) || null,
    normalAt: () => ({ x: 0, y: 1, z: 0 }), quality: 'high', isMobile: false, config: {}, events: new EventTarget(),
  };
  MACKAY_STADIUM.build(ctx);
  return { ctx, col, Controller };
}
function input({ run = false, jumpEvery = 0 } = {}) {
  let n = 0;
  return {
    bike: false, horse: false,
    move: () => ({ x: 0, y: 1, analog: 1 }), running: () => run,
    consumeJump() { n++; return jumpEvery > 0 && n % jumpEvery === 0; },
    consumeBike() { const b = this.bike; this.bike = false; return b; },
    consumeHorse() { const h = this.horse; this.horse = false; return h; },
  };
}
// drive the controller toward local direction (dx, dz) for ms at 60 fps; sample every 100 ms -> [t, x, y, z]
function drive(c, inp, dir, ms) {
  const [ax, az] = worldOf(0, 0), [bx, bz] = worldOf(dir[0], dir[1]);
  const yaw = Math.atan2(-(bz - az), bx - ax);
  const out = [[0, c.x, c.y, c.z]];
  for (let f = 1; f <= Math.round(ms / (1000 / 60)); f++) {
    c.update(1 / 60, inp, yaw);
    if (f % 6 === 0) out.push([f * (1000 / 60), c.x, c.y, c.z]);
  }
  return out;
}

test('honest: walking, running and biking up the stand aisle, jumping, hopping down the rows, falling off the stand end: no foul', async () => {
  const { ctx, col, Controller } = await clientWorld();
  const side = Math.sign(flx);
  const report = [];
  const check = (name, states, { expectTop = true, onSurface = false } = {}) => {
    const rs = run(states, { onSurface });
    const top = states.reduce((m, s) => Math.max(m, s[2]), -Infinity);
    report.push(`${name}: top ${top.toFixed(1)} m (top row ${west.y.toFixed(1)}), max rise ${Math.max(...rs.map((r) => r.rise)).toFixed(2)} m/1 s, max above ${Math.max(...rs.map((r) => r.above)).toFixed(2)} m, air ${Math.max(...rs.map((r) => r.airMs))} ms`);
    if (expectTop) assert.ok(top > west.y - 0.6, `${name} reached the top: ${report.at(-1)}`);
    for (const k of ['foul', 'airFoul']) assert.ok(!any(rs, k), `${name}: ${k} ${JSON.stringify(rs.find((r) => r[k]))}\n${report.at(-1)}`);
    return rs;
  };
  const start = () => {
    const c = new Controller(ctx, col);
    const [x, z] = worldOf(side * 6, 0); // the turf in front of the aisle at local z 0
    c.place(x, z, 0);
    return c;
  };
  // up the aisle: toward the stand (local -x for the west stand), 12 s
  for (const [name, mode, run_] of [['walk', 'walk', false], ['run', 'walk', true], ['bike', 'bike', false], ['bike sprint', 'bike', true], ['horse gallop', 'horse', true]]) {
    const c = start();
    if (mode !== 'walk') c.setMode(mode);
    check(`${name} up the aisle`, drive(c, input({ run: run_ }), [side, 0], 12000));
  }
  // running up the aisle jumping all the way
  check('run + jump up the aisle', drive(start(), input({ run: true, jumpEvery: 2 }), [side, 0], 10000));
  // jumping on the spot on the turf
  {
    const c = start();
    const inp = { ...input({ jumpEvery: 2 }), move: () => ({ x: 0, y: 0, analog: 0 }) };
    check('jumps on the spot', drive(c, inp, [side, 0], 6000), { expectTop: false });
  }
  // from the concourse: run down the rows, hopping (and on a bike)
  for (const [name, mode] of [['run + hop down the rows', 'walk'], ['bike + hop down the rows', 'bike']]) {
    const c = new Controller(ctx, col);
    const [x, z] = worldOf(flx + side * 2.5, 0);
    c.place(x, z, 0);
    c.x = x; c.z = z; // place() steps off the stand's solid at ground level: put it back on top, where the test starts
    c.y = Math.max(C.heightAt(x, z), col.topUnder(x, z, 1e9));
    if (mode === 'bike') c.setMode('bike');
    check(name, drive(c, input({ run: true, jumpEvery: 2 }), [-side, 0], 5000), { expectTop: false, onSurface: true });
  }
  // along the top row and off the end of the stand (a ~14 m fall)
  {
    const c = new Controller(ctx, col);
    const [x, z] = worldOf(flx, west.length * 0.5 - 6);
    c.place(x, z, 0);
    c.x = x; c.z = z; // place() steps off the stand's solid at ground level: put it back on top, where the test starts
    c.y = Math.max(C.heightAt(x, z), col.topUnder(x, z, 1e9));
    const st = drive(c, input({ run: true }), [0, 1], 4000);
    const rs = check('off the end of the stand', st, { expectTop: false, onSurface: true });
    assert.ok(Math.min(...st.map((s) => s[2])) < west.y - 8, 'it fell');
    assert.ok(Math.max(...rs.map((r) => r.above)) > AIR_M, 'in the air on the way down');
  }
  console.log(report.join('\n'));
});
