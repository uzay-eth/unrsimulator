// Ambient players (server/ambient/sim) and their hub integration (server/core/hub.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  decodeSnapshot, validLook, LOOK_KEYS, MAX_SPEED, MAX_VSPEED, WORLD, FLAG_EMOTING, EMOTES, NO_BANNER, BANNERS, CLASS_IDS, COLORWAYS,
} from '../../../shared/protocol.js';
import { startServer, client, sleep, testConfig, FakeWS, LOOK } from '../../core/testkit.js';
import { createHub } from '../../core/hub.js';
import { createMover, applyState } from '../../core/movement.js';
import { createFly } from '../../fly/index.js';
import { Names, validName, isLegacyGuestName } from '../../core/names.js';
import { isStudentPoolName, studentNameGender } from '../../../shared/student-names.js';
import { bodyGender } from '../../../shared/bodies.js';
import { createAmbientSim, campus, SPEEDS, FLY_LIMITS, NEAR_REACT_RADIUS, FACE_P } from './index.js';
import { renoClock, dayTarget, moodOf, dayShare } from './day.js';
import { LOOK_OPTIONS, DEFAULT_LOOK, makeLook, makeLevel } from './looks.js';
import { QUAD_SPAWN, GREEK_RE, FOOD_SHOP_RE } from './world.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const C = campus();
const snaps = (c) => c.frames.filter((f) => f.bin).map((f) => decodeSnapshot(f.data)).filter(Boolean);
const joins = (c) => c.frames.filter((f) => f.t === 'join');

// bots standing at path nodes around the Quad spawn (within interest range of a client at the spawn)
function botsAroundQuad(sim, n) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const node = C.nearestNode(QUAD_SPAWN.x + Math.cos(a) * 40, QUAD_SPAWN.z + Math.sin(a) * 40, 60);
    out.push(sim._arrive({ x: C.nodes[node].x, z: C.nodes[node].z }));
  }
  return out;
}

async function readyClient(srv, look) {
  const c = client(srv, look ? { look } : {});
  const w = await c.welcome;
  c.send({ t: 's', p: [QUAD_SPAWN.x, C.heightAt(QUAD_SPAWN.x, QUAD_SPAWN.z), QUAD_SPAWN.z, QUAD_SPAWN.heading, 0, 4], seq: 1 });
  return { c, w };
}

test('two clients see the same ambient players: same ids, names, looks, levels and positions', async (t) => {
  const srv = await startServer(t);
  const sim = createAmbientSim(srv.hub, { AMBIENT_SEED: '5', AMBIENT_MIN: '0', AMBIENT_MAX: '0' });
  t.after(() => sim.close());
  const bots = botsAroundQuad(sim, 12);
  const a = await readyClient(srv), b = await readyClient(srv);
  // wait for what is compared below rather than a fixed time (review N4-8: a fixed 900 ms against the 2 s count
  // banner failed under load): every bot's join on both clients, three shared ticks with all bots, a count banner
  // that includes both clients on each
  const want = 2 + bots.length;
  const lastCount = (c) => c.frames.filter((f) => f.t === 'count').pop();
  const sharedTicks = () => {
    const tb = new Map(snaps(b.c).map((s) => [s.time, s]));
    return snaps(a.c).filter((s) => tb.has(s.time) && s.entries.filter((e) => sim.isAmbient(e.id)).length === bots.length).length;
  };
  for (const until = Date.now() + 10000; Date.now() < until; await sleep(50)) {
    const ka = new Set(joins(a.c).map((j) => j.id)), kb = new Set(joins(b.c).map((j) => j.id));
    if (bots.every((x) => ka.has(x.id) && kb.has(x.id)) && sharedTicks() >= 3 && lastCount(a.c)?.n === want && lastCount(b.c)?.n === want) break;
  }
  const ja = new Map(joins(a.c).map((j) => [j.id, j])), jb = new Map(joins(b.c).map((j) => [j.id, j]));
  for (const bot of bots) {
    assert.deepEqual(ja.get(bot.id), jb.get(bot.id), `join for ${bot.id}`);
    assert.equal(ja.get(bot.id).name, bot.name);
  }
  // snapshots of the same server tick carry the same entries for the bots
  const sa = snaps(a.c), sb = snaps(b.c);
  const tb = new Map(sb.map((s) => [s.time, s]));
  let compared = 0;
  for (const s of sa) {
    const o = tb.get(s.time);
    if (!o) continue;
    const ea = s.entries.filter((e) => sim.isAmbient(e.id)).sort((x, y) => x.id - y.id);
    const eb = o.entries.filter((e) => sim.isAmbient(e.id)).sort((x, y) => x.id - y.id);
    assert.deepEqual(ea, eb);
    if (ea.length === bots.length) compared++;
  }
  assert.ok(compared >= 3, `compared ${compared} ticks`);
  // counts include them for everyone
  const ca = lastCount(a.c), cb = lastCount(b.c);
  assert.equal(ca?.n, want); assert.deepEqual(ca, cb);
  const h = await (await fetch(`http://127.0.0.1:${srv.port}/health`)).json();
  assert.equal(h.players, 2 + bots.length);
});

test('nothing in the protocol marks a bot: join, snapshot entries, count banners, em/ph look like a player\'s', async (t) => {
  const srv = await startServer(t);
  const sim = createAmbientSim(srv.hub, { AMBIENT_SEED: '9', AMBIENT_MIN: '0', AMBIENT_MAX: '0' });
  t.after(() => sim.close());
  const real = await readyClient(srv, { ...LOOK, body: 'm10' }); // a real player in the `real` look (its body, #158) ...
  const bots = botsAroundQuad(sim, 6);           // ... then bots ...
  const late = await readyClient(srv);           // ... then another real player: one id allocator
  // one allocator, drawn at random (launch review, Neon H1): distinct ids, not in sequence
  const ids = [real.w.id, ...bots.map((b) => b.id), late.w.id];
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.slice(1).filter((id, i) => id === ids[i] + 1).length <= 1, `ids in sequence: ${ids}`);
  await sleep(700);
  const js = joins(late.c);
  const realJoin = js.find((j) => j.id === real.w.id), botJoin = js.find((j) => j.id === bots[0].id);
  assert.deepEqual(Object.keys(botJoin).sort(), Object.keys(realJoin).sort());
  for (const k of Object.keys(realJoin)) assert.equal(typeof botJoin[k], typeof realJoin[k], k);
  assert.deepEqual(Object.keys(botJoin.look), Object.keys(realJoin.look)); // the same keys in the same order, `body` too
  for (const j of js.filter((x) => sim.isAmbient(x.id))) {
    assert.ok(validName(j.name), j.name);
    assert.deepEqual(validLook(j.look), j.look);
    assert.ok(Number.isInteger(j.level) && j.level >= 1 && j.level <= 40);
  }
  // snapshot entries: state bits only in the defined range, speeds within MAX_SPEED
  for (const s of snaps(late.c)) for (const e of s.entries) { assert.equal(e.state & 0xf0, 0); assert.ok(e.speed <= MAX_SPEED); }
  // em / ph from a bot arrive exactly like a player's
  real.c.send({ t: 'em', e: 'wave' });
  assert.ok(sim.emote(bots[0], 'cheer'));
  assert.ok(sim.phrase(bots[1], 0));
  const pe = await late.c.next((f) => f.t === 'em' && f.id === real.w.id);
  const be = await late.c.next((f) => f.t === 'em' && f.id === bots[0].id);
  const bp = await late.c.next((f) => f.t === 'ph' && f.id === bots[1].id);
  assert.deepEqual(Object.keys(be).sort(), Object.keys(pe).sort());
  assert.deepEqual(bp, { t: 'ph', id: bots[1].id, i: 0 });
  // the per-type limits apply to bots too (em: burst 3)
  let ok = 0;
  for (let i = 0; i < 6; i++) if (sim.emote(bots[2], 'clap')) ok++;
  assert.equal(ok, 3);
  // banners: bots count like players
  const banners = {};
  for (const x of [...srv.hub.conns.values(), ...srv.hub.bots.values()]) if (x.look.banner !== NO_BANNER) banners[x.look.banner] = (banners[x.look.banner] || 0) + 1;
  const cnt = await late.c.next((f) => f.t === 'count' && f.n === 8, 3000);
  assert.deepEqual(cnt.banners, Object.fromEntries(Object.entries(banners).map(([k, v]) => [k, v])));
  // leaving: every client that knew the bot gets leave, and it drops out of the count
  sim.close();
  await late.c.next((f) => f.t === 'leave' && f.id === bots[0].id);
  await real.c.next((f) => f.t === 'leave' && f.id === bots[0].id);
  await late.c.next((f) => f.t === 'count' && f.n === 2, 3000);
});

