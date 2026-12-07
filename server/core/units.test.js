import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAME_ADJECTIVES, NAME_ANIMALS, NEAR_MAX, NEAR_RADIUS, MAX_SPEED, SPEED_SLACK, TELEPORT_COOLDOWN_MS, validState, footState, encodeSnapshot, decodeSnapshot } from '../../shared/protocol.js';
import { isStudentPoolName, studentNameGender, STUDENT_FIRST_WOMEN, STUDENT_FIRST_MEN, STUDENT_LAST_NAMES } from '../../shared/student-names.js';
import { checkBind, loadConfig } from './config.js';
import { Bucket } from './ratelimit.js';
import { Names, validName } from './names.js';
import { createMover, applyState, requestTeleport, H_BUDGET_MAX, TP_RADIUS, TP_WINDOW_MS, SPAWN_MAX_Y } from './movement.js';
import { SpatialGrid, selectInterest } from './interest.js';

test('config: defaults match docs/PROTOCOL.md', () => {
  const prevExtra = process.env.EXTRA_SAFE_HOSTS;
  delete process.env.EXTRA_SAFE_HOSTS;
  try {
    const c = loadConfig({});
    assert.equal(c.host, '127.0.0.1'); assert.equal(c.port, 8510);
    assert.deepEqual(c.allowedOrigins, ['http://127.0.0.1:5173', 'http://127.0.0.1:4173']);
    assert.equal(c.maxConnections, 400); assert.equal(c.maxPerIp, 120);
    assert.equal(c.connectRate, 5); assert.equal(c.connectBurst, 150);
    assert.equal(c.chatEnabled, false); assert.equal(c.pmEnabled, false); assert.equal(c.adminToken, null);
    assert.deepEqual(c.extraSafeHosts, []);
    assert.match(c.dataDir, /server\/data$/);
    assert.equal(loadConfig({ CHAT_ENABLED: '1', PM_ENABLED: 'true' }).chatEnabled, true);
    assert.deepEqual(loadConfig({ EXTRA_SAFE_HOSTS: '198.51.100.24, 203.0.113.5 ' }).extraSafeHosts, ['198.51.100.24', '203.0.113.5']);
    assert.throws(() => loadConfig({ PORT: 'abc' }));
    // Literal env objects inherit ambient process.env.EXTRA_SAFE_HOSTS unless explicitly overridden
    process.env.EXTRA_SAFE_HOSTS = '198.51.100.24';
    assert.deepEqual(loadConfig({ HOST: '198.51.100.24' }).extraSafeHosts, ['198.51.100.24']);
    assert.deepEqual(loadConfig({ EXTRA_SAFE_HOSTS: '' }).extraSafeHosts, []);
  } finally {
    if (prevExtra === undefined) delete process.env.EXTRA_SAFE_HOSTS;
    else process.env.EXTRA_SAFE_HOSTS = prevExtra;
  }
});

test('config: bind only to loopback / EXTRA_SAFE_HOSTS, ports above 8500, never 8477', () => {
  assert.doesNotThrow(() => checkBind('127.0.0.1', 8510));
  assert.throws(() => checkBind('198.51.100.24', 8511), /refusing/);
  assert.doesNotThrow(() => checkBind('198.51.100.24', 8511, false, ['198.51.100.24']));
  for (const wildcard of ['0.0.0.0', '0', '0.0', '0.0.0.00', '0x0', '::', '::0', '0000::', '::0.0.0.0', '::ffff:0.0.0.0', '0:0:0:0:0:0:0:0', '*', '']) {
    assert.throws(() => checkBind(wildcard, 8510), /refusing/, `default refuse ${JSON.stringify(wildcard)}`);
    assert.throws(() => checkBind(wildcard, 8510, false, [wildcard]), /refusing/, `EXTRA_SAFE_HOSTS refuse ${JSON.stringify(wildcard)}`);
  }
  assert.throws(() => checkBind('192.168.1.5', 8510), /refusing/);
  assert.throws(() => checkBind('127.0.0.1', 8477), /reserved/);
  assert.throws(() => checkBind('127.0.0.1', 8080), /above 8500/);
  assert.doesNotThrow(() => checkBind('0.0.0.0', 8510, true)); // explicit ALLOW_PUBLIC_BIND=1 only
});

