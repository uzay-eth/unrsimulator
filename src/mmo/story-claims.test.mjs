// Wave 3B STORY: the page counts an errand's arrival and a hand-in only once the campus server has (src/mmo/story/claim.js),
// and a paid collect's finds leave the bag on the server with the payment (server/year takeFinds), not from the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServerClaims, CLAIM_TIMEOUT_MS } from './story/claim.js';
import { clearReady, markReady, runHandIn, claimThenHandIn, reopenObjective, settleHandIn } from './story/turnin.js';
import { readFileSync } from 'node:fs';
import { yearAuthoritative, mustDeclareFirst } from './quests.js';
import { QUEST_REWARDS } from '../../shared/academics.js';
import { STORY_QUESTS } from './story/data.js';

function fakeNet({ online = true } = {}) {
  const h = new Map();
  const sent = [];
  return {
    sent,
    online,
    on(ev, cb) { if (!h.has(ev)) h.set(ev, new Set()); h.get(ev).add(cb); return () => h.get(ev)?.delete(cb); },
    emit(ev, m) { for (const cb of [...(h.get(ev) || [])]) cb(m); },
    sendExt(obj) { if (!this.online) return false; sent.push(obj); return true; },
  };
}
function fakeAcademics(state = { serverAuthoritative: true, questsDone: [] }) {
  const h = new Set();
  return {
    serverOn: true,
    state,
    getState() { return this.state; },
    on(ev, cb) { if (ev !== 'change') return () => {}; h.add(cb); return () => h.delete(cb); },
    change(state) { this.state = state; for (const cb of [...h]) cb({ state }); },
  };
}
function fakeTimers() {
  const t = { list: [], set: (fn, ms) => { const e = { fn, ms }; t.list.push(e); return e; }, clear: (e) => { t.list = t.list.filter((x) => x !== e); }, fireAll: () => { const l = t.list; t.list = []; for (const e of l) e.fn(); } };
  return t;
}
const tick = () => new Promise((r) => setImmediate(r));

test('arrive: sends year_arrive and resolves on year_arrive_ok for that id only; a refusal with step arrive is that arrival\'s', async () => {
  const net = fakeNet();
  const c = createServerClaims({ net, academics: fakeAcademics() });
  const p = c.arrive('first-meal');
  assert.deepEqual(net.sent, [{ t: 'year_arrive', id: 'first-meal' }]);
  assert.equal(c.pending('first-meal'), true);
  net.emit('message', { t: 'year_arrive_ok', id: 'keck' });
  net.emit('message', { t: 'year_err', code: 'not_at_place', id: 'first-meal' }); // a hand-in's refusal, not the arrival's
  net.emit('message', { t: 'year_arrive_ok', id: 'first-meal', done: false });
  assert.deepEqual(await p, { ok: true, done: false });
  assert.equal(c.pending('first-meal'), false);
  const q = c.arrive('library');
  net.emit('message', { t: 'year_err', code: 'must_walk_to_quest', id: 'library', step: 'arrive' });
  const r = await q;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'must_walk_to_quest');
});

test('hand-in: a reward or "already done" for the id pays; a refusal with the id says why; a second ask shares the first', async () => {
  const net = fakeNet();
  const c = createServerClaims({ net, academics: fakeAcademics() });
  const p1 = c.handIn('keck');
  const p2 = c.handIn('keck');
  assert.equal(net.sent.length, 1, 'one request on the wire');
  // review round 35: a hand-in says so; the server takes a collect's finds only for such a claim (pages without the story send none)
  assert.deepEqual(net.sent[0], { t: 'year_quest', id: 'keck', handIn: true });
  net.emit('message', { t: 'year_reward', kind: 'quest', id: 'keck', xp: 80 });
  assert.deepEqual(await p1, { ok: true });
  assert.deepEqual(await p2, { ok: true });
  const p3 = c.handIn('story-box');
  net.emit('message', { t: 'year_quest_done', id: 'story-box' });
  assert.deepEqual(await p3, { ok: true });
  const p4 = c.handIn('collect-pebbles');
  net.emit('message', { t: 'year_err', code: 'arrive_ok_is_not_this', id: 'collect-pebbles', step: 'arrive' }); // not the hand-in's
  net.emit('message', { t: 'year_err', code: 'collect_incomplete', id: 'collect-pebbles', have: 2, need: 3 });
  const r4 = await p4;
  assert.deepEqual(r4, { ok: false, code: 'collect_incomplete', id: 'collect-pebbles', have: 2, need: 3 });
});