test('bot names are unique among everyone online and avoid names held for reconnects', () => {
  // a name generator that always proposes the same name: every claimant must still end up with a distinct one
  const hub = createHub(testConfig(), { names: new Names({ rand: () => 0 }) });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '1', AMBIENT_MIN: '0', AMBIENT_MAX: '0' });
  const a = sim._arrive({ x: 140, z: 507 }), b = sim._arrive({ x: 140, z: 507 });
  assert.notEqual(a.name, b.name);
  assert.ok(hub.names.online.has(a.name) && hub.names.online.has(b.name));
  const gen = hub.names.generate();
  assert.ok(gen !== a.name && gen !== b.name);
  const leftName = a.name;
  sim.close();
  assert.ok(!hub.names.free(leftName), 'a departed bot\'s name is held like a departed player\'s');
});

test('a signed-in account colliding with a bot online: account gets a unique name immediately and the bot announces its departure within a minute', async () => {
  let T = Date.now();
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '1', AMBIENT_MIN: '0', AMBIENT_MAX: '0' }, { now: () => T });
  const bot = sim._arrive({ x: 140, z: 507 });
  sim._arrive({ x: 140, z: 507 }); // (the campus is never left empty: one bot alone would stay)
  let at = null;
  sim.on('leaving', (e) => { if (e.bot === bot) at = e.at; });
  hub.attachChat({ handles: [], onHello(conn) { conn.account = { id: 1, displayName: bot.name }; }, features: () => ({ chat: false, pm: false }) });
  const ws = new FakeWS();
  const conn = hub.accept(ws, { ip: '127.0.0.1' });
  ws.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: 1, look: LOOK })), false);
  await sleep(20);
  assert.notEqual(conn.name, bot.name, 'no duplicate name online at the same instant');
  assert.equal(conn.name, `${bot.name} 2`);
  for (let i = 0; i < 20; i++) { T += 100; hub.tickOnce(); }
  assert.ok(at !== null && at - T <= 60000, `leaving at ${at}`);
  sim.close();
});

test('looks: palette colours from the client, student style only (no Adventurer/hat), every banner, NO_BANNER', () => {
  const src = readFileSync(path.join(HERE, '../../../src/avatar/index.js'), 'utf8');
  for (const k of ['skin', 'hair', 'bottom']) {
    const m = new RegExp(`${k}: \\[([^\\]]+)\\]`).exec(src);
    assert.deepEqual(m[1].split(',').map((s) => Number(s.trim())), LOOK_OPTIONS[k], k);
  }
  assert.equal(DEFAULT_LOOK.top, 0x003366);
  let r = 1;
  const rand = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  const seen = { style: new Set(), hat: new Set(), saddle: new Set(), colorway: new Set(), banner: new Set(), level: new Set() };
  for (let i = 0; i < 3000; i++) {
    const l = makeLook(rand);
    assert.deepEqual(validLook(l), l);
    assert.deepEqual(Object.keys(l).sort(), [...Object.keys(LOOK_KEYS), 'style', 'cls', 'colorway', 'banner', 'saddle', 'trim', 'body'].sort());
    for (const k of ['skin', 'hair', 'top', 'bottom', 'shoes']) assert.ok(LOOK_OPTIONS[k].includes(l[k]), `${k} ${l[k]}`);
    for (const k of Object.keys(seen)) if (k !== 'level') seen[k].add(l[k]);
    const lv = makeLevel(rand); assert.ok(lv >= 1 && lv <= 40); seen.level.add(lv);
  }
  assert.deepEqual([...seen.style], ['student']);
  assert.deepEqual([...seen.hat], ['none']);
  assert.deepEqual([...seen.saddle], [-1]);
  assert.deepEqual([...seen.colorway], [0]);
  assert.equal(seen.banner.size, BANNERS.length + 1); assert.ok(seen.banner.has(NO_BANNER));
  assert.ok(seen.level.has(1) && Math.max(...seen.level) >= 35);
});

test('the Reno day: never zero, busier at lunch and class changes than at night, moods by the clock', () => {
  const MIN = 12, MAX = 70;
  const at = (iso) => renoClock(Date.parse(iso));
  for (let m = 0; m < 7 * 24 * 60; m += 7) {
    const c = renoClock(Date.parse('2026-12-07T08:00:00Z') + m * 60000); // a week from Monday 00:00 PST
    const v = dayTarget(c, MIN, MAX);
    assert.ok(v >= MIN && v <= MAX * 1.2, `${m}: ${v}`);
  }
  const tue = (hm) => at(`2026-12-08T${hm}:00-08:00`);
  assert.ok(dayTarget(tue('12:15'), MIN, MAX) > dayTarget(tue('15:30'), MIN, MAX));
  assert.ok(dayTarget(tue('15:30'), MIN, MAX) > dayTarget(tue('03:00'), MIN, MAX));
  assert.ok(dayShare(tue('10:55')) > dayShare(tue('10:30')));
  assert.ok(dayShare(tue('11:02')) > dayShare(tue('10:30')));
  assert.equal(dayTarget(tue('04:30'), MIN, MAX), MIN);
  assert.equal(moodOf(tue('03:00')), 'late'); assert.equal(moodOf(tue('09:20')), 'morning');
  assert.equal(moodOf(tue('09:52')), 'classchange'); assert.equal(moodOf(tue('12:20')), 'lunch');
  assert.equal(moodOf(tue('14:30')), 'afternoon'); assert.equal(moodOf(tue('19:00')), 'evening');
  assert.equal(moodOf(at('2026-12-12T09:52:00-08:00')), 'morning', 'no class changes on Saturday');
  // DST: 12:15 PDT in June is still lunch
  assert.equal(moodOf(at('2027-06-08T12:15:00-07:00')), 'lunch');
});