test('rate limit: token bucket refills at its rate and caps at burst', () => {
  const b = new Bucket(1, 3, 0);
  assert.ok(b.take(0) && b.take(0) && b.take(0));
  assert.equal(b.take(0), false);
  assert.equal(b.take(500), false);
  assert.equal(b.take(1000), true);
  assert.equal(b.take(1000), false);
  b.take(100000); // long idle: never more than the burst
  assert.ok(b.take(100000) && b.take(100000));
  assert.equal(b.take(100000), false);
});

test('names: realistic First Last student pool, gender-matched, unique among online, never HTML', () => {
  const n = new Names();
  const seen = new Set();
  for (let i = 0; i < 3000; i++) {
    const wantG = i % 2 === 0 ? 'f' : 'm';
    const name = n.generate(0, wantG);
    assert.match(name, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.ok(isStudentPoolName(name), name);
    assert.equal(studentNameGender(name), wantG, `expected gender ${wantG} for ${name}`);
    assert.ok(!seen.has(name), 'duplicate ' + name);
    assert.ok(!/[<>&"'`]/.test(name));
    seen.add(name); n.claim(name);
  }
  for (const w of [...STUDENT_FIRST_WOMEN, ...STUDENT_FIRST_MEN, ...STUDENT_LAST_NAMES, ...NAME_ADJECTIVES, ...NAME_ANIMALS]) {
    assert.ok(!/wolf|alphie|pack/i.test(w), w);
  }
});

test('names: resume token keeps the name for the TTL, once', () => {
  const n = new Names({ ttlMs: 1000 });
  const name = n.generate(0); n.claim(name);
  n.hold(name, 'tok', 0);
  assert.equal(n.free(name, 10), false, 'held name is not handed to someone else');
  assert.equal(n.resume('nope', 10), null);
  assert.equal(n.resume('tok', 10), name);
  assert.equal(n.resume('tok', 10), null, 'a token works once');
  n.hold(name, 'tok2', 0);
  assert.equal(n.resume('tok2', 1001), null, 'expired');
  assert.equal(n.free(name, 1001), true);
});

const st = (x, z, y = 0) => ({ x, y, z, heading: 0, speed: 3, state: 4 });

test('movement: first state accepted anywhere, then speed is clamped', () => {
  const mv = createMover();
  let r = applyState(mv, st(100, 100), 0);
  assert.deepEqual([r.x, r.z, r.corrected], [100, 100, false]);
  // normal bike speed at 10 Hz: never corrected
  let x = 100, t = 0;
  for (let i = 0; i < 100; i++) { t += 100; x += 1.7; r = applyState(mv, st(x, 100), t); assert.equal(r.corrected, false, `step ${i}`); }
  // forged jump of 500 m: clamped to the budget
  t += 100;
  r = applyState(mv, st(x + 500, 100), t);
  assert.equal(r.corrected, true);
  assert.ok(r.x - x <= H_BUDGET_MAX + 1e-9, `moved ${r.x - x}`);
  assert.ok(r.excess > 400);
});

test('movement: a fast sender cannot exceed MAX_SPEED on average', () => {
  const mv = createMover();
  applyState(mv, st(0, 0), 0);
  let t = 0, claimed = 0, r;
  for (let i = 0; i < 300; i++) { t += 33; claimed += 5; r = applyState(mv, st(claimed, 0), t); } // 30 msg/s, 150 m/s claimed
  const avg = r.x / (t / 1000);
  assert.ok(avg <= MAX_SPEED + H_BUDGET_MAX / (t / 1000) + 1e-6, `avg ${avg}`);
});

test('movement: bunched packets after a 1 s stall pass without correction', () => {
  const mv = createMover();
  applyState(mv, st(0, 0), 0);
  let x = 0, t = 0;
  for (let i = 0; i < 10; i++) { t += 100; x += 1.7; applyState(mv, st(x, 0), t); }
  t += 1000; // stall, then 10 messages arrive at once (17 m/s)
  for (let i = 0; i < 10; i++) { x += 1.7; const r = applyState(mv, st(x, 0), t); assert.equal(r.corrected, false, `bunched ${i}`); }
});

test('movement: vertical speed is clamped too', () => {
  const mv = createMover();
  applyState(mv, st(0, 0, 10), 0);
  const r = applyState(mv, st(0, 0, 250), 100);
  assert.equal(r.corrected, true);
  assert.ok(r.y < 50);
});

test('first state and teleport landing: y above SPAWN_MAX_Y is clamped and corrected', () => {
  assert.equal(SPAWN_MAX_Y, 200);
  const mv = createMover();
  let r = applyState(mv, st(0, 0, 300), 0); // first state of a session at WORLD.maxY
  assert.equal(r.y, SPAWN_MAX_Y); assert.equal(r.corrected, true);
  const mv2 = createMover();
  r = applyState(mv2, st(0, 0, 120), 0); // the highest terrain is ~120.6 m: accepted as sent
  assert.equal(r.y, 120); assert.equal(r.corrected, false);
  assert.equal(requestTeleport(mv2, [800, -900], 1000), 'ok');
  r = applyState(mv2, st(800, -900, 299), 1100);
  assert.equal(r.teleported, true); assert.equal(r.y, SPAWN_MAX_Y); assert.equal(r.corrected, true);
  // a normal landing keeps its y (low to high ground is fine)
  assert.equal(requestTeleport(mv2, [0, 0], 1100 + TELEPORT_COOLDOWN_MS), 'ok');
  r = applyState(mv2, st(0, 0, -5), 1100 + TELEPORT_COOLDOWN_MS + 10);
  assert.equal(r.teleported, true); assert.equal(r.y, -5); assert.equal(r.corrected, false);
});

test('teleport: explicit intent allows one jump near the target, with cooldown and expiry', () => {
  const mv = createMover();
  applyState(mv, st(0, 0), 0);
  assert.equal(requestTeleport(mv, [800, -900], 1000), 'ok');
  assert.equal(requestTeleport(mv, [10, 10], 1000 + TELEPORT_COOLDOWN_MS - 1), 'cooldown');
  // a stale state still in flight is treated normally
  let r = applyState(mv, st(1, 0), 1050);
  assert.equal(r.corrected, false);
  // the jump lands within TP_RADIUS of the target
  r = applyState(mv, st(800 + TP_RADIUS - 1, -900), 1100);
  assert.equal(r.teleported, true); assert.equal(r.corrected, false); assert.equal(r.x, 800 + TP_RADIUS - 1);
  // the intent is used up: a second jump is clamped
  r = applyState(mv, st(0, 0), 1200);
  assert.equal(r.corrected, true);
  // a jump to somewhere else than announced is clamped
  assert.equal(requestTeleport(mv, [500, 500], 1000 + TELEPORT_COOLDOWN_MS), 'ok');
  r = applyState(mv, st(-500, -500), 3100);
  assert.equal(r.corrected, true);
  // expiry
  const mv2 = createMover(); applyState(mv2, st(0, 0), 0);
  requestTeleport(mv2, [700, 700], 0);
  r = applyState(mv2, st(700, 700), TP_WINDOW_MS + 1);
  assert.equal(r.corrected, true);
  // invalid targets
  for (const bad of [null, [1], [NaN, 0], [0, 1e9], ['1', 2], [1, 2, 3]]) assert.equal(requestTeleport(createMover(), bad, 0), 'invalid');
});

test('footState: an old client riding a bike or a horse is relayed on foot, other bits kept', () => {
  assert.equal(footState(0x04, 3), 0x04);                // walk, grounded
  assert.equal(footState(0x04 | 1, 7), 0x04 | 1);        // run stays
  assert.equal(footState(0x04 | 2, 12), 0x04 | 1);       // bike, fast: a runner, still grounded
  assert.equal(footState(0x04 | 3, 2), 0x04);            // horse, slow: a walker
  assert.equal(footState(0x08 | 3, 9), 0x08 | 1);        // emoting bit kept
  for (let s = 0; s < 16; s++) for (const sp of [0, 5, 13]) assert.ok((footState(s, sp) & 3) < 2, `state ${s} speed ${sp}`);
  // the snapshot every client receives carries the on-foot state, whatever the entry holds
  const snap = decodeSnapshot(encodeSnapshot([{ id: 1, x: 1, y: 0, z: 1, heading: 0, speed: 12, state: 0x04 | 2 }, { id: 2, x: 2, y: 0, z: 2, heading: 0, speed: 2, state: 0x04 | 3 }], 5));
  assert.deepEqual(snap.entries.map((e) => e.mode), ['run', 'walk']);
  assert.deepEqual(snap.entries.map((e) => e.grounded), [true, true]);
});

test('validState: schema and ranges', () => {
  assert.ok(validState({ p: [0, 0, 0, 1, 3, 4] }));
  assert.ok(validState({ p: [0, 0, 0, 1, 12, 3 | 4] }), 'horse (mode 3, Part E)');
  for (const p of [[0, 0, 0, 1, 3], [0, 0, 0, 1, 3, 0x14], [1e6, 0, 0, 0, 0, 0], [0, 0, 0, 0, 99, 0],
    [0, 0, 0, NaN, 0, 0], ['0', 0, 0, 0, 0, 0], [0, 0, 0, 0, -1, 0], [0, 0, 0, 0, 0, 1.5], [0, 400, 0, 0, 0, 0]]) {
    assert.equal(validState({ p }), null, JSON.stringify(p));
  }
  assert.equal(validState({ p: 'x' }), null);
  assert.equal(validState(null), null);
});

test('interest: nearest NEAR_MAX within NEAR_RADIUS every tick, everyone else on far ticks', () => {
  const grid = new SpatialGrid();
  const mk = (id, x, z) => ({ id, pos: { x, z }, ready: true });
  const self = mk(0, 0, 0);
  const all = [self];
  for (let i = 1; i <= 80; i++) all.push(mk(i, i, 0));                 // 80 within 80 m
  for (let i = 0; i < 20; i++) all.push(mk(100 + i, 600 + i, 600));     // 20 far away
  for (const a of all) grid.insert(a);
  const near = selectInterest(self, grid, all, false);
  assert.equal(near.length, NEAR_MAX);
  assert.deepEqual(near.map((e) => e.id).sort((a, b) => a - b), Array.from({ length: NEAR_MAX }, (_, i) => i + 1), 'the nearest ones');
  assert.ok(!near.includes(self));
  const far = selectInterest(self, grid, all, true);
  assert.equal(far.length, 100);
  assert.equal(new Set(far.map((e) => e.id)).size, 100, 'no duplicates');
  // radius boundary
  const g2 = new SpatialGrid();
  const a = mk(1, 0, 0), b = mk(2, NEAR_RADIUS - 0.1, 0), c = mk(3, NEAR_RADIUS + 0.1, 0);
  for (const x of [a, b, c]) g2.insert(x);
  assert.deepEqual(selectInterest(a, g2, [a, b, c], false).map((e) => e.id), [2]);
  // negative coordinates and cell edges
  const g3 = new SpatialGrid();
  const p = mk(1, -1, -1), q = mk(2, 1, 1), r = mk(3, -149, 0);
  for (const x of [p, q, r]) g3.insert(x);
  assert.deepEqual(selectInterest(q, g3, [p, q, r], false).map((e) => e.id).sort(), [1]);
  assert.deepEqual(selectInterest(p, g3, [p, q, r], false).map((e) => e.id).sort(), [2, 3]);
  // no position yet: only far
  const lone = { id: 9, pos: { x: 0, z: 0 }, ready: false };
  assert.equal(selectInterest(lone, grid, all, false).length, 0);
  assert.equal(selectInterest(lone, grid, all, true).length, all.length);
});

test('names: validName accepts only list names; an account online twice keeps its name until both leave', () => {
  assert.ok(validName('Calm Otter 42'));
  for (const bad of ['Calm Otter 9', 'Calm Otter 100', 'Evil Otter 42', 'Calm Wolf 42', '<b>Calm</b> Otter 42', 'Calm Otter 42 ', 42, null]) assert.equal(validName(bad), false, String(bad));
  const n = new Names();
  n.claim('Calm Otter 42'); n.claim('Calm Otter 42');
  n.hold('Calm Otter 42', 't1', 0);
  assert.equal(n.free('Calm Otter 42', 0), false);
  assert.equal(n.resume('t1', 0), null, 'not held while still online');
  n.hold('Calm Otter 42', 't2', 0);
  assert.equal(n.resume('t2', 1), 'Calm Otter 42');
});
