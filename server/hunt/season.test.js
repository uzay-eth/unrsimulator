// Season, scoring and the standing: signed-in pickups inside the window only, both ranking rules, accounts only,
// and ambient players can never make a standing entry (docs/HUNT.md "Holders, sign-in and the standing").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { huntServer, player, signIn, walkTo, spots, fakeClock, sleep } from './testkit.js';
import { openHuntStore } from './store.js';
import { seasonConfig } from './index.js';
import { createAmbientSim } from '../ambient/sim/index.js';
import { campus } from '../ambient/sim/index.js';
import { SETS, SET_IDS, SET_BONUS, EVERYTHING_BONUS, EVERYTHING_UNLOCK, setById } from '../../shared/hunt.js';

const T = spots();
const NOBAN = { isBanned: () => null }; // nobody banned (the store refuses to rank without a ban check)
const C = campus();
const lonely = T.spots.filter((s) => s.tier === 'common' && T.spots.every((o) => o === s || Math.hypot(o.x - s.x, o.z - s.z) > 60));
const RARE = ['feather', 'lens', 'compass', 'postcard'];

// a pickup straight into the store (the ledger rules, without the network)
function pick(store, holder, s, at, { scoring = false, signedIn = true, seasonId = 's1' } = {}) {
  return store.pickup({
    holder, signedIn, spot: s, at, pos: { x: s.x, y: s.y, z: s.z }, season: { id: seasonId, key: seasonId, scoring },
    conn: 'test#1', ipHash: 'ip', session: null, path: { ms: 0 }, points: s.tier === 'set' ? 3 : s.tier === 'rare' ? 5 : 1,
    bonus: { set: SET_BONUS, everything: EVERYTHING_BONUS }, setIds: SET_IDS, rareKinds: RARE,
    unlockOf: (id) => setById(id)?.unlock, everythingUnlock: EVERYTHING_UNLOCK, available: () => true,
  });
}
const sp = (kind) => T.spots.find((s) => s.kind === kind);

test('season settings: empty by default, all three of id/start/end needed, rule points|first', () => {
  assert.equal(seasonConfig({}), null);
  assert.equal(seasonConfig({ SEASON_ID: 'x', SEASON_START: '2026-12-01T00:00:00Z' }), null);
  assert.equal(seasonConfig({ SEASON_ID: 'x', SEASON_START: '2026-12-02', SEASON_END: '2026-12-01' }), null);
  const s = seasonConfig({ SEASON_ID: 'fall-1', SEASON_START: '2026-12-01T08:00:00Z', SEASON_END: '2026-12-15T08:00:00Z', SEASON_RULE: 'first' });
  assert.equal(s.rule, 'first'); assert.equal(s.text, '');
  assert.equal(seasonConfig({ SEASON_ID: 'a', SEASON_START: '2026-12-01', SEASON_END: '2026-12-02', SEASON_RULE: 'other' }).rule, 'points');
});

test('season boundary: only signed-in pickups inside the window score; guests never; the standing has accounts only', async (t) => {
  const clock = fakeClock(Date.parse('2026-12-01T07:59:00Z'));
  const season = { id: 's1', start: Date.parse('2026-12-01T08:00:00Z'), end: Date.parse('2026-12-01T20:00:00Z'), rule: 'points', text: '' };
  const srv = await huntServer(t, { season, clock });
  const a0 = await player(srv);
  const { token } = await signIn(a0, 'scorer@unr.edu');
  const guest = await player(srv);
  const [s1, s2, s3, s4] = lonely;
  // each walk on a fresh signed-in connection (one connection cannot cross campus in one state: the movement clamp)
  const walkPick = async (s) => {
    const c = await player(srv, { auth: token });
    await walkTo(c, s);
    c.send({ t: 'pick', k: c.findAt(s).k });
    return c.type('got');
  };
  // before the start
  assert.equal((await walkPick(s1)).bag.seasonPoints, 0);
  // inside the window
  clock.t = season.start + 1000;
  assert.equal((await walkPick(s2)).bag.seasonPoints, 1);
  // a guest inside the window: in the bag, never scored
  await walkTo(guest, s3); guest.send({ t: 'pick', k: guest.findAt(s3).k });
  assert.equal((await guest.type('got')).bag.seasonPoints, 0);
  // after the end
  clock.t = season.end;
  assert.equal((await walkPick(s4)).bag.seasonPoints, 1);
  const a = await player(srv, { auth: token });
  a.send({ t: 'standing' });
  const st = await a.type('standing');
  assert.equal(st.season.id, 's1');
  assert.equal(st.top.length, 1, 'one account; the guest is not there');
  assert.equal(st.top[0].points, 1);
  assert.equal(st.me.rank, 1);
  guest.send({ t: 'standing' });
  assert.equal((await guest.type('standing')).me, null);
  const db = srv.hub.hunt.store.db;
  assert.equal(Number(db.prepare('SELECT COUNT(*) n FROM pickups WHERE scored = 1').get().n), 1);
  assert.equal(Number(db.prepare("SELECT COUNT(*) n FROM scores s JOIN holders h ON h.id = s.holder WHERE h.kind <> 'account'").get().n), 0);
});