test('a simulated hour: population follows the day, speeds within the controller, never inside walls or water', () => {
  let T = Date.parse('2026-12-08T11:20:00-08:00'); // Tuesday before lunch
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '11' }, { now: () => T });
  const counts = { arrive: 0, leave: 0, groupForm: 0, discover: 0 };
  for (const k of Object.keys(counts)) sim.on(k, () => counts[k]++);
  const acts = {}, modes = {};
  const last = new Map();
  let minBots = Infinity, maxBots = 0, emotes = 0, jumps = 0;
  const origEmote = hub.ambientEmote;
  hub.ambientEmote = (b, e) => { const r = origEmote(b, e); if (r) emotes++; return r; };
  for (let i = 0; i < 36000; i++) { // 60 minutes at 10 Hz
    T += 100;
    hub.tickOnce();
    for (const b of sim.bots()) {
      acts[b.activity] = (acts[b.activity] || 0) + 1;
      modes[b.mode] = (modes[b.mode] || 0) + 1;
      const e = b.entry;
      assert.ok(e.speed <= SPEEDS.run + 1e-9, `speed ${e.speed}`);
      assert.ok((e.state & 3) < 2, `bot ${b.id} relays mode bits ${e.state & 3}: nobody is seen on a bike or a horse`);
      assert.ok(!C.inside(b.pos.x, b.pos.z), `bot ${b.id} inside at ${b.pos.x},${b.pos.z} (${b.activity})`);
      if (!(e.state & 4)) jumps++;
      const p = last.get(b); // by entry: a departed bot's id may be drawn again later (random ids)
      if (p && p.tp === b._s.tpCount) {
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        // one or two ticks of movement (a skipped update carries over)
        assert.ok(d <= SPEEDS.run * 0.2 + 0.05, `bot ${b.id} moved ${d.toFixed(2)} m in one tick`);
      }
      last.set(b, { x: e.x, z: e.z, tp: b._s.tpCount });
    }
    if (i > 3000) { minBots = Math.min(minBots, hub.bots.size); maxBots = Math.max(maxBots, hub.bots.size); }
  }
  const before = { ...counts };
  const alive = hub.bots.size;
  sim.close();
  assert.equal(counts.leave - before.leave, alive, 'close() removes the rest');
  assert.equal(hub.bots.size, 0);
  Object.assign(counts, before);
  assert.ok(minBots >= 12, `min ${minBots}`);
  assert.ok(maxBots >= 40, `max ${maxBots}`);
  assert.equal(acts.ride, undefined, 'no bot rides');
  for (const a of ['walk', 'run', 'stand', 'sit', 'idle']) assert.ok(acts[a] > 0, `activity ${a}: ${JSON.stringify(acts)}`);
  for (const m of ['walk', 'run']) assert.ok(modes[m] > 0, `mode ${m}: ${JSON.stringify(modes)}`);
  for (const m of ['bike', 'horse']) assert.equal(modes[m], undefined, `no bot is on a ${m}: ${JSON.stringify(modes)}`);
  for (const k of Object.keys(counts)) assert.ok(counts[k] > 0, `event ${k}: ${JSON.stringify(counts)}`);
  assert.ok(counts.leave > 5 && counts.arrive > 5, JSON.stringify(counts));
  assert.ok(emotes > 10, `emotes ${emotes}`);
  assert.ok(jumps > 0, 'the occasional hop');
});

test('arrivals are spread out: never two bots in the same tick, first state at the client spawn or on a path', () => {
  let T = Date.parse('2026-12-08T12:00:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '3' }, { now: () => T, warm: false });
  const ticks = [], spawns = [];
  let tick = 0;
  sim.on('arrive', ({ bot }) => { ticks.push(tick); spawns.push({ x: bot.pos.x, z: bot.pos.z }); });
  for (; tick < 1800; tick++) { T += 100; hub.tickOnce(); }
  sim.close();
  assert.ok(ticks.length > 20, `arrivals ${ticks.length}`);
  assert.equal(new Set(ticks).size, ticks.length);
  const atSpawn = spawns.filter((p) => Math.hypot(p.x - QUAD_SPAWN.x, p.z - QUAD_SPAWN.z) < 0.01).length;
  assert.ok(atSpawn > ticks.length * 0.5, `${atSpawn}/${ticks.length} at the Quad spawn`);
});

test('a real player\'s emote or phrase near a bot raises nearEmote / nearPhrase; far away it does not', async (t) => {
  const srv = await startServer(t);
  const sim = createAmbientSim(srv.hub, { AMBIENT_SEED: '4', AMBIENT_MIN: '0', AMBIENT_MAX: '0' });
  t.after(() => sim.close());
  const near = sim._arrive({ x: QUAD_SPAWN.x + 3, z: QUAD_SPAWN.z + 2 });
  const fn = C.nearestNode(QUAD_SPAWN.x + 120, QUAD_SPAWN.z, 80);
  const far = sim._arrive({ x: C.nodes[fn].x, z: C.nodes[fn].z });
  assert.ok(Math.hypot(near.pos.x - QUAD_SPAWN.x, near.pos.z - QUAD_SPAWN.z) < NEAR_REACT_RADIUS);
  const evs = [];
  sim.on('nearEmote', (e) => evs.push(['em', e.bot.id, e.e, e.conn.id]));
  sim.on('nearPhrase', (e) => evs.push(['ph', e.bot.id, e.i, e.conn.id]));
  // hold the near bot in place for the test
  near._s.task = { type: 'stand', until: Infinity }; far._s.task = { type: 'stand', until: Infinity };
  const { c, w } = await readyClient(srv);
  await sleep(200);
  c.send({ t: 'em', e: 'wave' });
  c.send({ t: 'ph', i: 0 });
  await sleep(200);
  assert.deepEqual(evs, [['em', near.id, 'wave', w.id], ['ph', near.id, 0, w.id]]);
  assert.ok(EMOTES.includes('wave'));
  // sim.byPid / get / isAmbient
  assert.equal(sim.byPid(near.pid), near); assert.equal(sim.get(near.id), near);
  assert.ok(sim.isAmbient(near.id)); assert.ok(!sim.isAmbient(w.id));
  assert.match(near.pid, /^[A-Za-z0-9_-]{12}$/);
  // a kick (moderation) removes a bot like a player
  srv.hub.kick(far);
  assert.ok(!sim.isAmbient(far.id));
});

test('L1: a bot turns toward a nearby emote only sometimes, after a pause, over 0.3-0.8 s and not exactly at the player', async () => {
  let T = Date.parse('2026-12-08T12:15:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '6', AMBIENT_MIN: '0', AMBIENT_MAX: '0' }, { now: () => T, warm: false });
  const bot = sim._arrive({ x: QUAD_SPAWN.x + 4, z: QUAD_SPAWN.z });
  const ws = new FakeWS();
  hub.accept(ws, { ip: '127.0.0.1' });
  ws.emit('message', Buffer.from(JSON.stringify({ t: 'hello', v: 1, look: LOOK })), false);
  await new Promise((r) => setImmediate(r));
  ws.emit('message', Buffer.from(JSON.stringify({ t: 's', p: [QUAD_SPAWN.x, C.heightAt(QUAD_SPAWN.x, QUAD_SPAWN.z), QUAD_SPAWN.z, 0, 0, 4], seq: 1 })), false);
  const toPlayer = Math.atan2(0, -4); // heading from the bot toward the player (-x): PI
  const dist = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  let turned = 0, early = 0, exact = 0, slowest = Infinity, spanSum = 0;
  const trials = 60;
  bot.group = null; bot.activity = 'stand'; bot._s.task = { type: 'stand', until: Infinity };
  for (let k = 0; k < trials; k++) {
    for (let i = 0; i < 250; i++) { T += 100; hub.tickOnce(); } // past the per-bot pause between turns
    bot.group = null; bot.activity = 'stand'; bot._s.task = { type: 'stand', until: Infinity };
    bot._s.heading = bot._s.wantHeading = toPlayer + Math.PI; // facing away
    bot._s.faceTurn = null;
    const t0 = T;
    // a burst of six expressions (3 emotes, 3 phrases: the per-type bursts) is still ONE chance to turn (re-review, Neon N4)
    for (const m of [{ t: 'em', e: 'wave' }, { t: 'ph', i: 0 }, { t: 'em', e: 'cheer' }, { t: 'ph', i: 1 }, { t: 'em', e: 'clap' }, { t: 'ph', i: 2 }]) {
      ws.emit('message', Buffer.from(JSON.stringify(m)), false);
    }
    assert.ok(bot._s.faceAgainAt > t0, 'the cooldown starts with the roll, hit or miss');
    let started = null, done = null;
    for (let i = 1; i <= 30; i++) { // 3 s at the hub's 10 Hz
      T += 100; hub.tickOnce();
      const d = dist(bot._s.heading, toPlayer);
      if (i === 1 && d < 1.5) early++; // (a look-around turns at most 1.6 rad, and not this far in one tick)
      if (started === null && d < Math.PI - 0.1) started = T;
      if (done === null && d < 0.3) done = T;
    }
    if (done !== null) {
      turned++;
      slowest = Math.min(slowest, done - t0);
      spanSum += done - started;
      if (dist(bot._s.heading, toPlayer) < 0.005) exact++;
    }
  }
  assert.equal(early, 0, 'never within 100 ms');
  assert.ok(turned > trials * 0.15 && turned < trials * 0.8, `turned in ${turned}/${trials} (FACE_P ${FACE_P})`);
  // before: wantHeading snapped and the controller lerp faced the player ~0.2 s after every emote
  assert.ok(slowest >= 400, `facing the player ${slowest} ms after the emote`);
  assert.ok(spanSum / turned >= 200, `mean turn ${Math.round(spanSum / turned)} ms`);
  assert.ok(exact < turned / 2, `exactly at the player in ${exact}/${turned}`);
  sim.close(); await hub.close();
});

test('places: named campus places with landmarks, reachable on the footpath graph', () => {
  const ps = C.places;
  assert.ok(ps.length > 100);
  assert.equal(ps.filter((p) => p.landmark).length, 11);
  const quad = C.placeByName.get('The Quad');
  for (const p of ps) assert.ok(C.route(quad.node, p.node), p.name);
  assert.ok(ps.some((p) => p.spots.length > 10), 'lawns have sitting spots');
});

test('leaving {bot, at}: announced 5-60 s ahead of every session end, the bot leaves exactly then, never on shutdown', () => {
  let T = Date.parse('2026-12-08T13:20:00-08:00'); // after lunch: the population falls, many sessions end
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '17', AMBIENT_MIN: '4', AMBIENT_MAX: '40' }, { now: () => T });
  const ann = new Map();
  let leaves = 0, closing = false, leavingOnClose = 0;
  sim.on('leaving', ({ bot, at }) => {
    if (closing) { leavingOnClose++; return; }
    assert.ok(!ann.has(bot.id), 'announced once');
    assert.ok(at - T >= 5000 && at - T <= 60000, `lead ${at - T}`);
    ann.set(bot.id, at);
  });
  sim.on('leave', ({ bot }) => {
    if (closing) return;
    leaves++;
    assert.ok(ann.has(bot.id), `bot ${bot.id} left without 'leaving'`);
    const at = ann.get(bot.id);
    assert.ok(T >= at && T - at < 100, `left at ${T - at} ms after the announced time`);
    ann.delete(bot.id);
  });
  for (let i = 0; i < 12000; i++) { // 20 minutes
    T += 100; hub.tickOnce();
    for (const id of ann.keys()) assert.ok(hub.bots.has(id), 'stays online until at');
  }
  assert.ok(leaves > 10, `leaves ${leaves}`);
  closing = true;
  sim.close();
  assert.equal(leavingOnClose, 0);
});