test('hand-in: the gate and the major refuse every request still waiting, even without an id', async () => {
  const net = fakeNet();
  const c = createServerClaims({ net, academics: fakeAcademics() });
  const a = c.handIn('the-joe');
  const b = c.arrive('lawlor');
  net.emit('message', { t: 'year_err', code: 'not_near_npc' }); // another refusal without an id: not these
  assert.equal(c.pending('the-joe'), true);
  net.emit('message', { t: 'year_err', code: 'must_declare_major', need: 5, level: 5 });
  assert.equal((await a).code, 'must_declare_major');
  assert.equal((await b).code, 'must_declare_major');
});

test('hand-in: already in the server\'s questsDone pays at once (nothing sent); listed by a later state change pays too', async () => {
  const net = fakeNet();
  const acad = fakeAcademics({ serverAuthoritative: true, questsDone: ['workout'] });
  const c = createServerClaims({ net, academics: () => acad });
  assert.deepEqual(await c.handIn('workout'), { ok: true });
  assert.equal(net.sent.length, 0);
  const p = c.handIn('stadium');
  acad.change({ serverAuthoritative: true, questsDone: ['workout', 'stadium'] });
  assert.deepEqual(await p, { ok: true });
});

test('no answer in time is "timeout"; nothing sent is "offline"; dispose answers what still waits', async () => {
  const timers = fakeTimers();
  const net = fakeNet();
  const c = createServerClaims({ net, academics: fakeAcademics(), setTimer: timers.set, clearTimer: timers.clear });
  const p = c.handIn('planetarium');
  assert.equal(timers.list[0].ms, CLAIM_TIMEOUT_MS);
  timers.fireAll();
  assert.equal((await p).code, 'timeout');
  net.online = false;
  assert.equal((await c.handIn('planetarium')).code, 'offline');
  net.online = true;
  const q = c.arrive('stadium');
  c.dispose();
  assert.equal((await q).code, 'offline');
  // a late answer after the timeout changes nothing
  net.emit('message', { t: 'year_reward', id: 'planetarium' });
});

test('the server keeps quests only when it said so; the major is due only on its word', () => {
  assert.equal(yearAuthoritative(null), false);
  assert.equal(yearAuthoritative({ serverOn: false, getState: () => ({ serverAuthoritative: true }) }), false);
  assert.equal(yearAuthoritative({ serverOn: true, getState: () => ({ serverAuthoritative: false }) }), false);
  assert.equal(yearAuthoritative({ serverOn: true, getState: () => ({ serverAuthoritative: true }) }), true);
  assert.equal(yearAuthoritative({ serverOn: true, getState: () => { throw new Error('x'); } }), false);
  assert.equal(mustDeclareFirst({ serverOn: true, getState: () => ({ serverAuthoritative: true, needsDeclaration: true }) }), true);
});

test('every story quest is in the server\'s table with the page\'s XP, beside its giver, XP only', () => {
  for (const q of STORY_QUESTS) {
    const r = QUEST_REWARDS[q.id];
    assert.ok(r, q.id);
    assert.equal(r.xp, q.xp, `${q.id} XP`);
    assert.equal(r.credits, 0);
    assert.equal(r.kind, 'npc');
  }
});

test('clearReady: a refused hand-in asks for the objective again', () => {
  const st = { done: [], ready: [] };
  assert.equal(markReady(st, 'first-meal'), true);
  assert.equal(clearReady(st, 'first-meal'), true);
  assert.deepEqual(st.ready, []);
  assert.equal(clearReady(st, 'first-meal'), false);
  assert.equal(clearReady({}, 'x'), false);
});

