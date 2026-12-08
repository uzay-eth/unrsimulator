// Tests for the optional ECON hooks on YEAR (E3): in-transaction store hooks (useInTx, onCourseCompletedInTx,
// onDeclaredInTx, mergeInTx, forgetInTx), the canStart session gate in year_class_start (timer and CLASS game mode),
// footCheck parity with place quests, and the holder lookup / change API. With no hooks set YEAR behaves as before
// (the existing year.test.js and class-game.test.js run unchanged).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createPresenceServer } from '../core/server.js';
import { loadConfig } from '../core/config.js';
import { FLAG_GROUNDED, PROTOCOL_VERSION } from '../../shared/protocol.js';
import { QUEST_REWARDS, courseById, totalXpForLevel } from '../../shared/academics.js';
import { loadYearCampus } from './campus.js';
import { GUEST_TTL_MS, openYearStore } from './store.js';
import { attachYear } from './index.js';
import { createLessonRegistry } from './lessons/index.js';

const yearCampus = loadYearCampus();
const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const CSE1 = courseById('cse-1');
const LOOK = {
  skin: 0xd49c6e, hair: 0x1e1815, hairStyle: 'short', top: 0x003366, bottom: 0x2b394a,
  shoes: 0xebe8e0, hat: 'none', style: 'student', cls: 'warden', colorway: 0, banner: -1, body: 'm10',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, timeoutMs = 4000, msg = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error(`timeout waiting for ${msg}`);
}

function connectClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const inbox = [];
    const client = {
      ws,
      inbox,
      id: null,
      lastState: null,
      send(obj) { ws.send(JSON.stringify(obj)); },
      find(pred) { return inbox.find(pred); },
      clear() { inbox.length = 0; },
      close() { return new Promise((r) => { if (ws.readyState === 3) return r(); ws.once('close', r); ws.close(); }); },
    };
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, look: LOOK, level: 1 })));
    ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      inbox.push(m);
      if (m.t === 'welcome') { client.id = m.id; resolve(client); }
      if (m.t === 'year_state') client.lastState = m;
    });
    ws.on('error', reject);
  });
}

async function startTestServer(yearOpts = {}, env = {}) {
  let clock = T0;
  const cfg = loadConfig({ PORT: '0', HOST: '127.0.0.1', QUIET: '1' });
  const srv = await createPresenceServer(cfg, {
    chatModule: false,
    huntModule: false,
    ambientModule: false,
    simModule: false,
    now: () => clock,
  });
  const year = attachYear(srv.hub, { YEAR_ENABLED: '1', ...env }, {
    force: true,
    dbFile: ':memory:',
    campus: yearCampus,
    now: () => clock,
    classDurationMs: 200,
    classCooldownMs: 0,
    ...yearOpts,
  });
  return {
    srv,
    hub: srv.hub,
    year,
    now: () => clock,
    advance(ms) { clock += ms; },
    async stop() { year?.close(); await srv.stop(); },
  };
}

// Move a live client to (x, z) and walk 10 m on foot so the server-accepted position and sinceTp >= 8 m are met.
async function moveAndWalk(client, ctx, x, z) {
  let seq = 1;
  client.send({ t: 'tp', to: [x - 10, z] });
  await sleep(25);
  client.send({ t: 's', p: [x - 10, 0, z, 0, 0, FLAG_GROUNDED], seq: ++seq });
  await sleep(25);
  ctx.hub.tickOnce();
  for (let i = 1; i <= 5; i++) {
    ctx.advance(400);
    client.send({ t: 's', p: [x - 10 + i * 2, 0, z, 0, 3.6, FLAG_GROUNDED], seq: ++seq });
    await sleep(15);
    ctx.hub.tickOnce();
  }
}

const count = (store, sql, ...args) => Number(store.db.prepare(sql).get(...args).n);
const inTx = (store) => store.db.isTransaction === true;

test('useInTx: false -> needs_pass with nothing written; true -> recorded; a throw rolls back its own write and the session', () => {
  const t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    store.db.exec('CREATE TABLE scratch (holder INTEGER, course TEXT)');
    const g = store.createGuest('hash-use');
    const calls = [];
    let mode = 'refuse';
    store.setEconHooks({
      useInTx(holderId, course, at) {
        calls.push({ holderId, courseId: course.id, at, inTx: inTx(store) });
        if (mode === 'refuse') return false;
        if (mode === 'write-then-refuse') {
          store.db.prepare('INSERT INTO scratch (holder, course) VALUES (?, ?)').run(holderId, course.id);
          return false;
        }
        store.db.prepare('INSERT INTO scratch (holder, course) VALUES (?, ?)').run(holderId, course.id);
        if (mode === 'throw') throw new Error('econ boom');
        return true;
      },
    });

    const r1 = store.recordCourseSession(g.id, 'cse-1', 0, t);
    assert.deepEqual(r1, { ok: false, code: 'needs_pass', courseId: 'cse-1', deptId: 'cse' });
    assert.deepEqual(calls[0], { holderId: g.id, courseId: 'cse-1', at: t, inTx: true });
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), 0);
    assert.equal(store.stateOf(g.id).totalXp, 0, 'XP unchanged on needs_pass');

    // A YEAR check that fails first never asks the hook (e.g. unknown/prereq-blocked course).
    const before = calls.length;
    assert.equal(store.recordCourseSession(g.id, 'cse-2', 0, t).code, 'prereq_required');
    assert.equal(calls.length, before, 'hook only runs after all YEAR checks pass');

    // A buggy hook that writes and then returns false: needs_pass, and its write rolls back with the transaction.
    mode = 'write-then-refuse';
    assert.deepEqual(store.recordCourseSession(g.id, 'cse-1', 0, t), { ok: false, code: 'needs_pass', courseId: 'cse-1', deptId: 'cse' });
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM scratch'), 0, 'write before returning false rolled back');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), 0);
    assert.equal(store.db.isTransaction, false);

    mode = 'throw';
    assert.throws(() => store.recordCourseSession(g.id, 'cse-1', 0, t), /econ boom/);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM scratch'), 0, 'hook write rolled back with the YEAR transaction');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), 0);
    assert.equal(store.stateOf(g.id).totalXp, 0);
    assert.equal(store.db.isTransaction, false, 'no transaction left open after the throw');

    mode = 'allow';
    const r2 = store.recordCourseSession(g.id, 'cse-1', 0, t);
    assert.equal(r2.ok, true);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM scratch'), 1, 'hook write committed with the session');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), 1);
    assert.equal(store.stateOf(g.id).totalXp, CSE1.sessionXp);

    // Clearing the hooks restores plain YEAR behaviour.
    store.setEconHooks(null);
    assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, t + DAY).ok, true);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM scratch'), 1);
  } finally {
    store.close();
  }
});