test('warm start: the campus is not empty after a restart, and nobody saw them arrive', () => {
  const T = Date.parse('2026-12-08T12:15:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '2' }, { now: () => T });
  const want = sim.target();
  assert.ok(hub.bots.size >= Math.floor(want * 0.8) - 1 && hub.bots.size <= Math.ceil(want * 0.95) + 1, `${hub.bots.size} of ${want}`);
  for (const b of sim.bots()) assert.ok(!C.inside(b.pos.x, b.pos.z));
  // ids after a warm start are not the low block 1..N (launch review, Neon H1): spread over the u16 space
  const ids = [...hub.bots.keys()].sort((a, b) => a - b);
  assert.ok(ids.length >= 20, `${ids.length} bots`);
  assert.ok(ids[ids.length - 1] - ids[0] > 30000, `id range ${ids[0]}..${ids[ids.length - 1]}`);
  assert.ok(ids.filter((id) => id <= ids.length * 2).length <= 3, 'not a contiguous low block');
  assert.ok(ids.slice(1).filter((id, i) => id === ids[i] + 1).length <= 2, 'not contiguous');
  sim.close();
});

test('places are campus places only: no Greek houses, restaurants, cafes, shops, bars, apartments or churches', () => {
  const names = new Set(createAmbientSim(createHub(testConfig()), { AMBIENT: '0' }).places().map((p) => p.name));
  const never = [
    'ΔΓ Nevada House', 'ΑΣΦ Nevada House', 'ΣΑΕ Nevada Alpha House', 'ΑΤΩ Nevada House', 'Panda Express', 'Sierra Street Subs',
    'The Eatery', 'The Mill Juice Shop', 'crEATe', 'Buzzed Coffee', "Raising Cane's", 'Laughing Planet Cafe UNR',
    "Ike's Love and Sandwiches", 'Crazy D’s Hot Chicken', 'Little Waldorf Saloon', 'Archies Giant Hamburgers', '7-Eleven',
    'Zippy Mart', 'Jacksons', 'Silver & Blue Outfitters', 'Our Lady of Wisdom Catholic Church', 'Motel Capri',
    'Park Place Apartments', 'Dog Park at Park Place Apartments', 'FMS Receiving Warehouse', 'Davidson Academy Playground',
    'University of Nevada, Reno', 'U.S. Post Office', 'Sierra Street Parking Complex',
  ];
  for (const n of never) assert.ok(!names.has(n), n);
  for (const n of names) assert.ok(!GREEK_RE.test(n), n);
  // the filters also catch the kinds of names the lead listed, should the map data grow
  for (const n of ['Kappa Sigma House', 'Sigma Phi Epsilon Fraternity', 'ΣΑΕ Nevada Alpha House', 'Delta Gamma Sorority']) assert.ok(GREEK_RE.test(n), n);
  for (const n of ["El Jefe's Cantina", 'Crazy D’s Hot Chicken', 'Firehouse Subs', 'Ichiban Japanese Steak House', 'Café Central', "Madame Butterwork's Curious Café"]) assert.ok(FOOD_SHOP_RE.test(n), n);
  for (const n of ['The Quad', 'Church Fine Arts', 'Manzanita Lake', 'Morrill Hall', 'Argenta Hall', 'Mathewson-IGT Knowledge Center']) assert.ok(names.has(n), n);
});

test('AMBIENT=0: an inert simulation, no bots, no hooks', () => {
  const hub = createHub(testConfig());
  const sim = createAmbientSim(hub, { AMBIENT: '0' });
  for (let i = 0; i < 50; i++) hub.tickOnce();
  assert.equal(hub.bots.size, 0);
  assert.equal(sim.enabled, false);
  sim.close();
});

test('end to end through server/ambient/index.js: bots arrive on their own and both clients see the same ones', async (t) => {
  const srv = await startServer(t, { env: { AMBIENT_SEED: '21', AMBIENT_MIN: '8', AMBIENT_MAX: '8', AMBIENT_WEATHER: '0', AMBIENT_CHAT: '0' } },
    { ambientModule: undefined });
  assert.ok(srv.hub.sim, 'the simulation is attached');
  const a = await readyClient(srv), b = await readyClient(srv);
  await a.c.next((f) => f.t === 'count' && f.n >= 6, 8000);
  await sleep(1200); // a far tick for both
  const names = (c) => new Map(joins(c).filter((j) => srv.hub.sim.isAmbient(j.id)).map((j) => [j.id, j.name]));
  const na = names(a.c), nb = names(b.c);
  assert.ok(na.size >= 4, `bots seen ${na.size}`);
  for (const [id, n] of na) if (nb.has(id)) assert.equal(nb.get(id), n);
});

// ---- a snowball duel (server/snow): the bot is steered for its length, then goes on with its day ----
test('engage: a duelist walks where its duel sends it over clear ground, faces its opponent when standing, then resumes its day', () => {
  let T = Date.parse('2026-12-08T11:20:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '5', AMBIENT_MIN: '0', AMBIENT_MAX: '0' }, { now: () => T });
  const bot = sim._arrive({ x: QUAD_SPAWN.x, z: QUAD_SPAWN.z + 6 });
  const start = { x: bot.pos.x, z: bot.pos.z };
  const opp = { x: start.x + 10, z: start.z };
  const arrivals = [];
  let asked = 0;
  // three spots on the open Quad lawn, then stand
  const spots = [{ x: start.x + 3, z: start.z + 4 }, { x: start.x - 2, z: start.z + 6, run: true }, { x: start.x, z: start.z + 1 }];
  const ctl = {
    until: T + 30_000, over: false,
    spot: () => (asked < spots.length ? spots[asked++] : null),
    face: () => opp,
    arrived: (b) => arrivals.push({ x: b._s.x, z: b._s.z }),
  };
  assert.equal(sim.engage(bot, ctl), true);
  assert.equal(bot._s.task.type, 'duel');
  let ran = false, maxSpeed = 0, moved = 0, prev = { ...start };
  for (let i = 0; i < 250; i++) { // 25 s
    T += 100; hub.tickOnce();
    if (bot.activity === 'run') ran = true;
    maxSpeed = Math.max(maxSpeed, bot.entry.speed);
    moved += Math.hypot(bot.pos.x - prev.x, bot.pos.z - prev.z); prev = { x: bot.pos.x, z: bot.pos.z };
    assert.ok(!C.inside(bot.pos.x, bot.pos.z), 'never inside a building');
    assert.equal(bot._s.task.type, 'duel', 'it stays in its duel until it is over');
  }
  assert.equal(arrivals.length, spots.length, 'it reached each spot: ' + JSON.stringify(arrivals));
  arrivals.forEach((a, i) => assert.ok(Math.hypot(a.x - spots[i].x, a.z - spots[i].z) < 0.05, 'spot ' + i + ' in turn'));
  assert.ok(ran, 'a spot marked run is run to');
  assert.ok(maxSpeed <= SPEEDS.run + 1e-9 && moved > 10, `walked ${moved.toFixed(1)} m, top speed ${maxSpeed}`);
  // standing with nowhere to go: it faces its opponent (+x: heading 0)
  for (let i = 0; i < 20; i++) { T += 100; hub.tickOnce(); }
  assert.ok(Math.abs(Math.atan2(Math.sin(bot._s.heading - Math.atan2(-(opp.z - bot.pos.z), opp.x - bot.pos.x)), Math.cos(bot._s.heading - Math.atan2(-(opp.z - bot.pos.z), opp.x - bot.pos.x)))) < 0.2, 'it looks at its opponent');
  // a spot inside a building (within the 30 m of one piece) is refused: it stays where it is
  const b0 = { x: bot._s.x, z: bot._s.z };
  let wall = null;
  for (let r = 6; r <= 28 && !wall; r += 2) for (let k = 0; k < 24 && !wall; k++) {
    const x = b0.x + Math.cos(k / 24 * Math.PI * 2) * r, z = b0.z + Math.sin(k / 24 * Math.PI * 2) * r;
    if (C.blocked(x, z)) wall = { x, z };
  }
  if (wall) {
    let blockedAsked = 0;
    ctl.spot = () => { blockedAsked++; return wall; };
    for (let i = 0; i < 30; i++) { T += 100; hub.tickOnce(); }
    assert.ok(blockedAsked >= 1);
    assert.ok(Math.hypot(bot._s.x - b0.x, bot._s.z - b0.z) < 0.01, 'a blocked spot moves nobody');
  }
  // the duel ends: it leaves the duel task and has a task of its own again within a few seconds
  ctl.over = true;
  T += 100; hub.tickOnce();
  assert.notEqual(bot._s.task?.type, 'duel');
  for (let i = 0; i < 80; i++) { T += 100; hub.tickOnce(); }
  assert.ok(bot._s.task && bot._s.task.type !== 'duel', 'back to its day: ' + bot._s.task?.type);
  // a bot on a hunt errand (walking to a find the hunt reserved for it, pausing there, walking back) is not taken:
  // its arrival must happen
  const runner = sim._arrive({ x: QUAD_SPAWN.x - 3, z: QUAD_SPAWN.z + 9 });
  runner.mode = 'walk';
  runner._s.task = { type: 'move', path: [{ x: QUAD_SPAWN.x - 9, z: QUAD_SPAWN.z + 9 }], i: 0, then: 'arrive', running: false, fast: false, place: null };
  assert.equal(sim.canEngage(runner), true);
  let picked = 0;
  assert.equal(sim.collect(runner, QUAD_SPAWN.x - 3, QUAD_SPAWN.z + 13, () => { picked++; }), true);
  assert.equal(runner._s.task.then, 'collect');
  assert.equal(sim.canEngage(runner), false, 'on its way to a find');
  assert.equal(sim.engage(runner, { until: T + 5000, spot: () => null }), false);
  for (let i = 0; i < 60 && picked === 0; i++) { T += 100; hub.tickOnce(); }
  assert.equal(picked, 1, 'the find was picked up');
  assert.equal(sim.canEngage(runner), false, 'pausing at the find, then walking back');
  for (let i = 0; i < 120 && (runner._s.task?.next || runner._s.task?.then === 'resume'); i++) { T += 100; hub.tickOnce(); }
  assert.equal(sim.canEngage(runner), true, 'back on its own way');
  // a bot on a bike or about to leave is not engaged
  const rider = sim._arrive({ x: QUAD_SPAWN.x + 4, z: QUAD_SPAWN.z + 8 });
  rider.mode = 'bike';
  assert.equal(sim.engage(rider, { until: T + 1000, spot: () => null }), false);
  rider.mode = 'walk'; rider._s.leaving = true;
  assert.equal(sim.engage(rider, { until: T + 1000, spot: () => null }), false);
  assert.equal(sim.disengage(rider), false);
});

test('PEOPLE 2: simulated students get realistic gender-matched First Last names with zero duplicates and zero animal handles', () => {
  let T = Date.UTC(2026, 11, 1, 20, 0, 0);
  const hub = createHub(testConfig(), { now: () => T });
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '77', AMBIENT_MIN: '0', AMBIENT_MAX: '0' }, { now: () => T, warm: false });
  try {
    const bots = botsAroundQuad(sim, 60);
    assert.equal(bots.length, 60);
    const seenNames = new Set();
    let women = 0, men = 0;
    for (const b of bots) {
      assert.equal(isStudentPoolName(b.name), true, `realistic student name: ${b.name}`);
      assert.equal(isLegacyGuestName(b.name), false, `not legacy animal handle: ${b.name}`);
      assert.equal(seenNames.has(b.name), false, `unique name: ${b.name}`);
      seenNames.add(b.name);
      const bg = bodyGender(b.look);
      assert.ok(bg === 'f' || bg === 'm', `body has gender: ${b.look?.body}`);
      assert.equal(studentNameGender(b.name), bg, `name ${b.name} matches body ${b.look?.body} (${bg})`);
      if (bg === 'f') women++; else men++;
    }
    assert.ok(women >= 15 && men >= 15, `both genders represented (${women} women, ${men} men)`);
  } finally {
    sim.close();
  }
});