test('ranking rule points: most points, the earlier time reaching the final score breaks a tie', () => {
  const store = openHuntStore({ file: ':memory:' });
  const A = store.account('AAAAAAAAAAAA', 'Calm Otter 11'), B = store.account('BBBBBBBBBBBB', 'Bold Hawk 22'), Cc = store.account('CCCCCCCCCCCC', 'Wise Lynx 33');
  const leaves = T.spots.filter((s) => s.kind === 'leaf');
  pick(store, A.id, leaves[0], 1000, { scoring: true }); pick(store, A.id, leaves[1], 5000, { scoring: true });
  pick(store, B.id, leaves[0], 2000, { scoring: true }); pick(store, B.id, leaves[1], 3000, { scoring: true });
  pick(store, Cc.id, sp('lens'), 9000, { scoring: true });
  pick(store, Cc.id, leaves[3], 500, { scoring: false }); // outside the window: no points
  const st = store.standing('s1', 'points', NOBAN);
  assert.deepEqual(st.top.map((r) => [r.name, r.points, r.rank]), [['Wise Lynx 33', 5, 1], ['Bold Hawk 22', 2, 2], ['Calm Otter 11', 2, 3]]);
  // a score row forged for a guest holder never shows (the query joins account holders only)
  const g = store.createGuest('f'.repeat(64));
  store.db.prepare("INSERT INTO scores (season, holder, points, at, sets) VALUES ('s1', ?, 999, 1, 0)").run(g.id);
  assert.equal(store.standing('s1', 'points', NOBAN).top.length, 3);
  // an excluded account (cli hunt-exclude) drops out
  store.db.prepare('UPDATE holders SET excluded = ? WHERE id = ?').run('test', Cc.id);
  assert.equal(store.standing('s1', 'points', NOBAN).top[0].name, 'Bold Hawk 22');
  store.close();
});

test('ranking rule first: first to complete everything (all five sets and one of each rare kind), by time', () => {
  const store = openHuntStore({ file: ':memory:' });
  const A = store.account('AAAAAAAAAAAA', 'Calm Otter 11'), B = store.account('BBBBBBBBBBBB', 'Bold Hawk 22'), D = store.account('DDDDDDDDDDDD', 'Lots Of Points 44');
  const pieces = T.spots.filter((s) => s.tier === 'set');
  const rares = RARE.map(sp);
  let t = 1000;
  // B completes first, A second; D has many points but never completes
  let lastB;
  for (const s of [...pieces, ...rares]) lastB = pick(store, B.id, s, (t += 10), { scoring: true });
  for (const s of [...rares, ...pieces]) pick(store, A.id, s, (t += 10), { scoring: true });
  for (const s of T.spots.filter((x) => x.tier === 'common')) pick(store, D.id, s, (t += 10), { scoring: true });
  for (const s of rares) pick(store, D.id, s, (t += 10), { scoring: true });
  assert.equal(lastB.everything, true);
  assert.ok(lastB.unlocked.includes(EVERYTHING_UNLOCK));
  const first = store.standing('s1', 'first', NOBAN);
  assert.deepEqual(first.top.map((r) => [r.name, r.rank]), [['Bold Hawk 22', 1], ['Calm Otter 11', 2], ['Lots Of Points 44', null]],
    'only completers are ranked; the others follow, unranked');
  assert.ok(first.top[0].complete < first.top[1].complete);
  assert.equal(first.top[2].complete, null);
  // points of a completer: 25 pieces * 3 + 5 sets * 10 + 4 rare * 5 + 25
  assert.equal(first.top[0].points, 25 * 3 + 5 * SET_BONUS + 4 * 5 + EVERYTHING_BONUS);
  assert.equal(first.top[0].sets, SETS.length);
  const pts = store.standing('s1', 'points', NOBAN);
  assert.equal(pts.top[0].name, 'Lots Of Points 44');
  store.close();
});