test('onCourseCompletedInTx fires exactly once per completion on the session, quest and guest-merge paths', () => {
  let t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const calls = [];
    store.setEconHooks({
      onCourseCompletedInTx(holderId, course, at) { calls.push({ holderId, courseId: course.id, at, inTx: inTx(store) }); },
    });
    const questKey = 'q:' + CSE1.questId;

    // Session path: quest first, the 4th session completes the course.
    const a = store.createGuest('hash-sess');
    store.grantDeed(a.id, questKey, 0, 0, t);
    for (let d = 0; d < CSE1.sessionsRequired; d++) {
      const r = store.recordCourseSession(a.id, 'cse-1', 0, t + d * DAY);
      assert.equal(r.ok, true);
      assert.equal(r.completedCourses.length, d === CSE1.sessionsRequired - 1 ? 1 : 0);
    }
    assert.deepEqual(calls, [{ holderId: a.id, courseId: 'cse-1', at: t + 3 * DAY, inTx: true }]);

    // Quest path: 4 sessions first, the quest last.
    calls.length = 0;
    const b = store.createGuest('hash-quest');
    for (let d = 0; d < CSE1.sessionsRequired; d++) assert.equal(store.recordCourseSession(b.id, 'cse-1', 0, t + d * DAY).ok, true);
    assert.equal(calls.length, 0, 'no completion before the quest');
    store.grantDeed(b.id, questKey, 0, 0, t + 5 * DAY);
    const chk = store.checkCourseCompletions(b.id, t + 5 * DAY);
    assert.equal(chk.completedCourses.length, 1);
    assert.equal(store.checkCourseCompletions(b.id, t + 6 * DAY).completedCourses.length, 0);
    assert.deepEqual(calls, [{ holderId: b.id, courseId: 'cse-1', at: t + 5 * DAY, inTx: true }]);

    // Guest-merge path: the guest has the 4 sessions, the account has the quest; the merge completes it on the account.
    calls.length = 0;
    const g = store.createGuest('hash-merge');
    const acct = store.account('pid_econ_merge');
    for (let d = 0; d < CSE1.sessionsRequired; d++) assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, t + d * DAY).ok, true);
    store.grantDeed(acct.id, questKey, 0, 0, t);
    assert.equal(calls.length, 0);
    const m = store.mergeGuestToAccount(g.id, acct.id, t + 7 * DAY);
    assert.equal(m.merged, true);
    assert.deepEqual(m.completedCourses.map((c) => c.courseId), ['cse-1']);
    assert.deepEqual(calls, [{ holderId: acct.id, courseId: 'cse-1', at: t + 7 * DAY, inTx: true }]);
  } finally {
    store.close();
  }
});

test('onDeclaredInTx gets first:true once, then first:false with prev on a switch', () => {
  const t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const calls = [];
    store.setEconHooks({
      onDeclaredInTx(holderId, deptId, info, at) { calls.push({ holderId, deptId, ...info, at, inTx: inTx(store) }); },
    });
    const g = store.createGuest('hash-declare');
    assert.equal(store.declareDepartment(g.id, 'cse', 5, t).code, 'level_required');
    assert.equal(calls.length, 0, 'refused declaration calls nothing');
    store.grantDeed(g.id, 'q:test-level', 5000, 0, t);
    assert.ok(store.stateOf(g.id).totalXp >= totalXpForLevel(5));
    assert.equal(store.declareDepartment(g.id, 'cse', 5, t + 1).ok, true);
    assert.equal(store.declareDepartment(g.id, 'math', 5, t + 2).ok, true);
    assert.deepEqual(calls, [
      { holderId: g.id, deptId: 'cse', first: true, prev: null, at: t + 1, inTx: true },
      { holderId: g.id, deptId: 'math', first: false, prev: 'cse', at: t + 2, inTx: true },
    ]);
  } finally {
    store.close();
  }
});

