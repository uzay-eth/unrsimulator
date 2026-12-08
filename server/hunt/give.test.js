// Wave 3B story: finds handed in to a quest giver leave the bag (`give`, STORY_ENABLED=1), and nothing else changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openHuntStore } from './store.js';
import { GIVE_KINDS, GIVE_MAX } from './index.js';
import { huntServer, player, walkTo, spots } from './testkit.js';

const T = spots();
const lonely = T.spots.filter((s) => s.tier === 'common').filter((s) => T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));

test('store.give: takes at most what the bag holds, drops an emptied row, never touches points; a merged holder takes nothing', () => {
  const store = openHuntStore({ file: ':memory:' });
  const g = store.createGuest('a'.repeat(43));
  const id = Number(g.id);
  store.q.itemAdd.run(id, 'crane', 5);
  store.q.itemAdd.run(id, 'feather', 1);
  store.q.addPoints.run(9, id);
  assert.deepEqual(store.give(id, 'crane', 3), { ok: true, taken: 3, n: 2 });
  assert.equal(store.bag(id, '', []).items.crane, 2);
  assert.deepEqual(store.give(id, 'crane', 5), { ok: true, taken: 2, n: 0 });
  assert.equal(store.bag(id, '', []).items.crane, undefined, 'an emptied row is gone');
  assert.deepEqual(store.give(id, 'crane', 3), { ok: true, taken: 0, n: 0 });
  assert.equal(store.bag(id, '', []).items.feather, 1, 'other kinds stay');
  assert.equal(store.bag(id, '', []).points, 9, 'points stay');
  const acct = store.account('AAAAAAAAAAAA', 'Owl');
  store.q.itemAdd.run(id, 'cone', 2);
  store.merge(id, Number(acct.id));
  assert.deepEqual(store.give(id, 'cone', 1), { ok: false }, 'a merged guest row takes nothing');
  assert.equal(store.bag(Number(acct.id), '', []).items.cone, 2, 'the account keeps what it got');
  store.close?.();
});

test('give kinds: common only, a few at a time', () => {
  assert.ok(GIVE_KINDS.includes('crane') && GIVE_KINDS.includes('pebble') && GIVE_KINDS.includes('cone'));
  assert.ok(!GIVE_KINDS.includes('feather') && !GIVE_KINDS.includes('postcard'), 'rare items count for Everything: never taken');
  assert.equal(GIVE_MAX, 10);
});

test('server without STORY_ENABLED: no story flag, give answers off and the bag stays', async (t) => {
  const srv = await huntServer(t);
  const a = await player(srv);
  assert.equal(a.w.hunt.story, undefined);
  const s = lonely[0];
  await walkTo(a, s);
  const f = a.findAt(s);
  assert.ok(f);
  a.send({ t: 'pick', k: f.k });
  const got = await a.type('got');
  assert.equal(got.bag.items[s.kind], 1);
  a.send({ t: 'give', kind: s.kind, n: 1 });
  const e = await a.next((x) => x.t === 'err' && x.code === 'give', 3000);
  assert.equal(e.why, 'off');
  a.send({ t: 'bag' });
  const bag = await a.next((x) => x.t === 'bag', 3000);
  assert.equal(bag.bag.items[s.kind], 1);
});

