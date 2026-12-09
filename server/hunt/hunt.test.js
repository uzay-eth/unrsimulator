// The hunt on a real server: delivery, pickups and anti-cheat checks (docs/HUNT.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huntServer, player, signIn, walkTo, spots, fakeClock, LOOK, sleep, POLICY_MODES, modeOpts, lastPick, showsFlaggedPath } from './testkit.js';
import { WAIT_MS } from '../core/testkit.js';
import { campus } from '../ambient/sim/index.js';
import { HUNT_SEE_M } from '../../shared/hunt.js';

const T = spots();
const C = campus();
const common = T.spots.filter((s) => s.tier === 'common');
// spots with nobody else within 60 m (one find in view, simpler assertions)
const lonely = common.filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const pickErr = (c, k) => c.next((f) => f.t === 'err' && f.code === 'pick' && f.k === k, WAIT_MS); // a deadline for an answer that must come (issue #44)

test('welcome: hunt payload and a guest bag token; the same token keeps the bag, a bad one gets a new token', async (t) => {
  const srv = await huntServer(t);
  const a = await player(srv);
  assert.equal(a.w.hunt.on, true);
  assert.equal(a.w.hunt.season, null);
  assert.deepEqual(a.w.hunt.bag.items, {});
  assert.match(a.w.bagToken, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(a.w.features.auth, true, 'AUTH_ENABLED=1: sign-in offered while chat and PMs are off');
  assert.equal(a.w.features.chat, false);
  const s = lonely[0];
  await walkTo(a, s);
  const f = a.findAt(s);
  assert.ok(f, 'the find is sent near it');
  a.send({ t: 'pick', k: f.k });
  const got = await a.type('got');
  assert.equal(got.kind, s.kind); assert.equal(got.n, 1); assert.equal(got.points, 1);
  assert.equal(got.bag.items[s.kind], 1);
  assert.equal(got.bag.found[0].place, s.place);
  assert.equal(got.bag.found[0].x, undefined, 'no coordinates in the bag');
  const b = await player(srv, { bag: a.w.bagToken });
  assert.equal(b.w.bagToken, undefined, 'known token: no new one');
  assert.equal(b.w.hunt.bag.items[s.kind], 1);
  const c = await player(srv, { bag: 'not a token' });
  assert.match(c.w.bagToken, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(c.w.hunt.bag.items, {});
});

test('cheat: ask for far spots - nothing beyond HUNT_SEE_M of the accepted position is ever sent', async (t) => {
  const srv = await huntServer(t);
  const a = await player(srv);
  const s = lonely[1];
  const accepted = [];
  a.ws.on('message', (d, bin) => { if (!bin) { const f = JSON.parse(String(d)); if (f.t === 'you') accepted.push({ x: f.p[0], z: f.p[2] }); } });
  // spawn next to a find, then claim a position 300 m away (clamped by the movement code), then ask for everything
  a.state(s.x + 3, s.y, s.z);
  await sleep(80);
  const farSpot = T.spots.find((o) => far(o, s) > 250 && far(o, s) < 400);
  a.state(farSpot.x, s.y, farSpot.z); // at the start's height: a 10 m rise in one state would be a jump (vertical.js)
  await sleep(80);
  for (const m of [{ t: 'bag' }, { t: 'standing' }, { t: 'pick', k: 'x'.repeat(12) }, { t: 'finds' }, { t: 'pick', k: farSpot.id }]) a.send(m);
  await sleep(250);
  const sent = [...a.finds().values()];
  assert.ok(sent.length >= 1);
  const positions = [{ x: s.x + 3, z: s.z }, ...accepted];
  for (const f of sent) assert.ok(positions.some((p) => far(f, p) <= HUNT_SEE_M + 0.2), `find at ${f.x},${f.z} not near an accepted position`);
  // no text frame anywhere carries the coordinates or the id of a spot farther than HUNT_SEE_M from every accepted position
  const hidden = T.spots.filter((o) => positions.every((p) => far(o, p) > HUNT_SEE_M + 4));
  // (err frames only echo the client's own k back)
  const text = a.frames.filter((f) => !f.bin && f.t !== 'err').map((f) => JSON.stringify(f)).join('\n');
  for (const o of hidden) {
    assert.ok(!text.includes(o.id), `spot id ${o.id} leaked`);
    assert.ok(!text.includes(`"x":${Math.round(o.x * 10) / 10},`) || !text.includes(`"z":${Math.round(o.z * 10) / 10}`), `coordinates of ${o.id} leaked`);
  }
  assert.ok(!a.frames.some((f) => f.t === 'got'));
  const errs = a.frames.filter((f) => f.t === 'err' && f.code === 'pick');
  assert.ok(errs.every((e) => e.why === 'gone'), 'unknown tokens and spot ids: gone');
});

test('cheat: replay a pick, and pick with a token from another connection: nothing gained', async (t) => {
  const srv = await huntServer(t);
  const s = lonely[2];
  const a = await player(srv), b = await player(srv);
  await walkTo(a, s);
  await walkTo(b, s);
  const ka = a.findAt(s).k, kb = b.findAt(s).k;
  assert.notEqual(ka, kb, 'tokens are per connection');
  b.send({ t: 'pick', k: ka }); // a's token on b's connection
  assert.equal((await pickErr(b, ka)).why, 'gone');
  a.send({ t: 'pick', k: ka });
  const got = await a.type('got');
  assert.equal(got.n, 1);
  await sleep(600); // past the 2-per-second limit
  a.send({ t: 'pick', k: ka }); // replay
  assert.equal((await pickErr(a, ka)).why, 'gone');
  a.send(JSON.stringify({ t: 'pick', k: ka })); // duplicate frame
  await sleep(200);
  assert.equal(a.count((f) => f.t === 'got'), 1);
  // b is another holder: the same spot is still there for b (per-holder availability, nothing to grief)
  b.send({ t: 'pick', k: kb });
  assert.equal((await b.type('got')).n, 1);
  // a new connection with a's bag does not see the spot again today
  const a2 = await player(srv, { bag: a.w.bagToken });
  await walkTo(a2, s);
  assert.equal(a2.findAt(s), null);
  assert.equal(a2.w.hunt.bag.items[s.kind], 1);
});

test('cheat: teleport (or reconnect) next to a find, zig-zag on the spot: no finds and no pick until 20 m net and 1.5 s', async (t) => {
  const srv = await huntServer(t, { huntOpts: { afterJumpMs: 1500 } });
  // a lonely find with a clear straight line through it (the table follows the seed's generator: pick by property)
  const clearAt = (x) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => C.segmentClear(x.x - dx * 11, x.z - dz * 11, x.x + dx * 22, x.z + dz * 22, 0.5));
  const s = lonely.slice(3).find(clearAt);
  const a = await player(srv);
  // spawn right at the find (the first state of a connection is accepted anywhere: a reconnect is a teleport):
  // nothing is sent there (the radar: a spawn or a teleport must not show the finds around a point at once)
  a.state(s.x, s.y, s.z);
  await sleep(200);
  assert.equal(a.findAt(s), null, 'no finds right after a spawn');
  a.send({ t: 'pick', k: 'A'.repeat(12) });
  assert.equal((await pickErr(a, 'A'.repeat(12))).why, 'gone');
  // a zig-zag of +-10.2 m on the spot for 2 s: 40 m of path, 10.2 m net from the spawn: still nothing
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => C.segmentClear(s.x - dx * 11, s.z - dz * 11, s.x + dx * 22, s.z + dz * 22, 0.5));
  for (let i = 0; i < 20; i++) {
    const f = i % 2 ? 1 : -1;
    a.state(s.x + dirs[0] * 10.2 * f, s.y, s.z + dirs[1] * 10.2 * f);
    await sleep(100);
  }
  a.state(s.x, s.y, s.z);
  await sleep(200);
  assert.equal(a.findAt(s), null, 'a zig-zag on the spot does not clear the travel rule');
  assert.equal(a.count((f) => f.t === 'finds'), 0);
  // a search teleport away and back: the anchor moves with it, still nothing
  const away = { x: s.x + dirs[0] * 25, z: s.z + dirs[1] * 25 };
  a.send({ t: 'tp', to: [away.x, away.z] });
  await sleep(50);
  a.state(away.x, C.heightAt(away.x, away.z), away.z);
  await sleep(2100); // teleport cooldown
  a.send({ t: 'tp', to: [s.x, s.z] });
  await sleep(50);
  a.state(s.x, s.y, s.z);
  await sleep(200);
  assert.equal(a.findAt(s), null, 'no finds after a teleport next to it');
  // 20.4 m in one burst right after a jump (the movement budget allows it) and back: far enough, but too soon
  const b = await player(srv);
  const sx = s.x + dirs[0] * 20.4, sz = s.z + dirs[1] * 20.4;
  b.state(sx, C.heightAt(sx, sz), sz);
  await sleep(20);
  b.state(s.x, s.y, s.z);
  await sleep(150);
  assert.equal(b.findAt(s), null, '20.4 m net but < 1.5 s since the spawn: nothing yet');
  // the time passes without another state: the find arrives on its own
  const f = await b.next((m) => m.t === 'finds' && m.add.some((x) => Math.abs(x.x - s.x) < 0.11 && Math.abs(x.z - s.z) < 0.11), 3000);
  assert.ok(f);
  b.send({ t: 'pick', k: b.findAt(s).k });
  assert.equal((await b.type('got')).kind, s.kind, 'after the wait the net distance counts');
  // a teleport withdraws every find the connection holds (its tokens die with it)
  const c = await player(srv);
  const s2 = lonely[10];
  await walkTo(c, s2);
  if (!c.findAt(s2)) await c.next((m) => m.t === 'finds' && m.add.some((x) => Math.abs(x.x - s2.x) < 0.11), 3000);
  const k2 = c.findAt(s2).k;
  await sleep(2100);
  c.send({ t: 'tp', to: [s2.x + 3, s2.z] });
  await sleep(50);
  c.state(s2.x + 3, C.heightAt(s2.x + 3, s2.z), s2.z);
  await c.next((m) => m.t === 'finds' && m.del.includes(k2), 2000);
  c.state(s2.x, s2.y, s2.z);
  await sleep(60);
  c.send({ t: 'pick', k: k2 });
  assert.equal((await pickErr(c, k2)).why, 'gone');
});