test('PEOPLE 2 (brooms): simulated hour with brooms obeys flight model, anti-cheat applyState, 3D building/water clearance, and open-ground takeoff/landing', () => {
  let T = Date.parse('2026-12-08T11:20:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const fly = createFly(hub, { BROOM_ENABLED: '1' });
  hub.attachFly(fly);
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '11', BROOM_ENABLED: '1' }, { now: () => T });

  const movers = new Map();
  const lastTp = new Map();
  const prevMode = new Map();
  const prevFlyY = new Map();
  const justLanded = new Set();
  const seenReloc = new WeakSet();
  let totalTicks = 0, flyTicks = 0, takeoffs = 0, landings = 0, walkAfterLand = 0;
  let solidHits = 0, waterHits = 0, badTakeoff = 0, badLanding = 0, badBounds = 0, badBits = 0, antiCheatHits = 0, timeoutRelocs = 0;
  let maxSp = 0, maxFlyVy = 0, maxAgl = 0;

  try {
    for (let i = 0; i < 36000; i++) {
      T += 100;
      hub.tickOnce();
      for (const b of sim.bots()) {
        totalTicks++;
        const e = b.entry;
        const isFly = b.mode === 'broom';
        const pm = prevMode.get(b);
        if (isFly && pm !== 'broom') {
          takeoffs++;
          if (!C.canTakeoffAt(b.pos.x, b.pos.z) || C.blocked(b.pos.x, b.pos.z)) badTakeoff++;
        } else if (!isFly && pm === 'broom') {
          landings++;
          justLanded.add(b);
          const gLand = C.heightAt(b.pos.x, b.pos.z);
          if (C.blocked(b.pos.x, b.pos.z) || C.obstacleTopAt(b.pos.x, b.pos.z, 1.8) > gLand + 0.5 || Math.abs(b.pos.y - gLand) > 0.25) badLanding++;
        } else if (!isFly && justLanded.has(b) && (b.activity === 'walk' || b.activity === 'run')) {
          walkAfterLand++;
          justLanded.delete(b);
        }
        prevMode.set(b, b.mode);

        if (isFly) {
          flyTicks++;
          const g = C.heightAt(b.pos.x, b.pos.z);
          const agl = b.pos.y - g;
          if (agl > maxAgl) maxAgl = agl;
          if (e.speed > maxSp) maxSp = e.speed;
          if ((e.state & 3) !== 0 || (e.state & FLAG_EMOTING) !== 0) badBits++;
          if (b.pos.y > g + 0.2 && C.inSolid3D(b.pos.x, b.pos.y, b.pos.z)) solidHits++;
          if (C.inWater(b.pos.x, b.pos.z) && agl < 0.55) waterHits++;
          if (
            b.pos.x < WORLD.minX || b.pos.x > WORLD.maxX || b.pos.z < WORLD.minZ || b.pos.z > WORLD.maxZ
            || b.pos.y > FLY_LIMITS.ceilingAbs + 0.01 || agl > FLY_LIMITS.ceilingAgl + 0.01
          ) badBounds++;
          if (prevFlyY.has(b)) maxFlyVy = Math.max(maxFlyVy, Math.abs(b.pos.y - prevFlyY.get(b)) * 10);
          prevFlyY.set(b, b.pos.y);
          if (b._s.task?.relocated && !seenReloc.has(b._s.task)) {
            seenReloc.add(b._s.task);
            if (!b._s.leaving) timeoutRelocs++;
          }
        } else {
          prevFlyY.delete(b);
          if (C.inside(b.pos.x, b.pos.z)) solidHits++;
          assert.ok(e.speed <= SPEEDS.run + 1e-9, `ground bot speed ${e.speed}`);
        }

        let mv = movers.get(b);
        if (!mv || lastTp.get(b) !== b._s.tpCount) {
          mv = createMover();
          movers.set(b, mv);
          lastTp.set(b, b._s.tpCount);
        }
        const res = applyState(mv, { x: e.x, y: e.y, z: e.z, heading: e.heading, speed: e.speed, state: e.state }, T);
        if (res.corrected) antiCheatHits++;
      }
    }
  } finally {
    const ids = [...hub.bots.keys()];
    sim.close();
    for (const id of ids) assert.equal(fly.isFlying(id), false, `fly state cleared on close for ${id}`);
    fly.close();
  }

  const flyPct = (flyTicks / totalTicks) * 100;
  assert.ok(flyPct >= 2 && flyPct <= 25, `realistic airborne share (${flyPct.toFixed(2)}%)`);
  assert.ok(takeoffs >= 100 && landings >= 100, `takeoffs=${takeoffs}, landings=${landings}`);
  assert.ok(walkAfterLand >= 50, `landed bots resume walking (${walkAfterLand})`);
  assert.equal(solidHits, 0, 'zero building/landmark 3D penetrations');
  assert.equal(waterHits, 0, 'zero water dips while flying');
  assert.equal(badTakeoff, 0, 'every takeoff on open walkable sky-clear ground');
  assert.equal(badLanding, 0, 'every landing on open walkable sky-clear ground');
  assert.equal(badBounds, 0, 'strictly within world bounds and altitude ceiling');
  assert.equal(badBits, 0, 'broom flights relay MODE.walk and zero emote flag');
  assert.equal(antiCheatHits, 0, 'zero server movement anti-cheat corrections across simulated hour');
  assert.equal(timeoutRelocs, 0, 'zero stuck/timed-out flights');
  assert.ok(maxSp > SPEEDS.run && maxSp <= FLY_LIMITS.dashSpeed + 1e-9 && maxSp < MAX_SPEED, `max flight speed ${maxSp}`);
  assert.ok(maxFlyVy <= FLY_LIMITS.diveSpeed + 0.05 && maxFlyVy < MAX_VSPEED, `max flight vy ${maxFlyVy}`);
  assert.ok(maxAgl >= 10 && maxAgl <= FLY_LIMITS.ceilingAgl, `realistic cruise AGL ${maxAgl}`);
});

