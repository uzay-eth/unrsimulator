// fix/quest-save-signout: while the server says a major must be declared (it refuses every quest then:
// server/year refuseStudy, must_declare_major), a quest whose goal is met waits instead of finishing in the browser only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mustDeclareFirst, serverAway, augustStepHeld, createWalkMeter, WALK_AFTER_JUMP_M, watchYearClaims } from './quests.js';
import { createAcademicClient } from '../year/academics/client.js';

const acad = (state, serverOn = true) => ({ serverOn, getState: () => state });

test('mustDeclareFirst: true only while the server is authoritative and a declaration is due', () => {
  assert.equal(mustDeclareFirst(acad({ serverAuthoritative: true, needsDeclaration: true, level: 5 })), true);
  assert.equal(mustDeclareFirst(acad({ serverAuthoritative: true, needsDeclaration: false, level: 5, department: 'cse' })), false);
  assert.equal(mustDeclareFirst(acad({ serverAuthoritative: false, needsDeclaration: true })), false); // the server has not spoken yet
  assert.equal(mustDeclareFirst(acad({ serverAuthoritative: true, needsDeclaration: true }, false)), false); // year server off
  assert.equal(mustDeclareFirst(null), false);
  assert.equal(mustDeclareFirst({ serverOn: true, getState() { throw new Error('x'); } }), false);
  assert.equal(mustDeclareFirst({ serverOn: true }), false);
});