test('a hand-in finishes the quest and gives the finds only after the server paid it; a refusal keeps both; one ask at a time', async () => {
  const q = { id: 'collect-pebbles', kind: 'collect', collectKind: 'pebble', count: 3, giver: 'Hector', giverId: 'lake-groundskeeper' };
  const order = [];
  const handIn = (x) => runHandIn(x, { isDone: () => false, complete: () => { order.push('complete'); return true; }, give: (kind, n) => { order.push(`give ${n} ${kind}`); return true; } });
  const refused = (x, r) => order.push(`refused ${r.code}`);
  const asking = new Set();
  let answer;
  const claim = () => { order.push('claim'); return new Promise((res) => { answer = res; }); };
  const first = claimThenHandIn(q, { claim, handIn, refused, asking });
  await tick();
  assert.deepEqual(order, ['claim'], 'nothing finished and nothing given while the server has not answered');
  assert.equal(await claimThenHandIn(q, { claim, handIn, refused, asking }), 'busy', 'a second Next while waiting asks nothing');
  answer({ ok: true });
  assert.equal(await first, 'handed');
  assert.deepEqual(order, ['claim', 'complete', 'give 3 pebble']);
  order.length = 0;
  assert.equal(await claimThenHandIn(q, { claim: () => ({ ok: false, code: 'collect_incomplete', have: 2, need: 3 }), handIn, refused, asking }), 'refused');
  assert.deepEqual(order, ['refused collect_incomplete'], 'refused: the quest and the finds stay');
  order.length = 0;
  assert.equal(await claimThenHandIn(q, { claim: () => { throw new Error('x'); }, handIn, refused, asking }), 'refused');
  assert.deepEqual(order, ['refused timeout']);
  assert.equal(asking.size, 0);
});

test('a refused hand-in clears its ready flag for good: the save merge does not bring it back; a collect\'s count comes down', () => {
  let disk = { seen: ['first-meal'], accepted: ['first-meal'], done: [], ready: ['first-meal'] };
  const io = { load: () => JSON.parse(JSON.stringify(disk)), save: (st) => { disk = JSON.parse(JSON.stringify(st)); } };
  const st = io.load();
  assert.equal(reopenObjective(st, { id: 'first-meal', kind: 'errand' }, null, io), true);
  assert.deepEqual(st.ready, []);
  assert.deepEqual(disk.ready, [], 'saved without the flag');
  // the next ordinary save (a merge with what is on disk) keeps it cleared
  const next = io.load();
  assert.equal(next.ready.includes('first-meal'), false);
  // a collect: saved 3, the server counts 2 in the bag
  disk = { seen: ['collect-pebbles'], accepted: ['collect-pebbles'], done: [], ready: ['collect-pebbles'], counts: { 'collect-pebbles': 3 } };
  const c = io.load();
  assert.equal(reopenObjective(c, { id: 'collect-pebbles', kind: 'collect', count: 3 }, 2, io), true);
  assert.equal(disk.counts['collect-pebbles'], 2);
  assert.equal(disk.ready.includes('collect-pebbles'), false);
  assert.equal(reopenObjective(c, { id: 'collect-pebbles', kind: 'collect', count: 3 }, 2, io), false, 'nothing more to change');
});

// review round 34: the server takes a paid collect's finds itself (server/year takeFinds), so the page gives nothing for it
test('a hand-in the server paid gives nothing away in the page, whatever happened meanwhile; one counted here gives once', () => {
  const q = { id: 'collect-pebbles', kind: 'collect', collectKind: 'pebble', count: 3, giver: 'Hector' };
  const gave = [];
  const give = (kind, n) => { gave.push(`${n} ${kind}`); return true; };
  // paid: the ordinary case, the line moved on meanwhile, finished by the state merge already
  assert.equal(settleHandIn(q, { r: { ok: true }, current: q, isDone: () => false, complete: () => true, give, given: new Set() }), 'given');
  assert.equal(settleHandIn(q, { r: { ok: true }, current: { id: 'first-meal' }, isDone: () => true, complete: () => false, give, given: new Set() }), 'moved');
  assert.equal(settleHandIn(q, { r: { ok: true }, current: q, isDone: () => true, complete: () => false, give, given: new Set() }), 'already');
  assert.deepEqual(gave, [], 'the server took them');
  // counted here (no server keeps it): complete, then give, once per page
  const g = new Set();
  assert.equal(settleHandIn(q, { r: { ok: true, local: true }, current: q, isDone: () => false, complete: () => true, give, given: g }), 'given');
  assert.equal(settleHandIn(q, { r: { ok: true, local: true }, current: q, isDone: () => false, complete: () => true, give, given: g }), 'given');
  assert.deepEqual(gave, ['3 pebble']);
  // counted here, another tab finished it: nothing given twice
  gave.length = 0;
  assert.equal(settleHandIn(q, { r: { ok: true, local: true }, current: q, isDone: () => true, complete: () => false, give }), 'already');
  assert.equal(settleHandIn(q, { current: { id: 'x' }, isDone: () => true, give }), 'moved');
  assert.deepEqual(gave, []);
  // claimThenHandIn hands the server's answer on
  let seen = null;
  return claimThenHandIn(q, { claim: () => ({ ok: true }), handIn: (x, r) => { seen = r; } }).then(() => assert.deepEqual(seen, { ok: true }));
});