test('PEOPLE 2 (brooms): flying bots skip snow duels, hunt collect, and ground emotes; BROOM_ENABLED=0 and AMBIENT_BROOM=0 disable bot flight', () => {
  // 1. Active broom bot excluded from duels, hunt collection, and ground emotes; removal clears fly state
  let T = Date.parse('2026-12-08T12:15:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const fly = createFly(hub, { BROOM_ENABLED: '1' });
  hub.attachFly(fly);
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '19', AMBIENT_MIN: '0', AMBIENT_MAX: '0', BROOM_ENABLED: '1' }, { now: () => T, warm: false });
  const quad = C.placeByName.get('The Quad');
  const dest = C.placeByName.get('Mathewson-IGT Knowledge Center') || C.places.find((p) => p.flyNode >= 0 && p !== quad);
  const startNode = C.nodes[quad.flyNode >= 0 ? quad.flyNode : quad.node];
  const bot = sim._arrive({ x: startNode.x, z: startNode.z });
  assert.equal(sim._startFlight(bot, dest), true, 'staged takeoff succeeds on open Quad ground');
  assert.equal(bot.mode, 'broom');
  assert.equal(bot.activity, 'fly');
  assert.equal(fly.isFlying(bot.id), true);
  assert.equal(sim.canEngage(bot), false, 'flying bot cannot be engaged in snow duel');
  assert.equal(sim.engage(bot, { until: T + 5000, spot: () => null }), false);
  assert.equal(sim.collect(bot, startNode.x + 2, startNode.z, () => {}), false, 'flying bot cannot collect hunt finds');
  assert.equal(sim.emote(bot, 'dance'), false, 'flying bot refuses ground emotes');

  for (let i = 0; i < 15; i++) { T += 100; hub.tickOnce(); }
  assert.ok(bot.pos.y > C.heightAt(bot.pos.x, bot.pos.z) + 1.5, 'bot lifted into air cleanly');
  assert.equal(bot.entry.state & 4, 0, 'airborne snapshot clears FLAG_GROUNDED');

  hub.removeAmbient(bot, 'kick');
  assert.equal(fly.isFlying(bot.id), false, 'removeAmbient clears broom relay state immediately');
  sim.close();
  fly.close();

  // 2. BROOM_ENABLED=0 (hub.fly === null) -> zero bot flights
  let T2 = Date.parse('2026-12-08T12:15:00-08:00');
  const hubOff = createHub(testConfig(), { now: () => T2 });
  const flyOff = createFly(hubOff, { BROOM_ENABLED: '0' });
  assert.equal(flyOff, null);
  hubOff.attachFly(flyOff);
  const simOff = createAmbientSim(hubOff, { AMBIENT_SEED: '11', BROOM_ENABLED: '0' }, { now: () => T2 });
  let anyFlyOff = 0;
  for (let i = 0; i < 2000; i++) {
    T2 += 100; hubOff.tickOnce();
    for (const b of simOff.bots()) if (b.mode === 'broom' || b.meta?.broom) anyFlyOff++;
  }
  assert.equal(anyFlyOff, 0, 'zero bot flights when BROOM_ENABLED=0');
  simOff.close();

  // 3. AMBIENT_BROOM=0 (with BROOM_ENABLED=1 and hub.fly attached) -> zero bot flights while real players keep brooms
  let T3 = Date.parse('2026-12-08T12:15:00-08:00');
  const hubAmbOff = createHub(testConfig(), { now: () => T3 });
  const flyOn = createFly(hubAmbOff, { BROOM_ENABLED: '1' });
  hubAmbOff.attachFly(flyOn);
  const simAmbOff = createAmbientSim(hubAmbOff, { AMBIENT_SEED: '11', BROOM_ENABLED: '1', AMBIENT_BROOM: '0' }, { now: () => T3 });
  const b0 = [...simAmbOff.bots()][0];
  assert.equal(simAmbOff._startFlight(b0, dest), false, '_startFlight blocked when AMBIENT_BROOM=0');
  let anyFlyAmbOff = 0;
  for (let i = 0; i < 2000; i++) {
    T3 += 100; hubAmbOff.tickOnce();
    for (const b of simAmbOff.bots()) if (b.mode === 'broom' || b.meta?.broom) anyFlyAmbOff++;
  }
  assert.equal(anyFlyAmbOff, 0, 'zero bot flights when AMBIENT_BROOM=0');
  assert.equal(flyOn.stats.mounts, 0);
  simAmbOff.close();
  flyOn.close();
});