test('cheat: speed - states faster than the controller allows are clamped, the pick uses the clamped position', async (t) => {
  const srv = await huntServer(t);
  const s = lonely[4];
  const a = await player(srv);
  // spawn 36 m away on a clear line, within sight of the find
  const d = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => C.segmentClear(s.x, s.z, s.x + dx * 37, s.z + dz * 37, 0.5));
  const sx = s.x + d[0] * 36, sz = s.z + d[1] * 36;
  a.state(sx, C.heightAt(sx, sz), sz);
  await sleep(1100); // the distance budget is full again (20.5 m)
  a.state(s.x, s.y, s.z); // a 36 m jump in one state
  const you = await a.type('you');
  assert.ok(far({ x: you.p[0], z: you.p[2] }, s) > 14, `clamped to ${you.p} (not the claimed spot)`);
  const k = (await a.findWait(s)).k;
  a.send({ t: 'pick', k });
  assert.equal((await pickErr(a, k)).why, 'far');
  assert.equal(a.count((f) => f.t === 'got'), 0);
});

for (const mode of POLICY_MODES) test(`cheat: pick from 3 m away, from above, and more than 2 picks per second [${mode === 'season' ? 'season active' : 'no season'}]`, async (t) => {
  const srv = await huntServer(t, modeOpts(mode));
  const s = lonely[5];
  const a = await player(srv);
  await walkTo(a, s);
  let k = a.findAt(s).k;
  const C3 = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => !C.inside(s.x + dx * 3, s.z + dz * 3));
  a.state(s.x + C3[0] * 3, s.y, s.z + C3[1] * 3);
  await sleep(60);
  a.send({ t: 'pick', k });
  const e = await pickErr(a, k);
  assert.equal(e.why, 'far', '3 m is out of reach (2.5 m)');
  await sleep(600);
  // right above it, 2.9 m up (within the 3 m vertical reach): higher than a jump from the ground, so the rise itself
  // is a foul (server/hunt/vertical.js: the find is withdrawn at once); before HF4 it answered 'air'
  for (const dy of [1, 2, 2.9]) { a.state(s.x, s.y + dy, s.z); await sleep(40); }
  const nPick = a.frames.length;
  a.send({ t: 'pick', k });
  // the server's answer to this pick (a 'got' or a pick error), not a fixed 300 ms: on a loaded machine the answer
  // came later than that and the test read the frames too early (issue #44)
  await a.nextAfter(nPick, (f) => f.k === k && (f.t === 'got' || (f.t === 'err' && f.code === 'pick')), WAIT_MS);
  if (mode === 'flag') {
    // no season (fix/hunt-flags): the rise is only flagged and a pick from 2.9 m up scores, flagged with its path
    assert.equal(a.frames.filter((f) => f.t === 'got').at(-1)?.k, k, 'no season: the pick from up there scores');
    const { path, report } = lastPick(srv);
    assert.ok(path.checks.rise > 0 && path.checks.air > 0, JSON.stringify(path.checks));
    assert.ok(report.flags.airborne > 0 && report.flags['unsupported-rise'] > 0 && showsFlaggedPath(report), report.lines.join('\n'));
    return;
  }
  assert.equal(a.frames.filter((f) => f.t === 'err' && f.code === 'pick' && f.k === k).at(-1).why, 'gone', '2.9 m above the surface: a jump, the find withdrawn');
  for (const dy of [2, 1, 0]) { a.state(s.x, s.y + dy, s.z); await sleep(40); }
  // the travel rule again: 22 m away along a clear line and back
  const [ox, oz] = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dz]) => C.segmentClear(s.x, s.z, s.x + dx * 22, s.z + dz * 22, 0.5));
  for (let i = 1; i <= 14; i++) { const f = i / 14; a.state(s.x + ox * 22 * f, C.heightAt(s.x + ox * 22 * f, s.z + oz * 22 * f), s.z + oz * 22 * f); await sleep(100); }
  for (let i = 13; i >= 0; i--) { const f = i / 14; a.state(s.x + ox * 22 * f, i === 0 ? s.y : C.heightAt(s.x + ox * 22 * f, s.z + oz * 22 * f), s.z + oz * 22 * f); await sleep(100); }
  k = (await a.findWait(s, 2000)).k;
  await sleep(1100);
  const nJunk = a.frames.length;
  for (let i = 0; i < 3; i++) a.send({ t: 'pick', k: `junk${i}` });
  await a.nextAfter(nJunk, (f) => f.t === 'err' && f.code === 'pick' && f.k === 'junk2', WAIT_MS); // all three answered, not a fixed 200 ms
  const whys = a.frames.filter((f) => f.t === 'err' && f.code === 'pick' && /^junk/.test(f.k)).map((f) => f.why);
  assert.deepEqual(whys, ['gone', 'gone', 'rate']);
  // within reach: a pick slightly early waits for the next accepted states
  await sleep(1100);
  a.state(s.x + C3[0] * 3, s.y, s.z + C3[1] * 3);
  await sleep(60);
  a.send({ t: 'pick', k });
  a.state(s.x + C3[0] * 1, s.y, s.z + C3[1] * 1);
  assert.equal((await a.type('got')).kind, s.kind);
});