test('set completion opens its unlock for any holder; set bonus scores only from signed-in pickups in the season', () => {
  const store = openHuntStore({ file: ':memory:' });
  const A = store.account('AAAAAAAAAAAA', 'Calm Otter 11');
  const quad = T.spots.filter((s) => s.set === 'quad');
  let r;
  for (const [i, s] of quad.entries()) r = pick(store, A.id, s, 100 + i, { scoring: i > 0 }); // the first piece before the window
  assert.equal(r.setDone, true);
  assert.equal(store.bag(A.id, 's1', SET_IDS).sets.quad.done, true);
  assert.deepEqual(r.unlocked, ['colorway:4']);
  const sc = store.q.score.get('s1', A.id);
  assert.equal(Number(sc.points), 4 * 3, 'four scored pieces, no set bonus (one piece was not scored)');
  assert.equal(store.bag(A.id, 's1', SET_IDS).sets.quad.have.every(Boolean), true);
  store.close();
});

test('ambient players collect visibly (same fx as a player) and can never create a standing entry or any row', async (t) => {
  const season = { id: 's1', start: Date.now() - 3600000, end: Date.now() + 3600000, rule: 'points', text: '' };
  const srv = await huntServer(t, { season, huntOpts: { ambientChance: 1 } });
  const sim = createAmbientSim(srv.hub, { AMBIENT_SEED: '7', AMBIENT_MIN: '0', AMBIENT_MAX: '0' }, { warm: false });
  t.after(() => sim.close());
  const s = lonely[6];
  const n = C.nearestNode(s.x, s.z, 40);
  const node = C.nodes[n];
  const watcher = await player(srv);
  watcher.state(node.x + 3, C.heightAt(node.x + 3, node.z), node.z);
  let fxSeen = null;
  for (let attempt = 0; attempt < 6 && !fxSeen; attempt++) {
    const bot = sim._arrive({ x: node.x, z: node.z });
    // walking somewhere along the paths
    const away = C.nodes[C.nodes[n].adj[0]?.to ?? n];
    bot._s.task = { type: 'move', path: [{ x: away.x, z: away.z }, { x: node.x, z: node.z }, { x: away.x, z: away.z }], i: 0, then: 'wander', running: false, fast: false };
    bot.activity = 'walk'; bot.mode = 'walk';
    srv.hub.hunt._internals.botTaken.clear();
    srv.hub.hunt._internals.ambientTick();
    for (let i = 0; i < 40 && !fxSeen; i++) { await sleep(100); fxSeen = watcher.frames.find((f) => f.t === 'fx' && f.id === bot.id); }
  }
  assert.ok(fxSeen, 'a nearby player saw an ambient player pick something up');
  assert.deepEqual(Object.keys(fxSeen).sort(), ['e', 'id', 'kind', 't', 'x', 'y', 'z'], 'the same message as for a player');
  assert.equal(fxSeen.e, 'pick');
  const db = srv.hub.hunt.store.db;
  for (const tb of ['holders', 'items', 'pickups', 'scores', 'taken', 'finds', 'unlocks', 'pieces']) {
    assert.equal(Number(db.prepare(`SELECT COUNT(*) n FROM ${tb}`).get().n), 0, `${tb} has no rows from ambient players`);
  }
  watcher.send({ t: 'standing' });
  assert.deepEqual((await watcher.type('standing')).top, []);
  // the watcher's own finds are untouched by the bot's pickup (per holder)
  const wh = srv.hub.hunt._internals.holders;
  assert.ok([...wh.values()].every((h) => !h.taken.has(s.id)), 'no holder has the spot taken');
});