test('the server\'s unknown_quest carries the id: a story hand-in against a server with STORY off settles at once', async () => {
  const net = fakeNet();
  const c = createServerClaims({ net, academics: fakeAcademics() });
  const p = c.handIn('story-fireside');
  net.emit('message', { t: 'year_err', code: 'unknown_quest', id: 'story-fireside' });
  const r = await p;
  assert.equal(r.ok, false);
  assert.equal(r.code, 'unknown_quest');
});

test('the quest line asks the server nothing while the connection is down: arrivals wait, hand-ins say offline', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /function arriveErrand\(q\) \{\s*if \(awayKeeps\(q\)\) \{\s*toastOnce\([\s\S]*?return;\s*\}\s*if \(!serverKeeps\(q\)\)/);
  assert.match(src, /function handInClaim\(q\) \{[^\n]*\n(\s*\/\/[^\n]*\n)*\s*if \(awayKeeps\(q\)\) return Promise\.resolve\(\{ ok: false, local: true, code: net\?\.state === 'online' \? 'year_wait' : 'offline' \}\);\s*if \(!serverKeeps\(q\)\) return Promise\.resolve\(\{ ok: true, local: true \}\);\s*if \(mustDeclareFirst\(api\.academics\)\) return Promise\.resolve\(\{ ok: false, local: true, code: 'must_declare_major' \}\);/);
  // review round 34: until this connection has the year server's answer (its year_state), with no time limit
  // review round 35: and while the year client of a page built with it is not in (its import still loading, or failed)
  assert.match(src, /const awayKeeps = \(q\) => !!\(claims && q && Object\.hasOwn\(QUEST_REWARDS, q\.id\) && \(connAway\(\) \|\| yearMissing\(\)\)\);/);
  assert.match(src, /function yearMissing\(\) \{ return !!\(YEAR_CLIENT && net\?\.url && !api\.academics\); \}/);
  const sw = readFileSync(new URL('./story/switch.js', import.meta.url), 'utf8');
  assert.match(sw, /export const YEAR_CLIENT = import\.meta\.env\?\.VITE_YEAR_LABELS === '1';/);
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  // release 69: main starts the year client's import early and installs it later; until then api.academics is not set
  assert.match(main, /const acadP = import\.meta\.env\.VITE_YEAR_LABELS === '1' \? import\('\.\/year\/academics\/index\.js'\) : null;/);
  assert.match(main, /if \(acadP\) await acadP\.then\(\(m\) => m\.installAcademics\(engine, api, ui\)\)/);
  assert.match(src, /function connAway\(\) \{ return serverAway\(api\.academics, !!net\?\.url\); \}/);
  assert.match(src, /if \(!cur \|\| cur\.id !== q\.id \|\| isQuestDone\(cur, qstate\)\) return;\s*reopenObjective\(qstate, q, code === 'collect_incomplete' \? r\.have : null, \{ load: \(\) => loadState\(\), save: \(s\) => \{ if \(!engine\.halted\) saveState\(s\); \} \}\);\s*if \(code === 'collect_incomplete'\) net\?\.hunt\?\.requestBag\?\.\(\);/);
});

// review round 33 (Codex): the reply to a paid collect hand-in is lost and the page reconnects after the wait ran out
test('a hand-in whose wait ran out is settled as paid when the server\'s word comes later (frame or state), once; a refusal or a new ask ends the watch', async () => {
  const net = fakeNet();
  const acad = fakeAcademics({ serverAuthoritative: true, questsDone: [] });
  const timers = fakeTimers();
  const latePaid = [];
  const c = createServerClaims({ net, academics: acad, setTimer: timers.set, clearTimer: timers.clear, onLatePaid: (id) => latePaid.push(id) });
  // 1. the state after a reconnect lists it
  const p = c.handIn('collect-pebbles');
  timers.fireAll();
  assert.deepEqual(await p, { ok: false, code: 'timeout' });
  acad.change({ serverAuthoritative: true, questsDone: ['collect-pebbles'] });
  acad.change({ serverAuthoritative: true, questsDone: ['collect-pebbles'] });
  assert.deepEqual(latePaid, ['collect-pebbles'], 'once');
  // 2. the reward frame comes late
  const p2 = c.handIn('keck');
  timers.fireAll();
  await p2;
  net.emit('message', { t: 'year_reward', kind: 'quest', id: 'keck', xp: 80 });
  net.emit('message', { t: 'year_quest_done', id: 'keck' });
  assert.deepEqual(latePaid, ['collect-pebbles', 'keck']);
  // 3. a refusal for the id ends the watch
  const p3 = c.handIn('story-box');
  timers.fireAll();
  await p3;
  net.emit('message', { t: 'year_err', code: 'not_near_giver', id: 'story-box' });
  net.emit('message', { t: 'year_quest_done', id: 'story-box' });
  assert.deepEqual(latePaid, ['collect-pebbles', 'keck']);
  // 4. a new ask for the id ends the watch: its own answer settles it
  const p4 = c.handIn('library');
  timers.fireAll();
  await p4;
  const p5 = c.handIn('library');
  net.emit('message', { t: 'year_reward', kind: 'quest', id: 'library', xp: 60 });
  assert.deepEqual(await p5, { ok: true });
  assert.deepEqual(latePaid, ['collect-pebbles', 'keck']);
  // an answer that came in time never counts as late
  const p6 = c.handIn('stadium');
  net.emit('message', { t: 'year_reward', kind: 'quest', id: 'stadium', xp: 60 });
  await p6;
  timers.fireAll();
  net.emit('message', { t: 'year_quest_done', id: 'stadium' });
  assert.deepEqual(latePaid, ['collect-pebbles', 'keck']);
});

// review round 34 (Codex): a refusal that comes after the wait still asks for the objective again
test('a hand-in refused after its wait ran out goes to onLateRefused once; an in-time refusal does not', async () => {
  const net = fakeNet();
  const timers = fakeTimers();
  const lateRefused = [];
  const c = createServerClaims({ net, academics: fakeAcademics(), setTimer: timers.set, clearTimer: timers.clear, onLateRefused: (id, r) => lateRefused.push([id, r.code, r.place ?? r.have ?? null]) });
  const p = c.handIn('first-meal');
  timers.fireAll();
  assert.deepEqual(await p, { ok: false, code: 'timeout' });
  net.emit('message', { t: 'year_err', code: 'not_at_place', id: 'first-meal', place: 'Argenta Hall' });
  net.emit('message', { t: 'year_err', code: 'not_at_place', id: 'first-meal', place: 'Argenta Hall' });
  assert.deepEqual(lateRefused, [['first-meal', 'not_at_place', 'Argenta Hall']], 'once');
  // in time: settles the request, nothing late
  const p2 = c.handIn('collect-pebbles');
  net.emit('message', { t: 'year_err', code: 'collect_incomplete', id: 'collect-pebbles', have: 2, need: 3 });
  assert.equal((await p2).code, 'collect_incomplete');
  assert.equal(lateRefused.length, 1);
});

// review round 34 (Codex, Neon): asking again while nothing can be sent keeps the watch on the earlier hand-in
test('a hand-in asked again while offline keeps watching the earlier one; one actually sent ends the watch', async () => {
  const net = fakeNet();
  const acad = fakeAcademics({ serverAuthoritative: true, questsDone: [] });
  const timers = fakeTimers();
  const latePaid = [];
  const c = createServerClaims({ net, academics: acad, setTimer: timers.set, clearTimer: timers.clear, onLatePaid: (id) => latePaid.push(id) });
  const p = c.handIn('collect-pebbles');
  timers.fireAll();
  await p;
  net.online = false;
  assert.deepEqual(await c.handIn('collect-pebbles'), { ok: false, code: 'offline' });
  net.online = true;
  acad.change({ serverAuthoritative: true, questsDone: ['collect-pebbles'] });
  assert.deepEqual(latePaid, ['collect-pebbles'], 'still settled as paid after the offline ask');
});

test('the quest line: late answers go to the story; a replaced page writes no quest save; the story-off note ends on a new connection', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /createServerClaims\(\{ net: engine\.net, academics: \(\) => api\.academics, onLatePaid: \(id\) => story\?\.latePaid\?\.\(id\), onLateRefused: \(id, r\) => story\?\.lateRefused\?\.\(id, r\) \}\)/);
  assert.match(src, /function storeQ\(\) \{ if \(engine\.halted\) return false;/);
  assert.match(src, /if \(r\.ahead && !engine\.halted\) saveState\(qstate\);/);
  assert.match(src, /if \(STORY\) engine\.net\?\.on\?\.\('state', \(s\) => \{ if \(s === 'online'\) serverStoryOff = false; \}\);/);
  const story = readFileSync(new URL('./story/index.js', import.meta.url), 'utf8');
  // review round 35: a refusal the page made itself (nothing sent) keeps an earlier hand-in's late watch
  assert.match(story, /if \(code === 'timeout'\) late\.set\(rq\.id, rq\);\s*else if \(!r\?\.local && code !== 'offline' && code !== 'year_wait'\) late\.delete\(rq\.id\);\s*refused\(rq, r\);/);
  assert.match(story, /function lateRefused\(id, r\) \{\s*const q = late\.get\(id\);\s*if \(!q\) return false;\s*late\.delete\(id\);\s*refused\(q, r\);/);
  assert.match(story, /function latePaid\(id\) \{\s*const q = late\.get\(id\);\s*if \(!q\) return false;\s*late\.delete\(id\);\s*handIn\(q, \{ ok: true \}\);/);
});

// A refused arrival (year_err with step 'arrive') answers the arrival, not a quest claim of the same id: a claim lost
// with its connection is still sent again on the next one (src/mmo/quests.js watchYearClaims).
test('a refused arrival does not settle a lost quest claim of the same id', async () => {
  const { createAcademicClient } = await import('../year/academics/client.js');
  const { watchYearClaims } = await import('./quests.js');
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const h = new Map();
  const net = {
    url: 'ws://127.0.0.1:9051/ws', state: 'online', players: new Map(), selfAcademic: null, sent: [],
    on(ev, cb) { if (!h.has(ev)) h.set(ev, new Set()); h.get(ev).add(cb); return () => h.get(ev)?.delete(cb); },
    emit(ev, m) { for (const cb of [...(h.get(ev) || [])]) cb(m); },
    sendExt(o) { this.sent.push(o); return true; },
  };
  const client = createAcademicClient({ net, storage, onStorageEvent: () => () => {} });
  const acad = { getState: () => client.getState(), on: (ev, cb) => client.on(ev, cb), _: { client } };
  assert.ok(watchYearClaims(acad));
  const connect = () => {
    net.state = 'online';
    net.emit('state', 'online');
    net.emit('message', { t: 'year_cfg', on: true });
    net.emit('message', { t: 'year_state', token: 'guestToken0123456789abcd', totalXp: 0, credits: 0, standing: 'freshman', department: null, questsDone: [] });
  };
  const claims = () => net.sent.filter((m) => m.t === 'year_quest').map((m) => m.id);
  connect();
  client.claimQuest('keck');
  net.emit('message', { t: 'year_err', code: 'must_walk_to_quest', id: 'keck', step: 'arrive' });
  net.state = 'retrying'; net.emit('state', 'retrying');
  net.sent.length = 0;
  connect();
  assert.deepEqual(claims(), ['keck'], 'still unanswered: sent again');
});