test('PEOPLE 2 (brooms): exact Euclidean clearance closes thin roofs, corners, landmark solids, water edges, and pad hover gaps', () => {
  // 1. Thin landmark solid (66.319375, 565.91975, top 19.29 m)
  assert.ok(C.obstacleTopAt(66.319375, 565.91975, 1.8) >= 19.28, 'exact solid top within 1.8 m');
  assert.ok(C.flightFloorAt(66.319375, 565.91975, 1.8) >= 21.08, 'obsGrid covers thin landmark solid');

  // 2. Building corner w1248871224 (-379.8, -299.8, 1.03 m outside wall, roof 60.7 m)
  assert.ok(C.obstacleTopAt(-379.8, -299.8, 1.8) >= 60.6, 'exact building corner clearance');
  assert.ok(C.flightFloorAt(-379.8, -299.8, 1.8) >= 62.4, 'obsGrid covers building corner');

  // 3. Thin ring roof r5295043 (vertices & edge midpoints)
  const worldRaw = JSON.parse(readFileSync(path.join(HERE, '../../../public/data/world.json'), 'utf8'));
  const r529 = worldRaw.buildings.find((b) => b.id === 'r5295043');
  assert.ok(r529 && Array.isArray(r529.fp) && r529.fp.length >= 3, 'r5295043 exists in world.json');
  const r529Top = Math.max(r529.top ?? -Infinity, r529.eave ?? -Infinity);
  for (let i = 0; i < r529.fp.length; i++) {
    const [x0, z0] = r529.fp[i], [x1, z1] = r529.fp[(i + 1) % r529.fp.length];
    for (const frac of [0, 0.5]) {
      const x = x0 + (x1 - x0) * frac, z = z0 + (z1 - z0) * frac;
      assert.ok(C.flightFloorAt(x, z, 1.8) >= r529Top + 1.79, `r5295043 point (${x.toFixed(1)}, ${z.toFixed(1)}) clears roof`);
    }
  }

  // 4. Water edge (-38.79, 540.63) keeps 1.2 m water cushion
  const gWet = C.heightAt(-38.79, 540.63);
  assert.ok(C.flightFloorAt(-38.79, 540.63, 1.8) >= gWet + 1.19, 'waterGrid covers wet edge');

  // 5. Previously leaky pads (sub-3m node 7917, hover-forever node 7882, low-solid node 11654) are rejected
  assert.equal(C.canTakeoffAt(C.nodes[7917].x, C.nodes[7917].z), false, 'node 7917 rejected (<3 m from building)');
  assert.equal(C.canTakeoffAt(C.nodes[7882].x, C.nodes[7882].z), false, 'node 7882 rejected (no takeoff/touchdown gap)');
  assert.equal(C.canTakeoffAt(C.nodes[11654].x, C.nodes[11654].z), false, 'node 11654 rejected (<3 m from low landmark solid)');

  // 6. Exhaustive invariant across every approved pad: strict >3.0 m horizontal clearance (any solid height) and
  //    center + 1.19 m arrival ring strictly >1.8 m clear of every building and landmark solid
  let approved = 0, padSolidFails = 0, hoverFails = 0, ringFails = 0;
  for (const idx of C.live) {
    const n = C.nodes[idx];
    if (!C.canTakeoffAt(n.x, n.z)) continue;
    approved++;
    if (C.obstacleTopAt(n.x, n.z, 3.0) !== -Infinity) padSolidFails++;
    if (C.obstacleTopAt(n.x, n.z, 1.8) !== -Infinity) hoverFails++;
    for (const [dx, dz] of [[1.19, 0], [-1.19, 0], [0, 1.19], [0, -1.19], [0.84, 0.84], [-0.84, -0.84]]) {
      if (C.obstacleTopAt(n.x + dx, n.z + dz, 1.8) !== -Infinity) { ringFails++; break; }
    }
  }
  assert.ok(approved > 5000, `expected >5000 open-sky pads, got ${approved}`);
  assert.equal(padSolidFails, 0, 'zero approved pads within 3.0 m horizontally of any building or landmark solid');
  assert.equal(hoverFails, 0, 'zero approved pads can hover forever over center');
  assert.equal(ringFails, 0, 'zero approved pads fail 1.8 m clearance anywhere inside 1.2 m arrival ring');
});