test('mergeInTx runs inside the merge transaction after YEAR merged and before guest rows are cleared; a throw undoes the merge', () => {
  const t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const g = store.createGuest('hash-g');
    const acct = store.account('pid_econ_m');
    store.grantDeed(g.id, 'q:advising', 40, 0, t);
    const seen = [];
    let fail = true;
    store.setEconHooks({
      mergeInTx(guestId, accountId, at) {
        seen.push({
          guestId, accountId, at, inTx: inTx(store),
          guestRetired: store.db.prepare('SELECT merged_into FROM holders WHERE id = ?').get(guestId).merged_into,
          guestDeeds: count(store, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ?', guestId),
          acctDeeds: count(store, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ?', accountId),
        });
        if (fail) throw new Error('merge boom');
      },
    });
    assert.throws(() => store.mergeGuestToAccount(g.id, acct.id, t + 1), /merge boom/);
    assert.equal(store.stateOf(g.id)?.totalXp, 40, 'guest untouched after the rolled-back merge');
    assert.equal(store.stateOf(acct.id).totalXp, 0);

    fail = false;
    const m = store.mergeGuestToAccount(g.id, acct.id, t + 2);
    assert.equal(m.merged, true);
    assert.deepEqual(seen[1], { guestId: g.id, accountId: acct.id, at: t + 2, inTx: true, guestRetired: acct.id, guestDeeds: 1, acctDeeds: 1 });
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ?', g.id), 0);
    assert.equal(seen.length, 2);
    assert.equal(store.mergeGuestToAccount(g.id, acct.id, t + 3).merged, false);
    assert.equal(seen.length, 2, 'idempotent re-merge does not call the hook');
  } finally {
    store.close();
  }
});

test('forgetInTx: account and each merged guest in forgetAccount; each stale guest in pruneGuests; holderCreatedAt', () => {
  let t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const g1 = store.createGuest('hash-f1');
    const g2 = store.createGuest('hash-f2');
    const acct = store.account('pid_econ_f');
    assert.equal(store.holderCreatedAt(acct.id), T0);
    assert.equal(store.holderCreatedAt(999_999), null);
    store.mergeGuestToAccount(g1.id, acct.id, t);
    store.mergeGuestToAccount(g2.id, acct.id, t);
    const other = store.account('pid_other');
    const calls = [];
    store.setEconHooks({
      forgetInTx(holderId) {
        calls.push({ holderId, inTx: inTx(store), rowExists: !!store.db.prepare('SELECT 1 AS ok FROM holders WHERE id = ?').get(holderId) });
      },
    });
    assert.equal(store.forgetAccount('pid_econ_f'), true);
    assert.deepEqual(calls.map((c) => c.holderId).sort(), [g1.id, g2.id, acct.id].sort());
    assert.equal(calls.at(-1).holderId, acct.id, 'account last, after its merged guests');
    assert.ok(calls.every((c) => c.inTx && c.rowExists), 'called inside the transaction, before rows are deleted');
    assert.equal(store.forgetAccount('pid_missing'), false);
    assert.equal(calls.length, 3);

    // pruneGuests: stale guests only (merged guests and accounts are never pruned).
    calls.length = 0;
    const stale1 = store.createGuest('hash-s1');
    const stale2 = store.createGuest('hash-s2');
    t += GUEST_TTL_MS + DAY;
    const fresh = store.createGuest('hash-fresh');
    assert.equal(store.pruneGuests(t - GUEST_TTL_MS), 2);
    assert.deepEqual(calls.map((c) => c.holderId).sort(), [stale1.id, stale2.id].sort());
    assert.ok(calls.every((c) => c.inTx && c.rowExists));
    assert.ok(store.stateOf(fresh.id));
    assert.ok(store.stateOf(other.id));
  } finally {
    store.close();
  }
});