test('pickup effect: nearby players get the same fx, far ones nothing; a find is per holder', async (t) => {
  const srv = await huntServer(t);
  const s = lonely[6];
  const a = await player(srv), near = await player(srv), farP = await player(srv);
  near.state(s.x + 10, C.heightAt(s.x + 10, s.z), s.z);
  farP.state(s.x + 200, C.heightAt(s.x + 200, s.z), s.z);
  await walkTo(a, s);
  a.send({ t: 'pick', k: a.findAt(s).k });
  await a.type('got');
  const fx = await near.type('fx');
  assert.deepEqual(Object.keys(fx).sort(), ['e', 'id', 'kind', 't', 'x', 'y', 'z']);
  assert.equal(fx.id, a.w.id); assert.equal(fx.kind, s.kind); assert.equal(fx.e, 'pick');
  await sleep(100);
  assert.equal(farP.count((f) => f.t === 'fx'), 0);
  assert.equal(a.count((f) => f.t === 'fx'), 0, 'not to the picker');
});

test('look clamp: colourway 4/5, saddle cloths and gold trim only when unlocked (hello and look updates)', async (t) => {
  const srv = await huntServer(t);
  const fancy = { ...LOOK, style: 'adventurer', colorway: 4, saddle: 1, trim: 1 };
  const obs = await player(srv);
  obs.state(100, C.heightAt(100, 500), 500);
  const a = await player(srv, { look: fancy });
  a.state(101, C.heightAt(101, 500), 500);
  const j = await obs.next((f) => f.t === 'join' && f.id === a.w.id);
  assert.equal(j.look.colorway, 0); assert.equal(j.look.saddle, -1); assert.equal(j.look.trim, 0);
  a.send({ t: 'look', look: { ...fancy, colorway: 5 } });
  const j2 = await obs.next((f) => f.t === 'join' && f.id === a.w.id && obs.frames.indexOf(f) > obs.frames.indexOf(j));
  assert.equal(j2.look.colorway, 0); assert.equal(j2.look.saddle, -1); assert.equal(j2.look.trim, 0);
  // an account that has the unlocks wears them (unlocked while none of its connections is online)
  const ok = await signIn(a, 'looker@unr.edu');
  await a.close();
  await sleep(50);
  const hunt = srv.hub.hunt;
  const h = hunt.store.account(ok.account.pid, ok.account.name);
  for (const u of ['colorway:4', 'saddle:1', 'trim:1']) hunt.store.q.unlockAdd.run(h.id, u, Date.now());
  const b = await player(srv, { look: fancy, auth: ok.token });
  b.state(102, C.heightAt(102, 500), 500);
  const j3 = await obs.next((f) => f.t === 'join' && f.id === b.w.id);
  assert.equal(j3.look.colorway, 4); assert.equal(j3.look.saddle, 1); assert.equal(j3.look.trim, 1);
  b.send({ t: 'look', look: { ...fancy, colorway: 5, saddle: 2 } }); // not unlocked: back to the defaults
  const j4 = await obs.next((f) => f.t === 'join' && f.id === b.w.id && obs.frames.indexOf(f) > obs.frames.indexOf(j3));
  assert.equal(j4.look.colorway, 0); assert.equal(j4.look.saddle, -1); assert.equal(j4.look.trim, 1);
});