test('PEOPLE 2 (brooms): detaching or replacing hub.fly mid-flight clears old relay, avoids false arrival, and descends legally', () => {
  // Part A: Immediate detach right after mounting at The Quad must NOT record a false arrival at a distant destination
  {
    let T0 = Date.parse('2026-12-08T12:15:00-08:00');
    const hub0 = createHub(testConfig(), { now: () => T0 });
    const fly0 = createFly(hub0, { BROOM_ENABLED: '1' });
    hub0.attachFly(fly0);
    const sim0 = createAmbientSim(hub0, { AMBIENT_SEED: '23', AMBIENT_MIN: '0', AMBIENT_MAX: '0', BROOM_ENABLED: '1' }, { now: () => T0, warm: false });
    const quad = C.placeByName.get('The Quad');
    const farDest = C.placeByName.get('Mathewson-IGT Knowledge Center') || C.places.find((p) => p.flyNode >= 0 && p !== quad);
    const qn = C.nodes[quad.flyNode >= 0 ? quad.flyNode : quad.node];
    const b0 = sim0._arrive({ x: qn.x, z: qn.z });
    assert.equal(sim0._startFlight(b0, farDest, { force: true }), true);
    hub0.attachFly(null);
    T0 += 100;
    hub0.tickOnce();
    assert.equal(fly0.isFlying(b0.id), false, 'old relay cleared on immediate detach');
    assert.equal(b0.mode, 'walk', 'grounded takeoff aborts cleanly to walk');
    assert.notEqual(b0.here, farDest.name, 'aborted takeoff must NOT claim arrival at distant destination');
    sim0.close();
    fly0.close();
  }

  // Part B: Replacing hub.fly with another live relay mid-flight over a building retires oldFly, aborts, and lands legally
  let T = Date.parse('2026-12-08T12:15:00-08:00');
  const hub = createHub(testConfig(), { now: () => T });
  const oldFly = createFly(hub, { BROOM_ENABLED: '1' });
  const newFly = createFly(hub, { BROOM_ENABLED: '1' });
  hub.attachFly(oldFly);
  const sim = createAmbientSim(hub, { AMBIENT_SEED: '23', AMBIENT_MIN: '0', AMBIENT_MAX: '0', BROOM_ENABLED: '1' }, { now: () => T, warm: false });

  // Pick two open-sky places whose direct flight line passes over a building footprint
  let pair = null;
  const openPlaces = C.places.filter((p) => p.flyNode >= 0);
  for (let i = 0; i < openPlaces.length && !pair; i++) {
    const a = C.nodes[openPlaces[i].flyNode];
    for (let j = i + 1; j < openPlaces.length && !pair; j++) {
      const b = C.nodes[openPlaces[j].flyNode];
      const d = Math.hypot(b.x - a.x, b.z - a.z);
      if (d < 90 || d > 260) continue;
      for (let k = 2; k <= 8; k++) {
        const mx = a.x + (b.x - a.x) * (k / 10);
        const mz = a.z + (b.z - a.z) * (k / 10);
        if (C.inBuilding(mx, mz)) { pair = { start: a, dest: openPlaces[j] }; break; }
      }
    }
  }
  assert.ok(pair, 'found flight pair crossing a campus building');

  const bot = sim._arrive({ x: pair.start.x, z: pair.start.z });
  assert.equal(sim._startFlight(bot, pair.dest, { force: true, cruiseAgl: 14, cruiseSpeed: 12 }), true);
  assert.equal(oldFly.isFlying(bot.id), true);

  const mv = createMover();
  let swappedOverBuilding = false;
  let solidHits = 0, antiCheatHits = 0;

  try {
    for (let i = 0; i < 600; i++) {
      T += 100;
      hub.tickOnce();
      const e = bot.entry;
      const g = C.heightAt(bot.pos.x, bot.pos.z);
      if (bot.mode === 'broom') {
        if (bot.pos.y > g + 0.2 && C.inSolid3D(bot.pos.x, bot.pos.y, bot.pos.z)) solidHits++;
      } else if (C.inside(bot.pos.x, bot.pos.z)) {
        solidHits++;
      }
      const res = applyState(mv, { x: e.x, y: e.y, z: e.z, heading: e.heading, speed: e.speed, state: e.state }, T);
      if (res.corrected) antiCheatHits++;

      if (!swappedOverBuilding && bot.mode === 'broom' && C.inBuilding(bot.pos.x, bot.pos.z) && bot.pos.y > g + 5) {
        hub.attachFly(newFly);
        swappedOverBuilding = true;
        // One tick after replacement: old relay cleared immediately, new relay untouched, bot starts abort descent
        T += 100;
        hub.tickOnce();
        assert.equal(oldFly.isFlying(bot.id), false, 'replaced oldFly relay cleared immediately');
        assert.equal(newFly.isFlying(bot.id), false, 'newFly does not falsely track orphaned flight');
        assert.equal(bot._s.task?.abortLanding, true, 'relay replacement triggers abortLanding');
        assert.equal(bot.mode, 'broom', 'bot executes legal abort descent instead of snapping into building roof');
        const e2 = bot.entry;
        if (applyState(mv, { x: e2.x, y: e2.y, z: e2.z, heading: e2.heading, speed: e2.speed, state: e2.state }, T).corrected) antiCheatHits++;
        if (C.inSolid3D(bot.pos.x, bot.pos.y, bot.pos.z)) solidHits++;
      } else if (swappedOverBuilding && bot.mode !== 'broom') {
        break;
      }
    }
  } finally {
    sim.close();
    oldFly.close();
    newFly.close();
  }

  assert.equal(swappedOverBuilding, true, 'replaced hub.fly while airborne strictly over a building');
  assert.equal(bot.mode, 'walk', 'bot completed legal abort descent onto walkable ground');
  assert.equal(oldFly.isFlying(bot.id), false);
  assert.equal(newFly.isFlying(bot.id), false);
  assert.notEqual(bot.here, pair.dest.name, 'aborted flight does not falsely mark unreached destination');
  assert.equal(solidHits, 0, 'zero building/solid penetrations during abort descent');
  assert.equal(antiCheatHits, 0, 'zero movement anti-cheat corrections during abort descent');
  assert.equal(C.blocked(bot.pos.x, bot.pos.z), false, 'landed on open walkable ground');
  assert.equal(C.obstacleTopAt(bot.pos.x, bot.pos.z, 1.8), -Infinity, 'landed strictly >1.8 m clear of roofs/solids');
  assert.ok(bot.entry.speed <= SPEEDS.run + 1e-9, `post-dismount speed bounded (${bot.entry.speed})`);
});