test('canStart refusal blocks year_class_start in timer mode with a year_err; allowed when ok', async () => {
  const ctx = await startTestServer({ classGames: false, classDurationMs: 200 });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    const conn = ctx.hub.conns.get(c.id);
    const calls = [];
    let verdict = { ok: false, code: 'needs_pass' };
    ctx.year.econHooks({ canStart(holderId, course, cn) { calls.push({ holderId, courseId: course.id, conn: cn }); return verdict; } });

    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    const rejected = ctx.year.stats.rejected;
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const err = await until(() => c.find((m) => m.t === 'year_err'), 2000, 'year_err');
    assert.deepEqual(err, { t: 'year_err', code: 'needs_pass', deptId: 'cse', courseId: 'cse-1' });
    assert.equal(ctx.year.stats.rejected, rejected + 1);
    assert.equal(ctx.year.stats.classesStarted, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].holderId, ctx.year.holderIdOf(conn));
    assert.equal(calls[0].courseId, 'cse-1');
    assert.equal(calls[0].conn, conn);
    await sleep(30);
    assert.equal(c.find((m) => m.t === 'year_class'), undefined, 'no class started');

    verdict = { ok: true };
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 2000, 'class started');
    assert.equal(ctx.year.stats.classesStarted, 1);

    // Clearing the gate restores plain YEAR behaviour.
    ctx.year.econHooks(null);
    assert.equal(ctx.year.store.recordCourseSession(calls[0].holderId, 'math-1', 0, T0 + 10 * DAY).ok, true);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('canStart refusal blocks year_class_start in CLASS game mode (CLASS_GAMES=1) before a challenge is issued', async () => {
  const ctx = await startTestServer({ classDurationMs: 200 }, { CLASS_GAMES: '1' });
  const c = await connectClient(ctx.srv.url);
  try {
    assert.equal(ctx.year.classGamesOn, true);
    assert.ok(ctx.year.classGame.lessonCourseIds().includes('cse-1'), 'cse-1 has mini-game lessons');
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    let verdict = { ok: false, code: 'not_enrolled' };
    ctx.year.econHooks({ canStart: () => verdict });

    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const err = await until(() => c.find((m) => m.t === 'year_err'), 2000, 'year_err');
    assert.deepEqual(err, { t: 'year_err', code: 'not_enrolled', deptId: 'cse', courseId: 'cse-1' });
    await sleep(30);
    assert.equal(c.find((m) => m.t === 'year_class_challenge'), undefined, 'no challenge issued');
    assert.equal(ctx.year.stats.classGamesStarted, 0);
    assert.equal(c.lastState.activeClass, null);

    verdict = { ok: true };
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const ch = await until(() => c.find((m) => m.t === 'year_class_challenge'), 2000, 'challenge');
    assert.equal(ch.courseId, 'cse-1');
    assert.equal(ctx.year.stats.classGamesStarted, 1);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('footCheck agrees with onYearQuest: no holder / teleported / flying / far are not paid (the claim is kept until walked); on foot at the place is ok', async () => {
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    const conn = ctx.hub.conns.get(c.id);
    const q = QUEST_REWARDS.advising;
    assert.deepEqual(ctx.year.footCheck(conn, q.place, q.r), { ok: false, code: 'no_holder' });
    assert.deepEqual(ctx.year.footCheck(null, q.place, q.r), { ok: false, code: 'no_holder' });
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    const pl = yearCampus.placeByName.get(q.place.toLowerCase());
    const paid = {};
    c.ws.on('message', (data, isBin) => {
      if (isBin) return;
      const m = JSON.parse(data.toString('utf8'));
      if (m.t === 'year_reward' && typeof m.id === 'string') paid[m.id] = (paid[m.id] || 0) + 1;
    });
    const rewards = (id) => paid[id] || 0;
    // A claim footCheck refuses is kept (must_walk_to_quest, pending) and paid only once the player walks to the place.
    const kept = async (id, what) => {
      c.clear();
      c.send({ t: 'year_quest', id });
      await until(() => c.find((m) => m.t === 'year_err' && m.code === 'must_walk_to_quest' && m.id === id && m.pending === true), 2000, what);
      await sleep(40);
      assert.equal(c.lastState.questsDone.includes(id), false, what + ': not paid');
    };

    // Far away, on foot.
    await moveAndWalk(c, ctx, 0, 0);
    assert.deepEqual(ctx.year.footCheck(conn, q.place, q.r), { ok: false, code: 'not_at_place' });
    await kept('advising', 'quest far');

    // Teleported onto the place in the same tick.
    c.send({ t: 'tp', to: [pl.x, pl.z] });
    c.send({ t: 's', p: [pl.x, 0, pl.z, 0, 0, FLAG_GROUNDED], seq: 50 });
    await sleep(40);
    assert.deepEqual(ctx.year.footCheck(conn, q.place, q.r), { ok: false, code: 'must_walk' });
    await kept('advising', 'quest teleported');

    // Walked to the place on foot: the kept claim is paid once, and footCheck agrees.
    c.clear();
    await moveAndWalk(c, ctx, pl.x, pl.z);
    assert.deepEqual(ctx.year.footCheck(conn, q.place, q.r), { ok: true });
    await until(() => c.lastState.questsDone.includes('advising'), 2000, 'kept claim paid by the walk');
    assert.equal(rewards('advising'), 1);

    // At a place on foot but flying (broom): not paid; on foot again, paid at once.
    const lq = QUEST_REWARDS.library;
    const lp = yearCampus.placeByName.get(lq.place.toLowerCase());
    await moveAndWalk(c, ctx, lp.x, lp.z);
    conn.meta.broom = true;
    assert.deepEqual(ctx.year.footCheck(conn, lq.place, lq.r), { ok: false, code: 'must_walk' });
    await kept('library', 'quest flying');

    // On foot at the place.
    delete conn.meta.broom;
    assert.deepEqual(ctx.year.footCheck(conn, lq.place, lq.r), { ok: true });
    c.clear();
    c.send({ t: 'year_quest', id: 'library' });
    await until(() => c.lastState.questsDone.includes('library'), 2000, 'quest granted');
    await sleep(40);
    assert.equal(rewards('library'), 1);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('a throw in onCourseCompletedInTx, onDeclaredInTx or forgetInTx rolls back the whole YEAR transaction', () => {
  let t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const boom = () => { throw new Error('econ boom'); };
    const g = store.createGuest('hash-rb');
    store.grantDeed(g.id, 'q:' + CSE1.questId, 0, 0, t);
    for (let d = 0; d < CSE1.sessionsRequired - 1; d++) assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, t + d * DAY).ok, true);
    const xpBefore = store.stateOf(g.id).totalXp;

    // Completion hook throws: no completion row, and the completing session itself is rolled back too.
    store.setEconHooks({ onCourseCompletedInTx: boom });
    assert.throws(() => store.recordCourseSession(g.id, 'cse-1', 0, t + 3 * DAY), /econ boom/);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ?', g.id), 0);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), CSE1.sessionsRequired - 1);
    assert.equal(store.stateOf(g.id).totalXp, xpBefore);
    // Same on the quest path (checkCourseCompletions).
    const b = store.createGuest('hash-rb-q');
    for (let d = 0; d < CSE1.sessionsRequired; d++) {
      store.setEconHooks(null);
      assert.equal(store.recordCourseSession(b.id, 'cse-1', 0, t + d * DAY).ok, true);
    }
    store.grantDeed(b.id, 'q:' + CSE1.questId, 0, 0, t);
    store.setEconHooks({ onCourseCompletedInTx: boom });
    assert.throws(() => store.checkCourseCompletions(b.id, t + 5 * DAY), /econ boom/);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ?', b.id), 0);

    // Declare hook throws: department stays unset.
    store.grantDeed(g.id, 'q:test-level', 5000, 0, t);
    store.setEconHooks({ onDeclaredInTx: boom });
    assert.throws(() => store.declareDepartment(g.id, 'cse', 5, t), /econ boom/);
    assert.equal(store.stateOf(g.id).department, null);

    // Forget hook throws: forgetAccount and pruneGuests delete nothing.
    const acct = store.account('pid_rb');
    store.grantDeed(acct.id, 'q:advising', 40, 0, t);
    store.setEconHooks({ forgetInTx: boom });
    assert.throws(() => store.forgetAccount('pid_rb'), /econ boom/);
    assert.ok(store.stateOf(acct.id), 'account row kept');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM deeds WHERE holder = ?', acct.id), 1);
    t += GUEST_TTL_MS + DAY;
    assert.throws(() => store.pruneGuests(t - GUEST_TTL_MS), /econ boom/);
    assert.ok(store.stateOf(g.id), 'stale guest kept');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?', g.id), CSE1.sessionsRequired - 1);
    assert.equal(store.db.isTransaction, false);
  } finally {
    store.close();
  }
});

test('hub.year.econHooks wires and clears the store hooks; a gate without a store key leaves them alone', async () => {
  const ctx = await startTestServer();
  try {
    const store = ctx.year.store;
    const g = store.createGuest('hash-wire');
    let useCalls = 0;
    const useInTx = () => { useCalls++; return false; };

    ctx.year.econHooks({ canStart: () => ({ ok: true }), store: { useInTx } });
    assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, T0).code, 'needs_pass', 'store hooks wired');
    assert.equal(useCalls, 1);

    // A gate without a `store` key keeps the store hooks.
    ctx.year.econHooks({ canStart: () => ({ ok: true }) });
    assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, T0).code, 'needs_pass', 'store hooks kept');
    assert.equal(useCalls, 2);

    // `store: null` clears them.
    ctx.year.econHooks({ canStart: () => ({ ok: true }), store: null });
    assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, T0).ok, true, 'store hooks cleared by store: null');
    assert.equal(useCalls, 2);

    // econHooks(null) clears them.
    ctx.year.econHooks({ store: { useInTx } });
    assert.equal(store.recordCourseSession(g.id, 'math-1', 0, T0).code, 'needs_pass');
    ctx.year.econHooks(null);
    assert.equal(store.recordCourseSession(g.id, 'math-1', 0, T0).ok, true, 'store hooks cleared by econHooks(null)');
    assert.equal(useCalls, 3);
  } finally {
    await ctx.stop();
  }
});