test('sign-in merge: two guest bags into one account, each exactly once; a merged token is retired', async (t) => {
  const srv = await huntServer(t);
  const [s1, s2] = [lonely[7], lonely[8]];
  const g1 = await player(srv), g2 = await player(srv);
  await walkTo(g1, s1); g1.send({ t: 'pick', k: g1.findAt(s1).k }); await g1.type('got');
  await walkTo(g2, s2); g2.send({ t: 'pick', k: g2.findAt(s2).k }); await g2.type('got');
  // the same guest bag open in a second tab
  const g1b = await player(srv, { bag: g1.w.bagToken });
  const n1 = g1.frames.length;
  const ok = await signIn(g1, 'merger@unr.edu');
  const h1 = await g1.nextAfter(n1, (f) => f.t === 'hunt');
  assert.equal(h1.hunt === undefined && h1.bag.items[s1.kind] >= 1, true);
  // the other tab of that bag is moved to a fresh bag of its own (the old token is retired)
  const moved = await g1b.next((f) => f.t === 'hunt' && typeof f.bagToken === 'string');
  assert.deepEqual(moved.bag.items, {});
  const n2 = g2.frames.length;
  await signIn(g2, 'merger@unr.edu');
  const h2 = await g2.nextAfter(n2, (f) => f.t === 'hunt');
  const total = (b) => Object.values(b.items).reduce((x, y) => x + y, 0);
  assert.equal(total(h2.bag), 2, 'both guest bags, once each');
  // replays of the merged tokens: a new empty bag, never the account's things again
  const r1 = await player(srv, { bag: g1.w.bagToken });
  assert.match(r1.w.bagToken, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(r1.w.hunt.bag.items, {});
  const r2 = await player(srv, { bag: g2.w.bagToken, auth: ok.token });
  assert.equal(total(r2.w.hunt.bag), 2, 'signing in again with a retired bag token merges nothing more');
  const st = srv.hub.hunt.store;
  assert.equal(Number(st.db.prepare("SELECT COUNT(*) n FROM holders WHERE kind='guest' AND merged_into IS NOT NULL").get().n), 2);
  const acc = st.q.byPid.get(ok.account.pid);
  assert.equal(Number(st.db.prepare('SELECT COUNT(*) n FROM pickups WHERE holder = ?').get(acc.id).n), 2, 'the guest pickup log moved with the bag');
  assert.equal(Number(st.db.prepare('SELECT COUNT(*) n FROM pickups WHERE holder = ? AND scored = 1').get(acc.id).n), 0, 'guest pickups never score');
});

test('a guest bag open in two tabs merges into the first account that signs in, never into two', async (t) => {
  const srv = await huntServer(t);
  const s = lonely[9];
  const g = await player(srv);
  await walkTo(g, s); g.send({ t: 'pick', k: g.findAt(s).k }); await g.type('got');
  const tab2 = await player(srv, { bag: g.w.bagToken });
  const n = tab2.frames.length;
  const [a, b] = await Promise.all([signIn(g, 'first@unr.edu'), signIn(tab2, 'second@unr.edu')]);
  await sleep(100);
  const st = srv.hub.hunt.store;
  const items = (pid) => Number(st.db.prepare('SELECT COALESCE(SUM(n),0) n FROM items WHERE holder = (SELECT id FROM holders WHERE pid = ?)').get(pid).n);
  assert.equal(items(a.account.pid) + items(b.account.pid), 1, 'exactly one account got the find');
  assert.ok(tab2.frames.slice(n).some((f) => f.t === 'hunt'));
});

test('hunt off: picks answer off; no finds are sent', async (t) => {
  const srv = await huntServer(t, { env: { HUNT_ENABLED: '0' } });
  const a = await player(srv);
  assert.equal(a.w.hunt.on, false);
  const s = lonely[0];
  await walkTo(a, s);
  assert.equal(a.count((f) => f.t === 'finds'), 0);
  a.send({ t: 'pick', k: 'abc' });
  assert.equal((await pickErr(a, 'abc')).why, 'off');
});

test('common finds come back at Reno midnight, rare ones on Monday 00:00 Reno, set pieces never within a season', async () => {
  const { createHunt } = await import('./index.js');
  const { openHuntStore } = await import('./store.js');
  const hub = { log() {}, conns: new Map(), bots: new Map(), broadcast() {}, send() {} };
  // Wednesday 2026-12-02 15:00 Reno (PST, UTC-8)
  const wed = Date.parse('2026-12-02T23:00:00Z');
  const season = { id: 's1', start: Date.parse('2026-12-01T08:00:00Z'), end: Date.parse('2026-12-20T08:00:00Z'), rule: 'points', text: '' };
  const h = createHunt(hub, {}, { spots: T, store: openHuntStore({ file: ':memory:' }), timers: false, season, now: () => wed });
  const av = h._internals.available;
  const c = { tier: 'common' }, r = { tier: 'rare' }, p = { tier: 'set' };
  assert.equal(av(c, wed - 3600000, wed), false, 'taken an hour ago');
  assert.equal(av(c, Date.parse('2026-12-02T07:59:00Z'), wed), true, 'taken 23:59 Reno the day before');
  assert.equal(av(c, Date.parse('2026-12-02T08:00:01Z'), wed), false, 'taken just after Reno midnight');
  assert.equal(av(r, Date.parse('2026-11-30T08:00:01Z'), wed), false, 'taken Monday 00:00:01 Reno this week');
  assert.equal(av(r, Date.parse('2026-11-30T07:59:00Z'), wed), true, 'taken Sunday 23:59 Reno');
  assert.equal(av(p, Date.parse('2026-12-01T09:00:00Z'), wed), false, 'set piece taken in this season');
  assert.equal(av(p, Date.parse('2026-11-25T09:00:00Z'), wed), true, 'set piece taken before the season');
  // DST: Sunday 2027-03-14 is the spring change; 2027-03-15 00:00 Reno is 07:00Z
  assert.equal(av(r, Date.parse('2027-03-15T06:59:00Z'), Date.parse('2027-03-15T07:00:30Z')), true);
  assert.equal(av(r, Date.parse('2027-03-15T07:00:10Z'), Date.parse('2027-03-15T07:00:30Z')), false);
  h.close();
});

test('default env (AUTH_ENABLED=0, chat and PMs off): sign-in is refused, features.auth is false', async (t) => {
  const srv = await huntServer(t, { env: { AUTH_ENABLED: '' } });
  const a = await player(srv);
  assert.equal(a.w.features.auth, false);
  a.send({ t: 'auth_start', email: 'someone@unr.edu' });
  const e = await a.next((f) => f.t === 'err' || f.t === 'auth');
  assert.equal(e.t, 'err'); assert.equal(e.code, 'disabled');
  a.send({ t: 'auth_code', email: 'someone@unr.edu', code: '123456' });
  await sleep(150);
  assert.ok(!a.frames.some((f) => f.t === 'auth'), 'no auth answer of any kind');
  // the hunt itself still runs for guests
  assert.equal(a.w.hunt.on, true);
  assert.match(a.w.bagToken, /^[A-Za-z0-9_-]{22}$/);
});