test('server with STORY_ENABLED=1: story flag; give takes the find from every tab of the holder; bad shapes are refused', async (t) => {
  const srv = await huntServer(t, { env: { STORY_ENABLED: '1' } });
  const a = await player(srv);
  assert.equal(a.w.hunt.story, true);
  const s = lonely[0];
  await walkTo(a, s);
  const f = a.findAt(s);
  assert.ok(f);
  a.send({ t: 'pick', k: f.k });
  const got = await a.type('got');
  assert.equal(got.bag.items[s.kind], 1);
  const pointsBefore = got.bag.points;
  const b = await player(srv, { bag: a.w.bagToken }); // a second tab on the same bag
  assert.equal(b.w.hunt.bag.items[s.kind], 1);
  for (const bad of [{ kind: 'feather', n: 1 }, { kind: s.kind, n: 0 }, { kind: s.kind, n: 11 }, { kind: s.kind, n: 1.5 }, { kind: 7, n: 1 }]) {
    const n0 = a.frames.length;
    a.send({ t: 'give', ...bad });
    const e = await a.nextAfter(n0, (x) => x.t === 'err' && x.code === 'give', 3000);
    assert.equal(e.why, 'shape', JSON.stringify(bad));
  }
  const na = a.frames.length, nb = b.frames.length;
  a.send({ t: 'give', kind: s.kind, n: 3 });
  const bagA = await a.nextAfter(na, (x) => x.t === 'bag', 3000);
  const bagB = await b.nextAfter(nb, (x) => x.t === 'bag', 3000);
  assert.equal(bagA.bag.items[s.kind], undefined, 'asked for 3, the bag held 1: it is empty now');
  assert.equal(bagB.bag.items[s.kind], undefined, 'the other tab sees it too');
  assert.equal(bagA.bag.points, pointsBefore, 'points stay');
  assert.ok(bagA.bag.found.length >= 1, 'what was found stays found');
});

// review rounds 34-35: the year server takes a handed-in collect's finds itself (server/year takeFinds -> hunt.takeItems),
// all of them or none, before it records the quest; finds taken for a quest it then could not record go back (returnItems)
test('takeItems (year, STORY): all the finds or none, every tab gets the new bag; returnItems puts them back; no holder takes nothing', async (t) => {
  const srv = await huntServer(t, { env: { STORY_ENABLED: '1' } });
  const a = await player(srv);
  const s = lonely[0];
  await walkTo(a, s);
  const f = a.findAt(s);
  assert.ok(f);
  a.send({ t: 'pick', k: f.k });
  const got = await a.type('got');
  assert.equal(got.bag.items[s.kind], 1);
  const b = await player(srv, { bag: a.w.bagToken }); // a second tab on the same bag
  const hub = srv.hub || srv.srv?.hub;
  const conn = [...hub.conns.values()].find((c) => c.id === a.w.id);
  assert.ok(conn, 'the server connection of tab a');
  assert.equal(hub.hunt.takeItems(conn, s.kind, 0), 0, 'a bad count takes nothing');
  assert.equal(hub.hunt.takeItems(conn, s.kind, 3), 0, 'asked for 3, the bag holds 1: nothing taken');
  assert.equal(hub.hunt.itemCount(conn, s.kind), 1, 'the one find stays');
  let na = a.frames.length, nb = b.frames.length;
  assert.equal(hub.hunt.takeItems(conn, s.kind, 1), 1, 'asked for 1, the bag holds 1');
  let bagA = await a.nextAfter(na, (x) => x.t === 'bag', 3000);
  let bagB = await b.nextAfter(nb, (x) => x.t === 'bag', 3000);
  assert.equal(bagA.bag.items[s.kind], undefined);
  assert.equal(bagB.bag.items[s.kind], undefined, 'the other tab sees it too');
  assert.equal(bagA.bag.points, got.bag.points, 'points stay');
  assert.equal(hub.hunt.takeItems(conn, s.kind, 1), 0, 'nothing left to take');
  na = a.frames.length; nb = b.frames.length;
  assert.equal(hub.hunt.returnItems(conn, s.kind, 1), true, 'put back');
  bagA = await a.nextAfter(na, (x) => x.t === 'bag', 3000);
  bagB = await b.nextAfter(nb, (x) => x.t === 'bag', 3000);
  assert.equal(bagA.bag.items[s.kind], 1, 'the find is back');
  assert.equal(bagB.bag.items[s.kind], 1, 'on the other tab too');
  assert.equal(bagA.bag.points, got.bag.points, 'points stay');
  assert.equal(hub.hunt.returnItems(conn, s.kind, 0), false, 'a bad count puts nothing back');
  assert.equal(hub.hunt.takeItems({ meta: {} }, s.kind, 1), 0, 'no holder: nothing');
  assert.equal(hub.hunt.returnItems({ meta: {} }, s.kind, 1), false, 'no holder: nothing');
});