test('canStart returning null or undefined refuses year_class_start with code internal and no active class', async () => {
  const ctx = await startTestServer({ classDurationMs: 200 });
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    for (const verdict of [null, undefined]) {
      ctx.year.econHooks({ canStart: () => verdict });
      c.clear();
      c.send({ t: 'year_class_start', deptId: 'cse' });
      const err = await until(() => c.find((m) => m.t === 'year_err'), 2000, `year_err for ${verdict}`);
      assert.deepEqual(err, { t: 'year_err', code: 'internal', deptId: 'cse', courseId: 'cse-1' });
      await sleep(30);
      assert.equal(c.find((m) => m.t === 'year_class'), undefined);
      assert.equal(ctx.year.holderOf(c.id) && c.lastState.activeClass, null);
      assert.equal(ctx.year.stats.classesStarted, 0);
    }
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('onHolderChange lifecycle with a live listener (main\'s bind-then-merge order): attach, page-load merge, signed-in sibling rebind, sign-out, forget, close; year.close() clears listeners', async () => {
  const ctx = await startTestServer();
  const store = ctx.year.store;
  const events = [];
  const mergedGuests = (id) => (id == null ? 0 : count(store, 'SELECT COUNT(*) AS n FROM holders WHERE merged_into = ?', id));
  ctx.year.econHooks({ store: { mergeInTx: (guestId, accountId) => events.push({ hook: 'mergeInTx', guestId, accountId }) } });
  ctx.year.onHolderChange((conn, holderId, reason) => {
    const row = holderId != null ? store.db.prepare('SELECT kind FROM holders WHERE id = ?').get(holderId) : null;
    events.push({
      connId: conn.id, holderId, reason, kind: row?.kind ?? null,
      // Observed at notification time: committed (no open transaction), and the lookups already reflect the change.
      inTx: store.db.isTransaction,
      holderIdOf: ctx.year.holderIdOf(conn),
      listed: holderId != null && ctx.year.connsOfHolder(holderId).includes(conn),
      mergedInto: mergedGuests(holderId),
    });
  });
  const evOf = (c, from) => events.slice(from).filter((e) => e.connId === c.id);
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  const c = await connectClient(ctx.srv.url);
  const d = await connectClient(ctx.srv.url);
  try {
    const connA = ctx.hub.conns.get(a.id);
    const connB = ctx.hub.conns.get(b.id);
    const connC = ctx.hub.conns.get(c.id);
    const connD = ctx.hub.conns.get(d.id);

    // 1. Attach: guest Tab A, then Tab B on the same guest.
    a.send({ t: 'year_hello' });
    const stA = await until(() => a.lastState, 2000, 'tab A state');
    const guest1 = ctx.year.holderIdOf(connA);
    b.send({ t: 'year_hello', token: stA.token });
    await until(() => b.lastState, 2000, 'tab B state');
    assert.deepEqual(events.map((e) => [e.connId, e.holderId, e.reason, e.kind, e.holderIdOf, e.listed]), [
      [a.id, guest1, 'attach', 'guest', guest1, true],
      [b.id, guest1, 'attach', 'guest', guest1, true],
    ]);
    assert.deepEqual(new Set(ctx.year.connsOfHolder(guest1)), new Set([connA, connB]));

    // 2. Page-load sign-in: socket C is signed in (hello.auth) before year_hello(token) of the stored guest.
    connC.account = { pid: 'pid_life_1', name: 'Wolf' };
    ctx.hub.tickOnce();
    // Main's order: the socket is bound to its account at once (no guest merged yet).
    const signIn = await until(() => evOf(c, 0).find((e) => e.kind === 'account'), 2000, 'C on its account');
    assert.equal(signIn.reason, 'attach');
    const acct = signIn.holderId;
    assert.equal(signIn.kind, 'account');
    assert.equal(signIn.mergedInto, 0);
    let mark = events.length;
    c.send({ t: 'year_hello', token: stA.token });
    await until(() => evOf(c, mark).length && evOf(a, mark).length && evOf(b, mark).length, 2000, 'page-load merge events');
    const mergeHookAt = events.findIndex((e, i) => i >= mark && e.hook === 'mergeInTx');
    assert.ok(mergeHookAt >= mark, 'mergeInTx ran');
    assert.deepEqual(events[mergeHookAt], { hook: 'mergeInTx', guestId: guest1, accountId: acct });
    const cMerged = evOf(c, mark);
    assert.equal(cMerged.length, 1, 'C hears about the committed merge exactly once');
    assert.deepEqual(
      [cMerged[0].holderId, cMerged[0].reason, cMerged[0].inTx, cMerged[0].holderIdOf, cMerged[0].listed, cMerged[0].mergedInto],
      [acct, 'account_merged', false, acct, true, 1],
    );
    assert.ok(events.indexOf(cMerged[0]) > mergeHookAt, 'announced after mergeInTx');
    for (const tab of [a, b]) {
      const ev = evOf(tab, mark);
      assert.equal(ev.length, 1);
      assert.equal(ev[0].reason, 'guest_reset');
      assert.notEqual(ev[0].holderId, guest1);
      assert.equal(ev[0].kind, 'guest');
      assert.equal(ev[0].holderIdOf, ev[0].holderId);
    }
    assert.deepEqual(ctx.year.connsOfHolder(acct), [connC]);
    assert.deepEqual(ctx.year.connsOfHolder(guest1), []);

    // 3. Signed-in sibling rebind: B joins A's new guest; both tabs sign in during the same tick, so whichever runs
    //    first is bound to the account (main's order: before the merge), merges the guest, and the other is moved onto
    //    the account as a signed-in sibling. Every tab's last word is the committed merge.
    const guest2 = ctx.year.holderIdOf(connA);
    const tokA2 = (await until(() => a.find((m) => m.t === 'year_state' && m.reason === 'guest_reset' && typeof m.token === 'string'), 2000, 'A new token')).token;
    assert.notEqual(tokA2, stA.token);
    mark = events.length;
    b.send({ t: 'year_hello', token: tokA2 });
    await until(() => evOf(b, mark).some((e) => e.holderId === guest2), 2000, 'B joins guest2');
    assert.deepEqual(new Set(ctx.year.connsOfHolder(guest2)), new Set([connA, connB]));
    mark = events.length;
    connA.account = { pid: 'pid_life_1', name: 'Wolf' };
    connB.account = { pid: 'pid_life_1', name: 'Wolf' };
    ctx.hub.tickOnce();
    for (const tab of [a, b, c]) {
      const ev = evOf(tab, mark);
      const last = ev[ev.length - 1];
      assert.equal(ev.filter((e) => e.reason === 'account_merged').length, 1, `tab ${tab.id} hears about the second merge exactly once`);
      assert.deepEqual([last.holderId, last.reason, last.inTx, last.holderIdOf, last.listed, last.mergedInto],
        [acct, 'account_merged', false, acct, true, 2]);
      // A and B were bound to the account first (attach, outside any transaction); C was already there.
      assert.deepEqual(ev.slice(0, -1).map((e) => [e.holderId, e.reason, e.inTx]), tab === c ? [] : [[acct, 'attach', false]]);
    }
    assert.equal(events.filter((e, i) => i >= mark && e.hook === 'mergeInTx').length, 1);
    assert.deepEqual(new Set(ctx.year.connsOfHolder(acct)), new Set([connA, connB, connC]));
    assert.deepEqual(ctx.year.connsOfHolder(guest2), []);

    // 4. Sign-out of Tab B.
    mark = events.length;
    connB.account = null;
    ctx.hub.tickOnce();
    const out = evOf(b, mark);
    assert.equal(out.length, 1);
    assert.equal(out[0].reason, 'signed_out');
    assert.equal(out[0].kind, 'guest');
    assert.equal(out[0].holderIdOf, out[0].holderId);
    assert.deepEqual(new Set(ctx.year.connsOfHolder(acct)), new Set([connA, connC]));

    // 5. Account deletion (chat clears conn.account, then calls forget).
    mark = events.length;
    connA.account = null;
    connC.account = null;
    assert.equal(ctx.year.forget('pid_life_1'), true);
    for (const tab of [a, c]) {
      const ev = evOf(tab, mark);
      assert.equal(ev.length, 1);
      assert.equal(ev[0].reason, 'account_deleted');
      assert.equal(ev[0].kind, 'guest');
      assert.equal(ev[0].holderIdOf, ev[0].holderId);
    }
    assert.deepEqual(ctx.year.connsOfHolder(acct), []);

    // 6. Socket close: (conn, null, 'close') once, after the connection left every lookup; nothing for a socket
    //    that never had a holder.
    const holderA = ctx.year.holderIdOf(connA);
    mark = events.length;
    let seenAtClose = null;
    const offClose = ctx.year.onHolderChange((conn, holderId, reason) => {
      if (conn === connA) seenAtClose = { holderId, reason, holderIdOf: ctx.year.holderIdOf(conn), listed: ctx.year.connsOfHolder(holderA).includes(conn) };
    });
    await a.close();
    await until(() => evOf(a, mark).length, 2000, 'close event');
    assert.deepEqual(seenAtClose, { holderId: null, reason: 'close', holderIdOf: null, listed: false });
    assert.equal(evOf(a, mark).length, 1);
    offClose();
    await d.close();
    await until(() => !ctx.hub.conns.has(connD.id), 2000, 'D gone');
    ctx.hub.tickOnce();
    await sleep(30);
    assert.equal(evOf(d, 0).length, 0, 'no event for a socket that never had a holder');
    assert.equal(evOf(a, mark).length, 1, 'close announced only once');

    // 7. year.close() clears listeners.
    assert.equal(ctx.year.holderListenerCount, 1);
    ctx.year.close();
    assert.equal(ctx.year.holderListenerCount, 0);
  } finally {
    for (const x of [a, b, c, d]) await x.close();
    await ctx.stop();
  }
});

test('boot-stale guests: with ECON_ENABLED=1 attachYear keeps them, installing hooks prunes nothing (round 25, L1) and pruneNow() prunes them through forgetInTx; with ECON off they are pruned at boot', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'year-econ-boot-'));
  try {
    for (const econ of [true, false]) {
      const dbFile = path.join(dir, `year-${econ ? 'on' : 'off'}.sqlite`);
      // Written before the server starts: one guest last seen past the TTL, one recent.
      const pre = openYearStore({ file: dbFile, now: () => T0 - GUEST_TTL_MS - DAY });
      const stale = pre.createGuest('hash-boot-stale');
      pre.close();
      const pre2 = openYearStore({ file: dbFile, now: () => T0 });
      const fresh = pre2.createGuest('hash-boot-fresh');
      pre2.close();

      const ctx = await startTestServer({ dbFile }, econ ? { ECON_ENABLED: '1' } : {});
      try {
        const store = ctx.year.store;
        assert.ok(store.stateOf(fresh.id), 'fresh guest kept');
        if (!econ) {
          assert.equal(store.stateOf(stale.id), null, 'ECON off: stale guest pruned at boot, as before');
          continue;
        }
        assert.ok(store.stateOf(stale.id), 'ECON on: attachYear did not delete the stale guest');
        // A gate without store hooks prunes nothing.
        ctx.year.econHooks({ canStart: () => ({ ok: true }) });
        assert.ok(store.stateOf(stale.id), 'no prune without store hooks');
        const forgotten = [];
        ctx.year.econHooks({ store: { forgetInTx: (holderId) => forgotten.push({ holderId, inTx: inTx(store) }) } });
        // Round 25 (L1): installing the store hooks writes nothing; the start-up prune stays owed.
        assert.deepEqual(forgotten, []);
        assert.ok(store.stateOf(stale.id), 'installing store hooks prunes nothing');
        assert.equal(ctx.year.startupPruneOwed, true);
        // ECON calls pruneNow() after its attach committed: the stale guest goes through forgetInTx, and only then is the
        // start-up prune no longer owed.
        assert.equal(ctx.year.pruneNow(), true);
        assert.deepEqual(forgotten, [{ holderId: stale.id, inTx: true }]);
        assert.equal(store.stateOf(stale.id), null, 'stale guest deleted through forgetInTx');
        assert.ok(store.stateOf(fresh.id), 'fresh guest kept');
        assert.equal(ctx.year.startupPruneOwed, false);
      } finally {
        await ctx.stop();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('quest-last completion: the deed and the completion commit together, so a throwing onCourseCompletedInTx can be retried', async () => {
  // Store level: grantDeed(..., { completeCourses: true }).
  const t = T0;
  const store = openYearStore({ file: ':memory:', now: () => t });
  try {
    const g = store.createGuest('hash-ql');
    for (let d = 0; d < CSE1.sessionsRequired; d++) assert.equal(store.recordCourseSession(g.id, 'cse-1', 0, t + d * DAY).ok, true);
    let fail = true;
    const calls = [];
    store.setEconHooks({ onCourseCompletedInTx(holderId, course) { calls.push(course.id); if (fail) throw new Error('econ boom'); } });
    const key = 'q:' + CSE1.questId;
    assert.throws(() => store.grantDeed(g.id, key, 40, 0, t + 5 * DAY, { completeCourses: true }), /econ boom/);
    assert.equal(store.hasDeed(g.id, key), false, 'deed rolled back with the failed completion');
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ?', g.id), 0);
    fail = false;
    const r = store.grantDeed(g.id, key, 40, 0, t + 6 * DAY, { completeCourses: true });
    assert.equal(r.granted, true);
    assert.deepEqual(r.completedCourses.map((c) => c.courseId), ['cse-1']);
    assert.equal(count(store, 'SELECT COUNT(*) AS n FROM course_completions WHERE holder = ?', g.id), 1);
    assert.deepEqual(calls, ['cse-1', 'cse-1']);
    // Without the option grantDeed returns exactly what main's grantDeed returns (capped came with the Lv-5 XP cap).
    assert.deepEqual(Object.keys(store.grantDeed(g.id, 'q:other', 1, 0, t)).sort(), ['capped', 'credits', 'granted', 'state', 'xp']);
  } finally {
    store.close();
  }

  // Server level: year_quest at the place.
  const ctx = await startTestServer();
  const c = await connectClient(ctx.srv.url);
  try {
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    const conn = ctx.hub.conns.get(c.id);
    const hid = ctx.year.holderIdOf(conn);
    for (let d = 1; d <= CSE1.sessionsRequired; d++) {
      assert.equal(ctx.year.store.recordCourseSession(hid, 'cse-1', 0, T0 - d * DAY).ok, true);
    }
    let fail = true;
    ctx.year.econHooks({ store: { onCourseCompletedInTx() { if (fail) throw new Error('econ boom'); } } });
    const q = QUEST_REWARDS[CSE1.questId];
    const pl = yearCampus.placeByName.get(q.place.toLowerCase());
    await moveAndWalk(c, ctx, pl.x, pl.z);
    c.clear();
    c.send({ t: 'year_quest', id: q.id });
    await until(() => c.find((m) => m.t === 'year_err' && m.code === 'internal'), 2000, 'internal on throwing hook');
    assert.equal(ctx.year.store.hasDeed(hid, 'q:' + q.id), false, 'quest deed not kept');
    assert.equal(c.find((m) => m.t === 'year_reward'), undefined);

    fail = false;
    ctx.advance(1000);
    c.clear();
    c.send({ t: 'year_quest', id: q.id });
    await until(() => c.find((m) => m.t === 'year_course' && m.state === 'completed' && m.courseId === 'cse-1'), 2000, 'course completed on retry');
    assert.ok(c.find((m) => m.t === 'year_reward' && m.id === q.id));
    await until(() => c.lastState.coursesCompleted.includes('cse-1'), 2000, 'state shows completion');
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('a session refused by useInTx sends year_err needs_pass with courseId and the course department (instant and timer classes)', async () => {
  for (const classDurationMs of [0, 200]) {
    const ctx = await startTestServer({ classDurationMs });
    const c = await connectClient(ctx.srv.url);
    try {
      c.send({ t: 'year_hello' });
      await until(() => c.lastState, 2000, 'year_state');
      ctx.year.econHooks({ canStart: () => ({ ok: true }), store: { useInTx: () => false } });
      const nursing = yearCampus.departments.get('nursing');
      await moveAndWalk(c, ctx, nursing.x, nursing.z);
      c.clear();
      c.send({ t: 'year_class_start', deptId: 'nursing' });
      if (classDurationMs > 0) {
        await until(() => c.find((m) => m.t === 'year_class' && m.state === 'started'), 2000, 'timer class started');
        ctx.advance(classDurationMs + 50);
        ctx.hub.tickOnce();
      }
      const err = await until(() => c.find((m) => m.t === 'year_err' && m.code === 'needs_pass'), 2000, `needs_pass (${classDurationMs} ms)`);
      assert.equal(err.courseId, 'nursing-1');
      assert.equal(err.deptId, courseById('nursing-1').deptId);
      assert.equal(err.deptId, 'nursing');
      await until(() => c.lastState.activeClass === null, 2000, 'no active class');
      assert.equal(c.lastState.todaySessions, 0, 'no session recorded');
      assert.equal(ctx.year.stats.classesCompleted, 0);
    } finally {
      await c.close();
      await ctx.stop();
    }
  }
});

// Minimal one-step quiz lesson for cse-1 session 1 (the registry accepts it; content validation is CLASS's).
const ONE_STEP_LESSONS = {
  'cse-1': [{
    courseId: 'cse-1',
    session: 1,
    title: 'Binary Warm-up',
    skill: 'Read a small binary number.',
    brief: 'Binary digits are powers of two.',
    source: 'Test fixture',
    steps: [{
      type: 'quiz',
      prompt: 'What is 0b101 in decimal?',
      choices: ['5', '3', '6', '4'],
      answer: 0,
      hint: 'Add 4 and 1.',
      explanation: '0b101 = 4 + 0 + 1 = 5.',
    }],
  }],
};

test('CLASS_GAMES=1: useInTx false at the final answer sends year_err needs_pass with courseId and deptId, no session granted', async () => {
  const ctx = await startTestServer({ lessonRegistry: createLessonRegistry(ONE_STEP_LESSONS), minSubmitGapMs: 0 }, { CLASS_GAMES: '1' });
  const c = await connectClient(ctx.srv.url);
  try {
    assert.equal(ctx.year.classGamesOn, true);
    c.send({ t: 'year_hello' });
    await until(() => c.lastState, 2000, 'year_state');
    const hid = ctx.year.holderIdOf(ctx.hub.conns.get(c.id));
    let useCalls = 0;
    ctx.year.econHooks({ canStart: () => ({ ok: true }), store: { useInTx: () => { useCalls++; return false; } } });
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(c, ctx, cse.x, cse.z);
    c.clear();
    c.send({ t: 'year_class_start', deptId: 'cse' });
    const ch = await until(() => c.find((m) => m.t === 'year_class_challenge'), 2000, 'challenge');
    assert.equal(ch.courseId, 'cse-1');
    assert.equal(useCalls, 0, 'the pass is not used at start');
    assert.deepEqual(ctx.year.activeClassOf(hid), { courseId: 'cse-1', startedAt: ctx.now() }, 'a running mini-game counts as active');
    const right = ch.lesson.steps[0].choices.indexOf('5');
    c.send({ t: 'year_class_answer', cid: ch.cid, step: 0, answer: right });
    const err = await until(() => c.find((m) => m.t === 'year_err'), 2000, 'year_err');
    assert.deepEqual(err, { t: 'year_err', code: 'needs_pass', deptId: 'cse', courseId: 'cse-1' });
    const fb = await until(() => c.find((m) => m.t === 'year_class_feedback'), 2000, 'feedback');
    assert.equal(fb.completed, true);
    assert.equal(fb.sessionGranted, false);
    assert.equal(fb.code, 'needs_pass');
    assert.equal(useCalls, 1);
    await until(() => c.find((m) => m.t === 'year_class' && m.state === 'cancelled' && m.reason === 'needs_pass'), 2000, 'class cancelled');
    assert.equal(Number(ctx.year.store.db.prepare('SELECT COUNT(*) AS n FROM course_sessions WHERE holder = ?').get(hid).n), 0);
    assert.equal(ctx.year.stats.classesCompleted, 0);
    assert.equal(ctx.year.activeClassOf(hid), null);
  } finally {
    await c.close();
    await ctx.stop();
  }
});

test('activeClassOf reports a running timer class for any tab of the holder; syncHolder pushes fresh state to every tab', async () => {
  const ctx = await startTestServer({ classDurationMs: 5000 });
  const a = await connectClient(ctx.srv.url);
  const b = await connectClient(ctx.srv.url);
  try {
    a.send({ t: 'year_hello' });
    const stA = await until(() => a.lastState, 2000, 'tab A state');
    b.send({ t: 'year_hello', token: stA.token });
    await until(() => b.lastState, 2000, 'tab B state');
    const hid = ctx.year.holderIdOf(ctx.hub.conns.get(a.id));
    assert.equal(ctx.year.activeClassOf(hid), null);
    assert.equal(ctx.year.activeClassOf(987_654), null);

    // syncHolder: a deed written behind YEAR's back reaches both tabs at once, with the reason.
    const r = ctx.year.store.grantDeed(hid, 'e:task-test', 20, 0, T0);
    assert.equal(r.granted, true);
    a.clear(); b.clear();
    assert.equal(ctx.year.syncHolder(hid, 'econ_task'), true);
    for (const tab of [a, b]) {
      const st = await until(() => tab.find((m) => m.t === 'year_state' && m.reason === 'econ_task'), 2000, 'synced state');
      assert.equal(st.totalXp, 20);
    }
    assert.equal(ctx.year.syncHolder(987_654, 'econ_task'), false, 'unknown holder: no-op');

    // Tab B starts a timer class: activeClassOf sees it for the holder; it clears when the class ends.
    const cse = yearCampus.departments.get('cse');
    await moveAndWalk(b, ctx, cse.x, cse.z);
    const startAt = ctx.now();
    b.send({ t: 'year_class_start', deptId: 'cse' });
    await until(() => b.find((m) => m.t === 'year_class' && m.state === 'started'), 2000, 'class started');
    assert.deepEqual(ctx.year.activeClassOf(hid), { courseId: 'cse-1', startedAt: startAt }, 'visible for the holder, whichever tab started it');
    ctx.advance(6000);
    ctx.hub.tickOnce();
    await until(() => b.find((m) => m.t === 'year_class' && m.state === 'completed'), 2000, 'class completed');
    assert.equal(ctx.year.activeClassOf(hid), null);
  } finally {
    await a.close();
    await b.close();
    await ctx.stop();
  }
});