test('the quest line holds errands and collects (not turn-ins) behind the declaration', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('function checkErrands('), src.indexOf('// level-up moment'));
  // an errand also waits for the walk after a landing (walkHold), then for the declaration
  // (and, first of all, for the connection: awayHold)
  // ...and for the server to have the player's position there (serverSees: a congested socket skips positions)
  assert.match(fn, /errandReached\(cur, place, me, \{[^}]*\}\)\) \{\s*if \(!awayHold\(cur\) && !walkHold\(cur\) && !declareHold\(cur\) && serverSees\(me\)\) \{ completeQuest\(cur\); return; \}/);
  assert.match(fn, /else if \(!awayHold\(cur\) && !declareHold\(cur\)\) \{ completeQuest\(cur\); return; \}/);
  const away = fn.match(/!awayHold\(cur\)[^{]*\{ completeQuest\(cur\)/g) || [];
  assert.equal(away.length, (fn.match(/completeQuest\(cur\)/g) || []).length);
  // a collect finished by a pickup waits for the connection too (checkErrands finishes it once online)
  assert.match(src, /else if \(res\.completed && !awayHold\(res\.quest\)\) completeQuest\(res\.quest\);/);
  // no time limit (review round 5): a slow year answer after a reconnect never lets a quest finish here unclaimed
  assert.match(src, /function connAway\(\) \{ return serverAway\(api\.academics, !!net\?\.url\); \}/);
  assert.doesNotMatch(src, /AWAY_ANSWER_MS/);
  assert.match(src, /function awayHold\(q\) \{\s*if \(!connAway\(\)\)/);
  // every completeQuest in the check goes through the hold
  const calls = fn.match(/completeQuest\(cur\)/g) || [];
  const held = fn.match(/!declareHold\(cur\)(?: && serverSees\(me\))?\) \{ completeQuest\(cur\)/g) || [];
  assert.equal(calls.length, held.length);
  assert.match(src, /function declareHold\(q\) \{\s*if \(!mustDeclareFirst\(api\.academics\)\)/);
});

// The server counts an errand only 8 m on foot from where the player last landed (server/year WALK_AFTER_TP_M); a claim
// sent sooner is refused and never sent again. The page waits for the same walk, with a margin.
test('serverAway: true while this connection has no year state yet (down, or up and not answered), for a page with a presence server and the year client', () => {
  assert.equal(serverAway(acad({ online: false, serverAuthoritative: true }, false), true), true); // retrying after a year state
  assert.equal(serverAway(acad({ online: false, serverAuthoritative: false }, false), true), true); // a page just loaded, no answer yet
  // review round 5: up again, year_cfg in, the year state of this connection slow (11 s and more): still waits
  assert.equal(serverAway(acad({ online: false, serverAuthoritative: true }, true), true), true);
  assert.equal(serverAway(acad({ online: true, serverAuthoritative: true }, true), true), false); // answered
  assert.equal(serverAway(acad({ online: false }, false), false), false); // no presence server: nothing to wait for
  assert.equal(serverAway(null, true), false); // no year client in this build
  assert.equal(serverAway({ serverOn: false, getState() { throw new Error('x'); } }, true), true); // unreadable: waits
});

test('augustStepHeld: the claimed August steps wait while the connection is down; nothing else does', () => {
  assert.equal(augustStepHeld({ ticks: 0 }, true), true); // NevadaFIT
  assert.equal(augustStepHeld({ ticks: 3 }, true), true); // the lake (year-august)
  assert.equal(augustStepHeld({ ticks: 1 }, true), false);
  assert.equal(augustStepHeld({ ticks: 2 }, true), false);
  assert.equal(augustStepHeld({ ticks: 4 }, true), false);
  assert.equal(augustStepHeld({ month: 2, ticks: 0 }, true), false); // September
  assert.equal(augustStepHeld({ ticks: 0 }, false), false); // online
  assert.equal(augustStepHeld(null, true), false); // no year running
});

test('the First Year engine takes no August sample while a claimed step is held (src/year/runtime.js gates on _visitorNoQuests)', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /engine\._visitorNoQuests = \(\) => !canStudy\(engine\.net\) \|\| augustAwayHold\(\);/);
  // held while away, and (online) until the walk after a landing is done and the server has the player's position
  assert.match(src, /function augustAwayHold\(\) \{\s*const away = connAway\(\);\s*const unseen = !away && !!api\.academics\?\.serverOn && \(!walkedEnough \|\| !serverSees\(engine\.player\)\);\s*if \(!augustStepHeld\(api\.yearEvents\?\.state, away \|\| unseen\)\)/);
  // the last assignment wins: the one with the hold comes after the first
  assert.ok(src.lastIndexOf('engine._visitorNoQuests = ') === src.indexOf('engine._visitorNoQuests = () => !canStudy(engine.net) || augustAwayHold();'));
  const rt = readFileSync(new URL('../year/runtime.js', import.meta.url), 'utf8');
  assert.match(rt, /if \(geometry && !engine\._visitorNoQuests\?\.\(\) && nowMs - lastSample/);
});

test('createWalkMeter: counts the farthest point reached on foot from the landing spot, as the server does', () => {
  assert.ok(WALK_AFTER_JUMP_M > 8);
  const m = createWalkMeter();
  assert.equal(m.sample({ x: 0, z: 0, mode: 'walk' }), false); // the first position is where the walk starts
  assert.equal(m.sample({ x: 6, z: 0, mode: 'walk' }), false);
  assert.equal(m.sample({ x: 2, z: 0, mode: 'walk' }), false); // back towards the start: the farthest point stays 6 m
  assert.equal(m.sample({ x: 9, z: 0, mode: 'walk' }), false);
  assert.equal(m.sample({ x: 10, z: 0, mode: 'walk' }), true);
  assert.equal(m.sample({ x: 1, z: 0, mode: 'walk' }), true); // walking back to the spot keeps it
  m.jumped();
  assert.equal(m.sample({ x: 300, z: 300, mode: 'walk' }), false); // a jump: the walk starts again where it landed
  assert.equal(m.sample({ x: 304, z: 300, mode: 'walk' }), false);
  assert.equal(m.walked, 4);
});

test('createWalkMeter: a broom, the air and a move of more than 25 m between two checks do not count', () => {
  const m = createWalkMeter();
  m.sample({ x: 0, z: 0, mode: 'walk' });
  assert.equal(m.sample({ x: 20, z: 0, mode: 'broom' }), false);
  assert.equal(m.sample({ x: 30, z: 0, mode: 'walk', grounded: false }), false);
  assert.equal(m.walked, 0);
  assert.equal(m.sample({ x: 60, z: 0, mode: 'walk' }), false); // 30 m in one step: a jump, the walk starts there
  assert.equal(m.sample({ x: 70, z: 0, mode: 'walk' }), true);
  assert.equal(m.sample({ x: Number.NaN, z: 0 }), false);
  assert.equal(m.sample(null), false);
});

test('the quest line restarts the walk on a jump, a server correction and a new connection', () => {
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /engine\.events\?\.addEventListener\?\.\('teleport', \(\) => \{ walkMeter\.jumped\(\); walkedEnough = false; \}\)/);
  assert.match(src, /net\?\.on\?\.\('correction', \(\) => \{ walkMeter\.jumped\(\); walkedEnough = false; \}\)/);
  assert.match(src, /net\?\.on\?\.\('welcome', \(\) => \{ walkMeter\.jumped\(\); walkedEnough = false; \}\)/);
  const fn = src.slice(src.indexOf('function checkErrands('), src.indexOf('// level-up moment'));
  // sampled on every check (every 0.25 s), visitors too, before anything else can return
  // on the positions the server got (walkSample: net.sent, a jump counted by net.sentJumps)
  const at = fn.indexOf('walkedEnough = walkMeter.sample(walkSample());');
  assert.match(src, /function walkSample\(\) \{\s*if \(!net\?\.url\) return engine\.player;\s*if \(\(net\.sentJumps \|\| 0\) !== sentJumpsSeen\) \{ sentJumpsSeen = net\.sentJumps \|\| 0; walkMeter\.jumped\(\); \}/);
  assert.ok(at > 0 && at < fn.indexOf('if (!canStudy(engine.net))'));
  assert.equal(fn.slice(fn.indexOf('qAcc = 0.25;'), at).includes('return'), false);
});

// review round 7 (Codex): a claim frame lost with its connection after the page counted the quest was never sent again.
// The real year client over a fake socket: each unanswered claim goes again on the next connection's first year state.
test('a quest claim with no answer is sent again on the next connection; once answered or done it is not', () => {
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
  const unsettled = watchYearClaims(acad);
  assert.ok(unsettled);
  assert.equal(watchYearClaims(acad), unsettled, 'watched once');
  const tok = 'guestToken0123456789abcd';
  const connect = (questsDone = []) => {
    net.state = 'online';
    net.emit('state', 'online');
    net.emit('message', { t: 'year_cfg', on: true });
    net.emit('message', { t: 'year_state', token: tok, totalXp: 0, credits: 0, standing: 'freshman', department: null, questsDone });
  };
  const drop = () => { net.state = 'retrying'; net.emit('state', 'retrying'); };
  const claims = () => net.sent.filter((m) => m.t === 'year_quest').map((m) => m.id);
  connect();
  client.claimQuest('nevadafit'); // as src/year/academics/index.js forwards a finished quest
  client.claimQuest('keck');
  assert.deepEqual(claims(), ['nevadafit', 'keck']);
  drop(); // both frames lost with the connection
  net.sent.length = 0;
  connect(['keck']); // the server had keck after all
  assert.deepEqual(claims(), ['nevadafit'], 'the claim the server does not have goes again');
  net.sent.length = 0;
  net.emit('message', { t: 'year_state', totalXp: 0, credits: 0, standing: 'freshman', department: null, questsDone: ['keck'] });
  assert.deepEqual(claims(), [], 'a later state of the same connection sends nothing more');
  net.emit('message', { t: 'year_err', code: 'must_walk_to_quest', id: 'nevadafit', pending: true }); // answered: kept
  drop();
  net.sent.length = 0;
  connect(['keck']);
  assert.deepEqual(claims(), [], 'answered: not sent again');
  drop();
  client.claimQuest('lake'); // finished while offline: not sent
  net.sent.length = 0;
  connect(['keck']);
  assert.deepEqual(claims(), ['lake']);
  net.emit('message', { t: 'year_reward', kind: 'quest', id: 'lake', xp: 10, credits: 0 });
  drop();
  net.sent.length = 0;
  connect(['keck']);
  assert.deepEqual(claims(), [], 'paid: settled');
  // the page watches its claims as soon as it binds the year client
  const src = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(src, /acadBound = true;\s*watchYearClaims\(api\.academics\);/);
});
